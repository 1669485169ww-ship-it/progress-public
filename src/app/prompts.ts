/**
 * 今日小实验的提示词集中放在这里。
 * 所有 AI 调用都经 model.ts 的 requestJSON()，输出按不可信文本处理。
 */
import type { Knowledge } from './model.ts'
import type { GeneratedLab } from './labs.ts'

const MAX_CARD_TEXT = 900

export const LAB_GENERATE_PROMPT = `你是学习工具「进步本」的实验设计助手。请根据下面 1–3 张信息安全学习卡片，设计一个今天就能动手完成的小实验。只输出 JSON，不要 Markdown 代码块，不要额外解释。

硬性约束（必须遵守）：
1. 任务只限于用户自己的虚拟机、本机，或公开合法靶场（例如 DVWA、sqli-labs、PortSwigger Academy）。不得指向任何真实第三方系统、公司内网、公网陌生主机。
2. 以观察、配置、复现为主：看日志、配置防火墙规则、抓包、在靶场中复现漏洞。
3. 不得涉及恶意软件、绕过授权、窃取数据、持久化、提权或扩大访问。
4. 避免破坏性命令；确需使用（如重启服务、修改配置、清空数据）时，必须在 risk 里写明后果，并建议先给虚拟机做快照。
5. 每一步都要短、可执行、可验证；命令用反引号包裹，例如 \`ping 127.0.0.1\`。
6. steps 必须有 3–6 条；checkpoints 写观察点；expected 写预期现象；risk 写风险与回滚建议。

JSON 格式：
{"title":"实验标题","goal":"要验证什么","environment":"需要的环境（自己的虚拟机/本机/靶场）","steps":["步骤1","步骤2","步骤3"],"checkpoints":["观察点"],"expected":"预期现象","risk":"风险与回滚建议"}

学习卡片：
`

export function buildLabGeneratePrompt(cards: Knowledge[]): string {
  const sections = cards.slice(0, 3).map((item, index) => {
    const parts = [
      `【卡片 ${index + 1}】标题：${item.title}`,
      item.question.trim() ? `问题：${item.question.slice(0, MAX_CARD_TEXT)}` : '',
      item.answer.trim() ? `答案：${item.answer.slice(0, MAX_CARD_TEXT)}` : '',
      item.content.trim() ? `正文：${item.content.slice(0, MAX_CARD_TEXT)}` : '',
      item.details?.points ? `要点：${item.details.points.slice(0, 400)}` : '',
    ].filter(Boolean)
    return parts.join('\n')
  })
  return LAB_GENERATE_PROMPT + sections.join('\n\n') + '\n'
}

export const LAB_EVALUATE_PROMPT = `你在检查一个信息安全小实验的动手记录。只输出 JSON，不要 Markdown 代码块，不要额外解释。

判定标准：
- pass：完成了实验目标，并且记录里有观察或验证的证据。
- partial：做了一部分，或结论不完整、证据不足。
- fail：基本没做，或理解有明显错误。

只做评价：不要在反馈里重复输出密码、Token、真实 IP 等敏感信息。若记录为空、跑题或看不到动手过程，给 partial 或 fail 并说明。

JSON 格式：
{"verdict":"pass|partial|fail","feedback":"具体、简短的中文反馈","missing":["遗漏或建议补做的点"]}

`

export function buildLabEvaluationPrompt(lab: GeneratedLab, submission: string): string {
  const labText = [
    `实验标题：${lab.title}`,
    lab.goal ? `目标：${lab.goal}` : '',
    lab.environment ? `环境：${lab.environment}` : '',
    '步骤：',
    ...lab.steps.map((step, index) => `${index + 1}. ${step}`),
    lab.expected ? `预期：${lab.expected}` : '',
  ].filter(Boolean).join('\n')
  return `${LAB_EVALUATE_PROMPT}实验任务：\n${labText}\n\n用户提交的动手记录：\n"""\n${submission}\n"""\n`
}
