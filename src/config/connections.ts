// src/config/connections.ts —— pi-db-connections.json 的读写
//
// 约束（设计文档 §5.1）：
//   - 文件里只有密文（secret 为 AES-256-GCM 密文盒），无明文凭据
//   - 写入必须原子（tmp → fsync → rename），防写一半进程死掉丢全部连接
//   - 读时按 mtime 缓存
//   - 内容损坏时抛错，不得静默清空（一次保存丢光全部连接是不可接受的失败模式）
//   - 增删改一律走「读最新 → 改 → 原子写回」，多进程并发写靠 mtime 校验提示重试（R5）

import { existsSync, readFileSync, renameSync, statSync, writeFileSync, openSync, closeSync, fsyncSync, mkdirSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import type { KdfParams } from "../crypto/master.js";
import { type SecretBox, connAad } from "../crypto/seal.js";
import type { ConnConfig, DbTypeId, Env, Level } from "../types.js";

export const CONNECTIONS_PATH = join(homedir(), ".pi", "agent", "pi-db-connections.json");

/** 连接定义（磁盘形态；密码只在 secret 密文盒里） */
export interface StoredConnection {
	/** 模型可见的唯一标识，只用 [a-z0-9_] */
	id: string;
	/** 模型可见的人类可读名 */
	label: string;
	type: DbTypeId;
	env: Env;
	host: string;
	port: number;
	database: string;
	user: string;
	/** read | write（prod 会被逻辑层强制降级为 read，无论此值是什么） */
	maxLevel: Level;
	secret: SecretBox;
	/** 驱动附加参数（如达梦的 { "loginEncrypt": false }，M5 使用） */
	extra: Record<string, unknown>;
	createdAt: number;
}

export interface ConnectionsFile {
	version: 1;
	kdf: KdfParams;
	connections: StoredConnection[];
}

// ── mtime 缓存 ────────────────────────────────

let cachedMtimeMs: number | null = null;
let cachedFile: ConnectionsFile | null = null;

/** 读取连接文件。损坏 → 抛错（绝不静默清空）。mtime 未变 → 返回缓存 */
export function loadConnections(path: string = CONNECTIONS_PATH): ConnectionsFile {
	let mtimeMs: number | null = null;
	try {
		mtimeMs = statSync(path).mtimeMs;
	} catch {
		mtimeMs = null;
	}
	if (cachedFile && cachedMtimeMs === mtimeMs && mtimeMs !== null) return cachedFile;

	if (!existsSync(path)) {
		// 尚未初始化：空文件（调用方决定是否引导 /db add）
		return { version: 1, kdf: { algo: "scrypt", N: 32768, r: 8, p: 1, salt: "" }, connections: [] };
	}
	const raw = readFileSync(path, "utf8");
	let parsed: ConnectionsFile;
	try {
		parsed = JSON.parse(raw) as ConnectionsFile;
	} catch (err) {
		// 关键决策：配置损坏必须抛错让用户知道，静默清空等于一次保存丢光全部连接
		throw new Error(
			`pi-db-connections.json 内容损坏（不是合法 JSON），请手工检查：${path}` +
				`（本扩展不会自动清空它）`,
		);
	}
	if (parsed.version !== 1 || !Array.isArray(parsed.connections)) {
		throw new Error(`pi-db-connections.json 结构不符（version=${parsed.version}），请手工检查：${path}`);
	}
	cachedMtimeMs = mtimeMs;
	cachedFile = parsed;
	return parsed;
}

/** 原子写：同目录 tmp → fsync → rename（rename 在同目录下才是原子的） */
function atomicWrite(path: string, text: string): void {
	const dir = dirname(path);
	mkdirSync(dir, { recursive: true });
	const tmp = join(dir, `.pi-db-connections.${process.pid}.tmp`);
	const fd = openSync(tmp, "w");
	try {
		writeFileSync(fd, text, "utf8");
		fsyncSync(fd); // 确保 rename 前数据已落盘
	} finally {
		closeSync(fd);
	}
	renameSync(tmp, path);
}

/** 保存连接文件（原子写 + 失效缓存） */
export function saveConnections(file: ConnectionsFile, path: string = CONNECTIONS_PATH): void {
	// 写前检测并发修改（R5）：磁盘 mtime 比内存缓存新，说明另一个 pi 进程写过
	if (cachedMtimeMs !== null) {
		try {
			if (statSync(path).mtimeMs !== cachedMtimeMs) {
				throw new Error("pi-db-connections.json 已被其他进程修改，请重试本次操作（并发写保护）");
			}
		} catch (err) {
			if (err instanceof Error && err.message.includes("并发写保护")) throw err;
			/* 文件不存在等场景继续写 */
		}
	}
	atomicWrite(path, JSON.stringify(file, null, "\t") + "\n");
	// 更新缓存
	try {
		cachedMtimeMs = statSync(path).mtimeMs;
	} catch {
		cachedMtimeMs = null;
	}
	cachedFile = file;
}

/** 内部缓存失效（测试/手工改文件后强制重读） */
export function invalidateConnectionsCache(): void {
	cachedMtimeMs = null;
	cachedFile = null;
}

// ── 增删改（读最新 → 改 → 写回） ────────────────

export function upsertConnection(conn: StoredConnection, path: string = CONNECTIONS_PATH): void {
	const file = loadConnections(path);
	const idx = file.connections.findIndex((c) => c.id === conn.id);
	if (idx >= 0) file.connections[idx] = conn;
	else file.connections.push(conn);
	saveConnections(file, path);
}

export function removeConnection(id: string, path: string = CONNECTIONS_PATH): boolean {
	const file = loadConnections(path);
	const before = file.connections.length;
	file.connections = file.connections.filter((c) => c.id !== id);
	if (file.connections.length === before) return false;
	saveConnections(file, path);
	return true;
}

export function getConnection(id: string, path: string = CONNECTIONS_PATH): StoredConnection | null {
	return loadConnections(path).connections.find((c) => c.id === id) ?? null;
}

// ── 密文 AAD 与方言适配 ────────────────────────

/** 连接身份 → AAD（seal.ts 的绑定材料：改 host/port/user/database/env 任一项，旧密文即失效） */
export function aadOf(c: Pick<StoredConnection, "host" | "port" | "user" | "database" | "env">): Buffer {
	return connAad({ host: c.host, port: c.port, user: c.user, database: c.database, env: c.env });
}

/** StoredConnection → 方言 ConnConfig（运行期形态；明文密码仅存在于本转换结果中） */
export function toConnConfig(c: StoredConnection, password: string): ConnConfig {
	return {
		id: c.id,
		name: c.label,
		type: c.type,
		host: c.host,
		port: c.port,
		username: c.user,
		password,
		database: c.database,
		envTag: c.env,
		// 连接级只读的运行期形态：maxLevel=read 意味着该连接永远只接受查询
		forceReadonly: c.maxLevel === "read",
		extra: c.extra,
		createdAt: new Date(c.createdAt).toISOString(),
	};
}

/** 随机生成连接 ID（后台字段，用户不再起名）：c_ + 8 hex，天然满足 [a-z0-9_] 约束。
 *  id 只是引用句柄——模型靠 db_connections 查表取 id，不靠语义；人类入口是 label。 */
export function newConnId(existing: { id: string }[]): string {
	const taken = new Set(existing.map((c) => c.id));
	for (;;) {
		const id = `c_${randomBytes(4).toString("hex")}`;
		if (!taken.has(id)) return id; // 32bit 随机 + 冲突重试，实际不可撞
	}
}

/** 校验连接 ID 合法性（文本路径 /db use 的参数校验）：[a-z0-9_]，防注入与显示混乱 */
export function isValidConnId(id: string): boolean {
	return /^[a-z0-9_]{1,32}$/.test(id);
}
