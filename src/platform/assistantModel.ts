import { Channel, invoke } from '@tauri-apps/api/core';
import { isTauriRuntime } from '../data/repository';

export const protocols = ['chat', 'responses', 'anthropic', 'gemini'] as const;
export type ModelProtocol = typeof protocols[number];
export type ModelConfig = { endpoint: string; model: string; protocol: ModelProtocol; maxTokens?: number };
export type ToolDefinition = { name: string; description: string; parameters: Record<string, unknown> };
export type ToolCall = {
  id?: string; name: string; arguments: Record<string, unknown>;
  thoughtSignature?: string;
  continuation?: { id?: string; encryptedContent: string }[];
};
export type ToolRound = { text: string; results: { call: ToolCall; output: object }[] };
export type ToolTurn = { definitions: ToolDefinition[]; history: ToolRound[] };
export type ModelResult = { text: string; tokens: number; toolCalls?: ToolCall[] };
type ModelStatus = { hasKey: boolean; used: number };

// 命令仅接收协议字段。常规对话不附带输出限制。
function settings({ endpoint, model, protocol, maxTokens }: ModelConfig): ModelConfig {
  return { endpoint, model, protocol, ...(maxTokens === undefined ? {} : { maxTokens }) };
}

async function native<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  if (!isTauriRuntime()) throw new Error('请在流沙桌面端连接模型');
  try {
    return await invoke<T>(command, args);
  } catch (e) {
    // 只展示原生层的固定提示，不显示 IPC、网络或凭证库的原始错误。
    if (e && typeof e === 'object' && 'assistant' in e && typeof e.assistant === 'string') {
      throw new Error(e.assistant);
    }
    throw new Error('模型操作失败，请检查设置后重试');
  }
}

export async function modelStatus(config: ModelConfig): Promise<ModelStatus> {
  if (!isTauriRuntime()) return { hasKey: false, used: 0 };
  return native('assistant_model_status', { config: settings(config) });
}

export function saveModelKey(config: ModelConfig, key: string): Promise<void> {
  return native('assistant_save_key', { config: settings(config), key });
}

export function clearModelKey(config: ModelConfig): Promise<void> {
  return native('assistant_clear_key', { config: settings(config) });
}

async function cancellable<T>(signal: AbortSignal, request: (id: string) => Promise<T>) {
  const aborted = () => new DOMException('请求已停止', 'AbortError');
  if (signal.aborted) throw aborted();
  const id = await native<string>('assistant_prepare');
  const cancel = () => { void native('assistant_cancel', { id }).catch(() => {}); };
  if (signal.aborted) {
    cancel();
    throw aborted();
  }
  signal.addEventListener('abort', cancel, { once: true });
  try {
    const result = await request(id);
    if (signal.aborted) throw aborted();
    return result;
  } catch (e) {
    if (signal.aborted) throw aborted();
    cancel();
    throw e;
  } finally {
    signal.removeEventListener('abort', cancel);
  }
}

export function listModels(config: ModelConfig, key: string, signal: AbortSignal) {
  const selected = settings(config);
  return cancellable(signal, id => native<string[]>('assistant_list_models', {
    id, config: selected, key: key.trim() || undefined,
  }));
}

export function runModel(
  config: ModelConfig, prompt: string, onChunk: (delta: string) => void, signal: AbortSignal,
  tools?: ToolTurn, checkScope?: () => void,
): Promise<ModelResult> {
  const selected = settings(config);
  return cancellable(signal, async id => {
    const onChunkChannel = new Channel<string>();
    onChunkChannel.onmessage = delta => { if (!signal.aborted) onChunk(delta); };
    try {
      // 登记取消句柄时也可能发生撤权，在真正发送之前再核对一次。
      checkScope?.();
      return await native<ModelResult>('assistant_run', {
        id, config: selected, prompt, onChunk: onChunkChannel, ...(tools && { tools }),
      });
    } finally {
      onChunkChannel.onmessage = () => {};
    }
  });
}
