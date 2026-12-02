import { supabase } from '../lib/supabaseClient.js'
import { CATEGORY, effectiveIntervalKm, expensePayloadFor, reviewTypeName, vehicleReviewPatch } from '../lib/maintenance.js'

const TABLE = 'maintenance_records'
const EXPENSES = 'expenses'

async function currentUser() {
  const { data } = await supabase.auth.getUser()
  return data?.user ?? null
}

/** Histórico (todos os veículos ou um só), com o custo ligado quando houver. */
export async function listMaintenanceRecords({ vehicleId = null } = {}) {
  let query = supabase.from(TABLE).select('*').order('performed_at', { ascending: false }).order('created_at', { ascending: false })
  if (vehicleId) query = query.eq('vehicle_id', vehicleId)
  const { data: records, error } = await query
  if (error) return { data: [], error }

  const ids = (records ?? []).map((item) => item.id)
  let expenses = []
  if (ids.length > 0) {
    const result = await supabase.from(EXPENSES).select('id, maintenance_record_id, source, payment_method, amount').in('maintenance_record_id', ids)
    expenses = result.data ?? []
  }
  const byRecord = Object.fromEntries(expenses.map((item) => [item.maintenance_record_id, item]))
  return {
    data: (records ?? []).map((item) => ({ ...item, expense_id: byRecord[item.id]?.id ?? null, expense_source: byRecord[item.id]?.source ?? null, payment_method: byRecord[item.id]?.payment_method ?? null })),
    error: null,
  }
}

function recordColumns(form) {
  const isReview = form.category === CATEGORY.REVIEW
  const milestone = isReview ? Number(form.review_milestone_km) : null
  return {
    vehicle_id: form.vehicle_id,
    category: form.category,
    maintenance_type: isReview ? reviewTypeName(milestone) : String(form.maintenance_type).trim(),
    performed_at: form.performed_at,
    km: Number(form.km),
    workshop: String(form.workshop ?? '').trim() || null,
    description: String(form.description ?? '').trim() || null,
    parts_replaced: String(form.parts_replaced ?? '').trim() || null,
    total_amount: form.total_amount === '' || form.total_amount === null || form.total_amount === undefined ? 0 : Number(form.total_amount),
    review_milestone_km: milestone,
    notes: String(form.notes ?? '').trim() || null,
  }
}

/**
 * Depois de qualquer mudança: reflete no cadastro do veículo a revisão mais
 * avançada registrada (próxima revisão, última revisão) e sobe a
 * quilometragem atual se o serviço foi feito com km maior (nunca diminui).
 */
async function syncVehicle(vehicleId) {
  const [{ data: vehicle }, { data: records }] = await Promise.all([
    supabase.from('vehicles').select('*').eq('id', vehicleId).maybeSingle(),
    supabase.from(TABLE).select('*').eq('vehicle_id', vehicleId),
  ])
  if (!vehicle) return { error: new Error('Veículo não encontrado.') }

  const patch = vehicleReviewPatch(vehicle, records ?? []) || {}
  const maxKm = (records ?? []).reduce((max, item) => Math.max(max, Number(item.km) || 0), 0)
  if (maxKm > Number(vehicle.current_km || 0)) patch.current_km = maxKm
  if (!vehicle.review_interval_km) patch.review_interval_km = effectiveIntervalKm(vehicle)
  if (Object.keys(patch).length === 0) return { data: vehicle, error: null }

  const { data, error } = await supabase.from('vehicles').update(patch).eq('id', vehicleId).select('*').single()
  return { data, error }
}

async function audit(action, record, extra = {}) {
  const user = await currentUser()
  await supabase.from('audit_logs').insert({
    action,
    entity: TABLE,
    entity_id: record.id,
    user_id: user?.id ?? null,
    after_data: record,
    justification: `${record.maintenance_type} — ${record.km} km — R$ ${Number(record.total_amount || 0).toFixed(2)}`,
    ...extra,
  })
}

/** Cria/atualiza/apaga o custo ligado ao registro (um lançamento só, sem duplicar). */
async function syncExpense(record, form, vehicle, existingExpenseId) {
  const amount = Number(record.total_amount || 0)
  if (amount <= 0) {
    if (existingExpenseId) {
      const { error } = await supabase.from(EXPENSES).delete().eq('id', existingExpenseId)
      return { error }
    }
    return { error: null }
  }
  const payload = expensePayloadFor({ ...record, expense_source: form.expense_source, payment_method: form.payment_method }, vehicle)
  if (existingExpenseId) {
    const { error } = await supabase.from(EXPENSES).update(payload).eq('id', existingExpenseId)
    return { error }
  }
  const user = await currentUser()
  const { error } = await supabase.from(EXPENSES).insert({ ...payload, maintenance_record_id: record.id, created_by: user?.id ?? null })
  return { error }
}

export async function createMaintenanceRecord(form, vehicle) {
  const user = await currentUser()
  const { data: record, error } = await supabase
    .from(TABLE)
    .insert({ ...recordColumns(form), created_by: user?.id ?? null, created_by_email: user?.email ?? null })
    .select('*')
    .single()
  if (error) {
    if (error.code === '23505') return { data: null, error: { ...error, message: 'Essa revisão já está registrada para este veículo.' } }
    return { data: null, error }
  }

  const expense = await syncExpense(record, form, vehicle, null)
  if (expense.error) {
    // Sem o custo o registro ficaria inconsistente: desfaz.
    await supabase.from(TABLE).delete().eq('id', record.id)
    return { data: null, error: { message: 'Não foi possível lançar o custo em Custos. Nada foi salvo.' } }
  }
  const sync = await syncVehicle(record.vehicle_id)
  await audit(record.category === CATEGORY.REVIEW ? 'REVIEW_DONE' : 'MAINTENANCE_CREATED', record)
  return { data: record, vehicle: sync.data ?? null, error: sync.error ? { message: 'Registro salvo, mas não foi possível atualizar a revisão do veículo.' } : null }
}

export async function updateMaintenanceRecord(id, form, vehicle, existingExpenseId) {
  const { data: record, error } = await supabase
    .from(TABLE)
    .update({ ...recordColumns(form), updated_at: new Date().toISOString() })
    .eq('id', id)
    .select('*')
    .single()
  if (error) {
    if (error.code === '23505') return { data: null, error: { ...error, message: 'Essa revisão já está registrada para este veículo.' } }
    return { data: null, error }
  }
  const expense = await syncExpense(record, form, vehicle, existingExpenseId)
  if (expense.error) return { data: record, error: { message: 'Registro salvo, mas não foi possível atualizar o custo em Custos.' } }
  const sync = await syncVehicle(record.vehicle_id)
  await audit('MAINTENANCE_UPDATED', record)
  return { data: record, vehicle: sync.data ?? null, error: sync.error ? { message: 'Registro salvo, mas não foi possível atualizar a revisão do veículo.' } : null }
}

/** Só manutenção geral pode ser apagada (o banco também barra); o custo some junto. */
export async function deleteMaintenanceRecord(record) {
  if (record.category !== CATEGORY.GENERAL) {
    return { error: { message: 'Revisão periódica faz parte do histórico e não pode ser apagada. Corrija editando o registro.' } }
  }
  const { error } = await supabase.from(TABLE).delete().eq('id', record.id)
  if (!error) await audit('MAINTENANCE_DELETED', record)
  return { error }
}

/** Registros do veículo (pro material do ChatGPT), mais recentes primeiro. */
export async function listVehicleMaintenance(vehicleId) {
  const { data, error } = await supabase.from(TABLE).select('*').eq('vehicle_id', vehicleId).order('performed_at', { ascending: false })
  return { data: data ?? [], error }
}
