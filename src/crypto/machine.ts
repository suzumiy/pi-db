// src/crypto/machine.ts —— machine 档：DPAPI 加密落盘主密钥
//
// 设计文档 §6.2：machine 档 = DPAPI（CurrentUser scope）加密后落盘
// %LOCALAPPDATA%\pi-db\mk.bin，带过期时间（machineMaxAgeHours）。
// 安全含义（启用确认时必须原文告知用户）：任何能以你的 Windows 用户身份运行的程序
// （包括 AI 通过 bash 执行的命令）都能解密它。此选项只抬高门槛，不提供隔离。
//
// 实现说明：Node 无 DPAPI 原生绑定，经 powershell.exe 调
// System.Security.Cryptography.ProtectedData（Windows 内置，无第三方依赖）。
// key 以 base64 传输，避免转义问题；调用失败静默降级为 process 档行为（弹窗解锁）。

import { execFile } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export const MACHINE_DIR = join(process.env.LOCALAPPDATA ?? join(homedir(), "AppData", "Local"), "pi-db");
export const MACHINE_FILE = join(MACHINE_DIR, "mk.bin");

interface MachineBox {
	version: 1;
	/** 落盘时刻（毫秒）；过期则不自动恢复 */
	at: number;
	/** DPAPI 密文（base64） */
	blob: string;
}

function ps(args: string[], extraEnv?: Record<string, string>): Promise<{ stdout: string; stderr: string }> {
	// Add-Type：PS5 默认未加载 System.Security（DPAPI 所在程序集）；windowsHide 不闪黑窗
	return execFileAsync(
		"powershell.exe",
		["-NoProfile", "-NonInteractive", "-Command", "Add-Type -AssemblyName System.Security; [Console]::OutputEncoding=[Text.Encoding]::UTF8; " + args.join(" ")],
		{ timeout: 15_000, windowsHide: true, env: extraEnv ? { ...process.env, ...extraEnv } : process.env },
	);
}

/** DPAPI 保护（CurrentUser scope）。输入/输出均为 base64 字符串 */
export async function machineProtect(plainB64: string): Promise<string> {
	// 用环境变量传参避免命令行注入/转义问题（长度可控时转义也可，但 env 最稳）
	const r = await ps(
		[
			`$in=[Environment]::GetEnvironmentVariable('PI_DB_MK'); if(-not $in){exit 2};`,
			`$b=[Convert]::FromBase64String($in);`,
			`$p=[Security.Cryptography.ProtectedData]::Protect($b,[byte[]]@(),[Security.Cryptography.DataProtectionScope]::CurrentUser);`,
			`[Convert]::ToBase64String($p)`,
		],
		{ PI_DB_MK: plainB64 },
	).catch((e: unknown) => {
		throw new Error(`DPAPI 加密失败：${e instanceof Error ? e.message : String(e)}`);
	});
	return r.stdout.trim();
}

/** DPAPI 解除保护 */
export async function machineUnprotect(blobB64: string): Promise<string> {
	const r = await ps([
		`$b=[Convert]::FromBase64String('${blobB64}');`,
		`$p=[Security.Cryptography.ProtectedData]::Unprotect($b,[byte[]]@(),[Security.Cryptography.DataProtectionScope]::CurrentUser);`,
		`[Convert]::ToBase64String($p)`,
	]).catch((e: unknown) => {
		throw new Error(`DPAPI 解密失败：${e instanceof Error ? e.message : String(e)}`);
	});
	return r.stdout.trim();
}

/** 落盘主密钥（machine 档启用/解锁成功后调用） */
export async function persistMachineKey(key: Buffer): Promise<void> {
	// PI_DB_MK 环境变量只在 powershell 子进程存在，不污染当前进程
	const b64 = key.toString("base64");
	const blob = await machineProtect(b64);
	mkdirSync(MACHINE_DIR, { recursive: true });
	const box: MachineBox = { version: 1, at: Date.now(), blob };
	// 原子性要求低于连接文件（泄露即失效可接受），直接写
	writeFileSync(MACHINE_FILE, JSON.stringify(box), "utf8");
}

/** 尝试从 machine 档恢复主密钥。过期/缺失/解密失败 → null（调用方走弹窗解锁） */
export async function tryRestoreMachineKey(maxAgeHours: number): Promise<Buffer | null> {
	try {
		if (!existsSync(MACHINE_FILE)) return null;
		const box = JSON.parse(readFileSync(MACHINE_FILE, "utf8")) as MachineBox;
		// 过期不恢复：强制用户重新输入主密码
		if (Date.now() - box.at > maxAgeHours * 3600_000) return null;
		const b64 = await machineUnprotect(box.blob);
		return Buffer.from(b64, "base64");
	} catch {
		return null;
	}
}

/** 撤销 machine 档（切回 process / never 时删除落盘文件） */
export function revokeMachineKey(): void {
	try {
		rmSync(MACHINE_FILE, { force: true });
	} catch {
		/* 平台差异容错 */
	}
}

/** machine 档落盘文件是否已启用（供设置菜单展示） */
export function machineKeyExists(): boolean {
	return existsSync(MACHINE_FILE);
}
