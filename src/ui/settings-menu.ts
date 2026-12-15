// src/ui/settings-menu.ts —— s 子菜单：设置编辑（M8，tidy 风格）
//
// 完全对齐 pi-tidy settings 的交互：↑↓ 移动、←→/空格 直接循环改值、
// 改动即时保存（无 draft，本扩展的设置全部即时生效、无 preview 需求）。
// 数字项提供 presets 循环（tidy 的 numberSpec 同款）。
// machine 档循环到位时弹二次确认（§6.2 警示原文），拒绝则跳过不落。

import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import type { PluginConfig } from "../config/plugin.js";
import { getCachedKey } from "../crypto/master.js";
import { persistMachineKey, revokeMachineKey } from "../crypto/machine.js";

interface SettingSpec {
	id: string;
	desc: string;
	/** 展示当前值 */
	show(cfg: PluginConfig): string;
	/** 循环候选（展示形态）。null = 不可循环（本菜单所有项都可循环） */
	choices(): string[];
	/** 应用「第 nextIdx 个候选」。返回 false = 用户拒绝（machine 确认），保持原值 */
	apply(cfg: PluginConfig, nextIdx: number, ctx: ExtensionContext): Promise<boolean>;
}

const PERSISTENCE_CHOICES = ["never", "process", "machine"];

function numSpec(id: string, desc: string, presets: readonly number[], read: (c: PluginConfig) => number, write: (c: PluginConfig, n: number) => void): SettingSpec {
	return {
		id,
		desc,
		show: (c) => String(read(c)),
		choices: () => presets.map(String),
		async apply(c, nextIdx) {
			write(c, presets[nextIdx]!);
			return true;
		},
	};
}

export const SPECS: SettingSpec[] = [
	numSpec("unlockTimeout", "解锁弹窗超时秒数（0=永不）", [60, 120, 180, 300, 600, 0], (c) => c.unlockPromptTimeoutSec, (c, n) => (c.unlockPromptTimeoutSec = n)),
	numSpec("sessionIdle", "DB 会话空闲多少秒回收", [120, 300, 600, 1800], (c) => c.sessionIdleSec, (c, n) => (c.sessionIdleSec = n)),
	numSpec("sessionMaxAge", "DB 会话最长存活秒数", [1800, 3600, 7200, 14400], (c) => c.sessionMaxAgeSec, (c, n) => (c.sessionMaxAgeSec = n)),
	numSpec("txIdleRollback", "事务悬挂多少秒强制回滚", [30, 60, 120, 300], (c) => c.txIdleRollbackSec, (c, n) => (c.txIdleRollbackSec = n)),
	numSpec("queryTimeout", "单条查询超时秒数", [10, 20, 30, 60], (c) => c.queryTimeoutSec, (c, n) => (c.queryTimeoutSec = n)),
	numSpec("maxRows", "结果集最大返回行数（超出截断）", [50, 100, 200, 500, 1000, 2000], (c) => c.maxRows, (c, n) => (c.maxRows = n)),
	{
		id: "confirmPolicy",
		desc: "写确认策略：never 不弹窗（高风险写仍强制弹）；write 每条写确认；always 读写都确认",
		show: (c) => c.confirmPolicy,
		choices: () => ["never", "write", "always"],
		async apply(c, nextIdx) {
			c.confirmPolicy = (["never", "write", "always"] as const)[nextIdx]!;
			return true;
		},
	},
	{
		id: "persistence",
		desc: "主密码持久化：never 每次问；process 每进程问一次；machine DPAPI 落盘 12h（只抬高门槛，不提供隔离）",
		show: (c) => c.masterPasswordPersistence,
		choices: () => PERSISTENCE_CHOICES,
		async apply(c, nextIdx, ctx) {
			const want = PERSISTENCE_CHOICES[nextIdx] as PluginConfig["masterPasswordPersistence"];
			// 离开 machine → 删落盘
			if (want !== "machine") revokeMachineKey();
			// 进入 machine → 二次确认（§6.2 警示原文），拒绝则不应用
			if (want === "machine" && c.masterPasswordPersistence !== "machine") {
				const ok = await ctx.ui.confirm(
					"确定启用 machine 档？",
					"任何能以你的 Windows 用户身份运行的程序（包括 AI 通过 bash 执行的命令）都能解密全部数据库密码。\n此选项只提高门槛，不提供隔离。",
				);
				if (!ok) return false;
				const key = getCachedKey();
				if (key) await persistMachineKey(key).catch(() => undefined);
			}
			c.masterPasswordPersistence = want;
			return true;
		},
	},
	{
		id: "audit",
		desc: "审计日志（写操作 / 拒绝 / 强制回滚留痕，按天 jsonl）",
		show: (c) => (c.audit.enabled ? "on" : "off"),
		choices: () => ["on", "off"],
		async apply(c, nextIdx) {
			c.audit.enabled = nextIdx === 0;
			return true;
		},
	},
];
