import test from 'node:test'
import assert from 'node:assert/strict'
import {
  INSPECTION_STATUS,
  PHOTO_SLOTS,
  REVIEW_LEVEL,
  SCHEDULE_STATUS,
  computeInspectionSchedule,
  computeKmProgress,
  computeReviewStatus,
  inspectionPhotoFileName,
  inspectionReportFileName,
  nextReviewKm,
} from './inspectionRules.js'

const byd = { review_interval_km: 20000, review_alert_km: 1000 }

test('tabela de revisão do pedido (intervalo 20.000, antecedência 1.000)', () => {
  assert.equal(computeReviewStatus(byd, 18500).level, REVIEW_LEVEL.NORMAL)
  assert.equal(computeReviewStatus(byd, 19000).level, REVIEW_LEVEL.SCHEDULE)
  assert.equal(computeReviewStatus(byd, 19750).level, REVIEW_LEVEL.SCHEDULE)
  const overdue = computeReviewStatus(byd, 20100)
  assert.equal(overdue.level, REVIEW_LEVEL.OVERDUE)
  assert.equal(overdue.nextKm, 20000)
  assert.equal(overdue.message, 'ATENÇÃO — REVISÃO VENCIDA.')
  assert.equal(computeReviewStatus(byd, 19000).message, 'ATENÇÃO — AGENDAR COM PRIORIDADE A REVISÃO DO VEÍCULO.')
})

test('39.000 e 59.000 km alertam quando as revisões anteriores foram registradas', () => {
  const after20 = { ...byd, last_review_km: 20000 }
  assert.equal(nextReviewKm(after20), 40000)
  assert.equal(computeReviewStatus(after20, 39000).level, REVIEW_LEVEL.SCHEDULE)
  const after40 = { ...byd, last_review_km: 40000 }
  assert.equal(computeReviewStatus(after40, 59000).level, REVIEW_LEVEL.SCHEDULE)
})

test('não avança sozinha: passou de 20.000 sem registrar revisão continua vencida', () => {
  const status = computeReviewStatus(byd, 41000)
  assert.equal(status.nextKm, 20000)
  assert.equal(status.level, REVIEW_LEVEL.OVERDUE)
})

test('"Próxima revisão (km)" do cadastro tem prioridade sobre o intervalo', () => {
  assert.equal(nextReviewKm({ ...byd, next_review_km: 40000 }), 40000)
  assert.equal(computeReviewStatus({ next_review_km: 10000, review_alert_km: 500 }, 9600).level, REVIEW_LEVEL.SCHEDULE)
  assert.equal(computeReviewStatus({}, 9600).level, REVIEW_LEVEL.NONE)
})

test('quilometragem percorrida, dias entre vistorias e alerta de km menor', () => {
  assert.deepEqual(computeKmProgress({ km: 19350, previousKm: 18200, date: '2026-11-27', previousDate: '2026-11-20' }), { kmDriven: 1150, days: 7, decreased: false })
  assert.equal(computeKmProgress({ km: 18000, previousKm: 18200 }).decreased, true)
  assert.equal(computeKmProgress({ km: 18000 }).kmDriven, null)
})

test('agenda semanal: primeira vistoria a partir do início da locação', () => {
  const first = computeInspectionSchedule({ rentalStartDate: '2026-11-27', today: '2026-11-27' })
  assert.equal(first.status, SCHEDULE_STATUS.TODAY)
  const late = computeInspectionSchedule({ rentalStartDate: '2026-11-20', today: '2026-11-27' })
  assert.equal(late.status, SCHEDULE_STATUS.LATE)
  assert.equal(late.daysLate, 7)
})

test('agenda semanal: próxima = última concluída + 7 dias', () => {
  const ok = computeInspectionSchedule({ rentalStartDate: '2026-10-01', lastConcludedDate: '2026-11-25', today: '2026-11-27' })
  assert.equal(ok.status, SCHEDULE_STATUS.ON_TIME)
  assert.equal(ok.dueDate, '2026-12-02')
  const late = computeInspectionSchedule({ rentalStartDate: '2026-10-01', lastConcludedDate: '2026-11-18', today: '2026-11-27' })
  assert.equal(late.status, SCHEDULE_STATUS.LATE)
  assert.equal(late.daysLate, 2)
  assert.equal(late.label, 'Vistoria atrasada há 2 dias')
})

test('vistoria exportada esperando relatório', () => {
  const status = computeInspectionSchedule({ rentalStartDate: '2026-11-01', today: '2026-11-27', openInspection: { status: INSPECTION_STATUS.AWAITING_REPORT } })
  assert.equal(status.status, SCHEDULE_STATUS.AWAITING_REPORT)
  assert.equal(status.label, 'Aguardando relatório do ChatGPT')
})

test('nomes de arquivo padronizados', () => {
  assert.equal(inspectionReportFileName('UIZ-9D65', '2026-11-27'), 'VISTORIA_UIZ9D65_2026-11-27.pdf')
  assert.equal(inspectionPhotoFileName('UIZ9D65', '2026-11-27', 7), 'VISTORIA_UIZ9D65_2026-11-27_FOTO07_PNEU_DIANTEIRO_ESQUERDO.jpg')
  assert.equal(PHOTO_SLOTS.length, 10)
})

test('relatório: número da vistoria, média diária e empresa padrão', async () => {
  const { inspectionCode, dailyAverageKm, companyOrDefault } = await import('./inspectionRules.js')
  assert.equal(inspectionCode('uiz-9d65', '2026-11-27'), 'VS-UIZ9D65-20261127')
  assert.equal(dailyAverageKm(1150, 7), 164.3)
  assert.equal(dailyAverageKm(null, 7), null)
  assert.equal(dailyAverageKm(500, 0), null)
  assert.equal(dailyAverageKm(-200, 7), null)
  assert.equal(companyOrDefault(''), 'NB Prime Rent')
  assert.equal(companyOrDefault('  '), 'NB Prime Rent')
  assert.equal(companyOrDefault('Outra Locadora'), 'Outra Locadora')
})

test('relatório: revisão sem km negativo e barra só com dados coerentes', async () => {
  const { reviewReportFigures, computeReviewStatus } = await import('./inspectionRules.js')
  const vehicle = { next_review_km: 20000, review_interval_km: 10000, review_alert_km: 1000 }
  assert.deepEqual(reviewReportFigures(computeReviewStatus(vehicle, 15000), 10000), { remainingKm: 5000, exceededKm: null, progressPercent: 50 })
  assert.deepEqual(reviewReportFigures(computeReviewStatus(vehicle, 25000), 10000), { remainingKm: null, exceededKm: 5000, progressPercent: 100 })
  assert.deepEqual(reviewReportFigures(computeReviewStatus(vehicle, 15000), null), { remainingKm: 5000, exceededKm: null, progressPercent: null })
  assert.deepEqual(reviewReportFigures(computeReviewStatus(vehicle, 5000), 10000), { remainingKm: 15000, exceededKm: null, progressPercent: null })
  assert.deepEqual(reviewReportFigures(computeReviewStatus({}, 15000), 10000), { remainingKm: null, exceededKm: null, progressPercent: null })
})
