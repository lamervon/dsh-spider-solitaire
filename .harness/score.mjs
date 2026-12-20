/**
 * The combo score on screen: a seeded board whose next move reveals a card
 * and clears a run, driven through real clicks in headless Chrome.
 *
 * `node .harness/score.mjs` runs it against the local server on port 8791.
 */
import { spawn } from 'node:child_process'

const chrome = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'
const PORT = 9521
const wait = ms => new Promise(resolve => { setTimeout(resolve, ms) })
const child = spawn(chrome, ['--headless=new', '--disable-gpu', `--remote-debugging-port=${PORT}`, '--window-size=600,1000', 'about:blank'])
let target
for (let attempt = 0; attempt < 60 && !target; attempt += 1) {
  await wait(250)
  try { target = (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()).find(entry => entry.type === 'page') } catch {}
}
const ws = new WebSocket(target.webSocketDebuggerUrl)
let id = 0
const pending = new Map()
ws.addEventListener('message', event => {
  const message = JSON.parse(event.data)
  if (pending.has(message.id)) { pending.get(message.id)(message); pending.delete(message.id) }
})
const send = (method, params = {}) => new Promise(resolve => {
  const next = ++id
  pending.set(next, resolve)
  ws.send(JSON.stringify({ id: next, method, params }))
})
await new Promise(resolve => ws.addEventListener('open', resolve))
await send('Page.enable')
await send('Runtime.enable')
await send('Emulation.setDeviceMetricsOverride', { width: 440, height: 800, deviceScaleFactor: 1, mobile: false })

let failures = 0
const check = (name, condition, detail) => {
  if (condition) console.log(`  ok   ${name}`)
  else { failures += 1; console.log(`  FAIL ${name}${detail === undefined ? '' : ` — ${detail}`}`) }
}
const evaluate = async (expression) => {
  const reply = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
  return reply.result.result.value
}
const readUi = async () => JSON.parse(await evaluate(`JSON.stringify({
  score: document.querySelector('.sp-meta-value')?.textContent,
  combo: document.querySelector('.sp-combo')?.textContent ?? null,
  gain: document.querySelector('.sp-gain')?.textContent ?? null,
  badge: document.querySelector('.sp-badge')?.textContent,
  result: document.querySelector('.sp-result-body')?.innerText ?? null,
  overflow: (() => { const m = document.querySelector('.sp-meta'); const r = document.querySelector('.sp-root'); return Math.max(m.scrollWidth - m.clientWidth, r.scrollWidth - r.clientWidth) })(),
})`))
const fixture = (completed) => `(() => {
  const c = (id, rank, suit, faceUp = true) => ({ id, rank, suit, faceUp })
  const run = Array.from({ length: 13 }, (_, i) => c('run' + i, 13 - i, 2))
  const columns = [
    { cards: [c('curtain', 7, 0, false), ...run] },
    { cards: [] },
    ...Array.from({ length: 8 }, (_, i) => ({ cards: [c('z' + i, 5, i % 4)] })),
  ]
  localStorage.clear()
  localStorage.setItem('dsh.spider.game.v1', JSON.stringify({ version: 2, difficulty: 'four-suits', seed: 1, columns, stock: [],
    completed: ${completed}, score: 30, combo: 2, bestCombo: 2, moves: 10, startedAt: Date.now() - 5000, finishedAt: null, won: false }))
})()`
const boot = async (url, completed) => {
  await send('Page.navigate', { url })
  await wait(1300)
  await evaluate(fixture(completed))
  await send('Page.navigate', { url })
  await wait(1500)
}
const click = async (point) => {
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: point.x, y: point.y, button: 'left', buttons: 1, clickCount: 1 })
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: point.x, y: point.y, button: 'left', buttons: 0, clickCount: 1 })
}
const playClear = async () => {
  const card = JSON.parse(await evaluate(`(() => { const r = document.querySelectorAll('[data-column="0"] .sp-card')[1].getBoundingClientRect(); return JSON.stringify({ x: Math.round(r.left + r.width / 2), y: Math.round(r.top + Math.min(8, r.height / 2)) }) })()`))
  await click(card)
  await wait(200)
  const column = JSON.parse(await evaluate(`(() => { const r = document.querySelector('[data-column="1"]').getBoundingClientRect(); return JSON.stringify({ x: Math.round(r.left + r.width / 2), y: Math.round(r.bottom - 14) }) })()`))
  await click(column)
  await wait(350)
}

const url = 'http://127.0.0.1:8791/.harness/index.html?lang=zh&width=420'
await boot(url, 0)
let ui = await readUi()
console.log('opening:', JSON.stringify(ui))
check('the live combo chip shows the saved streak', ui.score === '30' && ui.combo === '连击 ×2', JSON.stringify(ui))
check('the header fits with the combo chip', ui.overflow <= 0, String(ui.overflow))

await playClear()
ui = await readUi()
console.log('after clear:', JSON.stringify(ui))
check('a reveal + clear at x3 scores 330', ui.score === '360' && ui.gain === '+330', JSON.stringify(ui))
check('the combo chip steps to x3', ui.combo === '连击 ×3', String(ui.combo))
check('the cleared run updates the badge', ui.badge === '1/8', String(ui.badge))

await evaluate(`[...document.querySelectorAll('.sp-tool')].find(button => button.getAttribute('aria-label') === '撤销').click()`)
await wait(300)
ui = await readUi()
console.log('after undo:', JSON.stringify(ui))
check('undo restores the score and combo together', ui.score === '30' && ui.combo === '连击 ×2' && ui.gain === null, JSON.stringify(ui))

await evaluate(`[...document.querySelectorAll('.sp-icon-btn')].find(button => button.getAttribute('aria-label') === '统计').click()`)
await wait(250)
const stats = JSON.parse(await evaluate(`JSON.stringify({ rows: [...document.querySelectorAll('.sp-stats-name')].map(e => e.textContent), text: document.querySelector('.sp-dialog')?.innerText ?? '' })`))
check('statistics list the best combo', stats.rows.includes('最高连击'), JSON.stringify(stats.rows))
check('the statistics dialog explains the rule', stats.text.includes('从 0 分起') && stats.text.includes('连击倍率'), stats.text)
await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', windowsVirtualKeyCode: 27 })
await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', windowsVirtualKeyCode: 27 })
await wait(200)

await boot(url, 7)
await playClear()
ui = await readUi()
console.log('win:', JSON.stringify(ui))
check('the result card reports the combo score and best combo', ui.result.includes('得分 360') && ui.result.includes('最高连击 ×3'), String(ui.result))

console.log(failures === 0 ? '\nPASS: combo scoring on the board' : `\nFAIL: ${failures}`)
ws.close()
child.kill()
process.exit(failures === 0 ? 0 : 1)
