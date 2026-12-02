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

const NAVY = [11, 31, 58]
const GOLD = [184, 150, 46]
const LIGHT = [229, 231, 235]
const MUTED = [107, 114, 128]
const GREEN = [21, 128, 61]
const AMBER = [180, 83, 9]
const RED = [185, 28, 28]
const REVIEW_COLORS = { normal: GREEN, agendar: AMBER, vencida: RED, sem_controle: MUTED }

/**
 * PDF de ENTRADA para a análise do ChatGPT (não é o relatório final):
 * cabeçalho NB Prime Rent, dados da vistoria, indicadores de quilometragem,
 * revisão, prompt e as 10 fotos identificadas, cada uma com data de captura
 * (quando a foto trouxe) e data de inserção no sistema, sem misturar com
 * fotos de vistorias anteriores.
 */
export function buildInspectionMaterialPdf({ title, info, review, previous, prompt, photos, meta = {} }) {
  const doc = new jsPDF({ unit: 'mm', format: 'a4' })
  const bottom = PAGE_HEIGHT - 16
  let y = MARGIN

  const ensure = (height) => {
    if (y + height > bottom) {
      doc.addPage()
      y = MARGIN
    }
  }
  const setColor = (color) => (Array.isArray(color) ? doc.setTextColor(...color) : doc.setTextColor(color))
  const write = (text, { size = 9.5, style = 'normal', gap = 4.6, color = 20, x = MARGIN, width = CONTENT_WIDTH } = {}) => {
    doc.setFont('helvetica', style)
    doc.setFontSize(size)
    setColor(color)
    doc.splitTextToSize(String(text), width).forEach((line) => {
      ensure(gap)
      doc.text(line, x, y)
      y += gap
    })
    doc.setTextColor(0)
  }
  const sectionTitle = (text) => {
    ensure(16)
    y += 2
    write(text, { size: 10.5, style: 'bold', gap: 5, color: NAVY })
    doc.setDrawColor(...GOLD)
    doc.setLineWidth(0.4)
    doc.line(MARGIN, y - 3, MARGIN + 22, y - 3)
    y += 2
  }

  // Cabeçalho institucional
  doc.setFont('helvetica', 'bold')
  doc.setFontSize(15)
  setColor(NAVY)
  doc.text('NB PRIME RENT', MARGIN, y + 5, { charSpace: 0.8 })
  doc.setFont('helvetica', 'normal')
  doc.setFontSize(7.5)
  setColor(GOLD)
  doc.text('GESTÃO E MONITORAMENTO DE FROTA', MARGIN, y + 10, { charSpace: 0.4 })
  const right = PAGE_WIDTH - MARGIN
  doc.setFont('helvetica', 'bold')
  doc.setFontSize(9)
  setColor(NAVY)
  doc.text(title, right, y + 3.5, { align: 'right' })
  doc.setFont('helvetica', 'normal')
  doc.setFontSize(7.5)
  setColor(MUTED)
  doc.text([`Nº ${meta.code || '—'}`, `Data: ${meta.date || '—'} · Tipo: ${meta.type || '—'}`, previous ? `Vistoria anterior: ${brDate(previous.date)}` : 'Primeira vistoria registrada'], right, y + 7.5, { align: 'right' })
  y += 18
  doc.setDrawColor(...GOLD)
  doc.setLineWidth(0.6)
  doc.line(MARGIN, y, right, y)
  y += 5
  write('Documento de entrada para a análise do ChatGPT. Ainda NÃO é o relatório final da vistoria.', { size: 8, color: MUTED })
  y += 1

  // Identificação (duas colunas rótulo / valor)
  sectionTitle('DADOS DA VISTORIA')
  const labelWidth = 48
  info.forEach(([label, value], index) => {
    doc.setFont('helvetica', 'normal')
    doc.setFontSize(8.8)
    const lines = doc.splitTextToSize(String(value ?? 'Não informado'), CONTENT_WIDTH - labelWidth - 4)
    const rowHeight = Math.max(6, lines.length * 4.2 + 2)
    ensure(rowHeight)
    if (index % 2 === 0) {
      doc.setFillColor(247, 248, 250)
      doc.rect(MARGIN, y - 4, CONTENT_WIDTH, rowHeight, 'F')
    }
    setColor(MUTED)
    doc.text(String(label), MARGIN + 2, y)
    setColor(20)
    doc.text(lines, MARGIN + labelWidth, y)
    y += rowHeight
  })
  doc.setTextColor(0)

  // Indicadores de quilometragem
  const figures = meta.figures
  if (figures) {
    sectionTitle('CONTROLE DE QUILOMETRAGEM')
    const boxes = [
      ['Km anterior', km(figures.previousKm)],
      ['Km atual (declarada)', km(figures.km)],
      ['Km percorridos', figures.kmDriven === null || figures.kmDriven === undefined ? '—' : km(figures.kmDriven)],
      ['Intervalo', figures.days === null || figures.days === undefined ? '—' : `${figures.days} dia${figures.days === 1 ? '' : 's'}`],
      ['Média diária', figures.dailyAverage === null || figures.dailyAverage === undefined ? '—' : `${Number(figures.dailyAverage).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} km/dia`],
    ]
    const gap = 2.5
    const boxWidth = (CONTENT_WIDTH - gap * (boxes.length - 1)) / boxes.length
    ensure(20)
    boxes.forEach(([label, value], index) => {
      const x = MARGIN + index * (boxWidth + gap)
      doc.setDrawColor(...LIGHT)
      doc.setLineWidth(0.3)
      doc.roundedRect(x, y - 3, boxWidth, 16, 1.5, 1.5, 'S')
      doc.setFont('helvetica', 'bold')
      doc.setFontSize(10.5)
      setColor(NAVY)
      doc.text(value, x + boxWidth / 2, y + 4, { align: 'center', maxWidth: boxWidth - 2 })
      doc.setFont('helvetica', 'normal')
      doc.setFontSize(6.8)
      setColor(MUTED)
      doc.text(label, x + boxWidth / 2, y + 9.5, { align: 'center' })
    })
    y += 18
    if (figures.decreased) {
      write('VALIDAR QUILOMETRAGEM — a quilometragem atual é menor que a da vistoria anterior.', { size: 8.5, style: 'bold', color: AMBER })
    }
  }

  // Revisão preventiva
  sectionTitle('REVISÃO PREVENTIVA')
  const reviewFigures = meta.reviewFigures || {}
  const reviewColor = REVIEW_COLORS[review.level] || MUTED
  write(`Próxima revisão: ${km(review.nextKm)}   ·   ${reviewFigures.exceededKm !== null && reviewFigures.exceededKm !== undefined ? `Quilometragem excedida: ${km(reviewFigures.exceededKm)}` : `Quilometragem restante: ${reviewFigures.remainingKm === null || reviewFigures.remainingKm === undefined ? 'Não se aplica' : km(reviewFigures.remainingKm)}`}`)
  write(`Situação: ${review.label}`, { style: 'bold', color: reviewColor })
  if (reviewFigures.progressPercent !== null && reviewFigures.progressPercent !== undefined) {
    ensure(8)
    doc.setFillColor(...LIGHT)
    doc.roundedRect(MARGIN, y - 2, CONTENT_WIDTH, 3, 1.2, 1.2, 'F')
    doc.setFillColor(...reviewColor)
    doc.roundedRect(MARGIN, y - 2, Math.max(3, (CONTENT_WIDTH * Math.min(100, reviewFigures.progressPercent)) / 100), 3, 1.2, 1.2, 'F')
    y += 5
    write(`${reviewFigures.progressPercent}% do intervalo até a próxima revisão`, { size: 7.5, color: MUTED })
  }
  if (review.message) {
    write(review.message, { style: 'bold', color: RED })
  }

  // Registros oficiais de revisão e manutenção do sistema (menu Manutenção).
  if (meta.maintenance) {
    sectionTitle('HISTÓRICO DE REVISÕES E MANUTENÇÕES')
    meta.maintenance.rows.forEach(([label, value]) => {
      write(`${label}: ${value}`, { size: 9 })
    })
    y += 1
    write(meta.maintenance.sinceDate ? `Serviços e manutenções realizados desde a última vistoria (${brDate(meta.maintenance.sinceDate)}):` : 'Serviços e manutenções registrados no sistema:', { size: 9, style: 'bold', color: NAVY })
    if (meta.maintenance.services.length === 0) {
      write('Nenhum serviço ou manutenção registrado no período.', { size: 8.5, color: MUTED })
    } else {
      meta.maintenance.services.forEach((line) => write(`• ${line}`, { size: 8.5 }))
    }
    write('Registros oficiais do sistema: considerar antes de recomendar revisão. Revisão já registrada como realizada não deve ser tratada como pendente.', { size: 7.5, color: MUTED })
  }

  if (previous) {
    sectionTitle('RELATÓRIO ANTERIOR (anexado ao final deste documento)')
    write(`Data da vistoria anterior: ${brDate(previous.date)}   ·   Quilometragem anterior: ${km(previous.km)}`)
    write(`Arquivo: ${previous.fileName}`)
    write('As fotografias e a análise anteriores estão dentro do relatório anterior. As fotos deste documento são TODAS da vistoria atual.', { size: 8, color: MUTED })
  }

  sectionTitle('PROMPT DE ANÁLISE')
  // Linha em branco do prompt vira só um respiro pequeno (economiza páginas).
  String(prompt).split('\n').forEach((line) => {
    if (line.trim() === '') {
      y += 1.4
      return
    }
    write(line, { size: 7.8, gap: 3.5, color: 30 })
  })

  // Fotos continuam na mesma página quando cabem (sem página quase vazia).
  y += 4
  ensure(135)
  sectionTitle('ANEXO FOTOGRÁFICO — VISTORIA ATUAL')

  const requiredPhotos = meta.requiredPhotos || PHOTO_SLOTS.length
  PHOTO_SLOTS.filter((item) => item.slot <= requiredPhotos).forEach((slot) => {
    const photo = photos.find((item) => item.slot === slot.slot)
    const missingNote = !photo && slot.accessory ? String(meta.accessoriesMissing?.[slot.slot] ?? '').trim() : ''
    if (missingNote) {
      ensure(24)
      write(`${slot.label} (${slot.group})`, { size: 10, style: 'bold', gap: 5, color: NAVY })
      write('ITEM AUSENTE — sem fotografia (declarado na vistoria).', { size: 9, style: 'bold', color: AMBER })
      write(`Observação: ${missingNote}`, { size: 8.5, color: 30 })
      y += 4
      return
    }
    const maxHeight = 105
    let width = CONTENT_WIDTH
    let height = maxHeight
    if (photo?.image) {
      const ratio = photo.image.height / photo.image.width
      height = Math.min(maxHeight, width * ratio)
      // Sobrou espaço razoável na página: a foto encolhe um pouco pra caber
      // (a imagem embutida continua com a resolução original).
      const available = bottom - y - 18
      if (available >= 70 && available < height) {
        height = available
      }
      width = height / ratio
    }
    ensure(height + 18)
    write(`${slot.label} (${slot.group})`, { size: 10, style: 'bold', gap: 5, color: NAVY })
    write(`Captura (dados da própria foto): ${photo?.captured_at ? brDateTime(photo.captured_at) : 'não informada pela foto'}${photo?.gps_lat !== null && photo?.gps_lat !== undefined ? ` · Local: ${Number(photo.gps_lat).toFixed(5)}, ${Number(photo.gps_lng).toFixed(5)}` : ''} · Inserida no sistema: ${brDateTime(photo?.uploaded_at)}`, { size: 7.5, gap: 4, color: MUTED })
    if (photo?.image) {
      doc.addImage(photo.image.dataUrl, 'JPEG', MARGIN + (CONTENT_WIDTH - width) / 2, y, width, height)
      y += height + 6
    } else {
      write('FOTO AUSENTE', { style: 'bold', color: RED })
      y += 4
    }
  })

  if (previous) {
    y += 4
    ensure(30)
    sectionTitle('RELATÓRIO DA VISTORIA ANTERIOR')
    write(`Data da vistoria anterior: ${brDate(previous.date)} — Quilometragem anterior: ${km(previous.km)}`)
    write('As páginas seguintes reproduzem o relatório da vistoria anterior, apenas para comparação. As fotografias das páginas anteriores a esta são TODAS da vistoria atual.', { size: 8.5, color: MUTED })
  }

  const total = doc.internal.getNumberOfPages()
  const footerLeft = ['NB PRIME RENT', meta.vehicle, meta.plate, meta.date ? `Vistoria de ${meta.date}` : null].filter(Boolean).join(' · ')
  for (let page = 1; page <= total; page += 1) {
    doc.setPage(page)
    doc.setDrawColor(...LIGHT)
    doc.setLineWidth(0.3)
    doc.line(MARGIN, PAGE_HEIGHT - 11, PAGE_WIDTH - MARGIN, PAGE_HEIGHT - 11)
    doc.setFont('helvetica', 'normal')
    doc.setFontSize(7)
    setColor(MUTED)
    doc.text(footerLeft, MARGIN, PAGE_HEIGHT - 7)
    doc.text(`Página ${page} de ${total}`, PAGE_WIDTH - MARGIN, PAGE_HEIGHT - 7, { align: 'right' })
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
