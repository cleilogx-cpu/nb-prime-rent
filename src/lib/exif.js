/**
 * Leitor mínimo de EXIF (JPEG) só pro que a vistoria precisa: data/hora em
 * que a foto foi TIRADA (DateTimeOriginal) e localização GPS, quando a
 * câmera gravou. Nada é inventado: sem EXIF, devolve null e a tela mostra
 * "não informada". Funciona com ArrayBuffer (navegador e testes).
 */

const TAG_EXIF_IFD = 0x8769
const TAG_GPS_IFD = 0x8825
const TAG_DATETIME_ORIGINAL = 0x9003
const TAG_DATETIME = 0x0132
const GPS_LAT_REF = 0x0001
const GPS_LAT = 0x0002
const GPS_LON_REF = 0x0003
const GPS_LON = 0x0004

function readIfd(view, tiffStart, offset, little) {
  const entries = {}
  if (tiffStart + offset + 2 > view.byteLength) return entries
  const count = view.getUint16(tiffStart + offset, little)
  for (let index = 0; index < count; index += 1) {
    const entry = tiffStart + offset + 2 + index * 12
    if (entry + 12 > view.byteLength) break
    entries[view.getUint16(entry, little)] = {
      type: view.getUint16(entry + 2, little),
      count: view.getUint32(entry + 4, little),
      valueOffset: entry + 8,
    }
  }
  return entries
}

function readAscii(view, tiffStart, field, little) {
  if (!field) return null
  const start = field.count > 4 ? tiffStart + view.getUint32(field.valueOffset, little) : field.valueOffset
  let text = ''
  for (let index = 0; index < field.count && start + index < view.byteLength; index += 1) {
    const code = view.getUint8(start + index)
    if (code === 0) break
    text += String.fromCharCode(code)
  }
  return text || null
}

function readRationals(view, tiffStart, field, little) {
  if (!field) return null
  const start = tiffStart + view.getUint32(field.valueOffset, little)
  const values = []
  for (let index = 0; index < field.count; index += 1) {
    const at = start + index * 8
    if (at + 8 > view.byteLength) return null
    const denominator = view.getUint32(at + 4, little)
    values.push(denominator ? view.getUint32(at, little) / denominator : 0)
  }
  return values
}

/** "2026:11:27 14:05:09" -> "2026-11-27T14:05:09" (hora local da câmera, sem fuso). */
function exifDateToIso(text) {
  const match = /^(\d{4}):(\d{2}):(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/.exec(text || '')
  if (!match) return null
  const [, year, month, day, hour, minute, second] = match
  if (year === '0000') return null
  return `${year}-${month}-${day}T${hour}:${minute}:${second}`
}

function dmsToDecimal(values, ref) {
  if (!values || values.length < 3) return null
  const decimal = values[0] + values[1] / 60 + values[2] / 3600
  if (!Number.isFinite(decimal)) return null
  return ref === 'S' || ref === 'W' ? -decimal : decimal
}

export function readExifMetadata(buffer) {
  const empty = { capturedAt: null, gpsLat: null, gpsLng: null }
  try {
    const view = new DataView(buffer)
    if (view.byteLength < 4 || view.getUint16(0) !== 0xffd8) return empty

    let offset = 2
    while (offset + 4 < view.byteLength) {
      const marker = view.getUint16(offset)
      const length = view.getUint16(offset + 2)
      if (marker === 0xffe1 && view.getUint32(offset + 4) === 0x45786966) {
        const tiffStart = offset + 10
        const little = view.getUint16(tiffStart) === 0x4949
        const ifd0 = readIfd(view, tiffStart, view.getUint32(tiffStart + 4, little), little)

        let capturedText = null
        if (ifd0[TAG_EXIF_IFD]) {
          const exif = readIfd(view, tiffStart, view.getUint32(ifd0[TAG_EXIF_IFD].valueOffset, little), little)
          capturedText = readAscii(view, tiffStart, exif[TAG_DATETIME_ORIGINAL], little)
        }
        if (!capturedText) {
          capturedText = readAscii(view, tiffStart, ifd0[TAG_DATETIME], little)
        }

        let gpsLat = null
        let gpsLng = null
        if (ifd0[TAG_GPS_IFD]) {
          const gps = readIfd(view, tiffStart, view.getUint32(ifd0[TAG_GPS_IFD].valueOffset, little), little)
          gpsLat = dmsToDecimal(readRationals(view, tiffStart, gps[GPS_LAT], little), readAscii(view, tiffStart, gps[GPS_LAT_REF], little))
          gpsLng = dmsToDecimal(readRationals(view, tiffStart, gps[GPS_LON], little), readAscii(view, tiffStart, gps[GPS_LON_REF], little))
        }

        return { capturedAt: exifDateToIso(capturedText), gpsLat, gpsLng }
      }
      if ((marker & 0xff00) !== 0xff00) break
      offset += 2 + length
    }
  } catch {
    return empty
  }
  return empty
}
