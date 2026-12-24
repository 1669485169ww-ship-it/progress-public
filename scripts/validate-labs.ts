// 运行：node --test scripts/validate-labs.ts
import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Knowledge, LabRecord } from '../src/app/model.ts'
import {
  appendLabRecords,
  MAX_LAB_RECORDS,
  parseGeneratedLab,
  parseLabEvaluation,
  selectLabCards,
  weekLabCount,
} from '../src/app/labs.ts'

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

const lab = (at: string, title = '实验'): LabRecord => ({ at, title, result: 'done' })
const now = new Date(2026, 11, 16, 12, 0, 0)

test('选材：没有信息安全卡片时返回空', () => {
  const cards = [
    card('en', { category: '英语' }),
    card('other', { category: '其他' }),
  ]
  assert.deepEqual(selectLabCards(cards, now), [])
})

test('选材：不足 3 张就返回现有的', () => {
  const cards = [
    card('a', { createdAt: '2026-12-01T00:00:00.000Z' }),
    card('b', { createdAt: '2026-12-10T00:00:00.000Z' }),
  ]
  assert.deepEqual(selectLabCards(cards, now).map(item => item.id), ['b', 'a'])
})

test('选材：优先最近新建且没做过实验的，其次到期且掌握度最低的', () => {
  const cards = [
    card('old', { createdAt: '2026-11-01T00:00:00.000Z' }),
    card('recent', { createdAt: '2026-12-10T00:00:00.000Z' }),
    card('dueDone', {
      createdAt: '2026-10-01T00:00:00.000Z',
      labs: [lab('2026-12-01T00:00:00.000Z')],
      nextReviewAt: '2026-12-14T00:00:00.000Z',
    }),
    card('futureDone', {
      createdAt: '2026-10-01T00:00:00.000Z',
      labs: [lab('2026-12-01T00:00:00.000Z')],
      nextReviewAt: '2026-12-20T00:00:00.000Z',
    }),
  ]
  assert.deepEqual(selectLabCards(cards, now).map(item => item.id), ['recent', 'old', 'dueDone'])
})

test('选材：全部做过实验时只从到期卡片里取（按掌握度低的先）', () => {
  const cards = [
    card('a', { labs: [lab('2026-12-01T00:00:00.000Z')], nextReviewAt: '2026-12-14T00:00:00.000Z', intervalDays: 20, reviewHistory: [{ reviewedAt: '2026-12-01T00:00:00.000Z', rating: 'good', intervalDays: 20 }] }),
    card('b', { labs: [lab('2026-12-01T00:00:00.000Z')], nextReviewAt: '2026-12-15T00:00:00.000Z' }),
    card('c', { labs: [lab('2026-12-01T00:00:00.000Z')], nextReviewAt: '2026-12-20T00:00:00.000Z' }),
  ]
  const picked = selectLabCards(cards, now).map(item => item.id)
  assert.deepEqual(picked, ['b', 'a']) // c 还没到期
})

test('选材：全部做过且都未到期时不选', () => {
  const cards = [
    card('a', { labs: [lab('2026-12-01T00:00:00.000Z')], nextReviewAt: '2026-12-20T00:00:00.000Z' }),
  ]
  assert.deepEqual(selectLabCards(cards, now), [])
})

test('选材：详情页进入时，指定的那张卡排第一', () => {
  const cards = [
    card('recent', { createdAt: '2026-12-10T00:00:00.000Z' }),
    card('seed', { createdAt: '2026-11-01T00:00:00.000Z' }),
  ]
  assert.deepEqual(selectLabCards(cards, now, 3, 'seed').map(item => item.id), ['seed', 'recent'])
})

test('本周动手：按本地日期统计，同一场实验只算一次', () => {
  // 2026-12-16 是周三；本周从 2026-12-14（周一）00:00 本地时间开始
  const local = (y: number, m: number, d: number, h = 0, min = 0, s = 0) => new Date(y, m - 1, d, h, min, s).toISOString()
  const localCards = [
    card('a', {
      labs: [
        lab(local(2026, 12, 14), '周一实验'),
        lab(local(2026, 12, 13, 23, 59), '上周实验'),
        lab(local(2026, 12, 16, 12), '今天实验'),
        lab(local(2026, 12, 16, 12, 0, 1), '未来时间'),
      ],
    }),
    card('b', { labs: [lab(local(2026, 12, 14), '周一实验')] }),
  ]
  const localNow = new Date(2026, 11, 16, 12, 0, 0)
  assert.equal(weekLabCount(localCards, localNow), 2)
})

test('追加实验记录：更新 updatedAt，最多保留 10 条', () => {
  const record: LabRecord = { at: '2026-12-16T04:00:00.000Z', title: '新实验', result: 'done' }
  const a = card('a')
  const b = card('b')
  const updated = appendLabRecords([a, b], ['a'], record)
  assert.equal(updated[0].labs?.length, 1)
  assert.equal(updated[0].updatedAt, record.at)
  assert.equal(updated[1].labs, undefined)
  assert.equal(updated[1].updatedAt, undefined)

  const full = card('full', {
    labs: Array.from({ length: MAX_LAB_RECORDS }, (_, index) => lab(`2026-12-${String(index + 1).padStart(2, '0')}T00:00:00.000Z`, `旧${index}`)),
  })
  const capped = appendLabRecords([full], ['full'], record)[0]
  assert.equal(capped.labs?.length, MAX_LAB_RECORDS)
  assert.equal(capped.labs?.[MAX_LAB_RECORDS - 1].title, '新实验')
  assert.equal(capped.labs?.[0].title, '旧1')
})

test('清洗 AI 返回的实验 JSON', () => {
  const parsed = parseGeneratedLab({
    title: ' 观察 TCP 三次握手 ',
    goal: '用抓包验证',
    environment: '本机 + 虚拟机',
    steps: ['a `ping 127.0.0.1`', 'b', 'c', 'd', 'e', 'f', 'g'],
    checkpoints: ['看到 SYN'],
    expected: '三次握手',
    risk: '没有破坏性操作',
  })
  assert.equal(parsed.title, '观察 TCP 三次握手')
  assert.equal(parsed.steps.length, 6)
  assert.throws(() => parseGeneratedLab({ title: 'x', steps: ['1', '2'] }))
  assert.throws(() => parseGeneratedLab({ title: '', steps: ['1', '2', '3'] }))
})

test('清洗 AI 返回的评价 JSON', () => {
  assert.deepEqual(
    parseLabEvaluation({ verdict: 'pass', feedback: '看到了 SYN', missing: ['补一张截图'] }),
    { verdict: 'pass', feedback: '看到了 SYN', missing: ['补一张截图'] },
  )
  assert.throws(() => parseLabEvaluation({ verdict: 'unknown', feedback: 'x', missing: [] }))
})
