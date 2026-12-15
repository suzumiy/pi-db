// src/tools/db-connections.ts —— 列出本会话可用的数据库连接
//
// 铁律（§8.1）：返回绝不包含 host / port / user / database / 密文 / maxLevel 原始值。
// 未勾选的连接对模型不可见（§4.2），因此本工具只列 scope 内的连接。

import { Type } from "typebox";
import { effectiveLevel } from "../guard/permission.js";
import { peek, poolKey } from "../session/pool.js";
import { toolEnv, textOut, type ToolOutput } from "./common.js";

export const dbConnectionsTool = {
	name: "db_connections",
	label: "DB 连接",
	description:
		"列出本会话可用的数据库连接及其生效权限。写操作需要用户在 /db 中勾选写权限。无参数。",
	promptSnippet: "列出本会话可用的数据库连接与权限",
	promptGuidelines: [
		"Use db_connections to discover which database connections are available in this session before any db_execute/db_schema call.",
	],
	parameters: Type.Object({}),

	async execute(_toolCallId: string, _params: Record<string, never>, _signal: AbortSignal | undefined, _onUpdate: unknown, ctx: import("@earendil-works/pi-coding-agent").ExtensionContext): Promise<ToolOutput> {
		const env = toolEnv(ctx);
		const lines: string[] = [];
		for (const entry of env.scope) {
			const conn = env.conns.connections.find((c) => c.id === entry.id);
			if (!conn) continue; // 连接已被删除，跳过（下次 /db use 会清理）
			const level = effectiveLevel(conn, entry);
			if (level === null) continue;
			const live = peek(env.sessionId, conn.id);
			const lock = conn.env === "prod" ? "🔒PROD只读" : "";
			const levelDesc = level === "write" ? "读写" : "只读";
			lines.push(
				`- ${conn.id}（${conn.label}）[${conn.type}] 环境:${conn.env} 权限:${levelDesc}${lock ? ` ${lock}` : ""}` +
					(live ? ` · 会话在线（句柄 ${conn.id}，空闲 ${Math.round((Date.now() - live.lastUsedAt) / 1000)}s）` : " · 会话未建立（首次查询时自动建立）"),
			);
		}
		const body =
			lines.length === 0
				? "本会话未勾选任何连接。请用户运行 /db 勾选（use）连接后，数据库工具才可用。"
				: lines.join("\n");
		const hint = env.scope.some((e) => e.level === "read")
			? "\n提示：写操作需用户在 /db 中把该连接勾选为写（use <id>:write）。生产环境（PROD）连接物理禁写。"
			: "";
		return textOut(`本会话可用连接：\n${body}${hint}`, {
			count: lines.length,
			poolSize: [...new Set(env.scope.map((e) => poolKey(env.sessionId, e.id)))].length,
		});
	},
};
