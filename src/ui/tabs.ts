// src/ui/tabs.ts —— /db 主界面：五页平铺 + tab 切换（用户共识形态）
//
// 结构（取代「主菜单 → 二级子菜单」两层）：
//   tab 栏：勾选 · 连接 · 主密钥 · 设置 · 审计（tab/shift+tab 循环，数字 1-5 直达）
//   页内直接就是原二级内容：轻交互（三态勾选 / 设置改值 / 解锁 / 删除 / 改密码）
//   即时生效；重交互（新增表单 / 更换主密码）不能嵌套弹 overlay —— 经 done 动作
//   委托 menuLoop 关闭本组件执行，完成后重开回到原页。
//
// 键位约定：
//   tab / shift+tab / 1-5  切页（焦点在输入行上时数字进输入行，不切页）
//   esc：页内有展开/确认状态先收起，否则关闭整个界面
//   页内键位见各页底部提示行

import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { Key, matchesKey, visibleWidth, wrapTextWithAnsi } from "@earendil-works/pi-tui";
import { clipToWidth, drawFrame, labeledTopBorder, OVERLAY_GEOM } from "./frame.js";
import {
	loadConnections,
	removeConnection,
	aadOf,
	type StoredConnection,
} from "../config/connections.js";
import { loadConfig, saveConfig } from "../config/plugin.js";
import { type ScopeEntry } from "../config/scope.js";
import { SPECS } from "./settings-menu.js";
import { isUnlocked, lockNow, deriveKey, setCachedKey, setFailStreak } from "../crypto/master.js";
import { tryUnseal } from "../crypto/seal.js";
import { appendAudit, recentAudit, type AuditEntry } from "../audit.js";
import { getPool } from "../session/pool.js";
import type { Env } from "../types.js";

export type TabsResult =
	| { kind: "close" }
	| { kind: "action"; do: "add-conn" | "rotate-key" | "edit-conn"; id?: string; entry: number };

const PAGE_NAMES = ["连接", "主密钥", "设置", "审计"] as const;

/** 三态档位取值：0=✗未选 1=✓读 2=W写（←→ 档位步进模型） */
type Tri = 0 | 1 | 2;

function envTag(theme: { fg(c: string, s: string): string }, env: Env): string {
	return env === "prod" ? theme.fg("error", "🔒PROD") : theme.fg("dim", env.toUpperCase().padEnd(4));
}

export async function openDbTabs(
	pi: ExtensionAPI,
	ctx: ExtensionContext,
	entryPage: number,
	onScopeSave: (selected: ScopeEntry[]) => void,
): Promise<TabsResult> {
	if (!ctx.hasUI) return { kind: "close" };
	return ctx.ui.custom<TabsResult>(
		(tui, theme, _kb, done) => {
			// ── 共享状态 ──
			let page = Math.max(0, Math.min(4, entryPage));
			let flash = ""; // 页内提示（warning），优先于默认 hint 显示
			let cached: { w: number; lines: string[] } | undefined;
			const refresh = () => {
				cached = undefined;
				tui.requestRender();
			};

			// 连接页（勾选合并于此）：triRows 是唯一列表 {连接 × 三态}
			// r/enter → ✓读（重复按取消）· w → W写（重复按取消）· e 编辑 · d 删除
			const triRows: { conn: StoredConnection; sel: Tri }[] = loadConnections().connections.map((c) => {
				const cur = currentScopeOf(pi, ctx).find((e) => e.id === c.id);
				return { conn: c, sel: cur ? ((cur.level === "write" ? 2 : 1) as Tri) : 0 };
			});
			let connCursor = 0;
			let deleteConfirm = -1; // 待二次确认删除的连接索引

			// 主密钥页
			let keyCursor = 0;
			let unlockDraft = "";
			let unlockPaste = false; // 解锁行的 bracketed paste 状态

			// 设置页
			const cfg = loadConfig();
			const dirty = new Set<string>();
			let setCursor = 0;

			// 审计页：光标行（enter 展开/收起该条详情）
			const auditEntries: AuditEntry[] = cfg.audit.enabled ? recentAudit(300, cfg.audit.dir) : [];
			let auditTop = 0;
			let auditCursor = 0; // 视口内选中行
			let auditExpanded = -1; // 展开详情的事件索引（全局）；-1 = 无
			// id → 显示名（连接可能已删，删了的回退显示 id）
			const auditLabel = new Map<string, string>(
				loadConnections().connections.map((c) => [c.id, c.label]),
			);
			const EVENT_CN: Record<string, string> = {
				write_executed: "写执行",
				write_confirmed: "写确认",
				write_denied: "写被拒",
				denied_write: "PROD写尝试",
				unlock: "解锁",
				unlock_failed: "解锁失败",
				session_open: "会话建立",
				session_closed: "会话回收",
				tx_forced_rollback: "事务强回滚",
			};

			// ── 渲染 ──
			const render = (width: number): string[] => {
				const t = theme;
				const w = Math.max(56, Math.min(88, width));
				if (cached && cached.w === w) return cached.lines;
				const inner = w - 2;
				const body: string[] = [];

				// tab 栏
				const tabs = PAGE_NAMES.map((name, i) => {
					const on = i === page;
					const num = t.fg(on ? "accent" : "dim", `${i + 1}`);
					const txt = on ? t.fg("accent", t.bold(name)) : t.fg("muted", name);
					return `${on ? "▸" : " "}${num} ${txt}`;
				}).join(t.fg("dim", "  "));
				body.push(clipToWidth(`  ${tabs}`, inner));

				// 状态数据（顶边标题用）
				const scope = triRows.filter((r) => r.sel > 0).length;
				const sid = ctx.sessionManager.getSessionId();
				let live = 0;
				for (const k of getPool().sessions.keys()) if (k.startsWith(`${sid}:`)) live++;

				// tab 栏与页内容之间的分隔
				body.push("");

				// 页内容：0=连接（含勾选状态） 1=主密钥 2=设置 3=审计
				if (page === 0) renderConn(body, inner);
				else if (page === 1) renderKey(body, inner);
				else if (page === 2) renderSettings(body, inner);
				else renderAudit(body, inner);

				// 提示区：flash 优先，否则页 hint
				body.push("");
				if (flash) body.push(clipToWidth(`  ${t.fg("warning", flash)}`, inner));
				else body.push(clipToWidth(`  ${t.fg("muted", pageHint())}`, inner));
				body.push("");
				body.push(clipToWidth(`  ${t.fg("dim", "tab/1-5 切页 · esc 关闭 · 页内键位见上")}`, inner));

				const framed = drawFrame(body, w, t, "muted");
				// 状态进标题栏：勾选/解锁/DB 会话属于全局信息，不占正文行
				const lockIcon = isUnlocked() ? t.fg("success", "🔑") : t.fg("warning", "🔒");
				const title =
					` ${t.fg("accent", t.bold("pi-db"))} ${t.fg("dim", "·")} ` +
					`${t.fg("muted", "勾选")} ${t.fg("accent", `${scope}/${triRows.length}`)} ${lockIcon} ` +
					`${t.fg("dim", "·")} ${t.fg("muted", "会话")} ${t.fg("accent", String(live))} `;
				framed[0] = labeledTopBorder(w, t, "muted", title, 1);
				cached = { w, lines: framed };
				return framed;
			};

			const pageHint = (): string => {
				switch (page) {
					case 0:
						return "←→/enter 切换 · e 编辑 · d 删除 · a 新增";
					case 1:
						return "未解锁时在「主密码」行直接键入，enter 校验；锁定即时生效";
					case 2:
						return "↑↓ 移动 · ←→/空格 改值 · 即时保存";
					default:
						return "↑↓ 移动 · enter 展开/收起详情（SQL 全文 · 理由 · 结果）· pgup/pgdn 翻页 · 异常事件标红";
				}
			};

			// ── 各页渲染 ──

			/** 档位徽标（权限槽位显示，用户共识形态）：
			 *  可写连接循环 [__] → [R_] → [RW] → [__]；
			 *  无写资格（PROD / maxLevel=read）第二格恒显锁定 X，循环退化为 [_X] → [RX] → [_X]。 */
			const boxMark = (sel: Tri, canWrite: boolean): string => {
				const t = theme;
				const cellR = sel >= 1 ? t.fg("success", "R") : "_";
				const cellW = sel === 2 ? t.fg("warning", "W") : canWrite ? "_" : t.fg("error", "X");
				return `${t.fg("dim", "[")}${cellR}${cellW}${t.fg("dim", "]")}`;
			};
			const canWriteOf = (c: StoredConnection): boolean => c.env !== "prod" && c.maxLevel === "write";

			const renderConn = (body: string[], inner: number): void => {
				const t = theme;
				if (triRows.length === 0) {
					body.push(clipToWidth(`  ${t.fg("muted", "还没有连接")}`, inner));
				}
				for (let i = 0; i < triRows.length; i++) {
					const { conn: c, sel } = triRows[i]!;
					const on = i === connCursor;
					// 档位徽标：[__]/[R_]/[RW]（无写资格第二格显 X）
					const mark = boxMark(sel, canWriteOf(c));
					// id 是后台随机字段不展示；人类标识是显示名
					const labelText = on ? t.fg("accent", t.bold(c.label)) : t.fg("muted", c.label);
					// 行尾只在删除二次确认时给出红字反馈；常规操作提示走底部 hint
					const ops = on && deleteConfirm === i ? t.fg("error", "  再按 d 确认删除 / esc 取消") : "";
					body.push(
						clipToWidth(
							`  ${on ? t.fg("accent", "▸ ") : "  "}${mark} ${envTag(t, c.env)} ${labelText}${t.fg("dim", ` · ${c.type} · max=${c.maxLevel}`)}${ops}`,
							inner,
						),
					);
				}
				if (triRows.length === 0) body.push(clipToWidth(`  ${t.fg("muted", "还没有连接 · a 新增")}`, inner));
			};

			const renderKey = (body: string[], inner: number): void => {
				const t = theme;
				const unlocked = isUnlocked();
				// 行索引统一：0 = 状态行（未解锁=密码输入 / 已解锁=锁定），1 = 更换主密码。
				// 渲染与输入共用同一套索引，杜绝「视觉选中与动作错位」。
				if (!unlocked) {
					const on = keyCursor === 0;
					const dots = t.fg("accent", "•".repeat(unlockDraft.length));
					const input = on ? `${dots}${t.fg("dim", "▮")}` : dots || t.fg("dim", "键入主密码");
					body.push(clipToWidth(`  ${on ? t.fg("accent", "▸ ") : "  "}${on ? t.fg("accent", t.bold("主密码")) : t.fg("muted", "主密码")}          ${input}`, inner));
				} else {
					const on = keyCursor === 0;
					body.push(clipToWidth(`  ${on ? t.fg("accent", "▸ ") : "  "}${on ? t.fg("accent", t.bold("锁定")) : t.fg("muted", "锁定")}${on ? t.fg("dim", "  enter 确认") : ""}`, inner));
				}
				{
					const on = keyCursor === 1;
					body.push(clipToWidth(`  ${on ? t.fg("accent", "▸ ") : "  "}${on ? t.fg("accent", t.bold("更换主密码")) : t.fg("muted", "更换主密码")}${on ? t.fg("dim", "  enter 进入多步流程") : ""}`, inner));
				}
			};

			const renderSettings = (body: string[], inner: number): void => {
				const t = theme;
				const labelWidth = Math.min(18, Math.max(...SPECS.map((s) => visibleWidth(s.id))));
				for (let i = 0; i < SPECS.length; i++) {
					const spec = SPECS[i]!;
					const on = i === setCursor;
					const isDirty = dirty.has(spec.id);
					const pad = " ".repeat(Math.max(0, labelWidth - visibleWidth(spec.id)));
					const name = on
						? `${t.fg("accent", "▸ ")}${t.fg("accent", t.bold(spec.id))}${pad}`
						: `  ${t.fg(isDirty ? "text" : "muted", spec.id)}${pad}`;
					const value = spec.show(cfg);
					const val = on
						? `${t.fg("dim", "◂ ")}${t.fg("accent", t.bold(value))}${t.fg("dim", " ▸")}`
						: isDirty
							? t.fg("warning", value)
							: t.fg("toolOutput", value);
					const dot = isDirty ? ` ${t.fg("warning", "●")}` : "";
					body.push(clipToWidth(`  ${name}  ${val}${dot}`, inner));
				}
			};

			const renderAudit = (body: string[], inner: number): void => {
				const t = theme;
				if (auditEntries.length === 0) {
					body.push(clipToWidth(`  ${t.fg("muted", "还没有审计记录")}`, inner));
					return;
				}
				const HEIGHT = 16;
				const maxTop = Math.max(0, auditEntries.length - HEIGHT);
				auditTop = Math.max(0, Math.min(auditTop, maxTop));
				// 预算行高：主行消耗 1，展开块额外消耗——放不下就停止渲染后续事件
				let budget = HEIGHT;
				let shown = 0;
				for (let gi = auditTop; gi < auditEntries.length && budget > 0; gi++) {
					const e = auditEntries[gi]!;
					const on = gi === auditTop + auditCursor;
					const bad = /denied|failed|rollback/.test(e.event);
					const time = t.fg("dim", new Date(e.at).toLocaleTimeString("zh-CN", { hour12: false }));
					// 连接显示名称（已删连接回退 id）；env 参与语义着色（PROD 红）
					const name = e.conn ? (auditLabel.get(e.conn) ?? e.conn) : "";
					const env = e.env ? ` ${t.fg(e.env === "prod" ? "error" : "dim", `[${e.env.toUpperCase()}]`)}` : "";
					const okMark = e.event === "write_executed" ? (e.ok ? t.fg("success", " ✓") : t.fg("error", " ✗")) : "";
					// 主行：时间 + 中文事件 + 名称[env]（异常类整行红，写执行带结果标记）
					const main = `  ${on ? t.fg("accent", "▸ ") : "  "}${time} ${t.fg(bad ? "error" : "text", EVENT_CN[e.event] ?? e.event)}  ${t.fg("muted", name)}${env}${okMark}`;
					body.push(bad ? t.fg("error", clipToWidth(main, inner)) : clipToWidth(main, inner));
					budget--;
					shown++;
					// SQL 首行预览（有 sql 的事件）；预算耗尽即止，绝不撑破框高
					if (e.sql && budget > 0) {
						const preview = e.sql.trim().split("\n")[0]!.slice(0, 56);
						if (preview) {
							body.push(clipToWidth(`      ${t.fg("dim", preview)}${e.sql!.trim().length > 56 ? t.fg("dim", " …") : ""}`, inner));
							budget--;
						}
					}
					// 展开块：SQL 全文（wrap 限 8 行）+ 理由 + 影响行数 + 权限 + 会话
					if (gi === auditExpanded) {
						if (e.sql && budget > 0) {
							const wrapped = wrapTextWithAnsi(e.sql.replace(/\s+/g, " ").trim(), Math.max(20, inner - 12)).slice(0, 8);
							for (const w of wrapped) {
								if (budget <= 0) break;
								body.push(clipToWidth(`      ${t.fg("toolOutput", w)}`, inner));
								budget--;
							}
						}
						const facts: string[] = [];
						if (e.reason) facts.push(`理由：${e.reason}`);
						if (e.rows !== undefined) facts.push(`影响行：${e.rows}`);
						if (e.level) facts.push(`生效权限：${e.level}`);
						if (e.ok !== undefined) facts.push(e.ok ? "结果：成功" : "结果：失败");
						if (e.session) facts.push(`会话：${e.session.slice(0, 8)}`);
						for (const f of facts) {
							if (budget <= 0) break;
							body.push(clipToWidth(`      ${t.fg("muted", f)}`, inner));
							budget--;
						}
						if (budget > 0) {
							body.push("");
							budget--;
						}
					}
				}
				body.push("");
				body.push(clipToWidth(`  ${t.fg("dim", `${auditTop + 1}-${auditTop + shown} / ${auditEntries.length}`)}  ${t.fg("muted", "enter 展开详情")}`, inner));
			};

			// ── 输入 ──

			const switchPage = (next: number): void => {
				page = ((next % 4) + 4) % 4;
				flash = "";
				refresh();
			};

			const inputFocus = (): boolean => {
				// 焦点在「行内输入行」上：字符进输入行，数字不切页
				return page === 2 && !isUnlocked() && keyCursor === 0;
			};

			const handleInput = (data: string): void => {
				// tab / shift+tab 切页
				if (matchesKey(data, Key.tab)) return switchPage(page + 1);
				if (matchesKey(data, Key.shift("tab"))) return switchPage(page - 1);
				// 数字直达（输入行上不切页）
				if (!inputFocus() && /^[1-4]$/.test(data)) return switchPage(parseInt(data, 10) - 1);
				// esc：先收页内状态，再关闭
				if (matchesKey(data, Key.escape)) {
					if (flash) {
						flash = "";
						refresh();
						return;
					}
					if (deleteConfirm >= 0) {
						deleteConfirm = -1;
						refresh();
						return;
					}
					done({ kind: "close" });
					return;
				}
				if (page === 0) return handleConnInput(data);
				if (page === 1) return handleKeyInput(data);
				if (page === 2) return handleSettingsInput(data);
				return handleAuditInput(data);
			};

			// ── 连接页 ──
			/** 勾选即时保存（fire-and-forget，UI 不等待） */
			const emitScope = (): void => {
				const selected: ScopeEntry[] = triRows
					.filter((r) => r.sel > 0)
					.map((r) => ({ id: r.conn.id, level: r.sel === 2 ? "write" : "read" }));
				onScopeSave(selected);
			};


			const handleConnInput = (data: string): void => {
				// a：新增连接 → 表单（委托外层，不能嵌套 overlay）
				if (data.length === 1 && (data === "a" || data === "A")) {
					done({ kind: "action", do: "add-conn", entry: 0 });
					return;
				}
				if (triRows.length === 0) return;
				if (matchesKey(data, Key.up)) {
					connCursor = (connCursor - 1 + triRows.length) % triRows.length;
					flash = "";
					deleteConfirm = -1;
					refresh();
					return;
				}
				if (matchesKey(data, Key.down)) {
					connCursor = (connCursor + 1) % triRows.length;
					flash = "";
					deleteConfirm = -1;
					refresh();
					return;
				}
				// enter = 循环切档（与 pill 完全同语义）：
				// [__]→[R_]→[RW]→[__]；无写资格跳过 RW：[_X]→[RX]→[_X]
				if (matchesKey(data, Key.enter)) {
					cycleLevel();
					return;
				}
				const c = triRows[connCursor]!.conn;

				// ── ←→ 档位步进：→ 未选→读→写；← 写→读→未选（取消=退到底）──
				if (matchesKey(data, Key.left)) {
					setStep(-1);
					return;
				}
				if (matchesKey(data, Key.right)) {
					setStep(1);
					return;
				}

				// e：编辑（表单预填，含测试与改密码）——委托外层
				if (data.length === 1 && (data === "e" || data === "E")) {
					done({ kind: "action", do: "edit-conn", id: c.id, entry: 0 });
					return;
				}
				// d：删除（行内二次确认）
				if (data.length === 1 && (data === "d" || data === "D")) {
					if (deleteConfirm !== connCursor) {
						deleteConfirm = connCursor;
						refresh();
						return;
					}
					removeConnection(c.id);
					const scopeNow = currentScopeOf(pi, ctx).filter((e) => e.id !== c.id);
					onScopeSave(scopeNow);
					flash = `已删除 ${c.id}`;
					deleteConfirm = -1;
					// 刷新本地列表；勾选状态按刚保存的 scope（已过滤被删 id）重建
					const file = loadConnections();
					triRows.length = 0;
					for (const cc of file.connections) {
						const cur = scopeNow.find((e) => e.id === cc.id);
						triRows.push({ conn: cc, sel: cur ? ((cur.level === "write" ? 2 : 1) as Tri) : 0 });
					}
					connCursor = Math.min(connCursor, Math.max(0, triRows.length - 1));
					refresh();
					return;
				}
			};

			/** enter 循环切档：+1 回绕；无写资格的连接跳过写档（[_X]→[RX]→[_X]）。 */
			const cycleLevel = (): void => {
				const row = triRows[connCursor]!;
				let next = ((row.sel + 1) % 3) as Tri;
				if (next === 2 && !canWriteOf(row.conn)) {
					// 无写资格：跳过 RW 直接回未选，同时留一次提示说明原因
					flash = row.conn.env === "prod" ? "PROD 连接不可授予写权限" : `连接 ${row.conn.id} 被限定为只读（maxLevel=read）`;
					row.sel = 0;
					emitScope();
					refresh();
					return;
				}
				row.sel = next;
				flash = "";
				emitScope();
				refresh();
			};

			/** 档位步进核心（←→ 线性）：sel ∈ {0 未选, 1 读, 2 写}，→ 升档 / ← 降档（← 到底=取消勾选）。
			 *  写档前的 UI 拦截（第①层）：PROD 永不进 W；maxLevel=read 的连接同样拒绝。 */
			const setStep = (delta: 1 | -1): void => {
				const row = triRows[connCursor]!;
				const next = row.sel + delta;
				if (next < 0 || next > 2) return; // 已在线性档位端点
				if (next === 2) {
					if (row.conn.env === "prod") {
						flash = "PROD 连接不可授予写权限";
						refresh();
						return;
					}
					if (row.conn.maxLevel === "read") {
						flash = `连接 ${row.conn.id} 被限定为只读（maxLevel=read）`;
						refresh();
						return;
					}
				}
				row.sel = next as Tri;
				flash = "";
				emitScope(); // 即时生效
				refresh();
			};

			// ── 主密钥页 ──
			const handleKeyInput = (data: string): void => {
				const unlocked = isUnlocked();
				// 解锁行：掩码输入
				if (!unlocked && keyCursor === 0) {
					// ↑↓ 从输入行跳到「更换主密码」行（方向键是转义序列，不与字符输入冲突）
					if (matchesKey(data, Key.up) || matchesKey(data, Key.down)) {
						keyCursor = 1;
						flash = "";
						refresh();
						return;
					}
					if (matchesKey(data, Key.enter)) {
						if (!unlockDraft) return;
						void tryUnlock(unlockDraft);
						return;
					}
					// bracketed paste（主密码常从密码管理器粘贴而来）
					if (data.includes("\x1b[200~")) {
						unlockPaste = true;
						const chunk = data.replace(/\x1b\[200~/g, "");
						if (data.includes("\x1b[201~")) unlockPaste = false;
						unlockDraft += chunk.replace(/\x1b\[201~/g, "").replace(/[\x00-\x1f\x7f]/g, "");
						refresh();
						return;
					}
					if (unlockPaste) {
						if (data.includes("\x1b[201~")) unlockPaste = false;
						unlockDraft += data.replace(/\x1b\[201~/g, "").replace(/[\x00-\x1f\x7f]/g, "");
						refresh();
						return;
					}
					if (matchesKey(data, Key.backspace)) {
						unlockDraft = [...unlockDraft].slice(0, -1).join("");
						refresh();
						return;
					}
					if (data.length === 1 && data >= " " && data !== "\x7f") {
						unlockDraft += data;
						refresh();
					}
					return;
				}
				if (matchesKey(data, Key.up) || matchesKey(data, Key.down)) {
					// 两行布局：0=状态行（解锁输入/锁定），1=更换主密码
					keyCursor = keyCursor === 0 ? 1 : 0;
					flash = "";
					refresh();
					return;
				}
				if (matchesKey(data, Key.enter) || data === " ") {
					if (unlocked && keyCursor === 0) {
						// 锁定动作：行索引 0 与渲染高亮一致（此前用 keyOps.indexOf 错位）
						lockNow();
						flash = "已锁定：内存密钥已清除";
						unlockDraft = "";
						refresh();
						return;
					}
					if (!unlocked && keyCursor === 0) return; // 未解锁的状态行不走这里（前面分支已拦截）
					// keyCursor === 1：更换主密码——多步流程不能嵌套，委托外层
					done({ kind: "action", do: "rotate-key", entry: 1 });
				}
			};

			const tryUnlock = async (pw: string): Promise<void> => {
				const file = loadConnections();
				if (!file.kdf.salt) {
					flash = "还没有任何连接，无需解锁";
					refresh();
					return;
				}
				const key = await deriveKey(pw, file.kdf);
				const first = file.connections[0];
				if (first && !tryUnseal(key, first.secret, aadOf(first))) {
					appendAudit({ event: "unlock_failed", detail: "tabs" });
					flash = "主密码错误（GCM 校验失败）";
					unlockDraft = "";
					refresh();
					return;
				}
				setCachedKey(key);
				setFailStreak(0);
				appendAudit({ event: "unlock" });
				unlockDraft = "";
				flash = "";
				keyCursor = 0;
				refresh();
			};

			// ── 设置页 ──
			const handleSettingsInput = (data: string): void => {
				if (matchesKey(data, Key.up)) {
					setCursor = (setCursor - 1 + SPECS.length) % SPECS.length;
					flash = "";
					refresh();
					return;
				}
				if (matchesKey(data, Key.down)) {
					setCursor = (setCursor + 1) % SPECS.length;
					flash = "";
					refresh();
					return;
				}
				const cycle = (delta: 1 | -1): void => {
					const spec = SPECS[setCursor]!;
					const choices = spec.choices();
					const cur = choices.indexOf(spec.show(cfg));
					const next = cur < 0 ? 0 : (cur + delta + choices.length) % choices.length;
					if (choices[next] === spec.show(cfg)) return;
					void spec.apply(cfg, next, ctx).then((ok) => {
						if (ok) {
							dirty.add(spec.id);
							saveConfig(cfg); // 即时保存
							refresh();
						} else {
							flash = "已取消（machine 档需要确认）";
							refresh();
						}
					});
				};
				if (matchesKey(data, Key.left)) return cycle(-1);
				if (matchesKey(data, Key.right) || data === " ") return cycle(1);
			};

			// ── 审计页 ──
			const handleAuditInput = (data: string): void => {
				if (auditEntries.length === 0) return;
				const maxTop = Math.max(0, auditEntries.length - 16);
				if (matchesKey(data, Key.up)) {
					if (auditCursor > 0) auditCursor--;
					else if (auditTop > 0) auditTop--;
					refresh();
				} else if (matchesKey(data, Key.down)) {
					if (auditCursor < 15) auditCursor++;
					else if (auditTop < maxTop) auditTop++;
					refresh();
				} else if (matchesKey(data, Key.pageUp)) {
					auditTop = Math.max(0, auditTop - 16);
					refresh();
				} else if (matchesKey(data, Key.pageDown)) {
					auditTop = Math.min(maxTop, auditTop + 16);
					refresh();
				} else if (matchesKey(data, Key.enter)) {
					// 展开/收起选中事件的详情（SQL 全文 + 理由 + 结果）
					const gi = auditTop + auditCursor;
					auditExpanded = auditExpanded === gi ? -1 : gi;
					refresh();
				}
			};

			return {
				render,
				handleInput,
				invalidate: () => {
					cached = undefined;
				},
			};
		},
		{
			overlay: true,
			overlayOptions: { ...OVERLAY_GEOM, width: 88 },
			blocked: { kind: "question", message: "pi-db" },
		},
	);
}

// ── 工具 ──────────────────────────────────────

function currentScopeOf(pi: ExtensionAPI, ctx: ExtensionContext): ScopeEntry[] {
	void pi;
	// 读取当前会话 scope（回放最后一条 pi.db.scope entry）
	const entries = ctx.sessionManager.getEntries();
	let data: { selected?: ScopeEntry[] } | null = null;
	for (const e of entries) {
		if (
			e &&
			typeof e === "object" &&
			(e as { type?: string }).type === "custom" &&
			(e as { customType?: string }).customType === "pi.db.scope"
		) {
			data = (e as { data?: { selected?: ScopeEntry[] } }).data ?? null;
		}
	}
	return data?.selected ?? [];
}


