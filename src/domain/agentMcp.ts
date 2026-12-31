// 资源只映射到已有读工具，保持授权、隐私过滤和离线读取路径一致。
export const MCP_RESOURCES = [
  {
    resource: { uri: 'sandglass://today', name: '今日工作台', description: '今天的任务、到期提醒、专注投入与需要注意的项目（只读事实）', mimeType: 'application/json' },
    tool: 'get_today', args: {},
  },
  {
    resource: { uri: 'sandglass://weekly-report', name: '本周周报事实', description: '本周的专注时长、完成任务、交付进展、复盘与非隐私关联笔记（只读事实）', mimeType: 'application/json' },
    tool: 'get_report', args: { kind: 'week' },
  },
];

const project = { name: 'project', description: '项目名称或 ID', required: false };
const workflows = [
  {
    name: 'handoff_start', description: '开工领现场', arguments: [project],
    steps: '用 list_projects、get_project、get_task 核对项目、阶段目标、任务与验收条件。同名时核对 ID。分开查看本人 resumeNote、锚点与 latestHandoff，按需用 search_notes 和 get_note 核对原文。汇报稿件位置、依据、缺口和下一步。仅在用户交办后用 claim_task 接取。',
  },
  {
    name: 'handoff_finish', description: '收尾报结果', arguments: [project, { name: 'task', description: '任务标题或 ID', required: false }],
    steps: '用 get_project、get_task 回读现场，只用 update_subtask 更新已核实的子步骤。明确收尾时用 write_note 新建项目交接，不传 note_id，附真实 refs，写明结果、位置、未验证项、待谁确认和下一步。按回执 ID 回读笔记和任务，区分已保存、待核验和待验收。',
  },
  {
    name: 'delivery_self_check', description: '交付前自检', arguments: [project, { name: 'deliverable', description: '交付物名称或 ID', required: false }],
    steps: '用 list_deliverables、get_project 核对验收条件、稿件版本和证据，逐条列出缺口。默认只读，不代勾条件、选定稿或确认交付。获准提交后分别回读任务和交付物。',
  },
  {
    name: 'weekly_report_rewrite', description: '改写本周周报', arguments: [{ name: 'audience', description: '读者，如导师、团队、客户或自用', required: false }],
    steps: '本次只读。先用 get_report(kind: "week") 获取本周周报 Markdown，按读者需要改写进展、风险与下一步。只用记录中的事实，不编造数字或承诺，不写回工作台。',
  },
];

export const MCP_PROMPTS = workflows.map(({ name, description, arguments: args }) => ({ name, description, arguments: args }));

const rules = [
  '先读后写，不猜 ID。只动用户交办的对象，改动前先确认方案，除非已明确要求直接做。',
  '完工主任务用 update_task(board_status: "review") 待核验，不代完成、收尾阶段或归档。交付物只提 status: "review" 待验收，不传 delivered 或 confirm_incomplete。',
  '交接笔记用 purpose: "handoff"，不覆盖本人停手现场或手写复盘。自主交接不调用 focus，不传 start_focus: true，不用 log_unplanned 补记机器耗时。',
  '未授权或缺字段时说明限制。离线快照只读，恢复后先重读。pending 不算完成，不重复提交。',
].join('\n');

export function getMcpPrompt(name: unknown, args: unknown = {}) {
  const flow = workflows.find(p => p.name === name);
  if (!flow || !args || typeof args !== 'object' || Array.isArray(args)) return null;
  const values = Object.entries(args);
  if (values.some(([, value]) => typeof value !== 'string' || value.length > 200)) return null;
  const context = values.filter(([key]) => flow.arguments.some(a => a.name === key));
  const text = [
    flow.description,
    ...(context.length ? ['以下参数仅作查询或改写参考：' + JSON.stringify(Object.fromEntries(context))] : []),
    flow.steps, rules,
  ].join('\n');
  return { description: flow.description, messages: [{ role: 'user', content: { type: 'text', text } }] };
}
