// src/errors.ts —— 错误码与文案（§11 全表）
// 所有给模型的错误文案必须与实际入口一致（禁止出现 /db unlock 这类不存在的命令）。
// 所有错误的返回值都不得包含：host、端口、账号、DSN、密文、secret 字段。

export type ErrCode =
	| "E_NOT_SELECTED"
	| "E_LOCKED"
	| "E_UNLOCK_CANCELLED"
	| "E_UNLOCK_TIMEOUT"
	| "E_MASTER_WRONG"
	| "E_UNLOCK_BLOCKED"
	| "E_READONLY_PROD"
	| "E_READONLY_CONN"
	| "E_READONLY_SESSION"
	| "E_REASON_REQUIRED"
	| "E_SQL_BLOCKED"
	| "E_NO_UI"
	| "E_WRITE_CANCELLED"
	| "E_SESSION_EXPIRED"
	| "E_CONN_FAILED"
	| "E_QUERY_TIMEOUT"
	| "E_UNKNOWN_CONN"
	| "E_NOT_INITIALIZED"
	| "E_BAD_PARAMS";

/** 码 → 给模型的话（要点） */
export const ERR_MESSAGES: Record<ErrCode, string> = {
	E_NOT_SELECTED: "该连接未在本会话勾选，工具不可见。请用户运行 /db 勾选连接（u）。",
	E_LOCKED: "主密码未解锁且当前无界面可输入。请提示用户重新运行 /db 并选择解锁（k）。",
	E_UNLOCK_CANCELLED: "用户取消了主密码输入。请询问用户是否继续，不要自行重试。",
	E_UNLOCK_TIMEOUT: "主密码输入超时。请提示用户重新运行 /db 并选择解锁（k）。",
	E_MASTER_WRONG: "主密码错误，请不要自动重试。请提示用户重新输入主密码。",
	E_UNLOCK_BLOCKED: "主密码连续错误次数过多，已停止自动弹窗。请提示用户运行 /db 手动解锁。",
	E_READONLY_PROD: "该连接为生产环境（PROD），写权限已被禁用且不可开启。",
	E_READONLY_CONN: "该连接被限定为只读（maxLevel=read）。",
	E_READONLY_SESSION: "当前会话仅授予该连接读权限。请用户运行 /db → u 勾选连接，并按空格把该连接切到写。",
	E_REASON_REQUIRED: "写操作需说明动机与影响范围（reason 参数必填）。",
	E_SQL_BLOCKED: "该语句被硬禁用（DROP TABLE/DATABASE/SCHEMA 等永禁语句）。",
	E_NO_UI: "当前无界面，无法弹出确认框。写操作需要有界面的会话。",
	E_WRITE_CANCELLED: "用户拒绝了这次写操作。",
	E_SESSION_EXPIRED: "数据库会话已回收，正在自动重建（通常无需关注）。",
	E_CONN_FAILED: "连接数据库失败。请检查该连接的目标是否可达（错误详情已脱敏）。",
	E_QUERY_TIMEOUT: "查询超时。建议缩小范围或加 LIMIT。",
	E_UNKNOWN_CONN: "连接 ID 不存在。请调用 db_connections 查看本会话可用连接。",
	E_NOT_INITIALIZED: "pi-db 尚未初始化（没有任何连接定义）。请提示用户运行 /db add 添加连接。",
	E_BAD_PARAMS: "参数不合法。",
};

export interface ToolError {
	code: ErrCode;
	message: string;
}

/** 生成带错误码的错误对象；extra 可补充上下文（不得含敏感字段） */
export function toolError(code: ErrCode, extra?: string): ToolError {
	return { code, message: ERR_MESSAGES[code] + (extra ? `\n${extra}` : "") };
}
