/**
 * 卡片富文本：填空 {{答案}} / {{答案::提示}}、行内 `代码`、代码块 ```…```。
 * 只产出 React 节点（文本一律当纯文本渲染），不拼 HTML，不用 dangerouslySetInnerHTML。
 */
import { createElement } from 'react'
import type { ReactNode } from 'react'

export type RichToken =
  | { type: 'text'; value: string }
  | { type: 'code'; value: string }
  | { type: 'codeblock'; value: string }
  | { type: 'blank'; answer: string; hint?: string; index: number }

/**
 * 把文本切成 token：
 * - 代码块和行内代码里的 {{ }} 不解析；
 * - 没闭合的 {{ 或反引号按普通文本处理；
 * - 空答案的 {{}} 直接忽略。
 */
export function parseRichText(input: string): RichToken[] {
  const source = String(input ?? '')
  const tokens: RichToken[] = []
  let buffer = ''
  let blankIndex = 0
  let i = 0

  const flushText = () => {
    if (buffer) {
      tokens.push({ type: 'text', value: buffer })
      buffer = ''
    }
  }

  while (i < source.length) {
    const atLineStart = i === 0 || source[i - 1] === '\n'

    if (atLineStart && source.startsWith('```', i)) {
      const openEnd = source.indexOf('\n', i)
      if (openEnd !== -1) {
        let lineStart = openEnd + 1
        let closeStart = -1
        while (lineStart <= source.length) {
          const lineEnd = source.indexOf('\n', lineStart)
          const end = lineEnd === -1 ? source.length : lineEnd
          if (/^\s*```\s*$/.test(source.slice(lineStart, end))) {
            closeStart = lineStart
            break
          }
          if (lineEnd === -1) break
          lineStart = lineEnd + 1
        }
        if (closeStart !== -1) {
          flushText()
          const value = source.slice(openEnd + 1, closeStart).replace(/\n$/, '')
          tokens.push({ type: 'codeblock', value })
          const closeLineEnd = source.indexOf('\n', closeStart)
          i = closeLineEnd === -1 ? source.length : closeLineEnd + 1
          continue
        }
      }
      // 没闭合的代码块：剩下的全当普通文本
      buffer += source.slice(i)
      break
    }

    if (source[i] === '`') {
      const end = source.indexOf('`', i + 1)
      const newline = source.indexOf('\n', i + 1)
      if (end !== -1 && (newline === -1 || end < newline)) {
        flushText()
        tokens.push({ type: 'code', value: source.slice(i + 1, end) })
        i = end + 1
        continue
      }
      // 没闭合的反引号当普通文本
      buffer += '`'
      i += 1
      continue
    }

    if (source.startsWith('{{', i)) {
      const end = source.indexOf('}}', i + 2)
      if (end !== -1) {
        const inner = source.slice(i + 2, end)
        const sep = inner.indexOf('::')
        const answer = (sep === -1 ? inner : inner.slice(0, sep)).trim()
        const hint = sep === -1 ? '' : inner.slice(sep + 2).trim()
        flushText()
        if (answer) {
          tokens.push({ type: 'blank', answer, hint: hint || undefined, index: blankIndex++ })
        }
        // 空答案：忽略（不产生任何 token，也不留下标记）
        i = end + 2
        continue
      }
      // 没闭合的 {{ 当普通文本
    }

    buffer += source[i]
    i += 1
  }

  flushText()

  // 合并相邻文本（比如空 {{}} 被忽略后两侧的文字）
  const merged: RichToken[] = []
  for (const token of tokens) {
    const last = merged[merged.length - 1]
    if (token.type === 'text' && last && last.type === 'text') last.value += token.value
    else merged.push(token)
  }
  return merged
}

/** 文本里是否有至少一个合法填空。 */
export function hasCloze(input: string | undefined | null): boolean {
  return parseRichText(String(input ?? '')).some(token => token.type === 'blank')
}

/** 含 {{}} 就是 cloze；否则是普通问答。 */
export function formatOfFields(question: string | undefined | null, content: string | undefined | null): 'qa' | 'cloze' {
  return hasCloze(question) || hasCloze(content) ? 'cloze' : 'qa'
}

/**
 * 搜索用纯文本：去掉 {{ }} / ` / ``` 这些标记，但答案和提示文字都保留，
 * 所以搜「答案」能搜到填空答案，搜「{{」不会误命中。
 */
export function searchableText(input: string | undefined | null): string {
  const parts: string[] = []
  for (const token of parseRichText(String(input ?? ''))) {
    if (token.type === 'text') parts.push(token.value)
    else if (token.type === 'code' || token.type === 'codeblock') parts.push(token.value)
    else parts.push(token.hint ? `${token.answer} ${token.hint}` : token.answer)
  }
  return parts.join('')
}

export interface ClozeSelection {
  text: string
  selectionStart: number
  selectionEnd: number
}

/** 把选区包成 {{选区}}；没有选区时插入 {{}} 并把光标放在中间。 */
export function wrapClozeSelection(text: string, start: number, end: number): ClozeSelection {
  const length = text.length
  const from = Math.max(0, Math.min(Math.min(start, end), length))
  const to = Math.min(length, Math.max(start, end))
  if (from === to) {
    return { text: `${text.slice(0, from)}{{}}${text.slice(to)}`, selectionStart: from + 2, selectionEnd: from + 2 }
  }
  return {
    text: `${text.slice(0, from)}{{${text.slice(from, to)}}}${text.slice(to)}`,
    selectionStart: from + 2,
    selectionEnd: to + 2,
  }
}

export interface RichTextOptions {
  /** blank：复习正面/普通展示时把空显示成 ____；reveal：显示答案并高亮 */
  mode?: 'blank' | 'reveal'
}

/** 渲染成 React 节点；文本、代码、填空答案都会被 React 自动转义。 */
export function renderRichText(input: string | undefined | null, options: RichTextOptions = {}): ReactNode {
  const mode = options.mode ?? 'blank'
  return parseRichText(String(input ?? '')).map((token, index) => {
    if (token.type === 'text') return token.value
    if (token.type === 'code') {
      return createElement('code', { key: index, className: 'v2-inline-code' }, token.value)
    }
    if (token.type === 'codeblock') {
      return createElement(
        'pre',
        { key: index, className: 'v2-codeblock' },
        createElement('code', null, token.value),
      )
    }
    if (mode === 'reveal') {
      return createElement('mark', { key: index, className: 'v2-cloze-answer' }, token.answer)
    }
    return createElement(
      'span',
      { key: index, className: 'v2-cloze-wrap' },
      createElement('span', { className: 'v2-cloze-blank', 'aria-label': '填空' }, '____'),
      token.hint
        ? createElement('span', { className: 'v2-cloze-hint' }, `（${token.hint}）`)
        : null,
    )
  })
}

/**
 * 答案与解析分开显示（纯函数，不改数据）：
 * - 新卡解析在 details.explanation；
 * - 旧卡保存时拼成了「答案\n\n解析：…」，这里只在显示时拆开；
 * - 填空卡（含 {{}} 或 format=cloze）不拆，避免误伤题面/答案格式。
 */
export function splitAnswerExplanation(item: {
  answer: string
  question?: string
  format?: 'qa' | 'cloze'
  details?: Record<string, string>
}): { answer: string; explanation: string } {
  const stored = item.details?.explanation?.trim() ?? ''
  const raw = item.answer ?? ''
  if (item.format === 'cloze' || hasCloze(item.question) || hasCloze(raw)) {
    return { answer: raw, explanation: stored }
  }
  const match = /(?:^|\n)\s*解析[:：]\s*/.exec(raw)
  if (match && match.index > 0) {
    const answer = raw.slice(0, match.index).trim()
    const legacy = raw.slice(match.index + match[0].length).trim()
    if (answer && legacy) return { answer, explanation: stored || legacy }
  }
  return { answer: raw, explanation: stored }
}
