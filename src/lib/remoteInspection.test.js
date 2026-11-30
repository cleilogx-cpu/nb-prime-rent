import test from 'node:test'
import assert from 'node:assert/strict'
import {
  REMOTE_STATUS,
  buildRemoteLinkUrl,
  buildRemoteWhatsAppMessage,
  computeRemoteSchedule,
  evaluateLink,
  generateLinkToken,
  isPhotoTooOld,
  isValidTokenFormat,
  scheduledDates,
} from './remoteInspection.js'

// 2026-11-30 é segunda-feira. Implantação: 2026-12-01 (terça).
const base = { frequency: 'semanal', reference: 'dia_fixo', weekday: 1, startDate: '2026-12-01' }

test('sem pendência antes da implantação (próxima = primeira segunda depois)', () => {
  assert.deepEqual(scheduledDates({ ...base, rentalStartDate: '2026-06-10', today: '2026-11-30' }), { current: null, next: '2026-12-07' })
  assert.deepEqual(scheduledDates({ ...base, rentalStartDate: '2026-06-10', today: '2026-12-06' }), { current: null, next: '2026-12-07' })
})

test('semanal toda segunda', () => {
  assert.deepEqual(scheduledDates({ ...base, rentalStartDate: '2026-06-10', today: '2026-12-07' }), { current: '2026-12-07', next: '2026-12-14' })
  assert.deepEqual(scheduledDates({ ...base, rentalStartDate: '2026-06-10', today: '2026-12-10' }), { current: '2026-12-07', next: '2026-12-14' })
  assert.deepEqual(scheduledDates({ ...base, rentalStartDate: '2026-06-10', today: '2026-12-14' }), { current: '2026-12-14', next: '2026-12-21' })
})

test('quinzenal no dia fixo pula uma semana', () => {
  const q = { ...base, frequency: 'quinzenal', rentalStartDate: '2026-06-10' }
  assert.deepEqual(scheduledDates({ ...q, today: '2026-12-15' }), { current: '2026-12-07', next: '2026-12-21' })
  assert.deepEqual(scheduledDates({ ...q, today: '2026-12-21' }), { current: '2026-12-21', next: '2027-01-04' })
})

test('locação que começa depois da implantação usa a 1ª segunda a partir do início', () => {
  assert.deepEqual(scheduledDates({ ...base, rentalStartDate: '2026-12-09', today: '2026-12-10' }), { current: null, next: '2026-12-14' })
})

test('referência = início da locação', () => {
  const r = { ...base, reference: 'inicio_locacao', rentalStartDate: '2026-12-03' }
  assert.deepEqual(scheduledDates({ ...r, today: '2026-12-09' }), { current: '2026-12-03', next: '2026-12-10' })
  assert.deepEqual(scheduledDates({ ...r, today: '2026-12-10' }), { current: '2026-12-10', next: '2026-12-17' })
  // locação antiga: só datas a partir da implantação
  assert.deepEqual(scheduledDates({ ...base, reference: 'inicio_locacao', rentalStartDate: '2026-06-10', today: '2026-12-05' }), { current: '2026-12-02', next: '2026-12-09' })
})

const sched = { current: '2026-12-07', next: '2026-12-14' }

test('status: aguardando envio, aguardando locatário, recebida, atrasada', () => {
  assert.equal(computeRemoteSchedule({ schedule: sched, inspections: [], today: '2026-12-07' }).status, REMOTE_STATUS.AWAITING_LINK)
  const openRemote = { id: 'a', status: 'Rascunho', mode: 'remota', inspection_date: '2026-12-07', scheduled_date: '2026-12-07' }
  assert.equal(computeRemoteSchedule({ schedule: sched, inspections: [openRemote], today: '2026-12-07' }).status, REMOTE_STATUS.AWAITING_LINK)
  const sent = { ...openRemote, link_sent_at: '2026-12-07T10:00:00Z' }
  assert.equal(computeRemoteSchedule({ schedule: sched, inspections: [sent], today: '2026-12-08' }).status, REMOTE_STATUS.AWAITING_TENANT)
  const late = computeRemoteSchedule({ schedule: sched, inspections: [sent], today: '2026-12-09' })
  assert.equal(late.status, REMOTE_STATUS.LATE)
  assert.equal(late.daysLate, 2)
  const received = { ...sent, remote_submitted_at: '2026-12-07T15:00:00Z' }
  assert.equal(computeRemoteSchedule({ schedule: sched, inspections: [received], today: '2026-12-09' }).status, REMOTE_STATUS.RECEIVED)
})

test('vistoria concluída ou presencial em andamento cobre a data (sem alerta duplicado)', () => {
  const done = { id: 'b', status: 'Concluída', mode: 'remota', inspection_date: '2026-12-07' }
  assert.equal(computeRemoteSchedule({ schedule: sched, inspections: [done], today: '2026-12-10' }).status, 'em_dia')
  const presencial = { id: 'c', status: 'Rascunho', mode: 'presencial', inspection_date: '2026-12-08' }
  assert.equal(computeRemoteSchedule({ schedule: sched, inspections: [presencial], today: '2026-12-10' }).status, 'em_dia')
  const oldDone = { id: 'd', status: 'Concluída', mode: 'presencial', inspection_date: '2026-12-01' }
  assert.equal(computeRemoteSchedule({ schedule: sched, inspections: [oldDone], today: '2026-12-07' }).status, REMOTE_STATUS.AWAITING_LINK)
  const awaiting = { id: 'e', status: 'Aguardando relatório', mode: 'presencial', inspection_date: '2026-12-07' }
  assert.equal(computeRemoteSchedule({ schedule: sched, inspections: [awaiting], today: '2026-12-09' }).status, 'aguardando_relatorio')
})

test('token: aleatório, 43 caracteres, formato validado', () => {
  const a = generateLinkToken()
  const b = generateLinkToken()
  assert.equal(a.length, 43)
  assert.notEqual(a, b)
  assert.equal(isValidTokenFormat(a), true)
  assert.equal(isValidTokenFormat('UIZ9D65'), false)
  assert.equal(isValidTokenFormat(`${a}x`), false)
  assert.equal(isValidTokenFormat("' or 1=1 --"), false)
})

test('evaluateLink', () => {
  const now = new Date('2026-12-07T12:00:00Z')
  const link = { expires_at: '2026-12-08T10:00:00Z' }
  const inspection = { status: 'Rascunho' }
  assert.deepEqual(evaluateLink({ link, inspection, rentalStatus: 'Ativa', now }), { ok: true, reason: null })
  assert.equal(evaluateLink({ link: null, inspection, rentalStatus: 'Ativa', now }).reason, 'not_found')
  assert.equal(evaluateLink({ link: { ...link, revoked_at: 'x' }, inspection, rentalStatus: 'Ativa', now }).reason, 'revoked')
  assert.equal(evaluateLink({ link, inspection, rentalStatus: 'Ativa', now: new Date('2026-12-08T10:00:01Z') }).reason, 'expired')
  assert.equal(evaluateLink({ link: { ...link, used_at: 'x' }, inspection, rentalStatus: 'Ativa', now }).reason, 'submitted')
  assert.equal(evaluateLink({ link, inspection: { status: 'Concluída' }, rentalStatus: 'Ativa', now }).reason, 'concluded')
  assert.equal(evaluateLink({ link, inspection, rentalStatus: 'Encerrada', now }).reason, 'rental_closed')
})

test('link e mensagem do WhatsApp', () => {
  assert.equal(buildRemoteLinkUrl('https://app.exemplo/', 'abc'), 'https://app.exemplo/#/vistoria-remota/abc')
  const text = buildRemoteWhatsAppMessage({ tenantName: 'Maria', model: 'BYD Dolphin', plate: 'ABC1D23', link: 'https://x/#/vistoria-remota/abc', company: 'Locadora Exemplo' })
  assert.match(text, /^Olá, Maria!/)
  assert.match(text, /veículo BYD Dolphin, placa ABC1D23\./)
  assert.match(text, /https:\/\/x\/#\/vistoria-remota\/abc/)
  assert.match(text, /Locadora Exemplo$/)
})

test('foto antiga da galeria é recusada; sem data, aceita', () => {
  const now = new Date(2026, 11, 7, 10, 0, 0)
  assert.equal(isPhotoTooOld('2026-12-07T09:30:00', now), false)
  assert.equal(isPhotoTooOld('2026-12-07T08:30:00', now), true)
  assert.equal(isPhotoTooOld('2026-11-20T10:00:00', now), true)
  assert.equal(isPhotoTooOld(null, now), false)
})
