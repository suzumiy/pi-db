// src/dialects/dialect.ts —— 方言接口 + 注册表
// 来源：@nsyan/db 1.3.102 src/dialects/dialect.ts（MIT）。
// 改造（按设计文档 §16.2）：vendor 是「每次查询新建连接」模式（DbConnection 无 ping），
// 本扩展是会话级长连接复用，因此接口新增：
//   - openConnection()  长连接建立（带建连超时防泄漏）
//   - executeOn()      在已建立的连接上执行（不再每次新建）
//   - ping()           探活（池取用前必调，探活失败即退役重建）
//   - listTablesOn / describeTableOn  在已有连接上查元数据

import type {
	ConnConfig,
	DbConnection,
	ExecOpts,
	ParsedTarget,
	DbTypeId,
	DbFamily,
	ListTablesResult,
	DescribeTableResult,
	TestConnectionResult,
} from "../types.js";

/** 方言对一条 SQL 的裁决结果 */
export interface Verdict {
	ok: boolean;
	reason?: string;
	/** 是否写语句（读白名单判定，白名单外一律按写） */
	isWrite?: boolean;
	/** 高风险写（DDL/授权/会话设置/写文件/副作用函数）：确认策略 never 不豁免 */
	highRisk?: boolean;
	/** 人话摘要（如 "UPDATE orders（共 1 条语句）"），用于确认框与审计 */
	summary?: string;
}

export interface Dialect {
	id: DbTypeId;
	label: string;
	family: DbFamily;
	defaultPort: number;
	parseUrl(url: string): ParsedTarget | null;
	/** 建立会话级长连接；超时后若底层建连 promise 稍后完成，立即关闭防泄漏 */
	openConnection(config: ConnConfig, timeoutMs: number): Promise<DbConnection>;
	/** 在已建立的连接上逐条执行语句数组（单条=数组一个元素；全部结果带序号返回） */
	executeOn(client: unknown, stmts: string[], opts: ExecOpts): Promise<import("../types.js").BatchResult>;
	/** 探活：失败抛错，池负责退役重建 */
	ping(client: unknown): Promise<void>;
	/** 语句裁决：DROP 硬禁、只读白名单、高风险标记 */
	isAllowed(sql: string, readonly: boolean): Verdict;
	/** 即开即关的连通性测试（连接向导用，不进会话池） */
	testConnection(config: ConnConfig): Promise<TestConnectionResult>;
	/** 在已有连接上列出表（pattern 支持 SQL LIKE 的 % 与 _） */
	listTablesOn(client: unknown, config: ConnConfig, pattern?: string): Promise<ListTablesResult>;
	/** 在已有连接上描述表结构（列名/类型/可空/默认值/主键/注释） */
	describeTableOn(client: unknown, config: ConnConfig, table: string): Promise<DescribeTableResult>;
	/** 展示用 URL（只给用户终端，绝不进模型上下文） */
	displayUrl(config: ConnConfig): string;
	versionQuery(client: unknown): Promise<string>;
}

export const registry = new Map<DbTypeId, Dialect>();
export function register(d: Dialect): void {
	registry.set(d.id, d);
}

// SQL LIKE（%/_）转正则，listTables(pattern) 内存过滤共用
export function likeMatch(name: string, pattern: string): boolean {
	const re = new RegExp(
		"^" +
			pattern
				.split("")
				.map((ch) =>
					ch === "%" ? ".*" : ch === "_" ? "." : ch.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
				)
				.join("") +
			"$",
		"i",
	);
	return re.test(name);
}

export function filterTables<T extends { name: string; schema?: string }>(tables: T[], pattern?: string): T[] {
	if (!pattern) return tables;
	return tables.filter((t) => likeMatch(t.name, pattern) || (t.schema ? likeMatch(t.schema, pattern) : false));
}

/** 带超时的 await：建连超时后底层 promise 可能稍后完成，调用方必须接住它另行关闭（防泄漏） */
export function withTimeout<T>(p: Promise<T>, ms: number, what: string): Promise<T> {
	return new Promise<T>((resolve, reject) => {
		const timer = setTimeout(() => reject(new Error(`${what}超时（${ms}ms）`)), ms);
		p.then(
			(v) => {
				clearTimeout(timer);
				resolve(v);
			},
			(err) => {
				clearTimeout(timer);
				reject(err);
			},
		);
	});
}
