// src/dialects/relational-dialect.ts —— 关系型方言基类
// 来源：@nsyan/db 1.3.102 src/dialects/relational-dialect.ts（MIT）。
// 改造（按设计文档 §16.2）：
//   - isAllowed() 原样保留（DROP 硬禁 + 读白名单判定 + 高风险标记，核心资产）
//   - withConnection/testConnection 原样保留（连接向导的即开即关测试）
//   - executeOn 改为在传入的 client 上执行（vendor 是每次新建连接；本扩展是会话级长连接）
//   - 新增 openConnection（建连超时防泄漏，技巧继承自 @liziy/db-plugin withSession）

import type { ConnConfig, DbConnection, ExecOpts, TestConnectionResult } from "../types.js";
import { splitStatements, isWriteStatement, isDropStatement, isHighRiskStatement, writeReasonOf } from "./sql-text.js";
import type { Dialect, Verdict } from "./dialect.js";
import { withTimeout } from "./dialect.js";

export abstract class RelationalDialect implements Dialect {
	abstract id: Dialect["id"];
	abstract label: string;
	abstract family: Dialect["family"];
	abstract defaultPort: number;
	abstract parseUrl(url: string): import("../types.js").ParsedTarget | null;
	abstract displayUrl(config: ConnConfig): string;
	abstract versionQuery(client: unknown): Promise<string>;
	protected abstract doConnect(config: ConnConfig, timeoutMs: number): Promise<DbConnection>;
	// doExecute 直接收驱动 client（unknown），各方言内部收窄为私有连接类型
	protected abstract doExecute(
		client: unknown,
		stmt: string,
		opts: ExecOpts,
	): Promise<{ columns: string[]; rows: unknown[][]; rowCount: number }>;

	// ── 会话级长连接 ─────────────────────────────

	async openConnection(config: ConnConfig, timeoutMs: number): Promise<DbConnection> {
		const opening = this.doConnect(config, timeoutMs);
		try {
			return await withTimeout(opening, timeoutMs, "连接数据库");
		} catch (err) {
			// 建连超时/提前失败后，底层 promise 可能稍后完建——立即关掉，防止连接永久泄漏
			void opening
				.then((late) => late.close())
				.catch(() => undefined);
			throw err;
		}
	}

	// ── 即开即关（连接测试用，不进会话池） ─────────

	async withConnection<T>(config: ConnConfig, fn: (conn: DbConnection) => Promise<T>, timeoutMs = 10_000): Promise<T> {
		const conn = await this.openConnection(config, timeoutMs);
		try {
			return await fn(conn);
		} finally {
			await conn.close();
		}
	}

	async testConnection(config: ConnConfig): Promise<TestConnectionResult> {
		const start = Date.now();
		try {
			const version = await this.withConnection(config, (conn) => this.versionQuery(conn.client));
			return { success: true, version, latency: `${Date.now() - start}ms` };
		} catch (err: unknown) {
			return {
				success: false,
				// 错误信息交给上层 sanitize（剥 host/user），此处原样上抛
				error: err instanceof Error ? err.message : String(err),
				latency: `${Date.now() - start}ms`,
			};
		}
	}

	// ── 语句裁决（vendor 原样） ──────────────────

	isAllowed(sql: string, readonly: boolean): Verdict {
		const stmts = splitStatements(sql);
		if (stmts.length === 0) return { ok: false, reason: "SQL 语句为空" };
		// DROP TABLE/DATABASE/SCHEMA 是永禁语句：任何权限、任何环境直接拒绝
		for (const s of stmts) {
			if (isDropStatement(s)) {
				return { ok: false, reason: `禁止执行 DROP 操作：${s.slice(0, 80)}`, summary: `DROP（硬限制）: ${s.slice(0, 60)}` };
			}
		}
		const first = stmts[0];
		const kind = /^\s*(\w+)/.exec(first)?.[1]?.toUpperCase() ?? "SQL";
		const targets = [...first.matchAll(/\b(?:FROM|INTO|UPDATE|TABLE)\s+([A-Za-z0-9_."]+)/gi)]
			.map((m) => m[1])
			.slice(0, 3)
			.join(", ");
		const summary = `${kind}${targets ? " " + targets : ""}（共 ${stmts.length} 条语句）`;
		if (readonly) {
			for (const s of stmts) {
				if (isWriteStatement(s)) {
					const why = writeReasonOf(s) ?? "非查询语句";
					return { ok: false, reason: `只读模式下不允许执行非查询语句（${why}）：${s.slice(0, 80)}`, isWrite: true, summary };
				}
			}
		}
		const isWrite = stmts.some(isWriteStatement);
		const highRisk = isWrite && stmts.some((s) => isWriteStatement(s) && isHighRiskStatement(s));
		return { ok: true, isWrite, highRisk, summary };
	}

	// ── 在已有连接上执行（vendor executeOn 的长连接版） ──

	/** 在已有连接上逐条执行语句数组（P0-1：全部结果带序号返回，不再静默只留最后一条）。
	 *  调用方（工具层）已保证每条元素是单条语句（元素验证拒绝内含多条）。
	 *  任一条失败即中止：autocommit 语义下已执行的不回滚，failedAt 给出确切断点。 */
	async executeOn(client: unknown, stmts: string[], opts: ExecOpts): Promise<import("../types.js").BatchResult> {
		const start = Date.now();
		const results: import("../types.js").StmtResult[] = [];
		for (let i = 0; i < stmts.length; i++) {
			const s = stmts[i]!;
			// 每条语句独立计时：doExecute 只回数据结构，耗时在这层补上
			//（多批时可定位慢查询在具体哪条；单条与旧格式一致）
			const t0 = Date.now();
			try {
				const r = await this.doExecute(client, s, opts);
				// 结果集被 maxRows 截断时标注（rowCount=服务端完整行数，rows 已按 maxRows 截取）；
				// 仅对结果集（有列）判定，写操作 rows 为空而 rowCount=影响行数，不得误标
				const truncated = r.columns.length > 0 && r.rowCount > r.rows.length;
				results.push({ index: i + 1, stmt: s, result: { success: true, ...r, truncated, duration: `${Date.now() - t0}ms` } });
			} catch (err: unknown) {
				return {
					success: false,
					results,
					failedAt: i + 1,
					error: err instanceof Error ? err.message : String(err),
					duration: `${Date.now() - start}ms`,
				};
			}
		}
		return { success: true, results, duration: `${Date.now() - start}ms` };
	}

	abstract ping(client: unknown): Promise<void>;
	abstract listTablesOn(client: unknown, config: ConnConfig, pattern?: string): Promise<import("../types.js").ListTablesResult>;
	abstract describeTableOn(client: unknown, config: ConnConfig, table: string): Promise<import("../types.js").DescribeTableResult>;
}
