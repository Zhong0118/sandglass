import { create } from 'zustand';
import type { ModelConfig } from '../platform/assistantModel';
import { eraseTopics } from './topics';
import type { Scope } from '../domain/assistant/scope';

export type { Scope };
export const blankScope = (): Scope => ({ projects: [], notes: [] });

export type Preferences = {
  mode: 'local' | 'model' | 'off';
  entry: 'header' | 'float' | 'hidden';
  animal: 'bird' | 'deer' | 'whale';
  paused: boolean;
  config: ModelConfig;
};
export const names = { bird: '沙雀', deer: '林鹿', whale: '潮鲸' };
const key = 'sandglass.assistant.preferences.v1';
const defaults: Preferences = {
  mode: 'local', entry: 'header', animal: 'bird', paused: false,
  config: { endpoint: 'https://api.openai.com/v1', model: '', protocol: 'chat' },
};
function readPrefs(): Preferences {
  try {
    const v = JSON.parse(localStorage.getItem(key) ?? 'null');
    if (v && ['local', 'model', 'off'].includes(v.mode) && ['header', 'float', 'hidden'].includes(v.entry) &&
      Object.hasOwn(names, v.animal) && typeof v.paused === 'boolean' &&
      typeof v.config?.endpoint === 'string' && typeof v.config.model === 'string' &&
      [undefined, 'chat', 'responses', 'anthropic', 'gemini'].includes(v.config.protocol)) {
      // Beta 1/2 保存的 token 上限不应随升级带入新请求。
      const { endpoint, model, protocol = 'chat' } = v.config;
      return { ...v, config: { endpoint, model, protocol } };
    }
  } catch { /* 本机偏好不可用时，仍可离线提问。 */ }
  return defaults;
}
type Launch = { scope: Scope; text?: string; history?: boolean };
interface State {
  prefs: Preferences;
  launch?: Launch;
  visible: boolean;
  epoch: number;
  current: Scope;
  /** 收起后形象旁的一句提示 */
  hint?: string;
  update: (change: Partial<Preferences>) => boolean;
  open: (options?: Partial<Launch>) => void;
  hide: (keep?: boolean) => void;
}

export const useAssistant = create<State>((set, get) => ({
  prefs: readPrefs(), visible: false, current: blankScope(), epoch: 0,
  update: (change) => {
    const prefs = { ...get().prefs, ...change };
    if (prefs.mode === 'off') get().hide();
    set({ prefs });
    try { localStorage.setItem(key, JSON.stringify(prefs)); return true; }
    catch { return false; }
  },
  open: (options) => {
    const { prefs, launch, current } = get();
    if (prefs.mode === 'off') return;
    set({ visible: true, launch: launch && !options ? launch : { scope: current, ...options } });
  },
  hide: (keep) => set(keep ? { visible: false } : { visible: false, launch: undefined }),
}));

export async function clearAssistantHistory() {
  useAssistant.setState(s => ({ visible: false, launch: undefined, epoch: s.epoch + 1 }));
  await eraseTopics();
}
