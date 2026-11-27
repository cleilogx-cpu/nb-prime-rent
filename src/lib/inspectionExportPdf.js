import { jsPDF } from 'jspdf'
import { PDFDocument } from 'pdf-lib'
import { PHOTO_SLOTS } from './inspectionRules.js'

const PAGE_WIDTH = 210
const PAGE_HEIGHT = 297
const MARGIN = 15
const CONTENT_WIDTH = PAGE_WIDTH - MARGIN * 2

const brDate = (iso) => (iso ? String(iso).slice(0, 10).split('-').reverse().join('/') : 'Não informada')
const brDateTime = (iso) => {
  if (!iso) return 'Não informada'
  const [date, time = ''] = String(iso).replace(' ', 'T').split('T')
  return `${brDate(date)} ${time.slice(0, 5)}`.trim()
}
const km = (value) => (value === null || value === undefined || value === '' ? 'Não informada' : `${Number(value).toLocaleString('pt-BR')} km`)

/** Baixa a foto (link temporário) e devolve JPEG em data URL pra entrar no PDF. */
export async function loadPhotoAsJpeg(url) {
  const response = await fetch(url)
  const blob = await response.blob()
  const bitmap = await createImageBitmap(blob)
  const canvas = document.createElement('canvas')
  canvas.width = bitmap.width
  canvas.height = bitmap.height
  const context = canvas.getContext('2d')
  context.fillStyle = '#ffffff'
  context.fillRect(0, 0, canvas.width, canvas.height)
  context.drawImage(bitmap, 0, 0)
  bitmap.close?.()
  return { dataUrl: canvas.toDataURL('image/jpeg', 0.92), width: canvas.width, height: canvas.height }
}

/**
 * PDF de ENTRADA para a análise do ChatGPT (não é o relatório final):
 * dados da vistoria, situação da revisão, prompt e as 10 fotos
 * identificadas, cada uma com data de captura (quando a foto trouxe) e data
 * de inserção no sistema, sem misturar com fotos de vistorias anteriores.
 */
export function buildInspectionMaterialPdf({ title, info, review, previous, prompt, photos }) {
  const doc = new jsPDF({ unit: 'mm', format: 'a4' })
  let y = MARGIN

  const ensure = (height) => {
    if (y + height > PAGE_HEIGHT - MARGIN) {
      doc.addPage()
      y = MARGIN
    }
  }
  const write = (text, { size = 10, style = 'normal', gap = 5, color = 0 } = {}) => {
    doc.setFont('helvetica', style)
    doc.setFontSize(size)
    if (Array.isArray(color)) {
      doc.setTextColor(...color)
    } else {
      doc.setTextColor(color)
    }
    doc.splitTextToSize(String(text), CONTENT_WIDTH).forEach((line) => {
      ensure(gap)
      doc.text(line, MARGIN, y)
      y += gap
    })
    doc.setTextColor(0)
  }

  write(title, { size: 15, style: 'bold', gap: 8 })
  write('Documento de entrada para análise. Ainda NÃO é um relatório de análise concluído.', { size: 9, color: 110 })
  y += 3

  write('DADOS DA VISTORIA', { size: 11, style: 'bold', gap: 7 })
  info.forEach(([label, value]) => write(`${label}: ${value}`))
  y += 3

  write('QUILOMETRAGEM E REVISÃO PREVENTIVA', { size: 11, style: 'bold', gap: 7 })
  write(`Próxima revisão: ${km(review.nextKm)}`)
  write(`Quilometragem restante para a revisão: ${review.remainingKm === null || review.remainingKm === undefined ? 'Não se aplica' : km(review.remainingKm)}`)
  write(`Situação: ${review.label}`)
  if (review.message) {
    write(review.message, { style: 'bold', color: [180, 0, 0] })
  }
  y += 3

  if (previous) {
    write('RELATÓRIO ANTERIOR (anexado ao final deste documento)', { size: 11, style: 'bold', gap: 7 })
    write(`Data da vistoria anterior: ${brDate(previous.date)}`)
    write(`Quilometragem anterior: ${km(previous.km)}`)
    write(`Arquivo: ${previous.fileName}`)
    write('As fotografias e a análise anteriores estão dentro do relatório anterior. As fotos deste documento são TODAS da vistoria atual.', { size: 9, color: 90 })
    y += 3
  }

  write('PROMPT DE ANÁLISE', { size: 11, style: 'bold', gap: 7 })
  write(prompt, { size: 8, gap: 3.6 })

  doc.addPage()
  y = MARGIN
  write('ANEXO FOTOGRÁFICO — VISTORIA ATUAL', { size: 13, style: 'bold', gap: 8 })

  PHOTO_SLOTS.forEach((slot) => {
    const photo = photos.find((item) => item.slot === slot.slot)
    const maxHeight = 105
    let width = CONTENT_WIDTH
    let height = maxHeight
    if (photo?.image) {
      const ratio = photo.image.height / photo.image.width
      height = Math.min(maxHeight, width * ratio)
      width = height / ratio
    }
    ensure(height + 18)
    write(`${slot.label} (${slot.group})`, { size: 10, style: 'bold', gap: 5 })
    write(`Captura (dados da própria foto): ${photo?.captured_at ? brDateTime(photo.captured_at) : 'não informada pela foto'}${photo?.gps_lat !== null && photo?.gps_lat !== undefined ? ` · Local: ${Number(photo.gps_lat).toFixed(5)}, ${Number(photo.gps_lng).toFixed(5)}` : ''} · Inserida no sistema: ${brDateTime(photo?.uploaded_at)}`, { size: 7.5, gap: 4, color: 90 })
    if (photo?.image) {
      doc.addImage(photo.image.dataUrl, 'JPEG', MARGIN + (CONTENT_WIDTH - width) / 2, y, width, height)
      y += height + 6
    } else {
      write('FOTO AUSENTE', { style: 'bold', color: [180, 0, 0] })
      y += 4
    }
  })

  if (previous) {
    doc.addPage()
    y = MARGIN
    write('RELATÓRIO DA VISTORIA ANTERIOR', { size: 13, style: 'bold', gap: 8 })
    write(`Data da vistoria anterior: ${brDate(previous.date)} — Quilometragem anterior: ${km(previous.km)}`)
    write('As páginas seguintes reproduzem o relatório da vistoria anterior, apenas para comparação. As fotografias das páginas anteriores a esta são TODAS da vistoria atual.', { size: 9, color: 90 })
  }

  const total = doc.internal.getNumberOfPages()
  for (let page = 1; page <= total; page += 1) {
    doc.setPage(page)
    doc.setFont('helvetica', 'normal')
    doc.setFontSize(7)
    doc.setTextColor(140)
    doc.text(`${title} — página ${page} de ${total}`, PAGE_WIDTH / 2, PAGE_HEIGHT - 7, { align: 'center' })
    doc.setTextColor(0)
  }

  return doc
}

/**
 * Junta o relatório anterior (PDF) ao final do material, pra o operador
 * anexar UM arquivo só no ChatGPT. Se o relatório anterior não puder ser
 * lido, devolve o material sozinho e avisa (appended: false).
 */
export async function appendPreviousReport(materialBlob, previousBlob) {
  try {
    const material = await PDFDocument.load(await materialBlob.arrayBuffer())
    const previous = await PDFDocument.load(await previousBlob.arrayBuffer(), { ignoreEncryption: true })
    const pages = await material.copyPages(previous, previous.getPageIndices())
    pages.forEach((page) => material.addPage(page))
    const bytes = await material.save()
    return { blob: new Blob([bytes], { type: 'application/pdf' }), appended: true }
  } catch {
    return { blob: materialBlob, appended: false }
  }
}
