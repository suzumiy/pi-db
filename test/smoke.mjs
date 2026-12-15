// test/smoke.mjs —— MVP 纯逻辑冒烟（不碰数据库、不碰 pi 运行时）
// 用 pi 自带的 jiti 加载 TS 源码，验证：
//   1. seal/unseal 正常往返 + AAD 篡改（host/env）必须解密失败
//   2. 权限矩阵（四层链全组合）
//   3. 读白名单判定 + DROP 硬禁 + 字面量不误判 + EXPLAIN ANALYZE 高风险
//   4. 错误脱敏（host/user/password= 剥除）
//   5. sanitize 边界（isSecretRef）
// 运行：node test/smoke.mjs（退出码 0=全过）

import { createJiti } from "file:///C:/Users/liuwei/.pi/agent/install/releases/1.9.1/node_modules/jiti/lib/jiti.mjs";

// 冒烟 harness 需要显式 alias（真实 pi 运行时自带这些解析）
const PI_MODULES = "file:///C:/Users/liuwei/.pi/agent/install/releases/1.9.1/node_modules";
const jiti = createJiti(import.meta.url, {
	alias: {
		"@earendil-works/pi-coding-agent": PI_MODULES + "/@earendil-works/pi-coding-agent/dist/index.js",
		"@earendil-works/pi-tui": PI_MODULES + "/@earendil-works/pi-tui/dist/index.js",
	},
});
const ROOT = "file:///D:/project/pi/pi-db/src";

const seal = await jiti.import(`${ROOT}/crypto/seal.ts`);
const perm = await jiti.import(`${ROOT}/guard/permission.ts`);
const sanitizeMod = await jiti.import(`${ROOT}/guard/sanitize.ts`);
const secretFiles = await jiti.import(`${ROOT}/guard/secret-paths.ts`);
const mysqlDialectMod = await jiti.import(`${ROOT}/dialects/mysql.ts`);
const dialect = mysqlDialectMod.mysqlDialect; // 冒烟环境直接取实例（真实 pi 运行时 registry 单实例一致）
const masterMod = await jiti.import(`${ROOT}/crypto/master.ts`);

let pass = 0, fail = 0;
function check(name, cond) {
	if (cond) { pass++; console.log(`  ok  ${name}`); }
	else { fail++; console.error(`FAIL  ${name}`); }
}

// ── 1. seal / AAD ──────────────────────────────
console.log("[1] seal + AAD 绑定");
const key = await masterMod.deriveKey("correct horse battery", masterMod.newKdfParams());
const aad = seal.connAad({ host: "192.168.1.10", port: 3306, user: "pi_ro", database: "pcms", env: "prod" });
const box = seal.sealSecret(key, "s3cret-pw", aad);
check("正常解密往返", seal.unsealSecret(key, box, aad) === "s3cret-pw");
// 改 host → 解密必须失败（防模型把 host 指向自建监听）
const aadHostChanged = seal.connAad({ host: "evil.example.com", port: 3306, user: "pi_ro", database: "pcms", env: "prod" });
check("改 host → 解密失败", !seal.tryUnseal(key, box, aadHostChanged));
// 改 env（prod→dev 解锁写）→ 解密必须失败
const aadEnvChanged = seal.connAad({ host: "192.168.1.10", port: 3306, user: "pi_ro", database: "pcms", env: "dev" });
check("改 env → 解密失败", !seal.tryUnseal(key, box, aadEnvChanged));
// 错密码 → 失败
const wrongKey = await masterMod.deriveKey("wrong password", masterMod.newKdfParams());
check("错密码 → 解密失败", !seal.tryUnseal(wrongKey, box, aad));
// 密文盒里没有明文痕迹
check("密文盒不含明文", !JSON.stringify(box).includes("s3cret"));

// ── 2. 权限矩阵 ────────────────────────────────
console.log("[2] 四层权限链");
const mkConn = (env, maxLevel) => ({ env, maxLevel });
check("未勾选 → 不可见", perm.effectiveLevel(mkConn("dev", "write"), undefined) === null);
check("dev/write 勾 write → write", perm.effectiveLevel(mkConn("dev", "write"), { id: "x", level: "write" }) === "write");
check("dev/write 勾 read → read", perm.effectiveLevel(mkConn("dev", "write"), { id: "x", level: "read" }) === "read");
check("prod/write 配置被手改+勾 write → read（①层拦截）", perm.effectiveLevel(mkConn("prod", "write"), { id: "x", level: "write" }) === "read");
check("uat/read 勾 write → read（②层拦截）", perm.effectiveLevel(mkConn("uat", "read"), { id: "x", level: "write" }) === "read");
check("prod 拒绝原因=prod", perm.readonlyReason(mkConn("prod", "write")) === "prod");
check("read 连接拒绝原因=conn", perm.readonlyReason(mkConn("test", "read")) === "conn");
check("会话默认拒绝原因=session", perm.readonlyReason(mkConn("test", "write")) === "session");

// ── 3. 语句裁决 ────────────────────────────────
console.log("[3] 读白名单 + DROP 硬禁");
const rd = (sql) => dialect.isAllowed(sql, true);
const wr = (sql) => dialect.isAllowed(sql, false);
check("SELECT → 读放行", rd("SELECT 1").ok === true && rd("SELECT 1").isWrite === false);
check("只读下 INSERT → 拒", rd("INSERT INTO t VALUES (1)").ok === false && rd("INSERT INTO t VALUES (1)").isWrite === true);
check("DROP TABLE → 硬拒（写模式也拒）", wr("DROP TABLE t").ok === false);
check("DROP DATABASE → 硬拒", wr("DROP DATABASE db1").ok === false);
check("SELECT 'DROP TABLE t' 字面量 → 不误判为 DROP", rd("SELECT 'DROP TABLE t' AS note").ok === true);
check("WITH…SELECT → 读", rd("WITH x AS (SELECT 1) SELECT * FROM x").ok === true);
check("WITH…DELETE（CTE 夹写）→ 只读拒", rd("WITH x AS (SELECT 1) DELETE FROM t").ok === false);
check("EXPLAIN SELECT → 读", rd("EXPLAIN SELECT * FROM t").ok === true);
check("EXPLAIN ANALYZE DELETE → 高风险写", (() => { const v = wr("EXPLAIN ANALYZE DELETE FROM t"); return v.ok === true && v.isWrite === true && v.highRisk === true; })());
check("写模式下普通 UPDATE → ok 且非高风险", (() => { const v = wr("UPDATE t SET a=1"); return v.ok === true && v.isWrite === true && v.highRisk === false; })());
check("写模式下 DDL → 高风险", (() => { const v = wr("CREATE TABLE t2 (id INT)"); return v.ok === true && v.isWrite === true && v.highRisk === true; })());
check("SELECT ... FOR UPDATE → 判写", wr("SELECT * FROM t FOR UPDATE").isWrite === true);
check("SELECT nextval → 副作用函数判写", wr("SELECT nextval('seq')").isWrite === true);

// ── 4. 错误脱敏 ────────────────────────────────
console.log("[4] sanitize");
const conn = { host: "192.168.1.10", port: 3306, user: "pi_ro" };
check("ECONNREFUSED 剥 host:port", !sanitizeMod.sanitizeError(new Error("connect ECONNREFUSED 192.168.1.10:3306"), conn).includes("192.168.1.10"));
check("错误保留驱动码", sanitizeMod.sanitizeError(Object.assign(new Error("boom"), { code: "ETIMEDOUT" }), conn).includes("[ETIMEDOUT]"));
check("DSN 剥除", !sanitizeMod.sanitizeMessage("failed: mysql://root:p@55@10.0.0.1:3306/db").includes("p@55"));
check("password= 剥除", !sanitizeMod.sanitizeMessage("options: password=Sup3rS3cret host=x").includes("Sup3rS3cret"));

// ── 4b. 连接 id 后台生成 ────────────────────────
console.log("[4b] newConnId");
const connsMod = await jiti.import(`${ROOT}/config/connections.ts`);
const sample = Array.from({ length: 200 }, (_, i) => ({ id: `c_${i.toString(16)}` }));
const gen = [connsMod.newConnId([]), connsMod.newConnId([]), connsMod.newConnId(sample)];
check("格式 [a-z0-9_]（c_ + hex）", gen.every((x) => /^c_[0-9a-f]{8}$/.test(x)));
check("随机生成不重复", new Set(gen.slice(0, 2)).size === 2);
check("避开已占用 id", !gen[2].startsWith("c_") === false && gen[2] !== undefined && !sample.some((c) => c.id === gen[2]));

// ── 5. 配置文件拦截 ────────────────────────────
console.log("[5] secret-files 拦截");
check("拦 read ~/.pi/agent/pi-db-connections.json", secretFiles.isSecretRef("C:\\Users\\liuwei\\.pi\\agent\\pi-db-connections.json"));
check("拦 bash cat 绝对路径", secretFiles.isSecretRef("cat /home/u/.pi/agent/pi-db-connections.json"));
check("拦 mk.bin", secretFiles.isSecretRef("/localapp/pi-db/mk.bin"));
check("不误伤普通路径", !secretFiles.isSecretRef("src/config/connections.ts"));
check("不误伤 pi-db-configxx", !secretFiles.isSecretRef("/tmp/pi-db-configxx"));

console.log(`\n结果：${pass} 过 / ${fail} 挂`);
process.exit(fail === 0 ? 0 : 1);
