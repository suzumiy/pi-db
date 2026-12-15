// src/crypto/master.ts —— 主密码派生、缓存、解锁
//
// 派生：scrypt(master, salt, N=2^15, r=8, p=1) ≈ 80ms，32 字节 key。
// 缓存：必须挂 globalThis（pi 的 jiti 配 moduleCache:false，/reload 会重新求值模块、
//       清空模块级变量；Symbol.for 键可跨重载接续，见设计文档 §6.2）。
// 解锁：单飞 promise（并行工具调用只弹一次框）；用户取消/超时/密码错返回不同错误码；
//       连续 3 次失败停止弹窗（防目标环境密码错时模型反复骚扰，A5）。
// MVP 输入用 ctx.ui.input（明文过渡，设计文档 R4 认可；第二批 M9 换 ui.custom 自绘掩码框）。

import { randomBytes, scrypt as scryptCb } from "node:crypto";
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { type SecretBox, tryUnseal } from "./seal.js";
import { appendAudit } from "../audit.js";
import { promptMasked } from "../ui/secret-input.js";
import { persistMachineKey, revokeMachineKey, tryRestoreMachineKey } from "./machine.js";

// 手写 promise 包装（@types/node 的 promisify 重载挑不到带 options 的四参形态）
function scrypt(
	password: string,
	salt: Buffer,
	keylen: number,
	opts: { N: number; r: number; p: number; maxmem: number },
): Promise<Buffer> {
	return new Promise((resolve, reject) => {
		scryptCb(password, salt, keylen, opts, (err, key) => (err ? reject(err) : resolve(key)));
	});
}

// ── 全局缓存键（Symbol.for 跨 /reload 存活） ──────────

const KEY_SYM = Symbol.for("pi.db.masterKey");
const FAIL_SYM = Symbol.for("pi.db.unlockFailStreak");
const UNLOCK_SYM = Symbol.for("pi.db.unlockPromise");

interface KeyCache {
	key: Buffer;
	at: number;
}

/** scrypt 派生参数（存于连接文件 kdf 字段；salt 不保密） */
export interface KdfParams {
	algo: "scrypt";
	N: number;
	r: number;
	p: number;
	salt: string;
}

export function newKdfParams(): KdfParams {
	return { algo: "scrypt", N: 32768, r: 8, p: 1, salt: randomBytes(16).toString("base64") };
}

export async function deriveKey(password: string, kdf: KdfParams): Promise<Buffer> {
	// maxmem 必须显式抬高：N=32768, r=8 的默认内存需求约 128MB*0.5，Node 默认 32MB 会直接抛错
	return scrypt(password, Buffer.from(kdf.salt, "base64"), 32, {
		N: kdf.N,
		r: kdf.r,
		p: kdf.p,
		maxmem: 128 * 1024 * 1024,
	});
}

// ── key 缓存 ────────────────────────────────────

export function getCachedKey(): Buffer | null {
	const cache = (globalThis as Record<symbol, KeyCache | undefined>)[KEY_SYM];
	return cache?.key ?? null;
}

export function setCachedKey(key: Buffer): void {
	(globalThis as Record<symbol, KeyCache | undefined>)[KEY_SYM] = { key, at: Date.now() };
}

export function clearCachedKey(): void {
	delete (globalThis as Record<symbol, KeyCache | undefined>)[KEY_SYM];
}

export function isUnlocked(): boolean {
	return getCachedKey() !== null;
}

// ── 失败计数 ────────────────────────────────────

function getFailStreak(): number {
	return ((globalThis as Record<symbol, number | undefined>)[FAIL_SYM] ?? 0) as number;
}
export function setFailStreak(n: number): void {
	(globalThis as Record<symbol, number | undefined>)[FAIL_SYM] = n;
}

// ── 解锁结果 ───────────────────────────────────

export type UnlockResultCode =
	| "E_LOCKED"
	| "E_UNLOCK_CANCELLED"
	| "E_UNLOCK_TIMEOUT"
	| "E_MASTER_WRONG"
	| "E_UNLOCK_BLOCKED";

export type UnlockResult =
	| { ok: true }
	| { ok: false; code: UnlockResultCode; message: string };

/** 掩码输入（M9 自绘）：逐字符打 •，真值不进终端回滚缓冲区（防线 A9）。
 *  返回 undefined = 用户取消；"timeout" = 超时 */
async function promptPassword(
	ctx: ExtensionContext,
	what: string,
	timeoutSec: number,
	requireMin = 0,
): Promise<string | undefined | "timeout"> {
	if (!ctx.hasUI) return undefined;
	// 超时在组件内部处理（超时/取消是不同错误码，见 §11）
	const r = await promptMasked(ctx, what, {
		timeoutSec,
		requireMin,
		hint: "输入主密码（掩码显示）" + (timeoutSec > 0 ? ` · ${timeoutSec}s 超时` : ""),
	});
	if (r.kind === "timeout") return "timeout";
	if (r.kind === "cancel") return undefined;
	return r.value;
}

// ── 解锁（单飞） ────────────────────────────────

export interface UnlockOpts {
	/** 连接文件的 kdf 参数 */
	kdf: KdfParams;
	/** 试解探针：第一条连接的密文 + AAD。null = 配置里还没有任何连接（无法验证，直接信任输入） */
	probe: { box: SecretBox; aad: Buffer } | null;
	/** 弹窗超时秒数，0 = 永不超时 */
	timeoutSec: number;
	/** 连续失败多少次后停止弹窗 */
	maxFailStreak: number;
	/** 主密钥持久化档位：machine 档在弹窗前先尝试 DPAPI 恢复，成功后静默落盘 */
	persistence?: "never" | "process" | "machine";
	/** machine 档落盘文件的过期小时数 */
	machineMaxAgeHours?: number;
}

export async function unlockMasterKey(ctx: ExtensionContext, opts: UnlockOpts): Promise<UnlockResult> {
	// 已解锁 → 直接成功（幂等）
	if (isUnlocked()) return { ok: true };
	// 失败次数达上限 → 停止弹窗（A5：防模型反复骚扰），要求用户显式 /db unlock
	const streak = getFailStreak();
	if (streak >= opts.maxFailStreak) {
		return {
			ok: false,
			code: "E_UNLOCK_BLOCKED",
			message: `主密码已连续输错 ${streak} 次，已停止自动弹窗。请提示用户运行 /db unlock 重新输入。`,
		};
	}
	// 无界面模式（pi -p / JSON）：静默降级是被禁止的，直接报错（§9.4）
	if (!ctx.hasUI) {
		return {
			ok: false,
			code: "E_LOCKED",
			message: "无界面模式无法输入主密码，请提示用户在有界面的会话中运行 /db 并选择解锁。",
		};
	}

	// machine 档：弹窗前先尝试 DPAPI 恢复（未过期即成功，全程无感）
	if (opts.persistence === "machine") {
		const restored = await tryRestoreMachineKey(opts.machineMaxAgeHours ?? 12);
		if (restored) {
			setCachedKey(restored);
			setFailStreak(0);
			appendAudit({ event: "unlock", detail: "machine-restore" });
			return { ok: true };
		}
	}

	// 单飞：并发解锁共享同一个 promise，绝不弹第二个框（§6.4）
	const g = globalThis as Record<symbol, Promise<UnlockResult> | undefined>;
	if (g[UNLOCK_SYM]) return g[UNLOCK_SYM]!;

	const p = (async (): Promise<UnlockResult> => {
		const pw = await promptPassword(ctx, "解锁 pi-db", opts.timeoutSec);
		if (pw === "timeout") {
			return {
				ok: false,
				code: "E_UNLOCK_TIMEOUT",
				message: "主密码输入超时，请提示用户重新运行 /db 并选择解锁。",
			};
		}
		if (pw === undefined) {
			return {
				ok: false,
				code: "E_UNLOCK_CANCELLED",
				message: "用户取消了主密码输入。请询问用户是否继续，不要自行重试。",
			};
		}

		const key = await deriveKey(pw, opts.kdf);
		// 派生完成即丢密码引用（JS 无法真正清零内存，但不再保留额外副本）
		// 注：pw 作为局部变量随闭包结束自然回收

		if (opts.probe) {
			// 用第一条连接的密文试解（GCM tag 校验）：错密码 / AAD 被篡改都会失败
			if (!tryUnseal(key, opts.probe.box, opts.probe.aad)) {
				const n = getFailStreak() + 1;
				setFailStreak(n);
				appendAudit({ event: "unlock_failed", detail: `failStreak=${n}` });
				return {
					ok: false,
					code: "E_MASTER_WRONG",
					message:
						"主密码错误，请不要自动重试。请提示用户重新输入" +
						(n >= opts.maxFailStreak ? "（已连续失败，需运行 /db unlock）" : "") +
						"。若确认密码无误，则可能是连接配置被篡改（AAD 校验失败）。",
				};
			}
		}
		setCachedKey(key);
		setFailStreak(0);
		appendAudit({ event: "unlock" });
		// machine 档：解锁成功后立即落盘（下次启动免弹窗，直至过期）
		if (opts.persistence === "machine") {
			void persistMachineKey(key).catch(() => undefined); // 失败静默：退化为每次弹窗
		}
		return { ok: true };
	})();

	g[UNLOCK_SYM] = p;
	try {
		return await p;
	} finally {
		// 无论成败都清单飞：下次需要解锁时可以再弹（成功后 isUnlocked 幂等拦截）
		delete g[UNLOCK_SYM];
	}
}

/** 主动锁定：清 key（/db lock）。machine 档下锁定同时删除落盘文件
 *  ——用户明确要求锁定，意图优于便利；下次解锁重新落盘。 */
export function lockNow(): void {
	clearCachedKey();
	setFailStreak(0);
	revokeMachineKey();
}

/** 首次设置主密码（连接文件还没有任何连接时）：输入两次比对一致后缓存 key 并返回 kdf 参数 */
export async function setupMasterPassword(
	ctx: ExtensionContext,
	timeoutSec: number,
): Promise<{ ok: true; kdf: KdfParams } | { ok: false; code: UnlockResultCode; message: string }> {
	if (!ctx.hasUI) {
		return { ok: false, code: "E_LOCKED", message: "无界面模式无法设置主密码。" };
	}
	// 长度要求写在提示里，且第一次输完立即校验——不要等两次都输完才告诉用户失败
	const first = await promptPassword(ctx, "设置 pi-db 主密码（首次）", timeoutSec, 12);
	if (first === "timeout") {
		return { ok: false, code: "E_UNLOCK_TIMEOUT", message: "输入超时。" };
	}
	if (first === undefined) {
		return { ok: false, code: "E_UNLOCK_CANCELLED", message: "用户取消了。" };
	}
	if (first.length < 12) {
		// 首次输入立即拦截，避免用户输完第二次确认才报错
		return {
			ok: false,
			code: "E_MASTER_WRONG",
			message: `主密码至少 12 位（防离线爆破，见设计文档 R3），当前 ${first.length} 位。请重新运行 /db add。`,
		};
	}
	const second = await promptPassword(ctx, "确认 pi-db 主密码（再输一次）", timeoutSec, 12);
	if (second === "timeout") {
		return { ok: false, code: "E_UNLOCK_TIMEOUT", message: "输入超时。" };
	}
	if (second === undefined) {
		return { ok: false, code: "E_UNLOCK_CANCELLED", message: "用户取消了。" };
	}
	if (first !== second) {
		return { ok: false, code: "E_MASTER_WRONG", message: "两次输入不一致，请重新运行 /db add。" };
	}
	const kdf = newKdfParams();
	const key = await deriveKey(first, kdf);
	setCachedKey(key);
	setFailStreak(0);
	appendAudit({ event: "unlock", detail: "setup" });
	return { ok: true, kdf };
}
