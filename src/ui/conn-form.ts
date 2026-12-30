// src/ui/conn-form.ts —— 新增连接表单（单屏一次输入，tidy 风格）
//
// 交互模型（对齐 pi-tidy settings 的行编辑体验）：
//   ↑↓ 移动字段 · 文本字段直接键入（尾部追加 / backspace 删尾）·
//   枚举字段 ←→/空格 循环 · action 行 enter/空格 触发 · enter 在文本字段上跳下一个
// 首个连接（还没有 kdf）时表单尾部追加「主密码/确认」两行——真正一次输入全部信息。
// 测试连接是表单内的一行 action：草稿值即测，结果显示在行上，不用先保存。

import type { ExtensionContext, Theme } from "@earendil-works/pi-coding-agent";
import { CURSOR_MARKER, renderFakeCursor, Key, matchesKey, visibleWidth, type Focusable, type TUI } from "@earendil-works/pi-tui";
import { clipToWidth, drawFrame, labeledTopBorder, OVERLAY_GEOM } from "./frame.js";

export interface FormRow {
	id: string;
	label: string;
	/** text=直接键入 · secret=掩码键入 · enum=←→循环 · number=键入（数字） */
	kind: "text" | "secret" | "enum" | "number";
	value: string;
	/** 枚举候选：静态数组，或按其他字段动态收窄（如 PROD 时 maxLevel 只剩 read） */
	choices?: readonly string[] | ((form: Map<string, string>) => readonly string[]);
	/** 值为空时的占位提示 */
	placeholder?: string;
	/** 描述区补充说明 */
	hint?: string;
	/** 校验：返回错误消息或 null */
	validate?(v: string, form: Map<string, string>): string | null;
	/** 空值时允许（提交时 validate 负责把关） */
	optional?: boolean;
}

export interface FormSpec {
	title: string;
	rows: FormRow[];
	/** 任一字段变化后的联动钩子（如 env 切到 prod 时把 maxLevel 归位 read） */
	onAnyChange?(rows: FormRow[]): void;
	/** 额外的 action 行（如「测试连接」） */
	actions: { label: string; hint: string; run(form: Map<string, string>, setResult: (s: string) => void): Promise<void> }[];
	/** 底部固定提示 */
	footerHint?: string;
}

export interface FormResult {
	/** submit=保存（values 为全部字段值）；cancel=esc */
	kind: "submit" | "cancel";
	values: Map<string, string>;
}

const LABEL_WIDTH = 14;

export async function openForm(ctx: ExtensionContext, spec: FormSpec): Promise<FormResult | null> {
	if (!ctx.hasUI) return null;
	return ctx.ui.custom<FormResult | null>(
		(tui, theme, _kb, done) => new FormShell(tui, theme, spec, done).init(),
		{
			overlay: true,
			overlayOptions: { ...OVERLAY_GEOM, width: 72, minWidth: 50 },
			blocked: { kind: "question", message: spec.title },
		},
	);
}

class FormShell implements Focusable {
	focused = true;
	private rows: FormRow[];
	private actionResults: string[] = [];
	private actionFlash = -1; // 正在执行的 action 行号（"测试中…"）
	private idx = 0; // 0..rows.length-1 = 字段；rows.length+i = action；rows.length+actions.length = 保存
	private errMsg = "";
	private paste = false; // bracketed paste 跨 chunk 状态
	/** 每个字段的编辑游标（按字符索引，兼容中文/emoji）；枚举与 action 行不用 */
	private cursors: number[];
	private cached: { w: number; lines: string[] } | undefined;

	constructor(
		private readonly tui: TUI,
		private readonly theme: Theme,
		private readonly spec: FormSpec,
		private readonly done: (r: FormResult | null) => void,
	) {
		this.rows = spec.rows;
		this.actionResults = spec.actions.map(() => "");
		// 初始游标落在值末尾（保留旧行为：进入字段即可直接追加）
		this.cursors = this.rows.map((r) => Array.from(r.value).length);
	}

	get totalRows(): number {
		// 字段 + action + 保存
		return this.rows.length + this.spec.actions.length + 1;
	}

	init() {
		return {
			render: (w: number) => this.render(w),
			handleInput: (d: string) => this.handleInput(d),
			invalidate: () => {
				this.cached = undefined;
			},
			focused: this.focused,
		};
	}

	private values(): Map<string, string> {
		const m = new Map<string, string>();
		for (const r of this.rows) m.set(r.id, r.value);
		return m;
	}

	/** 该行游标位置（钳到当前值长度内，防止值被外部改动后越界） */
	private cursorOf(i: number, r: FormRow): number {
		const len = Array.from(r.value).length;
		return Math.min(this.cursors[i] ?? len, len);
	}

	/** 在游标处插入字符（游标随之后移）；数字字段只收数字 */
	private insertAtCursor(i: number, r: FormRow, text: string): void {
		const chars = Array.from(r.value);
		let cur = this.cursorOf(i, r);
		for (const ch of text) {
			if (ch < " " || ch === "\x7f") continue;
			if (r.kind === "number" && !/[0-9]/.test(ch)) continue;
			chars.splice(cur, 0, ch);
			cur++;
		}
		r.value = chars.join("");
		this.cursors[i] = cur;
	}

	/** 粘贴块插入：过滤控制字符与换行（单行字段）；数字字段只收数字 */
	private insertChunk(i: number, r: FormRow, text: string): void {
		this.insertAtCursor(i, r, text);
		this.afterChange();
	}

	/** 值变更后的统一出口：业务联动钩子 + 清校验错误 + 重绘 */
	private afterChange(): void {
		if (this.spec.onAnyChange) this.spec.onAnyChange(this.rows);
		this.errMsg = "";
		this.refresh();
	}

	private refresh(): void {
		this.cached = undefined;
		this.tui.requestRender();
	}

	// ── 渲染 ──────────────────────────────────────

	private render(width: number): string[] {
		const t = this.theme;
		const w = Math.max(50, Math.min(72, width));
		if (this.cached && this.cached.w === w) return this.cached.lines;
		const inner = w - 2;
		const body: string[] = [""];

		const emit = (isSel: boolean, label: string, valueCell: string) => {
			// 对齐必须按可见宽度算：标签是 ANSI 着色串 + 中文多列，
			// String.padEnd 按字节算会把值列推得参差不齐
			const prefix = isSel ? t.fg("accent", "▸ ") : "  ";
			const styled = isSel ? t.fg("accent", t.bold(label)) : t.fg("muted", label);
			const used = 2 + visibleWidth(label); // 前缀 + 标签
			const pad = " ".repeat(Math.max(2, LABEL_WIDTH + 4 - used));
			body.push(clipToWidth(`  ${prefix}${styled}${pad}  ${valueCell}`, inner));
		};

		// 字段行
		for (let i = 0; i < this.rows.length; i++) {
			const r = this.rows[i]!;
			const isSel = i === this.idx;
			let valueCell: string;
			if (r.kind === "enum") {
				const ch = r.choices ?? [];
				const cur = r.value;
				// 枚举：◂ value ▸ 提示可循环
				valueCell = isSel
					? `${t.fg("dim", "◂ ")}${t.fg("accent", t.bold(cur))}${t.fg("dim", " ▸")}`
					: t.fg("toolOutput", cur);
				void ch;
			} else {
				const secret = r.kind === "secret";
				// 掩码按字符数打点：游标也是按字符索引，两边口径必须一致
				const chars = secret ? Array.from(r.value, () => "•") : Array.from(r.value);
				const shown = chars.join("");
				if (isSel) {
					// 文本光标：按 pi-tui 标准写法，把光标所在字符交给假光标（末尾用空格），
					// 后段从游标后一位开始，不额外插入空白；硬件光标由 CURSOR_MARKER 定位
					const cur = this.cursorOf(i, r);
					const atCursor = chars[cur];
					const before = t.fg("accent", chars.slice(0, cur).join(""));
					const after = t.fg("accent", chars.slice(atCursor === undefined ? cur : cur + 1).join(""));
					valueCell = `${before}${CURSOR_MARKER}${renderFakeCursor(atCursor === undefined ? " " : t.fg("accent", atCursor))}${after}`;
				} else {
					const display = shown || t.fg("dim", r.placeholder ?? "");
					valueCell = r.value ? t.fg("toolOutput", display) : t.fg("dim", display);
				}
			}
			emit(isSel, r.label, valueCell);
		}

		// action 行（测试连接等）
		for (let a = 0; a < this.spec.actions.length; a++) {
			const i = this.rows.length + a;
			const isSel = i === this.idx;
			const res = this.actionResults[a]!;
			const running = isSel && this.actionFlash === a;
			const cell = running
				? t.fg("muted", "测试中…")
				: res
					? res.startsWith("✓")
						? t.fg("success", res)
						: res.startsWith("…")
							? t.fg("muted", res)
							: t.fg("error", res)
					: isSel
						? `${t.fg("dim", "◂ ")}${t.fg("accent", "空格执行")}${t.fg("dim", " ▸")}`
						: t.fg("dim", "空格执行");
			emit(isSel, this.spec.actions[a]!.label, cell);
		}

		// 保存行
		const saveSel = this.idx === this.totalRows - 1;
		const saveCell = saveSel
			? `${t.fg("dim", "◂ ")}${t.fg("accent", t.bold("enter"))}${t.fg("dim", " ▸")}`
			: t.fg("dim", "enter");
		emit(saveSel, "保存连接", saveCell);

		// 描述区：活动行 hint；校验错误优先展示
		const activeRow = this.rows[this.idx];
		const activeAction = this.idx >= this.rows.length && this.idx < this.totalRows - 1 ? this.spec.actions[this.idx - this.rows.length] : undefined;
		const desc = this.errMsg
			? t.fg("error", this.errMsg)
			: activeRow?.hint
				? t.fg("muted", activeRow.hint)
				: activeAction?.hint
					? t.fg("muted", activeAction.hint)
					: saveSel
						? t.fg("muted", "enter 提交全部字段（校验不过会提示）· esc 取消")
						: "";
		body.push("");
		if (desc) body.push(clipToWidth(`  ${desc}`, inner));

		body.push("");
		// 底部提示拆两行：单行宽度会超出最小弹窗宽度 50 被截断，导致末尾「esc 取消」显示不全
		body.push(clipToWidth(`  ${t.fg("dim", "↑↓ 移动 · 直接键入 · ←→ 移光标/切换枚举")}`, inner));
		body.push(clipToWidth(`  ${t.fg("dim", "enter 下一项/保存 · esc 取消")}`, inner));

		const framed = drawFrame(body, w, t, "muted");
		framed[0] = labeledTopBorder(w, t, "muted", ` ${t.fg("accent", t.bold(this.spec.title))} `, 1);
		this.cached = { w, lines: framed };
		return framed;
	}

	// ── 输入 ──────────────────────────────────────

	private handleInput(data: string): void {
		const t = this.theme;
		void t;
		if (matchesKey(data, Key.escape)) {
			this.done(null);
			return;
		}
		if (matchesKey(data, Key.up)) {
			this.idx = (this.idx - 1 + this.totalRows) % this.totalRows;
			this.errMsg = "";
			this.refresh();
			return;
		}
		if (matchesKey(data, Key.down)) {
			this.idx = (this.idx + 1) % this.totalRows;
			this.errMsg = "";
			this.refresh();
			return;
		}
		if (matchesKey(data, Key.tab)) {
			// enter/tab 都跳下一项
			this.idx = (this.idx + 1) % this.totalRows;
			this.errMsg = "";
			this.refresh();
			return;
		}

		// action 行：enter/空格 触发
		if (this.idx >= this.rows.length && this.idx < this.totalRows - 1) {
			if (matchesKey(data, Key.enter) || data === " ") {
				const a = this.idx - this.rows.length;
				const action = this.spec.actions[a]!;
				this.actionFlash = a;
				this.actionResults[a] = "…执行中";
				this.refresh();
				void action
					.run(this.values(), (s) => {
						this.actionResults[a] = s;
					})
					.catch(() => {
						this.actionResults[a] = "✗ 执行失败";
					})
					.finally(() => {
						this.actionFlash = -1;
						this.refresh();
					});
				return;
			}
			return;
		}

		// 保存行
		if (this.idx === this.totalRows - 1) {
			if (matchesKey(data, Key.enter) || data === " ") {
				this.trySubmit();
			}
			return;
		}

		// 字段行
		const r = this.rows[this.idx]!;
		if (r.kind === "enum") {
			if (matchesKey(data, Key.left) || data === " " || matchesKey(data, Key.right)) {
				// 动态候选（字段联动）：PROD 时 maxLevel 只剩 read → 单候选锁定，按键无反应
				const ch = typeof r.choices === "function" ? r.choices(this.values()) : (r.choices ?? []);
				if (ch.length <= 1) return;
				const cur = ch.indexOf(r.value);
				const delta = matchesKey(data, Key.left) ? -1 : 1;
				r.value = ch[(cur < 0 ? 0 : (cur + delta + ch.length)) % ch.length]!;
				this.afterChange();
				return;
			}
			if (matchesKey(data, Key.enter)) {
				this.idx = (this.idx + 1) % this.totalRows;
				this.errMsg = "";
				this.refresh();
			}
			return;
		}

		// 文本字段光标左右移动：卡在边界则不重绘
		if (matchesKey(data, Key.left) || matchesKey(data, Key.right)) {
			const cur = this.cursorOf(this.idx, r);
			const len = Array.from(r.value).length;
			const next = matchesKey(data, Key.left) ? Math.max(0, cur - 1) : Math.min(len, cur + 1);
			if (next !== cur) {
				this.cursors[this.idx] = next;
				this.refresh();
			}
			return;
		}

		// bracketed paste：终端粘贴一次性到达（\x1b[200~内容\x1b[201~），跨 chunk 拼接
		if (data.includes("\x1b[200~")) {
			this.paste = true;
			const chunk = data.replace(/\x1b\[200~/g, "");
			if (data.includes("\x1b[201~")) {
				this.paste = false;
				this.insertChunk(this.idx, r, chunk.replace(/\x1b\[201~/g, ""));
			} else {
				this.insertChunk(this.idx, r, chunk);
			}
			return;
		}
		if (this.paste) {
			if (data.includes("\x1b[201~")) {
				this.paste = false;
				this.insertChunk(this.idx, r, data.replace(/\x1b\[201~/g, ""));
			} else {
				this.insertChunk(this.idx, r, data);
			}
			return;
		}
		// 文本/掩码/数字：backspace 删游标前一个字符（不是固定删尾）
		if (matchesKey(data, Key.backspace)) {
			const chars = Array.from(r.value);
			const cur = this.cursorOf(this.idx, r);
			if (cur === 0) return;
			chars.splice(cur - 1, 1);
			r.value = chars.join("");
			this.cursors[this.idx] = cur - 1;
			this.afterChange();
			return;
		}
		if (matchesKey(data, Key.enter)) {
			this.idx = (this.idx + 1) % this.totalRows;
			this.errMsg = "";
			this.refresh();
			return;
		}
		// 单可打印字符（数字字段只收数字）：插入游标处
		if (data.length === 1 && data >= " " && data !== "\x7f") {
			if (r.kind === "number" && !/[0-9]/.test(data)) return;
			this.insertAtCursor(this.idx, r, data);
			this.errMsg = "";
			this.refresh();
		}
	}

	/** 校验并提交；不过时错误进描述区，不关表单 */
	private trySubmit(): void {
		const vals = this.values();
		for (const r of this.rows) {
			if (r.optional && !r.value) continue;
			const err = r.validate?.(r.value, vals) ?? (!r.value && !r.optional ? "不能为空" : null);
			if (err) {
				this.errMsg = `${r.label}: ${err}`;
				// 跳到出错字段
				this.idx = this.rows.indexOf(r);
				this.refresh();
				return;
			}
		}
		this.done({ kind: "submit", values: vals });
	}
}

