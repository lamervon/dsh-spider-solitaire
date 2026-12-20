/**
 * Smarter hints on screen: a look-ahead setup, a same-suit reveal, a clear,
 * the stock fallback and filling an empty column before dealing.
 *
 * `node .harness/hint.mjs` runs it against the local server on port 8791.
 */
import { spawn } from 'node:child_process'

const chrome = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'
const PORT = 9531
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
const cards = (list) => list.map(([id, rank, suit, faceUp = true]) => ({ id, rank, suit, faceUp }))
const fixture = (columns, stock = []) => JSON.stringify({
  version: 2, difficulty: 'four-suits', seed: 1,
  columns: columns.map(column => ({ cards: cards(column) })),
  stock, completed: 0, score: 0, combo: 0, bestCombo: 0, moves: 0,
  startedAt: Date.now() - 5000, finishedAt: null, won: false,
})
const fillers = (count, start = 0) => Array.from({ length: count }, (_, index) => [[`f${start}${index}`, 2, (start + index) % 4]])
const boot = async (state) => {
  await send('Page.navigate', { url: 'http://127.0.0.1:8791/.harness/index.html?lang=zh&width=420' })
  await wait(1000)
  await evaluate(`localStorage.clear(); localStorage.setItem('dsh.spider.game.v1', ${JSON.stringify(state)})`)
  await send('Page.navigate', { url: 'http://127.0.0.1:8791/.harness/index.html?lang=zh&width=420' })
  await wait(1400)
}
const clickHint = async () => {
  await evaluate(`[...document.querySelectorAll('.sp-tool')].find(button => button.getAttribute('aria-label') === '提示').click()`)
  await wait(250)
}
const readHint = async () => JSON.parse(await evaluate(`JSON.stringify({
  status: document.querySelector('.sp-status')?.textContent ?? '',
  columns: [...document.querySelectorAll('.sp-col-hint')].map(column => column.getAttribute('data-column')),
  selected: [...document.querySelectorAll('.sp-card-selected')].map(card => card.getAttribute('data-rank')),
  stock: document.querySelector('.sp-stock')?.classList.contains('sp-stock-hint') ?? false,
  over: document.querySelector('.sp-result-card') !== null,
  lost: document.querySelector('.sp-win')?.classList.contains('sp-win-lost') ?? false,
  title: document.querySelector('.sp-result-title')?.textContent ?? '',
  note: document.querySelector('.sp-result-note')?.textContent ?? '',
  button: document.querySelector('.sp-result-btn')?.textContent ?? '',
  score: document.querySelectorAll('.sp-meta-value')[0]?.textContent ?? '',
  moves: document.querySelectorAll('.sp-meta-value')[1]?.textContent ?? '',
  plays: JSON.parse(localStorage.getItem('dsh.spider.stats.v1') ?? '{}')?.['four-suits']?.played ?? 0,
})`))

// One setup move uncovers the nine, which then accepts the eight and reveals
// the card under it. The hint must point at that setup move and explain it.
const setupColumns = [
  [['a2', 2, 0, false], ['a8', 8, 0]],
  [['b9', 9, 1], ['b10', 10, 0]],
  [['c11', 11, 2]],
  ...fillers(7),
]
await boot(fixture(setupColumns))
await clickHint()
let hint = await readHint()
console.log('setup:', JSON.stringify(hint))
check('the hint finds a one-move setup for a reveal', hint.status.includes('铺路') && hint.columns.join(',') === '2' && hint.selected.join(',') === '10', JSON.stringify(hint))

// A reveal that can join the same-suit home is preferred over an off-suit
// home and over an empty column.
const revealColumns = [
  [['r2', 2, 0, false], ['r8', 8, 0]],
  [['r9h', 9, 1]],
  [['r9s', 9, 0]],
  [],
  ...fillers(6, 1),
]
await boot(fixture(revealColumns))
await clickHint()
hint = await readHint()
console.log('reveal:', JSON.stringify(hint))
check('the hint picks the same-suit reveal and avoids the empty column', hint.status.includes('翻开暗牌') && hint.columns.join(',') === '2' && hint.selected.join(',') === '8', JSON.stringify(hint))

// A complete king-to-ace run on offer is suggested before any reveal.
const run = Array.from({ length: 13 }, (_, index) => [`clear${index}`, 13 - index, 2])
await boot(fixture([
  [['curtain', 7, 0, false], ...run],
  [],
  ...fillers(8, 2),
]))
await clickHint()
hint = await readHint()
console.log('clear:', JSON.stringify(hint))
check('the hint prefers clearing a run', hint.status.includes('收齐这组牌') && hint.columns.join(',') === '1' && hint.selected.length === 13, JSON.stringify(hint))

// Only a pointless shuffle is legal: the stock is the right hint, not a move
// that makes the tableau worse.
const round = Array.from({ length: 10 }, (_, index) => ({ id: `round${index}`, rank: 5, suit: index % 4, faceUp: false }))
await boot(fixture([
  [['p2', 2, 3], ['p5', 5, 0]],
  [['q8', 8, 1], ['q6', 6, 2]],
  ...fillers(8, 3),
], [round]))
await clickHint()
hint = await readHint()
console.log('stock:', JSON.stringify(hint))
check('the hint chooses the stock over a pointless move', hint.stock === true && hint.columns.length === 0 && hint.status.includes('发一轮'), JSON.stringify(hint))

// An empty column blocks the stock: fill it from a column that stays occupied.
const fillRound = Array.from({ length: 10 }, (_, index) => ({ id: `fill${index}`, rank: 5, suit: index % 4, faceUp: false }))
await boot(fixture([
  [['u5', 5, 0], ['u8', 8, 1]],
  [],
  [['v9', 9, 2]],
  [['w10', 10, 3]],
  ...fillers(6, 4),
], [fillRound]))
await clickHint()
hint = await readHint()
console.log('fill:', JSON.stringify(hint))
check('the hint fills an empty column before dealing', hint.status.includes('补上空列') && hint.columns.join(',') === '1' && hint.selected.join(',') === '8', JSON.stringify(hint))

// With no stock and only a move that worsens the tableau, the game is lost:
// a failure card appears, the loss is counted once, and its button starts a
// fresh game instead of bouncing a card back and forth.
await boot(fixture([
  [['s2', 2, 3], ['s5', 5, 0]],
  [['t8', 8, 1], ['t6', 6, 2]],
  ...fillers(8, 5),
]))
await clickHint()
hint = await readHint()
console.log('stuck:', JSON.stringify(hint))
check('no progress opens the failure card', hint.over && hint.lost && hint.title === '游戏失败' && hint.note.includes('没有可以继续推进'), JSON.stringify(hint))
check('the failure card offers a new game', hint.button === '开新局', hint.button)
check('the stuck loss is counted once', hint.plays === 1, 'played=' + hint.plays)
await evaluate(`document.querySelector('.sp-result-btn').click()`)
await wait(500)
const fresh = await readHint()
console.log('new game:', JSON.stringify(fresh))
check('the button starts a fresh game', !fresh.over && fresh.score === '0' && fresh.moves === '0', JSON.stringify(fresh))
check('starting over after a loss does not count it twice', fresh.plays === 1, 'played=' + fresh.plays)

console.log(failures === 0 ? '\nPASS: hints plan ahead and explain themselves' : `\nFAIL: ${failures}`)
ws.close()
child.kill()
process.exit(failures === 0 ? 0 : 1)
