import { REVIEW_LEVEL, computeReviewStatus } from './inspectionRules.js'

/**
 * Regras do menu Manutenção (revisões periódicas + manutenções gerais).
 * Tudo aqui é cálculo puro, sem banco, pra ser testado e reaproveitado pela
 * tela, pelo Dashboard e pelo material de vistoria do ChatGPT.
 *
 * Revisão por MARCO: a revisão "de 20.000 km" vale mesmo se feita antes
 * (19.800) ou depois (20.300). Registrada, o sistema passa a acompanhar o
 * marco seguinte (40.000). Manutenção geral nunca conta como revisão.
 */

export const CATEGORY = { REVIEW: 'revisao_periodica', GENERAL: 'manutencao_geral' }
export const CATEGORY_LABEL = {
  [CATEGORY.REVIEW]: 'Revisão periódica',
  [CATEGORY.GENERAL]: 'Manutenção geral',
}

/** Intervalo inicial da frota (BYD). Pode ser trocado veículo a veículo. */
export const DEFAULT_REVIEW_INTERVAL_KM = 20000

export const GENERAL_TYPES = [
  'Pneus (troca / alinhamento / balanceamento)',
  'Freios',
  'Suspensão',
  'Bateria 12 V',
  'Elétrica / eletrônica',
  'Ar-condicionado',
  'Funilaria e pintura',
  'Vidros e retrovisores',
  'Recall',
  'Outro serviço',
]

export const EXPENSE_SOURCES = [
  { value: 'vehicle_fund', label: 'Fundo do veículo' },
  { value: 'clei', label: 'Clei' },
  { value: 'edson', label: 'Edson' },
]
export const PAYMENT_METHODS = ['PIX', 'Cartão', 'Dinheiro', 'Boleto']

const num = (value) => (value === null || value === undefined || value === '' ? null : Number(value))
const fmtKm = (value) => (value === null || value === undefined ? 'Não informada' : `${Number(value).toLocaleString('pt-BR')} km`)
const brDate = (iso) => (iso ? String(iso).slice(0, 10).split('-').reverse().join('/') : 'Não informada')

export function effectiveIntervalKm(vehicle) {
  const own = num(vehicle?.review_interval_km)
  return own && own > 0 ? own : DEFAULT_REVIEW_INTERVAL_KM
}

export function reviewTypeName(milestoneKm) {
  return `Revisão periódica de ${Number(milestoneKm).toLocaleString('pt-BR')} km`
}

/** A revisão mais avançada já registrada (maior marco; empate = data mais recente). */
export function lastPeriodicReview(records) {
  const periodic = (records ?? []).filter((item) => item.category === CATEGORY.REVIEW && num(item.review_milestone_km))
  if (periodic.length === 0) return null
  return periodic.reduce((best, item) => {
    const a = Number(best.review_milestone_km)
    const b = Number(item.review_milestone_km)
    if (b > a) return item
    if (b === a && String(item.performed_at) > String(best.performed_at)) return item
    return best
  })
}

/**
 * Campos do veículo que dependem das revisões registradas. null = nenhuma
 * revisão registrada (não mexe no cadastro).
 */
export function vehicleReviewPatch(vehicle, records) {
  const last = lastPeriodicReview(records)
  if (!last) return null
  const milestone = Number(last.review_milestone_km)
  return {
    last_review_km: num(last.km),
    last_review_at: last.performed_at,
    last_review_milestone_km: milestone,
    next_review_km: milestone + effectiveIntervalKm(vehicle),
  }
}

/** Quadro da revisão pro veículo (tela Manutenção, Dashboard e material). */
export function reviewSummary(vehicle, currentKm) {
  const km = num(currentKm) ?? num(vehicle?.current_km)
  const status = computeReviewStatus(vehicle, km)
  return {
    currentKm: km,
    lastDate: vehicle?.last_review_at || null,
    lastKm: num(vehicle?.last_review_km),
    lastMilestoneKm: num(vehicle?.last_review_milestone_km),
    nextKm: status.nextKm,
    remainingKm: status.remainingKm !== null && status.remainingKm > 0 ? status.remainingKm : null,
    exceededKm: status.remainingKm !== null && status.remainingKm <= 0 ? Math.abs(status.remainingKm) : null,
    level: status.level,
    label: status.label,
    message: status.message,
    intervalKm: effectiveIntervalKm(vehicle),
  }
}

/**
 * Alertas de revisão pro Dashboard (próxima / pendente), separados das
 * pendências de VISTORIA fotográfica. Pendente primeiro.
 */
export function buildReviewAlerts(rows) {
  return (rows ?? [])
    .filter((row) => row.review?.level === REVIEW_LEVEL.SCHEDULE || row.review?.level === REVIEW_LEVEL.OVERDUE)
    .map((row) => ({
      vehicleId: row.vehicle.id,
      plate: row.vehicle.plate,
      model: row.vehicle.model,
      level: row.review.level,
      label: row.review.label,
      currentKm: row.review.currentKm,
      nextKm: row.review.nextKm,
      remainingKm: row.review.remainingKm !== null && row.review.remainingKm > 0 ? row.review.remainingKm : null,
      exceededKm: row.review.remainingKm !== null && row.review.remainingKm <= 0 ? Math.abs(row.review.remainingKm) : null,
    }))
    .sort((a, b) => (a.level === b.level ? String(a.plate).localeCompare(String(b.plate)) : a.level === REVIEW_LEVEL.OVERDUE ? -1 : 1))
}

/**
 * Valida o formulário de registro. Devolve { errors, warnings }:
 * errors impedem salvar; warnings só avisam.
 */
export function validateMaintenanceForm({ form, vehicle, records = [], editingId = null, today }) {
  const errors = {}
  const warnings = []
  const isReview = form.category === CATEGORY.REVIEW

  if (!form.vehicle_id) errors.vehicle_id = 'Escolha o veículo.'
  if (![CATEGORY.REVIEW, CATEGORY.GENERAL].includes(form.category)) errors.category = 'Escolha a categoria.'
  if (!isReview && !String(form.maintenance_type ?? '').trim()) errors.maintenance_type = 'Informe o tipo de manutenção.'
  if (!form.performed_at) errors.performed_at = 'Informe a data da realização.'
  else if (today && form.performed_at > today) errors.performed_at = 'A data não pode ser no futuro.'

  const km = num(form.km)
  if (km === null || !Number.isInteger(km) || km < 0) errors.km = 'Informe a quilometragem do veículo no serviço.'

  const amount = form.total_amount === '' || form.total_amount === null || form.total_amount === undefined ? 0 : Number(form.total_amount)
  if (!Number.isFinite(amount) || amount < 0) errors.total_amount = 'Valor inválido.'
  else if (amount > 0 && !form.expense_source) errors.expense_source = 'Informe quem pagou (origem do recurso) para lançar em Custos.'

  if (isReview) {
    const milestone = num(form.review_milestone_km)
    if (milestone === null || !Number.isInteger(milestone) || milestone <= 0) {
      errors.review_milestone_km = 'Informe a revisão (marco em km) que foi realizada.'
    } else {
      const duplicate = records.find((item) => item.id !== editingId && item.vehicle_id === form.vehicle_id && item.category === CATEGORY.REVIEW && Number(item.review_milestone_km) === milestone)
      if (duplicate) errors.review_milestone_km = `A revisão de ${milestone.toLocaleString('pt-BR')} km já está registrada (${brDate(duplicate.performed_at)}).`
      const expected = vehicle ? reviewSummary(vehicle, vehicle.current_km).nextKm : null
      if (!errors.review_milestone_km && expected && milestone > expected) {
        warnings.push(`Está sendo registrada a revisão de ${milestone.toLocaleString('pt-BR')} km, mas a próxima programada era ${expected.toLocaleString('pt-BR')} km. Confira se não faltou registrar a anterior.`)
      }
    }
  }

  if (km !== null && vehicle && num(vehicle.current_km) !== null && km < Number(vehicle.current_km) - 5000) {
    warnings.push(`A quilometragem informada (${fmtKm(km)}) é bem menor que a atual do veículo (${fmtKm(vehicle.current_km)}). O serviço pode ter sido feito antes — confira.`)
  }
  return { errors, warnings }
}

/** Custo que o registro lança em Custos (categoria Manutenção). */
export function expensePayloadFor(record, vehicle) {
  const label = record.category === CATEGORY.REVIEW ? reviewTypeName(record.review_milestone_km) : record.maintenance_type
  return {
    vehicle_id: record.vehicle_id,
    expense_date: record.performed_at,
    category: 'maintenance',
    description: `${label}${record.workshop ? ` — ${record.workshop}` : ''}${vehicle?.plate ? ` (${vehicle.plate})` : ''}`,
    amount: Number(record.total_amount || 0),
    source: record.expense_source || null,
    payment_method: record.payment_method || 'PIX',
    notes: 'Lançado automaticamente pelo menu Manutenção.',
  }
}

/** Serviços feitos desde uma data (exclusiva), do mais recente pro mais antigo. */
export function servicesSince(records, sinceDate) {
  return (records ?? [])
    .filter((item) => !sinceDate || String(item.performed_at) > String(sinceDate))
    .sort((a, b) => String(b.performed_at).localeCompare(String(a.performed_at)))
}

/**
 * Bloco "HISTÓRICO DE REVISÕES E MANUTENÇÕES" do material pro ChatGPT:
 * pares rótulo/valor + lista de serviços desde a última vistoria.
 */
export function buildMaintenanceBlock({ summary, records, sinceDate }) {
  const rows = [
    ['Quilometragem atual', fmtKm(summary.currentKm)],
    [
      'Última revisão realizada',
      summary.lastMilestoneKm ? `Revisão de ${summary.lastMilestoneKm.toLocaleString('pt-BR')} km` : summary.lastDate || summary.lastKm ? 'Registrada, sem marco informado' : 'Nenhuma revisão registrada no sistema',
    ],
    ['Data da última revisão', summary.lastDate ? brDate(summary.lastDate) : 'Não se aplica'],
    ['Quilometragem na última revisão', summary.lastKm !== null ? fmtKm(summary.lastKm) : 'Não se aplica'],
    ['Próxima revisão programada', summary.nextKm ? fmtKm(summary.nextKm) : 'Sem controle de revisão'],
    summary.exceededKm !== null
      ? ['Quilometragem excedida', fmtKm(summary.exceededKm)]
      : ['Quilometragem restante', summary.remainingKm !== null ? fmtKm(summary.remainingKm) : 'Não se aplica'],
    ['Situação atual da revisão', summary.label],
  ]
  const services = servicesSince(records, sinceDate).map((item) => {
    const name = item.category === CATEGORY.REVIEW ? reviewTypeName(item.review_milestone_km) : item.maintenance_type
    const parts = [
      `${brDate(item.performed_at)} · ${fmtKm(item.km)} · ${CATEGORY_LABEL[item.category]}: ${name}`,
      item.workshop ? `Oficina: ${item.workshop}` : null,
      item.description ? `Serviços: ${item.description}` : null,
      item.parts_replaced ? `Peças/componentes substituídos: ${item.parts_replaced}` : null,
    ].filter(Boolean)
    return parts.join(' — ')
  })
  return { rows, services, sinceDate: sinceDate || null }
}
