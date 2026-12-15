// src/crypto/seal.ts —— AES-256-GCM 密封 + AAD 连接身份绑定
//
// AAD 绑定 host|port|user|database|env（设计文档 §6.3）：
// 把连接元数据作为 GCM 的附加认证数据，任一字段被改，解密直接失败（GCM tag 校验不过）。
// 堵的是最现实的攻击——模型把配置文件里的 host 改成自己控制的监听端口，
// 触发一次连接，从握手流量里套出密码。env 参与 AAD 则堵死「prod 改 dev 解锁写」。
// 副作用（正向）：改 host/port/user/database/env 任一项 → 必须重新输入密码，
// 语义上也正确：换了目标，凭据本来就该重新确认。

import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

/** 密文盒：全部 base64。存于 pi-db-connections.json 的 secret 字段，无明文凭据 */
export interface SecretBox {
	iv: string;
	tag: string;
	ct: string;
}

/** 连接身份 → AAD。字段顺序固定，任一字段被改，解密即失败 */
export function connAad(c: {
	host: string;
	port: number;
	user: string;
	database: string;
	env: string;
}): Buffer {
	return Buffer.from(`${c.host}|${c.port}|${c.user}|${c.database}|${c.env}`, "utf8");
}

/** GCM 校验失败（密码错或 AAD 被篡改）时抛出的错误类型，上层据此返回 E_MASTER_WRONG */
export class SealError extends Error {
	constructor() {
		super("GCM authentication failed");
		this.name = "SealError";
	}
}

/** 加密连接密码。key 为 32 字节主密钥（scrypt 派生） */
export function sealSecret(key: Buffer, password: string, aad: Buffer): SecretBox {
	const iv = randomBytes(12);
	const cipher = createCipheriv("aes-256-gcm", key, iv);
	cipher.setAAD(aad);
	const ct = Buffer.concat([cipher.update(password, "utf8"), cipher.final()]);
	const tag = cipher.getAuthTag();
	return { iv: iv.toString("base64"), tag: tag.toString("base64"), ct: ct.toString("base64") };
}

/** 解密连接密码。tag 校验失败抛 SealError（不返回部分明文） */
export function unsealSecret(key: Buffer, box: SecretBox, aad: Buffer): string {
	try {
		const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(box.iv, "base64"));
		decipher.setAAD(aad);
		decipher.setAuthTag(Buffer.from(box.tag, "base64"));
		return Buffer.concat([decipher.update(Buffer.from(box.ct, "base64")), decipher.final()]).toString("utf8");
	} catch {
		throw new SealError();
	}
}

/** 试解密：不产生明文输出，只验证「这把 key + 这份密文 + 这份 AAD」是否自洽。
 *  解锁流程用它区分「主密码正确」与「主密码错误/配置被篡改」 */
export function tryUnseal(key: Buffer, box: SecretBox, aad: Buffer): boolean {
	try {
		unsealSecret(key, box, aad);
		return true;
	} catch {
		return false;
	}
}
