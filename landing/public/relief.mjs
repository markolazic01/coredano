// Contour lines for the colophon. Reproject only as the reader moves past them.
export function landscape(canvas) {
  const ctx = canvas.getContext('2d')
  let last = -1
  const peak = (x, y) => Math.exp(-x * x - y * y)
  const { sin, cos } = Math
  return function draw(t) {
    if (!ctx || !canvas.offsetWidth) return
    const width = Math.round(canvas.offsetWidth * Math.min(devicePixelRatio + 1, 2.5))
    const p = Math.round(t * 650)
    if (last === p && width === canvas.width) return
    last = p
    if (width !== canvas.width) {
      canvas.width = width
      canvas.height = Math.round(width / 2.05)
    }
    ctx.setTransform(width / 600, 0, 0, width / 600, 0, 0)
    ctx.clearRect(0, 0, 600, 300)
    ctx.lineJoin = 'round'
    ctx.lineWidth = 1.28
    const tilt = t - 0.5
    // A small sunset glides down behind two overlapping blue ridges.
    ctx.fillStyle = '#ff5220'
    ctx.beginPath()
    ctx.arc(435 - 28 * tilt, 65 + 75 * tilt, 34, 0, 2 * Math.PI)
    ctx.fill()
    for (let i = 0; i <= 52; i++) {
      const v = i / 52
      ctx.beginPath()
      for (let j = 0; j <= 155; j++) {
        const u = j / 155
        const s = u + (v - 0.5) * tilt * 0.23
        const high =
          154 * peak((s - 0.39 - 0.055 * sin(7 * v)) / 0.16, (v - 0.33) / 0.47) +
          90 * peak((s - 0.74 + 0.085 * sin(6 * v)) / 0.195, (v - 0.6) / 0.45)
        const height = high * (1 + 0.075 * cos(28 * s + 5 * v) + 0.018 * cos(63 * s - 11 * v))
        const x = 5 + 565 * u + 24 * v
        const y = 156 + 117 * v - height + 9 * sin(13 * s - v * 3) + 8 * cos(4 * s + v * 5)
        ctx.lineTo(x, y)
      }
      ctx.fillStyle = '#fff'
      ctx.strokeStyle = 'hsl(' + (223 + v * 9) + ' 92% ' + (68 - v * 23) + '%)'
      ctx.stroke()
      ctx.lineTo(620, 300)
      ctx.lineTo(-5, 300)
      ctx.fill()
    }
  }
}
