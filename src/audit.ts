// src/audit.ts —— 审计日志
// 改自 @nsyan/db src/core/audit.ts（MIT）：按天一个 <YYYY-MM-DD>.jsonl、同步落盘、chmod 600。
// 输出字段对齐设计文档 §5.4：event 带 unlock / unlock_failed / session_open / session_closed /
// write_confirmed / write_denied / denied_write（PROD 写尝试）/ write_executed / tx_forced_rollback。
// 审计绝不记录密码、密文、secret 字段（本类型结构上就没有这些字段）。

import { appendFileSync, chmodSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export const AUDIT_DIR_DEFAULT = join(homedir(), ".pi", "agent", "pi-db-audit");

export interface AuditEntry {
	/** 毫秒时间戳 */
	at: number;
	/** 事件类型（见文件头注释） */
	event: string;
	/** pi 会话 ID */
	session?: string;
	/** 连接 ID */
	conn?: string;
	/** 环境标签（便于事后追溯"谁在哪个环境写了什么"） */
	env?: string;
	/** 生效权限 */
	level?: string;
	/** 完整 SQL（写操作不截断） */
	sql?: string;
	/** 模型提供的动机与影响范围 */
	reason?: string;
	/** 被拒原因 / 附加说明 */
	detail?: string;
	/** 影响行数 / 结果行数 */
	rows?: number;
	/** 执行是否成功 */
	ok?: boolean;
}

/** 本地日期 → YYYY-MM-DD（审计文件按本地天轮转） */
export function localDateStr(d: Date): string {
	const y = d.getFullYear();
	const m = String(d.getMonth() + 1).padStart(2, "0");
	const day = String(d.getDate()).padStart(2, "0");
	return `${y}-${m}-${day}`;
}

// 目录 mkdir / 文件 chmod 仅进程生命周期内首次执行（后续每次追加只剩 1 次 appendFileSync）
const ensuredDirs = new Set<string>();
const chmoddedFiles = new Set<string>();

/** 追加一条审计记录。同步写入保证返回前已落盘；写失败静默（审计失败不阻断主流程，仅返回 false） */
export function appendAudit(entry: Omit<AuditEntry, "at"> & { at?: number }, dir: string = AUDIT_DIR_DEFAULT): boolean {
	try {
		if (!ensuredDirs.has(dir)) {
			mkdirSync(dir, { recursive: true });
			ensuredDirs.add(dir);
		}
		const line: AuditEntry = { at: entry.at ?? Date.now(), ...entry };
		const file = join(dir, `${localDateStr(new Date())}.jsonl`);
		appendFileSync(file, JSON.stringify(line) + "\n", "utf8");
		if (!chmoddedFiles.has(file)) {
			try {
				chmodSync(file, 0o600);
			} catch {
				/* Windows 上 chmod 为 no-op，容错 */
			}
			chmoddedFiles.add(file);
		}
		return true;
	} catch {
		return false;
	}
}

/** 读取最近 n 条审计（/db 审计浏览用；MVP 供命令文本输出） */
export function recentAudit(n: number, dir: string = AUDIT_DIR_DEFAULT): AuditEntry[] {
	const out: AuditEntry[] = [];
	try {
		// 按天倒序（文件名即日期），凑够 n 条为止
		const files = readdirSync(dir).filter((f) => f.endsWith(".jsonl")).sort().reverse();
		for (const f of files) {
			if (out.length >= n) break;
			const lines = readFileSync(join(dir, f), "utf8").trim().split("\n").filter(Boolean);
			for (let i = lines.length - 1; i >= 0 && out.length < n; i--) {
				try {
					out.push(JSON.parse(lines[i]) as AuditEntry);
				} catch {
					/* 单行损坏跳过，不影响整体读取 */
				}
			}
		}
	} catch {
		/* 目录不存在等场景返回空 */
	}
	return out;
}
