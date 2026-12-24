// 运行：node --test scripts/validate-core.ts
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { applyRating, masteryOf } from '../src/app/model.ts'
import type { Knowledge } from '../src/app/model.ts'
import { mergeData } from '../src/app/sync.ts'

function card(overrides: Partial<Knowledge> = {}): Knowledge {
  return {
    id: 'k1',
    title: '测试卡片',
    type: '专业知识',
    category: '信息安全',
    tags: '',
    content: '内容',
    question: '问题？',
    answer: '答案',
    createdAt: '2026-12-01T00:00:00.000Z',
    kind: 'memory',
    repetitions: 0,
    intervalDays: 0,
    easeFactor: 2,
    reviewHistory: [],
    ...overrides,
  }
}

const now = new Date('2026-12-15T00:00:00.000Z')
const noJitter = () => 0.5

test('记忆类第一次和第二次 good 用起步间隔', () => {
  const first = applyRating(card(), 'good', now, noJitter)
  assert.equal(first.repetitions, 1)
  assert.equal(first.intervalDays, 2)
  const second = applyRating(first, 'good', now, noJitter)
  assert.equal(second.intervalDays, 5)
  const third = applyRating(second, 'good', now, noJitter)
  assert.ok(third.intervalDays >= 10, `第三次间隔应约为 5×ease，实际 ${third.intervalDays}`)
})

test('hard 用原间隔×1.2，不再把成熟卡片打回起点', () => {
  const mature = card({ repetitions: 5, intervalDays: 30, easeFactor: 2.3 })
  const rated = applyRating(mature, 'hard', now, noJitter)
  assert.equal(rated.intervalDays, 36)
  assert.equal(rated.easeFactor, 2.15)
  const fresh = applyRating(card(), 'hard', now, noJitter)
  assert.ok(fresh.intervalDays >= 1, '新卡片 hard 至少 1 天')
})

test('again 降 ease（下限 1.3），清零连续答对', () => {
  const rated = applyRating(card({ repetitions: 4, intervalDays: 20, easeFactor: 2 }), 'again', now, noJitter)
  assert.equal(rated.easeFactor, 1.8)
  assert.equal(rated.repetitions, 0)
  assert.ok(rated.intervalDays < 1 / 24, 'again 应退回几分钟间隔')
  const lowEase = applyRating(card({ easeFactor: 1.35 }), 'again', now, noJitter)
  assert.equal(lowEase.easeFactor, 1.3)
})

test('间隔带 ±10% 抖动（同一批卡片不会同日到期）', () => {
  const low = applyRating(card(), 'good', now, () => 0)
  const high = applyRating(card(), 'good', now, () => 1)
  assert.equal(low.intervalDays, 1.8)
  assert.equal(high.intervalDays, 2.2)
})

test('掌握度：忘了要扣分，连续答对才提高', () => {
  const base = card()
  assert.equal(masteryOf(base), 0)

  const again1 = applyRating(base, 'again', now)
  assert.equal(masteryOf(again1), 0, '只复习一次且忘了，不能显示掌握')

  let againCard = base
  for (let i = 0; i < 5; i++) againCard = applyRating(againCard, 'again', now)
  assert.equal(masteryOf(againCard), 0, '连点 5 次忘了仍应是 0')

  let goodCard = base
  for (let i = 0; i < 4; i++) goodCard = applyRating(goodCard, 'good', now, noJitter)
  assert.ok(masteryOf(goodCard) >= 60, `连续答对 4 次应明显提高，实际 ${masteryOf(goodCard)}`)

  const hardCard = applyRating(card({ repetitions: 4, intervalDays: 30 }), 'hard', now, noJitter)
  assert.ok(masteryOf(hardCard) > 0)
})

test('同步合并：同 id 按 updatedAt 取新，时间相同保留本机', () => {
  const localNew = card({ id: 'a', title: '本机新', updatedAt: '2026-12-15T03:00:00.000Z' })
  const serverOld = card({ id: 'a', title: '服务器旧', updatedAt: '2026-12-15T01:00:00.000Z' })
  const merged = mergeData(
    { 'progress-knowledge': [localNew] },
    { 'progress-knowledge': [serverOld] },
  ) as { 'progress-knowledge': Knowledge[] }
  assert.equal(merged['progress-knowledge'][0].title, '本机新')

  const localOld = card({ id: 'a', title: '本机旧', updatedAt: '2026-12-15T01:00:00.000Z' })
  const serverNew = card({ id: 'a', title: '服务器新', updatedAt: '2026-12-15T02:00:00.000Z' })
  const merged2 = mergeData(
    { 'progress-knowledge': [localOld] },
    { 'progress-knowledge': [serverNew] },
  ) as { 'progress-knowledge': Knowledge[] }
  assert.equal(merged2['progress-knowledge'][0].title, '服务器新')

  const tieLocal = card({ id: 'b', title: '同时间本机', updatedAt: '2026-12-15T02:00:00.000Z' })
  const tieServer = card({ id: 'b', title: '同时间服务器', updatedAt: '2026-12-15T02:00:00.000Z' })
  const merged3 = mergeData(
    { 'progress-knowledge': [tieLocal] },
    { 'progress-knowledge': [tieServer] },
  ) as { 'progress-knowledge': Knowledge[] }
  assert.equal(merged3['progress-knowledge'][0].title, '同时间本机')
})

test('同步合并：两台都复习了同一张卡，复习历史取并集', () => {
  const newerAt = '2026-12-15T05:00:00.000Z'
  const local = card({
    id: 'a',
    updatedAt: newerAt,
    reviewHistory: [{ reviewedAt: '2026-12-14T01:00:00.000Z', rating: 'good', intervalDays: 2 }],
  })
  const server = card({
    id: 'a',
    updatedAt: '2026-12-14T05:00:00.000Z',
    reviewHistory: [{ reviewedAt: '2026-12-13T01:00:00.000Z', rating: 'again', intervalDays: 0.0035 }],
  })
  const merged = mergeData(
    { 'progress-knowledge': [local] },
    { 'progress-knowledge': [server] },
  ) as { 'progress-knowledge': Knowledge[] }
  const history = merged['progress-knowledge'][0].reviewHistory ?? []
  assert.equal(history.length, 2)
  assert.equal(history[0].rating, 'again')
  assert.equal(history[1].rating, 'good')
})

test('同步合并：删除（软删除）不会被旧副本复活', () => {
  const deleted = card({ id: 'a', deletedAt: '2026-12-15T02:00:00.000Z', updatedAt: '2026-12-15T02:00:00.000Z' })
  const aliveOld = card({ id: 'a', updatedAt: '2026-12-14T02:00:00.000Z' })
  const merged = mergeData(
    { 'progress-knowledge': [aliveOld] },
    { 'progress-knowledge': [deleted] },
  ) as { 'progress-knowledge': Knowledge[] }
  assert.equal(merged['progress-knowledge'].length, 1)
  assert.ok(merged['progress-knowledge'][0].deletedAt, '较新的删除标记应生效')

  // 90 天以前的删除标记会被清理
  const oldDate = new Date(Date.now() - 100 * 24 * 60 * 60 * 1000).toISOString()
  const oldTombstone = card({ id: 'old', deletedAt: oldDate, updatedAt: oldDate })
  const merged2 = mergeData(
    { 'progress-knowledge': [oldTombstone] },
    { 'progress-knowledge': [] },
  ) as { 'progress-knowledge': Knowledge[] }
  assert.equal(merged2['progress-knowledge'].length, 0)
})
