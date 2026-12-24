// 运行：node --test scripts/validate-rich.ts
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import {
  formatOfFields,
  hasCloze,
  parseRichText,
  renderRichText,
  searchableText,
  wrapClozeSelection,
} from '../src/app/richText.ts'

test('多个空 + 可选提示', () => {
  const tokens = parseRichText('TCP 第一次是 {{SYN}}，第二次 {{SYN+ACK::抓包看标志位}}。')
  const blanks = tokens.filter(token => token.type === 'blank')
  assert.equal(blanks.length, 2)
  assert.equal(blanks[0].answer, 'SYN')
  assert.equal(blanks[0].hint, undefined)
  assert.equal(blanks[1].answer, 'SYN+ACK')
  assert.equal(blanks[1].hint, '抓包看标志位')
})

test('没闭合的 {{ 按普通文本处理', () => {
  const tokens = parseRichText('前 {{ 没闭合')
  assert.equal(tokens.some(token => token.type === 'blank'), false)
  assert.equal(tokens.map(token => (token.type === 'text' ? token.value : '')).join(''), '前 {{ 没闭合')
})

test('空的 {{}} 忽略（不留标记）', () => {
  assert.equal(hasCloze('A{{}}B'), false)
  assert.equal(searchableText('A{{}}B'), 'AB')
  assert.equal(parseRichText('A{{  }}B').length, 1)
  assert.equal(parseRichText('A{{  }}B')[0].type, 'text')
  assert.equal(parseRichText('A{{  }}B')[0].value, 'AB')
})

test('代码里的花括号不解析', () => {
  const inline = parseRichText('写法 `{{x}}` 是字面的')
  assert.equal(inline.some(token => token.type === 'blank'), false)
  assert.equal(inline.find(token => token.type === 'code')?.value, '{{x}}')

  const fenced = parseRichText('```\n{{secret}}\n```')
  assert.deepEqual(fenced, [{ type: 'codeblock', value: '{{secret}}' }])
})

test('未闭合的反引号按普通文本', () => {
  const inline = parseRichText('a ` b')
  assert.equal(inline.some(token => token.type === 'code' || token.type === 'codeblock'), false)
  assert.equal(inline.map(token => (token.type === 'text' ? token.value : '')).join(''), 'a ` b')

  const fenced = parseRichText('```\nno closing fence')
  assert.equal(fenced.some(token => token.type === 'codeblock'), false)
  assert.equal(fenced.map(token => (token.type === 'text' ? token.value : '')).join(''), '```\nno closing fence')
})

test('搜索：忽略 {{ }} 标记，但答案和提示能搜到', () => {
  const text = searchableText('TCP 的 {{SYN::握手第一步}} 和 `三次握手`')
  assert.ok(text.includes('SYN'))
  assert.ok(text.includes('握手第一步'))
  assert.ok(text.includes('三次握手'))
  assert.equal(text.includes('{{'), false)
  assert.equal(text.includes('}}'), false)
  assert.equal(text.includes('`'), false)
})

test('含合法 {{}} 就是 cloze，否则 qa', () => {
  assert.equal(formatOfFields('第一次是 {{SYN}}', ''), 'cloze')
  assert.equal(formatOfFields('普通问题', '内容是 {{答案}}'), 'cloze')
  assert.equal(formatOfFields('普通问题', '普通内容'), 'qa')
  assert.equal(formatOfFields('未闭合 {{', '空的 {{}}'), 'qa')
})

test('填空按钮：包住选区，空选区插入 {{}} 并把光标放中间', () => {
  const wrapped = wrapClozeSelection('abcdef', 1, 3)
  assert.equal(wrapped.text, 'a{{bc}}def')
  assert.equal(wrapped.selectionStart, 3)
  assert.equal(wrapped.selectionEnd, 5)

  const empty = wrapClozeSelection('ab', 1, 1)
  assert.equal(empty.text, 'a{{}}b')
  assert.equal(empty.selectionStart, 3)
  assert.equal(empty.selectionEnd, 3)

  const reversed = wrapClozeSelection('abcdef', 4, 2)
  assert.equal(reversed.text, 'ab{{cd}}ef')
})

test('渲染：文本、答案、代码都按纯文本转义，无 HTML 注入', () => {
  const raw = '<script>alert(1)</script> {{<img src=x onerror=1>}} & `x<y>`'
  const html = renderToStaticMarkup(createElement('div', null, renderRichText(raw, { mode: 'reveal' })))
  assert.equal(html.includes('<script'), false)
  assert.equal(html.includes('<img'), false)
  assert.ok(html.includes('&lt;script&gt;'))
  assert.ok(html.includes('&lt;img src=x onerror=1&gt;'))
  assert.ok(html.includes('x&lt;y&gt;'))
})

test('渲染：正面是 ____ + 提示，翻开后高亮答案', () => {
  const front = renderToStaticMarkup(createElement('div', null, renderRichText('{{SYN::提示}}', { mode: 'blank' })))
  assert.ok(front.includes('____'))
  assert.ok(front.includes('提示'))
  assert.equal(front.includes('SYN'), false)

  const back = renderToStaticMarkup(createElement('div', null, renderRichText('{{SYN::提示}}', { mode: 'reveal' })))
  assert.ok(back.includes('<mark class="v2-cloze-answer">SYN</mark>'))
  assert.equal(back.includes('____'), false)
})

test('渲染：代码块可横向滚动（有 pre + class），行内代码用 code', () => {
  const html = renderToStaticMarkup(createElement('div', null, renderRichText('行内 `ls -la`\n```\nping 127.0.0.1\n```')))
  assert.ok(html.includes('<code class="v2-inline-code">ls -la</code>'))
  assert.ok(html.includes('<pre class="v2-codeblock"><code>ping 127.0.0.1</code></pre>'))
})
