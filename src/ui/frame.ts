// src/ui/frame.ts —— 圆角框绘制助手
// 抄自 pi-tidy src/draw/frame-draw.ts（MIT，作者 Andy8647）并按需精简：
//   drawFrame / labeledTopBorder / clipToWidth / padToWidth
// 精简掉的部分：rail 风格（本扩展固定用 frame）、背景填充剥离（我们的行无背景填充）。

import { truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import type { Theme, ThemeColor } from "@earendil-works/pi-coding-agent";

/** `truncateToWidth`，但只对实际超宽的行生效（性能：fits 时零分配） */
export function clipToWidth(line: string, width: number, ellipsis = "…"): string {
	return visibleWidth(line) <= width ? line : truncateToWidth(line, width, ellipsis);
}

/** 按可见宽度补齐/截断到正好 width 列 */
export function padToWidth(line: string, width: number): string {
	const w = visibleWidth(line);
	if (w === width) return line;
	if (w < width) return line + " ".repeat(width - w);
	return truncateToWidth(line, width);
}

/** 顶边嵌标题：`╭─ label ───────╮`。label 到达时已着色；只画规则线部分 */
export function labeledTopBorder(
	width: number,
	theme: Theme,
	color: ThemeColor,
	label: string,
	lead = 1,
): string {
	const inner = Math.max(2, width - 2);
	const bc = (s: string) => theme.fg(color, s);
	const labelCells = visibleWidth(label);
	const rest = inner - 2 - lead - labelCells;
	if (rest < 1) return bc(`╭${"─".repeat(inner)}╮`);
	return `${bc(`╭${"─".repeat(lead)} `)}${label}${bc(` ${"─".repeat(rest)}╮`)}`;
}

/** 圆角框：body 行两侧加 │ 并 pad 到内宽，首尾封闭。边框颜色随语义（accent/muted） */
export function drawFrame(lines: string[], width: number, theme: Theme, color: ThemeColor): string[] {
	const inner = Math.max(2, width - 2);
	const bc = (s: string) => theme.fg(color, s);
	const side = bc("│");
	const out: string[] = [bc(`╭${"─".repeat(inner)}╮`)];
	for (const line of lines) {
		out.push(`${side}${padToWidth(line, inner)}${side}`);
	}
	out.push(bc(`╰${"─".repeat(inner)}╯`));
	return out;
}

// ── tidy settings 的行风格助手 ──────────────────

/** 选中行值样式：`◂ value ▸`（accent + bold） */
export function selValue(theme: Theme, value: string): string {
	return `${theme.fg("dim", "◂ ")}${theme.fg("accent", theme.bold(value))}${theme.fg("dim", " ▸")}`;
}

/** 选中行光标前缀 */
export function selCursor(theme: Theme): string {
	return theme.fg("accent", "▸ ");
}

/** 统一尺寸：tidy settings 的 overlay 参数形态 */
export const OVERLAY_GEOM = { anchor: "center", width: 76, minWidth: 42, margin: 1 } as const;

/** 统一键位提示行（dim） */
export function keyHint(theme: Theme, text: string): string {
	return theme.fg("dim", text);
}
