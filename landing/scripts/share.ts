// Optional artwork step. See landing/README.md. No renderer ships in the app.
import { createCanvas, GlobalFonts, loadImage } from '@napi-rs/canvas'
import { writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const asset = (path: string) => fileURLToPath(new URL('../public/' + path, import.meta.url))
const media = (name: string) => asset('media/' + name)
const width = 1200
const height = 630
const blue = '#2048fa'
const ink = '#13192a'

if (!GlobalFonts.registerFromPath(asset('type/tight-600.woff2'), 'Tight600')) {
  throw Error('Inter Tight is missing')
}
const [peaks, wordmark, ribbon, flag] = await Promise.all(
  ['altitude.webp', 'yieldloan.svg', 'mark.webp', 'ribbon.svg'].map((name) => loadImage(media(name))),
)

function poster(home: boolean) {
  // Typeset at twice the export size for smooth curves and small letterforms.
  const scene = createCanvas(width * 2, height * 2)
  const g = scene.getContext('2d')
  g.scale(2, 2)
  g.imageSmoothingQuality = 'high'
  g.drawImage(peaks, -238, 0, 1512, height)
  const mist = g.createLinearGradient(0, 0, width, 0)
  mist.addColorStop(0, home ? '#f8fbffdc' : '#eef7ff59')
  mist.addColorStop(0.42, home ? '#f6fbff98' : '#edf5ff38')
  mist.addColorStop(1, '#e3efff1f')
  g.fillStyle = mist
  g.fillRect(0, 0, width, height)

  const logoWidth = home ? 258 : 402
  g.drawImage(wordmark, home ? 64 : 399, home ? 71 : 58, logoWidth, (logoWidth * 200) / 1145)
  g.save()
  g.translate(home ? 884 : 598, home ? 260 : 324)
  g.rotate(home ? 0.14 : 0.18)
  const w = home ? 644 : 725
  const h = (w * ribbon.height) / ribbon.width
  g.drawImage(ribbon, -w / 2, -h / 2, w, h)
  g.restore()
  if (home) {
    g.font = '91px Tight600'
    g.letterSpacing = '-4.095px'
    g.fillStyle = ink
    g.fillText('Lend USDCx.', 60, 278)
    g.fillStyle = blue
    g.fillText('Earn ADA.', 60, 372)
  }
  const card = createCanvas(width, height)
  const ctx = card.getContext('2d')
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(scene, 0, 0, width, height)
  writeFileSync(
    media(home ? 'yieldloan-lend-v1.jpg' : 'yieldloan-app-v1.jpg'),
    card.toBuffer('image/jpeg', 93),
  )
}

poster(true)
poster(false)
for (const size of [48, 180]) {
  const tile = createCanvas(size, size)
  const g = tile.getContext('2d')
  g.fillStyle = '#f2f6ff'
  g.fillRect(0, 0, size, size)
  g.drawImage(flag, size * 0.12, size * 0.12, size * 0.76, size * 0.76)
  writeFileSync(media('yieldloan-' + size + '.png'), tile.toBuffer('image/png'))
}
