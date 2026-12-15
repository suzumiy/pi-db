// src/index.ts —— pi-db 扩展入口
//
// 职责（设计文档 §13）：
//   - 注册 4 个 direct 工具（默认不激活，作用域控制）
//   - 注册 /db 命令
//   - tool_call 拦截：配置文件访问防线（A1）
//   - session_start：回放作用域 → 刷新工具可见性；启动 30s 清扫
//   - session_shutdown：退役全部 DB 会话（reload 除外——pool 挂 globalThis 跨重载存活）
//   - process exit 兜底标记
//
// 运行时状态（pool/masterKey/解锁单飞/清扫器）全部挂 globalThis Symbol.for：
// pi 的 jiti moduleCache:false，/reload 重新求值模块会清空模块级变量。

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import "./dialects/mysql.js"; // 副作用：注册 mysql 方言
import { registerDbTools, restoreActivationFromSession } from "./tools/register.js";
import { registerDbCommand } from "./commands/db.js";
import { guardSecretFiles } from "./guard/secret-files.js";
import { loadConfig } from "./config/plugin.js";
import { startSweeper, sweepSettingsOf } from "./session/sweep.js";
import { retireAll } from "./session/retire.js";
// pill：starline 可选对接（registerPillClick 内部对 starline 缺失静默跳过）
import { registerPillClick, refreshPillStatus } from "./ui/pill.js";

const EXIT_HOOK_SYM = Symbol.for("pi.db.exitHook");

export default function (pi: ExtensionAPI) {
	registerDbTools(pi);
	guardSecretFiles(pi);
	registerDbCommand(pi);

	pi.on("session_start", async (_event, ctx) => {
		// 回放会话作用域（/resume、/fork 自动继承勾选）→ 刷新工具可见性
		restoreActivationFromSession(pi, ctx);
		// 定时清扫（挂 globalThis，重复启动无副作用）
		startSweeper(sweepSettingsOf(loadConfig()));
		// starline pill 对接：必须在 session_start 注册——此时所有扩展已加载完毕，
		// starline 的 pill API 才在 globalThis 上；工厂顶层注册会因符号未就绪而静默失效
		registerPillClick(pi);
		// 初始 pill 状态（勾选恢复后立即显示正确数字）
		refreshPillStatus(ctx);
	});

	pi.on("session_shutdown", async (event) => {
		// reload：模块重求值，但 pool 挂 globalThis 存活 → 保留会话继续复用。
		// quit/new/resume/fork：本进程内这些会话的 key 所属会话已终结 → 全部退役。
		if (event.reason === "reload") return;
		await retireAll(event.reason);
	});

	// 进程退出兜底（§7.3）：exit 回调无法 await 异步 close，
	// 真正的同步保证是 TCP 连接随进程关闭由内核回收（服务端看到 FIN/RST）。
	// 此 hook 只做标记性日志，防止重复注册（/reload 会再次求值本模块）。
	const g = globalThis as Record<symbol, boolean | undefined>;
	if (!g[EXIT_HOOK_SYM]) {
		g[EXIT_HOOK_SYM] = true;
		process.on("exit", () => {
			// 尽力而为：会话池已在 session_shutdown(quit) 中退役；此处无同步 API 可调
		});
	}
}
