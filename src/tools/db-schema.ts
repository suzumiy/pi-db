// src/tools/db-schema.ts —— 元数据查询（list 列表 / describe 表结构）
// 走会话池复用长连接；list 支持 pattern（user%，表多时必用）。

import { Type } from "typebox";
import { effectiveLevel } from "../guard/permission.js";
import { errorOut, obtainSession, textOut, toolEnv, type ToolOutput } from "./common.js";
import { registry } from "../dialects/dialect.js";
import { toConnConfig } from "../config/connections.js";

export const dbSchemaTool = {
	name: "db_schema",
	label: "DB 结构",
	description:
		"查询数据库元数据。action=list 列出表（可选 pattern，SQL LIKE 语法如 'user%'）；action=describe 返回列名/类型/可空/默认值/主键/注释。",
	promptGuidelines: [
		"Use db_schema with action=list and a pattern when the database may contain many tables, instead of querying information_schema directly.",
	],
	parameters: Type.Object({
		action: Type.Union([Type.Literal("list"), Type.Literal("describe")], { description: "list=列表，describe=表结构" }),
		connection: Type.String({ description: "连接 ID（取 db_connections 返回的 id）" }),
		table: Type.Optional(Type.String({ description: "describe 时的表名" })),
		pattern: Type.Optional(Type.String({ description: "list 时的表名过滤（SQL LIKE，如 user%）" })),
	}),

	async execute(
		_toolCallId: string,
		params: { action: "list" | "describe"; connection: string; table?: string; pattern?: string },
		_signal: AbortSignal | undefined,
		_onUpdate: unknown,
		ctx: import("@earendil-works/pi-coding-agent").ExtensionContext,
	): Promise<ToolOutput> {
		const env = toolEnv(ctx);
		const conn = env.conns.connections.find((c) => c.id === params.connection);
		const scopeEntry = env.scope.find((e) => e.id === params.connection);
		if (!conn) return errorOut({ code: "E_UNKNOWN_CONN", message: "请调用 db_connections 查看本会话可用连接。" });
		// 勾选检查与 db_execute 同一条链（未勾选 → 不可见）
		if (effectiveLevel(conn, scopeEntry) === null) return errorOut({ code: "E_NOT_SELECTED", message: "" });

		const dialect = registry.get(conn.type);
		if (!dialect) return errorOut({ code: "E_UNKNOWN_CONN", message: `不支持的数据库类型：${conn.type}` });

		// 建连需要解密后的 ConnConfig——schema 查询只读，密码仅在建连瞬间使用
		const sessionRes = await obtainSession(env, ctx, conn);
		if (!sessionRes.ok) return sessionRes.error;
		const cfg = toConnConfig(conn, ""); // 列表/描述不依赖 cfg.password（连接已建立）

		if (params.action === "list") {
			const res = await dialect.listTablesOn(sessionRes.live.conn.client, cfg, params.pattern);
			if (!res.success) {
				return { ...textOut(`列出的表失败 (conn=${conn.label}): ${res.error}`), isError: true };
			}
			const lines = (res.tables ?? []).map(
				// schema 非空（未绑定默认库）时以 库名.表名 展示，模型可直接用于全限定引用
				(t) => `- ${t.schema ? `${t.schema}.` : ""}${t.name}${t.description ? ` —— ${t.description}` : ""}${t.type !== "TABLE" ? ` [${t.type}]` : ""}`,
			);
			return textOut(
				params.pattern
					? `表（pattern=${params.pattern}，${res.count ?? 0} 个）：\n${lines.join("\n")}`
					: `表（${res.count ?? 0} 个）：\n${lines.join("\n")}`,
				{ count: res.count ?? 0 },
			);
		}

		// describe
		if (!params.table) return errorOut({ code: "E_BAD_PARAMS", message: "describe 需要 table 参数。" });
		const res = await dialect.describeTableOn(sessionRes.live.conn.client, cfg, params.table);
		if (!res.success) {
			return { ...textOut(`describe 失败 (conn=${conn.label}): ${res.error}`), isError: true };
		}
		const lines = (res.columns ?? []).map(
			(c) =>
				`- ${c.name} ${c.type}${c.nullable ? "" : " NOT NULL"}${c.primaryKey ? " 主键" : ""}` +
				(c.default !== null && c.default !== undefined ? ` 默认=${c.default}` : "") +
				(c.comment ? ` —— ${c.comment}` : ""),
		);
		return textOut(`表 ${params.table}（${res.count ?? 0} 列）：\n${lines.join("\n")}`, { count: res.count ?? 0 });
	},
};
