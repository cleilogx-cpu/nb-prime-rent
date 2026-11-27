import test from 'node:test'
import assert from 'node:assert/strict'
import { readExifMetadata } from './exif.js'

// Monta um JPEG mínimo (big-endian "MM") com APP1/EXIF: IFD0 -> ExifIFD
// (DateTimeOriginal) e GPS IFD (lat/lon em graus/minutos/segundos).
function buildJpegWithExif({ date, lat, lon }) {
  const bytes = []
  const u16 = (value) => bytes.push((value >> 8) & 0xff, value & 0xff)
  const u32 = (value) => bytes.push((value >>> 24) & 0xff, (value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff)

  const tiff = []
  const t16 = (value) => tiff.push((value >> 8) & 0xff, value & 0xff)
  const t32 = (value) => tiff.push((value >>> 24) & 0xff, (value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff)

  // header
  tiff.push(0x4d, 0x4d); t16(42); t32(8)
  // IFD0 @8: 2 entries
  const ifd0 = 8
  const exifIfd = ifd0 + 2 + 2 * 12 + 4 // 38
  const gpsIfd = exifIfd + 2 + 12 + 4 // 56
  const dateOffset = gpsIfd + 2 + 4 * 12 + 4 // 110
  const latOffset = dateOffset + 20
  const lonOffset = latOffset + 24
  t16(2)
  t16(0x8769); t16(4); t32(1); t32(exifIfd)
  t16(0x8825); t16(4); t32(1); t32(gpsIfd)
  t32(0)
  // Exif IFD
  t16(1)
  t16(0x9003); t16(2); t32(20); t32(dateOffset)
  t32(0)
  // GPS IFD
  t16(4)
  t16(0x0001); t16(2); t32(2); tiff.push(lat.ref.charCodeAt(0), 0, 0, 0)
  t16(0x0002); t16(5); t32(3); t32(latOffset)
  t16(0x0003); t16(2); t32(2); tiff.push(lon.ref.charCodeAt(0), 0, 0, 0)
  t16(0x0004); t16(5); t32(3); t32(lonOffset)
  t32(0)
  // date (20 bytes incl. NUL)
  for (const char of date) tiff.push(char.charCodeAt(0))
  tiff.push(0)
  const rationals = (values) => values.forEach(([n, d]) => { t32(n); t32(d) })
  rationals(lat.dms)
  rationals(lon.dms)

  u16(0xffd8)
  u16(0xffe1)
  u16(2 + 6 + tiff.length)
  u32(0x45786966); u16(0)
  bytes.push(...tiff)
  u16(0xffd9)
  return new Uint8Array(bytes).buffer
}

test('lê data/hora de captura e GPS do EXIF', () => {
  const buffer = buildJpegWithExif({
    date: '2026:11:27 14:05:09',
    lat: { ref: 'S', dms: [[8, 1], [45, 1], [36, 1]] },
    lon: { ref: 'W', dms: [[63, 1], [54, 1], [0, 1]] },
  })
  const meta = readExifMetadata(buffer)
  assert.equal(meta.capturedAt, '2026-11-27T14:05:09')
  assert.ok(Math.abs(meta.gpsLat - -8.76) < 1e-6)
  assert.ok(Math.abs(meta.gpsLng - -63.9) < 1e-6)
})

test('sem EXIF (ou arquivo que não é JPEG) não inventa nada', () => {
  assert.deepEqual(readExifMetadata(new Uint8Array([0xff, 0xd8, 0xff, 0xd9]).buffer), { capturedAt: null, gpsLat: null, gpsLng: null })
  assert.deepEqual(readExifMetadata(new Uint8Array([0x89, 0x50, 0x4e, 0x47]).buffer), { capturedAt: null, gpsLat: null, gpsLng: null })
})
