// src/session/sweep.ts —— 定时清扫
//
// 回收的四个触发点（设计文档 §7.3）：
//   惰性判定（acquire 里）、定时清扫（本文件）、探活失败（acquire 里）、进程退出（index.ts）。
// 定时清扫的意义是资源保证：没人用的连接也要按时释放，不依赖下一次取用才回收。
//
// 事务悬挂（§4.4）：inTransaction 且 txIdleRollbackSec（默认 60s）无操作 → 强制 ROLLBACK。
// 注意：只回滚事务、保留连接（下一次查询还能用），与退役（关连接）不同。

import type { ExecOpts } from "../types.js";
import { getPool, txIdleMs } from "./pool.js";
import { retireSession } from "./retire.js";
import { appendAudit } from "../audit.js";
import type { PluginConfig } from "../config/plugin.js";

const SWEEPER_SYM = Symbol.for("pi.db.sweeper");

/** 兜底执行参数：清扫路径上的 ROLLBACK 不能被大超时卡住 */
const SWEEP_OPTS: ExecOpts = { readonly: true, maxRows: 1, timeoutSec: 5 };

export interface SweepSettings {
	sessionIdleSec: number;
	sessionMaxAgeSec: number;
	txIdleRollbackSec: number;
}

/** 单次清扫：过期退役 + 事务悬挂回滚。返回本次回收数（状态展示用） */
export async function sweepOnce(settings: SweepSettings): Promise<number> {
	const pool = getPool();
	const now = Date.now();
	let retired = 0;
	for (const live of [...pool.sessions.values()]) {
		// 事务悬挂：强制回滚但保留连接（区别于退役）
		if (live.inTransaction && txIdleMs(live) > settings.txIdleRollbackSec * 1000) {
			live.inTransaction = false;
			try {
				await live.dialect.executeOn(live.conn.client, ["ROLLBACK"], SWEEP_OPTS);
				appendAudit({
					event: "tx_forced_rollback",
					session: live.key.split(":")[0],
					conn: live.connId,
					env: live.env,
					detail: `idle ${Math.round(txIdleMs(live) / 1000)}s`,
				});
			} catch {
				/* 回滚失败（连接已死）→ 交给下面的过期/探活逻辑退役 */
			}
		}
		// 空闲超龄 / 寿命到期 → 退役
		const idleMs = now - live.lastUsedAt;
		const ageMs = now - live.createdAt;
		if (idleMs > settings.sessionIdleSec * 1000) {
			await retireSession(pool, live, "idle");
			retired++;
		} else if (ageMs > settings.sessionMaxAgeSec * 1000) {
			await retireSession(pool, live, "ttl");
			retired++;
		}
	}
	return retired;
}

/** 启动 30s 清扫（unref：不阻止进程退出；挂 globalThis 防 /reload 重复启动） */
export function startSweeper(settings: SweepSettings): void {
	const g = globalThis as Record<symbol, ReturnType<typeof setInterval> | undefined>;
	if (g[SWEEPER_SYM]) return;
	const timer = setInterval(() => {
		// 清扫错误绝不冒泡（sweep 崩了不能带崩宿主进程）
		void sweepOnce(settings).catch(() => undefined);
	}, 30_000);
	// unref：清扫器不应该是进程退出的最后一个句柄
	(timer as ReturnType<typeof setInterval> & { unref(): void }).unref();
	g[SWEEPER_SYM] = timer;
}

/** 从 PluginConfig 提取清扫所需的设置子集 */
export function sweepSettingsOf(cfg: PluginConfig): SweepSettings {
	return {
		sessionIdleSec: cfg.sessionIdleSec,
		sessionMaxAgeSec: cfg.sessionMaxAgeSec,
		txIdleRollbackSec: cfg.txIdleRollbackSec,
	};
}
