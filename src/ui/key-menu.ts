// src/ui/key-menu.ts —— 更换主密码（M8，多步流程；由主界面「主密钥」页委托进入）
//
// 更换主密码：验证旧密码 → 新 kdf（新 salt）→ 全部连接密文重密封 → 原子写回。
// 任一步失败保持原文件不动（先在内存全部完成再落盘）。

import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { loadConnections, saveConnections, aadOf } from "../config/connections.js";
import { loadConfig } from "../config/plugin.js";
import {
	deriveKey,
	newKdfParams,
	setCachedKey,
	setFailStreak,
} from "../crypto/master.js";
import { persistMachineKey } from "../crypto/machine.js";
import { promptMasked } from "./secret-input.js";
import { sealSecret, tryUnseal, unsealSecret, SealError } from "../crypto/seal.js";
import { appendAudit } from "../audit.js";

/** 掩码读取一段密码，用户取消返回 null */
async function askPassword(ctx: ExtensionContext, title: string, timeoutSec: number, requireMin = 0): Promise<string | null> {
	const r = await promptMasked(ctx, title, { timeoutSec, requireMin });
	return r.kind === "ok" ? (r.value ?? "") : null;
}

/** 更换主密码：旧密码验证 → 全部重密封 → 原子落盘。失败不改原文件。 */
export async function changeMasterPassword(ctx: ExtensionContext): Promise<void> {
	const file = loadConnections();
	const settings = loadConfig();
	if (!file.kdf.salt || file.connections.length === 0) {
		ctx.ui.notify("还没有任何连接，先在连接管理里新增。", "warning");
		return;
	}

	// ① 旧密码验证
	const oldPw = await askPassword(ctx, "当前主密码", settings.unlockPromptTimeoutSec);
	if (oldPw === null) return;
	const oldKey = await deriveKey(oldPw, file.kdf);
	const first = file.connections[0]!;
	if (!tryUnseal(oldKey, first.secret, aadOf(first))) {
		ctx.ui.notify("当前主密码错误，已取消更换。", "error");
		return;
	}

	// ② 新密码两次（首次输入立即校验长度，不让用户白输确认）
	const newPw = await askPassword(ctx, "新主密码", settings.unlockPromptTimeoutSec, 12);
	if (newPw === null) return;
	if (newPw.length < 12) {
		ctx.ui.notify(`新主密码至少 12 位（当前 ${newPw.length} 位），已取消。`, "error");
		return;
	}
	const confirmPw = await askPassword(ctx, "确认新主密码（再输一次）", settings.unlockPromptTimeoutSec, 12);
	if (confirmPw === null) return;
	if (newPw !== confirmPw) {
		ctx.ui.notify("两次输入不一致，已取消。", "error");
		return;
	}

	// ③ 新 kdf + 全部连接重密封（AAD 不变——连接身份没改，只换主密钥）
	const newKdf = newKdfParams();
	const newKey = await deriveKey(newPw, newKdf);
	const resealed = file.connections.map((c) => {
		try {
			const plain = unsealSecret(oldKey, c.secret, aadOf(c));
			return { ...c, secret: sealSecret(newKey, plain, aadOf(c)) };
		} catch (err) {
			if (err instanceof SealError) {
				throw new Error(`连接 ${c.id} 的旧密文无法解密（可能已被篡改），更换中止，原文件未动。`);
			}
			throw err;
		}
	});

	// ④ 内存全部完成 → 原子写回（失败时原文件保持完整）
	saveConnections({ version: 1, kdf: newKdf, connections: resealed });
	setCachedKey(newKey);
	setFailStreak(0);
	if (settings.masterPasswordPersistence === "machine") {
		void persistMachineKey(newKey).catch(() => undefined);
	}
	appendAudit({ event: "unlock", detail: "master-password-changed" });
	ctx.ui.notify(`主密码已更换：${resealed.length} 条连接密文已全部重新加密。`, "info");
}

