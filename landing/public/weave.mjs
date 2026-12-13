// The same ruled surface is used in the live animation and static fallback.
// Centre-line, moving tangent frame, twist and edge bevel are computed in 3D.
const { sin, cos, sqrt, PI, max, min } = Math,
  tau = 2 * PI
const clip = (x) => max(0, min(1, x)),
  lerp = (a, b, f) => a + (b - a) * f
export function ease(x) {
  x = clip(x)
  return x * x * (3 - 2 * x)
}
// These fixed powers run for every vertex, including on mobile CPUs.
const square = (x) => x * x
const fourth = (x) => square(square(x))
const ninth = (x) => square(fourth(x)) * x
const spin = (x, y, r) => [x * cos(r) - y * sin(r), x * sin(r) + y * cos(r)]
export const width = 1100,
  height = 900
export function ribbon(n = 360, strands = 14, profile = 0) {
  const ring = [
    [-0.5, -0.22],
    [-0.48, 0.13],
    [-0.428, 0.23],
    [-0.33, 0.25],
    [0, 0.26],
    [0.33, 0.25],
    [0.428, 0.23],
    [0.48, 0.13],
    [0.5, -0.22],
  ]
  const W = ring.length
  const mesh = new Float32Array(strands * (n + 1) * W * 6)
  const indices = new (mesh.length / 6 >= 65536 ? Uint32Array : Uint16Array)(strands * n * (W - 1) * 6)
  for (let i = 0, k = 0; i < n; i++)
    for (let j = 0; j < strands; j++)
      for (let q = 0; q < W - 1; q++) {
        let a = (j * (n + 1) + i) * W + q
        indices[k++] = a
        indices[k++] = a + 1
        indices[k++] = a + W
        indices[k++] = a + 1
        indices[k++] = a + 1 + W
        indices[k++] = a + W
      }
  let time = 0,
    mode = 0,
    roll = 0,
    tilt = 0,
    side = 0,
    trim = 0,
    rewards = 0
  const theta = (u) => (u + (1 - u) * trim) * tau
  function spine(u) {
    let t = theta(u),
      p = time
    let x, y, z
    if (profile === 0) {
      x = 385 * cos(t)
      y = 155 * sin(2 * t + 0.46) + 33 * sin(t + 0.4)
      z = 274 * sin(t)
    } else if (profile === 1) {
      x = 805 * (u - 0.5)
      y = -83 * sin(t + 0.4)
      z = 134 * cos(t - 0.9)
    } else if (profile === 2) {
      x = 356 * cos(t)
      y = 190 * sin(2 * t + 0.35)
      z = 232 * sin(t)
    } else {
      x = 740 * (u - 0.5)
      y = -95 * sin(t - 0.1)
      z = 155 * cos(t)
    }
    x += 16 * cos(3 * t - p * 0.64) + 12 * sin(2 * t + p * 0.51)
    y += 18 * sin(2 * t - p * 0.63) + 16 * cos(t + p * 0.59)
    ;[x, z] = spin(x, z, roll)
    ;[y, z] = spin(y, z, tilt)
    ;[x, y] = spin(x, y, -0.395 + 0.056 * sin(time * 0.45) + 0.31 * side)
    return [
      lerp(x, (u - 0.5) * 1220, mode),
      lerp(y, 54 * (1 - ((u - 0.5) * 1220 / 429) ** 2) + 32 * rewards * sin(u * tau * 1.25 + p * 0.71), mode),
      lerp(z, 34 * cos(t + p * 0.82), mode),
    ]
  }
  function frame(t, spread = 0, rx = 0, ry = 0, borrow = 0, split = 0, rewardMix = 0) {
    rewards = rewardMix
    time = t
    trim = 0.5 * ease(spread / 0.82)
    mode = ease((spread - 0.37) / 0.63)
    const teal = lerp(borrow, rewards, mode)
    side = borrow
    roll = rx + 0.105 * sin(t * 0.36) + 0.18 * borrow - 0.04
    tilt = ry + 0.115 * sin(t * 0.52 + 0.6) - 0.12 + 0.32 * borrow
    for (let i = 0; i <= n; i++) {
      const u = i / n,
        phi = theta(u)
      const [x, y, z] = spine(u),
        [ax, ay, az] = spine(u - 0.0005),
        [bx, by, bz] = spine(u + 0.0005)
      let tx = bx - ax,
        ty = by - ay,
        tz = bz - az
      const len = sqrt(tx * tx + ty * ty + tz * tz)
      tx /= len
      ty /= len
      tz /= len
      const pl = max(0.00001, sqrt(tx * tx + ty * ty))
      let a = -ty / pl,
        b = tx / pl,
        c = 0,
        d = -b * tz,
        e = a * tz,
        f = pl
      let angle =
        (profile === 0 ? phi * 2 : profile === 2 ? 0 : phi) +
        (profile === 0 ? 0.85 : profile === 2 ? 0.73 : 2.4) +
        0.52 * cos(2 * phi + time * 0.64) +
        0.24 * sin(3 * phi - time * 0.6) +
        0.25 * borrow
      if (profile === 3) angle = 0.73 * cos(phi + 0.8 + time * 0.58) + 0.39 * sin(phi * 2 + time * 0.89)
      if (profile === 1) angle = phi - 0.53 + 0.39 * sin(phi * 2 + time * 0.7)
      angle = lerp(angle, 2 * tau + 0.56 * sin(2 * phi + time * 0.8), mode)
      ;[a, d] = spin(a, d, angle)
      ;[b, e] = spin(b, e, angle)
      ;[c, f] = spin(c, f, angle)
      const size = lerp(
        (profile === 2 ? 208 : profile % 2 ? 334 : 190) + 18 * cos(phi * 3 - t * 0.49),
        24 + 70 * rewards,
        mode,
      )
      const step = size / strands
      for (let j = 0; j < strands; j++) {
        const lane = j < strands / 2 ? -1 : 1,
          band = (j + 0.5) / strands - 0.5
        for (let l = 0; l < W; l++) {
          const [h, o] = ring[l]
          let v = band + (h / strands) * 0.807,
            s = v * size
          let m = o * step * 0.58 + v * v * size * 0.23 + sin(phi * 3 + v * 3 - time * 0.66) * 5.5
          let k = ((j * (n + 1) + i) * W + l) * 6
          const fork = lane * split * (146 + 36 * cos(u * tau + t * 0.47))
          let X = x + a * s + d * m,
            Y = y + b * s + e * m + fork,
            Z = z + c * s + f * m
          mesh[k] = X
          mesh[k + 1] = Y
          mesh[k + 2] = Z
        }
      }
    }
    // Per-vertex sky, softbox, ambient occlusion and brushed edge.
    for (let j = 0; j < strands; j++)
      for (let i = 0; i <= n; i++) {
        const phi = theta(i / n)
        let k = (j * (n + 1) + i) * W * 6
        const shadow = 1 - (profile === 0 ? 0.68 : 0.27) * square(fourth(max(0, cos(phi + 1.57)))) * (1 - mode)
        for (let l = 0; l < W; l++, k += 6) {
          const left = k - (i === 0 ? (trim || profile % 2 === 1 ? 0 : 1 - n) : 1) * W * 6,
            right = k + (i === n ? (trim || profile % 2 === 1 ? 0 : 1 - n) : 1) * W * 6
          const hi = k + (l === W - 1 ? 0 : 6),
            lo = k - (l === 0 ? 0 : 6)
          const x = mesh[right] - mesh[left],
            y = mesh[right + 1] - mesh[left + 1],
            z = mesh[right + 2] - mesh[left + 2]
          let u = mesh[hi] - mesh[lo],
            v = mesh[hi + 1] - mesh[lo + 1],
            w = mesh[hi + 2] - mesh[lo + 2]
          let a = y * w - z * v,
            b = z * u - x * w,
            c = x * v - y * u
          let len = sqrt(a * a + b * b + c * c) || 1
          if (c < 0) len *= -1
          a /= len
          b /= len
          c /= len
          const sky = clip(0.51 - 0.44 * b - 0.18 * a + 0.08 * c)
          const shine = square(ninth(clip(0.93 * c - 0.33 * a - 0.156 * b)))
          const edge = square(1 - c) * (1 - c)
          const light = clip(-0.86 * b + 0.51 * c)
          const glow = fourth(light) * light
          const vB = (j + 0.5) / strands
          let patina = l === 0 || l === W - 1 ? 0.38 : l === 1 || l === W - 2 ? 0.81 : 1
          const occl = shadow * patina,
            lum = (0.045 + sky * 0.665 + shine * 0.31 + glow * 0.23 + 0.12 * vB) * occl
          const sheen =
            (0.19 * shine + 0.32 * glow + 0.37 * edge + ninth(clip(0.84 * a + 0.543 * c)) * 0.22) * occl
          let r = 0.019 + lum * 0.052 + sheen,
            g = 0.025 + 0.31 * lum * sqrt(lum) + sheen,
            bl = 0.21 + 0.951 * lum + sheen
          if (l === 1 || l === W - 2) {
            const gl = 0.53 * sky * occl
            r += gl
            g += gl
            bl += gl
          }
          // In the exchange, USDCx travels in cobalt and staking rewards in teal.
          mesh[k + 3] = lerp(r, 0.008 + 0.76 * r, teal)
          mesh[k + 4] = lerp(g, 0.04 + 0.66 * bl + 0.15 * g, teal)
          mesh[k + 5] = lerp(bl, 0.08 + 0.62 * bl + 0.16 * g, teal)
        }
      }
    return mesh
  }
  return { frame, mesh, indices }
}
