// src/guard/permission.ts —— 四层权限链（设计文档 §4）
//
// ① 环境约束：env === "prod" → 强制 read（最高优先级，不可绕过）
// ② 连接约束：conn.maxLevel
// ③ 会话约束：scope[connId].level（默认 read）
// ④ 语句判定：读白名单（readonly-sql.ts / dialect.isAllowed）
//
// 生效权限 = 四层取最严。PROD 的强制降级是硬编码逻辑：
// 无视配置文件的 maxLevel、无视会话勾选的 level——这是第二层防线
//（第一层 UI 三态勾选退化，第三层是数据库侧只读账号）。

import type { Level, Env } from "../types.js";
import type { ScopeEntry } from "../config/scope.js";

/** 生效权限：未勾选 → null（连接对模型不可见）；其余取最严 */
export function effectiveLevel(
	conn: { env: Env; maxLevel: Level },
	scopeEntry: ScopeEntry | undefined,
): Level | null {
	if (!scopeEntry) return null; // 未勾选 → 不可见，工具层直接拒绝
	if (conn.env === "prod") return "read"; // ① 硬约束，最高优先级
	// ② 连接上限 与 ③ 会话授予 都为 write 才是 write
	if (conn.maxLevel === "write" && scopeEntry.level === "write") return "write";
	return "read";
}

/**
 * 写被拒时区分拒绝原因（错误码不同、审计事件也不同）：
 *   prod        → E_READONLY_PROD（审计 denied_write，§3.2 要求所有 PROD 写尝试落审计）
 *   maxLevel    → E_READONLY_CONN
 *   scope 默认  → E_READONLY_SESSION
 */
export function readonlyReason(conn: { env: Env; maxLevel: Level }): "prod" | "conn" | "session" {
	if (conn.env === "prod") return "prod";
	if (conn.maxLevel === "read") return "conn";
	return "session";
}
