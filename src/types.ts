// src/types.ts —— 公共类型（精简自 @nsyan/db core/types.ts，MIT；去掉项目扫描等非目标部分）
// 我们自己的存储层类型（StoredConnection 等）定义在 config/connections.ts，
// 本文件只保留方言层与工具层共用的执行期类型。

export type DbTypeId = "postgresql" | "mysql" | "oracle" | "dm";
export type DbFamily = "relational";

/** 环境标签：dev/test/uat/prod 四档，prod 写权限被逻辑层物理禁用 */
export type Env = "dev" | "test" | "uat" | "prod";
/** 权限档位：read < write */
export type Level = "read" | "write";

/** 方言层连接配置（运行期形态：解密后的明文密码只存在于这里，绝不外泄） */
export interface ConnConfig {
	id: string;
	name: string;
	type: DbTypeId;
	host?: string;
	port?: number;
	username?: string;
	password?: string;
	/** 关系型 = 库名 */
	database?: string;
	/** 环境标签：参与权限裁决与审计 */
	envTag?: Env;
	/** 连接级强制只读（maxLevel=read 的运行期形态） */
	forceReadonly?: boolean;
	/** 驱动附加参数（如达梦的 loginEncrypt:false，M5 补方言时使用） */
	extra?: Record<string, unknown>;
	createdAt: string;
}

export interface ParsedTarget {
	host: string;
	port: number;
	username?: string;
	password?: string;
	database?: string;
}

/** 长连接句柄：client 是驱动原生连接（各方言内部收窄） */
export interface DbConnection {
	type: DbTypeId;
	client: unknown;
	close(): Promise<void>;
}

export interface ExecOpts {
	readonly: boolean;
	maxRows: number;
	timeoutSec: number;
}

// ── 结果集形状（vendor 同款） ──────────

export interface TableInfo {
	schema: string;
	name: string;
	type: string;
	description: string;
}

export interface ColumnInfo {
	name: string;
	type: string;
	nullable: boolean;
	default: string | null;
	primaryKey: boolean;
	comment: string;
}

export interface QueryResult {
	success: boolean;
	columns?: string[];
	rows?: unknown[][];
	rowCount?: number;
	duration?: string;
	error?: string;
	/** 结果是否因达到 maxRows 而截断（服务端还有更多行未取） */
	truncated?: boolean;
}

/** 批内单条语句的执行结果（带序号；执行失败时 error 填充） */
export interface StmtResult {
	/** 批内序号（1 起） */
	index: number;
	stmt: string;
	result: QueryResult;
}

/** 整批执行结果：逐条串行，任一条失败即中止（autocommit 语义，已执行的不回滚） */
export interface BatchResult {
	success: boolean;
	results: StmtResult[];
	duration: string;
	/** 中止序号（success=false 时给出确切断点；后续语句未执行） */
	failedAt?: number;
	error?: string;
}

export interface ListTablesResult {
	success: boolean;
	tables?: TableInfo[];
	count?: number;
	error?: string;
}

export interface DescribeTableResult {
	success: boolean;
	columns?: ColumnInfo[];
	count?: number;
	error?: string;
}

export interface TestConnectionResult {
	success: boolean;
	version?: string;
	latency?: string;
	error?: string;
	warning?: string;
}
