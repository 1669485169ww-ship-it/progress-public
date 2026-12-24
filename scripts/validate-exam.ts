// 运行：node --test scripts/validate-exam.ts
import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Knowledge, ReviewRecord } from '../src/app/model.ts'
import {
  activeExam,
  buildExamQueue,
  daysUntilExam,
  examQuota,
  examRemainingQuota,
  examSummary,
  isExamMet,
  localDateKey,
  reviewedTodayIds,
} from '../src/app/exam.ts'
import type { Exam } from '../src/app/exam.ts'

function card(id: string, overrides: Partial<Knowledge> = {}): Knowledge {
  return {
    id,
    title: id,
    type: '专业知识',
    category: '信息安全',
    tags: '',
    content: '内容',
    question: '问题？',
    answer: '答案',
    createdAt: '2026-12-01T00:00:00.000Z',
    nextReviewAt: '',
    repetitions: 0,
    intervalDays: 0,
    easeFactor: 2,
    reviewHistory: [],
    ...overrides,
  }
}

function review(at: string, rating: 'again' | 'hard' | 'good', intervalDays = 1): ReviewRecord {
  return { reviewedAt: at, rating, intervalDays }
}

const now = new Date(2026, 11, 15, 10, 0, 0) // 本地 2026-12-15
const exam: Exam = {
  id: 'e1',
  name: '期末信息安全',
  date: '2026-12-25',
  subjects: ['信息安全'],
  createdAt: '2026-12-01T00:00:00.000Z',
}

test('本地日期：不用 toISOString 的 UTC 日期', () => {
  const localMidnight = new Date(2026, 11, 15, 0, 30, 0)
  assert.equal(localDateKey(localMidnight), '2026-12-15')
  assert.equal(daysUntilExam(exam, now), 10)
})

test('配额：60 张没复习、10 天后考试 → 6（ceil(60/10)）', () => {
  const cards = Array.from({ length: 60 }, (_, index) => card(`k${index}`))
  assert.equal(examQuota(cards, exam, now), 6)
  const summary = examSummary(cards, exam, now)
  assert.equal(summary.total, 60)
  assert.equal(summary.met, 0)
  assert.equal(summary.quota, 6)
})

test('配额上限：不足 5 张时不强制最少 5 张，按 ceil(未达标/剩余天数) 且不超合格卡数', () => {
  const cards = [card('a'), card('b'), card('c')]
  // 3 张未达标、10 天 → ceil(3/10)=1；不再是硬下限 5，也不虚增到合格卡数
  assert.equal(examQuota(cards, exam, now), 1)
})

test('考试数字统一：待整理 / 无问答 / 已删除的卡不计入建议、分母和队列', () => {
  const cards = [
    card('ok'),
    card('inbox', { stage: 'inbox' }),
    card('noQuestion', { question: '' }),
    card('noAnswer', { answer: '' }),
    card('deleted', { deletedAt: '2026-12-10T00:00:00.000Z' }),
    card('otherSubject', { category: '英语' }),
  ]
  const summary = examSummary(cards, exam, now)
  assert.equal(summary.total, 1, '合格卡只有 1 张')
  assert.equal(summary.quota, 1, '建议张数不超过合格卡数')
  assert.equal(summary.queue.length, 1, '实际队列与建议、分母同源')
  assert.equal(summary.queue[0].id, 'ok')
})

test('数字统一：没有合格卡时全部为 0，不显示虚假数字', () => {
  const cards = [card('inbox', { stage: 'inbox' }), card('noQ', { question: '' })]
  const summary = examSummary(cards, exam, now)
  assert.equal(summary.total, 0)
  assert.equal(summary.quota, 0)
  assert.deepEqual(summary.queue, [])
})

test('考试队列：从没复习、掌握度低、或下次复习晚于考前一天都会进队列', () => {
  const mastered: ReviewRecord[] = [
    review('2026-12-05T00:00:00.000Z', 'good', 60),
    review('2026-12-06T00:00:00.000Z', 'good', 60),
    review('2026-12-07T00:00:00.000Z', 'good', 60),
    review('2026-12-08T00:00:00.000Z', 'good', 60),
    review('2026-12-09T00:00:00.000Z', 'good', 60),
  ]
  const cards = [
    card('never', { nextReviewAt: '2026-12-20T00:00:00.000Z' }),
    card('dueBefore', {
      reviewHistory: mastered,
      intervalDays: 60,
      nextReviewAt: new Date(2026, 11, 24, 9, 0, 0).toISOString(), // 考前一天
    }),
    card('late', {
      reviewHistory: mastered,
      intervalDays: 60,
      nextReviewAt: new Date(2026, 11, 25, 9, 0, 0).toISOString(), // 考试当天 → 晚于考前一天
    }),
    card('otherSubject', { category: '英语' }),
    card('low', {
      reviewHistory: [review('2026-12-05T00:00:00.000Z', 'again', 0.003)],
      intervalDays: 0,
      nextReviewAt: new Date(2026, 11, 20, 9, 0, 0).toISOString(),
    }),
  ]
  const ids = buildExamQueue(cards, exam, now).map(item => item.id)
  assert.ok(ids.includes('never'))
  assert.ok(ids.includes('late'), '下次复习晚于考试前一天的卡要进队列')
  assert.ok(ids.includes('low'), '掌握度 < 60 的卡要进队列')
  assert.equal(ids.includes('dueBefore'), false, '考前一天会到期的卡不用提前拉进考试队列')
  assert.equal(ids.includes('otherSubject'), false, '其他科目不进队列')
})

test('考试队列：按掌握度从低到高排序', () => {
  const cards = [
    card('low', { intervalDays: 0, reviewHistory: [] }),
    card('high', {
      reviewHistory: [
        review('2026-12-05T00:00:00.000Z', 'good', 60),
        review('2026-12-06T00:00:00.000Z', 'good', 60),
        review('2026-12-07T00:00:00.000Z', 'good', 60),
      ],
      intervalDays: 60,
      nextReviewAt: new Date(2026, 11, 25, 9, 0, 0).toISOString(),
    }),
  ]
  assert.deepEqual(buildExamQueue(cards, exam, now).map(item => item.id), ['low', 'high'])
})

test('考试当天及之后返回空；考试日期过后自动隐藏', () => {
  const cards = [card('a')]
  const examDay = new Date(2026, 11, 25, 0, 30, 0) // 本地 12-25 00:30（UTC 还是 12-24）
  assert.deepEqual(buildExamQueue(cards, exam, examDay), [])
  assert.deepEqual(buildExamQueue(cards, exam, new Date(2026, 11, 26, 9, 0, 0)), [])
  assert.equal(activeExam([exam], new Date(2026, 11, 22, 9, 0, 0))?.id, 'e1')
  assert.equal(activeExam([exam], new Date(2026, 11, 25, 0, 30, 0))?.id, 'e1')
  assert.equal(activeExam([exam], new Date(2026, 11, 26, 0, 30, 0)), null)
})

test('达标：考试创建后至少复习 2 次且最近一次不是「忘了」', () => {
  const createdAt = exam.createdAt
  const after = (at: string) => review(at, 'good', 2)
  assert.equal(isExamMet(card('a', { reviewHistory: [after('2026-12-10T00:00:00.000Z')] }), exam), false)
  assert.equal(
    isExamMet(card('b', { reviewHistory: [after('2026-12-10T00:00:00.000Z'), after('2026-12-11T00:00:00.000Z')] }), exam),
    true,
  )
  assert.equal(
    isExamMet(
      card('c', {
        reviewHistory: [after('2026-12-10T00:00:00.000Z'), review('2026-12-11T00:00:00.000Z', 'again', 0.003)],
      }),
      exam,
    ),
    false,
  )
  // 考试创建之前的是旧复习，不算
  const before = [after('2026-11-01T00:00:00.000Z'), after('2026-11-02T00:00:00.000Z')]
  assert.equal(isExamMet(card('d', { reviewHistory: before }), exam), false)
  assert.ok(createdAt)
})

test('全部达标时配额为 0', () => {
  const met = [
    review('2026-12-10T00:00:00.000Z', 'good', 2),
    review('2026-12-11T00:00:00.000Z', 'good', 5),
  ]
  const cards = [card('a', { reviewHistory: met }), card('b', { reviewHistory: met })]
  assert.equal(examQuota(cards, exam, now), 0)
})

test('全部达标且下次复习在考试后：配额 0、队列必须为空（不再误显示为有卡要复习）', () => {
  // 达标卡若被排到考试之后，旧逻辑里 buildExamQueue 的 dueTooLate 分支仍会把它拉进队列；
  // 但配额已为 0， examsSummary 传 0 时必须得到空队列。
  const met = [
    review('2026-12-10T00:00:00.000Z', 'good', 2),
    review('2026-12-11T00:00:00.000Z', 'good', 5),
  ]
  const cards = [
    card('a', { reviewHistory: met, nextReviewAt: '2026-12-28T00:00:00.000Z' }),
    card('b', { reviewHistory: met, nextReviewAt: '2026-12-30T00:00:00.000Z' }),
  ]
  const summary = examSummary(cards, exam, now)
  assert.equal(summary.met, 2, '两张都达标')
  assert.equal(summary.quota, 0, '全部达标 → 配额 0')
  assert.deepEqual(summary.queue, [], '配额 0 → 队列必须为空')
  // 直接调用：不传上限仍是完整查询（含 dueTooLate 卡）；传 0 必须空。
  assert.ok(buildExamQueue(cards, exam, now).length > 0, '未传上限时保持既有查询语义')
  assert.deepEqual(buildExamQueue(cards, exam, now, 0), [], '显式 0 → 空')
})

/* ---------- 今日剩余配额（按本地日期去重） ---------- */

test('今日已评唯一合格卡：按本地日期统计，同一张卡当天多次只算一张', () => {
  // now 是本地 2026-12-15 10:00；用本地时间生成今天的 ISO，确保落在同一本地日。
  const morning = new Date(2026, 11, 15, 8, 0, 0).toISOString()
  const night = new Date(2026, 11, 15, 9, 30, 0).toISOString()
  const yesterday = new Date(2026, 11, 14, 20, 0, 0).toISOString()
  const cards = [
    card('a', { reviewHistory: [review(morning, 'good'), review(night, 'good')] }), // 今天评 2 次 → 1 张
    card('b', { reviewHistory: [review(morning, 'good')] }), // 今天 1 次 → 1 张
    card('c', { reviewHistory: [review(yesterday, 'good')] }), // 昨天 → 不算
    card('d', { reviewHistory: [] }), // 没评过 → 不算
  ]
  const ids = reviewedTodayIds(cards, exam, now)
  assert.deepEqual([...ids].sort(), ['a', 'b'])
})

test('今日剩余配额 = max(0, 今日建议数 - 今天已评唯一合格卡数)', () => {
  // 3 张未达标、10 天 → 建议 ceil(3/10)=1。今天已评 2 张 → 剩余 0。
  const todayIso = new Date(2026, 11, 15, 8, 0, 0).toISOString()
  const three = [card('a'), card('b'), card('c')]
  assert.equal(examQuota(three, exam, now), 1, '今日建议数为 1')
  const evaluated = [
    card('a', { reviewHistory: [review(todayIso, 'good')] }),
    card('b', { reviewHistory: [review(todayIso, 'good')] }),
    card('c'),
  ]
  assert.equal(reviewedTodayIds(evaluated, exam, now).size, 2)
  assert.equal(examRemainingQuota(evaluated, exam, now), 0, '已评 2 > 建议 1 → 剩余 0')
  assert.equal(examSummary(evaluated, exam, now).quota, 0, '首页显示用的是剩余配额')
})

test('今日评满配额后队列为空；只评一部分时队列只剩余额度且不含已评卡', () => {
  // 10 张未达标、10 天 → 建议 1。先造一个建议数更大的场景更利于观察截断：
  // 用 60 张 → 建议 6。
  const todayIso = new Date(2026, 11, 15, 8, 0, 0).toISOString()
  const all = Array.from({ length: 60 }, (_, index) => card(`k${index}`))
  // 只评 2 张 → 剩余 6-2=4
  const partial = all.map((item, index) =>
    index < 2 ? { ...item, reviewHistory: [review(todayIso, 'good')] } : item,
  )
  const sPartial = examSummary(partial, exam, now)
  assert.equal(sPartial.quota, 4, '剩余配额 4')
  assert.equal(sPartial.queue.length, 4, '队列只剩余额度')
  assert.ok(sPartial.queue.every(item => item.id !== 'k0' && item.id !== 'k1'), '队列不含今天已评卡')

  // 评满 6 张 → 剩余 0，队列空
  const full = all.map((item, index) =>
    index < 6 ? { ...item, reviewHistory: [review(todayIso, 'good')] } : item,
  )
  const sFull = examSummary(full, exam, now)
  assert.equal(sFull.quota, 0)
  assert.deepEqual(sFull.queue, [], '评满配额后队列为空')
})
