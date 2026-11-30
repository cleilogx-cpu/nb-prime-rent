/**
 * Vistoria remota por link (regras puras, usadas no navegador e no
 * servidor -- api/remote-inspection.js).
 */

import { companyOrDefault } from './inspectionRules.js'

export const LINK_VALIDITY_HOURS = 24
export const REMOTE_ROUTE = '/vistoria-remota'

export const FREQUENCY = { WEEKLY: 'semanal', BIWEEKLY: 'quinzenal' }
export const REFERENCE = { FIXED_DAY: 'dia_fixo', RENTAL_START: 'inicio_locacao' }
export const WEEKDAYS = ['Domingo', 'Segunda-feira', 'Terça-feira', 'Quarta-feira', 'Quinta-feira', 'Sexta-feira', 'Sábado']

/** Situação da vistoria programada (Dashboard e tela Vistorias). */
export const REMOTE_STATUS = {
  AWAITING_LINK: 'aguardando_envio',
  AWAITING_TENANT: 'aguardando_locatario',
  LATE: 'atrasada',
  RECEIVED: 'recebida',
}
export const REMOTE_STATUS_LABEL = {
  aguardando_envio: 'Aguardando envio do link',
  aguardando_locatario: 'Aguardando vistoria do locatário',
  atrasada: 'Vistoria atrasada',
  recebida: 'Vistoria recebida — aguardando análise',
}

// ---------- datas (texto AAAA-MM-DD, sem fuso) ----------
const toUTC = (iso) => {
  const [y, m, d] = String(iso).slice(0, 10).split('-').map(Number)
  return Date.UTC(y, m - 1, d)
}
const fromUTC = (ms) => new Date(ms).toISOString().slice(0, 10)
const DAY = 86400000
export const addDays = (iso, days) => fromUTC(toUTC(iso) + days * DAY)
const weekday = (iso) => new Date(toUTC(iso)).getUTCDay()
const maxDate = (...dates) => dates.filter(Boolean).sort().at(-1) || null

export function intervalDaysFor(frequency) {
  return frequency === FREQUENCY.BIWEEKLY ? 14 : 7
}

/**
 * Datas programadas de vistoria de uma locação. Nunca antes de
 * `startDate` (implantação) nem do início da locação.
 * - dia_fixo: o dia da semana escolhido (quinzenal = uma sim, uma não,
 *   contando da primeira data após a implantação);
 * - inicio_locacao: início da locação + 7/14, 14/28...
 * Devolve a data atual em aberto (a mais recente até hoje) e a próxima.
 */
export function scheduledDates({ frequency = FREQUENCY.WEEKLY, reference = REFERENCE.FIXED_DAY, weekday: wantedDay = 1, startDate, rentalStartDate, today }) {
  const interval = intervalDaysFor(frequency)
  const floor = maxDate(startDate, rentalStartDate)
  if (!floor || !today) return { current: null, next: null }

  let anchor
  if (reference === REFERENCE.RENTAL_START && rentalStartDate) {
    anchor = rentalStartDate
  } else {
    const base = startDate || floor
    const shift = (Number(wantedDay) - weekday(base) + 7) % 7
    anchor = addDays(base, shift)
  }

  // primeira ocorrência >= floor
  let first = anchor
  if (first < floor) {
    const steps = Math.ceil((toUTC(floor) - toUTC(anchor)) / DAY / interval)
    first = addDays(anchor, steps * interval)
  }
  if (first > today) return { current: null, next: first }

  const passed = Math.floor((toUTC(today) - toUTC(first)) / DAY / interval)
  const current = addDays(first, passed * interval)
  return { current, next: addDays(current, interval) }
}

/**
 * Situação da vistoria programada de um veículo locado.
 * `inspections` = vistorias do veículo (id, status, inspection_date, mode,
 * link_sent_at, remote_submitted_at, scheduled_date).
 */
export function computeRemoteSchedule({ schedule, inspections = [], today }) {
  const open = inspections.find((item) => item.status !== 'Concluída') || null

  if (open?.mode === 'remota' && open.remote_submitted_at) {
    return { status: REMOTE_STATUS.RECEIVED, label: REMOTE_STATUS_LABEL.recebida, dueDate: open.scheduled_date || open.inspection_date, inspection: open }
  }
  if (open?.status === 'Aguardando relatório') {
    return { status: 'aguardando_relatorio', label: 'Aguardando relatório do ChatGPT', dueDate: open.scheduled_date || open.inspection_date, inspection: open }
  }

  const due = schedule?.current
  if (!due) {
    return { status: 'em_dia', label: 'Em dia', dueDate: schedule?.next || null, inspection: open }
  }

  // Coberta: vistoria concluída a partir da data programada, ou presencial
  // em andamento aberta a partir dela.
  const covered = inspections.some(
    (item) => item.inspection_date >= due && (item.status === 'Concluída' || (item === open && item.mode !== 'remota')),
  )
  if (covered) {
    return { status: 'em_dia', label: 'Em dia', dueDate: schedule.next, inspection: open }
  }

  const late = today > addDays(due, 1)
  const remoteOpen = open?.mode === 'remota' ? open : null
  if (late) {
    const days = Math.round((toUTC(today) - toUTC(due)) / DAY)
    return { status: REMOTE_STATUS.LATE, label: `${REMOTE_STATUS_LABEL.atrasada} (${days} dia${days === 1 ? '' : 's'})`, dueDate: due, daysLate: days, inspection: open }
  }
  if (remoteOpen?.link_sent_at) {
    return { status: REMOTE_STATUS.AWAITING_TENANT, label: REMOTE_STATUS_LABEL.aguardando_locatario, dueDate: due, inspection: open }
  }
  return { status: REMOTE_STATUS.AWAITING_LINK, label: REMOTE_STATUS_LABEL.aguardando_envio, dueDate: due, inspection: open }
}

// ---------- link ----------
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/

/** 32 bytes aleatórios (crypto seguro) em base64url = 43 caracteres. */
export function generateLinkToken(cryptoImpl = globalThis.crypto) {
  const bytes = new Uint8Array(32)
  cryptoImpl.getRandomValues(bytes)
  let binary = ''
  bytes.forEach((byte) => {
    binary += String.fromCharCode(byte)
  })
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

export function isValidTokenFormat(token) {
  return TOKEN_PATTERN.test(String(token || ''))
}

export function buildRemoteLinkUrl(origin, token) {
  return `${String(origin).replace(/\/+$/, '')}/#${REMOTE_ROUTE}/${token}`
}

export const LINK_PROBLEM_MESSAGE = {
  not_found: 'Link de vistoria inválido. Confira se copiou o endereço completo ou peça um novo link à locadora.',
  revoked: 'Este link foi substituído ou cancelado pela locadora. Peça um novo link.',
  expired: 'Este link expirou (vale por 1 dia). Peça um novo link à locadora.',
  submitted: 'Esta vistoria já foi enviada. Obrigado!',
  concluded: 'Esta vistoria já foi concluída pela locadora.',
  rental_closed: 'A locação deste veículo foi encerrada. Este link não é mais válido.',
}

/** Confere se o link ainda pode ser usado. Servidor decide com isto. */
export function evaluateLink({ link, inspection, rentalStatus, now = new Date() }) {
  if (!link || !inspection) return { ok: false, reason: 'not_found' }
  if (link.revoked_at) return { ok: false, reason: 'revoked' }
  if (inspection.status === 'Concluída') return { ok: false, reason: 'concluded' }
  if (link.used_at || inspection.remote_submitted_at) return { ok: false, reason: 'submitted' }
  if (rentalStatus !== 'Ativa') return { ok: false, reason: 'rental_closed' }
  if (new Date(link.expires_at).getTime() <= new Date(now).getTime()) return { ok: false, reason: 'expired' }
  return { ok: true, reason: null }
}

export function buildRemoteWhatsAppMessage({ tenantName, model, plate, link, company }) {
  return [
    `Olá, ${tenantName || 'locatário'}!`,
    '',
    `Está na hora de realizar a vistoria periódica do veículo ${model || ''}, placa ${plate || ''}.`.replace(/\s+,/, ','),
    '',
    'Acesse o link abaixo, informe a quilometragem atual e registre as dez fotografias seguindo as orientações apresentadas.',
    '',
    link,
    '',
    'Agradecemos pela colaboração.',
    companyOrDefault(company),
  ]
    .join('\n')
    .trim()
}

/**
 * Foto da galeria (antiga) x foto tirada agora: se a foto traz data de
 * captura (EXIF) e ela é anterior ao início desta sessão de fotos, recusa.
 * Sem data na foto não dá pra afirmar nada -> aceita (não inventa).
 * `capturedAt` vem do EXIF sem fuso (hora local do celular).
 */
export const MAX_PHOTO_AGE_MINUTES = 60

export function isPhotoTooOld(capturedAt, now = new Date(), maxMinutes = MAX_PHOTO_AGE_MINUTES) {
  if (!capturedAt) return false
  const [date, time = '00:00:00'] = String(capturedAt).replace(' ', 'T').split('T')
  const [y, m, d] = date.split('-').map(Number)
  const [hh, mm, ss] = time.split(':').map(Number)
  if (!y || !m || !d) return false
  // Hora local do celular comparada com a hora local deste navegador.
  const taken = new Date(y, m - 1, d, hh || 0, mm || 0, ss || 0).getTime()
  return new Date(now).getTime() - taken > maxMinutes * 60000
}
