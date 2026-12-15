// src/guard/readonly-sql.ts —— 读白名单与确认策略
// 语句级读写判定在 dialects/sql-text.ts（vendor 原样）+ relational-dialect.isAllowed（DROP 硬禁）。
// 本文件改自 @nsyan/db src/core/policy.ts（MIT）：确认策略裁决 + reason 必填校验。

import type { Verdict } from "../dialects/dialect.js";
import type { ConfirmPolicy } from "../config/plugin.js";

/**
 * 策略裁决：写操作是否需要用户确认。
 * 高风险写（DDL / 授权 / 会话设置 / 写文件 / 副作用函数）不受 confirmPolicy="never" 豁免
 * ——never 只对普通 DML 生效（可回滚、影响行数可见），DDL 与授权类仍要过一眼。
 */
export function decide(verdict: Verdict, confirm: ConfirmPolicy, highRisk = false): "run" | "confirm" | "deny" {
	if (!verdict.ok) return "deny";
	if (confirm === "always") return "confirm";
	if (confirm === "never") return highRisk ? "confirm" : "run";
	// confirm === "write"
	if (verdict.isWrite) return "confirm";
	return "run";
}

/**
 * 写操作是否缺失执行理由（设计文档 §4.3：与确认策略解耦，isWrite 即要求）。
 * 命中时工具层拒绝执行并引导模型补充 reason（动机 + 影响范围）。
 */
export function writeRequiresReason(verdict: Verdict, reason?: string): boolean {
	return verdict.ok === true && verdict.isWrite === true && !(typeof reason === "string" && reason.trim() !== "");
}
