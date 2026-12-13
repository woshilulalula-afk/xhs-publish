/** Generate a placeholder image for probing and tests: plain PNG, no dependencies. */
import { deflateSync } from 'node:zlib'
import { writeFileSync } from 'node:fs'

const [file = 'probe.png', w = '1080', h = '1440'] = process.argv.slice(2)
const width = Number(w)
const height = Number(h)

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c >>> 0
})
const crc32 = buffer => {
  let c = 0xffffffff
  for (const byte of buffer) c = crcTable[(c ^ byte) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}
const chunk = (type, data) => {
  const length = Buffer.alloc(4)
  length.writeUInt32BE(data.length)
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(body))
  return Buffer.concat([length, body, crc])
}

const ihdr = Buffer.alloc(13)
ihdr.writeUInt32BE(width, 0)
ihdr.writeUInt32BE(height, 4)
ihdr[8] = 8 // bit depth
ihdr[9] = 2 // truecolor

// One filter byte per row plus three bytes per pixel, filled with a soft gradient.
const raw = Buffer.alloc(height * (1 + width * 3))
for (let y = 0; y < height; y += 1) {
  const row = y * (1 + width * 3)
  raw[row] = 0
  for (let x = 0; x < width; x += 1) {
    const offset = row + 1 + x * 3
    raw[offset] = 240
    raw[offset + 1] = 226 - Math.floor((y / height) * 120)
    raw[offset + 2] = 222 - Math.floor((x / width) * 90)
  }
}

writeFileSync(file, Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  chunk('IHDR', ihdr),
  chunk('IDAT', deflateSync(raw, { level: 6 })),
  chunk('IEND', Buffer.alloc(0)),
]))
console.log(`已生成 ${file}（${width}x${height}）`)
