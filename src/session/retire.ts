// src/session/retire.ts —— 会话退役
//
// 顺序（设计文档 §7）：悬挂事务先 ROLLBACK 再 close，最后审计。
// 为什么必须先回滚：模型 BEGIN 后忘 COMMIT 是很常见的失败模式，
// 不处理的话这条连接会一直持行锁直到数据库侧 wait_timeout（MySQL 默认 8 小时）。
//
// 依赖方向：只 import pool 的类型（无运行时循环）；pool map 由调用方传入。

import type { ExecOpts } from "../types.js";
import { getPool, type LiveSession, type Pool } from "./pool.js";
import { appendAudit } from "../audit.js";

/** 兜底执行参数：退役路径上的 ROLLBACK 不能被大超时卡住 */
const RETIRE_OPTS: ExecOpts = { readonly: true, maxRows: 1, timeoutSec: 5 };

/** 退役一条会话：从池中移除 → ROLLBACK（若悬挂）→ close → 审计。
 *  幂等：同一条会话被并发退役时，只有第一个调用者生效。 */
export async function retireSession(pool: Pool, live: LiveSession, reason: string): Promise<void> {
	// 只有关联关系还在时才执行（别人已把它从池里摘掉 → 已退役过）
	if (pool.sessions.get(live.key) !== live) return;
	pool.sessions.delete(live.key);

	// 悬挂事务强制回滚，不留行锁
	if (live.inTransaction) {
		live.inTransaction = false;
		try {
			await live.dialect.executeOn(live.conn.client, ["ROLLBACK"], RETIRE_OPTS);
		} catch {
			/* 连接已死等场景，尽力而为；close 仍会执行 */
		}
	}
	try {
		await live.conn.close();
	} catch {
		/* 驱动可能已断开，忽略 */
	}
	// 审计的 session 字段从 key 里提取（key = piSessionId:connId）
	appendAudit({
		event: "session_closed",
		session: live.key.split(":")[0],
		conn: live.connId,
		env: live.env,
		detail: reason,
	});
}

/** 退役全部（进程退出 / 会话关闭时用） */
export async function retireAll(reason: string): Promise<void> {
	const pool = getPool();
	for (const live of [...pool.sessions.values()]) {
		await retireSession(pool, live, reason);
	}
}
