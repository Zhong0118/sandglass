/** macOS WebKit 结束选词的那次 keydown 可能只有 keyCode 229。 */
export function isImeKey(event: KeyboardEvent): boolean {
  return event.isComposing || event.keyCode === 229;
}
