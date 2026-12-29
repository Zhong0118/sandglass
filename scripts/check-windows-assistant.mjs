import { once } from 'node:events';
import { createServer } from 'node:http';

// Used only by the installed WebView2 smoke test on a fresh hosted runner.
const port = 14856;
export const testPreferences = {
  mode: 'model', entry: 'header', animal: 'bird', paused: true,
  config: { endpoint: 'http://127.0.0.1:' + port + '/v1', model: 'windows-test', maxTokens: 912 },
};

const controls = `
  const paper = () => document.querySelector('.as-window')?.textContent ?? '';
  const fill = async (value, name = '向项目助理提问') => {
    const el = await until(() => document.querySelector('[aria-label="' + name + '"]'), name);
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value').set.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  };
  const ask = async (value, label = '发送') => {
    await fill(value);
    (await until(() => document.querySelector('.as-send[aria-label="' + label + '"]:enabled'), label)).click();
  };
`;

async function run(interaction, actions) {
  const result = await interaction(controls + actions);
  if (result !== 'ok') throw Error('Installed assistant failed at ' + result);
}

export async function checkAssistant(interaction) {
  await run(interaction, `
    await click('问问沙雀');
    await ask('有哪些待验收的交付物？', '本机查询');
    await until(() => paper().includes('Method 章节初稿') && paper().includes('商机漏斗看板'), 'local deliveries');
    await click('接着聊并保存');
    await ask('帮我给待验收的交付安排两个时段', '本机查询');
    await click('验收时段 1');
    await fill('21:15', '开始时间 2');
    await until(() => paper().includes('21:45'), 'edited slot');
    const confirm = await until(() => button('确认安排 1 项'), 'single selection');
    confirm.click();
    confirm.click();
    await until(() => paper().includes('已写入 1 个验收时段') && paper().includes('21:15–21:45'), 'slot readback');
    await click('撤销本次');
    await until(() => paper().includes('已撤销这次改动'), 'slot undo');
    await click('收起助理');
  `);
  console.log('Installed assistant: local query, edited selection, repeat confirm, readback and undo passed');
}

// Replay Chat Completions through the installed Rust client without an API key or remote provider.
export async function checkAfterRestart(interaction) {
  let requests = 0;
  const server = createServer(async (req, res) => {
    if (req.method !== 'POST' || req.url !== '/v1/chat/completions' || req.headers.authorization) {
      return res.writeHead(403).end();
    }
    let raw = '';
    for await (const part of req.setEncoding('utf8')) raw += part;
    const { messages, tools, model } = JSON.parse(raw);
    const n = ++requests;
    const notes = tools?.some(t => t.function.name === 'notes');
    const user = messages.find(m => m.role === 'user').content;
    if (model !== 'windows-test' || !!notes !== (n > 50) || (n === 50 && !user.includes('官网周五上线不能改')) ||
        (n > 50 && (!user.includes('多 Agent 协作机制论文撰写') || /proj-crm|CRM 系统核心业务模块开发/.test(raw))) ||
        (n === 52 && !messages.some(m => m.role === 'tool' && m.content.includes('note-3')))) {
      throw Error('Unexpected model scope, constraint or tool output at request ' + n);
    }
    const delta = n === 51 ? { tool_calls: [{ index: 0, id: 'lookup', type: 'function',
      function: { name: 'notes', arguments: '{}' } }] }
      : { content: n === 52 ? '查到笔记[1]，无效编号[99]' : '收到第' + n + '轮' };
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    res.end('data: ' + JSON.stringify({ choices: [{ index: 0, delta }] }) + '\n\ndata: [DONE]\n\n');
  });
  server.listen(port, '127.0.0.1');
  await once(server, 'listening');
  try {
    await run(interaction, `
      await click('问问沙雀');
      await click('切换话题');
      await click('有哪些待验收的交付物？');
      await until(() => paper().includes('Method 章节初稿'), 'saved conversation');
      await click('新话题');
      await click('回答方式');
      await click('AI 模型');
    `);
    // Keep each WebView2 evaluation within the existing 30-second timeout.
    for (let i = 1; i <= 50; i += 10) {
      await run(interaction, `
        for (let n = ${i}; n < ${i + 10}; n++) {
          await ask(n === 3 ? '官网周五上线不能改' : '继续核对' + n);
          await until(() => paper().includes('收到第' + n + '轮') && !button('停止'), 'round ' + n);
        }
      `);
    }
    await run(interaction, `
      await click('草拟计划或引用资料');
      await click('引用项目或笔记');
      (await until(() => [...document.querySelectorAll('#as-references button')].find(b =>
        b.textContent.includes('多 Agent 协作机制论文撰写')), 'project reference')).click();
      await click('查看发送内容');
      const grant = await until(() => button('按需检索关联笔记'), 'note grant');
      if (grant.getAttribute('aria-pressed') !== 'false') throw 'note grant default';
      grant.click();
      await until(() => grant.getAttribute('aria-pressed') === 'true', 'note grant on');
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
      await ask('查一下这个项目的笔记');
      await until(() => button('依据 1') && !button('停止'), 'note source');
      if (button('依据 99') || paper().includes('[99]')) throw 'invalid source';
      await click('查看发送内容');
      await click('按需检索关联笔记');
      await until(() => paper().includes('笔记片段已清除') && !button('依据 1'), 'note revocation');
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    `);
  } finally {
    server.close();
    server.closeAllConnections();
  }
  if (requests !== 52) throw Error('Unexpected number of replay requests');
  await run(interaction, `
    await ask('有哪些待验收的交付物？');
    await click('仅用本机回答');
    await until(() => paper().includes('Method 章节初稿'), 'offline fallback');
  `);
  console.log('Installed assistant: restart, 50-turn replay, scoped notes, citations, revocation and offline fallback passed');
}
