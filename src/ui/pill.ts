// src/ui/pill.ts —— starline footer pill 对接（§9.7，bubble 版）
//
// pill 点击 → starline 原生 showBubble（模型 pill 同款，风格与 starline 一致）。
// bubble 框架只路由 ↑↓ 与 Enter/点击（←→ 不路由给内容），因此档位操作适配为：
//   Enter/点击目标行 = 升一档（✗→✓→W→✗ 循环），执行后重开 bubble 并把
//   光标留在同一行（current 标记），连按即连续切档。
// 完整的 ←→ 线性档位在 /db 的「连接」页（键盘路径独立存在，bubble 只是加速器）。
//
// 注册时机必须在 session_start：工厂顶层注册时 starline 可能尚未加载，
// globalThis 上的 pill API 符号不存在，静默跳过后不会再补注册。
//
// 硬约束（设计文档）：starline 是可选依赖——取不到全局符号就跳过，
// 绝不 import 它的包，也绝不报错；pill 文本极短（🗄 n/m · W写数 · 🔒未解锁）。

import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { loadConnections } from "../config/connections.js";
import { readScope, saveScope, type ScopeEntry } from "../config/scope.js";
import { isUnlocked } from "../crypto/master.js";

export const PILL_KEY = "pi-db";

/** starline bubble API 的最小鸭子类型（不 import pi-starline 包） */
interface PillBubbleLineTarget {
	text: string;
	onSelect: () => void;
	current?: boolean;
}
interface PillBubbleContent {
	title?: string;
	body: (string | PillBubbleLineTarget)[];
	hint?: string;
}
interface PillBubbleHandle {
	refresh(): void;
	close(): void;
	isOpen(): boolean;
}
interface PillApi {
	register(key: string, action: (ctx: { ctx: ExtensionContext; pill?: unknown; via?: "click" | "command" }) => void | Promise<void>): () => void;
	showBubble(ctx: ExtensionContext, content: PillBubbleContent | (() => PillBubbleContent), pill?: unknown): PillBubbleHandle | undefined;
}

/** 重算并发布 pill 文本（勾选 n/m · W写数 · 🔒未解锁） */
export function refreshPillStatus(ctx: ExtensionContext): void {
	try {
		const scope = readScope(ctx);
		const total = loadConnections().connections.length;
		const writes = scope.filter((e) => e.level === "write").length;
		const lock = isUnlocked() ? "" : "🔒";
		const text = `${lock}🗄 ${scope.length}/${total}${writes > 0 ? ` ·W${writes}` : ""}`;
		ctx.ui.setStatus(PILL_KEY, text);
	} catch {
		/* 状态显示失败不影响主流程 */
	}
}

/** 注册 pill 点击 → 打开 starline bubble 连接列表（可选依赖，缺 starline 时静默） */
export function registerPillClick(pi: ExtensionAPI): void {
	const g = globalThis as Record<symbol, PillApi | undefined>;
	const api = g[Symbol.for("pi-starline.pill-api.v1")];
	if (!api?.register || !api.showBubble) return;
	api.register(PILL_KEY, ({ ctx, pill }) => {
		void openConnBubble(pi, ctx, api, pill);
	});
}

/** bubble 主流程：目标行 + Enter/点击升档（重开保持光标行）+ 即时保存作用域 */
async function openConnBubble(pi: ExtensionAPI, ctx: ExtensionContext, api: PillApi, pill: unknown): Promise<void> {
	const conns = loadConnections().connections;
	if (conns.length === 0) {
		ctx.ui.notify("还没有连接。运行 /db → 连接 → 新增。", "info");
		return;
	}
	// 档位状态：bubble 生命周期内的本地镜像（0=✗ 1=✓读 2=W写）
	const cur = readScope(ctx);
	const sel = new Map<string, 0 | 1 | 2>(conns.map((c) => [c.id, levelOf(c.id, cur)]));
	let cursorRow = 0; // 重开后 current 落在这行（↑↓ 从此继续）
	let note = ""; // 越权提示（body 末尾信息行）

	const buildContent = (): PillBubbleContent => {
		const body: (string | PillBubbleLineTarget)[] = conns.map((c, i) => {
			const lv = sel.get(c.id) ?? 0;
			// 权限槽位徽标（与 /db 连接页同款）：[__]/[R_]/[RW]，无写资格第二格显 X
			const canWrite = c.env !== "prod" && c.maxLevel === "write";
			const mark = lv === 0 ? (canWrite ? "[__]" : "[_X]") : lv === 1 ? (canWrite ? "[R_]" : "[RX]") : "[RW]";
			const env = c.env === "prod" ? "🔒PROD" : c.env.toUpperCase().padEnd(4);
			const lockNote = "";
			return {
				// id 是后台随机字段不展示；人类标识是显示名
				text: `${mark} ${env} ${c.label}${lockNote}`,
				// current：bubble 打开时的初始选中行（↑↓ 从此移动）
				current: i === cursorRow,
				onSelect: () => step(c.id, i),
			};
		});
		if (note) body.push(note);
		return {
			title: "数据库 · 本会话",
			body,
			hint: "↑↓ 选择 · enter/点击 切档 · esc 关闭 · 完整操作 /db",
		};
	};

	/** 目标行执行：升一档；PROD/限读拦截；保存作用域；重开 bubble 保持光标行 */
	const step = (id: string, row: number): void => {
		const c = conns.find((x) => x.id === id);
		if (!c) return;
		const lv = sel.get(id) ?? 0;
		let next = ((lv + 1) % 3) as 0 | 1 | 2;
		cursorRow = row;
		if (next === 2 && (c.env === "prod" || c.maxLevel === "read")) {
			// 第①层 UI 拦截（循环语义）：无写资格跳过 RW 直接回未选，note 留一次原因
			note = c.env === "prod" ? "PROD 连接不可授予写权限" : `连接 ${id} 被限定为只读（maxLevel=read）`;
			next = 0;
		} else {
			note = "";
		}
		note = "";
		sel.set(id, next);
		// 即时生效：保存 + 工具可见性 + 退役取消勾选的会话（fire-and-forget）
		const selected: ScopeEntry[] = conns
			.filter((x) => (sel.get(x.id) ?? 0) > 0)
			.map((x) => ({ id: x.id, level: sel.get(x.id) === 2 ? "write" : "read" }));
		saveScope(pi, selected);
		void import("../commands/db.js").then(({ syncScope }) => syncScope(pi, ctx, selected));
		refreshPillStatus(ctx);
		show(); // Enter/点击已关闭旧 bubble → 重开，current 停在刚操作的行
	};

	const show = (): void => {
		api.showBubble(ctx, buildContent, pill);
	};
	show();
}

function levelOf(id: string, scope: ScopeEntry[]): 0 | 1 | 2 {
	const e = scope.find((s) => s.id === id);
	return e ? (e.level === "write" ? 2 : 1) : 0;
}

export type { ScopeEntry };
