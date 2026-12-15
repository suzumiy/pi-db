// src/tools/db-execute.ts —— 执行 SQL（核心工具）
//
// 流程（设计文档 §4/§8.3）：
//   勾选检查 → 四层权限 → 语句裁决（DROP 硬禁 / 读白名单）→ reason 必填 →
//   写确认弹窗 → 解锁/建连 → 执行 → 审计 → 脱敏格式化返回
//
// 审计事件：denied_write（PROD 写尝试，§3.2 强制）/ write_denied / write_confirmed /
//           write_executed（含 ok 与影响行数）。
// 错误文案只列本会话可见连接；一切返回值不含 host/user/DSN/密文。

import { Type } from "typebox";
import { Text } from "@earendil-works/pi-tui";
import type { Theme } from "@earendil-works/pi-coding-agent";
import { appendAudit } from "../audit.js";
import { effectiveLevel, readonlyReason } from "../guard/permission.js";
import { decide, writeRequiresReason } from "../guard/readonly-sql.js";
import { errorOut, formatQueryResult, obtainSession, textOut, toolEnv, type ToolOutput } from "./common.js";
import { executeOnSession } from "../session/pool.js";
import { registry } from "../dialects/dialect.js";
import { splitStatements } from "../dialects/sql-text.js";
import { loadConnections } from "../config/connections.js";
import { sanitizeError } from "../guard/sanitize.js";
import { toolError } from "../errors.js";

export const dbExecuteTool = {
	name: "db_execute",
	label: "执行 SQL",
	description:
		"在指定连接上执行 SQL。connection 取 db_connections 返回的 id。sql 只接受字符串数组：每个元素必须是一条完整语句（元素内含多条会被拒绝）；" +
		"多条时按顺序串行执行，全部结果按 [序号/总数] 返回，任一条失败即中止并给出断点。只读连接只接受查询语句（SELECT/SHOW/DESCRIBE/EXPLAIN 等）；" +
		"写操作（INSERT/UPDATE/DELETE/DDL/事务）必须提供 reason（动机与影响范围），并经用户确认。DROP 语句被硬禁。",
	promptGuidelines: [
		"Use db_execute for database queries. Check db_connections first for available connection ids and their permission levels.",
		"db_execute sql is an array; each element must be exactly one statement. Multi-statement runs return numbered results.",
		"db_execute write operations require a reason explaining motivation and impact scope.",
	],
	parameters: Type.Object({
		connection: Type.String({ description: "连接 ID（取 db_connections 返回的 id）" }),
		sql: Type.Array(Type.String({ description: "一条完整 SQL 语句（不要在元素内塞多条）" }), { description: "要执行的语句数组，按顺序串行执行", minItems: 1 }),
		reason: Type.Optional(Type.String({ description: "写操作必填：动机与影响范围" })),
	}),

	// TUI 头部行：id 反查 label 展示（参数展开区的 connection: <id> 是原始入参，保留）
	renderCall(args: { connection?: string; sql?: string[] }, theme: Theme, _context: unknown) {
		const text = new Text("", 0, 0);
		const connId = args.connection ?? "";
		let content = theme.fg("toolTitle", theme.bold("db_execute "));
		// 头部行显示 label（id 是随机后台字段，对人无信息量；连接不存在时回退原值）
		const found = loadConnections().connections.find((c) => c.id === connId);
		content += theme.fg("muted", found?.label ?? connId);
		const n = args.sql?.length ?? 0;
		if (n > 1) content += theme.fg("dim", ` · ${n} 条语句`);
		text.setText(content);
		return text;
	},

	async execute(
		_toolCallId: string,
		params: { connection: string; sql: string[]; reason?: string },
		_signal: AbortSignal | undefined,
		_onUpdate: unknown,
		ctx: import("@earendil-works/pi-coding-agent").ExtensionContext,
	): Promise<ToolOutput> {
		const env = toolEnv(ctx);
		const auditBase = { session: env.sessionId };

		// ── ① 勾选检查（未勾选 → 连接对模型不可见） ──
		const conn = env.conns.connections.find((c) => c.id === params.connection);
		const scopeEntry = env.scope.find((e) => e.id === params.connection);
		if (!conn) {
			// 只列本会话可见的连接（防线 #10：绝不列全局清单）
			const visible = env.scope.map((e) => e.id).join(", ");
			return errorOut({ code: "E_UNKNOWN_CONN", message: visible ? `本会话可见的连接：${visible}` : "本会话未勾选任何连接，请用户运行 /db 勾选。" });
		}
		const level = effectiveLevel(conn, scopeEntry);
		if (level === null) {
			return errorOut(toolError("E_NOT_SELECTED"));
		}

		// ── ② 元素验证（P0-1 用户共识：只接受数组，模型负责分条、程序把关边界）──
		//     元素内实际含多条语句 → 直接报错（参数错误）：模型拆分踩坑（如把
		//     含分号的字符串字面量拆破）在此被硬性拦下并给出可执行指引
		for (let i = 0; i < params.sql.length; i++) {
			const inner = splitStatements(params.sql[i]!);
			if (inner.length === 0) {
				return errorOut({ code: "E_BAD_PARAMS", message: `元素 ${i + 1} 为空语句，请去掉空元素` });
			}
			if (inner.length > 1) {
				return errorOut({
					code: "E_BAD_PARAMS",
					message: `元素 ${i + 1} 实际包含 ${inner.length} 条语句（可能把含分号的字符串字面量拆开了）。多条 SQL 请拆成数组的多个元素；字面量内的分号保持在同一元素内即可安全执行`,
				});
			}
		}

		// ── ③ 语句裁决（DROP 硬禁 / 读白名单；整批拼接判定，语义与逐条等价）──
		const dialect = registry.get(conn.type);
		if (!dialect) return errorOut({ code: "E_UNKNOWN_CONN", message: `不支持的数据库类型：${conn.type}（本版本支持 mysql）` });
		const joined = params.sql.join("; ");
		const verdict = dialect.isAllowed(joined, level === "read");
		if (!verdict.ok) {
			const isDrop = verdict.summary?.startsWith("DROP") ?? false;
			if (isDrop) {
				// 永禁语句：任何权限、任何环境直接拒绝并审计
				appendAudit({ ...auditBase, event: "write_denied", conn: conn.id, env: conn.env, level, sql: joined.slice(0, 200), detail: "DROP 硬禁" });
				return errorOut(toolError("E_SQL_BLOCKED"));
			}
			// 只读下的写尝试：按拒绝原因区分错误码与审计事件
			const why = readonlyReason(conn);
			if (why === "prod") {
				// §3.2：所有 PROD 上的写尝试都必须落审计（异常信号，值得留痕）
				appendAudit({ ...auditBase, event: "denied_write", conn: conn.id, env: "prod", level, sql: joined.slice(0, 200) });
				return errorOut(toolError("E_READONLY_PROD"));
			}
			appendAudit({ ...auditBase, event: "write_denied", conn: conn.id, env: conn.env, level, sql: joined.slice(0, 200), detail: `reason=${why}` });
			return errorOut(toolError(why === "conn" ? "E_READONLY_CONN" : "E_READONLY_SESSION"));
		}

		// ── ③ 写操作三道门槛：reason 必填 ──
		if (writeRequiresReason(verdict, params.reason)) {
			return errorOut(toolError("E_REASON_REQUIRED"));
		}

		// ── ④ 写操作三道门槛：确认弹窗 ──
		if (verdict.isWrite) {
			const action = decide(verdict, env.settings.confirmPolicy, verdict.highRisk);
			if (action === "confirm") {
				if (!ctx.hasUI) {
					// 无界面模式（pi -p / JSON）：有意降级，写操作必须拒绝（§9.4）
					appendAudit({ ...auditBase, event: "write_denied", conn: conn.id, env: conn.env, level, sql: joined.slice(0, 200), detail: "no-ui" });
					return errorOut(toolError("E_NO_UI"));
				}
				// 确认框展示：reason + 影响摘要 + 高亮 SQL + 目标环境（§4.3）
				const riskTag = verdict.highRisk ? "【高风险】" : "";
				const preview = joined.length > 500 ? joined.slice(0, 500) + "…" : joined;
				const confirmed = await ctx.ui.confirm(
					`${riskTag}写操作确认（连接 ${conn.id}，环境 ${conn.env.toUpperCase()}）`,
					`理由：${params.reason ?? ""}\n语句：${verdict.summary ?? ""}\n\n${preview}\n\n确认执行？（Esc/取消 = 拒绝）`,
				);
				if (!confirmed) {
					appendAudit({ ...auditBase, event: "write_denied", conn: conn.id, env: conn.env, level, sql: joined.slice(0, 200), reason: params.reason, detail: "user-rejected" });
					return errorOut(toolError("E_WRITE_CANCELLED"));
				}
				appendAudit({ ...auditBase, event: "write_confirmed", conn: conn.id, env: conn.env, level, sql: joined, reason: params.reason });
			}
		}

		// ── ⑤ 解锁/建连（工具等待而非报错；单飞解锁只弹一次框） ──
		const sessionRes = await obtainSession(env, ctx, conn);
		if (!sessionRes.ok) return sessionRes.error;

		// ── ⑥ 执行 ──
		const batch = await executeOnSession(sessionRes.live, params.sql, {
			...env.execOpts,
			readonly: level === "read",
		});

		// ── ⑦ 写操作执行后审计（含结果；rows 为整批影响行数合计） ──
		if (verdict.isWrite) {
			appendAudit({
				...auditBase,
				event: "write_executed",
				conn: conn.id,
				env: conn.env,
				level,
				sql: joined,
				reason: params.reason,
				rows: batch.results.reduce((n, r) => n + (r.result.rowCount ?? 0), 0),
				ok: batch.success,
			});
		}

		// ── ⑧ 脱敏格式化返回（多条带序号；单条保持简洁格式） ──
		if (!batch.success) {
			// 失败分支：驱动错误可能含 host/user，必须过 sanitizeError；报告确切断点与已执行部分
			const safe = sanitizeError(batch.error ?? "未知错误", { host: conn.host, port: conn.port, user: conn.user });
			const donePart =
				batch.results.length > 0
					? `\n已执行 ${batch.results.length}/${params.sql.length} 条（autocommit，不回滚）：\n` +
					  batch.results.map((r) => `  [${r.index}] ${formatQueryResult(conn, r.result, env.settings.maxRows)}`).join("\n")
					: "";
			const skipped = params.sql.length - batch.results.length - 1;
			const isTimeout = /timeout|max_execution_time|interrupted/i.test(safe);
			return {
				...textOut(
					`执行失败 (conn=${conn.label}, env=${conn.env}, ${batch.duration}, 断点 [${batch.failedAt}/${params.sql.length}]): ${safe}` +
						(isTimeout ? "\n建议缩小范围或加 LIMIT。" : "") +
						donePart +
						(skipped > 0 ? `\n未执行：断点之后的 ${skipped} 条` : ""),
					{ code: isTimeout ? "E_QUERY_TIMEOUT" : "E_EXEC_FAILED" },
				),
				isError: true,
			};
		}
		// 单条：无序号前缀（省 token）；多条：[i/n] 序号对齐数组索引
		if (params.sql.length === 1) {
			return textOut(formatQueryResult(conn, batch.results[0]!.result, env.settings.maxRows), {
				truncated: batch.results[0]!.result.truncated ?? false,
				rowCount: batch.results[0]!.result.rowCount ?? 0,
			});
		}
		const multi = batch.results
			.map((r) => `[${r.index}/${params.sql.length}] ${formatQueryResult(conn, r.result, env.settings.maxRows)}`)
			.join("\n");
		return textOut(multi, { truncated: batch.results.some((r) => r.result.truncated) });
	},
};
