---
name: sandglass-handoff
description: 通过流沙 Sandglass 本地 MCP 接续已交办的项目任务、提交阶段性结果、报告阻塞或做交付前自检。随手问答和执行中的步骤不写回。
---

# 流沙交接约定 v0.1

Codex、Claude Code、Antigravity 和 OpenCode 各用自己的会话。接续只依赖流沙中获准读取的记录。先读后写，只动用户交办的对象。只读接续时只汇报找到的稿件、依据、缺口和下一步。

## 开工领现场

1. 从 MCP 初始化信息和 `tools/list` 核对可用工具与字段。用 `list_projects`、`get_project`、`get_task` 核对项目、阶段目标、任务、交付物和验收条件。跨项目找任务时，用 `search_tasks` 按标题或备注搜索，按 `paging.nextOffset` 翻页。遇到同名项目和任务时核对 `projectId` 和 `id`，把任务 `id` 作为 `task_id` 交给 `get_task`。
2. 分别看本人 `resumeNote` 和三个锚点，以及 `latestHandoff`。按需用 `search_notes` 指定项目和 `purpose: "handoff"`，用 `get_note` 查授权原文。核对 refs、稿件位置和未验证项，只访问获准的本地路径。引用失效就说明缺项，不猜替代对象。
3. 用户交办后才用 `claim_task` 接取。接取不独占任务。自主交接不调用 `focus`，省略 `start_focus` 或传 false。严禁用 `log_unplanned` 补记机器耗时。只有本人明确委托才另行开启计时或补记本人实际投入，已有计时或暂停时保留原轮次。

## 收尾报结果

回读任务，按实际结果用 `update_subtask` 更新已核实的子步骤。完工用 `update_task` 传 `board_status: "review"` 提交待核验。子步骤全勾也不自动完成主任务、收尾阶段、归档项目或覆盖手写复盘。

每次明确收尾用 `write_note` 新建一份项目交接，不传 note_id。只记结果、位置、未验证项、待谁确认和下一步，不写聊天记录、终端输出或机器时长。不经 `update_project` 改写或清空本人现场，由本人在流沙采纳。

请求示例中的 ID 须替换为本次查到的同项目 ID。只列确有的关联。

```json
{"project_id":"p1","purpose":"handoff","title":"实验表复核","refs":[{"kind":"task","id":"t1"},{"kind":"deliverable","id":"d1"}],"content":"已补齐实验表单位，稿件见项目资料表格 v2。\n第三行样本量未验证，请导师确认后复算。"}
```

回执示例

```json
{"id":"n1","title":"实验表复核","projectId":"p1","purpose":"handoff"}
```

用回执 ID 回读笔记和任务，分开报告已保存、待核验和待验收。

## 卡点报阻塞

收尾时用 `update_task` 的 `waiting_on` 记录在等的任务或交付物，核对 kind、id、project_id。等人时用 `waiting_for` 写明对象和事项，`follow_up_date` 写约定跟进日。日期未定就说明，不反复催办。只在整个项目确实受阻时请用户决定是否设为 blocked 并提供 blocked_reason。

## 交付前自检

用 `list_deliverables` 和 `get_project` 逐项核对条件、稿件版本、已有证据和缺口。获准提交时交付物只用 `status: "review"`（待验收），不传 delivered 或 confirm_incomplete，不代勾条件、选定稿或确认交付。旧调用返回 `pending: true` 时仍待本人确认。接口保持开启时，重启后仍可核对，无须重发。由本人在流沙确认，任务核验与交付验收分别回读。

## 缺字段、未授权或离线

说明具体缺项和未执行的动作。离线只读最近保存的快照，恢复连接后先重读。禁止猜 ID、绕过权限、改用覆盖写入或把 pending 报成已完成。待确认时告知用户在流沙处理，不重复提交。超时或结果不明时先回读核对。
