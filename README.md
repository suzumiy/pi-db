# pi-db

给 [pi](https://pi.dev) 用的数据库访问扩展：让模型在**会话级权限控制**下查询/操作数据库，凭据加密存储，关键操作留审计。

## 功能特性

- **四种直接工具**：`db_connections`（列出本会话可用连接）、`db_schema`（表列表/表结构）、`db_session`（会话连接池状态/关闭）、`db_execute`（执行 SQL）
- **会话作用域**：连接默认不暴露给模型；通过 `/db` 勾选后，本会话内模型才能看到并访问
- **多级权限**：
  - 环境标签 `dev / test / uat / prod`；**`prod` 环境强制只读**（UI、逻辑、数据库账号三层冗余拦截写操作）
  - 连接级 `maxLevel`（`read` / `write`）与会话级勾选权限取最严
  - 写操作必须填写 `reason`，并根据策略二次确认；`DROP TABLE/DATABASE/SCHEMA/VIEW/INDEX` 永禁
- **凭据保护**：连接密码使用主密码经 scrypt 派生密钥 + AES-256-GCM 加密存储；连接元数据参与 AAD，修改 host/port/user/database/env 需要重新输入主密码
- **主密钥持久化三档**：`never`（每次问）、`process`（每进程一次，默认）、`machine`（Windows DPAPI 落盘，带过期时间）
- **使用审计**：操作记录按天写入 `~/.pi/agent/pi-db-audit/<YYYY-MM-DD>.jsonl`
- **配置读写防护**：拦截模型通过 `read` / `bash` / `write` / `edit` 直接访问扩展配置文件
- **可选 UI 集成**：安装 `pi-starline` 时可在状态条显示已勾选连接数与锁定状态
- **当前数据库支持**：MySQL（`mysql2`）。方言层预留了扩展接口，新增数据库类型见 `src/dialects/`

## 安装

要求：pi 1.10+，Node.js 22+。

### 从 GitHub 安装（推荐）

```bash
pi install git:github.com/suzumiya/pi-db
```

固定版本可加 tag：

```bash
pi install git:github.com/suzumiya/pi-db@v0.1.0
```

pi 会自动安装运行时依赖（`mysql2`），不会安装开发依赖。

### 从本地目录安装

```bash
git clone https://github.com/suzumiya/pi-db.git
cd pi-db
npm install --omit=dev
pi install "D:\path\to\pi-db"
```

> 本地路径包 pi 不会自动 `npm install`，需要先装好运行时依赖 `mysql2`。

安装后重启 pi 或执行 `/reload`。

## 使用

在 pi 会话中输入：

```
/db
```

打开交互式菜单：

- `[u]` 勾选连接（本会话）：控制哪些连接对模型可见，以及会话内权限（读/写）
- `[c]` 连接管理：新增 / 编辑 / 删除 / 修改密码
- `[k]` 主密钥：解锁 / 锁定 / 更换主密码
- `[s]` 设置：持久化档位、超时、最大行数、确认策略、审计开关
- `[a]` 审计记录：查看最近的拒绝与执行记录

也可以使用子命令（非交互模式或快捷操作）：

```
/db ls
/db add
/db test <id>
/db use <id>[:read|write]
/db unuse <id>
/db unlock | /db lock
/db remove <id>
/db cfg
```

勾选连接后，模型即可调用 `db_connections`、`db_schema`、`db_execute` 等工具。执行写操作时会要求模型填写 `reason`，并按确认策略弹窗确认；`prod` 连接任何写尝试都会被拒绝并记录审计。

## 数据文件

全部位于 `~/.pi/agent/`，不随扩展包分发：

| 文件/目录 | 说明 |
|---|---|
| `pi-db-connections.json` | 加密后的连接配置（含密文、KDF 参数、环境标签等，请勿手动编辑） |
| `pi-db-config.json` | 扩展设置 |
| `pi-db-audit/YYYY-MM-DD.jsonl` | 审计日志 |

`machine` 档位启用时，主密钥密文保存在 `%LOCALAPPDATA%\pi-db\mk.bin`。

> 安全提示：`machine` 档位意味着任何能以当前 Windows 用户身份运行的程序（包括模型通过 bash 执行的命令）都可以解密主密钥；它只提高操作门槛，不提供隔离。生产连接建议同时使用数据库只读账号。

## 开发与构建

```bash
npm install
npm run build        # esbuild 打包 src/index.ts -> dist/index.js
npm run build:watch  # 监听模式
```

- 扩展入口为 `dist/index.js`；修改 `src/` 后需要重新构建（或运行 `build:watch`）才生效
- `package.json` **故意不写 `"type": "module"`**：pi 用 jiti 异步加载扩展，若声明 type=module，jiti 会走原生 `import()` 并命中 Node 的 ESM 模块缓存，导致 `/reload` 永远拿到旧版 `dist`（必须重启 pi）。去掉后 jiti 走 babel 转译 + 内容哈希缓存，`/reload` 才能热更新（代价：每次构建后首次启动多一次转译开销）
- `typebox` 内联打进 `dist/index.js`，`mysql2` 保持外部依赖并在首次连接时动态加载
- `@earendil-works/pi-coding-agent`、`@earendil-works/pi-tui` 由 pi 宿主提供，声明在 `peerDependencies`

## 目录结构

```
src/
  index.ts          扩展入口（注册工具、命令、会话事件）
  commands/         /db 命令与菜单
  config/           连接与扩展配置读写
  crypto/           主密钥派生、加解密、DPAPI 支持
  dialects/         数据库方言层（当前实现 MySQL）
  guard/            权限判定、SQL 只读判定、敏感文件拦截
  session/          会话连接池、事务跟踪、清扫与回收
  tools/            模型工具定义
  ui/               交互组件（表单、菜单、状态 pill）
test/               测试
DESIGN.md           详细设计文档
```

## License

MIT
