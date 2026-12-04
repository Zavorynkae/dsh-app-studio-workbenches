/**
 * The model-facing prompt this workbench's 续写 action submits into the current
 * Session.
 *
 * It is a prompt, not UI copy: the panel turns one user action into one prompt,
 * the Session logs it as a user message, and the conversation answers with its
 * own model and tools. Nothing here selects a model or creates an Agent.
 */

/**
 * Ask the current Session to continue a passage in its own voice.
 * @param text - the preceding text to continue from.
 * @param words - the target length in words.
 * @param style - an optional style or direction hint.
 * @returns the prompt to submit.
 */
export function novelPrompt(text: string, words: number, style: string): string {
  return [
    '你是资深小说家与续写助手。任务：在保持原文文风、人称、时态、人物性格与已埋伏笔一致的前提下，顺着上文自然续写。',
    `目标续写字数约 ${words} 字。${style ? `风格要求：${style}。` : ''}`,
    '只输出续写的正文内容，不要复述原文、不要加解释、不要加标题或“续写：”之类前缀、不要用 Markdown 代码块。',
    '',
    '=== 上文 ===',
    text,
  ].join('\n')
}
