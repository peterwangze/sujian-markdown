import assert from 'node:assert/strict'
import { access, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { _electron } from 'playwright'
import { waitForCheck } from './desktop-checks.mjs'

const project = path.resolve(fileURLToPath(new URL('../', import.meta.url)))
const working = await mkdtemp(path.join(tmpdir(), 'sujian-transfer-'))
const profile = path.join(working, 'profile')
const root = path.join(working, '产品计划')
const archive = path.join(root, '归档')
const pinned = path.join(working, '参考资料')
const name = '发布计划.md'
const file = dir => path.join(dir, name)
const draft = '发布说明'
await Promise.all([mkdir(profile), mkdir(archive, { recursive: true }), mkdir(pinned)])
await writeFile(path.join(profile, 'preferences.json'), JSON.stringify({ workspace: root, pinned: [pinned], mode: 'live' }))
await writeFile(file(root), draft + '\n')
const executablePath = process.env.SUJIAN_QA_EXE
const args = ['--user-data-dir=' + profile, ...(executablePath ? [] : [project]), file(root)]
const app = await _electron.launch({ args, ...(executablePath && { executablePath }) })
try {
  const page = await app.firstWindow()
  page.setDefaultTimeout(8000)
  const live = page.getByLabel('Markdown 即时编辑')
  const rows = page.locator('.tree-row[data-level]')
  const row = label => rows.and(page.getByRole('button', { name: label, exact: true }))
  const current = rows.and(page.locator('[aria-current="true"]'))
  const check = async (dir, visible = 1) => {
    await waitForCheck('active row at ' + dir, async () => await current.count() === 1 && await current.getAttribute('title') === file(dir))
    await waitForCheck('tree refreshed', async () => await row(name).count() === visible)
    await waitForCheck('watched path and preferences', () => page.evaluate(async path => {
      const settings = await window.sujian.loadPreferences()
      return settings.openPaths.includes(path) && settings.recent.includes(path)
    }, file(dir)))
  }
  const menu = async (target, action) => {
    await target.click({ button: 'right' })
    await page.getByRole('menuitem', { name: action, exact: true }).click()
  }
  const pending = page.locator('.tree-transfer')
  const mod = process.platform === 'darwin' ? 'Meta' : 'Control'
  const paste = async (target, dest) => {
    await menu(target, '粘贴')
    await waitForCheck('paste to ' + dest, () => readFile(dest).then(bytes => bytes.length > 0, () => false))
  }
  const save = async (dir, expected) => {
    await page.getByRole('button', { name: '文档与视图', exact: true }).click()
    await page.getByRole('button', { name: '保存', exact: true }).click()
    await waitForCheck('saved at ' + dir, async () => await readFile(file(dir), 'utf8') === expected + '\n')
  }
  await live.getByText(draft, { exact: true }).click()
  await page.keyboard.press('End')
  await page.keyboard.insertText('初稿')
  await current.dragTo(row('归档'))
  await check(archive)
  assert.equal(await row('归档').getAttribute('aria-expanded'), 'true')
  assert.equal(await page.locator('[data-drop-active]').count(), 0)
  assert.equal(await readFile(file(archive), 'utf8'), draft + '\n')
  await assert.rejects(access(file(root)), { code: 'ENOENT' })
  await save(archive, draft + '初稿')
  await writeFile(file(archive), '外部修订\n')
  await live.getByText('外部修订', { exact: true }).waitFor()
  await current.dragTo(row('参考资料'))
  await check(pinned)
  await current.dragTo(row('产品计划'))
  await check(root)
  await current.dragTo(row('产品计划'))
  await menu(current, '撤销文件操作')
  await check(pinned)
  await live.getByText('外部修订', { exact: true }).click()
  await page.keyboard.press('End')
  await page.keyboard.insertText('完毕')
  await save(pinned, '外部修订完毕')
  await assert.rejects(access(file(root)), { code: 'ENOENT' })
  const content = '外部修订完毕\n'
  await writeFile(file(root), '同名原件\n')
  await current.dragTo(row('产品计划'))
  await page.locator('.toast.error').filter({ hasText: '同名' }).waitFor()
  await check(pinned, 2)
  assert.equal(await readFile(file(root), 'utf8'), '同名原件\n')
  assert.equal(await readFile(file(pinned), 'utf8'), content)
  console.log('Native drag, draft, watch, same directory, undo, save and collision passed')

  const copy = path.join(pinned, '发布计划 - 副本.md')
  await current.focus()
  await page.keyboard.press('Shift+F10')
  await page.getByRole('menuitem', { name: '复制', exact: true }).press('Enter')
  await pending.filter({ hasText: name }).waitFor()
  await assert.rejects(access(copy), { code: 'ENOENT' })
  await page.keyboard.press('Escape')
  await pending.waitFor({ state: 'hidden' })
  await assert.rejects(access(copy), { code: 'ENOENT' })
  await menu(current, '复制')
  if (process.env.SUJIAN_TRANSFER_SCREENSHOT) {
    const width = (await row('归档').boundingBox()).width
    await row('归档').click({ button: 'right', position: { x: width - 6, y: 16 } })
    const pasteItem = page.getByRole('menuitem', { name: '粘贴', exact: true })
    await pasteItem.hover()
    const bounds = await page.getByRole('menu').boundingBox()
    await page.screenshot({ path: process.env.SUJIAN_TRANSFER_SCREENSHOT,
      clip: { x: 0, y: 37, width: Math.ceil(bounds.x + bounds.width + 15), height: Math.ceil(bounds.y + bounds.height - 15) } })
    await page.keyboard.press('Escape')
  }
  await paste(row('参考资料'), copy)
  assert.equal(await readFile(copy, 'utf8'), content)
  await row('参考资料').press(mod + '+v')
  const copy2 = path.join(pinned, '发布计划 - 副本 2.md')
  await waitForCheck('numbered repeat paste', () => readFile(copy2, 'utf8').then(text => text === content, () => false))
  const rootCopy = path.join(root, '发布计划 - 副本.md')
  await paste(row('产品计划'), rootCopy)
  assert.equal(await readFile(rootCopy, 'utf8'), content)
  assert.equal(await readFile(file(root), 'utf8'), '同名原件\n')
  await page.getByRole('button', { name: '取消文件操作' }).click()
  await pending.waitFor({ state: 'hidden' })
  await current.press(mod + '+c')
  await pending.filter({ hasText: '待复制' }).waitFor()
  await paste(row('归档'), file(archive))
  assert.equal(await readFile(file(archive), 'utf8'), content)
  await current.press(mod + '+x')
  await pending.filter({ hasText: '待移动' }).waitFor()
  await row('产品计划').press(mod + '+v')
  await page.locator('.toast.error').filter({ hasText: '同名' }).waitFor()
  await pending.waitFor()
  await assert.rejects(access(path.join(archive, '发布计划 - 副本 2.md')), { code: 'ENOENT' })
  await row('产品计划').press('Escape')
  await pending.waitFor({ state: 'hidden' })
  await row('发布计划 - 副本 2.md').press(mod + '+x')
  const moved = path.join(archive, '发布计划 - 副本 2.md')
  await row('归档').press(mod + '+v')
  await pending.waitFor({ state: 'hidden' })
  assert.equal(await readFile(moved, 'utf8'), content)
  await assert.rejects(access(copy2), { code: 'ENOENT' })
  await menu(row('归档'), '复制')
  await menu(row('归档'), '粘贴')
  await page.locator('.toast.error').filter({ hasText: '自身' }).waitFor()
  await mkdir(path.join(pinned, '归档'))
  await writeFile(path.join(pinned, '归档', '保留.md'), '保留文件')
  const folderCopy = path.join(pinned, '归档 - 副本')
  await paste(row('参考资料'), path.join(folderCopy, name))
  assert.equal(await readFile(path.join(folderCopy, name), 'utf8'), content)
  assert.equal(await readFile(path.join(pinned, '归档', '保留.md'), 'utf8'), '保留文件')
  await assert.rejects(access(path.join(pinned, '归档', name)), { code: 'ENOENT' })
  const modifier = process.platform === 'darwin' ? 'Alt' : 'Control'
  await page.keyboard.down(modifier)
  await current.dragTo(row('产品计划'))
  await page.keyboard.up(modifier)
  const copiedByDrag = path.join(root, '发布计划 - 副本 2.md')
  await waitForCheck('drag copy', () => readFile(copiedByDrag, 'utf8').then(text => text === content, () => false))
  assert.equal(await readFile(file(pinned), 'utf8'), content)
  console.log('Copy destinations, cancellation, numbering, collision, nesting and directory isolation passed')
} finally {
  await app.close()
}
