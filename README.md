# DeepSeek Harness for VS Code

把本机 **DeepSeek Harness（DSH Tauri）** 的官方 Web UI 嵌进 VS Code 侧栏，并让 DSH 直接操作编辑器：读当前文件/选中/诊断、打开文件、并排 diff、在集成终端跑命令、启动调试。

> **伴侣插件**：DSH 侧的 [`dsh-vscode`](https://github.com/Only-Air/dsh-vscode) 给 DSH 加一个 `vscode-workspace` 技能，教 agent 使用下面这些工具。只装本扩展已经可用；装伴侣 bundle 技能更顺手。

```
┌──────────────── VS Code ────────────────┐
│ 侧栏 Webview（官方界面 iframe）           │
│        │                                │
│  同源反向代理（cookie / WS 转发）         │
│        │                                │
│  DSH Tauri 桌面宿主（desktop profile, 3080）│
│        │                                │
│  MCP/HTTP ◀── extension.js 的 MCP 服务器 │
│        │                                │
│  get_editor_context / open_file / show_diff / get_diagnostics / get_selection /
│  run_in_terminal / get_terminal_output / start_debugging
└─────────────────────────────────────────┘
```

## 安装（短版）

前置：

- VS Code ≥ 1.95
- **DSH Tauri 正在运行**（`desktop` profile，默认 3080）；没运行时 PATH 上要有 `dsh` 作为回退

```powershell
# 1. 下载并安装 VSIX（也可在 VS Code 扩展面板里 "Install from VSIX..."）
#    https://github.com/Only-Air/dsh-vscode-bridge/releases/download/v0.1/dsh-bridge-0.2.0.vsix
code --install-extension .\dsh-bridge-0.2.0.vsix
```

2. Reload Window。活动栏点 **DeepSeek Harness** → `官方界面`；输出面板（`DSH: 查看日志`）应出现 `[dsh-host] 已接入 DSH Tauri` 和 `[dsh-workspace] 已同步工作区：…`。
3. 扩展激活时会把工作区 MCP 端点写入 `%USERPROFILE%\.dsh\profiles\desktop\cordis.patch.yml`（带 `dsh-bridge-mcp` 标记和备份）。**重启 DSH Tauri 一次**，之后官方界面里新开的会话就能用 `mcp__vscode__*`。
4. 可选：给 DSH 装 [`dsh-vscode`](https://github.com/Only-Air/dsh-vscode) bundle，获得 `vscode-workspace` 技能。

验收：官方界面新开会话，问「你现在有哪些 vscode 工具？」，应列出 8 个 `mcp__vscode__*` 工具。

## 功能

| 功能 | 说明 |
|---|---|
| 官方界面 | 侧栏嵌入 DSH 官方 Web UI，接入正在运行的 DSH Tauri（`desktop` profile） |
| 工作区同步 | 打开 VS Code 工作区时自动在 DSH Tauri 里创建同名工作区，标题用绝对路径 |
| 工作区工具 | DSH 通过 MCP 读编辑器上下文、打开文件、看诊断、展示整文件 diff |
| 终端 / 调试 | 在名为 `DSH` 的集成终端跑命令并读回输出；启动 launch.json 调试配置 |
| 文件分享 | 从资源管理器拖文件到官方界面；或右键 `DSH: 分享文件到官方界面` |
| 技能同步 | 命令 `DSH: 双向同步技能`，在 `.github/skills` 与 `.dsh/skills` 间补缺失 |
| 日志 | 输出面板 `DeepSeek Harness` |

### 官方界面怎么工作

默认**接入你正在运行的 DSH Tauri 桌面宿主**（`desktop` profile）。3080 上的宿主有 token/cookie 保护，且 cookie 是 `SameSite=Strict`，直接 iframe 会未授权。扩展会：

1. 从 `%APPDATA%\dsh-tauri\logs\desktop\dsh-web.log`（以及 `desktop.log`）读取最新的 `dsh web: http://127.0.0.1:.../?token=...`；
2. 用 token 换取登录 cookie，并验证宿主可访问；
3. 起一个本地同源反向代理，替 iframe 带上 cookie、改写 Host/Origin、转发 WebSocket；
4. 面板里只放一个 iframe 指向这个代理。

DSH Tauri 没在运行时才回退到独立的 `dsh --profile web --no-open --port 0`（无桌面插件）。视图标题按钮：`重启官方 Web 界面` / `停止官方 Web 界面`；停止只停代理，不会杀你的 DSH Tauri。命令面板同名。

### 自动创建工作区

打开 VS Code 工作区（或工作区文件夹变化）时，扩展读取 DSH Tauri 的登录 cookie，在运行中的 desktop 宿主里创建该目录对应的 DSH 工作区；新建的工作区标题用目录绝对路径，已有的自动标题（basename）也会升级为绝对路径，手动改过的标题不动。DSH Tauri 没运行时跳过并写日志。

### 文件分享

把文件从 VS Code 资源管理器拖到 `官方界面`，松手时出现「松手分享到官方界面」遮罩后即会作为附件发送。VS Code 有时会在 workbench 层拦掉 webview 拖拽，此时用资源管理器右键 `DSH: 分享文件到官方界面`（或命令面板同名命令）。

## 把 DSH 放到 Copilot 的位置

VS Code 不允许扩展替换 Copilot 自己的 Chat 视图，但 DSH 面板是一个独立的一等视图：

1. 点活动栏的 **DeepSeek Harness** 图标打开面板；
2. 右键活动栏图标 → **Move View Container** → 选 Secondary Side Bar（右侧，Copilot 通常在这）；
3. 右键 Copilot Chat 视图 → Hide。

布局会被 VS Code 记住。

## 配置

| 设置 | 默认 | 说明 |
|---|---|---|
| `dshBridge.dshPath` | `dsh` | `dsh` 可执行文件路径；DSH Tauri 不在时用它回退 |
| `dshBridge.mcpPort` | `34567` | 工作区 MCP 服务器端口；desktop profile 通过它连接 |

## 从源码开发

```powershell
git clone https://github.com/Only-Air/dsh-vscode-bridge
code --extensionDevelopmentPath .
```

重新打包：`.\pack.ps1`（在上一级目录生成 `dsh-bridge-<version>.vsix`）。

## 限制

- 官方界面是 iframe 嵌入，不是改造过的 VS Code 原生视图；窄面板下 DSH 的左侧历史栏会变成抽屉。
- MCP 工具只在 VS Code 窗口开着时可用；关掉窗口，DSH 里的工具调用会失败，重开窗口后新会话恢复。
- 终端输出依赖 VS Code 的 shell integration：只能捕获扩展激活之后在集成终端里跑的命令；`run_in_terminal` 超时只停止等待，命令本身不会被取消（VS Code API 不支持中断）。
- 调试只支持“启动”某个 launch.json 配置或当前选中的配置；断点、单步、暂停不在工具范围内。
- 技能同步是复制，不是链接；项目里的 `.github/skills` 会进 git。

## 测试

```powershell
node test/mcp-server.test.js
node test/mcp-config.test.js
node test/skills.test.js
node test/share.test.js
node test/web-host.test.js
node test/web-proxy.test.js
node test/dsh-workspaces.test.js
node test/terminal-log.test.js
```

覆盖：MCP HTTP 协议（初始化/工具列表/调用/鉴权）、desktop profile MCP 配置写入/幂等/备份、技能双向同步、分享文件读取（工作区边界/大小限制）、桌面宿主 token 发现与接入、Web UI 启动 URL 解析与代理 cookie/CSS 注入、工作区创建/重命名（gateway 信封）、终端输出缓冲（行数上限/尾部/截断标记）。

## 人工验收清单

1. Reload VS Code 窗口，点活动栏 **DeepSeek Harness** 打开 `官方界面`；输出面板出现 `[dsh-host] 已接入 DSH Tauri`。
2. 输出面板出现 `[dsh-workspace] 已同步工作区：<绝对路径>`；DSH 桌面里能看到同名工作区。
3. 在官方界面新开会话，问 `你现在有哪些 vscode 工具？`，应列出 8 个 `mcp__vscode__*` 工具。
4. 从资源管理器拖一个文件到官方界面；或右键文件选 `DSH: 分享文件到官方界面`，输入框应出现该文件附件。
5. 让 DSH「在终端跑 `git status` 把输出贴出来」；应出现在名为 `DSH` 的终端里并返回输出。

哪一步不符合，把该步和输出面板日志一起贴出来即可定位。
