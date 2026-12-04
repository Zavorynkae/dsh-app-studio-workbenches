/**
 * The model-facing prompts a workbench action submits into the current Session.
 *
 * They are prompts, not UI copy: a panel turns one user action into one prompt,
 * the Session logs it as a user message, and the conversation answers with its
 * own model and tools. Nothing here selects a model or creates an Agent.
 */

/**
 * Ask the current Session to turn a business requirement into an application
 * blueprint and validate it with the deterministic assembly engine.
 * @param requirement - the user's requirement in their own words.
 * @returns the prompt to submit.
 */
export function assemblyPrompt(requirement: string): string {
  return [
    '你是 App Studio 的应用装配助手，工作在用户的当前会话里。',
    '可用工具：app_studio_modules（列出原子能力模块）、app_studio_assemble（确定性装配校验）、app_studio_generate（生成独立应用）。',
    '流程：先用 app_studio_modules 查看可用能力，再把需求转成结构化蓝图并调用 app_studio_assemble 校验，向用户报告命中模块数、缺失能力与装配顺序；只有用户明确要求生成时才调用 app_studio_generate。',
    '不臆造能力：命中不了的能力如实标为缺失。用中文简洁汇报。',
    '',
    '=== 用户需求 ===',
    requirement,
  ].join('\n')
}

/**
 * Ask the current Session to start a generated application with its own command
 * tools, so the workbench never launches a process itself.
 * @param name - the generated application's name.
 * @param dir - the generated application's directory.
 * @returns the prompt to submit.
 */
export function launchPrompt(name: string, dir: string): string {
  return `请启动已生成的独立应用 ${name}（目录：${dir}），用你现有的命令执行工具在后台运行它，并把可访问的地址告诉我。`
}
