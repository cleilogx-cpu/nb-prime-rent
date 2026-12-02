import test from 'node:test'
import assert from 'node:assert/strict'
import { REVIEW_LEVEL, computeReviewStatus } from './inspectionRules.js'
import {
  CATEGORY,
  DEFAULT_REVIEW_INTERVAL_KM,
  buildMaintenanceBlock,
  buildReviewAlerts,
  effectiveIntervalKm,
  expensePayloadFor,
  lastPeriodicReview,
  reviewSummary,
  servicesSince,
  validateMaintenanceForm,
  vehicleReviewPatch,
} from './maintenance.js'

const byd = { id: 'v1', plate: 'UIZ9D65', model: 'BYD Dolphin Mini', review_interval_km: 20000, review_alert_km: 1000, next_review_km: 20000, current_km: 0 }
const rec = (milestone, km, date, extra = {}) => ({ id: `r${milestone}`, vehicle_id: 'v1', category: CATEGORY.REVIEW, review_milestone_km: milestone, km, performed_at: date, ...extra })
const apply = (vehicle, records) => ({ ...vehicle, ...vehicleReviewPatch(vehicle, records) })

test('intervalo padrão 20.000 km, configurável por veículo', () => {
  assert.equal(DEFAULT_REVIEW_INTERVAL_KM, 20000)
  assert.equal(effectiveIntervalKm({}), 20000)
  assert.equal(effectiveIntervalKm({ review_interval_km: 10000 }), 10000)
})

test('exemplo do pedido: 19.000 próxima, 20.000 pendente, 39.000 próxima, 40.000 pendente', () => {
  assert.equal(computeReviewStatus(byd, 18999).level, REVIEW_LEVEL.NORMAL)
  assert.equal(computeReviewStatus(byd, 19000).level, REVIEW_LEVEL.SCHEDULE)
  assert.equal(computeReviewStatus(byd, 20000).level, REVIEW_LEVEL.OVERDUE)
  const after20 = apply(byd, [rec(20000, 20100, '2026-12-10')])
  assert.equal(after20.next_review_km, 40000)
  assert.equal(computeReviewStatus(after20, 38999).level, REVIEW_LEVEL.NORMAL)
  assert.equal(computeReviewStatus(after20, 39000).level, REVIEW_LEVEL.SCHEDULE)
  assert.equal(computeReviewStatus(after20, 40000).level, REVIEW_LEVEL.OVERDUE)
})

test('revisão feita antecipada (19.800 km) conta como a de 20.000 e passa a acompanhar a de 40.000', () => {
  const early = apply(byd, [rec(20000, 19800, '2026-12-05')])
  assert.equal(early.last_review_km, 19800)
  assert.equal(early.last_review_milestone_km, 20000)
  assert.equal(early.next_review_km, 40000)
  const summary = reviewSummary(early, 19800)
  assert.equal(summary.level, REVIEW_LEVEL.NORMAL)
  assert.equal(summary.nextKm, 40000)
  assert.equal(summary.remainingKm, 20200)
  assert.equal(summary.exceededKm, null)
  assert.equal(summary.label, 'Em dia')
})

test('pendente: mostra o excedido, nunca restante negativo', () => {
  const summary = reviewSummary(byd, 25000)
  assert.equal(summary.level, REVIEW_LEVEL.OVERDUE)
  assert.equal(summary.remainingKm, null)
  assert.equal(summary.exceededKm, 5000)
  assert.equal(summary.label, 'Revisão pendente')
})

test('manutenção geral não vira revisão periódica', () => {
  const general = { id: 'g1', vehicle_id: 'v1', category: CATEGORY.GENERAL, maintenance_type: 'Freios', km: 15000, performed_at: '2026-12-01' }
  assert.equal(vehicleReviewPatch(byd, [general]), null)
  assert.equal(lastPeriodicReview([general]), null)
  const veh = apply(byd, [general])
  assert.equal(computeReviewStatus(veh, 19500).level, REVIEW_LEVEL.SCHEDULE)
})

test('a última revisão é a de maior marco (não a última lançada)', () => {
  const records = [rec(40000, 40100, '2027-03-01'), rec(20000, 19900, '2026-12-01')]
  assert.equal(lastPeriodicReview(records).review_milestone_km, 40000)
  assert.equal(vehicleReviewPatch(byd, records).next_review_km, 60000)
  // apagando/editando para sobrar só a de 20.000, volta a acompanhar a de 40.000
  assert.equal(vehicleReviewPatch(byd, [records[1]]).next_review_km, 40000)
})

test('intervalo diferente por veículo (10.000 km)', () => {
  const small = { ...byd, review_interval_km: 10000, next_review_km: 10000 }
  const patched = apply(small, [rec(10000, 10050, '2026-12-01')])
  assert.equal(patched.next_review_km, 20000)
  assert.equal(computeReviewStatus(patched, 19000).level, REVIEW_LEVEL.SCHEDULE)
})

test('validação do formulário', () => {
  const base = { vehicle_id: 'v1', category: CATEGORY.REVIEW, performed_at: '2026-12-05', km: '19800', review_milestone_km: '20000', total_amount: '850', expense_source: 'vehicle_fund' }
  assert.deepEqual(validateMaintenanceForm({ form: base, vehicle: byd, today: '2026-12-10' }).errors, {})
  const dup = validateMaintenanceForm({ form: base, vehicle: byd, records: [rec(20000, 20000, '2026-11-01')], today: '2026-12-10' })
  assert.match(dup.errors.review_milestone_km, /já está registrada/)
  // editar o próprio registro não conta como duplicado
  assert.equal(validateMaintenanceForm({ form: base, vehicle: byd, records: [rec(20000, 20000, '2026-11-01')], editingId: 'r20000', today: '2026-12-10' }).errors.review_milestone_km, undefined)
  assert.ok(validateMaintenanceForm({ form: { ...base, performed_at: '2026-12-20' }, vehicle: byd, today: '2026-12-10' }).errors.performed_at)
  assert.ok(validateMaintenanceForm({ form: { ...base, km: '' }, vehicle: byd, today: '2026-12-10' }).errors.km)
  assert.ok(validateMaintenanceForm({ form: { ...base, expense_source: '' }, vehicle: byd, today: '2026-12-10' }).errors.expense_source)
  assert.equal(validateMaintenanceForm({ form: { ...base, total_amount: '0', expense_source: '' }, vehicle: byd, today: '2026-12-10' }).errors.expense_source, undefined)
  assert.ok(validateMaintenanceForm({ form: { ...base, total_amount: '-5' }, vehicle: byd, today: '2026-12-10' }).errors.total_amount)
  const general = { vehicle_id: 'v1', category: CATEGORY.GENERAL, performed_at: '2026-12-05', km: '15000', maintenance_type: '', total_amount: '' }
  assert.ok(validateMaintenanceForm({ form: general, vehicle: byd, today: '2026-12-10' }).errors.maintenance_type)
  // pulou uma revisão: só avisa
  const skip = validateMaintenanceForm({ form: { ...base, review_milestone_km: '40000' }, vehicle: byd, today: '2026-12-10' })
  assert.deepEqual(skip.errors, {})
  assert.equal(skip.warnings.length >= 1, true)
})

test('custo lançado em Custos: categoria Manutenção, sem duplicar', () => {
  const payload = expensePayloadFor({ vehicle_id: 'v1', category: CATEGORY.REVIEW, review_milestone_km: 20000, performed_at: '2026-12-05', total_amount: '850.5', workshop: 'BYD Porto Velho', expense_source: 'clei', payment_method: 'PIX' }, byd)
  assert.equal(payload.category, 'maintenance')
  assert.equal(payload.amount, 850.5)
  assert.equal(payload.source, 'clei')
  assert.equal(payload.expense_date, '2026-12-05')
  assert.match(payload.description, /Revisão periódica de 20\.000 km — BYD Porto Velho \(UIZ9D65\)/)
})

test('alertas do Dashboard: pendente primeiro, com km atual e prevista', () => {
  const rows = [
    { vehicle: { id: 'a', plate: 'BBB1B11', model: 'X' }, review: computeReviewStatus(byd, 19100) },
    { vehicle: { id: 'b', plate: 'AAA1A11', model: 'Y' }, review: computeReviewStatus(byd, 21000) },
    { vehicle: { id: 'c', plate: 'CCC1C11', model: 'Z' }, review: computeReviewStatus(byd, 5000) },
  ]
  const alerts = buildReviewAlerts(rows)
  assert.equal(alerts.length, 2)
  assert.deepEqual(alerts.map((item) => [item.plate, item.level]), [['AAA1A11', REVIEW_LEVEL.OVERDUE], ['BBB1B11', REVIEW_LEVEL.SCHEDULE]])
  assert.equal(alerts[0].exceededKm, 1000)
  assert.equal(alerts[0].currentKm, 21000)
  assert.equal(alerts[1].remainingKm, 900)
  assert.equal(alerts[1].nextKm, 20000)
})

test('bloco do material do ChatGPT: histórico e serviços desde a última vistoria', () => {
  const veh = apply(byd, [rec(20000, 19800, '2026-12-05')])
  const records = [
    rec(20000, 19800, '2026-12-05', { workshop: 'BYD', description: 'Revisão completa', parts_replaced: 'Filtro do ar-condicionado' }),
    { id: 'g', vehicle_id: 'v1', category: CATEGORY.GENERAL, maintenance_type: 'Freios', km: 15000, performed_at: '2026-11-10' },
  ]
  assert.deepEqual(servicesSince(records, '2026-11-27').map((item) => item.id), ['r20000'])
  const block = buildMaintenanceBlock({ summary: reviewSummary(veh, 19800), records, sinceDate: '2026-11-27' })
  const text = block.rows.map(([a, b]) => `${a}: ${b}`).join('\n')
  assert.match(text, /Quilometragem atual: 19\.800 km/)
  assert.match(text, /Última revisão realizada: Revisão de 20\.000 km/)
  assert.match(text, /Data da última revisão: 05\/12\/2026/)
  assert.match(text, /Próxima revisão programada: 40\.000 km/)
  assert.match(text, /Quilometragem restante: 20\.200 km/)
  assert.match(text, /Situação atual da revisão: Em dia/)
  assert.equal(block.services.length, 1)
  assert.match(block.services[0], /Revisão periódica: Revisão periódica de 20\.000 km — Oficina: BYD — Serviços: Revisão completa — Peças\/componentes substituídos: Filtro do ar-condicionado/)
  const empty = buildMaintenanceBlock({ summary: reviewSummary(byd, 100), records: [], sinceDate: null })
  assert.match(empty.rows.map(([a, b]) => `${a}: ${b}`).join('\n'), /Nenhuma revisão registrada no sistema/)
})
