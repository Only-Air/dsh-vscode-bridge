---
name: vscode-workspace
description: Work inside the user's VS Code editor through the vscode MCP tools. Use when the task refers to the current file, the selection, editor diagnostics, or when a change should be shown to the user as a diff. Covers get_editor_context, open_file, show_diff, get_diagnostics, get_selection.
---

# Working inside VS Code

The user is editing this workspace in VS Code. You are connected to the editor
through the `vscode` MCP server. Its tools are named `mcp__vscode__<tool>`.

## Before you guess what the user means

Call `mcp__vscode__get_editor_context` when the request says "this file",
"my selection", "here", or anything else whose target depends on the editor.
It returns the workspace root, active file, language, selected text,
diagnostics, and the open editors. Do not ask the user which file they mean
when this tool can answer it.

Call `mcp__vscode__get_diagnostics` before claiming the workspace is clean, and
after a change that could introduce errors. Pass a path to filter.

## Show your work in the editor

- `mcp__vscode__open_file` with a workspace-relative path and an optional line
  opens the file the user should look at. Prefer it over pasting long file
  contents into the chat.
- `mcp__vscode__show_diff` presents the whole-file result of a proposed change
  as a side-by-side diff. Use it for edits the user should review before or
  after you write them.
- `mcp__vscode__get_selection` returns only the exact selected text when that
  is all you need.

## Editing rules

- Read the file with your own tools before editing it.
- Keep diffs to the requested change; do not reformat unrelated code or
  reorder imports without being asked.
- After editing, run the project's own checks when they exist, then
  `mcp__vscode__get_diagnostics` for the file you touched.
- Do not open a diff for every edit; use it where the user needs to review a
  decision, not as noise.
