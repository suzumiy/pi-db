// src/guard/sanitize.ts —— 错误脱敏（防线 A6）
//
// 任何即将返回给模型 / 写进日志的错误文本都要过这里：
//   - 剥 DSN（scheme://user:pass@host[:port] 形态）
//   - 剥 password=... / pwd=... / --password 形态
//   - 把连接的 host / port / user 出现处替换为 ***
// 防线目标：连接失败的原始报错（如 connect ECONNREFUSED 192.168.1.10:3306）不含内网拓扑与账号。

/** 剥 DSN 与 password 形态的字面量 */
export function sanitizeMessage(msg: string): string {
	return msg
		// scheme://user:pass@host → scheme://***@***
		.replace(/([A-Za-z][A-Za-z0-9+.-]*):\/\/\S+@\S+/g, "$1://***@***")
		// password=xxx / pwd=xxx（含引号形态）
		.replace(/\b(password|passwd|pwd)\s*=\s*("[^"]*"|'[^']*'|[^\s,;)]*)/gi, "$1=***")
		// --password xxx
		.replace(/--(password|passwd|pwd)\s+\S+/gi, "--$1 ***");
}

/** 把文本中出现的连接身份（host/port/user）替换为 *** */
export function sanitizeConnRefs(msg: string, conn: { host: string; port: number; user: string }): string {
	let out = msg;
	// host 可能含正则元字符（如 .），逐个字面量替换
	for (const lit of [conn.host, `${conn.host}:${conn.port}`, `${conn.port}`, conn.user]) {
		if (lit && lit.length >= 2) {
			// 用 split/join 做字面量替换，避免正则转义问题
			out = out.split(lit).join("***");
		}
	}
	return out;
}

/** 错误对象 → 脱敏后的人话（不含 host/user/DSN） */
export function sanitizeError(err: unknown, conn?: { host: string; port: number; user: string }): string {
	const raw = err instanceof Error ? err.message : String(err);
	let out = sanitizeMessage(raw);
	if (conn) out = sanitizeConnRefs(out, conn);
	// 驱动错误码保留（如 ER_ACCESS_DENIED_ERROR / ETIMEDOUT），便于人排障
	const code = (err as { code?: string } | null)?.code;
	if (code) out = `[${code}] ${out}`;
	return out;
}
