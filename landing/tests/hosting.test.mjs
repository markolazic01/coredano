import test, { after, before } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { mkdtempSync, writeFileSync, mkdirSync, rmSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { serveSite } from '../../hosting/static.mjs'

const dist = mkdtempSync(join(tmpdir(), 'yieldloan-site-'))
const server = createServer((req, res) => serveSite(req, res, new URL(req.url, 'http://localhost'), dist))
let origin
before(async () => {
  writeFileSync(join(dist, 'index.html'), '<title>app</title>')
  mkdirSync(join(dist, 'assets'))
  writeFileSync(join(dist, 'assets/main-hash.js'), 'export {}')
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  origin = 'http://127.0.0.1:' + server.address().port
})
after(() => {
  server.close()
  rmSync(dist, { recursive: true })
})
const get = (path, options) => fetch(origin + path, { redirect: 'manual', ...options })

test('UC1/UC2: the landing and the React app load from separate public roots', async () => {
  const page = await get('/?side=borrow')
  assert.equal(page.status, 200)
  assert.match(await page.text(), /href="app\/lend"/)
  for (const path of ['/app/', '/app/lend?days=90', '/app/positions/abc']) {
    assert.equal(await (await get(path)).text(), '<title>app</title>')
  }
  for (const path of ['/lend?days=30', '/positions/abc', '/portfolio', '/borrow']) {
    const old = await get(path)
    assert.equal(old.status, 302)
    assert.equal(old.headers.get('location'), '/app' + path)
  }
  assert.equal((await get('/app')).headers.get('location'), '/app/')
  assert.match((await get('/app/assets/main-hash.js')).headers.get('cache-control'), /immutable/)
  const script = await get('/main.mjs')
  assert.match(script.headers.get('content-type'), /javascript/)
  assert.equal(script.headers.get('cache-control'), 'no-cache')
  assert.match((await get('/media/English.vtt')).headers.get('content-type'), /text\/vtt/)
})

test('UC1/UC2: missing assets and paths outside either public root stay inaccessible', async () => {
  for (const path of ['/app/missing.js', '/app/main.mjs', '/assets/main-hash.js', '/..%2fREADME.md', '/%00.mjs', '/%FF.js', '/app/..%2fREADME.md']) {
    assert.equal((await get(path)).status, 404, path)
  }
  assert.equal((await get('/', { method: 'POST' })).status, 405)
})

test('UC1/UC2: the film supports chapter seeks, suffix reads and invalid range handling', async () => {
  const video = '/media/YieldLoan-Share.mp4'
  const size = statSync(new URL('../public' + video, import.meta.url)).size
  const head = await get(video, { method: 'HEAD' })
  assert.equal(head.status, 200)
  assert.equal(head.headers.get('content-type'), 'video/mp4')
  assert.equal(head.headers.get('content-length'), String(size))
  assert.equal(head.headers.get('accept-ranges'), 'bytes')
  assert.equal((await head.arrayBuffer()).byteLength, 0)
  for (const [range, start, end] of [['0-1', 0, 1], ['-16', size-16, size-1], [size-8+'-', size-8, size-1]]) {
    const part = await get(video, { headers: { range: 'bytes=' + range } })
    assert.equal(part.status, 206)
    assert.equal(part.headers.get('content-range'), `bytes ${start}-${end}/${size}`)
    assert.equal((await part.arrayBuffer()).byteLength, end - start + 1)
  }
  for (const range of ['10-2', size+'-', '-0']) {
    const bad = await get(video, { headers: { range: 'bytes=' + range } })
    assert.equal(bad.status, 416)
    assert.equal(bad.headers.get('content-range'), 'bytes */' + size)
  }
})
