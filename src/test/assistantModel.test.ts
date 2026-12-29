import { afterEach, expect, it, vi } from 'vitest';
import { clearModelKey, listModels, modelStatus, runModel, saveModelKey } from '../platform/assistantModel';

const config = { endpoint: 'http://localhost:9999/v1', model: 'mock', protocol: 'chat' as const };
const secret = 'fake-credential';
const invoke = vi.fn();

function desktop() {
  vi.stubGlobal('__TAURI_INTERNALS__', { invoke, transformCallback: () => 41 });
}

afterEach(() => {
  vi.unstubAllGlobals();
  invoke.mockReset();
});

it('浏览器保持离线，不保存密钥，也不回退到网页请求', async () => {
  const fetch = vi.fn();
  vi.stubGlobal('fetch', fetch);
  expect(await modelStatus(config)).toEqual({ hasKey: false, used: 0 });
  await expect(saveModelKey(config, secret)).rejects.toThrow('桌面端');
  await expect(runModel(config, 'ping', vi.fn(), new AbortController().signal)).rejects.toThrow('桌面端');
  expect(fetch).not.toHaveBeenCalled();
  expect(localStorage.length).toBe(0);
});

it('凭证只随保存命令发送，普通状态与清除命令只携带配置', async () => {
  desktop();
  invoke.mockResolvedValueOnce(undefined).mockResolvedValueOnce({ hasKey: true, used: 22 });
  await saveModelKey(config, secret);
  expect(await modelStatus(config)).toEqual({ hasKey: true, used: 22 });
  await clearModelKey(config);
  expect(invoke.mock.calls.map(call => call.slice(0, 2))).toEqual([
    ['assistant_save_key', { config, key: secret }],
    ['assistant_model_status', { config }],
    ['assistant_clear_key', { config }],
  ]);
  expect(localStorage.length).toBe(0);
});

it('仅透传已确认的文本，按顺序转发增量并在结束时释放监听', async () => {
  desktop();
  const controller = new AbortController();
  const chunks = vi.fn();
  const result = { text: '你好', tokens: 8 };
  invoke.mockResolvedValueOnce('test-id').mockImplementationOnce(async (command, args) => {
    expect(command).toBe('assistant_run');
    expect(args).toEqual({ config, prompt: 'ping', id: 'test-id', onChunk: expect.anything() });
    args.onChunk.onmessage('你');
    args.onChunk.onmessage('好');
    return result;
  });
  expect(await runModel(config, 'ping', chunks, controller.signal)).toEqual(result);
  controller.abort();
  invoke.mock.calls[1][1].onChunk.onmessage('late');
  expect(chunks.mock.calls).toEqual([['你'], ['好']]);
  expect(invoke).toHaveBeenCalledTimes(2);
});

it('调用前取消不登记，登记期间取消不启动模型', async () => {
  desktop();
  const controller = new AbortController();
  await expect(runModel(config, 'ping', vi.fn(), AbortSignal.abort())).rejects.toMatchObject({ name: 'AbortError' });
  expect(invoke).not.toHaveBeenCalled();
  invoke.mockResolvedValueOnce('pending');
  const pending = runModel(config, 'ping', vi.fn(), controller.signal);
  controller.abort();
  await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
  expect(invoke.mock.calls.map(call => call[0])).toEqual(['assistant_prepare', 'assistant_cancel']);
});

it('登记期间修改表单不会替换已授权的端点，启动失败会释放登记', async () => {
  desktop();
  const form = { ...config, key: secret, notes: 'private' };
  invoke.mockResolvedValueOnce('pending').mockRejectedValueOnce(new Error(secret));
  const pending = runModel(form, 'ping', vi.fn(), new AbortController().signal);
  form.endpoint = 'https://other.example.org';
  await expect(pending).rejects.toThrow('模型操作失败');
  expect(invoke.mock.calls[1][1].config).toEqual(config);
  expect(invoke.mock.calls[2].slice(0, 2)).toEqual(['assistant_cancel', { id: 'pending' }]);
});

it('流式取消通知原生中断对应请求，忽略迟到数据和回复', async () => {
  desktop();
  const controller = new AbortController();
  const chunks = vi.fn();
  invoke.mockResolvedValueOnce('id-1').mockImplementationOnce(async (_, { onChunk }) => {
    onChunk.onmessage('hi');
    controller.abort();
    onChunk.onmessage('late');
    return { text: 'late', tokens: 7 };
  });
  await expect(runModel(config, 'ping', chunks, controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
  expect(invoke.mock.calls[2].slice(0, 2)).toEqual(['assistant_cancel', { id: 'id-1' }]);
  expect(chunks.mock.calls).toEqual([['hi']]);
});

it('只显示原生固定提示，隐藏 IPC 错误正文', async () => {
  desktop();
  invoke.mockRejectedValueOnce(new Error('IPC: ' + secret)).mockRejectedValueOnce({ assistant: '服务地址无效' });
  await expect(saveModelKey(config, secret)).rejects.toThrow('模型操作失败，请检查设置后重试');
  await expect(modelStatus(config)).rejects.toThrow('服务地址无效');
});

it('获取模型使用当前服务、协议及临时密钥，不保存、不附带旧预算或工作台数据', async () => {
  desktop();
  invoke.mockResolvedValueOnce('list-1').mockResolvedValueOnce(['alpha', 'beta']);
  const draft = { ...config, model: '', protocol: 'anthropic' as const, monthlyBudget: 123, privateNote: 'secret' };
  expect(await listModels(draft, secret, new AbortController().signal)).toEqual(['alpha', 'beta']);
  expect(invoke.mock.calls[1].slice(0, 2)).toEqual(['assistant_list_models', {
    id: 'list-1', config: { endpoint: config.endpoint, model: '', protocol: 'anthropic' }, key: secret,
  }]);
  expect(localStorage.length).toBe(0);
});
it('取消模型列表请求后不采用迟到结果', async () => {
  desktop();
  const job = new AbortController();
  invoke.mockResolvedValueOnce('list-2').mockImplementationOnce(() => { job.abort(); return ['stale']; });
  await expect(listModels(config, '', job.signal)).rejects.toMatchObject({ name: 'AbortError' });
  expect(invoke.mock.calls[2].slice(0, 2)).toEqual(['assistant_cancel', { id: 'list-2' }]);
});
