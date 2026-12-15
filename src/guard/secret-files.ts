// src/guard/secret-files.ts —— 配置文件访问拦截（防线 A1）
//
// 威胁模型里的攻击者就是模型自己（能执行 bash、能 read 任意文件）。
// 它访问配置路径只有两类动机：捞密文做离线分析、改 host 指向自建监听骗连接握手。
// 密文本身拿不到明文，但改配置会导致解密失败（AAD）之外的另一种伤害：
// 篡改/损坏配置文件。所以 read / bash / write / edit 四类工具一律拦截。
// 审计目录不拦（不含凭据，允许模型协助排障时读取）。
// 路径匹配的纯逻辑在 secret-paths.ts（无 pi 依赖，可独立测试）。

// 全部为 type-only（编译期剥离），不会在运行时加载 pi 主包
import type {
	BashToolCallEvent,
	EditToolCallEvent,
	ExtensionAPI,
	ReadToolCallEvent,
	ToolCallEvent,
	WriteToolCallEvent,
} from "@earendil-works/pi-coding-agent";
import { isSecretRef } from "./secret-paths.js";

// pi 主包的 isToolCallEventType 实现就是 event.toolName === toolName，但值导入会让扩展
// 加载时拉起 pi 主包整个依赖图（实测 ~1.8s），故本地写等价实现（含类型收窄重载）。
// 注：不能直接用 event.toolName === "read" 判断——TS 下 CustomToolCallEvent.toolName 是 string，
// 与所有字面量重叠，无收窄效果，必须走守卫签名（与 pi 官方注释一致的写法）。
function isToolCallEventType(toolName: "read", event: ToolCallEvent): event is ReadToolCallEvent;
function isToolCallEventType(toolName: "bash", event: ToolCallEvent): event is BashToolCallEvent;
function isToolCallEventType(toolName: "write", event: ToolCallEvent): event is WriteToolCallEvent;
function isToolCallEventType(toolName: "edit", event: ToolCallEvent): event is EditToolCallEvent;
function isToolCallEventType(toolName: string, event: ToolCallEvent): boolean {
	return event.toolName === toolName;
}

/** 注册 tool_call 拦截（read / bash / write / edit 四类全覆盖） */
export function guardSecretFiles(pi: ExtensionAPI): void {
	pi.on("tool_call", async (event) => {
		// read 工具：path 参数
		if (isToolCallEventType("read", event)) {
			if (isSecretRef(event.input.path)) {
				return {
					block: true,
					reason: "pi-db 配置文件含加密凭据，禁止模型读取（含密文与 kdf 参数）。请通过 /db 管理连接。",
				};
			}
		}
		// bash 工具：命令串里出现受保护文件名（cat/type/重定向/任意形态）
		if (isToolCallEventType("bash", event)) {
			if (isSecretRef(event.input.command)) {
				return {
					block: true,
					reason: "pi-db 配置文件含加密凭据，禁止通过 shell 访问。请通过 /db 管理连接。",
				};
			}
		}
		// write / edit：防模型篡改或损坏配置（改了也不会得逞——AAD 会让解密失败，但文件会被搞坏）
		if (isToolCallEventType("write", event) && isSecretRef(String((event.input as { path?: string }).path ?? ""))) {
			return { block: true, reason: "pi-db 配置文件由扩展原子管理，禁止直接写入。请通过 /db 管理连接。" };
		}
		if (isToolCallEventType("edit", event) && isSecretRef(String((event.input as { path?: string }).path ?? ""))) {
			return { block: true, reason: "pi-db 配置文件由扩展原子管理，禁止直接编辑。请通过 /db 管理连接。" };
		}
		return;
	});
}
