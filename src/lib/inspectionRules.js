import { addDaysISO, daysUntil } from './chargeDue.js'

/**
 * Regras do módulo de Vistorias semanais. Tudo aqui é cálculo puro (sem
 * banco), pra ser testado e reaproveitado pela tela de Vistorias, pelo
 * Dashboard e pelo material exportado pro ChatGPT.
 */

export const INSPECTION_STATUS = {
  DRAFT: 'Rascunho',
  AWAITING_REPORT: 'Aguardando relatório',
  DONE: 'Concluída',
}

export const ARCHIVE_STATUS = {
  CURRENT: 'Atual',
  PENDING: 'Pendente',
  ARCHIVED: 'Arquivado',
  FAILED: 'Falha',
}

export const PHOTO_SOURCES = {
  presencial: 'Vistoria presencial realizada pela locadora',
  locatario: 'Fotografias encaminhadas pelo locatário',
}

export const DEFAULT_INSPECTION_INTERVAL_DAYS = 7
export const DEFAULT_REVIEW_ALERT_KM = 1000

/** As 10 fotos padronizadas, na ordem do relatório. */
export const PHOTO_SLOTS = [
  { slot: 1, group: 'Exterior', code: 'FRENTE', label: 'Foto 01 — Frente', hint: 'Afaste-se até enquadrar toda a frente do veículo, de frente e na altura dos faróis.' },
  { slot: 2, group: 'Exterior', code: 'LATERAL_ESQUERDA', label: 'Foto 02 — Lateral esquerda', hint: 'Enquadre a lateral esquerda inteira, da frente à traseira, sem cortar as rodas.' },
  { slot: 3, group: 'Exterior', code: 'TRASEIRA', label: 'Foto 03 — Traseira', hint: 'Enquadre toda a traseira, incluindo para-choque e lanternas.' },
  { slot: 4, group: 'Exterior', code: 'LATERAL_DIREITA', label: 'Foto 04 — Lateral direita', hint: 'Enquadre a lateral direita inteira, da frente à traseira, sem cortar as rodas.' },
  { slot: 5, group: 'Interior', code: 'PAINEL', label: 'Foto 05 — Painel', hint: 'Foto panorâmica a partir do banco traseiro ou da porta: painel, volante e console.' },
  { slot: 6, group: 'Interior', code: 'BANCOS', label: 'Foto 06 — Bancos dianteiros e traseiros', hint: 'Mostre, na medida do possível, os bancos da frente e de trás na mesma foto.' },
  { slot: 7, group: 'Pneus', code: 'PNEU_DIANTEIRO_ESQUERDO', label: 'Foto 07 — Pneu dianteiro esquerdo', hint: 'Esterce a roda e fotografe de perto a banda de rodagem, mostrando os sulcos.' },
  { slot: 8, group: 'Pneus', code: 'PNEU_DIANTEIRO_DIREITO', label: 'Foto 08 — Pneu dianteiro direito', hint: 'Esterce a roda e fotografe de perto a banda de rodagem, mostrando os sulcos.' },
  { slot: 9, group: 'Pneus', code: 'PNEU_TRASEIRO_ESQUERDO', label: 'Foto 09 — Pneu traseiro esquerdo', hint: 'Fotografe de perto e de cima a banda de rodagem, mostrando os sulcos.' },
  { slot: 10, group: 'Pneus', code: 'PNEU_TRASEIRO_DIREITO', label: 'Foto 10 — Pneu traseiro direito', hint: 'Fotografe de perto e de cima a banda de rodagem, mostrando os sulcos.' },
  { slot: 11, group: 'Acessórios', code: 'CHAVE_CONTROLE', label: 'Foto 11 — Chave/controle do veículo', hint: 'Fotografe a chave ou o controle (e a chave reserva, se houver) sobre uma superfície clara, inteira e nítida.', accessory: true },
  { slot: 12, group: 'Acessórios', code: 'KIT_REPARO_PNEUS', label: 'Foto 12 — Kit de reparo de pneus', hint: 'Abra o compartimento e fotografe o kit de reparo de pneus inteiro (compressor, selante, etc.).', accessory: true },
]

/** Vistorias novas têm 12 registros; as antigas (10 fotos) continuam valendo como foram feitas. */
export const REQUIRED_PHOTOS = PHOTO_SLOTS.length
export const LEGACY_REQUIRED_PHOTOS = 10

/** Quantos registros esta vistoria exige (10 nas antigas, 12 nas novas). */
export function requiredPhotosOf(inspection) {
  const value = Number(inspection?.required_photos)
  return value === LEGACY_REQUIRED_PHOTOS || value === REQUIRED_PHOTOS ? value : REQUIRED_PHOTOS
}

/** Os registros (fotos) que esta vistoria exige, na ordem. */
export function slotsFor(inspection) {
  const required = requiredPhotosOf(inspection)
  return PHOTO_SLOTS.filter((item) => item.slot <= required)
}

/**
 * Acessório ausente: declaração por registro (11 e 12) com observação.
 * Guardada em vehicle_inspections.accessories_missing como { "11": "texto" }.
 */
export function missingAccessories(inspection) {
  const raw = inspection?.accessories_missing
  const result = {}
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    PHOTO_SLOTS.filter((item) => item.accessory).forEach((item) => {
      const note = String(raw[String(item.slot)] ?? '').trim()
      if (note) result[item.slot] = note
    })
  }
  return result
}

export const MAX_MISSING_NOTE = 300

/**
 * O que ainda falta na vistoria: slots sem foto E sem declaração de ausência
 * (só acessórios podem ser declarados ausentes, e com observação).
 */
export function missingSlots({ inspection, photoSlots }) {
  const have = new Set(photoSlots ?? [])
  const declared = missingAccessories(inspection)
  return slotsFor(inspection)
    .filter((item) => !have.has(item.slot) && !(item.accessory && declared[item.slot]))
    .map((item) => item.slot)
}

export const REVIEW_LEVEL = {
  NONE: 'sem_controle',
  NORMAL: 'normal',
  SCHEDULE: 'agendar',
  OVERDUE: 'vencida',
}

/** Nomes mostrados ao usuário: Em dia / Revisão próxima / Revisão pendente. */
export const REVIEW_LEVEL_LABEL = {
  [REVIEW_LEVEL.NONE]: 'Sem controle de revisão',
  [REVIEW_LEVEL.NORMAL]: 'Em dia',
  [REVIEW_LEVEL.SCHEDULE]: 'Revisão próxima',
  [REVIEW_LEVEL.OVERDUE]: 'Revisão pendente',
}

export const REVIEW_MESSAGES = {
  [REVIEW_LEVEL.SCHEDULE]: 'ATENÇÃO — AGENDAR COM PRIORIDADE A REVISÃO DO VEÍCULO.',
  [REVIEW_LEVEL.OVERDUE]: 'ATENÇÃO — REVISÃO PENDENTE.',
}

const toNumber = (value) => (value === null || value === undefined || value === '' ? null : Number(value))

/**
 * Próxima revisão do veículo. Fonte principal: \`vehicles.next_review_km\`
 * (o campo "Próxima revisão (km)" que já existe no cadastro). Se estiver
 * vazio, calcula pelo intervalo configurado (ex.: a cada 20.000 km) a
 * partir da última revisão registrada. Nunca avança sozinha só porque o
 * veículo passou da quilometragem: só avança quando a revisão é registrada.
 */
export function nextReviewKm(vehicle) {
  const explicit = toNumber(vehicle?.next_review_km)
  if (explicit) {
    return explicit
  }
  const interval = toNumber(vehicle?.review_interval_km)
  if (!interval) {
    return null
  }
  // Marco da última revisão (ex.: feita aos 19.800 km = marco 20.000) -> próximo marco.
  const milestone = toNumber(vehicle?.last_review_milestone_km)
  if (milestone) {
    return milestone + interval
  }
  const last = toNumber(vehicle?.last_review_km) || 0
  return (Math.floor(last / interval) + 1) * interval
}

/**
 * Situação da revisão preventiva para uma quilometragem.
 * Ex. (intervalo 20.000, antecedência 1.000): 18.500 normal; 19.000 e
 * 19.750 agendar; 20.100 vencida.
 */
export function computeReviewStatus(vehicle, km) {
  const currentKm = toNumber(km) ?? toNumber(vehicle?.current_km)
  const nextKm = nextReviewKm(vehicle)
  const alertKm = toNumber(vehicle?.review_alert_km) ?? DEFAULT_REVIEW_ALERT_KM

  if (!nextKm || currentKm === null) {
    return { level: REVIEW_LEVEL.NONE, nextKm, currentKm, remainingKm: null, message: '', label: REVIEW_LEVEL_LABEL[REVIEW_LEVEL.NONE] }
  }

  const remainingKm = nextKm - currentKm
  if (remainingKm <= 0) {
    return { level: REVIEW_LEVEL.OVERDUE, nextKm, currentKm, remainingKm, message: REVIEW_MESSAGES[REVIEW_LEVEL.OVERDUE], label: REVIEW_LEVEL_LABEL[REVIEW_LEVEL.OVERDUE] }
  }
  if (remainingKm <= alertKm) {
    return { level: REVIEW_LEVEL.SCHEDULE, nextKm, currentKm, remainingKm, message: REVIEW_MESSAGES[REVIEW_LEVEL.SCHEDULE], label: REVIEW_LEVEL_LABEL[REVIEW_LEVEL.SCHEDULE] }
  }
  return { level: REVIEW_LEVEL.NORMAL, nextKm, currentKm, remainingKm, message: '', label: REVIEW_LEVEL_LABEL[REVIEW_LEVEL.NORMAL] }
}

/** Quilometragem e dias desde a vistoria anterior (null quando não houver). */
export function computeKmProgress({ km, previousKm, date, previousDate }) {
  const current = toNumber(km)
  const previous = toNumber(previousKm)
  const kmDriven = current !== null && previous !== null ? current - previous : null
  const days = date && previousDate ? daysUntil(date, previousDate) : null
  return {
    kmDriven,
    days,
    decreased: kmDriven !== null && kmDriven < 0,
  }
}

export const SCHEDULE_STATUS = {
  ON_TIME: 'em_dia',
  TODAY: 'hoje',
  LATE: 'atrasada',
  AWAITING_REPORT: 'aguardando_relatorio',
}

/**
 * Situação da vistoria semanal de um veículo locado.
 * - primeira vistoria: disponível desde o início da locação;
 * - depois: data da última vistoria CONCLUÍDA + intervalo (padrão 7 dias);
 * - vistoria exportada esperando o relatório = "Aguardando relatório do ChatGPT".
 */
export function computeInspectionSchedule({ rentalStartDate, lastConcludedDate, intervalDays = DEFAULT_INSPECTION_INTERVAL_DAYS, openInspection, today }) {
  const dueDate = lastConcludedDate ? addDaysISO(lastConcludedDate, Number(intervalDays) || DEFAULT_INSPECTION_INTERVAL_DAYS) : rentalStartDate || today
  const diff = daysUntil(dueDate, today)

  if (openInspection?.status === INSPECTION_STATUS.AWAITING_REPORT) {
    return { status: SCHEDULE_STATUS.AWAITING_REPORT, dueDate, daysLate: Math.max(0, -diff), label: 'Aguardando relatório do ChatGPT' }
  }
  if (diff > 0) {
    return { status: SCHEDULE_STATUS.ON_TIME, dueDate, daysLate: 0, label: 'Em dia' }
  }
  if (diff === 0) {
    return { status: SCHEDULE_STATUS.TODAY, dueDate, daysLate: 0, label: 'Vistoria prevista para hoje' }
  }
  const daysLate = -diff
  return { status: SCHEDULE_STATUS.LATE, dueDate, daysLate, label: `Vistoria atrasada há ${daysLate} dia${daysLate === 1 ? '' : 's'}` }
}

/** VISTORIA_UIZ9D65_2026-11-27.pdf */
export function inspectionReportFileName(plate, inspectionDate) {
  const safePlate = String(plate || 'VEICULO').replace(/[^A-Za-z0-9]/g, '').toUpperCase()
  return `VISTORIA_${safePlate}_${inspectionDate}.pdf`
}

export function inspectionPhotoFileName(plate, inspectionDate, slot, extension = 'jpg') {
  const info = PHOTO_SLOTS.find((item) => item.slot === slot)
  const safePlate = String(plate || 'VEICULO').replace(/[^A-Za-z0-9]/g, '').toUpperCase()
  return `VISTORIA_${safePlate}_${inspectionDate}_FOTO${String(slot).padStart(2, '0')}_${info?.code || 'FOTO'}.${extension}`
}

/** Nome usado nos documentos de vistoria quando a empresa não foi preenchida em Configurações. */
export const DEFAULT_COMPANY_NAME = 'NB Prime Rent'

export function companyOrDefault(name) {
  const value = String(name ?? '').trim()
  return value || DEFAULT_COMPANY_NAME
}

/** Número identificador da vistoria: VS-UIZ9D65-20261127. */
export function inspectionCode(plate, inspectionDate) {
  const safePlate = String(plate || 'VEICULO').replace(/[^A-Za-z0-9]/g, '').toUpperCase()
  return `VS-${safePlate}-${String(inspectionDate || '').slice(0, 10).replace(/-/g, '')}`
}

/** Média de km por dia entre as vistorias (null sem base: sem anterior, 0 dias ou km menor). */
export function dailyAverageKm(kmDriven, days) {
  const driven = toNumber(kmDriven)
  const interval = toNumber(days)
  if (driven === null || interval === null || interval <= 0 || driven < 0) {
    return null
  }
  return Math.round((driven / interval) * 10) / 10
}

/**
 * Números da revisão para o relatório, sem km negativo:
 * - remainingKm: quanto falta (null se vencida);
 * - exceededKm: quanto passou (só quando vencida);
 * - progressPercent: avanço desde a última revisão, só quando há
 *   intervalo cadastrado e os números são coerentes (senão null = sem barra).
 */
export function reviewReportFigures(review, intervalKm) {
  if (!review || review.level === REVIEW_LEVEL.NONE || review.remainingKm === null || review.remainingKm === undefined) {
    return { remainingKm: null, exceededKm: null, progressPercent: null }
  }
  const overdue = review.level === REVIEW_LEVEL.OVERDUE
  const interval = toNumber(intervalKm)
  let progressPercent = null
  if (overdue) {
    progressPercent = 100
  } else if (interval && interval > 0 && review.remainingKm <= interval) {
    progressPercent = Math.round(((interval - review.remainingKm) / interval) * 100)
  }
  return {
    remainingKm: overdue ? null : review.remainingKm,
    exceededKm: overdue ? Math.abs(review.remainingKm) : null,
    progressPercent,
  }
}

/**
 * Valida a declaração de acessório ausente vinda do locatário/operador.
 * Só os registros de acessório (11 e 12) dentro do exigido pela vistoria;
 * observação obrigatória (até MAX_MISSING_NOTE caracteres). Devolve o novo
 * mapa { "11": "texto" } ou um erro.
 */
export function applyMissingDeclaration(inspection, slot, note) {
  const info = PHOTO_SLOTS.find((item) => item.slot === Number(slot))
  if (!info || !info.accessory || info.slot > requiredPhotosOf(inspection)) {
    return { error: 'Este registro não aceita "item ausente".' }
  }
  const next = { ...missingAccessories(inspection) }
  if (note === null || note === undefined) {
    delete next[info.slot]
  } else {
    const text = String(note).trim()
    if (!text) return { error: 'Explique em uma frase por que não há fotografia (ex.: item não localizado).' }
    if (text.length > MAX_MISSING_NOTE) return { error: `A observação pode ter até ${MAX_MISSING_NOTE} caracteres.` }
    next[info.slot] = text
  }
  return { map: Object.fromEntries(Object.entries(next).map(([key, value]) => [String(key), value])) }
}
