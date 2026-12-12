#!/usr/bin/env node
/**
 * Draw the 24x24 Widget status icon (a small envelope) without any image
 * dependency. The Even Realities App converts it to 16 grey levels and treats
 * transparency as unlit, so the glyph is white on a transparent background.
 *
 * Run once: node scripts/make-widget-icon.mjs
 */

import { writeFileSync } from 'node:fs'
import { deflateSync } from 'node:zlib'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const SIZE = 24
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const TARGET = resolve(ROOT, 'public/widget/icon.png')

function canvas() {
  const pixels = new Uint8Array(SIZE * SIZE * 4)
  const set = (x, y, value = 255) => {
    if (x < 0 || y < 0 || x >= SIZE || y >= SIZE) return
    const index = (y * SIZE + x) * 4
    pixels[index] = value
    pixels[index + 1] = value
    pixels[index + 2] = value
    pixels[index + 3] = 255
  }
  return { pixels, set }
}

function line(set, x0, y0, x1, y1) {
  let dx = Math.abs(x1 - x0)
  let dy = Math.abs(y1 - y0)
  const sx = x0 < x1 ? 1 : -1
  const sy = y0 < y1 ? 1 : -1
  let err = dx - dy
  let x = x0
  let y = y0
  for (;;) {
    set(x, y)
    if (x === x1 && y === y1) break
    const e2 = err * 2
    if (e2 > -dy) {
      err -= dy
      x += sx
    }
    if (e2 < dx) {
      err += dx
      y += sy
    }
  }
}

function png(pixels) {
  const raw = Buffer.alloc((SIZE * 4 + 1) * SIZE)
  for (let y = 0; y < SIZE; y += 1) {
    raw[y * (SIZE * 4 + 1)] = 0 // filter: none
    pixels.subarray(y * SIZE * 4, (y + 1) * SIZE * 4).forEach((value, index) => {
      raw[y * (SIZE * 4 + 1) + 1 + index] = value
    })
  }
  const chunk = (type, data) => {
    const length = Buffer.alloc(4)
    length.writeUInt32BE(data.length)
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data])
    const crcTable = []
    for (let n = 0; n < 256; n += 1) {
      let c = n
      for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
      crcTable[n] = c >>> 0
    }
    let crc = 0xffffffff
    for (const byte of body) crc = crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8)
    const crcBuffer = Buffer.alloc(4)
    crcBuffer.writeUInt32BE((crc ^ 0xffffffff) >>> 0)
    return Buffer.concat([length, body, crcBuffer])
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(SIZE, 0)
  header.writeUInt32BE(SIZE, 4)
  header[8] = 8 // bit depth
  header[9] = 6 // RGBA
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  return Buffer.concat([
    signature,
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

const { pixels, set } = canvas()
// Envelope: 18x12 body at 3,6 plus the flap.
line(set, 3, 6, 20, 6)
line(set, 3, 17, 20, 17)
line(set, 3, 6, 3, 17)
line(set, 20, 6, 20, 17)
line(set, 4, 7, 12, 13)
line(set, 12, 13, 19, 7)

writeFileSync(TARGET, png(pixels))
console.log(`[widget] wrote ${TARGET} (${SIZE}x${SIZE})`)
