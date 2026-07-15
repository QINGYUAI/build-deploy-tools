/**
 * 生成轻量 Toast 图标（纯 Node，无额外依赖）
 * 作者: qingyuai
 * 用法: node scripts/generate-notify-icons.js
 */

const fs = require('fs')
const path = require('path')
const zlib = require('zlib')

const SIZE = 128
const OUT_DIR = path.join(__dirname, '..', 'assets', 'icons')

function crc32 (buf) {
  let c = ~0
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i]
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? (0xedb88320 ^ (c >>> 1)) : c >>> 1
    }
  }
  return ~c >>> 0
}

function chunk (type, data) {
  const typeBuf = Buffer.from(type, 'ascii')
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length, 0)
  const crcBuf = Buffer.alloc(4)
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0)
  return Buffer.concat([len, typeBuf, data, crcBuf])
}

function writePng (filePath, rgba) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(SIZE, 0)
  ihdr.writeUInt32BE(SIZE, 4)
  ihdr[8] = 8
  ihdr[9] = 6
  ihdr[10] = 0
  ihdr[11] = 0
  ihdr[12] = 0

  const raw = Buffer.alloc((SIZE * 4 + 1) * SIZE)
  for (let y = 0; y < SIZE; y++) {
    const row = y * (SIZE * 4 + 1)
    raw[row] = 0
    for (let x = 0; x < SIZE; x++) {
      const i = (y * SIZE + x) * 4
      const o = row + 1 + x * 4
      raw[o] = rgba[i]
      raw[o + 1] = rgba[i + 1]
      raw[o + 2] = rgba[i + 2]
      raw[o + 3] = rgba[i + 3]
    }
  }

  const png = Buffer.concat([
    signature,
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0))
  ])
  fs.writeFileSync(filePath, png)
}

function setPixel (rgba, x, y, r, g, b, a = 255) {
  if (x < 0 || y < 0 || x >= SIZE || y >= SIZE) return
  const i = (y * SIZE + x) * 4
  rgba[i] = r
  rgba[i + 1] = g
  rgba[i + 2] = b
  rgba[i + 3] = a
}

function fillCircle (rgba, cx, cy, radius, r, g, b) {
  const r2 = radius * radius
  for (let y = cy - radius; y <= cy + radius; y++) {
    for (let x = cx - radius; x <= cx + radius; x++) {
      const dx = x - cx
      const dy = y - cy
      if (dx * dx + dy * dy <= r2) setPixel(rgba, x, y, r, g, b)
    }
  }
}

function drawThickLine (rgba, x0, y0, x1, y1, thickness, r, g, b) {
  const dx = x1 - x0
  const dy = y1 - y0
  const steps = Math.max(Math.abs(dx), Math.abs(dy)) * 2
  for (let i = 0; i <= steps; i++) {
    const t = i / steps
    const x = Math.round(x0 + dx * t)
    const y = Math.round(y0 + dy * t)
    fillCircle(rgba, x, y, thickness, r, g, b)
  }
}

function drawSuccess (rgba) {
  fillCircle(rgba, 64, 64, 56, 0, 201, 167)
  drawThickLine(rgba, 36, 66, 56, 86, 5, 255, 255, 255)
  drawThickLine(rgba, 56, 86, 94, 42, 5, 255, 255, 255)
}

function drawError (rgba) {
  fillCircle(rgba, 64, 64, 56, 232, 93, 93)
  drawThickLine(rgba, 42, 42, 86, 86, 5, 255, 255, 255)
  drawThickLine(rgba, 86, 42, 42, 86, 5, 255, 255, 255)
}

function drawGlyphDotCol (rgba, cx, top, bottom, r, g, b) {
  for (let y = top; y <= bottom; y++) {
    fillCircle(rgba, cx, y, 5, r, g, b)
  }
}

function drawConfirm (rgba) {
  fillCircle(rgba, 64, 64, 56, 240, 162, 2)
  // ?
  fillCircle(rgba, 64, 40, 8, 255, 255, 255)
  drawThickLine(rgba, 48, 40, 64, 40, 5, 255, 255, 255)
  drawThickLine(rgba, 80, 40, 80, 52, 5, 255, 255, 255)
  drawThickLine(rgba, 80, 52, 64, 66, 5, 255, 255, 255)
  drawGlyphDotCol(rgba, 64, 66, 74, 255, 255, 255)
  fillCircle(rgba, 64, 92, 6, 255, 255, 255)
}

function drawInfo (rgba) {
  fillCircle(rgba, 64, 64, 56, 0, 168, 255)
  fillCircle(rgba, 64, 38, 7, 255, 255, 255)
  drawGlyphDotCol(rgba, 64, 54, 92, 255, 255, 255)
}

fs.mkdirSync(OUT_DIR, { recursive: true })

const makers = {
  'success.png': drawSuccess,
  'error.png': drawError,
  'confirm.png': drawConfirm,
  'info.png': drawInfo
}

for (const [name, draw] of Object.entries(makers)) {
  const rgba = Buffer.alloc(SIZE * SIZE * 4)
  draw(rgba)
  const file = path.join(OUT_DIR, name)
  writePng(file, rgba)
  console.log('✓', name, fs.statSync(file).size, 'bytes')
}

console.log('图标已生成:', OUT_DIR)
