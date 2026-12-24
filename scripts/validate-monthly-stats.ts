// Node >= 22.18 原生类型剥离；运行：node --test scripts/validate-monthly-stats.ts
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { computeMonthlyStats, parseDate } from '../src/stats/monthlyStats.ts'

const month = { year: 2026, month: 12 }
const utc = { timeZone: 'UTC' }
const dec4 = { year: 2026, month: 12, day: 4 }

for (const value of ['2026-12-04', '2026/12/4', '2026.12.04', '2026年12月4日', '2026年 12月 4日', '\u200e2026/12/4\u200f']) {
  test(`完整旧日期：${value}`, () => assert.deepEqual(parseDate(value, 'UTC'), dec4))
}
for (const value of ['2026-12-04T03:44:50.488Z', '2026-12-04T11:44:50+08:00', '2026-12-04T03:44Z']) {
  test(`ISO 时间：${value}`, () => assert.deepEqual(parseDate(value, 'UTC'), dec4))
}
test('本机 toLocaleDateString 常见无歧义格式', () => {
  const date = new Date(2026, 11, 24)
  for (const locale of ['zh-CN', 'en-US', 'en-GB', 'de-DE']) {
    assert.deepEqual(parseDate(date.toLocaleDateString(locale)), { year: 2026, month: 12, day: 24 })
  }
})
test('年份在后格式只解析无歧义月日；相同月日可接受', () => {
  assert.deepEqual(parseDate('13/05/2026'), { year: 2026, month: 5, day: 13 })
  assert.deepEqual(parseDate('05/13/2026'), { year: 2026, month: 5, day: 13 })
  assert.deepEqual(parseDate('05/05/2026'), { year: 2026, month: 5, day: 5 })
  assert.equal(parseDate('12/10/2026'), null)
})
for (const value of [
  '', '  ', 'garbage', '2026', '2026/12', '2026年12月',
  '2026-02-29', '2026-04-31', '1900-02-29', '2026-00-01', '2026-13-01',
  '2026-12-00', '2026-12-32', '2026/12.04', '2026-12-04garbage',
  '2026年12月4日garbage', '2026/12/04garbage', '31/31/2026',
  '2026-02-30T12:00:00Z', '2026-12-04T24:00:00Z',
  '2026-12-04T12:60:00Z', '2026-12-04T12:00:60Z',
  '2026-12-04T12:00:00+24:00', '2026-12-04T12:00:00+08:60',
  '2026-12-04T12:00:00', undefined, null, 123,
]) {
  test(`拒绝非法、含糊或不完整日期：${String(value)}`, () => assert.equal(parseDate(value), null))
}
test('真实闰年和世纪规则', () => {
  assert.deepEqual(parseDate('2024-02-29'), { year: 2024, month: 2, day: 29 })
  assert.deepEqual(parseDate('2000-02-29'), { year: 2000, month: 2, day: 29 })
})
test('时区转换越过支持的年份范围时不错误归年', () => {
  assert.equal(parseDate('0001-01-01T00:00:00+01:00', 'UTC'), null)
  assert.equal(parseDate('9999-12-31T23:30:00Z', 'Asia/Shanghai'), null)
})
test('ISO 以目标时区归月，而不是截取 UTC 日期', () => {
  const entry = [{ createdAt: '2026-11-30T16:30:00Z' }]
  assert.equal(computeMonthlyStats(month, entry, [], { timeZone: 'Asia/Shanghai' }).diaryCount, 1)
  assert.equal(computeMonthlyStats(month, entry, [], utc).diaryCount, 0)
  assert.deepEqual(parseDate('2026-12-01T00:30:00Z', 'America/Los_Angeles'), { year: 2026, month: 11, day: 30 })
})
test('无时间的旧日期不随时区改变', () => {
  for (const timeZone of ['UTC', 'Asia/Shanghai', 'America/Los_Angeles']) {
    assert.deepEqual(parseDate('2026/12/1', timeZone), { year: 2026, month: 12, day: 1 })
  }
})
test('夏令时归日', () => {
  assert.deepEqual(parseDate('2026-03-08T07:30:00Z', 'America/New_York'), { year: 2026, month: 3, day: 8 })
})
test('默认采用系统时区', () => {
  const local = new Date('2026-11-30T23:30:00Z')
  assert.deepEqual(parseDate(local.toISOString()), {
    year: local.getFullYear(), month: local.getMonth() + 1, day: local.getDate(),
  })
})
test('空数据全为零', () => {
  assert.deepEqual(computeMonthlyStats(month, [], [], utc), {
    diaryCount: 0, activeDayCount: 0, organizedKnowledgeCount: 0, reviewCount: 0,
    unparsedDiaryCount: 0, unparsedKnowledgeCount: 0, unparsedReviewCount: 0,
    unparsedDates: [],
  })
})
test('跨类型同日去重、阶段及复习独立统计', () => {
  const diaries = [
    { createdAt: '2026-12-01T01:00:00Z' }, { createdAt: '2026/12/1' },
    { createdAt: '2026-12-31' }, { createdAt: '2027-01-01' },
  ]
  const knowledge = [
    { createdAt: '2026/12/1', stage: 'organized' as const },
    { createdAt: '2026/12/2', stage: 'inbox' as const },
    { createdAt: '2026/12/3' },
    { createdAt: '2025/01/01', stage: 'inbox' as const, reviewHistory: [
      { reviewedAt: '2026-12-10T01:00:00Z' }, { reviewedAt: '2026-12-10T01:00:00Z' },
      { reviewedAt: '2027-01-01T00:00:00Z' },
    ] },
  ]
  assert.deepEqual(computeMonthlyStats(month, diaries, knowledge, utc), {
    diaryCount: 3, activeDayCount: 4, organizedKnowledgeCount: 2, reviewCount: 2,
    unparsedDiaryCount: 0, unparsedKnowledgeCount: 0, unparsedReviewCount: 0,
    unparsedDates: [],
  })
})
test('无法归月数据提供来源和索引；不影响有效历史复习', () => {
  const stats = computeMonthlyStats(month, [{ createdAt: 'bad' }], [{
    createdAt: '12/10/2026', reviewHistory: [{ reviewedAt: 'bad' }, { reviewedAt: '2026-12-01T00:00:00Z' }],
  }], utc)
  assert.equal(stats.activeDayCount, 0)
  assert.equal(stats.reviewCount, 1)
  assert.equal(stats.unparsedDiaryCount, 1)
  assert.equal(stats.unparsedKnowledgeCount, 1)
  assert.equal(stats.unparsedReviewCount, 1)
  assert.deepEqual(stats.unparsedDates, [
    { source: 'diary', index: 0, value: 'bad' },
    { source: 'knowledge', index: 0, value: '12/10/2026' },
    { source: 'review', index: 0, reviewIndex: 0, value: 'bad' },
  ])
})
test('复习跨年、跨月按 reviewedAt 目标时区计算', () => {
  const knowledge = [{ createdAt: '2025-01-01', reviewHistory: [
    { reviewedAt: '2026-11-30T16:00:00Z' },
    { reviewedAt: '2026-12-31T15:59:59.999Z' },
    { reviewedAt: '2026-12-31T16:00:00Z' },
  ] }]
  const stats = computeMonthlyStats(month, [], knowledge, { timeZone: 'Asia/Shanghai' })
  assert.equal(stats.reviewCount, 2)
  assert.equal(stats.activeDayCount, 0)
  assert.equal(stats.organizedKnowledgeCount, 0)
})
test('重复条目按输入条数统计，只有日期去重', () => {
  const entry = { createdAt: '2026-12-01' }
  const stats = computeMonthlyStats(month, [entry, entry], [], utc)
  assert.equal(stats.diaryCount, 2)
  assert.equal(stats.activeDayCount, 1)
})
test('冻结输入不会被修改；重复调用结果一致', () => {
  const diary = Object.freeze([{ createdAt: '2026-12-01' }].map(entry => Object.freeze(entry)))
  const knowledge = Object.freeze([Object.freeze({ createdAt: '2026-12-02', reviewHistory: Object.freeze([
    Object.freeze({ reviewedAt: '2026-12-03T00:00:00Z' }),
  ]) })])
  const before = JSON.stringify({ diary, knowledge })
  assert.deepEqual(computeMonthlyStats(month, diary, knowledge, utc), computeMonthlyStats(month, diary, knowledge, utc))
  assert.equal(JSON.stringify({ diary, knowledge }), before)
})
test('非法目标月份和非法时区显式失败', () => {
  for (const target of [{ year: 2026, month: 0 }, { year: 2026, month: 13 },
    { year: 2026, month: 1.5 }, { year: NaN, month: 1 }, { year: 0, month: 1 }]) {
    assert.throws(() => computeMonthlyStats(target, [], []), RangeError)
  }
  assert.throws(() => computeMonthlyStats(month, [], [], { timeZone: 'Not/AZone' }), RangeError)
})
