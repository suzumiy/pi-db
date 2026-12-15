// src/ui/secret-input.ts —— 自绘掩码输入框（M9，tidy 风格）
//
// 为什么不用 ctx.ui.input：它明文回显，主密码会留在终端回滚缓冲区（防线 A9）。
// 本组件用 ctx.ui.custom 自绘：逐字符打 •、真值只存内存、render 输出里从不出现明文。
// 光标按 tui.md 规范：Focusable + CURSOR_MARKER + renderFakeCursor。
// 键盘支持：可打印字符追加、backspace 删尾、enter 提交、esc 取消；粘贴按字符插入。

import type { ExtensionContext, Theme } from "@earendil-works/pi-coding-agent";
import { CURSOR_MARKER, renderFakeCursor, type Focusable, type TUI, Key, matchesKey } from "@earendil-works/pi-tui";
import { clipToWidth, drawFrame, labeledTopBorder, OVERLAY_GEOM } from "./frame.js";

export interface MaskedResult {
	kind: "ok" | "cancel" | "timeout";
	value?: string;
}

/** 弹出掩码输入框并等待完成。timeoutSec=0 表示永不超时 */
export async function promptMasked(
	ctx: ExtensionContext,
	title: string,
	opts: { timeoutSec?: number; hint?: string; requireMin?: number } = {},
): Promise<MaskedResult> {
	if (!ctx.hasUI) return { kind: "cancel" };
	return ctx.ui.custom<MaskedResult>(
		(tui, theme, _kb, done) => new MaskedInput(tui, theme, title, opts, done).init(),
		{
			// auth：终端程序状态显示 pi 在等敏感输入
			blocked: { kind: "auth", message: title },
			overlay: true,
			overlayOptions: { ...OVERLAY_GEOM, width: 56, minWidth: 36 },
		},
	);
}

class MaskedInput implements Focusable {
	focused = true;
	private chars: string[] = [];
	private cached: { w: number; lines: string[] } | undefined;
	private timer: ReturnType<typeof setTimeout> | undefined;
	private paste = false;

	constructor(
		private readonly tui: TUI,
		private readonly theme: Theme,
		private readonly title: string,
		private readonly opts: { timeoutSec?: number; hint?: string; requireMin?: number },
		private readonly done: (r: MaskedResult) => void,
	) {}

	init(): { render: (width: number) => string[]; handleInput: (data: string) => void; invalidate: () => void; focused: boolean } {
		const sec = this.opts.timeoutSec ?? 0;
		if (sec > 0) {
			// 超时与 Esc 返回不同的结果类型（错误码不同，见 §11）
			this.timer = setTimeout(() => this.finish({ kind: "timeout" }), sec * 1000);
			(this.timer as { unref?: () => void }).unref?.();
		}
		return {
			render: (w: number) => this.render(w),
			handleInput: (d: string) => this.handleInput(d),
			invalidate: () => {
				this.cached = undefined;
			},
			focused: this.focused,
		};
	}

	private finish(r: MaskedResult): void {
		if (this.timer) clearTimeout(this.timer);
		// 完成即抹掉内存中的字符引用（防后续 render/dump 泄露）
		this.chars = [];
		this.done(r);
	}

	private render(width: number): string[] {
		const w = Math.max(36, Math.min(56, width));
		if (this.cached && this.cached.w === w) return this.cached.lines;
		const t = this.theme;
		const inner = w - 2;
		const min = this.opts.requireMin ?? 0;
		const dots = "•".repeat(this.chars.length);
		const hint = this.opts.hint ?? "enter 确认 · esc 取消";
		const minNote =
			min > 0
				? this.chars.length >= min
					? t.fg("success", ` ✓ 至少 ${min} 位`)
					: t.fg("warning", ` 还需 ${min - this.chars.length} 位`)
				: "";
		// 光标：CURSOR_MARKER 紧贴视觉光标前，光标 cell 包 fake cursor 标记
		const cursorCell = renderFakeCursor(this.chars.length > 0 ? " " : " ");
		const body: string[] = [
			"",
			clipToWidth(`  ${t.fg("accent", dots)}${CURSOR_MARKER}${cursorCell}${minNote ? `  ${minNote}` : ""}`, inner),
			"",
			clipToWidth(`  ${t.fg("muted", hint)}`, inner),
			"",
		];
		const framed = drawFrame(body, w, t, "muted");
		framed[0] = labeledTopBorder(w, t, "muted", ` ${t.fg("accent", t.bold(this.title))} `, 1);
		this.cached = { w, lines: framed };
		return framed;
	}

	private handleInput(data: string): void {
		// 取消/提交
		if (matchesKey(data, Key.escape)) {
			this.finish({ kind: "cancel" });
			return;
		}
		if (matchesKey(data, Key.enter)) {
			this.finish({ kind: "ok", value: this.chars.join("") });
			return;
		}
		if (matchesKey(data, Key.backspace)) {
			this.chars.pop();
			this.refresh();
			return;
		}
		// bracketed paste：序列首尾剥掉，内容按字符插入
		if (data.includes("\x1b[200~")) {
			this.paste = true;
			data = data.replace(/\x1b\[200~/g, "");
			if (data.includes("\x1b[201~")) {
				this.paste = false;
				this.insert(data.replace(/\x1b\[201~/g, ""));
			} else {
				this.insert(data);
			}
			return;
		}
		if (this.paste) {
			if (data.includes("\x1b[201~")) {
				this.paste = false;
				this.insert(data.replace(/\x1b\[201~/g, ""));
			} else {
				this.insert(data);
			}
			return;
		}
		// 其余控制序列（方向键、功能键等）忽略；单可打印字符插入
		if (data.length === 1 && data >= " " && data !== "\x7f") {
			this.insert(data);
		}
	}

	private insert(text: string): void {
		// 只收可打印字符，过滤粘贴里的控制字符与换行（密码不含换行）
		for (const ch of text) {
			if (ch >= " " && ch !== "\x7f") this.chars.push(ch);
		}
		this.refresh();
	}

	private refresh(): void {
		this.cached = undefined;
		this.tui.requestRender();
	}
}
