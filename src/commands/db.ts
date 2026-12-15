// src/commands/db.ts —— /db 命令（MVP 文本路径，§9.5）
//
// 单入口 /db；非空 args 走文本路径（ls/unlock/lock/use/add/test/remove/cfg）。
// 交互菜单（主菜单 + 三态勾选自绘组件）属第二批 M6，MVP 先保证键盘文本路径可用。
// 注意：命令输出走 ctx.ui.notify（仅用户终端可见，不进模型上下文），可以显示 host。

import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { loadConnections, getConnection, upsertConnection, removeConnection, aadOf, toConnConfig, saveConnections, newConnId, type StoredConnection } from "../config/connections.js";
import { loadConfig } from "../config/plugin.js";
import { parseUseArg, readScope, saveScope, type ScopeEntry } from "../config/scope.js";
import { isUnlocked, lockNow, unlockMasterKey, getCachedKey, newKdfParams, deriveKey, setCachedKey, setFailStreak } from "../crypto/master.js";
import { sealSecret, unsealSecret } from "../crypto/seal.js";
import { registry } from "../dialects/dialect.js";
import { effectiveLevel } from "../guard/permission.js";
import { sanitizeError } from "../guard/sanitize.js";
import { refreshToolActivation } from "../tools/register.js";
import { getPool } from "../session/pool.js";
import { poolKey } from "../session/pool.js";
import { retireSession } from "../session/retire.js";
import type { Level } from "../types.js";
import { openForm, type FormRow } from "../ui/conn-form.js";

const ENV_ORDER = ["dev", "test", "uat", "prod"] as const;

export function registerDbCommand(pi: ExtensionAPI): void {
	pi.registerCommand("db", {
		description: "数据库连接管理（无参数=状态总览；ls/unlock/lock/use/add/test/remove/cfg）",
		handler: async (args: string, ctx: ExtensionContext) => {
			try {
				await dispatch(pi, ctx, args.trim());
			} catch (err) {
				// 命令层错误直接给用户（含上下文），不含密码等敏感字段
				ctx.ui.notify(`pi-db: ${err instanceof Error ? err.message : String(err)}`, "error");
			}
		},
	});
}

async function dispatch(pi: ExtensionAPI, ctx: ExtensionContext, args: string): Promise<void> {
	if (args === "") {
		// 交互模式 → 主菜单（§9.1）；print/JSON → 文本总览（无 UI 不做静默交互降级）
		if (ctx.mode === "tui") return menuLoop(pi, ctx);
		return overview(pi, ctx);
	}
	const [sub, ...rest] = args.split(/\s+/);
	const arg0 = rest.join(" ");
	switch (sub) {
		case "ls":
			return listCmd(pi, ctx);
		case "unlock":
			return unlockCmd(ctx);
		case "lock":
			lockNow();
			ctx.ui.notify("已锁定：主密钥已从内存清除。", "info");
			return;
		case "use":
			return useCmd(pi, ctx, arg0);
		case "unuse":
			return unuseCmd(pi, ctx, arg0);
		case "add":
			return addConnectionWizard(ctx);
		case "test":
			return testConnectionById(ctx, arg0);
		case "remove":
			return removeConnectionById(pi, ctx, arg0);
		case "cfg":
			return cfgCmd(ctx);
		default:
			ctx.ui.notify(`未知子命令：${sub}\n可用：ls / unlock / lock / use <id>[:read|write] / add / test <id> / remove <id> / cfg`, "warning");
	}
}

// ── 主菜单循环（M6，§9.1） ─────────────────────────

/** /db 无参数时的交互主循环：enter 进子界面，完成回菜单；q/esc 关闭 */
async function menuLoop(pi: ExtensionAPI, ctx: ExtensionContext): Promise<void> {
	const u = await loadUi();
	let entry = 0;
	for (;;) {
		// 作用域保存回调：勾选/删除连接后即时落盘 + 工具可见性 + 退役 + pill
		const result = await u.openDbTabs(pi, ctx, entry, (selected) => {
			saveScope(pi, selected);
			void syncScope(pi, ctx, selected);
		});
		if (!result || result.kind === "close") return;
		// 重交互（表单/多步流程）不能嵌套 overlay：委托到这里执行，完成重开回原页
		entry = result.entry;
		try {
			if (result.do === "add-conn") await addConnectionWizard(ctx);
			else if (result.do === "edit-conn" && result.id) await editConnectionWizard(ctx, result.id);
			else if (result.do === "rotate-key") await u.changeMasterPassword(ctx);
		} catch (err) {
			ctx.ui.notify(`pi-db: ${err instanceof Error ? err.message : String(err)}`, "error");
		}
	}
}

// ── 惰性加载 UI 组件 ───────────────────────────
// 为什么不用顶部 import：tabs/表单静态依赖本模块的向导导出（addConnectionWizard 等），
// 顶部互相 import 在 jiti(CJS) 下会因模块执行顺序拿到 undefined。
// menuLoop 是唯一使用点，进界面时各模块都已完成初始化，动态 import 安全。
async function loadUi(): Promise<{
	openDbTabs: typeof import("../ui/tabs.js").openDbTabs;
	changeMasterPassword: typeof import("../ui/key-menu.js").changeMasterPassword;
}> {
	const [tabs, keyMenu] = await Promise.all([
		import("../ui/tabs.js"),
		import("../ui/key-menu.js"),
	]);
	return { openDbTabs: tabs.openDbTabs, changeMasterPassword: keyMenu.changeMasterPassword };
}

// ── 状态总览 ────────────────────────────────────

async function overview(_pi: ExtensionAPI, ctx: ExtensionContext): Promise<void> {
	const conns = loadConnections();
	const scope = readScope(ctx);
	const locked = !isUnlocked();
	const lines: string[] = [];
	lines.push(`连接 ${conns.connections.length} 个 · 本会话勾选 ${scope.length} 个 · ${locked ? "🔒 未解锁" : "🔑 已解锁"}`);
	lines.push("");
	lines.push("用法：/db ls · /db use <id>[:read|write] · /db add · /db test <id> · /db remove <id> · /db unlock · /db lock · /db cfg");
	lines.push("（交互菜单将在后续版本提供；写权限需 use <id>:write）");
	ctx.ui.notify(lines.join("\n"), "info");
}

// ── ls ─────────────────────────────────────────

async function listCmd(_pi: ExtensionAPI, ctx: ExtensionContext): Promise<void> {
	const file = loadConnections();
	const scope = readScope(ctx);
	if (file.connections.length === 0) {
		ctx.ui.notify("还没有任何连接。运行 /db add 添加第一个。", "info");
		return;
	}
	// 环境排序：dev → test → uat → prod（PROD 垫底标 🔒）
	const sorted = [...file.connections].sort(
		(a, b) => ENV_ORDER.indexOf(a.env) - ENV_ORDER.indexOf(b.env),
	);
	const lines = sorted.map((c) => {
		const entry = scope.find((e) => e.id === c.id);
		const eff = effectiveLevel(c, entry);
		const sel = eff === null ? "✗" : eff === "write" ? "W" : "✓";
		const lock = c.env === "prod" ? " 🔒PROD只读" : "";
		const live = getPool().sessions.get(poolKey(ctx.sessionManager.getSessionId(), c.id));
		return `${sel} ${c.id.padEnd(16)} ${c.label} [${c.type}] env=${c.env}${lock} max=${c.maxLevel}` +
			(c.host ? ` ${c.host}:${c.port}/${c.database}` : "") + (live ? " · 在线" : "");
	});
	ctx.ui.notify(lines.join("\n"), "info");
}

// ── unlock ─────────────────────────────────────

async function unlockCmd(ctx: ExtensionContext): Promise<void> {
	if (isUnlocked()) {
		ctx.ui.notify("已处于解锁状态。", "info");
		return;
	}
	const file = loadConnections();
	if (!file.kdf.salt) {
		ctx.ui.notify("还没有任何连接，无需解锁。运行 /db add 添加第一个连接时会设置主密码。", "info");
		return;
	}
	const probe = file.connections[0] ? { box: file.connections[0].secret, aad: aadOf(file.connections[0]) } : null;
	const res = await unlockMasterKey(ctx, {
		kdf: file.kdf,
		probe,
		timeoutSec: loadConfig().unlockPromptTimeoutSec,
		maxFailStreak: loadConfig().unlockMaxFailStreak,
	});
	if (res.ok) ctx.ui.notify("解锁成功，主密钥已缓存于本进程内存。", "info");
	else ctx.ui.notify(`解锁失败（${res.code}）：${res.message}`, "error");
}

// ── use / unuse ────────────────────────────────

async function useCmd(pi: ExtensionAPI, ctx: ExtensionContext, arg: string): Promise<void> {
	if (arg === "none") {
		saveScope(pi, []);
		await syncScope(pi, ctx, []);
		ctx.ui.notify("已清空本会话勾选。", "info");
		return;
	}
	const entry = parseUseArg(arg);
	if (!entry) {
		ctx.ui.notify("用法：/db use <id>[:read|write]（如 /db use pcms:write），或 /db use none 清空。", "warning");
		return;
	}
	const conn = getConnection(entry.id);
	if (!conn) {
		ctx.ui.notify(`连接 ${entry.id} 不存在。运行 /db ls 查看。`, "error");
		return;
	}
	// PROD 三层禁写的第 1 层（UI）：写档位直接降级为读，并说明原因
	if (conn.env === "prod" && entry.level === "write") {
		entry.level = "read";
		ctx.ui.notify("PROD 连接不可授予写权限，已按只读勾选。", "warning");
	}
	const scope = readScope(ctx).filter((e) => e.id !== entry.id);
	scope.push(entry);
	saveScope(pi, scope);
	await syncScope(pi, ctx, scope);
	const note =
		entry.level === "write"
			? `已勾选 ${entry.id}（写）。模型每次写操作仍会弹确认框。`
			: `已勾选 ${entry.id}（读）。`;
	ctx.ui.notify(note, "info");
}

async function unuseCmd(pi: ExtensionAPI, ctx: ExtensionContext, arg: string): Promise<void> {
	const id = arg.trim().toLowerCase();
	if (!id) {
		ctx.ui.notify("用法：/db unuse <id>", "warning");
		return;
	}
	const scope = readScope(ctx).filter((e) => e.id !== id);
	saveScope(pi, scope);
	await syncScope(pi, ctx, scope);
	ctx.ui.notify(`已取消勾选 ${id}。`, "info");
}

/** 保存作用域后的同步：刷新工具激活 + 退役被取消勾选的 DB 会话（§9.3） */
export async function syncScope(pi: ExtensionAPI, ctx: ExtensionContext, scope: ScopeEntry[]): Promise<void> {
	refreshToolActivation(pi, scope);
	const pool = getPool();
	const sid = ctx.sessionManager.getSessionId();
	const ids = new Set(scope.map((e) => e.id));
	// 退役所有「已不在线程勾选列表」的 DB 会话
	for (const live of [...pool.sessions.values()]) {
		if (live.key.startsWith(`${sid}:`) && !ids.has(live.connId)) {
			await retireSession(pool, live, "scope-cleared");
		}
	}
}

// ── add（连接向导） ─────────────────────────────

export async function addConnectionWizard(ctx: ExtensionContext): Promise<void> {
	if (!ctx.hasUI) {
		ctx.ui.notify("无界面模式无法使用向导。请用交互模式（TUI）。", "error");
		return;
	}
	const conns = loadConnections();
	const firstEver = !conns.kdf.salt; // 首条连接：表单里同时设置主密码
	const dialects = [...registry.values()];
	const defaultType = (dialects[0]?.id ?? "mysql") as StoredConnection["type"];
	const defaultDialect = registry.get(defaultType);
	if (!defaultDialect) return void ctx.ui.notify("没有可用方言。", "error");

	// ── 表单字段 ──（id 是后台随机字段，用户不起名；人类入口是显示名）──
	const rows: FormRow[] = [
		{ id: "label", label: "显示名", kind: "text", value: "", placeholder: "如 pcms 业务库", hint: "给人和模型看的可读名称；数据库连接的引用标识由后台自动生成", validate: (v) => v.trim() ? null : "显示名不能为空" },
		{ id: "type", label: "类型", kind: "enum", value: defaultType, choices: dialects.map((d) => d.id), hint: "数据库驱动类型" },
		{ id: "env", label: "环境", kind: "enum", value: "dev" as StoredConnection["env"], choices: ["dev", "test", "uat", "prod"], hint: "PROD 写权限被物理禁用（UI/逻辑/账号三层兜底）" },
		{ id: "host", label: "host", kind: "text", value: "", placeholder: "如 192.168.250.79", hint: "数据库主机地址" },
		{ id: "port", label: "port", kind: "number", value: String(defaultDialect.defaultPort), hint: "留默认即可（按类型自动填）", optional: true },
		{ id: "database", label: "数据库", kind: "text", value: "", placeholder: "如 pcms，留空=不绑定默认库", hint: "留空时 SQL 需写 库名.表名 全限定；db_schema 将列出全部库的表", optional: true },
		{ id: "user", label: "用户名", kind: "text", value: "", placeholder: "如 pi_ro", hint: "生产环境强烈建议只读账号（GRANT SELECT ONLY）" },
		{ id: "password", label: "密码", kind: "secret", value: "", hint: "数据库账号密码；只以 AES-GCM 密文保存，绑定连接身份（AAD）" },
		{
			id: "maxLevel", label: "上限权限", kind: "enum", value: "read",
			// 字段联动：PROD 时候选收窄为仅 read——交互层直接锁死，不给按到 write 的机会
			choices: (m) => (m.get("env") === "prod" ? ["read"] : ["read", "write"]),
			hint: "本连接最高可授予的档位；PROD 环境锁定只读",
			validate: (v, m) => (m.get("env") === "prod" && v === "write" ? "PROD 不可写" : null), // 提交兜底
		},
	];
	if (firstEver) {
		// 首条连接：主密码一并在此表单设置（不用提交后再弹框）
		rows.push({ id: "master", label: "主密码", kind: "secret", value: "", hint: "加密所有数据库密码的主密码（≥12 位）", validate: (v) => (v.length < 12 ? `至少 12 位（当前 ${v.length}）` : null) });
		rows.push({ id: "masterConfirm", label: "确认主密码", kind: "secret", value: "", hint: "再输一次", validate: (v, m) => (v !== m.get("master") ? "两次输入不一致" : null) });
	}

	// ── 表单内即测：草稿值建连，结果显示在行上 ──
	const testAction = {
		label: "测试连接",
		hint: "用以上草稿值即开即关地连一次（可跳过）",
		async run(vals: Map<string, string>, setResult: (s: string) => void): Promise<void> {
			const d = registry.get((vals.get("type") ?? defaultType) as StoredConnection["type"]);
			if (!d || !vals.get("host") || !vals.get("database") || !vals.get("user")) {
				setResult("✗ 先填 host / 数据库 / 用户名");
				return;
			}
			const cfg = toConnConfig(
				{
					id: vals.get("id") ?? "test", label: "draft", type: d.id,
					env: (vals.get("env") ?? "dev") as StoredConnection["env"],
					host: vals.get("host")!, port: parseInt(vals.get("port") || String(d.defaultPort), 10) || d.defaultPort,
					database: vals.get("database")!, user: vals.get("user")!,
					maxLevel: "read", secret: { iv: "", tag: "", ct: "" }, extra: {}, createdAt: Date.now(),
				},
				vals.get("password") ?? "",
			);
			const res = await d.testConnection(cfg);
			setResult(
				res.success
					? `✓ ${d.label} ${res.version}（${res.latency}）`
					: `✗ ${sanitizeError(res.error, { host: cfg.host ?? "", port: cfg.port ?? 0, user: cfg.username ?? "" })}`,
			);
		},
	};

	const result = await openForm(ctx, {
		title: firstEver ? "新增连接（同时设置主密码）" : "新增连接",
		rows,
		// 字段联动：环境切到 PROD → 上限权限立即归位 read（三重禁写的第①层前移到表单）
		onAnyChange: (rs) => {
			const envRow = rs.find((x) => x.id === "env");
			const maxRow = rs.find((x) => x.id === "maxLevel");
			if (envRow?.value === "prod" && maxRow && maxRow.value !== "read") maxRow.value = "read";
		},
		actions: [testAction],
	});
	if (!result || result.kind === "cancel") return;
	const v = result.values;

	// id 后台随机生成（c_ + hex）：引用句柄无语义，人类认知走 label
	const id = newConnId(conns.connections);
	const label = v.get("label")!.trim();
	const type = (v.get("type") ?? defaultType) as StoredConnection["type"];
	const env = (v.get("env") ?? "dev") as StoredConnection["env"];
	const host = v.get("host")!;
	const port = parseInt(v.get("port") || "", 10) || (registry.get(type)?.defaultPort ?? 3306);
	const database = v.get("database")!;
	const user = v.get("user")!;
	const password = v.get("password")!;
	// PROD 物理禁写：无视表单值
	const maxLevel: Level = env === "prod" ? "read" : ((v.get("maxLevel") ?? "read") as Level);

	// ── 主密钥：首条连接用表单里的主密码派生；已有配置则要求已解锁（或弹窗解锁）──
	const settings = loadConfig();
	let kdf = conns.kdf;
	if (firstEver) {
		kdf = newKdfParams();
		const key = await deriveKey(v.get("master")!, kdf);
		setCachedKey(key);
		setFailStreak(0);
	} else if (!isUnlocked()) {
		const probe = conns.connections[0] ? { box: conns.connections[0].secret, aad: aadOf(conns.connections[0]) } : null;
		const unlock = await unlockMasterKey(ctx, { kdf, probe, timeoutSec: settings.unlockPromptTimeoutSec, maxFailStreak: settings.unlockMaxFailStreak });
		if (!unlock.ok) return void ctx.ui.notify(`需要先解锁才能保存新连接（${unlock.code}）。`, "error");
	}
	const key = getCachedKey();
	if (!key) return void ctx.ui.notify("内部错误：主密钥缺失。", "error");

	// AAD 密封（绑定 host|port|user|database|env，此后改任一字段都需要重新输入主密码）
	const secret = sealSecret(key, password, aadOf({ host, port, user, database, env }));
	const conn: StoredConnection = { id, label, type, env, host, port, database, user, maxLevel, secret, extra: {}, createdAt: Date.now() };

	if (firstEver) {
		// 首次：kdf（含新 salt）与新连接一起落盘
		const file = loadConnections();
		file.kdf = kdf;
		file.connections = [...file.connections.filter((c) => c.id !== id), conn];
		saveConnections(file);
	} else {
		upsertConnection(conn);
	}

	ctx.ui.notify(
		`已保存连接 ${id}（${env}${maxLevel === "write" ? "，可写" : "，只读"}）。` +
			(env === "prod" ? "\n提醒：PROD 连接任何情况下都不可写，建议数据库侧也使用只读账号。" : ""),
		"info",
	);
	ctx.ui.notify(`本会话勾选它：/db → u 勾选连接`, "info");
}

// ── edit（编辑连接：表单预填，密码留空沿用旧密码） ──
//
// 与新增共用 FormShell：id 不出现在表单（对外标识不可改）；
// host/port/user/database/env 任一改动 → AAD 随之改变 → 密文用新 AAD 重封。
// 密码留空 = 沿用旧密文解出的明文（只改 host 等字段时不必重输数据库密码）。
export async function editConnectionWizard(ctx: ExtensionContext, id: string): Promise<void> {
	if (!ctx.hasUI) return;
	const old = getConnection(id);
	if (!old) return void ctx.ui.notify(`连接 ${id} 不存在。`, "error");
	const dialects = [...registry.values()];

	const rows: FormRow[] = [
		{ id: "label", label: "显示名", kind: "text", value: old.label, hint: "给人和模型看的可读名称" },
		{ id: "type", label: "类型", kind: "enum", value: old.type, choices: dialects.map((d) => d.id), hint: "数据库驱动类型" },
		{ id: "env", label: "环境", kind: "enum", value: old.env, choices: ["dev", "test", "uat", "prod"], hint: "改环境标签会改变 AAD，密文将重封" },
		{ id: "host", label: "host", kind: "text", value: old.host, hint: "改任一身份字段后，密文按新 AAD 重封" },
		{ id: "port", label: "port", kind: "number", value: String(old.port), optional: true },
		{ id: "database", label: "数据库", kind: "text", value: old.database, placeholder: "留空=不绑定默认库", hint: "留空时 SQL 需写 库名.表名 全限定；db_schema 将列出全部库的表", optional: true },
		{ id: "user", label: "用户名", kind: "text", value: old.user },
		{ id: "password", label: "密码", kind: "secret", value: "", optional: true, placeholder: "留空沿用当前密码", hint: "数据库账号密码；留空 = 沿用，输入 = 更新" },
		{
			id: "maxLevel", label: "上限权限", kind: "enum", value: old.maxLevel,
			// 字段联动：PROD 时候选收窄为仅 read（含环境从其他档切到 prod 的场景）
			choices: (m) => (m.get("env") === "prod" ? ["read"] : ["read", "write"]),
			hint: "本连接最高可授予的档位；PROD 环境锁定只读",
			validate: (v, m) => (m.get("env") === "prod" && v === "write" ? "PROD 不可写" : null),
		},
	];

	/** 草稿值的真实密码：输入了用输入的；留空且已解锁则解旧密文 */
	const resolvePassword = async (draft: string): Promise<string | null> => {
		if (draft) return draft;
		const key = getCachedKey();
		if (!key) return null;
		try {
			return unsealSecret(key, old.secret, aadOf(old));
		} catch {
			return null; // 旧密文解不开（理论上不可能，除非文件被改动）
		}
	};

	const testAction = {
		label: "测试连接",
		hint: "用草稿值即开即关连一次（密码留空时需已解锁以沿用旧密码）",
		async run(vals: Map<string, string>, setResult: (s: string) => void): Promise<void> {
			const d = registry.get((vals.get("type") ?? old.type) as StoredConnection["type"]);
			if (!d) return;
			const password = await resolvePassword(vals.get("password") ?? "");
			if (password === null) {
				setResult("✗ 密码留空但未解锁（先解锁或输入密码）");
				return;
			}
			const cfg = toConnConfig(
				{
					id: old.id, label: "draft", type: d.id,
					env: (vals.get("env") ?? old.env) as StoredConnection["env"],
					host: vals.get("host") ?? old.host,
					port: parseInt(vals.get("port") || String(d.defaultPort), 10) || d.defaultPort,
					database: vals.get("database") ?? old.database,
					user: vals.get("user") ?? old.user,
					maxLevel: "read", secret: { iv: "", tag: "", ct: "" }, extra: {}, createdAt: Date.now(),
				},
				password,
			);
			const res = await d.testConnection(cfg);
			setResult(
				res.success
					? `✓ ${d.label} ${res.version}（${res.latency}）`
					: `✗ ${sanitizeError(res.error, { host: cfg.host ?? "", port: cfg.port ?? 0, user: cfg.username ?? "" })}`,
			);
		},
	};

	const result = await openForm(ctx, {
		title: `编辑连接 · ${old.label}`,
		rows,
		onAnyChange: (rs) => {
			// 环境切到 PROD → 上限权限立即归位 read
			const envRow = rs.find((x) => x.id === "env");
			const maxRow = rs.find((x) => x.id === "maxLevel");
			if (envRow?.value === "prod" && maxRow && maxRow.value !== "read") maxRow.value = "read";
		},
		actions: [testAction],
	});
	if (!result || result.kind === "cancel") return;
	const v = result.values;

	const env = (v.get("env") ?? old.env) as StoredConnection["env"];
	const host = v.get("host") ?? old.host;
	const port = parseInt(v.get("port") || "", 10) || old.port;
	const database = v.get("database") ?? old.database;
	const user = v.get("user") ?? old.user;
	// PROD 物理禁写：无视表单值
	const maxLevel: Level = env === "prod" ? "read" : ((v.get("maxLevel") ?? "read") as Level);

	// 密码解析的时序（防数据损坏）：留空沿用旧密码 → 必须先有 key 才能解密旧密文。
	// 若未解锁，先弹窗解锁，成功后【重新】解密旧密文——否则 password 仍为 null，
	// 旧代码会把空字符串密封成新密码，直接毁掉该连接的凭据。
	const draft = v.get("password") ?? "";
	let password: string;
	let key = getCachedKey();
	if (draft) {
		password = draft;
		if (!key) {
			key = await unlockForEdit(ctx); // 有新密码但要加密，同样需要 key
			if (!key) return void ctx.ui.notify("需要先解锁才能重新密封连接。", "error");
		}
	} else {
		if (!key) {
			key = await unlockForEdit(ctx); // 沿用旧密码的前提：先解锁
			if (!key) {
				ctx.ui.notify("密码留空且当前未解锁，无法沿用旧密码。请先解锁（3 → 主密钥）再编辑，或在表单里输入密码。", "error");
				return;
			}
		}
		// 解锁成功后重新解密旧密文，拿真正的旧密码
		try {
			password = unsealSecret(key, old.secret, aadOf(old));
		} catch {
			return void ctx.ui.notify("旧密文无法解密（可能配置被改动），请在表单里直接输入数据库密码。", "error");
		}
	}

	// AAD 用新字段构造（改了身份字段，密文随之换绑）
	const secret = sealSecret(key, password, aadOf({ host, port, user, database, env }));
	const updated: StoredConnection = {
		...old, label: v.get("label") || old.id, env, host, port, database, user, maxLevel, secret,
	};
	upsertConnection(updated);
	ctx.ui.notify(`连接 ${old.id} 已更新（${env}${maxLevel === "write" ? "，可写" : "，只读"}）。`, "info");
}

/** 编辑时未解锁的兜底：走一次正常解锁弹窗 */
async function unlockForEdit(ctx: ExtensionContext): Promise<Buffer | null> {
	const file = loadConnections();
	if (!file.kdf.salt) return null;
	if (!isUnlocked()) {
		const probe = file.connections[0] ? { box: file.connections[0].secret, aad: aadOf(file.connections[0]) } : null;
		const settings = loadConfig();
		const unlock = await unlockMasterKey(ctx, { kdf: file.kdf, probe, timeoutSec: settings.unlockPromptTimeoutSec, maxFailStreak: settings.unlockMaxFailStreak });
		if (!unlock.ok) return null;
	}
	return getCachedKey();
}

export async function testConnectionById(ctx: ExtensionContext, arg: string): Promise<void> {
	const id = arg.trim().toLowerCase();
	const conn = getConnection(id);
	if (!conn) return void ctx.ui.notify(`连接 ${id} 不存在。`, "error");
	if (!isUnlocked()) return void ctx.ui.notify("请先 /db unlock（测试连接需要解密密码）。", "warning");
	const key = getCachedKey();
	if (!key) return;
	let password: string;
	try {
		password = unsealSecret(key, conn.secret, aadOf(conn));
	} catch {
		return void ctx.ui.notify("解密失败：主密码与该连接的密文不匹配（或连接定义被篡改后未重新加密）。", "error");
	}
	const dialect = registry.get(conn.type);
	if (!dialect) return;
	const res = await dialect.testConnection(toConnConfig(conn, password));
	if (res.success) ctx.ui.notify(`连接成功：${dialect.label} ${res.version}（${res.latency}）`, "info");
	else ctx.ui.notify(`连接失败：${sanitizeError(res.error, { host: conn.host, port: conn.port, user: conn.user })}`, "error");
}

export async function removeConnectionById(pi: ExtensionAPI, ctx: ExtensionContext, arg: string): Promise<void> {
	const id = arg.trim().toLowerCase();
	const conn = getConnection(id);
	if (!conn) return void ctx.ui.notify(`连接 ${id} 不存在。`, "error");
	const ok = await ctx.ui.confirm(`删除连接 ${id}（${conn.label}）？`, "只删除配置记录，不影响数据库。");
	if (!ok) return;
	removeConnection(id);
	// 同步作用域（若本会话勾选了它）
	const scope = readScope(ctx).filter((e) => e.id !== id);
	saveScope(pi, scope);
	refreshToolActivation(pi, scope);
	ctx.ui.notify(`已删除 ${id}。`, "info");
}

async function cfgCmd(ctx: ExtensionContext): Promise<void> {
	const c = loadConfig();
	const lines = [
		`主密码持久化：${c.masterPasswordPersistence}（process=每进程问一次；machine=DPAPI 落盘，第二批实现）`,
		`解锁弹窗超时：${c.unlockPromptTimeoutSec}s · 连续失败上限：${c.unlockMaxFailStreak}`,
		`DB 会话空闲回收：${c.sessionIdleSec}s · 最长存活：${c.sessionMaxAgeSec}s · 事务悬挂回滚：${c.txIdleRollbackSec}s`,
		`查询超时：${c.queryTimeoutSec}s · maxRows：${c.maxRows} · 确认策略：${c.confirmPolicy}`,
		`审计：${c.audit.enabled ? `开（${c.audit.dir}）` : "关"}`,
	];
	ctx.ui.notify(lines.join("\n"), "info");
}

