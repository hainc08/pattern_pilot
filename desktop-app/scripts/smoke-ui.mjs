// End-to-end UI smoke test, no extra packages: launches the built app with a
// DevTools port, waits until the side panel shows the MCP connection and the
// Optitex schema counts, prints what it sees, saves a screenshot, and exits.
//
//   npm run build ; node scripts/smoke-ui.mjs
import { spawn } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const appDir = resolve(here, '..')
const outDir = resolve(appDir, '..', 'runtime', 'smoke')
const port = 9333
const electronPath = createRequire(import.meta.url)('electron')

// Developer mode lets the smoke test skip the PatternPilot sign-in screen.
const child = spawn(electronPath, ['.', `--remote-debugging-port=${port}`], {
  cwd: appDir,
  stdio: 'ignore',
  env: { ...process.env, PATTERNPILOT_DEV: '1' }
})
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function pageTarget() {
  for (let i = 0; i < 60; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()
      const page = list.find((t) => t.type === 'page')
      if (page) return page
    } catch {}
    await sleep(500)
  }
  throw new Error('no DevTools page target')
}

function cdp(wsUrl) {
  const ws = new WebSocket(wsUrl)
  let seq = 0
  const pending = new Map()
  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data)
    if (msg.id && pending.has(msg.id)) {
      pending.get(msg.id)(msg)
      pending.delete(msg.id)
    }
  }
  const ready = new Promise((r) => (ws.onopen = r))
  return {
    ready,
    send: (method, params = {}) =>
      new Promise((r) => {
        const id = ++seq
        pending.set(id, r)
        ws.send(JSON.stringify({ id, method, params }))
      }),
    close: () => ws.close()
  }
}

let code = 1
try {
  const page = await pageTarget()
  const c = cdp(page.webSocketDebuggerUrl)
  await c.ready
  let text = ''
  for (let i = 0; i < 20; i++) {
    const r = await c.send('Runtime.evaluate', { expression: 'window.companion ? window.companion.skipLogin().then(() => true) : false', awaitPromise: true, returnByValue: true })
    if (r.result?.result?.value === true) break
    await sleep(500)
  }
  for (let i = 0; i < 60; i++) {
    const r = await c.send('Runtime.evaluate', { expression: "[...document.querySelectorAll('header, .status')].map((e) => e.innerText).join('\\n')", returnByValue: true })
    text = r.result?.result?.value || ''
    // Vietnamese UI by default: "Đã kết nối" = connected, "Đã phát hiện" = detected
    if (/Đã kết nối|Connected/.test(text) && /(Lệnh PDS|PDS commands)/.test(text) && !/—\s*(Lệnh PDS|PDS commands)/.test(text)) break
    await sleep(500)
  }
  const shot = await c.send('Page.captureScreenshot', { format: 'png' })
  mkdirSync(outDir, { recursive: true })
  const png = join(outDir, 'desktop-app.png')
  writeFileSync(png, Buffer.from(shot.result.data, 'base64'))
  const status = text.split('\n').slice(0, 14).join(' | ')
  console.log(JSON.stringify({ status, screenshot: png }, null, 2))
  code = /Đã kết nối|Connected/.test(text) && /(Đã phát hiện|Detected)/.test(text) ? 0 : 1
  c.close()
} catch (e) {
  console.error(e)
} finally {
  child.kill()
  process.exit(code)
}
