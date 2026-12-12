import { ribbon, width, height } from './weave.mjs'

// A single, continuously deformed mesh from the first fold to the last transfer.
export function sculpture(canvas) {
  const gl = canvas.getContext('webgl', { alpha: true, antialias: true, depth: true, stencil: false })
  if (!gl) return painter(canvas)
  const { frame, mesh, indices } = ribbon(280, 16)
  const program = gl.createProgram()
  function shader(type, src) {
    const s = gl.createShader(type)
    gl.shaderSource(s, src)
    gl.compileShader(s)
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(s))
    gl.attachShader(program, s)
    gl.deleteShader(s)
  }
  shader(
    gl.VERTEX_SHADER,
    `
    attribute vec3 position;
    attribute vec3 pigment;
    varying vec3 color;
    uniform vec3 signal;
    void main() {
      float delta = (position.x - signal.y) / 38.;
      float light = signal.y < -900. ? pow(max(0.,cos(position.x*.009 - signal.x * 3.)),14.)
                                     : exp(-delta * delta);
      color = pigment + light*vec3(.53,.52,.52)*signal.z;
      gl_Position=vec4(position.x/550.,-position.y/450.,-position.z/1200.,1.);
    }`,
  )
  shader(
    gl.FRAGMENT_SHADER,
    `
    precision mediump float;
    varying vec3 color;
    void main() { gl_FragColor=vec4(color,1.); }`,
  )
  gl.linkProgram(program)
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(program))
  gl.useProgram(program)
  gl.enable(gl.DEPTH_TEST)
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer())
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW)
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer())
  gl.bufferData(gl.ARRAY_BUFFER, mesh.byteLength, gl.DYNAMIC_DRAW)
  for (const [name, offset] of [
    ['position', 0],
    ['pigment', 12],
  ]) {
    const loc = gl.getAttribLocation(program, name)
    gl.vertexAttribPointer(loc, 3, gl.FLOAT, false, 24, offset)
    gl.enableVertexAttribArray(loc)
  }
  const signal = gl.getUniformLocation(program, 'signal')
  return (time, spread, rx, ry, borrow, split, rewards, pulse) => {
    frame(time, spread, rx, ry, borrow, split, rewards)
    gl.viewport(0, 0, canvas.width, canvas.height)
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT)
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, mesh)
    gl.uniform3f(signal, time, pulse ?? -1000, spread)
    gl.drawElements(gl.TRIANGLES, indices.length, gl.UNSIGNED_SHORT, 0)
  }
}

// A depth-sorted strip renderer keeps the choreography available without WebGL.
function painter(canvas) {
  const c = canvas.getContext('2d')
  if (!c) throw Error('Canvas unavailable')
  const n = 132,
    strands = 16
  const { frame, mesh: m } = ribbon(n, strands)
  const quads = []
  for (let j = 0; j < strands; j++) for (let i = 0; i < n; i++) quads.push((j * (n + 1) + i) * 54)
  const depth = (k) => m[k + 26] + m[k + 80]
  return (t, s, rx, ry, b, f, rewards, pulse) => {
    frame(t, s, rx, ry, b, f, rewards)
    c.setTransform(canvas.width / width, 0, 0, canvas.height / height, canvas.width / 2, canvas.height / 2)
    c.clearRect(-550, -450, 1100, 900)
    c.lineJoin = 'round'
    quads.sort((a, b) => depth(a) - depth(b))
    for (const k of quads) {
      const glint =
        s *
        0.58 *
        (pulse == null
          ? Math.max(0, Math.cos(m[k] * 0.009 - t * 3)) ** 14
          : Math.exp(-(((m[k] - pulse) / 38) ** 2)))
      const color = (i) => Math.min(255, Math.round((m[k + i + 24] + glint) * 255))
      c.fillStyle = c.strokeStyle = 'rgb(' + color(3) + ',' + color(4) + ',' + color(5) + ')'
      c.beginPath()
      c.moveTo(m[k], m[k + 1])
      c.lineTo(m[k + 48], m[k + 49])
      c.lineTo(m[k + 102], m[k + 103])
      c.lineTo(m[k + 54], m[k + 55])
      c.closePath()
      c.lineWidth = 0.68
      c.fill()
      c.stroke()
      c.beginPath()
      c.moveTo(m[k + 6], m[k + 7])
      c.lineTo(m[k + 60], m[k + 61])
      c.strokeStyle = 'rgba(196,218,255,.55)'
      c.lineWidth = 0.87
      c.stroke()
    }
  }
}
