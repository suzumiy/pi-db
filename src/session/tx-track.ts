// src/session/tx-track.ts —— 语句首关键字提取（事务状态跟踪用）
// 复用 vendor splitStatements：注释/字符串字面量/分号切分都已经被它正确处理，
// 这里只取每条语句的首关键字（BEGIN/START/COMMIT/ROLLBACK…）。

import { splitStatements } from "../dialects/sql-text.js";

/** 逐条语句产出首关键字（大写；空语句跳过） */
export function* statementKeywords(sql: string): Generator<string> {
	for (const s of splitStatements(sql)) {
		yield /^\s*([A-Za-z_]+)/.exec(s)?.[1]?.toUpperCase() ?? "";
	}
}

/** 兼容 pool.ts 早期命名的导出别名 */
export const stripStatementsForTx = statementKeywords;
