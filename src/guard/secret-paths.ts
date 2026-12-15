// src/guard/secret-paths.ts —— 受保护配置文件路径匹配（纯逻辑，无 pi 依赖）
//
// 从 secret-files.ts 拆出：纯函数便于独立测试，且不依赖 pi 运行时。

/** 受保护文件名（basename 匹配；mk.bin 是 machine 档主密钥落盘文件） */
export const SECRET_BASENAMES: readonly string[] = ["pi-db-connections.json", "pi-db-config.json", "mk.bin"];

/** 文本中出现受保护文件名 → 命中（bash 命令串、read/write/edit 路径共用）。
 *  用边界匹配（分隔符/引号/空白/行首行尾）而非简单 includes，避免 pi-db-configxx 之类误伤 */
export function isSecretRef(text: string): boolean {
	if (!text) return false;
	const lower = text.toLowerCase().replace(/\\/g, "/");
	for (const name of SECRET_BASENAMES) {
		let idx = lower.indexOf(name);
		while (idx >= 0) {
			const before = idx === 0 ? "/" : lower[idx - 1];
			const afterIdx = idx + name.length;
			const after = afterIdx >= lower.length ? "" : lower[afterIdx];
			// 前边界：分隔符/引号/空白/等号；后边界：分隔符/引号/空白/行尾
			if ("/\"' \t:=".includes(before) && (after === "" || "/\"' \t".includes(after))) {
				return true;
			}
			idx = lower.indexOf(name, idx + 1);
		}
	}
	return false;
}
