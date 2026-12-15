// src/config/plugin.ts —— pi-db-config.json（扩展自身设置）
// 字段与默认值见设计文档 §5.2。文件不存在/损坏时用默认值（与连接文件不同：
// 设置损坏不丢数据，连接文件损坏才必须抛错）。

import { existsSync, readFileSync, mkdirSync, writeFileSync, renameSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { AUDIT_DIR_DEFAULT } from "../audit.js";

export const CONFIG_PATH = join(homedir(), ".pi", "agent", "pi-db-config.json");

export type ConfirmPolicy = "never" | "write" | "always";
export type MasterPersistence = "never" | "process" | "machine";

export interface PluginConfig {
	version: 1;
	masterPasswordPersistence: MasterPersistence;
	machineMaxAgeHours: number;
	unlockPromptTimeoutSec: number;
	unlockMaxFailStreak: number;
	masterKeyIdleMinutes: number;
	sessionIdleSec: number;
	sessionMaxAgeSec: number;
	txIdleRollbackSec: number;
	queryTimeoutSec: number;
	maxRows: number;
	confirmPolicy: ConfirmPolicy;
	audit: { enabled: boolean; dir: string };
}

/** 默认值（§5.2 原文） */
export function defaultConfig(): PluginConfig {
	return {
		version: 1,
		masterPasswordPersistence: "process",
		machineMaxAgeHours: 12,
		unlockPromptTimeoutSec: 180,
		unlockMaxFailStreak: 3,
		masterKeyIdleMinutes: 0,
		sessionIdleSec: 300,
		sessionMaxAgeSec: 1800,
		txIdleRollbackSec: 60,
		queryTimeoutSec: 20,
		maxRows: 200,
		confirmPolicy: "write",
		audit: { enabled: true, dir: AUDIT_DIR_DEFAULT },
	};
}

/** 读取设置：文件缺失或损坏 → 默认值（深合并已有字段） */
export function loadConfig(path: string = CONFIG_PATH): PluginConfig {
	const def = defaultConfig();
	if (!existsSync(path)) return def;
	try {
		const raw = JSON.parse(readFileSync(path, "utf8")) as Partial<PluginConfig>;
		return {
			...def,
			...raw,
			audit: { ...def.audit, ...(raw.audit ?? {}) },
			version: 1,
		};
	} catch {
		return def;
	}
}

/** 保存设置（原子写：tmp → rename；设置无密文，单进程写冲突风险低） */
export function saveConfig(cfg: PluginConfig, path: string = CONFIG_PATH): void {
	mkdirSync(dirname(path), { recursive: true });
	const tmp = join(dirname(path), `.pi-db-config.${process.pid}.tmp`);
	writeFileSync(tmp, JSON.stringify(cfg, null, "\t") + "\n", "utf8");
	renameSync(tmp, path);
}

