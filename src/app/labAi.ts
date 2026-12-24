/**
 * 今日小实验的 AI 调用。统一走 requestJSON()，提示词来自 prompts.ts。
 */
import type { Knowledge } from './model.ts'
import { requestJSON } from './model.ts'
import { MAX_LAB_SUBMISSION_LENGTH, parseGeneratedLab, parseLabEvaluation } from './labs.ts'
import type { GeneratedLab, LabEvaluation } from './labs.ts'
import { buildLabEvaluationPrompt, buildLabGeneratePrompt } from './prompts.ts'

export async function generateLab(cards: Knowledge[]): Promise<GeneratedLab> {
  if (cards.length === 0) throw new Error('还没有可用于做实验的信息安全卡片。')
  const data = await requestJSON(buildLabGeneratePrompt(cards), 'lab-generate')
  return parseGeneratedLab(data)
}

export async function evaluateLab(lab: GeneratedLab, submission: string): Promise<LabEvaluation> {
  const text = submission.trim().slice(0, MAX_LAB_SUBMISSION_LENGTH)
  if (!text) throw new Error('先写下你做了什么、看到了什么，再提交。')
  const data = await requestJSON(buildLabEvaluationPrompt(lab, text), 'lab-evaluate')
  return parseLabEvaluation(data)
}
