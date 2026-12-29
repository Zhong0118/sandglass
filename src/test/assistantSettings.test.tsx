import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterAll, afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ModelSettings } from '../components/assistant/ModelSettings';
import { listModels, modelStatus, runModel, saveModelKey, type ModelConfig } from '../platform/assistantModel';

vi.mock('../platform/assistantModel', () => ({
  listModels: vi.fn(), modelStatus: vi.fn(), runModel: vi.fn(), saveModelKey: vi.fn(), clearModelKey: vi.fn(),
}));
const config: ModelConfig = { endpoint: 'https://api.openai.com/v1', model: 'existing', protocol: 'chat' };
function setup() {
  const save = vi.fn(() => true);
  render(<ModelSettings config={config} save={save} />);
  return { save, model: screen.getByRole('combobox', { name: '模型' }), secret: screen.getByLabelText('API 密钥') };
}
const scrollIntoView = Element.prototype.scrollIntoView;
afterAll(() => { Element.prototype.scrollIntoView = scrollIntoView; });
beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
  vi.mocked(modelStatus).mockResolvedValue({ hasKey: true, used: 200 });
  vi.mocked(listModels).mockResolvedValue(['model-small', 'model-large']);
  vi.mocked(runModel).mockResolvedValue({ text: 'OK', tokens: 3 });
});
afterEach(() => { cleanup(); vi.resetAllMocks(); });

it('打开模型框才发现模型，可按键筛选选择，保存前既不写密钥也不发对话', async () => {
  const { model, secret, save } = setup();
  expect(screen.queryByRole('spinbutton')).toBeNull();
  fireEvent.change(secret, { target: { value: ' temporary ' } });
  expect(listModels).not.toHaveBeenCalled();
  fireEvent.focus(model);
  await screen.findByRole('option', { name: 'model-large' });
  expect(listModels).toHaveBeenCalledWith({ ...config, model: '' }, 'temporary', expect.any(AbortSignal));
  fireEvent.change(model, { target: { value: 'larg' } });
  expect(screen.queryByText('model-small')).toBeNull();
  fireEvent.keyDown(model, { key: 'Enter' });
  expect(model).toHaveValue('model-large');
  expect(saveModelKey).not.toHaveBeenCalled();
  expect(runModel).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('保存配置'));
  const next = { ...config, model: 'model-large' };
  await waitFor(() => expect(save).toHaveBeenCalledWith(next));
  expect(saveModelKey).toHaveBeenCalledWith(next, 'temporary');
  expect(secret).toHaveValue('');
});

it('发现失败不会清空旧选择，兼容不提供列表的服务', async () => {
  vi.mocked(listModels).mockRejectedValueOnce(new Error('未提供列表'));
  const { model, save } = setup();
  fireEvent.focus(model);
  await screen.findByText(/仍可手动填写/);
  expect(model).toHaveValue('existing');
  fireEvent.change(model, { target: { value: 'private-alias' } });
  fireEvent.click(screen.getByText('保存配置'));
  await waitFor(() => expect(save).toHaveBeenCalledWith({ ...config, model: 'private-alias' }));
  expect(saveModelKey).not.toHaveBeenCalled();
});

it('换服务终止旧请求，旧密钥和迟到的响应都不会带过去', async () => {
  let finish!: (value: string[]) => void;
  vi.mocked(listModels).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const { model, secret } = setup();
  fireEvent.change(secret, { target: { value: 'old' } });
  fireEvent.focus(model);
  const signal = vi.mocked(listModels).mock.calls[0][2];
  fireEvent.click(screen.getByRole('combobox', { name: '服务商' }));
  fireEvent.click(await screen.findByRole('option', { name: 'Anthropic' }));
  expect(signal.aborted).toBe(true);
  expect(secret).toHaveValue('');
  expect(model).toHaveValue('');
  fireEvent.focus(model);
  finish(['wrong-service']);
  await screen.findByText('model-large');
  expect(screen.queryByText('wrong-service')).toBeNull();
  expect(listModels).toHaveBeenLastCalledWith({ endpoint: 'https://api.anthropic.com/v1', protocol: 'anthropic', model: '' }, '', expect.any(AbortSignal));
});

it('可以独立选择协议，测试只发送短问候', async () => {
  const { save } = setup();
  fireEvent.click(screen.getByRole('combobox', { name: '接口协议' }));
  fireEvent.click(await screen.findByRole('option', { name: 'OpenAI Responses' }));
  fireEvent.click(screen.getByText('保存并测试'));
  await screen.findByText('已收到回复');
  const next = { ...config, protocol: 'responses' };
  expect(save).toHaveBeenCalledWith(next);
  expect(runModel).toHaveBeenCalledWith({ ...next, maxTokens: 16 }, '只回复 OK', expect.any(Function), expect.any(AbortSignal));
});

it('官方地址跟随协议切换，手填地址始终保留', async () => {
  const { secret } = setup();
  const choose = async (name: string) => {
    fireEvent.click(screen.getByRole('combobox', { name: '接口协议' }));
    fireEvent.click(await screen.findByRole('option', { name }));
  };
  await choose('Anthropic Messages');
  const endpoint = screen.getByLabelText('服务地址');
  expect(endpoint).toHaveValue('https://api.anthropic.com/v1');
  fireEvent.change(endpoint, { target: { value: 'https://test.invalid/api' } });
  fireEvent.change(secret, { target: { value: 'one' } });
  await choose('OpenAI Responses');
  expect(endpoint).toHaveValue('https://test.invalid/api');
  expect(secret).toHaveValue('');
});
