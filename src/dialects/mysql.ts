// src/dialects/mysql.ts —— MySQL 方言
// 来源：@nsyan/db 1.3.102 src/dialects/mysql.ts（MIT）。
// 改造：补 ping()（vendor DbConnection 没有）；listTables/describeTable 改为
// 在已有连接上执行（*On 系列），供会话池复用长连接。

// 仅引入类型（编译期剥离）；运行时改在 doConnect 里动态 import，冷启动不加载 mysql2
import type { Connection } from "mysql2/promise";
import type {
	ConnConfig,
	DbConnection,
	ExecOpts,
	ParsedTarget,
	ListTablesResult,
	DescribeTableResult,
	ColumnInfo,
} from "../types.js";
import { RelationalDialect } from "./relational-dialect.js";
import { register, filterTables } from "./dialect.js";

// ── URL 解析（JDBC + 原生 URI 双形态；连接向导允许用户直接贴 URL） ───

const JDBC_RE = /^jdbc:mysql:\/\/([^:/?#]+)(?::(\d+))?\/([^?#]+).*$/;
const NATIVE_RE = /^mysql:\/\/(?:([^:/?#@]+)(?::([^/?#@]*))?@)?([^:/?#]+)(?::(\d+))?\/([^?#]+).*$/;

function parseMysqlUrl(url: string): ParsedTarget | null {
	const clean = url.split("?")[0];
	const m = clean.match(JDBC_RE);
	if (m) {
		const host = m[1];
		const port = m[2] ? parseInt(m[2], 10) : 3306;
		const database = m[3];
		if (!host || !database) return null;
		return { host, port, database };
	}
	const n = clean.match(NATIVE_RE);
	if (n) {
		const host = n[3];
		const port = n[4] ? parseInt(n[4], 10) : 3306;
		const database = n[5];
		if (!host || !database) return null;
		const out: ParsedTarget = { host, port, database };
		if (n[1] !== undefined) out.username = decodeURIComponent(n[1]);
		if (n[2] !== undefined) out.password = decodeURIComponent(n[2]);
		return out;
	}
	return null;
}

// ── MySQL 方言 ───────────────────────────────

class MysqlDialect extends RelationalDialect {
	id = "mysql" as const;
	label = "MySQL";
	family = "relational" as const;
	defaultPort = 3306;

	parseUrl(url: string): ParsedTarget | null {
		return parseMysqlUrl(url);
	}

	displayUrl(config: ConnConfig): string {
		return `mysql://${config.host}:${config.port}/${config.database}`;
	}

	protected async doConnect(config: ConnConfig, timeoutMs: number): Promise<DbConnection> {
		// database 可选：空串 = 不绑定默认库（连实例），SQL 用 库名.表名 全限定
		// mysql2 在这里才加载（动态 import），不连数据库的会话启动零数据库开销
		const { createConnection } = await import("mysql2/promise");
		const conn = await createConnection({
			host: config.host,
			port: config.port,
			user: config.username,
			password: config.password,
			database: config.database ? config.database : undefined,
			charset: "utf8mb4",
			connectTimeout: timeoutMs, // 内网丢包时不让 TCP 默认超时把会话挂死
		});
		return {
			type: "mysql",
			client: conn,
			async close() {
				await conn.end();
			},
		};
	}

	protected async doExecute(
		client: unknown,
		stmt: string,
		opts: ExecOpts,
	): Promise<{ columns: string[]; rows: unknown[][]; rowCount: number }> {
		const mysqlConn = client as Connection;
		const timeoutMs = opts.timeoutSec * 1000;
		const maxRows = opts.maxRows;
		// 服务端侧执行超时；老版本服务端（<5.7.8）SET 失败时忽略，客户端超时仍生效
		try {
			await mysqlConn.execute(`SET max_execution_time = ${timeoutMs}`);
		} catch {
			/* ignore: server too old for max_execution_time */
		}
		// 事务控制等语句（START TRANSACTION/BEGIN/COMMIT/ROLLBACK…）不支持 prepared 协议，
		// mysql2 抛 ER_UNSUPPORTED_PS；此类语句降级 query()（本扩展从不绑定参数，语义等价）
		let result: [unknown, unknown];
		try {
			result = await mysqlConn.execute(stmt);
		} catch (err) {
			const code = (err as { code?: string } | null)?.code ?? "";
			const msg = err instanceof Error ? err.message : String(err);
			if (code !== "ER_UNSUPPORTED_PS" && !/prepared statement protocol/i.test(msg)) throw err;
			result = await mysqlConn.query(stmt);
		}
		const [rows, fields] = result as [{ affectedRows?: number; length?: number }, Array<{ name: string }>];
		if (Array.isArray(fields) && fields.length > 0) {
			const columns = fields.map((f: { name: string }) => f.name);
			const data = (rows as Record<string, unknown>[])
				.slice(0, maxRows)
				.map((r: Record<string, unknown>) => columns.map((col: string) => r[col]));
			return { columns, rows: data, rowCount: (rows as unknown[]).length };
		}
		const affected = (rows as { affectedRows?: number } | null)?.affectedRows ?? 0;
		return { columns: [], rows: [], rowCount: affected };
	}

	// vendor DbConnection 没有 ping（它每次查询新建连接不需要探活），会话池必须自己补
	async ping(client: unknown): Promise<void> {
		await (client as Connection).ping();
	}

	async versionQuery(client: unknown): Promise<string> {
		const [rows] = await (client as Connection).execute("SELECT version() AS v");
		return (rows as { v: string }[])[0].v;
	}

	async listTablesOn(client: unknown, config: ConnConfig, pattern?: string): Promise<ListTablesResult> {
		try {
			const mysqlConn = client as Connection;
			// 绑定了默认库：只列该库；未绑定（database 空）：列全部库（排除系统库），
			// schema 字段带上库名，供 describe / SQL 用 库名.表名 引用
			const bound = !!config.database;
			const sql = bound
				? "SELECT TABLE_SCHEMA, TABLE_NAME, TABLE_TYPE, TABLE_COMMENT FROM information_schema.TABLES WHERE TABLE_SCHEMA = ? ORDER BY TABLE_NAME"
				: "SELECT TABLE_SCHEMA, TABLE_NAME, TABLE_TYPE, TABLE_COMMENT FROM information_schema.TABLES WHERE TABLE_SCHEMA NOT IN ('mysql','information_schema','performance_schema','sys') ORDER BY TABLE_SCHEMA, TABLE_NAME LIMIT 5000";
			const [rows] = await mysqlConn.execute(sql, bound ? [config.database as string] : []);
			const all = (
				rows as { TABLE_SCHEMA: string; TABLE_NAME: string; TABLE_TYPE: string; TABLE_COMMENT: string }[]
			).map((r) => ({
				schema: bound ? "" : r.TABLE_SCHEMA,
				name: r.TABLE_NAME,
				type: r.TABLE_TYPE === "BASE TABLE" ? "TABLE" : r.TABLE_TYPE,
				description: r.TABLE_COMMENT || "",
			}));
			const tables = filterTables(all, pattern);
			return { success: true, tables, count: tables.length };
		} catch (err: unknown) {
			return { success: false, error: err instanceof Error ? err.message : String(err) };
		}
	}

	async describeTableOn(client: unknown, config: ConnConfig, table: string): Promise<DescribeTableResult> {
		if (!table.trim()) {
			return { success: false, error: "表名不能为空" };
		}
		try {
			const mysqlConn = client as Connection;
			// 支持 库名.表名 两段式：各段单独反引号转义（整体包裹会把点当字面字符）
			const parts = table.split(".").map((p) => `\`${p.replace(/`/g, "``")}\``);
			const quoted = parts.join(".");
			const [rows] = await mysqlConn.execute(`DESCRIBE ${quoted}`);
			const cols: ColumnInfo[] = (
				rows as { Field: string; Type: string; Null: string; Default: string | null; Key: string }[]
			).map((r) => ({
				name: r.Field,
				type: r.Type,
				nullable: r.Null === "YES",
				default: r.Default,
				primaryKey: r.Key === "PRI",
				comment: "",
			}));

			// 附带列注释（information_schema.COLUMNS，失败不影响主流程）
			try {
				// 库名解析：表名带 库名. 前缀用前缀；否则用绑定库
				const dot = table.indexOf(".");
				const schemaOf = dot > 0 ? table.slice(0, dot) : config.database;
				const tableOf = dot > 0 ? table.slice(dot + 1) : table;
				const [commentRows] = await mysqlConn.execute(
					"SELECT COLUMN_NAME, COLUMN_COMMENT FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ?",
					[schemaOf as string, tableOf],
				);
				const commentMap = new Map(
					(commentRows as { COLUMN_NAME: string; COLUMN_COMMENT: string }[]).map((r) => [
						r.COLUMN_NAME,
						r.COLUMN_COMMENT,
					]),
				);
				for (const col of cols) {
					col.comment = commentMap.get(col.name) || "";
				}
			} catch {
				/* ignore */
			}
			return { success: true, columns: cols, count: cols.length };
		} catch (err: unknown) {
			return { success: false, error: err instanceof Error ? err.message : String(err) };
		}
	}
}

export const mysqlDialect = new MysqlDialect();
register(mysqlDialect);
