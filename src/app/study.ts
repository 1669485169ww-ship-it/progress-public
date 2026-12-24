// AI 学习助手：讲解（费曼）、拓展、练习、关联。从旧 App.tsx 迁出，挂在卡片详情页。
import type { Knowledge } from './model.ts'
import { AI_IMAGE_URL, aiHeaders, requestJSON } from './model.ts'

export type StudyMode = 'explain' | 'expand' | 'quiz' | 'related'

export interface ExplainResult {
  kind: 'explain'
  summary: string
  analogy: string
  steps: { title: string; content: string }[]
  example: string
  commonMisunderstanding: string
  teachBackPrompt: string
  checkQuestion: string
  imagePrompt: string
}
export interface ExpandItem { title: string; level: string; reason: string; content: string; teachBackQuestion: string }
export interface QuizQuestion { id: string; type: string; question: string; options: string[]; answer: string; explanation: string }
export interface RelatedItem { knowledgeId: string; title: string; reason: string; teachBackQuestion: string }

export type StudyResult =
  | ExplainResult
  | { kind: 'expand'; items: ExpandItem[] }
  | { kind: 'quiz'; questions: QuizQuestion[] }
  | { kind: 'related'; items: RelatedItem[] }

export interface QuizEvaluation {
  score: number
  total: number
  overall: string
  results: { questionId: string; isCorrect: boolean; feedback: string; correctAnswer: string }[]
  weakPoints: string[]
}

export interface FeynmanFeedback {
  overall: string
  strengths: string[]
  gaps: string[]
  correctedExplanation: string
  nextQuestion: string
}

export interface DeepDive {
  /** 这题到底在问什么（人话） */
  meaning: string
  keywords: { term: string; meaning: string }[]
  /** 为什么要这样做 / 背后原因 */
  why: string
  example: string
}

export interface StudySession {
  knowledgeId: string
  /** 每种模式各留一份结果，切换不会丢 */
  results: Partial<Record<StudyMode, StudyResult>>
  questionCount: string
  userAnswers: Record<string, string>
  quizEvaluation: QuizEvaluation | null
  teachBackHistory: { answer: string; feedback: FeynmanFeedback }[]
  imageUrl: string
  /** 上次停留的模式，网站内切页回来恢复 */
  mode: StudyMode
  /** 费曼复述没提交的草稿 */
  teachBackDraft: string
  /** 标记「我看不懂这题」的题目 id */
  confused: Record<string, boolean>
  /** 仔细学习缓存，键含题目集指纹，重新出题自然失效 */
  deepDives: Record<string, DeepDive>
  updatedAt: string
}

/* ---------------- 本地保存 ---------------- */

const STORE_KEY = 'progress-study-v2'
const LEGACY_KEY = 'progress-ai-study-sessions'

export function emptySession(knowledgeId: string): StudySession {
  return {
    knowledgeId, results: {}, questionCount: '5', userAnswers: {}, quizEvaluation: null,
    teachBackHistory: [], imageUrl: '', mode: 'explain', teachBackDraft: '',
    confused: {}, deepDives: {}, updatedAt: new Date().toISOString(),
  }
}

function readStore(): Record<string, StudySession> {
  try {
    const value = JSON.parse(localStorage.getItem(STORE_KEY) || '{}')
    return value && typeof value === 'object' && !Array.isArray(value) ? value : {}
  } catch {
    return {}
  }
}

/** 先读新存储；没有就从旧版 App.tsx 的会话里迁一份过来 */
export function loadSession(knowledgeId: string): StudySession {
  const saved = readStore()[knowledgeId]
  if (saved) return { ...emptySession(knowledgeId), ...saved }
  try {
    const legacy = JSON.parse(localStorage.getItem(LEGACY_KEY) || '{}')?.[knowledgeId]
    if (legacy && typeof legacy === 'object') {
      const session = emptySession(knowledgeId)
      if (legacy.result && typeof legacy.result.kind === 'string') session.results[legacy.result.kind as StudyMode] = legacy.result
      session.questionCount = typeof legacy.questionCount === 'string' ? legacy.questionCount : '5'
      session.userAnswers = legacy.userAnswers && typeof legacy.userAnswers === 'object' ? legacy.userAnswers : {}
      session.quizEvaluation = legacy.quizEvaluation ?? null
      session.teachBackHistory = Array.isArray(legacy.teachBackHistory) ? legacy.teachBackHistory : []
      session.imageUrl = typeof legacy.imageUrl === 'string' ? legacy.imageUrl : ''
      return session
    }
  } catch {
    /* 旧数据坏了就当没有 */
  }
  return emptySession(knowledgeId)
}

export function saveSession(session: StudySession) {
  const store = readStore()
  store[session.knowledgeId] = { ...session, updatedAt: new Date().toISOString() }
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(store))
  } catch {
    /* 存储满了也不影响当前页面 */
  }
}

/** 今天做过费曼复述的卡片数（给今日页用） */
export function countTodayTeachBacks(): number {
  const today = new Date().toDateString()
  return Object.values(readStore()).filter(
    session => session.teachBackHistory?.length && new Date(session.updatedAt).toDateString() === today,
  ).length
}

/* ---------------- AI 调用 ---------------- */

const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '')
const strings = (value: unknown, max = 8) =>
  Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string' && v.trim() !== '').slice(0, max) : []
const objects = (value: unknown) =>
  Array.isArray(value) ? value.map(v => (v && typeof v === 'object' ? (v as Record<string, unknown>) : {})) : []

function contextOf(item: Knowledge) {
  return {
    title: item.title, type: item.type, category: item.category, tags: item.tags,
    content: item.content, details: item.details ?? {}, question: item.question, answer: item.answer,
  }
}

export async function runStudy(mode: StudyMode, item: Knowledge, all: Knowledge[], questionCount = 5): Promise<StudyResult> {
  const ctx = JSON.stringify(contextOf(item))

  if (mode === 'explain') {
    const data = await requestJSON([
      '你是「进步书」的费曼式学习教练。目标是让初学者真正听懂，并最终能用自己的话讲给别人。',
      '以当前笔记为主要依据。笔记没写过的必要背景请标注为“补充说明”；资料不足时直说，不要编造。',
      '讲解顺序：summary 用 2-4 句大白话说明它是什么、有什么用；analogy 给一个日常类比并说明类比的边界；steps 最多 4 步讲清原理或因果；example 一个具体例子；commonMisunderstanding 最常见的误解及纠正；teachBackPrompt 一个让学习者用自己的话教会零基础的人的问题；imagePrompt 一句话描述一张能帮助理解的示意图。',
      '少用术语，专业词第一次出现时用括号解释。句子短，每段一个意思。',
      '只返回 JSON：{"summary":"","analogy":"","steps":[{"title":"","content":""}],"example":"","commonMisunderstanding":"","teachBackPrompt":"","checkQuestion":"","imagePrompt":""}',
      '当前笔记：', ctx,
    ].join('\n'), 'explain')
    return {
      kind: 'explain',
      summary: text(data.summary) || 'AI 暂未生成概括。',
      analogy: text(data.analogy),
      steps: objects(data.steps).slice(0, 6).map((step, i) => ({ title: text(step.title) || `第 ${i + 1} 步`, content: text(step.content) })),
      example: text(data.example),
      commonMisunderstanding: text(data.commonMisunderstanding),
      teachBackPrompt: text(data.teachBackPrompt) || `试着用自己的话，给一个零基础的人讲清楚「${item.title}」。`,
      checkQuestion: text(data.checkQuestion),
      imagePrompt: text(data.imagePrompt),
    }
  }

  if (mode === 'expand') {
    const data = await requestJSON([
      '你是「进步书」的知识拓展导师。根据当前笔记推荐 3 到 5 个值得接着学的相关知识点。',
      '先易后难：先补理解当前笔记需要的基础，再到近邻知识，最后才是深入内容。要真有联系，不要只做词语联想；不确定就不要编。',
      '每项：title、level（基础/进阶/深入）、reason（和当前笔记什么关系）、content（大白话解释，带一个小例子或类比）、teachBackQuestion（让学习者复述的问题）。',
      '只返回 JSON：{"items":[{"title":"","level":"基础","reason":"","content":"","teachBackQuestion":""}]}',
      '当前笔记：', ctx,
    ].join('\n'), 'expand')
    return {
      kind: 'expand',
      items: objects(data.items).slice(0, 5).map((row, i) => ({
        title: text(row.title) || `拓展知识 ${i + 1}`,
        level: text(row.level) || (i < 2 ? '基础' : '进阶'),
        reason: text(row.reason), content: text(row.content), teachBackQuestion: text(row.teachBackQuestion),
      })).filter(row => row.content),
    }
  }

  if (mode === 'quiz') {
    const count = Math.max(1, Math.min(20, questionCount))
    const data = await requestJSON([
      '你是「进步书」的出题教练。根据当前笔记出题，考查是否真懂，而不只是认得术语。',
      `必须恰好 ${count} 道题。当前知识类型是「${item.type || item.category}」，按类型选合适的题型，不要全用一种。`,
      '英语单词考词义、词性、搭配、辨析和语境；概念考定义、组成、作用、应用；原理考流程、因果、情境应用。',
      '题型混合：回忆题、应用题、辨析题，内容合适时至少一道“讲给初学者听”的解释题。先易后难。',
      '选择题给 options 数组，其余 options 为空数组。answer 只留简短结论：选择题只给正确选项，问答题一句话结论，不要写成长解释。explanation 用大白话讲为什么（含常见误区），不要复述 answer 的原话。',
      '只返回 JSON：{"questions":[{"id":"q1","type":"","question":"","options":[],"answer":"","explanation":""}]}',
      '当前笔记：', ctx,
    ].join('\n'), 'quiz')
    const questions = objects(data.questions).slice(0, 20).map((row, i) => ({
      id: text(row.id) || `q${i + 1}`,
      type: text(row.type) || '理解题',
      question: text(row.question),
      options: strings(row.options, 6),
      answer: text(row.answer),
      explanation: text(row.explanation),
    })).filter(q => q.question)
    // 防止 AI 给的 id 重复
    questions.forEach((q, i) => { if (questions.findIndex(other => other.id === q.id) !== i) q.id = `q${i + 1}-${i}` })
    if (!questions.length) throw new Error('AI 没有生成可用的题目，再试一次。')
    return { kind: 'quiz', questions }
  }

  const candidates = all
    .filter(entry => entry.id !== item.id && entry.stage !== 'inbox')
    .slice(0, 80)
    .map(entry => ({ id: entry.id, title: entry.title, category: entry.category, content: (entry.answer || entry.content).slice(0, 160) }))
  if (!candidates.length) return { kind: 'related', items: [] }
  const data = await requestJSON([
    '你是「进步书」的知识关联教练。从候选知识里找出和当前笔记有实质联系的条目。',
    '只能从候选里选，knowledgeId 原样返回，不能编造。看共同概念、前置知识、组成、因果、应用或容易混淆的关系。最多 8 条，没有就返回空数组。',
    'reason 用大白话说明两条知识怎么连起来，不要只说“同属某领域”。teachBackQuestion 让学习者讲清两者联系。',
    '只返回 JSON：{"items":[{"knowledgeId":"","title":"","reason":"","teachBackQuestion":""}]}',
    '当前笔记：', ctx, '候选知识：', JSON.stringify(candidates),
  ].join('\n'), 'related')
  const byId = new Map(all.map(entry => [entry.id, entry]))
  return {
    kind: 'related',
    items: objects(data.items).slice(0, 8).map(row => {
      const id = text(row.knowledgeId)
      return { knowledgeId: id, title: byId.get(id)?.title ?? '', reason: text(row.reason), teachBackQuestion: text(row.teachBackQuestion) }
    }).filter(row => row.title && row.knowledgeId !== item.id),
  }
}

export async function gradeQuiz(questions: QuizQuestion[], answers: Record<string, string>): Promise<QuizEvaluation> {
  const data = await requestJSON([
    '你是「进步书」的批改教练。对照参考答案和解析逐题批改，重点看是否真正理解。',
    '公平判断：意思准确的同义表达算对，不要求逐字一致。只重复术语、没解释含义的要指出来，并给一个更清楚的说法。',
    '每题 feedback 用大白话说答对了什么、漏了什么。再给 overall 总评和 weakPoints 薄弱点。score 为百分制整数。',
    '只返回 JSON：{"score":80,"overall":"","results":[{"questionId":"q1","isCorrect":true,"feedback":"","correctAnswer":""}],"weakPoints":[]}',
    '题目和作答：',
    JSON.stringify(questions.map(q => ({
      questionId: q.id, type: q.type, question: q.question, options: q.options,
      referenceAnswer: q.answer, explanation: q.explanation, learnerAnswer: answers[q.id] ?? '',
    }))),
  ].join('\n'), 'grade')
  const rows = objects(data.results)
  const results = questions.map(q => {
    const row = rows.find(r => r.questionId === q.id)
    return {
      questionId: q.id,
      isCorrect: row?.isCorrect === true,
      feedback: text(row?.feedback) || 'AI 没给这题的详细反馈。',
      correctAnswer: text(row?.correctAnswer) || q.answer,
    }
  })
  const correct = results.filter(r => r.isCorrect).length
  return {
    score: typeof data.score === 'number' ? Math.max(0, Math.min(100, Math.round(data.score))) : Math.round((correct / questions.length) * 100),
    total: questions.length,
    overall: text(data.overall) || `答对 ${correct} 道，共 ${questions.length} 道。`,
    results,
    weakPoints: strings(data.weakPoints),
  }
}

export async function checkTeachBack(input: {
  item: Knowledge
  explain: ExplainResult
  history: { answer: string; feedback: FeynmanFeedback }[]
  answer: string
}): Promise<FeynmanFeedback> {
  const { item, explain, history, answer } = input
  const data = await requestJSON([
    '你是「进步书」的费曼式学习教练。学习者在尝试把这条知识讲给零基础的人听。',
    '对照原笔记和讲解，检查概念是否准确、因果和步骤是否完整、例子是否贴切，不要只数关键词。',
    '先具体肯定讲对的地方，再指出具体的遗漏或误解，不要笼统说“不够深入”。措辞不同不算错；资料不足以判断时直说。',
    'correctedExplanation 用 3-6 句大白话给一版更准确的示范；nextQuestion 给一个小问题继续检查薄弱点。',
    `这是第 ${history.length + 1} 次尝试，请看是否修正了之前的问题。`,
    '之前的尝试：', JSON.stringify(history.map((turn, i) => ({ round: i + 1, answer: turn.answer, gaps: turn.feedback.gaps }))),
    '只返回 JSON：{"overall":"","strengths":[],"gaps":[],"correctedExplanation":"","nextQuestion":""}',
    '当前笔记：', JSON.stringify(contextOf(item)),
    'AI 讲解：', JSON.stringify({ summary: explain.summary, analogy: explain.analogy, steps: explain.steps, example: explain.example }),
    '学习者这次的讲解：', answer,
  ].join('\n'), 'teachback')
  return {
    overall: text(data.overall) || '已完成反馈。',
    strengths: strings(data.strengths, 6),
    gaps: strings(data.gaps, 6),
    correctedExplanation: text(data.correctedExplanation),
    nextQuestion: text(data.nextQuestion),
  }
}

export async function generateStudyImage(item: Knowledge, explain: ExplainResult): Promise<string> {
  const base = explain.imagePrompt || [
    `为初学者解释“${item.title}”`, explain.summary, explain.analogy,
    ...explain.steps.map(step => `${step.title}：${step.content}`),
  ].filter(Boolean).join('；')
  const prompt = [
    base,
    '生成一张简洁准确的中文教学示意图，优先流程图、结构图或生活类比画面。层次清晰、留白充足、暖白背景、柔和橙色和灰蓝色点缀。只保留必要的短标签，不要长段文字和水印，不要加入未提及的机制。',
  ].join('\n')
  let response: Response
  try {
    response = await fetch(AI_IMAGE_URL, {
      method: 'POST',
      headers: aiHeaders(),
      body: JSON.stringify({ prompt }),
    })
  } catch {
    throw new Error('连不上 AI 服务（后端没启动或网络不通）')
  }
  const data = (await response.json().catch(() => ({}))) as { success?: boolean; imageUrl?: string; error?: string }
  if (!response.ok || !data.success || typeof data.imageUrl !== 'string') {
    throw new Error(data.error || '图片生成失败，请检查图像模型配置。')
  }
  return data.imageUrl
}

/* ---------------- 任务与会话：绑定卡片，不绑定页面组件 ----------------
 * 网站内切页会卸载详情页组件，所以在途 AI 任务的状态放在模块级注册表里，
 * 结果完成时直接按 card id 写回 study session（localStorage）。
 * 刷新/关浏览器会断掉请求本身，这里不做后端队列。
 */

const listeners = new Set<() => void>()
function emitStudyChange() { listeners.forEach(fn => fn()) }
export function subscribeStudy(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

/** 读最新会话再改再存，避免在途任务用旧快照盖掉用户刚输入的内容。 */
export function updateSession(knowledgeId: string, patch: Partial<StudySession> | ((prev: StudySession) => Partial<StudySession>)): StudySession {
  const prev = loadSession(knowledgeId)
  const next = { ...prev, ...(typeof patch === 'function' ? patch(prev) : patch), knowledgeId }
  saveSession(next)
  emitStudyChange()
  return next
}

interface CardTasks { tokens: Record<string, number>; running: Record<string, number>; errors: Record<string, string> }

export class StudyTaskRegistry {
  private cards = new Map<string, CardTasks>()
  private onChange: () => void
  constructor(onChange: () => void = () => {}) { this.onChange = onChange }
  private card(id: string): CardTasks {
    let c = this.cards.get(id)
    if (!c) { c = { tokens: {}, running: {}, errors: {} }; this.cards.set(id, c) }
    return c
  }
  /** 同卡同类任务正在跑时返回 null（防重复请求）；否则发一个递增令牌。 */
  begin(cardId: string, slot: string): number | null {
    const c = this.card(cardId)
    if (c.running[slot] !== undefined) return null
    const token = (c.tokens[slot] ?? 0) + 1
    c.tokens[slot] = token
    c.running[slot] = token
    delete c.errors[slot]
    this.onChange()
    return token
  }
  isCurrent(cardId: string, slot: string, token: number): boolean {
    const c = this.cards.get(cardId)
    return Boolean(c) && c!.tokens[slot] === token && c!.running[slot] === token
  }
  finish(cardId: string, slot: string, token: number, error = '') {
    const c = this.cards.get(cardId)
    if (!c || c.running[slot] !== token) return // 旧请求不许动新请求的状态
    delete c.running[slot]
    if (error) c.errors[slot] = error; else delete c.errors[slot]
    this.onChange()
  }
  /** 让某类在途任务失效（如重新出题后旧题的仔细学习）：令牌前进，旧结果写不回来。 */
  invalidate(cardId: string, matches: (slot: string) => boolean) {
    const c = this.cards.get(cardId)
    if (!c) return
    for (const slot of Object.keys(c.running)) {
      if (matches(slot)) { c.tokens[slot] = (c.tokens[slot] ?? 0) + 1; delete c.running[slot] }
    }
    this.onChange()
  }
  loadingSlots(cardId: string): string[] { return Object.keys(this.cards.get(cardId)?.running ?? {}) }
  errors(cardId: string): Record<string, string> { return { ...(this.cards.get(cardId)?.errors ?? {}) } }
  clearError(cardId: string, slot: string) {
    const c = this.cards.get(cardId)
    if (c && c.errors[slot]) { delete c.errors[slot]; this.onChange() }
  }
}

export const studyTasks = new StudyTaskRegistry(emitStudyChange)

/** 题目集指纹：题目或答案变了，指纹就变，旧的仔细学习缓存自然对不上。 */
export function quizFingerprint(questions: QuizQuestion[]): string {
  const raw = JSON.stringify(questions.map(q => [q.id, q.question, q.options, q.answer]))
  let hash = 5381
  for (let i = 0; i < raw.length; i++) hash = ((hash << 5) + hash + raw.charCodeAt(i)) >>> 0
  return hash.toString(36)
}
export const deepDiveKey = (questions: QuizQuestion[], questionId: string) => `${quizFingerprint(questions)}:${questionId}`

/** 新卡字段分离：answer 只放结论，解析进 details.explanation（已有 Record 结构，同步协议不变）。 */
export function quizCardFields(q: QuizQuestion): { answer: string; details: Record<string, string> } {
  const explanation = q.explanation.trim()
  return { answer: q.answer.trim(), details: explanation ? { explanation } : {} }
}

/**
 * 交卷合并：只把答了的题送去批改；看不懂/没答的题本地记为未答，
 * 不强迫硬编，也不让空答案进批改接口。分数按全部题目算。
 */
export function combineQuizEvaluation(
  questions: QuizQuestion[],
  answers: Record<string, string>,
  confused: Record<string, boolean>,
  graded: QuizEvaluation | null,
): QuizEvaluation {
  const byId = new Map((graded?.results ?? []).map(r => [r.questionId, r]))
  const results = questions.map(q => {
    const row = byId.get(q.id)
    if (row) return row
    return {
      questionId: q.id,
      isCorrect: false,
      feedback: confused[q.id] ? '这题你标记了看不懂，先点「仔细学这题」把意思弄清。' : '这题没答。看不懂的话点「仔细学这题」。',
      correctAnswer: q.answer,
    }
  })
  const correct = results.filter(r => r.isCorrect).length
  const unanswered = questions.filter(q => !(answers[q.id] ?? '').trim()).length
  return {
    score: questions.length ? Math.round((correct / questions.length) * 100) : 0,
    total: questions.length,
    overall: graded?.overall || (unanswered ? `有 ${unanswered} 道没答，先把看不懂的题仔细学一遍。` : `答对 ${correct} 道，共 ${questions.length} 道。`),
    results,
    weakPoints: graded?.weakPoints ?? [],
  }
}

export async function explainQuizQuestion(item: Knowledge, q: QuizQuestion): Promise<DeepDive> {
  const data = await requestJSON([
    '你是「进步书」的学习教练。学习者连这道题的题目含义都看不懂，请补上缺的那块前置知识，不要考试、不要让他重答。',
    'meaning：用大白话说清这题到底在问什么，一两句。keywords：题目里的关键词/术语逐个解释（最多 5 个，term + meaning，meaning 一句话）。why：为什么要这样做、背后的原因是什么，讲因果，不要只给结论。example：一个具体的小例子。',
    '以原卡片和参考答案/解析为依据，资料不足时直说，不要编造。少用术语，句子短。',
    '只返回 JSON：{"meaning":"","keywords":[{"term":"","meaning":""}],"why":"","example":""}',
    '原卡片：', JSON.stringify(contextOf(item)),
    '题目：', JSON.stringify({ type: q.type, question: q.question, options: q.options, referenceAnswer: q.answer, explanation: q.explanation }),
  ].join('\n'), 'explain') // 复用 explain 额度档位，后端不用改
  const dive: DeepDive = {
    meaning: text(data.meaning),
    keywords: objects(data.keywords).slice(0, 5).map(row => ({ term: text(row.term), meaning: text(row.meaning) })).filter(k => k.term && k.meaning),
    why: text(data.why),
    example: text(data.example),
  }
  if (!dive.meaning && !dive.why) throw new Error('AI 没讲清这题，再试一次。')
  return dive
}
