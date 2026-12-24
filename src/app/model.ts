// 进步本 v2 的共享数据模型与纯函数工具。
// 与 App.tsx 中的旧类型保持结构兼容，方便新旧页面共用同一份 LocalStorage 数据。

export type Rating = 'again' | 'hard' | 'good'

export interface ReviewRecord {
  reviewedAt: string
  rating: Rating
  intervalDays: number
}

export interface Knowledge {
  id: string
  title: string
  type: string
  category: string
  tags: string
  content: string
  question: string
  answer: string
  details?: Record<string, string>
  relatedIds?: string[]
  stage?: 'inbox' | 'organized'
  /** 记忆类：靠快速回忆；理解类：靠讲出来（费曼） */
  kind?: KnowledgeKind
  createdAt: string
  updatedAt?: string
  deletedAt?: string
  repetitions?: number
  intervalDays?: number
  easeFactor?: number
  nextReviewAt?: string
  lastReviewedAt?: string
  reviewHistory?: ReviewRecord[]
  /** 复习时留下的追问与讲解，留在卡片里 */
  notes?: ReviewNote[]
  /** 卡片形态：qa 问答；cloze 填空（含 {{}} 时自动判为 cloze） */
  format?: 'qa' | 'cloze'
  /** 动手做过的「今日小实验」，每张卡最多保留 10 条 */
  labs?: LabRecord[]
}

export type LabResult = 'done' | 'stuck' | 'skipped'

/** AI 对小实验提交内容的评价（结构来自 labs.ts，写在这里避免循环依赖）。 */
export interface LabEvaluationValue {
  verdict: 'pass' | 'partial' | 'fail'
  feedback: string
  missing: string[]
}

export interface LabRecord {
  at: string
  title: string
  result: LabResult
  note?: string
  /** 生成实验时的稳定 id：同一实验只允许追加一条记录，刷新/重开不会重复 */
  labId?: string
  /** 用户提交内容（正文），永久留在卡片里 */
  submission?: string
  /** AI 反馈，永久留在卡片里 */
  evaluation?: LabEvaluationValue
}

export type KnowledgeKind = 'memory' | 'understand'

export const KINDS: { id: KnowledgeKind; label: string; hint: string }[] = [
  { id: 'memory', label: '记忆类', hint: '单词、端口、命令、参数、术语——看到提示能想起答案就行' },
  { id: 'understand', label: '理解类', hint: '原理、机制、为什么——要能用自己的话讲明白' },
]

export interface DiaryEntry {
  id: string
  title: string
  content: string
  mood: string
  createdAt: string
  updatedAt: string
  deletedAt?: string
}

export const SUBJECTS = ['信息安全', '英语', '其他'] as const
export type Subject = (typeof SUBJECTS)[number]

/**
 * 生成 id。手机用局域网 IP（http://192.168.x.x）访问时不是安全上下文，
 * crypto.randomUUID 不存在，所以这里必须有降级实现。
 */
export function newId(): string {
  const cryptoApi = globalThis.crypto as Crypto | undefined
  if (cryptoApi && typeof cryptoApi.randomUUID === 'function') return cryptoApi.randomUUID()

  const random = () => Math.random().toString(36).slice(2, 10)
  return `k-${Date.now().toString(36)}-${random()}${random()}`
}

export function toDate(value?: string): Date | null {
  if (!value) return null
  const date = new Date(value)
  return Number.isFinite(date.getTime()) ? date : null
}

export function dayKey(date: Date): string {
  return `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`
}

/** 今天 / 昨天 / N 天前 / M月D日 */
export function relativeDay(value?: string): string {
  const date = toDate(value)
  if (!date) return ''
  const start = new Date()
  start.setHours(0, 0, 0, 0)
  const target = new Date(date)
  target.setHours(0, 0, 0, 0)
  const diff = Math.round((start.getTime() - target.getTime()) / 86400000)
  if (diff <= 0) return '今天'
  if (diff === 1) return '昨天'
  if (diff < 7) return `${diff} 天前`
  return `${date.getMonth() + 1}月${date.getDate()}日`
}

export function guessSubject(text: string): Subject {
  const raw = text.toLowerCase()
  if (/(英语|单词|语法|雅思|托福|四级|六级|cet|english|vocab|phrase)/.test(raw)) return '英语'
  if (/(信息安全|安全|网络|密码|加密|漏洞|渗透|逆向|病毒|木马|防火墙|ctf|web|pwn|sql|xss|linux|协议|tcp|http|crypto|recon)/.test(raw)) return '信息安全'
  return '其他'
}

export function subjectOf(item: Knowledge): Subject {
  const declared = `${item.category || ''}`.trim()
  if ((SUBJECTS as readonly string[]).includes(declared)) return declared as Subject
  return guessSubject(`${item.category || ''} ${item.type || ''} ${item.title || ''} ${item.tags || ''}`)
}

/**
 * 0–100，用于卡片上的「掌握度」。看连续答对、当前间隔和复习次数；
 * 「忘了」会清零连续答对并扣分，避免连点几次就显示很熟。
 */
export function masteryOf(item: Knowledge): number {
  const reviews = item.reviewHistory ?? []
  if (reviews.length === 0) return 0

  // 从最近一次往前数：good 才算连续答对；hard 不增加也不清零；again 立刻清零
  let streak = 0
  for (let i = reviews.length - 1; i >= 0; i--) {
    const rating = reviews[i].rating
    if (rating === 'good') streak += 1
    else if (rating === 'hard') continue
    else break
  }

  const interval = Math.max(0, item.intervalDays ?? 0)
  const intervalScore = Math.min(35, Math.round(Math.log2(interval + 1) * 12))
  const streakScore = Math.min(45, streak * 9)
  const historyScore = Math.min(10, reviews.length * 2)
  const lastRating = reviews[reviews.length - 1].rating
  const forgotPenalty = lastRating === 'again' ? 20 : 0

  return Math.max(0, Math.min(100, intervalScore + streakScore + historyScore - forgotPenalty))
}

/** 记忆类靠快速回忆，理解类靠讲出来。旧数据没有 kind，这里按内容和科目推断。 */
const UNDERSTAND_HINT = /(为什么|原理|机制|如何|区别|对比|流程|过程|本质|攻击|防御|绕过|漏洞|模型|协议|注入|策略|影响|作用)/
const MEMORY_HINT = /(单词|词汇|音标|释义|例句|搭配|公式|端口|命令|参数|选项|flag|缩写|全称|术语|默认值|版本)/

export function kindOf(item: Knowledge): KnowledgeKind {
  if (item.kind === 'memory' || item.kind === 'understand') return item.kind
  const text = `${item.title} ${item.question} ${item.answer} ${item.type}`
  if (subjectOf(item) === '英语') return 'memory'
  if (UNDERSTAND_HINT.test(text)) return 'understand'
  if (MEMORY_HINT.test(text)) return 'memory'
  return 'understand'
}

/**
 * 批量修改分类或类型：逐张更新 updatedAt，避免同步冲突时另一台设备的旧版本
 * 因为「时间更新」而盖掉这次的修改。不改动同步协议本身。
 */
export function bulkPatchCards(
  cards: Knowledge[],
  ids: string[],
  patch: { category?: string; kind?: KnowledgeKind },
  now: Date = new Date(),
): Knowledge[] {
  const idSet = new Set(ids)
  const updatedAt = now.toISOString()
  return cards.map(item => (idSet.has(item.id) ? { ...item, ...patch, updatedAt } : item))
}

export const SUBJECT_ICON: Record<Subject, string> = {
  信息安全: '🛡️',
  英语: 'Aa',
  其他: '✎',
}

export const SUBJECT_CLASS: Record<Subject, string> = {
  信息安全: 'is-sec',
  英语: 'is-en',
  其他: '',
}

/* ---------------- AI 结构化 ---------------- */

const AI_SETTINGS_KEY = 'progress-ai-settings'

/**
 * 开发时后端在 3001；部署到云服务器后前后端同源，改用相对路径。
 * 这样同一份前端代码在两个环境下都不用改。
 */
function aiBase(): string {
  if (typeof window === 'undefined') return ''
  const host = window.location.hostname
  if (/^(localhost|127\.0\.0\.1|\[::1\]|::1)$/.test(host)) return 'http://localhost:3001'
  // 手机/局域网访问：后端在同一台机器的 3001 端口
  if (/^(192\.168\.\d{1,3}\.\d{1,3}|10\.\d{1,3}\.\d{1,3}\.\d{1,3}|172\.(1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3})$/.test(host)) {
    return `http://${host}:3001`
  }
  return ''
}

export const AI_CHAT_URL = `${aiBase()}/api/ai/chat`
export const AI_IMAGE_URL = `${aiBase()}/api/ai/image`
export const AI_USAGE_URL = `${aiBase()}/api/ai/usage`

/** 线上 AI 的访问码（单独存，避免被旧设置页覆盖）。本地后端不检查它。 */
export const ACCESS_CODE_KEY = 'progress-access-code'

export function readAccessCode(): string {
  try {
    return localStorage.getItem(ACCESS_CODE_KEY)?.trim() ?? ''
  } catch {
    return ''
  }
}

export function aiHeaders(json = true): Record<string, string> {
  const headers: Record<string, string> = {}
  if (json) headers['Content-Type'] = 'application/json'
  // 只在线上（同域名）带访问码；本地 3001 后端的跨域设置不认这个请求头
  const code = aiBase() === '' ? readAccessCode() : ''
  if (code) headers['X-Progress-Code'] = code
  return headers
}

export function readAISettings() {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(AI_SETTINGS_KEY) || '{}')
    const data = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>
    return {
      mode: data.mode === 'manual' ? 'manual' : 'auto',
      provider: data.provider === 'deepseek' ? 'deepseek' : 'qwen',
      allowReserveBudget: data.allowReserveBudget === true,
    }
  } catch {
    return { mode: 'auto', provider: 'qwen', allowReserveBudget: false }
  }
}

/** 带可重试标记的错误：网络抖动和 5xx 才重试，参数错误不重试。 */
function aiError(message: string, retryable: boolean) {
  const error = new Error(message) as Error & { retryable?: boolean }
  error.retryable = retryable
  return error
}

async function requestOnce(prompt: string, taskType: string): Promise<Record<string, unknown>> {
  const settings = readAISettings()

  let response: Response
  try {
    response = await fetch(AI_CHAT_URL, {
      method: 'POST',
      headers: aiHeaders(),
      body: JSON.stringify({
        message: prompt,
        mode: settings.mode,
        provider: settings.provider,
        taskType,
      }),
    })
  } catch {
    throw aiError('连不上 AI 服务（后端没启动或网络不通）', true)
  }

  const data = (await response.json().catch(() => ({}))) as { success?: boolean; reply?: string; error?: string }

  if (!response.ok || !data.success || typeof data.reply !== 'string') {
    if (response.status === 401) throw aiError(data.error || '访问码不对。请到 ⚙ AI 设置里填写访问码。', false)
    // 429 是预算/次数上限，重试没用；504 是超时，重试可能重复扣费
    const retryable = response.status >= 500 && response.status !== 504
    throw aiError(data.error || 'AI 没有响应，请稍后再试。', retryable)
  }

  const cleaned = data.reply.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '')
  const first = cleaned.indexOf('{')
  const last = cleaned.lastIndexOf('}')
  if (first < 0 || last <= first) throw aiError('AI 返回的格式不对，再试一次就好。', true)

  let parsed: unknown
  try {
    parsed = JSON.parse(cleaned.slice(first, last + 1))
  } catch {
    throw aiError('AI 返回的内容没法解析，再试一次就好。', true)
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw aiError('AI 返回的数据结构不对，再试一次就好。', true)
  }
  return parsed as Record<string, unknown>
}

/** 失败自动重试两次（0.8s、1.8s 退避），避免一次网络抖动就让你重讲。 */
export async function requestJSON(prompt: string, taskType: string): Promise<Record<string, unknown>> {
  let lastError: unknown = null

  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      return await requestOnce(prompt, taskType)
    } catch (error) {
      lastError = error
      const retryable = (error as { retryable?: boolean }).retryable === true
      if (!retryable || attempt === 2) break
      await new Promise(resolve => setTimeout(resolve, attempt === 0 ? 800 : 1800))
    }
  }

  const message = lastError instanceof Error ? lastError.message : 'AI 请求失败'
  const retryable = (lastError as { retryable?: boolean })?.retryable === true
  throw new Error(retryable ? `${message}（已自动重试 2 次，还是不行就过会儿再试）` : message)
}

export interface StructuredCard {
  title: string
  subject: Subject
  kind: KnowledgeKind
  question: string
  answer: string
  points: string
  pitfalls: string
}

const str = (value: unknown) => (typeof value === 'string' ? value.trim() : '')

/** 把一段原始笔记交给 AI，切成「问题 / 要点 / 易错 / 一句话」四段。 */
export async function structureNote(text: string): Promise<StructuredCard> {
  const prompt = [
    '把下面这段学习笔记整理成一张复习卡片，只输出 JSON，不要解释、不要代码块标记。',
    '',
    'JSON 结构：',
    '{"title":"不超过20字的标题","subject":"信息安全|英语|其他","kind":"memory|understand","question":"用来主动回忆的一个问题","answer":"答案本身；记忆类要简短直接，理解类是一句话解释","points":"要点，2-4条，每条以 - 开头，用换行分隔","pitfalls":"最容易记错或搞混的地方，没有就写：无"}',
    '',
    'kind 怎么判断（很重要）：',
    '- memory：答案是固定事实，看到一个提示能想起来就够。例如单词释义、端口号、命令参数、缩写全称、公式、默认值。',
    '- understand：答案是因果关系或机制，必须能用自己的话解释。例如为什么能绕过、原理是什么、两种方案的区别。',
    '- 英语单词、语法点、固定搭配一律 memory。',
    '',
    '要求：',
    '1. 忠实于原文，不要编造原文没有的细节；原文没提到的内容就不要写。',
    '2. subject 只能从 信息安全、英语、其他 里选一个。',
    '3. question 要能让人不看原文先自己回答，不要直接包含答案。',
    '4. 记忆类的 answer 要短（一行以内），不要写成一段解释。',
    '5. 全文使用中文（英语单词本身除外）。',
    '',
    '原始笔记：',
    '"""',
    text.slice(0, 6000),
    '"""',
  ].join('\n')

  const data = await requestJSON(prompt, 'structure')
  const subject = str(data.subject)
  const kind = str(data.kind)
  const fallbackTitle = text.split(/\r?\n/).map(line => line.trim()).find(Boolean) || '未命名笔记'

  return {
    title: str(data.title).slice(0, 60) || fallbackTitle.slice(0, 40),
    subject: (SUBJECTS as readonly string[]).includes(subject) ? (subject as Subject) : guessSubject(text),
    kind: kind === 'memory' || kind === 'understand' ? kind : kindOf({
      id: '', title: str(data.title), type: '', category: subject, tags: '',
      content: '', question: str(data.question), answer: str(data.answer), createdAt: '',
    }),
    question: str(data.question) || fallbackTitle.slice(0, 80),
    answer: str(data.answer) || '',
    points: str(data.points) || '',
    pitfalls: str(data.pitfalls) || '',
  }
}


/* ---------------- 单词例句 ---------------- */

const WORD_PATTERN = /^[A-Za-z][A-Za-z'’.-]*(?:\s+[A-Za-z][A-Za-z'’.-]*){0,3}$/

/** 这张卡如果是英语单词卡，返回单词本身；不是返回空串。 */
export function wordOfCard(item: Knowledge): string {
  const fromQuestion = /^([A-Za-z][A-Za-z'’.-]*(?:\s+[A-Za-z][A-Za-z'’.-]*){0,3})\s*(?:是什么意思|的中文意思|怎么读|什么意思)?[？?]?$/
    .exec(item.question.trim())
  const candidates = [fromQuestion?.[1]?.trim() ?? '', item.title.trim()]
  for (const candidate of candidates) {
    if (!candidate || !WORD_PATTERN.test(candidate)) continue
    const looksWord = item.type === '英语单词' || subjectOf(item) === '英语' || /是什么意思|中文意思/.test(item.question)
    if (looksWord) return candidate
  }
  return ''
}

/** 例句存成「英文一句\n中文翻译」，显示时拆开。 */
export function splitWordExample(example: string): { sentence: string; translation: string } {
  const lines = example.split(/\r?\n/).map(line => line.trim()).filter(Boolean)
  if (lines.length === 0) return { sentence: '', translation: '' }
  const translationIndex = lines.findIndex(line => /[一-鿿]/.test(line))
  if (translationIndex <= 0) {
    return { sentence: lines.join(' '), translation: translationIndex === 0 ? lines.join(' ') : '' }
  }
  return {
    sentence: lines.slice(0, translationIndex).join(' '),
    translation: lines.slice(translationIndex).join(' '),
  }
}

/** 把例句里单词的词形（ranges / ranged / ranging）切出来高亮。 */
export function highlightWord(sentence: string, word: string): { text: string; hit: boolean }[] {
  const base = word.trim().split(/\s+/)[0]?.replace(/[^A-Za-z'-]/g, '') ?? ''
  if (!base) return [{ text: sentence, hit: false }]
  const escaped = base.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const pattern = new RegExp(`\\b${escaped}(?:e?s|e?d|ing|ly)?\\b`, 'gi')
  const parts: { text: string; hit: boolean }[] = []
  let last = 0
  for (const match of sentence.matchAll(pattern)) {
    const index = match.index ?? 0
    if (index > last) parts.push({ text: sentence.slice(last, index), hit: false })
    parts.push({ text: match[0], hit: true })
    last = index + match[0].length
  }
  if (last < sentence.length) parts.push({ text: sentence.slice(last), hit: false })
  return parts.length > 0 ? parts : [{ text: sentence, hit: false }]
}

/** 答题前显示例句时把目标词挖空，只给语境不剧透。 */
export function blankWordInExample(sentence: string, word: string): string {
  return highlightWord(sentence, word).map(part => (part.hit ? '____' : part.text)).join('')
}

/** 从系统语音里挑最清晰的美式英文语音；没有英文语音返回 null，绝不拿中文语音读英文。 */
export function pickEnglishVoice<T extends { name: string; lang: string }>(voices: T[]): T | null {
  const english = voices.filter(v => v.lang.toLowerCase().startsWith('en'))
  if (english.length === 0) return null
  const score = (v: T) => {
    const name = v.name.toLowerCase()
    let value = 0
    if (v.lang.toLowerCase() === 'en-us') value += 40
    if (name.includes('google us english')) value += 50
    if (name.includes('samantha') || name.includes('aria') || name.includes('jenny') || name.includes('zira')) value += 30
    if (name.includes('natural') || name.includes('neural') || name.includes('premium') || name.includes('enhanced')) value += 20
    if (name.includes('compact') || name.includes('eloquence')) value -= 20
    return value
  }
  return [...english].sort((a, b) => score(b) - score(a))[0]
}

/** 读英文句子：浏览器语音，挑美式语音、放慢一点。 */
export function speakEnglish(text: string) {
  try {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return
    const speak = () => {
      window.speechSynthesis.cancel()
      const utterance = new SpeechSynthesisUtterance(text)
      utterance.lang = 'en-US'
      utterance.rate = 0.85
      utterance.pitch = 1
      const voice = pickEnglishVoice(window.speechSynthesis.getVoices())
      if (voice) utterance.voice = voice
      window.speechSynthesis.speak(utterance)
    }
    if (window.speechSynthesis.getVoices().length === 0) {
      window.speechSynthesis.addEventListener('voiceschanged', speak, { once: true })
      window.setTimeout(speak, 350)
    } else {
      speak()
    }
  } catch { /* 设备不支持语音时静默，不挡复习 */ }
}

/**
 * 读单词：优先有道词典的美式真人发音音频（只把单词本身发过去查发音），
 * 加载失败再退回浏览器语音。浏览器自带语音在很多安卓机上含糊不清。
 */
export function speakWord(word: string) {
  const clean = word.trim()
  if (!clean) return
  try {
    const audio = new Audio(`https://dict.youdao.com/dictvoice?audio=${encodeURIComponent(clean)}&type=2`)
    audio.play().catch(() => speakEnglish(clean))
    audio.addEventListener('error', () => speakEnglish(clean), { once: true })
  } catch {
    speakEnglish(clean)
  }
}

export interface WordExampleFields {
  phonetic: string
  partOfSpeech: string
  example: string
  collocations: string
  /** 记法：词根词缀或联想，一句话 */
  mnemonic: string
}

/** 给一个单词配例句：一次 AI 调用，生成后存回卡片 details，以后直接显示不再花钱。 */
export async function generateWordExample(word: string, meaning: string): Promise<WordExampleFields> {
  const prompt = [
    `给英语单词「${word}」配一个例句，只输出 JSON，不要解释、不要代码块标记。`,
    meaning ? `卡片上记的释义是：${meaning}。例句要贴这个意思，不要换成别的义项。` : '',
    'JSON 结构：{"phonetic":"音标，如 /reɪndʒ/","partOfSpeech":"词性，如 n. / v.","example":"一句简单自然的英文例句，12 个词以内，包含这个单词的常用词形","translation":"例句的中文翻译","collocations":"2-3 个常见搭配，逗号隔开","mnemonic":"记法一句话：优先词根词缀拆解，如 ex-（出）+ haust（抽）→ 被抽干了；拆不了就给一个好记的联想"}',
    '例句用简单词汇，适合中国大学生看懂；释义里提到专业场景（如 hashcat、端口、报错）时例句就贴那个场景，否则用日常场景。不要用生僻词，不要写长难句。',
  ].filter(Boolean).join('\n')
  const data = await requestJSON(prompt, 'word-example')
  const sentence = str(data.example)
  const translation = str(data.translation)
  if (!sentence) throw new Error('AI 没给出例句，再试一次就好。')
  return {
    phonetic: str(data.phonetic),
    partOfSpeech: str(data.partOfSpeech),
    example: translation ? `${sentence}\n${translation}` : sentence,
    collocations: str(data.collocations),
    mnemonic: str(data.mnemonic),
  }
}

/* ---------------- 复习调度 ---------------- */

function addMinutes(date: Date, minutes: number) {
  return new Date(date.getTime() + minutes * 60000).toISOString()
}

function addDays(date: Date, days: number) {
  return new Date(date.getTime() + days * 86400000).toISOString()
}

/**
 * 记忆类忘得快，间隔压短、复习更密；理解类可以拉长。
 * again = 再来一次的分钟数；hard = 卡住时推迟的天数；good = 头两次的间隔天数。
 */
const SCHEDULE = {
  memory: { againMinutes: 5, hardDays: 0.5, firstGood: 2, secondGood: 5 },
  understand: { againMinutes: 10, hardDays: 1, firstGood: 3, secondGood: 6 },
}

/**
 * 间隔重复调度：
 * - again（忘了）：几分钟后再看，ease −0.2（不低于 1.3），连续答对清零
 * - hard（有点难）：原间隔 × 1.2，至少 1 天；不再把成熟卡片打回起点
 * - good：首次/第二次用起步间隔，之后间隔 × ease；ease +0.05（上限 2.8）
 * 间隔加 ±10% 随机抖动，避免批量导入的单词全挤在同一天到期。
 */
export function applyRating(item: Knowledge, rating: Rating, now = new Date(), random: () => number = Math.random): Knowledge {
  const plan = SCHEDULE[kindOf(item)]
  const repetitions = item.repetitions ?? 0
  const oldEase = item.easeFactor ?? 2
  const previousInterval = item.intervalDays ?? 0

  let nextInterval = previousInterval
  let nextRepetitions = repetitions
  let nextEase = oldEase
  let nextReviewAt = ''

  if (rating === 'again') {
    nextInterval = plan.againMinutes / 1440
    nextRepetitions = 0
    nextEase = Math.max(1.3, oldEase - 0.2)
    nextReviewAt = addMinutes(now, plan.againMinutes)
  } else if (rating === 'hard') {
    const base = previousInterval > 0 ? previousInterval : plan.hardDays
    nextInterval = Math.max(1, Math.round(base * 1.2 * (0.9 + random() * 0.2) * 100) / 100)
    nextRepetitions = Math.max(1, repetitions)
    nextEase = Math.max(1.3, oldEase - 0.15)
    nextReviewAt = addDays(now, nextInterval)
  } else {
    if (repetitions === 0) nextInterval = plan.firstGood
    else if (repetitions === 1) nextInterval = plan.secondGood
    else nextInterval = Math.max(1, Math.round((previousInterval || plan.secondGood) * oldEase))
    nextInterval = Math.max(1, Math.round(nextInterval * (0.9 + random() * 0.2) * 100) / 100)
    nextRepetitions = repetitions + 1
    nextEase = Math.min(2.8, oldEase + 0.05)
    nextReviewAt = addDays(now, nextInterval)
  }

  return {
    ...item,
    repetitions: nextRepetitions,
    intervalDays: nextInterval,
    easeFactor: nextEase,
    lastReviewedAt: now.toISOString(),
    nextReviewAt,
    reviewHistory: [
      ...(item.reviewHistory ?? []),
      { reviewedAt: now.toISOString(), rating, intervalDays: nextInterval },
    ],
  }
}

/* ---------------- 费曼验收 ---------------- */

export interface FeynmanCheck {
  verdict: 'solid' | 'partial' | 'weak'
  summary: string
  missed: string[]
  wrong: string[]
  question: string
  /** 针对追问的简明讲解：不让 AI 只提问不给答案 */
  answer: string
}

/** 一次复习里值得留下的对话：追问、我的回答、AI 的讲解。 */
export interface ReviewNote {
  at: string
  verdict: FeynmanCheck['verdict']
  followUp: string
  myAnswer: string
  explanation: string
}

const asStringList = (value: unknown): string[] =>
  Array.isArray(value)
    ? value.filter((x): x is string => typeof x === 'string' && x.trim().length > 0).map(x => x.trim()).slice(0, 4)
    : []

/** 让 AI 当听讲人：只挑「漏了 / 说错了」，不评价态度。 */
export async function checkExplanation(input: {
  question: string
  explanation: string
  reference: string
  points: string
  pitfalls: string
}): Promise<FeynmanCheck> {
  const prompt = [
    '你在听一个学生复述知识点。你的任务不是夸奖，而是找出他没讲清、讲错、漏掉的地方，只输出 JSON。',
    '',
    'JSON 结构：',
    '{"verdict":"solid|partial|weak","summary":"一句话总评，指出最关键的差距","missed":["漏掉的关键点，最多3条"],"wrong":["说错或说反的地方，没有就空数组"],"question":"追问一个问题，检验他是不是真懂","answer":"两三句话把这个追问讲明白，像给同学讲，不要只给结论"}',
    '',
    '判断标准：',
    '- solid：核心机制说清楚，且没有错误陈述。',
    '- partial：主干对，但漏了关键因果关系或条件。',
    '- weak：只是复述术语，没有解释「为什么」，或有明显错误。',
    '',
    '要求：',
    '1. 只依据下面给出的参考内容判断，不要把参考之外的细节当成他没说。',
    '2. missed 和 wrong 要具体，指出是哪一步；不要写「不够深入」这种空话。',
    '3. 学生用自己的话讲、用类比都可以，不要求术语一致。',
    '4. question 只能问一个，且要能从他刚才的解释里发现漏洞；没有追问就返回空字符串。',
    '5. answer 必须是能独立看懂的解释：先回答问题，再说为什么，最后给个例子或对比。',
    '',
    `【知识点问题】${input.question}`,
    `【参考：一句话解释】${input.reference}`,
    input.points ? `【参考：要点】${input.points}` : '',
    input.pitfalls ? `【参考：易错处】${input.pitfalls}` : '',
    '',
    '【学生的解释】',
    '"""',
    input.explanation.slice(0, 3000),
    '"""',
  ]
    .filter(Boolean)
    .join('\n')

  const data = await requestJSON(prompt, 'feynman-review')
  const verdict = data.verdict === 'solid' || data.verdict === 'weak' ? data.verdict : 'partial'

  return {
    verdict,
    summary: str(data.summary) || '再讲一遍，把因果说完整。',
    missed: asStringList(data.missed),
    wrong: asStringList(data.wrong),
    question: str(data.question),
    answer: str(data.answer),
  }
}

/** 回答 AI 的追问后，再判一次；重点看他有没有正面答上，而不是背没背对。 */
export async function checkFollowUp(input: {
  question: string
  reference: string
  points: string
  pitfalls: string
  firstExplanation: string
  followUp: string
  answer: string
}): Promise<FeynmanCheck> {
  const prompt = [
    '你在听学生复述知识点。上一轮你已经指出漏洞并追问了一个问题，现在学生在回答它。只输出 JSON。',
    '',
    'JSON 结构：',
    '{"verdict":"solid|partial|weak","summary":"一句话判断他这次补上了没有","missed":["还没说清的地方，最多2条"],"wrong":["说错的地方，没有就空数组"],"question":"还有必要就再追问一句；已经讲清楚就返回空字符串","answer":"把上一轮那个追问问讲明白：正确答案是什么、为什么、举个例子"}',
    '',
    '判断标准：',
    '- 重点看他有没有正面回答追问，而不是有没有背出参考原文。',
    '- solid：正面回答了追问，且没有错误陈述。',
    '- partial：答到一半，或者答对了另一件事。',
    '- weak：绕开了追问，或者仍有明显错误。',
    '',
    '注意：answer 不管他答得对不对都要写，学生需要看到正确答案本身。',
    `【原问题】${input.question}`,
    `【参考：一句话解释】${input.reference}`,
    input.points ? `【参考：要点】${input.points}` : '',
    input.pitfalls ? `【参考：易错处】${input.pitfalls}` : '',
    '【学生第一轮的解释】',
    input.firstExplanation.slice(0, 1500),
    `【你上一轮的追问】${input.followUp}`,
    '【学生这次的回答】',
    input.answer.slice(0, 1500),
  ]
    .filter(Boolean)
    .join('\n')

  const data = await requestJSON(prompt, 'feynman-followup')
  const verdict = data.verdict === 'solid' || data.verdict === 'weak' ? data.verdict : 'partial'

  return {
    verdict,
    summary: str(data.summary) || '这次回答没接上问题。',
    missed: asStringList(data.missed),
    wrong: asStringList(data.wrong),
    question: str(data.question),
    answer: str(data.answer),
  }
}

/* ---------------- AI 成长回顾（进步书） ---------------- */

export interface GrowthReview {
  overview: string
  mindsetChanges: string[]
  knowledgeGrowth: string[]
  recurringPatterns: string[]
  suggestions: string[]
  evidence: { date: string; source: string; title: string; insight: string }[]
  /** 生成时间（ISO） */
  generatedAt: string
  /** 回顾范围：天数或 all */
  period: string
}

/** 只把用户这段时间的真实记录交给 AI，让它找变化、规律和下一步。 */
export async function generateGrowthReview(input: {
  diary: DiaryEntry[]
  knowledge: Knowledge[]
  period: string
  milestones: string[]
}): Promise<GrowthReview> {
  const cutoff = input.period === 'all' ? 0 : Date.now() - Number(input.period) * 86400000
  const inRange = (value: string) => {
    const date = toDate(value)
    return date ? date.getTime() >= cutoff : input.period === 'all'
  }
  const byNewest = <T extends { createdAt: string }>(a: T, b: T) =>
    (toDate(b.createdAt)?.getTime() ?? 0) - (toDate(a.createdAt)?.getTime() ?? 0)

  const diarySource = input.diary
    .filter(entry => inRange(entry.createdAt))
    .sort(byNewest)
    .slice(0, 12)
    .map(entry => ({
      date: toDate(entry.createdAt)?.toLocaleDateString('zh-CN') ?? entry.createdAt,
      title: entry.title,
      content: entry.content.slice(0, 400),
    }))
  const knowledgeSource = input.knowledge
    .filter(item => item.stage !== 'inbox' && inRange(item.createdAt))
    .sort(byNewest)
    .slice(0, 15)
    .map(item => ({
      date: toDate(item.createdAt)?.toLocaleDateString('zh-CN') ?? item.createdAt,
      title: item.title,
      subject: item.category,
      reviews: item.reviewHistory?.length ?? 0,
      answer: (item.answer || item.content).slice(0, 200),
    }))

  if (!diarySource.length && !knowledgeSource.length) {
    throw new Error('这段时间里还没有心事或知识卡片，先记几条再来回顾。')
  }

  const prompt = [
    '你是「进步书」的个人成长回顾助手。只根据下面提供的真实记录分析，不要编造用户的经历、动机或性格。',
    '找出：思想上的变化、知识上的积累、反复出现的关注点或行为，并给出具体可执行的下一步。不要空泛夸奖，不要做心理诊断。',
    '每个观察都要能在记录里找到依据；依据不足就直说无法判断。把事实、谨慎推测和建议分开。全文中文。',
    '只输出 JSON，不要 Markdown，结构：',
    '{"overview":"两三句话的总览","mindsetChanges":["思想变化，带时间或依据"],"knowledgeGrowth":["知识学习上的变化"],"recurringPatterns":["反复出现的主题或行为"],"suggestions":["具体的下一步，最多3条"],"evidence":[{"date":"日期","source":"心事或知识","title":"记录标题","insight":"这条记录说明了什么"}]}',
    '',
    `已达成的里程碑：${JSON.stringify(input.milestones)}`,
    '心事（用户主动提交本次回顾）：',
    JSON.stringify(diarySource),
    '知识卡片：',
    JSON.stringify(knowledgeSource),
  ].join('\n')

  const data = await requestJSON(prompt, 'growthReview')
  const list = (value: unknown) =>
    Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string' && v.trim() !== '') : []
  const evidence = Array.isArray(data.evidence)
    ? data.evidence
        .filter((row): row is Record<string, unknown> => Boolean(row) && typeof row === 'object')
        .map(row => ({ date: str(row.date), source: str(row.source), title: str(row.title), insight: str(row.insight) }))
    : []

  return {
    overview: str(data.overview) || '这段时间的记录还不够多，暂时看不出明确的变化。',
    mindsetChanges: list(data.mindsetChanges),
    knowledgeGrowth: list(data.knowledgeGrowth),
    recurringPatterns: list(data.recurringPatterns),
    suggestions: list(data.suggestions),
    evidence,
    generatedAt: new Date().toISOString(),
    period: input.period,
  }
}
