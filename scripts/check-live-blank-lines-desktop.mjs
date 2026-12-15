import assert from 'node:assert/strict'
import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { _electron } from 'playwright'

const project = path.resolve(fileURLToPath(new URL('../', import.meta.url)))
const work = await mkdtemp(path.join(tmpdir(), 'sujian-blank-lines-'))
const file = path.join(work, '留白.md')
const executablePath = process.env.SUJIAN_QA_EXE
let app, page, live
async function launch() {
  const args = ['--user-data-dir=' + path.join(work, 'profile'), ...(executablePath ? [] : [project]), file]
  app = await _electron.launch({ args, ...(executablePath && { executablePath }) })
  page = await app.firstWindow()
  page.setDefaultTimeout(8000)
  live = page.getByLabel('Markdown 即时编辑')
  await live.waitFor()
}
const press = key => page.keyboard.press(key)
async function at(text, key) {
  await live.getByText(text, { exact: true }).first().click()
  await press(key)
}
async function save(expected) {
  await page.getByRole('button', { name: '文档与视图', exact: true }).click()
  await page.getByRole('button', { name: '保存', exact: true }).click()
  await page.getByRole('contentinfo').getByText('已保存', { exact: true }).waitFor()
  assert.equal(await readFile(file, 'utf8'), expected)
}
async function check(expected) {
  const lines = await live.evaluate(el => [...el.children].map(node =>
    node.tagName === 'P' ? node.textContent || (node.offsetHeight ? '_' : 'hidden') : node.tagName))
  assert.deepEqual(lines, expected)
}
try {
  await writeFile(file, '正文\r\n\r\n结尾\r\n')
  await launch()
  await check(['正文', '结尾'])
  await at('正文', 'Home')
  await press('Enter')
  await press('Enter')
  await at('正文', 'End')
  await press('Enter')
  await press('Enter')
  await press('Enter')
  await page.keyboard.insertText('下一段')
  await at('结尾', 'End')
  await press('Enter')
  await press('Enter')
  const first = ['_', '_', '正文', '_', '_', '下一段', '结尾', '_', '_']
  await check(first)
  const initial = '\r\n\r\n正文\r\n\r\n\r\n\r\n下一段\r\n\r\n结尾\r\n\r\n\r\n'
  await save(initial)
  await app.close()
  await launch()
  await check(first)
  await at('正文', 'End')
  await press('ArrowDown')
  await page.keyboard.insertText('补充')
  // Wait for Vditor to capture the undo snapshot of the new paragraph.
  await page.waitForTimeout(900)
  await press('ControlOrMeta+z')
  await live.getByText('补充', { exact: true }).waitFor({ state: 'hidden' })
  await check(first)
  await at('正文', 'End')
  await press('ArrowDown')
  await page.keyboard.insertText('补充')
  await at('结尾', 'End')
  await press('ArrowDown')
  await press('Backspace')
  await save('\r\n\r\n正文\r\n\r\n补充\r\n\r\n\r\n下一段\r\n\r\n结尾\r\n\r\n')
  await app.close()
  await launch()
  await check(['_', '_', '正文', '补充', '_', '下一段', '结尾', '_'])
  await app.close()

  const mixed = ['# 标题', '首段', '- 清单', '| a | b |\n| --- | --- |\n| 1 | 2 |', '~~~js\none\n\n\ntwo\n~~~', '末段'].join('\n\n\n')
  await writeFile(file, mixed)
  await launch()
  const blocks = ['H1', '_', '首段', '_', 'UL', '_', 'TABLE', '_', 'DIV', '_', '末段']
  await check(blocks)
  await at('首段', 'End')
  await page.keyboard.insertText('修订')
  await save(mixed.replace('首段', '首段修订'))
  await app.close()
  await launch()
  blocks[2] = '首段修订'
  await check(blocks)
  await at('末段', 'End')
  await press('Enter')
  await save(mixed.replace('首段', '首段修订') + '\n\n')
  await app.close()
  await launch()
  await check([...blocks, '_'])
  await app.close()
  await writeFile(file, '')
  await launch()
  await live.focus()
  await press('Enter')
  await save('\n')
  await app.close()
  await launch()
  await check(['_'])
  console.log('Live blank paragraphs survived typing, undo, deletion, CRLF, mixed blocks, missing final newline and restarts')
} finally {
  if (app) await app.close()
}
