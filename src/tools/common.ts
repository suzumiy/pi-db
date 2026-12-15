// src/tools/common.ts —— 工具层共享辅助
//
// 工具结果的铁律（设计文档 §8/§11）：
//   返回值绝不包含 host / port / user / database / 密文 / maxLevel 原始值；
//   错误只列本会话可见的连接（防线 #10：不学参考实现列全局清单）。

import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import type { PluginConfig } from "../config/plugin.js";
import { type ConnectionsFile, type StoredConnection, loadConnections, aadOf, toConnConfig } from "../config/connections.js";
import { loadConfig } from "../config/plugin.js";
import { readScope, type ScopeEntry } from "../config/scope.js";
import { type ToolError } from "../errors.js";
import { getCachedKey, unlockMasterKey } from "../crypto/master.js";
import { type SecretBox, unsealSecret, SealError } from "../crypto/seal.js";
import { acquire, peek, type LiveSession } from "../session/pool.js";
import { registry, type Dialect } from "../dialects/dialect.js";
import { sanitizeError } from "../guard/sanitize.js";
import type { ExecOpts } from "../types.js";

/** 每个工具执行时先构造这个（读配置/作用域/会话 ID） */
export interface ToolEnv {
	settings: PluginConfig;
	conns: ConnectionsFile;
	scope: ScopeEntry[];
	sessionId: string;
	execOpts: ExecOpts;
}

export function toolEnv(ctx: ExtensionContext): ToolEnv {
	const settings = loadConfig();
	const conns = loadConnections();
	const scope = readScope(ctx);
	const sessionId = ctx.sessionManager.getSessionId();
	return {
		settings,
		conns,
		scope,
		sessionId,
		execOpts: { readonly: true, maxRows: settings.maxRows, timeoutSec: settings.queryTimeoutSec },
	};
}

// ── 工具结果包装 ────────────────────────────────

export interface ToolOutput {
	content: { type: "text"; text: string }[];
	details: Record<string, unknown>;
	isError?: boolean;
}

export function textOut(text: string, details: Record<string, unknown> = {}): ToolOutput {
	return { content: [{ type: "text", text }], details };
}

export function errorOut(e: ToolError): ToolOutput {
	return { content: [{ type: "text", text: `错误 ${e.code}: ${e.message}` }], details: { code: e.code }, isError: true };
}

// ── 会话获取（解锁 → 解密 → acquire） ───────────

export type SessionResult = { ok: true; live: LiveSession } | { ok: false; error: ToolOutput };

/** 取用（或建立）本会话对某条连接的 DB 会话。
 *  已有活会话 → 直接复用（跳过解锁，模型连等待都看不到）；
 *  没有 → 解锁（单飞弹窗）→ AAD 解密密码 → 建连。 */
export async function obtainSession(
	env: ToolEnv,
	ctx: ExtensionContext,
	conn: StoredConnection,
): Promise<SessionResult> {
	const existing = peek(env.sessionId, conn.id);
	if (existing) return { ok: true, live: existing };

	// 未初始化（kdf.salt 为空 = 从未 /db add 过）
	if (!env.conns.kdf.salt) {
		return { ok: false, error: errorOut({ code: "E_NOT_INITIALIZED", message: "" }) };
	}

	// key 缓存未命中 → 解锁（工具等待而非报错；单飞：并行调用只弹一次框）
	let key = getCachedKey();
	if (!key) {
		const probe = env.conns.connections[0]
			? { box: env.conns.connections[0].secret, aad: aadOf(env.conns.connections[0]) }
			: null;
		const unlock = await unlockMasterKey(ctx, {
			kdf: env.conns.kdf,
			probe,
			timeoutSec: env.settings.unlockPromptTimeoutSec,
			maxFailStreak: env.settings.unlockMaxFailStreak,
		});
		if (!unlock.ok) return { ok: false, error: errorOut({ code: unlock.code, message: unlock.message }) };
		key = getCachedKey();
		if (!key) return { ok: false, error: errorOut({ code: "E_LOCKED", message: "" }) };
	}

	// AAD 解密：GCM 校验失败 = 主密码错误 或 连接身份被篡改（host/port/user/database/env 任一被改）
	let password: string;
	try {
		password = unsealSecret(key, conn.secret, aadOf(conn));
	} catch (err) {
		if (err instanceof SealError) {
			return {
				ok: false,
				error: errorOut({
					code: "E_MASTER_WRONG",
					message:
						"该连接的密文与当前主密码/AAD 不匹配：要么主密码错误，要么连接定义（host/port/user/database/env）在加密后被篡改。请用户运行 /db 重新输入主密码或重新编辑该连接。",
				}),
			};
		}
		throw err;
	}

	const dialect = registry.get(conn.type);
	if (!dialect) {
		return { ok: false, error: errorOut({ code: "E_UNKNOWN_CONN", message: `不支持的数据库类型：${conn.type}（本版本支持 mysql）` }) };
	}

	const cfg = toConnConfig(conn, password);
	try {
		const live = await acquire(cfg, dialect, env.sessionId, env.execOpts);
		return { ok: true, live };
	} catch (err) {
		return {
			ok: false,
			error: errorOut({
				code: "E_CONN_FAILED",
				// 脱敏：不含 host/user/DSN（sanitizeError 剥连接身份字面量）
				message: `（${dialect.label}）${sanitizeError(err, { host: conn.host, port: conn.port, user: conn.user })}`,
			}),
		};
	}
}

/** 结果集格式化（§8.3 的文本形态） */
export function formatQueryResult(
	conn: StoredConnection,
	result: { success: boolean; columns?: string[]; rows?: unknown[][]; rowCount?: number; duration?: string; error?: string; truncated?: boolean },
	maxRows: number,
): string {
	// 执行反馈显示 label（id 是随机后台字段，对人无信息量）；id 仅存于审计
	const envTag = `conn=${conn.label}, env=${conn.env}`;
	if (!result.success) {
		return `执行失败 (${envTag}, ${result.duration ?? "?"}): ${result.error ?? "未知错误"}`;
	}
	const cols = result.columns ?? [];
	if (cols.length === 0) {
		// 写操作：rowCount = 影响行数
		return `写入完成 (${envTag}, ${result.duration ?? "?"}, 影响 ${result.rowCount ?? 0} 行)`;
	}
	const lines: string[] = [];
	lines.push(`查询完成 (${envTag}, ${result.duration ?? "?"}, ${result.rowCount ?? 0} 行${result.truncated ? `，已截取前 ${maxRows} 行` : ""})`);
	lines.push(`列: ${cols.join(" | ")}`);
	lines.push("--------------------------------");
	for (const row of result.rows ?? []) {
		lines.push(row.map((cell) => (cell === null ? "NULL" : String(cell))).join(" | "));
	}
	if (result.truncated) {
		lines.push(`（结果超过 maxRows=${maxRows} 已截断；如需全部请加 LIMIT 或提示用户调大 /db 设置中的 maxRows）`);
	}
	return lines.join("\n");
}

export type { SecretBox, Dialect };
