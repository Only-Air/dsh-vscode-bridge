# DSH VS Code bundle

给 DeepSeek Harness 用的一个小插件：把 **VS Code 工作区工作流**装进 DSH 的技能目录。

它只做一件事：往 DSH 的技能目录里挂一个 `vscode-workspace` 技能，教 agent 使用 VS Code 扩展通过 MCP 暴露的编辑器工具：

- `mcp__vscode__get_editor_context` —— 当前文件、语言、选中内容、诊断、打开的编辑器
- `mcp__vscode__open_file` —— 在 VS Code 里打开文件并跳到指定行
- `mcp__vscode__show_diff` —— 把整文件修改以并排 diff 展示
- `mcp__vscode__get_diagnostics` / `get_selection`

连接本身（ACP + MCP）由 VS Code 扩展负责；这个 bundle 不建立连接，只补 DSH 侧的 IDE 工作流知识。

## 安装（acp profile）

```powershell
$profile = "$env:USERPROFILE\.dsh\profiles\acp"
# 1. 把本目录链接进 profile 的 node_modules
New-Item -ItemType Directory -Path "$profile\node_modules\@local" -Force | Out-Null
New-Item -ItemType Junction -Path "$profile\node_modules\@local\dsh-vscode" -Target (Get-Location) | Out-Null

# 2. 在 profile 的 package.json 里加上依赖和 bundle
#    dependencies["@local/dsh-vscode"] = "link:<本目录>"
#    dsh.profile.bundles += "@local/dsh-vscode"

# 3. 检查组合结果
dsh --profile acp --dump-config | Select-String "skill-files-vscode"
```

`cordis.patch.yml` 里的 `!!js` 会从 `DSH_PROFILE_DIR`、`$DSH_HOME/profiles/*/node_modules` 和可执行文件位置依次找 `@local/dsh-vscode/skills`；找不到时返回一个不存在的目录，由 skill provider 记录并跳过，不会阻断 acp 启动。注意：从本机桌面端 shell 里启动 `dsh --profile acp` 时，继承来的 `DSH_PROFILE_DIR` 可能仍指向 `desktop`，所以表达式还会扫描所有 profile，最终找到 `acp` 下的链接。

## 验证

在 VS Code 面板里问「列出你能用的技能」，或者用 `dsh --profile acp` 的客户端问同一句：出现过 `vscode-workspace` 即生效。
