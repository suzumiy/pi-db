// src/tools/db-session.ts —— DB 会话管理（open / status / close）
//
// 一般模型不需要调用（db_execute/db_schema 会自动取会话）。
// status 返回句柄与剩余空闲时间；close 退役本会话对该连接的 DB 会话。

import { Type } from "typebox";
import { effectiveLevel } from "../guard/permission.js";
import { errorOut, obtainSession, textOut, toolEnv, type ToolOutput } from "./common.js";
import { peek, poolKey } from "../session/pool.js";
import { getPool } from "../session/pool.js";
import { retireSession } from "../session/retire.js";

export const dbSessionTool = {
	name: "db_session",
	label: "DB 会话",
	description:
		"管理本会话的数据库连接会话。action=open 显式建立（通常不需要，执行时自动建立）；status 查看句柄与剩余空闲时间；close 主动关闭。一般无需调用。",
	parameters: Type.Object({
		action: Type.Union([Type.Literal("open"), Type.Literal("status"), Type.Literal("close")], { description: "open/status/close" }),
		connection: Type.String({ description: "连接 ID（取 db_connections 返回的 id）" }),
	}),

	async execute(
		_toolCallId: string,
		params: { action: "open" | "status" | "close"; connection: string },
		_signal: AbortSignal | undefined,
		_onUpdate: unknown,
		ctx: import("@earendil-works/pi-coding-agent").ExtensionContext,
	): Promise<ToolOutput> {
		const env = toolEnv(ctx);
		const conn = env.conns.connections.find((c) => c.id === params.connection);
		const scopeEntry = env.scope.find((e) => e.id === params.connection);
		if (!conn) return errorOut({ code: "E_UNKNOWN_CONN", message: "请调用 db_connections 查看本会话可用连接。" });
		if (effectiveLevel(conn, scopeEntry) === null) return errorOut({ code: "E_NOT_SELECTED", message: "" });

		if (params.action === "status") {
			const live = peek(env.sessionId, conn.id);
			if (!live) return textOut(`连接 ${conn.label} 的 DB 会话未建立（首次查询时自动建立）。`);
			const idleLeft = Math.max(0, Math.round((env.settings.sessionIdleSec * 1000 - (Date.now() - live.lastUsedAt)) / 1000));
			return textOut(
				`连接 ${conn.label} 会话在线：句柄 ${conn.label}，空闲剩余 ${idleLeft}s，` +
					`事务中=${live.inTransaction ? "是" : "否"}。`,
			);
		}

		if (params.action === "open") {
			const res = await obtainSession(env, ctx, conn);
			if (!res.ok) return res.error;
			return textOut(`连接 ${conn.label} 的 DB 会话已建立。`);
		}

		// close：退役（悬挂事务会被强制回滚后再关闭）
		const pool = getPool();
		const live = pool.sessions.get(poolKey(env.sessionId, conn.id));
		if (!live) return textOut(`连接 ${conn.label} 的 DB 会话本就不在线。`);
		await retireSession(pool, live, "model-close");
		return textOut(`连接 ${conn.label} 的 DB 会话已关闭。`);
	},
};
