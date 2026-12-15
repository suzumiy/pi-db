// src/tools/register.ts —— 工具注册与可见性管理
//
// 四个工具全部 exposure: "direct"（§8：不能用 codemode 曝光，否则 setActiveTools 隐藏无效，
// 且防模型借 codemode 绕过工具禁用——防线 A7）。
// 激活策略：无勾选 → 只留 db_connections（模型能看到引导）；有勾选 → 四个全开。
// 作用域保存/恢复时刷新（session_start、/db use、/db remove）。

import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { readScope, type ScopeEntry } from "../config/scope.js";
import { dbConnectionsTool } from "./db-connections.js";
import { dbExecuteTool } from "./db-execute.js";
import { dbSchemaTool } from "./db-schema.js";
import { dbSessionTool } from "./db-session.js";

export const DB_TOOLS = ["db_connections", "db_session", "db_execute", "db_schema"] as const;

type AnyToolDef = Parameters<ExtensionAPI["registerTool"]>[0];

export function registerDbTools(pi: ExtensionAPI): void {
	// defaultActive:false：注册不激活，由作用域控制可见性（防未勾选时模型就能摸到工具）
	pi.registerTool({ ...dbConnectionsTool, exposure: "direct", defaultActive: false } as unknown as AnyToolDef);
	pi.registerTool({ ...dbSessionTool, exposure: "direct", defaultActive: false } as unknown as AnyToolDef);
	pi.registerTool({ ...dbExecuteTool, exposure: "direct", defaultActive: false } as unknown as AnyToolDef);
	pi.registerTool({ ...dbSchemaTool, exposure: "direct", defaultActive: false } as unknown as AnyToolDef);
}

/** 按作用域刷新工具可见性（§9.3：保存 → appendEntry → setActiveTools） */
export function refreshToolActivation(pi: ExtensionAPI, scope: ScopeEntry[]): void {
	const want: string[] = scope.length > 0 ? [...DB_TOOLS] : ["db_connections"];
	const current = pi.getActiveTools();
	// 先摘除全部 DB 工具再按需加回，保证「取消勾选立即不可见」
	const next = current.filter((t) => !(DB_TOOLS as readonly string[]).includes(t));
	pi.setActiveTools([...new Set([...next, ...want])]);
}

/** session_start 时的便捷入口：回放作用域并刷新 */
export function restoreActivationFromSession(pi: ExtensionAPI, ctx: ExtensionContext): void {
	refreshToolActivation(pi, readScope(ctx));
}
