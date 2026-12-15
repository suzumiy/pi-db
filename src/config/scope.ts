// src/config/scope.ts —— 会话作用域（本会话勾选了哪些连接、各给什么权限）
//
// 存储（设计文档 §5.3）：写入当前 pi 会话的 .jsonl，customType = "pi.db.scope"。
// 回放规则：取该会话中最后一条 pi.db.scope entry，没有则视为空勾选。
// 生命周期：/new 为空；/resume、/fork、/clone 自动继承（随会话文件走）；无需清理。
// custom entry 不进模型上下文，因此这里天然不会泄露任何敏感信息。

import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import type { Level } from "../types.js";

export const SCOPE_CUSTOM_TYPE = "pi.db.scope";

export interface ScopeEntry {
	id: string;
	level: Level;
}

export interface ScopeData {
	selected: ScopeEntry[];
	updatedAt: number;
}

/** 从会话历史回放当前作用域（最后一条 pi.db.scope 生效） */
export function readScope(ctx: ExtensionContext): ScopeEntry[] {
	const entries = ctx.sessionManager.getEntries();
	let data: ScopeData | null = null;
	for (const e of entries) {
		if (
			e &&
			typeof e === "object" &&
			(e as { type?: string }).type === "custom" &&
			(e as { customType?: string }).customType === SCOPE_CUSTOM_TYPE
		) {
			data = ((e as { data?: ScopeData }).data ?? null) as ScopeData | null;
		}
	}
	return data?.selected ?? [];
}

/** 保存作用域：appendEntry 落盘（active tools 的同步由调用方负责） */
export function saveScope(pi: ExtensionAPI, selected: ScopeEntry[]): void {
	pi.appendEntry(SCOPE_CUSTOM_TYPE, { selected, updatedAt: Date.now() } satisfies ScopeData);
}

/** 文本解析：`use pcms:write` / `use dm_test`（默认 read） */
export function parseUseArg(arg: string): ScopeEntry | null {
	const m = /^([a-z0-9_]+)(?::(read|write))?$/.exec(arg.trim().toLowerCase());
	if (!m) return null;
	return { id: m[1], level: (m[2] ?? "read") as Level };
}
