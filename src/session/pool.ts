// src/session/pool.ts —— DB 会话池
//
// 术语（设计文档 §2）：一个 pi 会话 × 一个连接 = 一个 DB 会话（LiveSession），
// key = `${piSessionId}:${connectionId}`。一条真实 TCP 连接 + 驱动句柄，空闲/超龄回收。
//
// 池挂 globalThis（Symbol.for）：pi 的 jiti moduleCache:false，/reload 重新求值模块
// 会清空模块级变量，池若不挂全局会永久泄漏连接。
//
// 并发保护（§7.4）：
//   - 同一会话上的并发 SQL → 每会话一条 queue promise 链串行执行（事务交错是灾难）
//   - 并发建连 → building map 单飞，同一 key 只建一条
//   - 探活失败 → 退役重建（DB/代理会先杀空闲连接，TTL 未到也可能已死）
//
// 密码处理：acquire 接受解密后的 ConnConfig（含明文密码），建连完成后 LiveSession
// **不持有** cfg 引用——明文密码只在建连瞬间存在于驱动栈内。

import type { ConnConfig, DbConnection, Env, ExecOpts } from "../types.js";
import type { Dialect } from "../dialects/dialect.js";
import { stripStatementsForTx } from "./tx-track.js";
import { appendAudit } from "../audit.js";
import { retireSession } from "./retire.js";

const POOL_SYM = Symbol.for("pi.db.pool");

export interface LiveSession {
	/** `${piSessionId}:${connId}` */
	key: string;
	connId: string;
	env: Env;
	dialect: Dialect;
	/** 驱动长连接句柄 */
	conn: DbConnection;
	createdAt: number;
	/** 每次取用/执行都刷新；空闲回收判定用 */
	lastUsedAt: number;
	/** 每次语句执行后刷新；事务悬挂回滚判定用 */
	lastStmtAt: number;
	/** BEGIN 后未 COMMIT/ROLLBACK → true；retire 前必须强制回滚 */
	inTransaction: boolean;
	/** 串行锁：同一 DB 会话上的 SQL 逐条排队 */
	queue: Promise<unknown>;
}

export interface Pool {
	sessions: Map<string, LiveSession>;
	/** 同 key 建连单飞（防并发重建出两条连接） */
	building: Map<string, Promise<LiveSession>>;
}

export function getPool(): Pool {
	const g = globalThis as Record<symbol, Pool | undefined>;
	if (!g[POOL_SYM]) g[POOL_SYM] = { sessions: new Map(), building: new Map() };
	return g[POOL_SYM]!;
}

export function poolKey(piSessionId: string, connId: string): string {
	return `${piSessionId}:${connId}`;
}

/** 取用（§7.2）：活的 → 探活后复用；死的 → 退役重建；无 → 建连 */
export async function acquire(
	cfg: ConnConfig,
	dialect: Dialect,
	piSessionId: string,
	execOpts: ExecOpts,
): Promise<LiveSession> {
	const pool = getPool();
	const key = poolKey(piSessionId, cfg.id);
	const cur = pool.sessions.get(key);
	if (cur) {
		try {
			// 探活失败不算错误（E_SESSION_EXPIRED 语义）：静默退役重建
			await cur.dialect.ping(cur.conn.client);
			cur.lastUsedAt = Date.now();
			return cur;
		} catch {
			await retireSession(pool, cur, "dead");
		}
	}
	// 单飞：同 key 并发建连只建一条
	const building = pool.building.get(key);
	if (building) return building;
	const p = (async () => {
		const conn = await dialect.openConnection(cfg, execOpts.timeoutSec * 1000);
		const live: LiveSession = {
			key,
			connId: cfg.id,
			env: cfg.envTag ?? "dev",
			dialect,
			conn,
			createdAt: Date.now(),
			lastUsedAt: Date.now(),
			lastStmtAt: Date.now(),
			inTransaction: false,
			queue: Promise.resolve(),
		};
		pool.sessions.set(key, live);
		appendAudit({ event: "session_open", session: piSessionId, conn: cfg.id, env: cfg.envTag });
		return live;
	})();
	pool.building.set(key, p);
	try {
		return await p;
	} finally {
		pool.building.delete(key);
	}
}

/** 查看是否已有活会话（不解锁/不建连；工具层先 peek 再决定是否走解锁流程） */
export function peek(piSessionId: string, connId: string): LiveSession | null {
	return getPool().sessions.get(poolKey(piSessionId, connId)) ?? null;
}

/** 串行执行：同一 DB 会话上的语句批逐条排队 + 事务状态逐条跟踪 */
export async function executeOnSession(live: LiveSession, stmts: string[], opts: ExecOpts): Promise<import("../types.js").BatchResult> {
	live.lastUsedAt = Date.now();
	const run = enqueue(live, async () => {
		const result = await live.dialect.executeOn(live.conn.client, stmts, opts);
		// 执行成功后才更新事务状态（失败的 BEGIN 不算开事务）
		trackTransaction(live, stmts);
		live.lastStmtAt = Date.now();
		return result;
	});
	return run;
}

/** 事务悬挂检测用：上次语句执行至今的毫秒数 */
export function txIdleMs(live: LiveSession): number {
	return Date.now() - live.lastStmtAt;
}

// ── 内部 ────────────────────────────────────────

function enqueue<T>(live: LiveSession, fn: () => Promise<T>): Promise<T> {
	// 前一个无论成败都继续；队列尾吞错防连锁 reject
	const run = live.queue.then(fn, fn);
	live.queue = run.then(
		() => undefined,
		() => undefined,
	);
	return run;
}

function trackTransaction(live: LiveSession, stmts: string[]): void {
	for (const s of stmts) {
		for (const kw of stripStatementsForTx(s)) {
			if (kw === "BEGIN" || kw === "START") live.inTransaction = true;
			else if (kw === "COMMIT" || kw === "ROLLBACK") live.inTransaction = false;
		}
	}
}
