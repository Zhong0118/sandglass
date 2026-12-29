import type { ModelConfig, ModelProtocol } from '../platform/assistantModel';

export const services = [
  { value: 'https://api.openai.com/v1', label: 'OpenAI', protocol: 'chat' },
  { value: 'https://api.anthropic.com/v1', label: 'Anthropic', protocol: 'anthropic' },
  { value: 'https://generativelanguage.googleapis.com/v1beta', label: 'Google Gemini', protocol: 'gemini' },
  { value: 'http://localhost:11434/v1', label: 'Ollama', protocol: 'chat' },
  { value: '', label: '自定义', protocol: 'chat' },
] satisfies { value: string; label: string; protocol: ModelProtocol }[];
export const serviceName = (config: ModelConfig) => services.find(s => s.value && s.value === config.endpoint)?.label ?? '自定义服务';
