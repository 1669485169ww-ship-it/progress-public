
import { useEffect, useMemo, useRef, useState } from 'react'
import './App.css'
import './app/theme.css'
import Shell from './app/Shell'
import TodayPage from './app/TodayPage'
import LibraryPage from './app/LibraryPage'
import HeartPage from './app/HeartPage'
import ReviewPage from './app/ReviewPage'
import DetailPage from './app/DetailPage'
import ProgressPage from './app/ProgressPage'
import ImportWordsSheet from './app/ImportWordsSheet'
import CaptureSheet from './app/CaptureSheet'
import StudyPanel from './app/StudyPanel'
import LabSheet from './app/LabSheet'
import ExamSettings from './app/ExamSettings'
import { ACCESS_CODE_KEY, AI_CHAT_URL, AI_IMAGE_URL, AI_USAGE_URL, aiHeaders, readAccessCode } from './app/model'
import type { CardPatch } from './app/DetailPage'
import type { StructuredCard } from './app/model'
import type { LabRecord, ReviewNote } from './app/model'
import { applyRating, bulkPatchCards, newId, structureNote } from './app/model'
import { describeSync, hasLocalChanges, syncNow, checkRemoteRev, DATA_DIRTY_EVENT } from './app/sync'
import type { SyncState } from './app/sync'
import { readDailyLimits, readExams, readShowExampleBeforeAnswer, readTheme, sameJsonValue, saveDailyLimits, saveExams, saveShowExampleBeforeAnswer, saveTheme } from './app/localUi'
import type { DailyReviewLimits, Exam } from './app/exam'
import { activeExam, buildReviewQueues, daysUntilExam } from './app/exam'
import { formatOfFields } from './app/richText'
import { appendLabRecords } from './app/labs'
import { DiaryTitleQueue } from './app/diaryTitles'
import type { ProgressTheme } from './app/localUi'

type Rating = 'again' | 'hard' | 'good'

type ReviewRecord = {
  reviewedAt: string
  rating: Rating
  intervalDays: number
}

type TemplateField = {
  key: string
  label: string
  placeholder: string
  multiline?: boolean
}

type Knowledge = {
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
  kind?: 'memory' | 'understand'
  createdAt: string
  updatedAt?: string
  deletedAt?: string
  repetitions?: number
  intervalDays?: number
  easeFactor?: number
  nextReviewAt?: string
  lastReviewedAt?: string
  reviewHistory?: ReviewRecord[]
  notes?: ReviewNote[]
  format?: 'qa' | 'cloze'
  labs?: LabRecord[]
}

type GraphNode = Knowledge & {
  x: number
  y: number
}

type AIStudyMode = 'explain' | 'expand' | 'quiz' | 'related'

type AIStudyQuestion = {
  id: string
  type: string
  question: string
  options: string[]
  answer: string
  explanation: string
}

type AIStudyResult =
  | {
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
  | { kind: 'expand'; items: { title: string; level: string; reason: string; content: string; teachBackQuestion: string }[] }
  | { kind: 'quiz'; questions: AIStudyQuestion[] }
  | { kind: 'related'; items: { knowledgeId: string; title: string; reason: string; teachBackQuestion: string }[] }

type AIFeynmanFeedback = {
  overall: string
  strengths: string[]
  gaps: string[]
  correctedExplanation: string
  nextQuestion: string
}

type AIFeynmanTurn = {
  answer: string
  feedback: AIFeynmanFeedback
}

type AIStudySession = {
  knowledgeId: string
  result: AIStudyResult | null
  error: string
  questionCount: string
  userAnswers: Record<string, string>
  quizEvaluation: AIQuizEvaluation | null
  teachBack: string
  teachBackRound: number
  teachBackHistory: AIFeynmanTurn[]
  teachBackFeedback: AIFeynmanFeedback | null
  imageUrl: string
  imageError: string
  updatedAt: string
}


type DiaryEntry = {
  id: string
  title: string
  content: string
  mood: string
  createdAt: string
  updatedAt: string
  deletedAt?: string
}

type AIGrowthReview = {
  overview: string
  mindsetChanges: string[]
  knowledgeGrowth: string[]
  recurringPatterns: string[]
  suggestions: string[]
  evidence: { date: string; source: string; title: string; insight: string }[]
}

type AIQuizEvaluation = {
  score: number
  total: number
  overall: string
  results: { questionId: string; isCorrect: boolean; feedback: string; correctAnswer: string }[]
  weakPoints: string[]
}

// 地址随环境自动切换：本地用 3001 端口的后端，线上用同域名的 Netlify 函数
const AI_API_URL = AI_CHAT_URL
const AI_IMAGE_API_URL = AI_IMAGE_URL
const AI_USAGE_API_URL = AI_USAGE_URL
const AI_SETTINGS_KEY = 'progress-ai-settings'

type AISettings = { mode: 'auto' | 'manual'; provider: 'qwen' | 'deepseek'; allowReserveBudget: boolean }
type AIUsageSummary = {
  month: string; estimatedCostCny: number; remainingCny: number; inputTokens: number; outputTokens: number;
  totalTokens: number; calls: number; todayCalls: number; imageCalls: number; imageLimit: number;
  dailyCallLimit: number; monthlyCallLimit: number; softBudgetCny: number; pauseBudgetCny: number;
  monthlyBudgetCny: number; overSoftBudget: boolean; pausedAtReserve: boolean; hardStopped: boolean;
  providerCosts: { provider: string; costCny: number }[]; featureCosts: { feature: string; costCny: number }[];
}
type AIUsageResponse = {
  success: boolean; usage: AIUsageSummary;
  providers: { qwen: { available: boolean; model: string }; deepseek: { available: boolean; model: string } };
  pricingNote?: string;
}

function getInitialAISettings(): AISettings {
  try {
    const value = JSON.parse(localStorage.getItem(AI_SETTINGS_KEY) || '{}')
    return {
      mode: value.mode === 'manual' ? 'manual' : 'auto',
      provider: value.provider === 'deepseek' ? 'deepseek' : 'qwen',
      allowReserveBudget: value.allowReserveBudget === true,
    }
  } catch {
    return { mode: 'auto', provider: 'qwen', allowReserveBudget: false }
  }
}

async function requestProgressAI(prompt: string, taskType = 'general'): Promise<Record<string, unknown>> {
  const settings = getInitialAISettings()
  const response = await fetch(AI_API_URL, {
    method: 'POST',
    headers: aiHeaders(),
    body: JSON.stringify({
      message: prompt,
      mode: settings.mode,
      provider: settings.provider,
      taskType,
      allowReserveBudget: settings.allowReserveBudget,
    }),
  })
  const data = await response.json() as { success?: boolean; reply?: string; error?: string }
  if (!response.ok || !data.success || typeof data.reply !== 'string') {
    throw new Error(data.error || 'AI 请求失败，请检查后端服务。')
  }
  const cleaned = data.reply.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '')
  const firstBrace = cleaned.indexOf('{')
  const lastBrace = cleaned.lastIndexOf('}')
  if (firstBrace < 0 || lastBrace <= firstBrace) throw new Error('AI 返回内容格式不正确，请重新尝试。')
  const parsed: unknown = JSON.parse(cleaned.slice(firstBrace, lastBrace + 1))
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('AI 返回的数据结构不正确，请重新尝试。')
  return parsed as Record<string, unknown>
}

const STORAGE_KEY = 'progress-knowledge'
const KNOWLEDGE_BACKUP_KEY = 'progress-knowledge-backup'
const AI_STUDY_SESSIONS_STORAGE_KEY = 'progress-ai-study-sessions'

function getInitialAIStudySessions(): Record<string, AIStudySession> {
  try {
    const saved = JSON.parse(localStorage.getItem(AI_STUDY_SESSIONS_STORAGE_KEY) || '{}')
    return saved && typeof saved === 'object' && !Array.isArray(saved) ? saved as Record<string, AIStudySession> : {}
  } catch {
    return {}
  }
}


const DIARY_STORAGE_KEY = 'progress-diary'
const DIARY_BACKUP_KEY = 'progress-diary-backup'

function getInitialDiary(): DiaryEntry[] {
  const raw = localStorage.getItem(DIARY_STORAGE_KEY)
  if (raw == null) return []
  try {
    const saved = JSON.parse(raw)
    if (!Array.isArray(saved)) throw new Error('diary is not an array')
    // 缺字段的条目不静默丢弃：能补的补上，实在不是对象的才跳过
    return saved
      .filter((entry): entry is Record<string, unknown> => Boolean(entry) && typeof entry === 'object')
      .map(entry => ({
        ...(entry as object),
        id: typeof entry.id === 'string' && entry.id ? entry.id : newId(),
        content: typeof entry.content === 'string' ? entry.content : '',
        createdAt: typeof entry.createdAt === 'string' ? entry.createdAt : new Date().toISOString(),
      })) as DiaryEntry[]
  } catch (error) {
    // 解析失败：原始内容另存一份，绝不用空数组覆盖它
    console.error('读取心事失败，原始内容已另存到 progress-diary-backup', error)
    try {
      localStorage.setItem(DIARY_BACKUP_KEY, raw)
    } catch {
      /* 存储满了至少保留备份键的旧值 */
    }
    return []
  }
}

const templates: Record<string, TemplateField[]> = {
  英语单词: [
    { key: 'phonetic', label: '音标', placeholder: '例如：/ˈæbstrækt/' },
    { key: 'partOfSpeech', label: '词性', placeholder: '例如：n. / v. / adj.' },
    { key: 'meaning', label: '中文释义', placeholder: '填写单词的核心含义', multiline: true },
    { key: 'example', label: '例句', placeholder: '填写英文例句及中文翻译', multiline: true },
    { key: 'collocations', label: '常见搭配', placeholder: '例如：make a decision, decision-making', multiline: true },
    { key: 'confusingWords', label: '易混词', placeholder: '记录拼写或含义容易混淆的单词', multiline: true },
  ],
  专业知识: [
    { key: 'definition', label: '核心定义', placeholder: '这个知识是什么？', multiline: true },
    { key: 'principle', label: '基本原理', placeholder: '它是如何工作的？', multiline: true },
    { key: 'components', label: '组成部分', placeholder: '由哪些部分组成？', multiline: true },
    { key: 'function', label: '主要作用', placeholder: '它有什么作用？', multiline: true },
    { key: 'application', label: '应用场景', placeholder: '在什么情况下会用到？', multiline: true },
  ],
  概念定义: [
    { key: 'definition', label: '概念定义', placeholder: '用自己的话解释这个概念', multiline: true },
    { key: 'keyPoints', label: '关键要点', placeholder: '这个概念最重要的内容是什么？', multiline: true },
    { key: 'example', label: '举例说明', placeholder: '用一个例子帮助理解', multiline: true },
  ],
  原理机制: [
    { key: 'principle', label: '运行原理', placeholder: '它背后的基本原理是什么？', multiline: true },
    { key: 'process', label: '具体过程', placeholder: '按照什么步骤运行？', multiline: true },
    { key: 'causeEffect', label: '因果关系', placeholder: '什么因素会导致什么结果？', multiline: true },
    { key: 'application', label: '实际应用', placeholder: '这个机制可以应用在哪里？', multiline: true },
  ],
  错题经验: [
    { key: 'questionText', label: '题目内容', placeholder: '记录原题或题目关键信息', multiline: true },
    { key: 'wrongReason', label: '错误原因', placeholder: '我是为什么做错的？', multiline: true },
    { key: 'correctApproach', label: '正确思路', placeholder: '正确的解题方法是什么？', multiline: true },
    { key: 'lesson', label: '经验总结', placeholder: '下次遇到类似问题应该注意什么？', multiline: true },
  ],
  阅读笔记: [
    { key: 'source', label: '阅读来源', placeholder: '书名、文章名称或作者' },
    { key: 'coreViewpoints', label: '核心观点', placeholder: '作者主要表达了什么？', multiline: true },
    { key: 'personalThoughts', label: '个人理解', placeholder: '你自己的思考和感受是什么？', multiline: true },
    { key: 'importantContent', label: '值得记录的内容', placeholder: '摘录或整理重要内容', multiline: true },
  ],
  自定义知识: [],
}

function getTemplateFields(type: string): TemplateField[] {
  return templates[type] ?? []
}

function formatDate(value?: string) {
  if (!value) return '尚未安排'
  return new Date(value).toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  })
}

function getInitialKnowledge(): Knowledge[] {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]')
    if (!Array.isArray(saved)) return []

    return saved.filter((item: Knowledge) => !item.deletedAt || !Number.isFinite(Date.parse(item.deletedAt)) || Date.now() - Date.parse(item.deletedAt) < 90 * 24 * 60 * 60 * 1000).map((item: Knowledge) => ({
      ...item,
      details: item.details ?? {},
      relatedIds: item.relatedIds ?? [],
      format: item.format ?? formatOfFields(item.question, item.content),
      stage: item.stage ?? 'organized',
      repetitions: item.repetitions ?? 0,
      intervalDays: item.intervalDays ?? 0,
      easeFactor: item.easeFactor ?? 2,
      nextReviewAt:
        item.nextReviewAt ??
        (item.question && item.answer ? new Date().toISOString() : ''),
      reviewHistory: item.reviewHistory ?? [],
    }))
  } catch {
    return []
  }
}

function App() {
  const [page, setPage] = useState('home')
  const [theme, setTheme] = useState<ProgressTheme>(readTheme)
  const [knowledge, setKnowledge] = useState<Knowledge[]>(getInitialKnowledge)

  const [form, setForm] = useState({
    title: '',
    type: '专业知识',
    category: '',
    tags: '',
    content: '',
    question: '',
    answer: '',
    details: {} as Record<string, string>,
  })

  const [quickContent, setQuickContent] = useState('')
  const [homeCaptureSaved, setHomeCaptureSaved] = useState(false)
  const [addMode, setAddMode] = useState<'quick' | 'full'>('quick')
  const [editingInboxId, setEditingInboxId] = useState<string | null>(null)
  const [search, setSearch] = useState('')
  const [selected, setSelected] = useState<Knowledge | null>(null)
  const [showAnswer, setShowAnswer] = useState(false)
  const [aiLoading, setAiLoading] = useState(false)
  const [aiError, setAiError] = useState('')
  const [aiStudyLoading, setAiStudyLoading] = useState<AIStudyMode | null>(null)
  const [aiStudyKnowledgeId, setAiStudyKnowledgeId] = useState<string | null>(null)
  const activeAIKnowledgeIdRef = useRef<string | null>(null)
  const [aiStudyError, setAiStudyError] = useState('')
  const [aiStudyResult, setAiStudyResult] = useState<AIStudyResult | null>(null)
  const [aiStudySessions, setAiStudySessions] = useState<Record<string, AIStudySession>>(getInitialAIStudySessions)
  const [aiQuestionCount, setAiQuestionCount] = useState('5')
  const [aiUserAnswers, setAiUserAnswers] = useState<Record<string, string>>({})
  const [aiQuizGrading, setAiQuizGrading] = useState(false)
  const [aiQuizEvaluation, setAiQuizEvaluation] = useState<AIQuizEvaluation | null>(null)
  const [aiTeachBack, setAiTeachBack] = useState('')
  const [aiTeachBackRound, setAiTeachBackRound] = useState(0)
  const [aiTeachBackHistory, setAiTeachBackHistory] = useState<AIFeynmanTurn[]>([])
  const [aiTeachBackLoading, setAiTeachBackLoading] = useState(false)
  const [aiTeachBackFeedback, setAiTeachBackFeedback] = useState<AIFeynmanFeedback | null>(null)
  const [aiImageUrl, setAiImageUrl] = useState('')
  const [aiImageLoading, setAiImageLoading] = useState(false)
  const [aiImageError, setAiImageError] = useState('')
  const [diaryEntries, setDiaryEntries] = useState<DiaryEntry[]>(getInitialDiary)
  // 软删除：带 deletedAt 的记录仍留在数据里（防止另一台设备把它"复活"），界面只显示没删除的
  const liveKnowledge = useMemo(() => knowledge.filter(item => !item.deletedAt), [knowledge])
  const liveDiary = useMemo(() => diaryEntries.filter(entry => !entry.deletedAt), [diaryEntries])
  // 考试与今日小实验都是本机状态；考试只存本机，不进同步
  const [exams, setExams] = useState<Exam[]>(readExams)
  const [dailyLimits, setDailyLimits] = useState<DailyReviewLimits>(readDailyLimits)
  const updateDailyLimits = (next: DailyReviewLimits) => {
    setDailyLimits(next)
    saveDailyLimits(next)
  }
  const [showExampleBeforeAnswer, setShowExampleBeforeAnswer] = useState<boolean>(readShowExampleBeforeAnswer)
  const updateShowExampleBeforeAnswer = (value: boolean) => {
    setShowExampleBeforeAnswer(value)
    saveShowExampleBeforeAnswer(value)
  }
  const [labOpen, setLabOpen] = useState(false)
  const [labSeedId, setLabSeedId] = useState<string | null>(null)
  const [progressTab, setProgressTab] = useState<'journal' | 'knowledge' | 'milestones' | 'review'>('journal')
  const [diaryTitle, setDiaryTitle] = useState('')
  const [diaryContent, setDiaryContent] = useState('')
  const [diaryMood, setDiaryMood] = useState('平静')
  const [diarySearch, setDiarySearch] = useState('')
  const [editingDiaryId, setEditingDiaryId] = useState<string | null>(null)
  const [growthReviewPeriod, setGrowthReviewPeriod] = useState('30')
  const [growthReviewLoading, setGrowthReviewLoading] = useState(false)
  const [growthReviewError, setGrowthReviewError] = useState('')
  const [growthReviewResult, setGrowthReviewResult] = useState<AIGrowthReview | null>(null)
  const [aiSettings, setAiSettings] = useState<AISettings>(getInitialAISettings)
  const [aiUsage, setAiUsage] = useState<AIUsageResponse | null>(null)
  const [aiUsageLoading, setAiUsageLoading] = useState(false)
  const [aiUsageError, setAiUsageError] = useState('')
  const [accessCode, setAccessCode] = useState(readAccessCode)

  useEffect(() => {
    if (accessCode.trim()) localStorage.setItem(ACCESS_CODE_KEY, accessCode.trim())
    else localStorage.removeItem(ACCESS_CODE_KEY)
  }, [accessCode])

  // 数据同步：启动时、切回页面时、每分钟拉一次；本机有改动时几秒内上传
  const [initialSyncSettled, setInitialSyncSettled] = useState(false)
  const [syncState, setSyncState] = useState<SyncState>({ status: 'idle' })
  const [hasUnsyncedChanges, setHasUnsyncedChanges] = useState(false)
  const [dataVersion, setDataVersion] = useState(0)
  const syncInFlightRef = useRef(false)
  const runSync = async () => {
    syncInFlightRef.current = true
    // 很快完成的定时拉取不闪提示；超过 350ms 才显示「正在同步」。
    const noticeTimer = window.setTimeout(() => {
      if (syncInFlightRef.current) setSyncState(previous => ({ status: 'syncing', syncedAt: previous.syncedAt }))
    }, 350)
    try {
      const result = await syncNow()
      if (result.changedLocal) {
        setKnowledge(getInitialKnowledge())
        setDiaryEntries(getInitialDiary())
        setDataVersion(version => version + 1)
      }
      setSyncState(result.state)
      if (result.state.status === 'ok') setInitialSyncSettled(true)
      setHasUnsyncedChanges(hasLocalChanges())
    } finally {
      window.clearTimeout(noticeTimer)
      syncInFlightRef.current = false
    }
  }
  const runSyncRef = useRef(runSync)
  runSyncRef.current = runSync
  useEffect(() => {
    // 心事自动标题等首次同步成功再排队，避免服务器版本还没回来就抢跑
    void runSyncRef.current()
    let pushTimer = 0

    // 本机有写入时：1.2 秒防抖后推送，不再每 4 秒把四份数据 parse + stringify 一遍
    const schedulePush = () => {
      window.clearTimeout(pushTimer)
      pushTimer = window.setTimeout(() => {
        const changed = hasLocalChanges()
        setHasUnsyncedChanges(changed)
        if (changed) void runSyncRef.current()
      }, 1200)
    }
    const onDirty = () => {
      setHasUnsyncedChanges(true)
      schedulePush()
    }
    window.addEventListener(DATA_DIRTY_EVENT, onDirty)

    // 每 60 秒只问服务器版本号；只有 rev 变了才下载整份数据
    const pullTimer = window.setInterval(() => {
      void (async () => {
        const result = await checkRemoteRev()
        if (result.status === 'changed') void runSyncRef.current()
      })()
    }, 60000)

    const onVisible = () => {
      if (hasLocalChanges()) {
        void runSyncRef.current()
        return
      }
      if (document.visibilityState !== 'visible') return
      void (async () => {
        const result = await checkRemoteRev()
        if (result.status === 'changed') void runSyncRef.current()
      })()
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      window.clearTimeout(pushTimer)
      window.clearInterval(pullTimer)
      window.removeEventListener(DATA_DIRTY_EVENT, onDirty)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [])

  // 心事自动标题：保存先落库，AI 在后台串行补；新旧条目走同一条队列。
  // 只补代码截出来的兜底标题，短条目不调用，失败有本机冷却（见 diaryTitles.ts）。
  const diaryEntriesRef = useRef(diaryEntries)
  diaryEntriesRef.current = diaryEntries
  const diaryTitleQueueRef = useRef<DiaryTitleQueue | null>(null)
  if (!diaryTitleQueueRef.current) {
    diaryTitleQueueRef.current = new DiaryTitleQueue({
      getEntries: () => diaryEntriesRef.current,
      applyTitle: (id, expectedContent, expectedTitle, title) => {
        setDiaryEntries(prev => prev.map(entry => (
          entry.id === id && !entry.deletedAt
            && entry.content === expectedContent && entry.title === expectedTitle
            ? { ...entry, title, updatedAt: new Date().toISOString() }
            : entry
        )))
      },
    })
  }
  useEffect(() => {
    if (initialSyncSettled) diaryTitleQueueRef.current?.enqueue(diaryEntries)
  }, [initialSyncSettled, diaryEntries])

  useEffect(() => {
    localStorage.setItem(AI_SETTINGS_KEY, JSON.stringify(aiSettings))
  }, [aiSettings])

  const refreshAIUsage = async () => {
    setAiUsageLoading(true)
    setAiUsageError('')
    try {
      const response = await fetch(AI_USAGE_API_URL, { headers: aiHeaders(false) })
      const data = await response.json() as AIUsageResponse & { error?: string }
      if (!response.ok || !data.success || !data.usage) throw new Error(data.error || '读取 AI 用量失败')
      setAiUsage(data)
    } catch (error) {
      setAiUsageError(error instanceof Error ? error.message : '无法连接 AI 后端')
    } finally {
      setAiUsageLoading(false)
    }
  }

  useEffect(() => {
    if (page === 'ai-settings') void refreshAIUsage()
  }, [page])

  // 存储防护：首次渲染如果读到空、但存储里原本有数据，拒绝写回（防止解析失败把知识库清空）；
  // 每次覆盖前把上一版存进 progress-knowledge-backup，进步书页可一键恢复。
  const initialKnowledgeRef = useRef(knowledge)
  useEffect(() => {
    const previous = localStorage.getItem(STORAGE_KEY)
    const hasPrevious = Boolean(previous && previous !== '[]')
    // 还是首次读出来的那份数据（没被用户改过），且读出来是空的：不写回
    if (knowledge === initialKnowledgeRef.current && knowledge.length === 0 && hasPrevious) return
    const next = JSON.stringify(knowledge)
    if (previous === next) return
    try {
      if (hasPrevious) localStorage.setItem(KNOWLEDGE_BACKUP_KEY, previous as string)
      localStorage.setItem(STORAGE_KEY, next)
    } catch (err) {
      console.error('保存知识库失败（可能是浏览器存储满了）', err)
    }
  }, [knowledge])

  // 心事同样防护：首次读到空、但存储里原本有数据时拒绝写回；
  // 每次覆盖前把上一版放进 progress-diary-backup。
  const initialDiaryRef = useRef(diaryEntries)
  useEffect(() => {
    const previous = localStorage.getItem(DIARY_STORAGE_KEY)
    const hasPrevious = Boolean(previous && previous !== '[]')
    if (diaryEntries === initialDiaryRef.current && diaryEntries.length === 0 && hasPrevious) return
    const next = JSON.stringify(diaryEntries)
    if (previous === next) return
    try {
      if (hasPrevious) localStorage.setItem(DIARY_BACKUP_KEY, previous as string)
      localStorage.setItem(DIARY_STORAGE_KEY, next)
    } catch (err) {
      console.error('保存心事失败（可能是浏览器存储满了）', err)
    }
  }, [diaryEntries])

  // 上面两份数据写进本机后立刻知道有没有未同步改动；不另加轮询，
  // 学习记录等其他同步数据仍由原有 4 秒检查发现。
  useEffect(() => {
    setHasUnsyncedChanges(hasLocalChanges())
  }, [knowledge, diaryEntries])

  // 每条知识独立保存 AI 学习记录；使用新增的存储键，不改动原有知识库和日记数据。
  useEffect(() => {
    if (!aiStudyKnowledgeId) return
    setAiStudySessions(previous => ({
      ...previous,
      [aiStudyKnowledgeId]: {
        knowledgeId: aiStudyKnowledgeId,
        result: aiStudyResult,
        error: aiStudyError,
        questionCount: aiQuestionCount,
        userAnswers: aiUserAnswers,
        quizEvaluation: aiQuizEvaluation,
        teachBack: aiTeachBack,
        teachBackRound: aiTeachBackRound,
        teachBackHistory: aiTeachBackHistory,
        teachBackFeedback: aiTeachBackFeedback,
        imageUrl: aiImageUrl,
        imageError: aiImageError,
        updatedAt: new Date().toISOString(),
      },
    }))
  }, [aiStudyKnowledgeId, aiStudyResult, aiStudyError, aiQuestionCount, aiUserAnswers, aiQuizEvaluation, aiTeachBack, aiTeachBackRound, aiTeachBackHistory, aiTeachBackFeedback, aiImageUrl, aiImageError])

  useEffect(() => {
    localStorage.setItem(AI_STUDY_SESSIONS_STORAGE_KEY, JSON.stringify(aiStudySessions))
  }, [aiStudySessions])

  const now = Date.now()

  const reviewable = liveKnowledge.filter(
    item => item.question.trim() && item.answer.trim()
  )

  const dueKnowledge = reviewable.filter(item =>
    !item.nextReviewAt || new Date(item.nextReviewAt).getTime() <= now
  )

  // 首页复习入口与导航红点统一口径：三队列去重后的唯一待复习数，
  // 包含「未到期但在考试队列里」的卡，避免与考试卡重复计数。
  const reviewTotal = useMemo(
    () => buildReviewQueues(liveKnowledge, exams, dailyLimits).uniqueTotal,
    [liveKnowledge, exams, dailyLimits]
  )
  const currentExam = activeExam(exams)
  const examDaysLeft = currentExam ? daysUntilExam(currentExam) : null

  const upcomingKnowledge = reviewable
    .filter(item => item.nextReviewAt && new Date(item.nextReviewAt).getTime() > now)
    .sort((a, b) =>
      new Date(a.nextReviewAt!).getTime() - new Date(b.nextReviewAt!).getTime()
    )

  const totalReviews = liveKnowledge.reduce(
    (sum, item) => sum + (item.reviewHistory?.length ?? 0),
    0
  )

  const inboxKnowledge = liveKnowledge.filter(item => item.stage === 'inbox')
  const organizedKnowledge = liveKnowledge.filter(item => item.stage !== 'inbox')

  const filteredDiaryEntries = liveDiary
    .filter(entry => `${entry.title} ${entry.content} ${entry.mood}`.toLowerCase().includes(diarySearch.toLowerCase()))
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())

  const diaryStreak = (() => {
    const days = new Set(liveDiary.map(entry => new Date(entry.createdAt).toDateString()))
    let streak = 0
    const cursor = new Date()
    if (!days.has(cursor.toDateString())) cursor.setDate(cursor.getDate() - 1)
    while (days.has(cursor.toDateString())) {
      streak += 1
      cursor.setDate(cursor.getDate() - 1)
    }
    return streak
  })()

  const nowDate = new Date(now)
  const localDayKey = (date: Date) => `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`
  const todayKey = localDayKey(nowDate)
  const parseEntryDate = (value?: string) => {
    if (!value) return null
    const date = new Date(value)
    return Number.isFinite(date.getTime()) ? date : null
  }
  const isTodayValue = (value?: string) => {
    const date = parseEntryDate(value)
    return Boolean(date && localDayKey(date) === todayKey)
  }
  const todayKnowledgeCount = liveKnowledge.filter(item => isTodayValue(item.createdAt)).length
  const todayDiaryCount = liveDiary.filter(entry => isTodayValue(entry.createdAt)).length
  const todayReviewCount = liveKnowledge.reduce(
    (sum, item) => sum + (item.reviewHistory?.filter(review => isTodayValue(review.reviewedAt)).length ?? 0),
    0
  )
  const todayFeynmanCount = Object.values(aiStudySessions).filter(
    session => isTodayValue(session.updatedAt) && (session.teachBackHistory?.length ?? 0) > 0
  ).length
  const todayRecordedCount = todayKnowledgeCount + todayDiaryCount
  const todayDoneCount = [todayRecordedCount > 0, todayReviewCount > 0, todayFeynmanCount > 0].filter(Boolean).length
  const feynmanCandidate = [...organizedKnowledge].sort(
    (a, b) => (a.repetitions ?? 0) - (b.repetitions ?? 0)
  )[0] ?? null
  const weekActivity = Array.from({ length: 7 }, (_, index) => {
    const date = new Date(now)
    date.setDate(date.getDate() - (6 - index))
    const key = localDayKey(date)
    const countOnDay = (value?: string) => {
      const parsed = parseEntryDate(value)
      return Boolean(parsed && localDayKey(parsed) === key)
    }
    const diaryCount = liveDiary.filter(entry => countOnDay(entry.createdAt)).length
    const knowledgeCount = liveKnowledge.filter(item => countOnDay(item.createdAt)).length
    const reviewCount = liveKnowledge.reduce(
      (sum, item) => sum + (item.reviewHistory?.filter(review => countOnDay(review.reviewedAt)).length ?? 0),
      0
    )
    return {
      key,
      label: ['日', '一', '二', '三', '四', '五', '六'][date.getDay()],
      diaryCount,
      knowledgeCount,
      reviewCount,
      recorded: diaryCount + knowledgeCount > 0,
    }
  })
  const weekRecordedDays = weekActivity.filter(day => day.recorded).length
  const recordStreak = (() => {
    const days = new Set<string>()
    for (const value of [...liveDiary.map(entry => entry.createdAt), ...liveKnowledge.map(item => item.createdAt)]) {
      const date = parseEntryDate(value)
      if (date) days.add(date.toDateString())
    }
    let streak = 0
    const cursor = new Date(now)
    if (!days.has(cursor.toDateString())) cursor.setDate(cursor.getDate() - 1)
    while (days.has(cursor.toDateString())) {
      streak += 1
      cursor.setDate(cursor.getDate() - 1)
    }
    return streak
  })()

  const milestoneItems = [
    ...[
      { target: 1, title: '写下第一篇日记', level: '起步' },
      { target: 10, title: '完成 10 篇日记', level: '坚持' },
      { target: 30, title: '积累 30 篇日记', level: '稳定' },
      { target: 100, title: '写下 100 篇日记', level: '长期成长' },
    ].map(item => ({ ...item, current: liveDiary.length, group: '日记' })),
    ...[
      { target: 1, title: '收录第一条正式知识', level: '起步' },
      { target: 10, title: '建立 10 条知识记录', level: '坚持' },
      { target: 30, title: '积累 30 条知识', level: '稳定' },
      { target: 100, title: '建立 100 条知识资产', level: '长期成长' },
    ].map(item => ({ ...item, current: organizedKnowledge.length, group: '知识学习' })),
    ...[
      { target: 1, title: '完成第一次主动回忆', level: '起步' },
      { target: 10, title: '完成 10 次主动回忆', level: '坚持' },
      { target: 50, title: '完成 50 次主动回忆', level: '稳定' },
      { target: 100, title: '完成 100 次主动回忆', level: '长期成长' },
    ].map(item => ({ ...item, current: totalReviews, group: '记忆训练' })),
    ...[
      { target: 3, title: '连续记录 3 天', level: '挑战' },
      { target: 7, title: '连续记录 7 天', level: '进阶' },
      { target: 30, title: '连续记录 30 天', level: '长期挑战' },
    ].map(item => ({ ...item, current: diaryStreak, group: '连续记录' })),
  ]

  const filteredKnowledge = organizedKnowledge.filter(item =>
    `${item.title} ${item.content} ${item.category} ${item.tags}`
      .toLowerCase()
      .includes(search.toLowerCase())
  )

  const curvePoints = useMemo(() => {
    if (!reviewable.length) return []

    return Array.from({ length: 31 }, (_, day) => {
      const total = reviewable.reduce((sum, item) => {
        const interval = Math.max(item.intervalDays || 1, 0.1)
        const retention = 100 * Math.exp(-0.2231 * day / interval)
        return sum + retention
      }, 0)

      return {
        day,
        retention: total / reviewable.length,
      }
    })
  }, [liveKnowledge])

  const curvePath = curvePoints.length
    ? curvePoints.map((point, index) => {
        const x = 35 + point.day * 8.8
        const y = 125 - point.retention * 0.95
        return `${index === 0 ? 'M' : 'L'} ${x} ${y}`
      }).join(' ')
    : ''

  // 知识图谱节点：根据现有知识自动生成自由网络布局
  const graphNodes = useMemo<GraphNode[]>(() => {
    const count = liveKnowledge.length

    return liveKnowledge.map((item, index) => {
      if (count === 1) {
        return { ...item, x: 400, y: 280 }
      }

      // 使用黄金角螺旋布局，让节点自然分散
      const angle = index * 2.399963
      const radius = 210 * Math.sqrt((index + 0.5) / count)

      return {
        ...item,
        x: 400 + Math.cos(angle) * radius * 1.4,
        y: 280 + Math.sin(angle) * radius,
      }
    })
  }, [liveKnowledge])

  // 生成知识之间的连线，每组双向关联只显示一条线
  const graphEdges = useMemo(() => {
    const edges: { from: string; to: string }[] = []
    const existing = new Set<string>()

    liveKnowledge.forEach(item => {
      ;(item.relatedIds ?? []).forEach(relatedId => {
        const targetExists = liveKnowledge.some(
          target => target.id === relatedId
        )

        if (!targetExists || relatedId === item.id) return

        const pair = [item.id, relatedId].sort()
        const key = `${pair[0]}-${pair[1]}`

        if (!existing.has(key)) {
          existing.add(key)
          edges.push({
            from: item.id,
            to: relatedId,
          })
        }
      })
    })

    return edges
  }, [liveKnowledge])

  const updateForm = (field: string, value: string) => {
    setForm(prev => ({ ...prev, [field]: value }))
  }

  const updateDetail = (field: string, value: string) => {
    setForm(prev => ({
      ...prev,
      details: {
        ...prev.details,
        [field]: value,
      },
    }))
  }

  const changeType = (type: string) => {
    setForm(prev => ({
      ...prev,
      type,
      details: {},
    }))
  }

  const resetKnowledgeForm = () => {
    setForm({
      title: '',
      type: '专业知识',
      category: '',
      tags: '',
      content: '',
      question: '',
      answer: '',
      details: {},
    })
    setEditingInboxId(null)
    setAddMode('quick')
  }

  const startQuickRecord = () => {
    setQuickContent('')
    resetKnowledgeForm()
    setPage('add')
  }

  const addQuickNoteToInbox = (content: string) => {
    const firstLine = content.split(/\r?\n/).map(line => line.trim()).find(Boolean) || ''
    const title = firstLine.length > 36 ? `${firstLine.slice(0, 36)}…` : firstLine
    const now = new Date()
    const item: Knowledge = {
      id: newId(),
      title: title || `随手记录 ${now.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}`,
      type: '待整理',
      category: '',
      tags: '',
      content,
      question: '',
      answer: '',
      details: {},
      relatedIds: [],
      stage: 'inbox',
      createdAt: now.toLocaleDateString(),
      updatedAt: now.toISOString(),
      repetitions: 0,
      intervalDays: 0,
      easeFactor: 2,
      nextReviewAt: '',
      reviewHistory: [],
    }

    setKnowledge(prev => [item, ...prev])
    setQuickContent('')
    return item
  }

  const saveQuickNote = () => {
    const content = quickContent.trim()
    if (!content) {
      alert('先随手写下一点内容吧。')
      return
    }
    addQuickNoteToInbox(content)
    setPage('inbox')
  }

  const saveHomeCapture = () => {
    const content = quickContent.trim()
    if (!content) return
    addQuickNoteToInbox(content)
    setHomeCaptureSaved(true)
  }

  const startOrganizingInbox = (item: Knowledge) => {
    setEditingInboxId(item.id)
    setAddMode('full')
    setForm({
      title: item.title,
      type: '专业知识',
      category: '',
      tags: '',
      content: item.content,
      question: '',
      answer: '',
      details: {},
    })
    setPage('add')
  }

  const saveKnowledge = () => {
    if (!form.title.trim()) {
      alert('请填写一个标题，也可以使用内容第一行作为标题。')
      return
    }

    if (!form.content.trim()) {
      alert('请填写知识正文')
      return
    }

    const hasQuestion = Boolean(form.question.trim() && form.answer.trim())

    if (editingInboxId) {
      setKnowledge(prev => prev.map(item => item.id === editingInboxId ? {
        ...item,
        ...form,
        stage: 'organized',
        updatedAt: new Date().toISOString(),
        nextReviewAt: hasQuestion ? new Date().toISOString() : '',
      } : item))
      setEditingInboxId(null)
    } else {
      const item: Knowledge = {
        ...form,
        id: newId(),
        relatedIds: [],
        stage: 'organized',
        createdAt: new Date().toLocaleDateString(),
        updatedAt: new Date().toISOString(),
        repetitions: 0,
        intervalDays: 0,
        easeFactor: 2,
        nextReviewAt: hasQuestion ? new Date().toISOString() : '',
        reviewHistory: [],
      }
      setKnowledge(prev => [item, ...prev])
    }

    resetKnowledgeForm()
    setPage('library')
    alert('知识保存成功！')
  }

  const deleteKnowledge = (id: string) => {
    if (!window.confirm('确定删除这条知识吗？')) return

    const deletedAt = new Date().toISOString()
    setKnowledge(prev =>
      prev.map(item => {
        if (item.id === id) return { ...item, deletedAt, updatedAt: deletedAt }
        if ((item.relatedIds ?? []).includes(id)) {
          return {
            ...item,
            updatedAt: deletedAt,
            relatedIds: (item.relatedIds ?? []).filter(relatedId => relatedId !== id),
          }
        }
        return item
      })
    )

    setSelected(null)
  }

  const runAIStudy = async (mode: AIStudyMode) => {
    if (!selected) return
    if (selected.stage === 'inbox') {
      setAiStudyError('请先把这条记录整理成正式知识，再使用笔记 AI 助手。')
      return
    }
    const current = liveKnowledge.find(item => item.id === selected.id) ?? selected
    const knowledgeContext = {
      title: current.title, type: current.type, category: current.category,
      tags: current.tags, content: current.content, details: current.details ?? {},
      question: current.question, answer: current.answer,
    }
    activeAIKnowledgeIdRef.current = current.id
    setAiStudyKnowledgeId(current.id)
    setAiStudyLoading(mode)
    setAiStudyError('')
    setAiStudyResult(null)
    setAiQuizEvaluation(null)
    setAiUserAnswers({})
    setAiTeachBack('')
    setAiTeachBackRound(0)
    setAiTeachBackHistory([])
    setAiTeachBackFeedback(null)
    setAiTeachBackLoading(false)
    setAiImageUrl('')
    setAiImageLoading(false)
    setAiImageError('')
    try {
      let prompt = ''
      if (mode === 'explain') {
        prompt = [
          '你是 Progress 的费曼式学习教练。目标不是把知识讲得复杂，而是让初学者真正听懂，并最终能用自己的话讲给别人。',
          '以当前笔记为主要依据。不要把笔记没有写过的内容伪装成笔记事实；必要的通用背景请标注为“补充说明”。资料不足时明确指出，不要编造。',
          '讲解顺序：1. summary 用 2-4 句大白话说明“它是什么、有什么用”；2. analogy 给一个贴近日常生活的类比，并说明类比哪里不完全准确；3. steps 用最多 4 步解释真实原理或因果关系；4. example 给一个具体例子；5. commonMisunderstanding 指出初学者最容易误解的一点；6. teachBackPrompt 提出一个能让学习者用自己的话教会初学者的问题。',
          '避免堆砌术语。不可避免的专业词第一次出现时，马上用括号解释。句子短一些，每段只讲一个意思。不要把所有细节一次塞给学习者。',
          '只返回 JSON，不要 Markdown。格式：{"summary":"大白话解释","analogy":"生活类比及类比边界","steps":[{"title":"步骤标题","content":"简短解释"}],"example":"具体例子","commonMisunderstanding":"常见误解及纠正","teachBackPrompt":"请用自己的话向一个零基础的人解释……","checkQuestion":"一个检查理解的问题"}',
          '当前笔记：', JSON.stringify(knowledgeContext),
        ].join('\n')
      } else if (mode === 'expand') {
        prompt = [
          '你是 Progress 的费曼式知识拓展导师。根据当前笔记推荐 3 到 5 个值得继续学习的相关知识点。',
          '必须先易后难：先补足理解当前笔记所需的基础概念，再到近邻知识，最后才是深入内容。',
          '每项包含 title、level（基础/进阶/深入）、reason（为什么与当前笔记有关）、content（用大白话解释这个知识点，包含一个简短例子或类比）、teachBackQuestion（让学习者用自己的话讲清楚该知识点的问题）。',
          '优先推荐真正有联系的知识，不要只做词语联想。区分笔记已有内容和新增拓展；不确定时不要编造。专业术语出现时立即解释。',
          '只返回 JSON，不要 Markdown。格式：{"items":[{"title":"知识点","level":"基础","reason":"关联原因","content":"白话解释和例子","teachBackQuestion":"复述问题"}]}',
          '当前笔记：', JSON.stringify(knowledgeContext),
        ].join('\n')
      } else if (mode === 'quiz') {
        const requestedCount = Math.max(1, Math.min(20, Number.parseInt(aiQuestionCount, 10) || 5))
        setAiQuestionCount(String(requestedCount))
        prompt = [
          '你是 Progress 的费曼式出题教练。请严格根据当前笔记及必要的可靠基础知识出题，考查学习者是否真正理解，而不是只认得术语。',
          `必须恰好生成 ${requestedCount} 道题，不多不少。`,
          `当前知识类型是「${current.type}」，请根据这个知识类型自动选择最合适的题型，不要全部使用同一种题型。`,
          '英语单词优先考查词义、词性、搭配、易混辨析和语境用法，也可要求用自己的话解释词义差别；专业知识/概念定义考查定义、组成、作用和应用；原理机制考查流程、因果和情境应用；错题经验考查错误识别、原因和改进；阅读笔记考查观点理解、论据和迁移。',
          '题目尽量混合回忆题、应用题、辨析题和简短的“教会初学者”解释题。若知识内容适合，至少安排一道要求学习者用自己的话解释原理或向初学者讲清楚的题；若是纯记忆型内容，则改为准确回忆和语境运用，不要强行类比。',
          '难度先易后难。题目必须清晰、答案明确，避免笔记没有依据的细节。选择题提供 options 数组，其余题型 options 可为空数组。每题必须给出参考答案和解析；解析用大白话说明为什么，并指出常见误区。',
          '只返回 JSON，不要 Markdown。格式：{"questions":[{"id":"q1","type":"费曼讲解题/单选题/应用题等","question":"题目","options":["A. ...","B. ...","C. ...","D. ..."],"answer":"参考答案","explanation":"大白话解析及常见误区"}]}',
          '当前笔记：', JSON.stringify(knowledgeContext),
        ].join('\n')
      } else {
        const candidates = organizedKnowledge.filter(item => item.id !== current.id).slice(0, 80).map(item => ({
          id: item.id, title: item.title, type: item.type, category: item.category, content: item.content.slice(0, 180),
        }))
        prompt = [
          '你是 Progress 的费曼式个人知识库关联教练。请从候选知识中找出与当前笔记存在实质联系的条目。',
          '只能从候选列表中选择，必须原样返回 knowledgeId。不能编造不存在的知识或 ID。',
          '优先考虑共同概念、前置知识、组成关系、因果关系、应用关系或容易混淆的知识。最多推荐 8 条；没有合适关联时返回空数组。',
          'reason 必须用大白话说明两条知识如何连接，避免只说“都属于某领域”。teachBackQuestion 给出一个问题，让学习者用自己的话解释两条知识的联系。',
          '只返回 JSON，不要 Markdown。格式：{"items":[{"knowledgeId":"候选ID","title":"知识标题","reason":"通俗关联解释","teachBackQuestion":"复述关联的问题"}]}',
          '当前笔记：', JSON.stringify(knowledgeContext), '候选知识：', JSON.stringify(candidates),
        ].join('\n')
      }
      const parsed = await requestProgressAI(prompt, mode)
      // 仅在当前仍是这条知识时更新可见状态；会话持久化由对应知识 ID 管理。
      if (activeAIKnowledgeIdRef.current !== current.id) return
      if (mode === 'explain') {
        const rawSteps = Array.isArray(parsed.steps) ? parsed.steps : []
        setAiStudyResult({
          kind: 'explain',
          summary: typeof parsed.summary === 'string' ? parsed.summary : 'AI 暂未生成概括。',
          analogy: typeof parsed.analogy === 'string' ? parsed.analogy : '',
          steps: rawSteps.slice(0, 8).map((step, index) => {
            const value = step && typeof step === 'object' ? step as Record<string, unknown> : {}
            return { title: typeof value.title === 'string' ? value.title : `第 ${index + 1} 步`, content: typeof value.content === 'string' ? value.content : '' }
          }),
          example: typeof parsed.example === 'string' ? parsed.example : '',
          commonMisunderstanding: typeof parsed.commonMisunderstanding === 'string' ? parsed.commonMisunderstanding : '',
          teachBackPrompt: typeof parsed.teachBackPrompt === 'string' ? parsed.teachBackPrompt : '',
          checkQuestion: typeof parsed.checkQuestion === 'string' ? parsed.checkQuestion : '',
          imagePrompt: typeof parsed.imagePrompt === 'string' ? parsed.imagePrompt : '',
        })
      } else if (mode === 'expand') {
        const rawItems = Array.isArray(parsed.items) ? parsed.items : []
        setAiStudyResult({ kind: 'expand', items: rawItems.slice(0, 5).map((item, index) => {
          const value = item && typeof item === 'object' ? item as Record<string, unknown> : {}
          return {
            title: typeof value.title === 'string' ? value.title : `拓展知识 ${index + 1}`,
            level: typeof value.level === 'string' ? value.level : (index < 2 ? '基础' : '进阶'),
            reason: typeof value.reason === 'string' ? value.reason : '',
            content: typeof value.content === 'string' ? value.content : '',
            teachBackQuestion: typeof value.teachBackQuestion === 'string' ? value.teachBackQuestion : '',
          }
        }) })
      } else if (mode === 'quiz') {
        const rawQuestions = Array.isArray(parsed.questions) ? parsed.questions : []
        const questions = rawQuestions.slice(0, 20).map((item, index) => {
          const value = item && typeof item === 'object' ? item as Record<string, unknown> : {}
          return {
            id: typeof value.id === 'string' ? value.id : `q-${Date.now()}-${index}`,
            type: typeof value.type === 'string' ? value.type : '理解题',
            question: typeof value.question === 'string' ? value.question : '',
            options: Array.isArray(value.options) ? value.options.filter((option): option is string => typeof option === 'string').slice(0, 6) : [],
            answer: typeof value.answer === 'string' ? value.answer : '',
            explanation: typeof value.explanation === 'string' ? value.explanation : '',
          }
        }).filter(item => item.question.trim())
        if (questions.length === 0) throw new Error('AI 没有生成可用的练习题，请重新生成。')
        setAiStudyResult({ kind: 'quiz', questions })
      } else {
        const rawItems = Array.isArray(parsed.items) ? parsed.items : []
        const validIds = new Set(organizedKnowledge.map(item => item.id))
        const items = rawItems.slice(0, 8).map(item => {
          const value = item && typeof item === 'object' ? item as Record<string, unknown> : {}
          const knowledgeId = typeof value.knowledgeId === 'string' ? value.knowledgeId : ''
          const match = organizedKnowledge.find(entry => entry.id === knowledgeId)
          return {
            knowledgeId,
            title: match?.title ?? (typeof value.title === 'string' ? value.title : ''),
            reason: typeof value.reason === 'string' ? value.reason : '',
            teachBackQuestion: typeof value.teachBackQuestion === 'string' ? value.teachBackQuestion : '',
          }
        }).filter(item => validIds.has(item.knowledgeId) && item.title)
        setAiStudyResult({ kind: 'related', items })
      }
    } catch (error) {
      if (activeAIKnowledgeIdRef.current === current.id) {
        setAiStudyError(error instanceof Error ? error.message : 'AI 处理失败，请检查后端服务。')
      }
    } finally {
      if (activeAIKnowledgeIdRef.current === current.id) setAiStudyLoading(null)
    }
  }

  const gradeAIQuiz = async () => {
    if (!selected || !aiStudyResult || aiStudyResult.kind !== 'quiz') return
    const questions = aiStudyResult.questions
    if (questions.some(question => !(aiUserAnswers[question.id] ?? '').trim())) {
      setAiStudyError('还有题目没有作答，完成后再提交练习吧。')
      return
    }
    setAiQuizGrading(true)
    setAiStudyError('')
    try {
      const prompt = [
        '你是 Progress 的费曼式学习批改教练。请根据题目参考答案、解析和学习者作答逐题评分，重点判断学习者是否真正理解。',
        '判断要公平：简答题和讲解题允许意思准确的同义表达，不要要求逐字匹配。分数为正确题数/总题数换算的百分制整数。',
        '每题 feedback 要用大白话指出答对了什么、遗漏了什么、哪一步逻辑不清；如果答案只是重复术语而没有解释含义，要指出这一点，并给出一个更清楚的表达示例。再返回 overall 总体评价和 weakPoints 薄弱点数组。',
        '只返回 JSON，不要 Markdown。格式：{"score":80,"total":5,"overall":"总体反馈","results":[{"questionId":"q1","isCorrect":true,"feedback":"批改说明","correctAnswer":"参考答案"}],"weakPoints":["需要加强的知识点"]}',
        '题目和学习者答案：', JSON.stringify(questions.map(question => ({
          questionId: question.id, type: question.type, question: question.question, options: question.options,
          referenceAnswer: question.answer, explanation: question.explanation, learnerAnswer: aiUserAnswers[question.id],
        }))),
      ].join('\n')
      const parsed = await requestProgressAI(prompt, 'grade')
      const rawResults = Array.isArray(parsed.results) ? parsed.results : []
      const results = questions.map(question => {
        const result = rawResults.find(item => item && typeof item === 'object' && (item as Record<string, unknown>).questionId === question.id) as Record<string, unknown> | undefined
        return {
          questionId: question.id, isCorrect: result?.isCorrect === true,
          feedback: typeof result?.feedback === 'string' ? result.feedback : 'AI 暂未提供详细反馈。',
          correctAnswer: typeof result?.correctAnswer === 'string' ? result.correctAnswer : question.answer,
        }
      })
      const correctCount = results.filter(item => item.isCorrect).length
      setAiQuizEvaluation({
        score: typeof parsed.score === 'number' ? Math.max(0, Math.min(100, Math.round(parsed.score))) : Math.round(correctCount / Math.max(questions.length, 1) * 100),
        total: questions.length,
        overall: typeof parsed.overall === 'string' ? parsed.overall : `答对 ${correctCount} 道，共 ${questions.length} 道。`,
        results,
        weakPoints: Array.isArray(parsed.weakPoints) ? parsed.weakPoints.filter((item): item is string => typeof item === 'string').slice(0, 8) : [],
      })
    } catch (error) {
      setAiStudyError(error instanceof Error ? error.message : '批改失败，请重新提交。')
    } finally {
      setAiQuizGrading(false)
    }
  }

  const submitFeynmanExplanation = async () => {
    if (!selected || !aiStudyResult || aiStudyResult.kind !== 'explain') return
    const submittedExplanation = aiTeachBack.trim()
    if (!submittedExplanation) {
      setAiStudyError('先试着用自己的话解释一下，再提交给 AI。')
      return
    }

    setAiTeachBackLoading(true)
    setAiStudyError('')
    const previousFeedback = aiTeachBackFeedback

    try {
      const prompt = [
        '你是 Progress 的费曼式学习教练。学习者正在尝试把当前知识讲给一个零基础的初学者听。',
        '请对照原笔记和讲解材料，评估学习者的解释。不要只看关键词是否出现，要检查概念是否准确、因果/步骤是否完整、例子是否贴切。',
        '先肯定具体讲对的地方，再指出具体遗漏或误解；不要笼统说“还不够深入”。如果回答基本正确，也要指出可以更清楚的表达方式。',
        '不要因为措辞和参考答案不同就判错。不要补造原笔记没有支持的细节；如果来源本身不足以判断，请明确说明。',
        'correctedExplanation 用简单、自然的语言给出一版更准确的示范讲解，控制在 3-6 句。nextQuestion 给一个小问题，帮助学习者继续检查薄弱点。',
        `这是学习者第 ${aiTeachBackRound + 1} 次尝试。请结合历史回答，判断是否修正了之前的薄弱点。`,
        '此前的学习过程：', JSON.stringify(aiTeachBackHistory.map((turn, index) => ({
          round: index + 1, learnerAnswer: turn.answer, aiFeedback: turn.feedback,
        }))),
        '上一轮最新反馈：', JSON.stringify(previousFeedback),
        '只返回 JSON，不要 Markdown。格式：{"overall":"总体评价","strengths":["讲清楚的地方"],"gaps":["遗漏或误解的具体点"],"correctedExplanation":"更准确的大白话示范","nextQuestion":"下一步检查问题"}',
        '当前笔记：', JSON.stringify({
          title: selected.title, type: selected.type, content: selected.content,
          details: selected.details ?? {},
        }),
        'AI 讲解：', JSON.stringify({
          summary: aiStudyResult.summary, analogy: aiStudyResult.analogy,
          steps: aiStudyResult.steps, example: aiStudyResult.example,
        }),
        '学习者本轮讲解：', submittedExplanation,
      ].join('\n')

      const parsed = await requestProgressAI(prompt, 'teachback')
      const feedback: AIFeynmanFeedback = {
        overall: typeof parsed.overall === 'string' ? parsed.overall : '已完成反馈。',
        strengths: Array.isArray(parsed.strengths) ? parsed.strengths.filter((item): item is string => typeof item === 'string').slice(0, 6) : [],
        gaps: Array.isArray(parsed.gaps) ? parsed.gaps.filter((item): item is string => typeof item === 'string').slice(0, 6) : [],
        correctedExplanation: typeof parsed.correctedExplanation === 'string' ? parsed.correctedExplanation : '',
        nextQuestion: typeof parsed.nextQuestion === 'string' ? parsed.nextQuestion : '',
      }
      setAiTeachBackHistory(prev => [...prev, { answer: submittedExplanation, feedback }])
      setAiTeachBackFeedback(feedback)
      setAiTeachBackRound(round => round + 1)
      setAiTeachBack('')
    } catch (error) {
      setAiStudyError(error instanceof Error ? error.message : '讲解批改失败，请重新尝试。')
    } finally {
      setAiTeachBackLoading(false)
    }
  }

  const generateAIStudyImage = async () => {
    if (!selected || !aiStudyResult || aiStudyResult.kind !== 'explain') return
    setAiImageLoading(true)
    setAiImageError('')
    try {
      const fallbackPrompt = [
        `为初学者解释“${selected.title}”`,
        aiStudyResult.summary,
        aiStudyResult.analogy,
        ...aiStudyResult.steps.map(step => `${step.title}：${step.content}`),
      ].filter(Boolean).join('；')
      const prompt = [
        aiStudyResult.imagePrompt || fallbackPrompt,
        '请生成一张简洁、准确、适合学习使用的中文教学辅助插图。优先采用流程图、结构示意图或生活类比画面。画面层次清晰、留白充足、暖白背景、柔和绿色和灰蓝色点缀。只保留必要的短标签，不要长段文字、不要水印、不要无关装饰。图像内容应忠实表达知识，不要加入未提及的机制。',
      ].join('\n')
      const response = await fetch(AI_IMAGE_API_URL, {
        method: 'POST',
        headers: aiHeaders(),
        body: JSON.stringify({ prompt }),
      })
      const data = await response.json() as { success?: boolean; imageUrl?: string; error?: string }
      if (!response.ok || !data.success || typeof data.imageUrl !== 'string') {
        throw new Error(data.error || '图片生成失败，请检查图像模型配置。')
      }
      setAiImageUrl(data.imageUrl)
    } catch (error) {
      setAiImageError(error instanceof Error ? error.message : '图片生成失败，请稍后重试。')
    } finally {
      setAiImageLoading(false)
    }
  }

  const saveAIExpansion = (item: { title: string; level: string; reason: string; content: string; teachBackQuestion: string }) => {
    if (!selected) return
    const created: Knowledge = {
      id: newId(), title: item.title, type: '专业知识', category: selected.category || 'AI 拓展',
      tags: `AI拓展,${item.level}`, content: `${item.content}\n\n与「${selected.title}」的联系：${item.reason}${item.teachBackQuestion ? `\n\n费曼复述问题：${item.teachBackQuestion}` : ''}`,
      question: '', answer: '', details: {}, relatedIds: [selected.id], stage: 'organized',
      createdAt: new Date().toLocaleDateString(), repetitions: 0, intervalDays: 0, easeFactor: 2, nextReviewAt: '', reviewHistory: [],
    }
    setKnowledge(prev => [created, ...prev.map(entry => entry.id === selected.id ? { ...entry, relatedIds: [...new Set([...(entry.relatedIds ?? []), created.id])] } : entry)])
    alert('拓展知识已保存，并与当前笔记建立关联。')
  }

  const saveAIQuestionToMemory = (question: AIStudyQuestion, index: number) => {
    if (!selected) return
    const created: Knowledge = {
      id: newId(), title: `${selected.title} · 练习 ${index + 1}`, type: selected.type,
      category: selected.category, tags: 'AI练习',
      content: `来源笔记：${selected.title}\n${question.question}${question.options.length ? `\n${question.options.join('\n')}` : ''}`,
      question: question.question, answer: `${question.answer}${question.explanation ? `\n\n解析：${question.explanation}` : ''}`,
      details: {}, relatedIds: [selected.id], stage: 'organized', createdAt: new Date().toLocaleDateString(),
      repetitions: 0, intervalDays: 0, easeFactor: 2, nextReviewAt: new Date().toISOString(), reviewHistory: [],
    }
    setKnowledge(prev => [created, ...prev.map(entry => entry.id === selected.id ? { ...entry, relatedIds: [...new Set([...(entry.relatedIds ?? []), created.id])] } : entry)])
    alert('练习题已加入记忆中心。')
  }

  const addAIRecommendedRelation = (relatedId: string) => {
    if (!selected || !knowledge.some(item => item.id === relatedId)) return
    const updatedKnowledge = knowledge.map(item => {
      if (item.id === selected.id || item.id === relatedId) {
        const otherId = item.id === selected.id ? relatedId : selected.id
        return { ...item, relatedIds: [...new Set([...(item.relatedIds ?? []), otherId])] }
      }
      return item
    })
    setKnowledge(updatedKnowledge)
    setSelected(updatedKnowledge.find(item => item.id === selected.id) ?? null)
  }

  const openKnowledgeDetail = (item: Knowledge) => {
    // 先切换到该知识自己的 AI 会话；旧知识的请求即使稍后返回，也不会覆盖当前页面。
    const session = aiStudySessions[item.id]
    activeAIKnowledgeIdRef.current = item.id
    setAiStudyKnowledgeId(item.id)
    setAiStudyResult(session?.result ?? null)
    setAiStudyError(session?.error ?? '')
    setAiQuestionCount(session?.questionCount ?? '5')
    setAiUserAnswers(session?.userAnswers ?? {})
    setAiQuizEvaluation(session?.quizEvaluation ?? null)
    setAiTeachBack(session?.teachBack ?? '')
    setAiTeachBackRound(session?.teachBackRound ?? 0)
    setAiTeachBackHistory(session?.teachBackHistory ?? [])
    setAiTeachBackFeedback(session?.teachBackFeedback ?? null)
    setAiImageUrl(session?.imageUrl ?? '')
    setAiImageError(session?.imageError ?? '')
    setAiStudyLoading(null)
    setAiQuizGrading(false)
    setAiTeachBackLoading(false)
    setAiImageLoading(false)
    setSelected(item)
    setPage('detail')
    setShowAnswer(false)
  }

  const startReview = (item: Knowledge) => {
    setSelected(item)
    setShowAnswer(false)
    setPage('review')
  }

  const resetDiaryEditor = () => {
    setDiaryTitle('')
    setDiaryContent('')
    setDiaryMood('平静')
    setEditingDiaryId(null)
  }

  const saveDiaryEntry = () => {
    const content = diaryContent.trim()
    if (!content) {
      window.alert('先写下一点内容，再保存到进步书。')
      return
    }
    const now = new Date().toISOString()
    if (editingDiaryId) {
      setDiaryEntries(prev => prev.map(entry => entry.id === editingDiaryId
        ? { ...entry, title: diaryTitle.trim() || '未命名记录', content, mood: diaryMood, updatedAt: now }
        : entry
      ))
    } else {
      setDiaryEntries(prev => [{
        id: newId(),
        title: diaryTitle.trim() || content.split('\n')[0].slice(0, 28) || '今日记录',
        content,
        mood: diaryMood,
        createdAt: now,
        updatedAt: now,
      }, ...prev])
    }
    resetDiaryEditor()
  }

  const editDiaryEntry = (entry: DiaryEntry) => {
    setDiaryTitle(entry.title)
    setDiaryContent(entry.content)
    setDiaryMood(entry.mood || '平静')
    setEditingDiaryId(entry.id)
    setProgressTab('journal')
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  const deleteDiaryEntry = (id: string) => {
    if (!window.confirm('确定删除这篇日记吗？删除后无法恢复。')) return
    const deletedAt = new Date().toISOString()
    setDiaryEntries(prev => prev.map(entry => (entry.id === id ? { ...entry, deletedAt, updatedAt: deletedAt } : entry)))
    if (editingDiaryId === id) resetDiaryEditor()
  }

  const runGrowthReview = async () => {
    if (growthReviewLoading) return
    const cutoff = growthReviewPeriod === 'all'
      ? 0
      : Date.now() - Number(growthReviewPeriod) * 24 * 60 * 60 * 1000
    const diarySource = diaryEntries
      .filter(entry => new Date(entry.createdAt).getTime() >= cutoff)
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
      .slice(0, 8)
      .map(entry => ({
        date: new Date(entry.createdAt).toLocaleDateString('zh-CN'),
        title: entry.title,
        mood: entry.mood,
        content: entry.content.slice(0, 450),
      }))
    const knowledgeSource = organizedKnowledge
      .filter(item => new Date(item.createdAt).getTime() >= cutoff)
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
      .slice(0, 8)
      .map(item => ({
        date: new Date(item.createdAt).toLocaleDateString('zh-CN'),
        title: item.title,
        type: item.type,
        content: item.content.slice(0, 450),
      }))
    if (!diarySource.length && !knowledgeSource.length) {
      setGrowthReviewError('这个时间范围内还没有可供回顾的日记或知识记录。')
      setGrowthReviewResult(null)
      return
    }
    setGrowthReviewLoading(true)
    setGrowthReviewError('')
    setGrowthReviewResult(null)
    const prompt = [
      '你是 Progress 的个人成长回顾助手。请只根据提供的真实记录分析，不要编造用户经历、动机或性格。',
      '重点找出用户的思想变化、反复出现的关注点、知识积累和可观察到的成长。不要空泛夸奖，不要心理诊断。',
      '证据必须来自记录；没有足够证据时明确说无法判断。把事实、谨慎推测和建议分开。',
      '请严格返回 JSON，不要 Markdown，结构为：',
      '{"overview":"简短总览","mindsetChanges":["思想变化，带时间线或证据"],"knowledgeGrowth":["知识学习变化"],"recurringPatterns":["反复出现的主题或行为"],"suggestions":["具体且可执行的下一步"],"evidence":[{"date":"日期","source":"日记或知识库","title":"记录标题","insight":"这条记录能支持什么观察"}]}',
      '日记记录（用户主动选择提交本次回顾）：',
      JSON.stringify(diarySource),
      '知识记录：',
      JSON.stringify(knowledgeSource),
    ].join('\n')
    try {
      const result = await requestProgressAI(prompt, 'growthReview')
      const asStrings = (value: unknown) => Array.isArray(value) ? value.filter(item => typeof item === 'string') as string[] : []
      const evidence = Array.isArray(result.evidence) ? result.evidence.filter(item => item && typeof item === 'object').map(item => {
        const row = item as Record<string, unknown>
        return {
          date: String(row.date || ''),
          source: String(row.source || ''),
          title: String(row.title || ''),
          insight: String(row.insight || ''),
        }
      }) : []
      setGrowthReviewResult({
        overview: String(result.overview || '本次记录还不足以形成明确总览。'),
        mindsetChanges: asStrings(result.mindsetChanges),
        knowledgeGrowth: asStrings(result.knowledgeGrowth),
        recurringPatterns: asStrings(result.recurringPatterns),
        suggestions: asStrings(result.suggestions),
        evidence,
      })
    } catch (error) {
      setGrowthReviewError(error instanceof Error ? error.message : '成长回顾失败，请稍后重试。')
    } finally {
      setGrowthReviewLoading(false)
    }
  }

  const [captureOpen, setCaptureOpen] = useState(false)
  const [captureTab, setCaptureTab] = useState<'knowledge' | 'heart'>('knowledge')
  const [captureSeed, setCaptureSeed] = useState('')
  const [importOpen, setImportOpen] = useState(false)

  const openCapture = (tab: 'knowledge' | 'heart' = 'knowledge', text = '') => {
    setCaptureTab(tab)
    setCaptureSeed(text)
    setCaptureOpen(true)
  }

  const openLab = (seedId: string | null = null) => {
    setLabSeedId(seedId)
    setLabOpen(true)
  }

  const updateExams = (next: Exam[]) => {
    setExams(next)
    saveExams(next)
  }

  const saveLabResult = (cardIds: string[], record: LabRecord) => {
    setKnowledge(prev => appendLabRecords(prev, cardIds, record))
    setSelected(prev => (prev && cardIds.includes(prev.id) ? appendLabRecords([prev], cardIds, record)[0] ?? prev : prev))
  }

  const saveStructuredCard = (card: StructuredCard, raw: string) => {
    const now = new Date()
    const item: Knowledge = {
      id: newId(),
      title: card.title,
      type: card.subject === '英语' ? '英语单词' : card.subject === '信息安全' ? '专业知识' : '自定义知识',
      category: card.subject,
      tags: '',
      content: raw || card.answer,
      question: card.question,
      answer: card.answer,
      details: { points: card.points, pitfalls: card.pitfalls },
      relatedIds: [],
      stage: 'organized',
      kind: card.kind,
      format: formatOfFields(card.question, raw || card.answer),
      createdAt: now.toLocaleDateString(),
      updatedAt: now.toISOString(),
      repetitions: 0,
      intervalDays: 0,
      easeFactor: 2,
      nextReviewAt: card.question.trim() && card.answer.trim() ? now.toISOString() : '',
      reviewHistory: [],
    }
    setKnowledge(prev => [item, ...prev])
  }

  const saveHeartEntry = (content: string) => {
    const now = new Date()
    const firstLine = content.split(/\r?\n/).map(line => line.trim()).find(Boolean) || ''
    const entry: DiaryEntry = {
      id: newId(),
      title: firstLine.length > 30 ? `${firstLine.slice(0, 30)}…` : firstLine,
      content,
      mood: '平静',
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
    }
    setDiaryEntries(prev => [entry, ...prev])
  }

  /** AI 学习助手：新建卡片（传 Knowledge）或关联已有卡片（传 id），两边互相记下关联 */
  const linkStudyCard = (sourceId: string, target: Knowledge | string) => {
    const targetId = typeof target === 'string' ? target : target.id
    const addLink = (entry: Knowledge, otherId: string) => ({
      ...entry,
      relatedIds: [...new Set([...(entry.relatedIds ?? []), otherId])],
      updatedAt: new Date().toISOString(),
    })
    setKnowledge(prev => {
      const base = typeof target === 'string' ? prev : [target, ...prev]
      return base.map(entry =>
        entry.id === sourceId ? addLink(entry, targetId) : entry.id === targetId ? addLink(entry, sourceId) : entry,
      )
    })
    setSelected(prev => (prev && prev.id === sourceId ? addLink(prev, targetId) : prev))
  }

  // 评分审计：现有评分只改这一张卡（排期、复习历史，以及可选的 notes）；
  // 掌握度、次数和各类统计都由卡片派生，没有另一份日志。因此保存整卡
  // 评分前/后快照即可真正撤销。只保留最近一次，同步或其他操作改过同一张卡时拒绝覆盖。
  const ratingUndoRef = useRef<{ token: string; before: Knowledge; after: Knowledge; expiresAt: number } | null>(null)

  const rateKnowledge = (item: Knowledge, rating: Rating, note?: ReviewNote): string | null => {
    const current = knowledge.find(entry => entry.id === item.id)
    if (!current) return null
    const before = JSON.parse(JSON.stringify(current)) as Knowledge
    const rated = applyRating(current, rating) as Knowledge
    const updatedAt = new Date().toISOString()
    const after = {
      ...(note ? { ...rated, notes: [...(rated.notes ?? []), note].slice(-12) } : rated),
      updatedAt,
    }
    const token = newId()
    ratingUndoRef.current = {
      token,
      before,
      after: JSON.parse(JSON.stringify(after)) as Knowledge,
      expiresAt: Date.now() + 6500,
    }
    setKnowledge(prev => prev.map(entry => (entry.id === after.id ? after : entry)))
    setSelected(prev => (prev?.id === after.id ? after : prev))
    return token
  }

  const undoRateKnowledge = (token: string): 'ok' | 'busy' | 'unavailable' => {
    const undo = ratingUndoRef.current
    if (!undo || undo.token !== token || Date.now() > undo.expiresAt) return 'unavailable'
    if (syncInFlightRef.current) return 'busy'
    const current = knowledge.find(entry => entry.id === undo.before.id)
    if (!current || !sameJsonValue(current, undo.after)) return 'unavailable'
    ratingUndoRef.current = null
    const restored = { ...undo.before, updatedAt: new Date().toISOString() }
    setKnowledge(prev => prev.map(entry => (entry.id === undo.before.id ? restored : entry)))
    setSelected(prev => (prev?.id === undo.before.id ? restored : prev))
    return 'ok'
  }

  const saveWordExample = (item: Knowledge, fields: { phonetic: string; partOfSpeech: string; example: string; collocations: string; mnemonic: string }) => {
    const updatedAt = new Date().toISOString()
    const merge = (entry: Knowledge): Knowledge => ({
      ...entry,
      details: {
        ...(entry.details ?? {}),
        example: fields.example,
        ...(fields.phonetic ? { phonetic: fields.phonetic } : {}),
        ...(fields.partOfSpeech ? { partOfSpeech: fields.partOfSpeech } : {}),
        ...(fields.collocations ? { collocations: fields.collocations } : {}),
        ...(fields.mnemonic ? { mnemonic: fields.mnemonic } : {}),
      },
      updatedAt,
    })
    setKnowledge(prev => prev.map(entry => (entry.id === item.id ? merge(entry) : entry)))
    setSelected(prev => (prev && prev.id === item.id ? merge(prev) : prev))
  }

  const changeKnowledgeKind = (id: string, kind: 'memory' | 'understand') => {
    const updatedAt = new Date().toISOString()
    setKnowledge(prev => prev.map(entry => (entry.id === id ? { ...entry, kind, updatedAt } : entry)))
    setSelected(prev => (prev && prev.id === id ? { ...prev, kind, updatedAt } : prev))
  }

  // 待整理的记录 → AI 整理成正式卡片（保留原始笔记、复习记录和关联）
  const organizeWithAI = async (id: string) => {
    const entry = knowledge.find(item => item.id === id)
    if (!entry) return
    const raw = [entry.title, entry.content].map(text => (text || '').trim()).filter(Boolean)
    const source = [...new Set(raw)].join('\n\n')
    if (!source) throw new Error('这条记录是空的，先编辑写点内容吧')
    const card = await structureNote(source)
    const now = new Date()
    setKnowledge(prev => prev.map(item => item.id !== id ? item : {
      ...item,
      title: card.title,
      type: card.subject === '英语' ? '英语单词' : card.subject === '信息安全' ? '专业知识' : '自定义知识',
      category: card.subject,
      content: item.content || source,
      question: card.question,
      answer: card.answer,
      details: { ...(item.details ?? {}), points: card.points, pitfalls: card.pitfalls },
      stage: 'organized',
      kind: card.kind,
      updatedAt: now.toISOString(),
      nextReviewAt: item.nextReviewAt || (card.question.trim() && card.answer.trim() ? now.toISOString() : ''),
    }))
  }

  const updateCard = (id: string, patch: CardPatch) => {
    setKnowledge(prev =>
      prev.map(entry => {
        if (entry.id !== id) return entry
        const nextQuestion = patch.question
        const nextAnswer = patch.answer
        const shouldSchedule = !entry.nextReviewAt && nextQuestion && nextAnswer
        return {
          ...entry,
          updatedAt: new Date().toISOString(),
          title: patch.title,
          question: nextQuestion,
          answer: nextAnswer,
          format: formatOfFields(nextQuestion, entry.content),
          details: { ...(entry.details ?? {}), points: patch.points, pitfalls: patch.pitfalls },
          nextReviewAt: shouldSchedule ? new Date().toISOString() : entry.nextReviewAt,
        }
      }),
    )
    setSelected(prev => {
      if (!prev || prev.id !== id) return prev
      const shouldSchedule = !prev.nextReviewAt && patch.question && patch.answer
      return {
        ...prev,
        updatedAt: new Date().toISOString(),
        title: patch.title,
        question: patch.question,
        answer: patch.answer,
        format: formatOfFields(patch.question, prev.content),
        details: { ...(prev.details ?? {}), points: patch.points, pitfalls: patch.pitfalls },
        nextReviewAt: shouldSchedule ? new Date().toISOString() : prev.nextReviewAt,
      }
    })
  }

  const importWordCards = (rows: { word: string; meaning: string }[]) => {
    const now = new Date()
    const created: Knowledge[] = rows.map(row => ({
      id: newId(),
      title: row.word,
      type: '英语单词',
      category: '英语',
      tags: '',
      content: `${row.word}  ${row.meaning}`.trim(),
      question: `${row.word} 是什么意思？`,
      answer: row.meaning || '',
      details: {},
      relatedIds: [],
      stage: 'organized',
      kind: 'memory',
      createdAt: now.toLocaleDateString(),
      updatedAt: now.toISOString(),
      repetitions: 0,
      intervalDays: 0,
      easeFactor: 2,
      nextReviewAt: now.toISOString(),
      reviewHistory: [],
    }))
    setKnowledge(prev => [...created, ...prev])
  }

  const importBackup = (data: { knowledge: Knowledge[]; diary: DiaryEntry[] }) => {
    const existingKnowledge = new Set(knowledge.map(item => item.id))
    const existingDiary = new Set(diaryEntries.map(entry => entry.id))
    const addedKnowledge = data.knowledge.filter(item => item && item.id && !existingKnowledge.has(item.id))
    const addedDiary = data.diary.filter(entry => entry && entry.id && !existingDiary.has(entry.id))

    if (addedKnowledge.length) setKnowledge(prev => [...addedKnowledge, ...prev])
    if (addedDiary.length) setDiaryEntries(prev => [...addedDiary, ...prev])

    window.alert(
      `导入完成：新增 ${addedKnowledge.length} 条知识、${addedDiary.length} 条心事。` +
        (addedKnowledge.length !== data.knowledge.length || addedDiary.length !== data.diary.length
          ? '\n重复的记录已跳过。'
          : ''),
    )
  }

  const deleteKnowledgeItem = (id: string) => {
    if (!window.confirm('确定删除这条知识吗？删除后无法恢复。')) return
    const deletedAt = new Date().toISOString()
    setKnowledge(prev => prev.map(entry => (entry.id === id ? { ...entry, deletedAt, updatedAt: deletedAt } : entry)))
    setSelected(null)
    setPage('library')
  }

  const bulkUpdateKnowledge = (ids: string[], patch: { category?: string; kind?: 'memory' | 'understand' }) => {
    // 逐张更新 updatedAt：同步冲突时以「时间更新」的一份为准，避免被另一台设备的旧分类/类型盖掉。
    setKnowledge(prev => bulkPatchCards(prev, ids, patch))
  }

  const bulkDeleteKnowledge = (ids: string[]) => {
    if (!ids.length) return
    if (!window.confirm(`确定删除选中的 ${ids.length} 条吗？删除后无法恢复。`)) return
    const idSet = new Set(ids)
    const deletedAt = new Date().toISOString()
    setKnowledge(prev => prev.map(item => (idSet.has(item.id) ? { ...item, deletedAt, updatedAt: deletedAt } : item)))
  }

  const currentTemplate = getTemplateFields(form.type)
  const syncNotice =
    syncState.status === 'syncing'
      ? { text: '正在同步…', detail: describeSync(syncState), tone: 'working' as const }
      : syncState.status === 'offline'
        ? { text: '现在连不上服务器，改动先存在这台设备', detail: describeSync(syncState), tone: 'waiting' as const }
        : syncState.status === 'error'
          ? { text: '这次没同步上，改动还在这台设备里', detail: describeSync(syncState), tone: 'waiting' as const }
          : syncState.status === 'no-code'
            ? { text: '数据先存在这台设备', detail: describeSync(syncState), tone: 'waiting' as const }
            : hasUnsyncedChanges
              ? { text: '有改动还没同步', detail: describeSync(syncState), tone: 'waiting' as const }
              : null

  return (
    <Shell
      page={page}
      dueCount={reviewTotal}
      theme={theme}
      syncNotice={syncNotice}
      onNavigate={id => {
        setPage(id)
        setSelected(null)
        setShowAnswer(false)
      }}
      onCapture={openCapture}
      overlays={
        <>
          <ImportWordsSheet
            open={importOpen}
            onClose={() => setImportOpen(false)}
            onImport={importWordCards}
          />
          <CaptureSheet
            open={captureOpen}
            initialTab={captureTab}
            onClose={() => setCaptureOpen(false)}
            onSaveKnowledge={saveStructuredCard}
            onSaveHeart={saveHeartEntry}
            onSaveRaw={addQuickNoteToInbox}
            initialText={captureSeed}
          />
          {labOpen && (
            <LabSheet
              cards={liveKnowledge}
              seedId={labSeedId}
              onClose={() => setLabOpen(false)}
              onSave={saveLabResult}
            />
          )}
        </>
      }
    >

        {page === 'home' && (
          <TodayPage
            reviewTotal={reviewTotal}
            examDaysLeft={examDaysLeft}
            onCapture={openCapture}
            onQuickSave={addQuickNoteToInbox}
            onOpenReview={() => setPage('review')}
          />
        )}
        {page === 'library' && (
          <LibraryPage
            knowledge={liveKnowledge}
            onOpen={openKnowledgeDetail}
            onCapture={() => openCapture('knowledge')}
            onImportWords={() => setImportOpen(true)}
            onBulkUpdate={bulkUpdateKnowledge}
            onBulkDelete={bulkDeleteKnowledge}
          />
        )}
        {page === 'heart' && (
          <HeartPage
            diary={liveDiary}
            onWrite={() => openCapture('heart')}
          />
        )}

        {page === 'detail' && selected && (
          <DetailPage
            item={liveKnowledge.find(entry => entry.id === selected.id) ?? selected}
            onBack={() => {
              setSelected(null)
              setPage('library')
            }}
            onReview={() => startReview(selected)}
            onDelete={() => deleteKnowledgeItem(selected.id)}
            onChangeKind={kind => changeKnowledgeKind(selected.id, kind)}
            onSave={patch => updateCard(selected.id, patch)}
            onSaveWordExample={saveWordExample}
            onStartLab={() => openLab(selected.id)}
          >
            <StudyPanel
              key={`study-${dataVersion}`}
              item={liveKnowledge.find(entry => entry.id === selected.id) ?? selected}
              all={liveKnowledge}
              onAddCard={card => linkStudyCard(selected.id, card)}
              onLink={relatedId => linkStudyCard(selected.id, relatedId)}
              onOpen={id => {
                const target = liveKnowledge.find(entry => entry.id === id)
                if (target) openKnowledgeDetail(target)
              }}
              onOrganize={() => organizeWithAI(selected.id)}
            />
          </DetailPage>
        )}
        {/* 知识图谱页面 */}
        {page === 'review' && (
          <ReviewPage
            knowledge={liveKnowledge}
            dailyLimits={dailyLimits}
            onRate={rateKnowledge}
            onUndoRate={undoRateKnowledge}
            onOpenLibrary={() => setPage('library')}
            onSaveWordExample={saveWordExample}
            showExampleBeforeAnswer={showExampleBeforeAnswer}
            onToggleShowExampleBeforeAnswer={updateShowExampleBeforeAnswer}
            exams={exams}
            onStartLab={() => openLab(null)}
          />
        )}

        {page === 'ai-settings' && (
          <section className="page ai-settings-page">
            <div className="page-heading">
              <div>
                <p className="eyebrow">AI CONTROL CENTER</p>
                <h1>AI 用量与模型设置</h1>
                <p>优先使用低成本模型，记录每次调用，并在预算接近上限时自动保护。</p>
              </div>
              <button className="secondary-button" onClick={() => void refreshAIUsage()} disabled={aiUsageLoading}>{aiUsageLoading ? '正在刷新…' : '刷新用量'}</button>
            </div>

            <article className="ai-settings-card v2-theme-settings" style={{ marginBottom: 16 }}>
              <h2>外观主题</h2>
              <p>只换颜色和材质，版式与功能不变。选择只存在这台设备，刷新后仍会记得。</p>
              <div className="v2-theme-options" role="radiogroup" aria-label="外观主题">
                {([
                  { id: 'apple', name: '苹果玻璃', hint: '清透光晕' },
                  { id: 'paper', name: '暖白纸感', hint: '安静笔记本' },
                  { id: 'dark', name: '深色玻璃', hint: '晚上更柔和' },
                ] as { id: ProgressTheme; name: string; hint: string }[]).map(option => (
                  <button
                    key={option.id}
                    type="button"
                    role="radio"
                    aria-checked={theme === option.id}
                    className={`v2-theme-option is-${option.id} ${theme === option.id ? 'is-active' : ''}`}
                    onClick={() => {
                      setTheme(option.id)
                      saveTheme(option.id)
                    }}
                  >
                    <i aria-hidden="true"><b /></i>
                    <span><strong>{option.name}</strong><small>{option.hint}</small></span>
                    <em aria-hidden="true">{theme === option.id ? '✓' : ''}</em>
                  </button>
                ))}
              </div>
            </article>

            <article className="ai-settings-card" style={{ marginBottom: 16 }}>
              <h2>每日复习量</h2>
              <p>记忆和理解分别设每天最多新安排多少张。今天已经评过的会扣掉，做完刷新不会再补一批；评了「忘了」的卡到点还会回来重练，不占新卡的量。设置只存在这台设备。</p>
              {([
                { key: 'memory', label: '每天记忆', hint: '单词、端口、命令这类' },
                { key: 'understand', label: '每天理解', hint: '原理、机制这类要讲出来的' },
              ] as { key: keyof DailyReviewLimits; label: string; hint: string }[]).map(row => (
                <div key={row.key} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, padding: '10px 0' }}>
                  <span><strong>{row.label}</strong><br /><small>{row.hint}</small></span>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 10 }}>
                    <button type="button" className="secondary-button" aria-label={`${row.label}减少 5`} onClick={() => updateDailyLimits({ ...dailyLimits, [row.key]: Math.max(0, dailyLimits[row.key] - 5) })}>−5</button>
                    <strong style={{ minWidth: 44, textAlign: 'center' }}>{dailyLimits[row.key]} 张</strong>
                    <button type="button" className="secondary-button" aria-label={`${row.label}增加 5`} onClick={() => updateDailyLimits({ ...dailyLimits, [row.key]: Math.min(200, dailyLimits[row.key] + 5) })}>+5</button>
                  </span>
                </div>
              ))}
            
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, padding: '12px 0 2px', borderTop: '1px solid rgba(28,28,30,.08)', marginTop: 6 }}>
                <span><strong>答题前显示例句</strong><br /><small>单词卡正面显示挖空例句，不剧透释义</small></span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={showExampleBeforeAnswer}
                  aria-label="答题前显示例句"
                  className={`v2-switch${showExampleBeforeAnswer ? ' is-on' : ''}`}
                  onClick={() => updateShowExampleBeforeAnswer(!showExampleBeforeAnswer)}
                >
                  <span />
                </button>
              </div>
</article>

            <div style={{ marginBottom: 16 }}>
              <ExamSettings exams={exams} onChange={updateExams} />
            </div>

            <article className="ai-settings-card" style={{ marginBottom: 16 }}>
              <h2>访问码</h2>
              <p>访问码就是你的账号：AI 和数据同步都靠它。每个人的码对应自己的一份数据，换设备时填同一个码，数据就跟过来。本地运行时可以不填。</p>
              <p className="ai-setting-label" style={{ marginTop: 8 }}>数据同步：{describeSync(syncState)}</p>
              <label className="ai-setting-label">访问码
                <input
                  type="password"
                  autoComplete="off"
                  value={accessCode}
                  placeholder="例如：一串只有你知道的字母数字"
                  onChange={event => setAccessCode(event.target.value)}
                  onBlur={() => {
                    void refreshAIUsage()
                    void runSync()
                  }}
                />
              </label>
            </article>

            <div className="ai-settings-grid">
              <article className="ai-settings-card ai-model-card">
                <h2>模型选择</h2>
                <p>自动模式优先用通义千问处理日常任务，复杂讲解和成长回顾在 DeepSeek 已配置时优先交给 DeepSeek。</p>
                <label className="ai-setting-label">使用模式
                  <select value={aiSettings.mode} onChange={event => setAiSettings(prev => ({ ...prev, mode: event.target.value as AISettings['mode'] }))}>
                    <option value="auto">自动选择（推荐）</option>
                    <option value="manual">手动选择</option>
                  </select>
                </label>
                {aiSettings.mode === 'manual' && (
                  <label className="ai-setting-label">指定模型
                    <select value={aiSettings.provider} onChange={event => setAiSettings(prev => ({ ...prev, provider: event.target.value as AISettings['provider'] }))}>
                      <option value="qwen">通义千问</option>
                      <option value="deepseek">DeepSeek Flash</option>
                    </select>
                  </label>
                )}
                <div className="ai-provider-status">
                  <div><span className={aiUsage?.providers.qwen.available ? 'status-dot online' : 'status-dot'} />通义千问 <strong>{aiUsage?.providers.qwen.available ? '已配置' : '未配置'}</strong><small>{aiUsage?.providers.qwen.model || '检查密钥配置'}</small></div>
                  <div><span className={aiUsage?.providers.deepseek.available ? 'status-dot online' : 'status-dot'} />DeepSeek <strong>{aiUsage?.providers.deepseek.available ? '已配置' : '尚未配置'}</strong><small>{aiUsage?.providers.deepseek.model || 'deepseek-flash'}</small></div>
                </div>
              </article>

              <article className="ai-settings-card ai-budget-card">
                <h2>月度预算保护</h2>
                <div className="ai-budget-number">¥{(aiUsage?.usage.estimatedCostCny ?? 0).toFixed(2)} <span>/ ¥{(aiUsage?.usage.monthlyBudgetCny ?? 20).toFixed(2)}</span></div>
                <div className="ai-budget-track"><span style={{ width: `${Math.min(100, ((aiUsage?.usage.estimatedCostCny ?? 0) / (aiUsage?.usage.monthlyBudgetCny || 20)) * 100)}%` }} /></div>
                <p>预计剩余 ¥{(aiUsage?.usage.remainingCny ?? 20).toFixed(2)}。达到 ¥15 提醒，达到 ¥18 默认暂停，¥20 为硬上限。</p>
                <p>¥18–¥20 的备用额度只能由服务器配置开启（server/.env 里 AI_ALLOW_RESERVE_BUDGET=true），在网页上关不掉也开不了。</p>
              </article>
            </div>

            <div className="ai-usage-stats">
              <article><span>本月调用</span><strong>{aiUsage?.usage.calls ?? '—'} <small>/ {aiUsage?.usage.monthlyCallLimit ?? 800}</small></strong></article>
              <article><span>今日调用</span><strong>{aiUsage?.usage.todayCalls ?? '—'} <small>/ {aiUsage?.usage.dailyCallLimit ?? 120}</small></strong></article>
              <article><span>输入 Token</span><strong>{(aiUsage?.usage.inputTokens ?? 0).toLocaleString('zh-CN')}</strong></article>
              <article><span>输出 Token</span><strong>{(aiUsage?.usage.outputTokens ?? 0).toLocaleString('zh-CN')}</strong></article>
              <article><span>图片生成</span><strong>{aiUsage?.usage.imageCalls ?? '—'} <small>/ {aiUsage?.usage.imageLimit ?? 10}</small></strong></article>
            </div>

            {aiUsageError && <div className="progress-error">{aiUsageError}</div>}
            {aiUsage && (
              <div className="ai-settings-grid">
                <article className="ai-settings-card">
                  <h2>各模型费用（估算）</h2>
                  {aiUsage.usage.providerCosts.length ? aiUsage.usage.providerCosts.map(item => <div className="ai-cost-row" key={item.provider}><span>{item.provider === 'qwen' ? '通义千问' : item.provider === 'deepseek' ? 'DeepSeek' : item.provider}</span><strong>¥{item.costCny.toFixed(4)}</strong></div>) : <p className="ai-muted">本月还没有 AI 调用记录。</p>}
                </article>
                <article className="ai-settings-card">
                  <h2>各功能费用（估算）</h2>
                  {aiUsage.usage.featureCosts.length ? aiUsage.usage.featureCosts.map(item => <div className="ai-cost-row" key={item.feature}><span>{({ explain: '知识讲解', expand: '知识拓展', quiz: '练习生成', related: '知识关联', grade: '练习批改', teachback: '费曼复述', growthReview: '成长回顾', organize: '知识整理', image: '图片生成' } as Record<string, string>)[item.feature] || item.feature}</span><strong>¥{item.costCny.toFixed(4)}</strong></div>) : <p className="ai-muted">暂无功能费用记录。</p>}
                </article>
              </div>
            )}
            <p className="ai-usage-footnote">{aiUsage?.pricingNote || '费用为估算值，实际扣费以阿里云和 DeepSeek 控制台为准。'} 用量账本保存在本机 server/data/ai-usage.json；请勿删除该文件，否则本地统计会重新开始。API Key 只保存在 server/.env，不要上传或分享。</p>
          </section>
        )}

        {page === 'progress' && (
          <ProgressPage
            key={`progress-${dataVersion}`}
            syncLabel={describeSync(syncState)}
            knowledge={liveKnowledge}
            diary={liveDiary}
            streak={recordStreak}
            onImportData={importBackup}
            onOpenKnowledge={id => {
              const item = liveKnowledge.find(entry => entry.id === id)
              if (item) openKnowledgeDetail(item)
            }}
          />
        )}
    </Shell>
  )
}

export default App
