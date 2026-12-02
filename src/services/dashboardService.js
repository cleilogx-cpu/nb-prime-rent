import { supabase } from '../lib/supabaseClient.js'
import { summarizeVehicleStatuses } from '../lib/vehicleStatus.js'
import { computePaymentTotals } from '../lib/paymentAggregation.js'
import { listOverdueCharges, listUpcomingCharges } from './chargesService.js'
import { listRentalsWithPendingChecklist } from './locationsService.js'
import { buildInspectionPendencies, listInspectionOverview } from './inspectionsService.js'
import { buildReviewAlerts } from '../lib/maintenance.js'

/**
 * Visão Geral: status da frota + próximos vencimentos/atrasados
 * (`contract_charges`, persistido de verdade desde o PR3 -- antes disso
 * não existia como calcular isso).
 */
export async function fetchOverviewData() {
  // Frota inteira, sem limite -- a seção "Veículos cadastrados" agora tem
  // filtro Todos/Disponíveis/Alugados (Dashboard.jsx), então precisa dos
  // veículos todos, não só os 8 mais recentes. A frota é pequena, então
  // uma consulta sem paginação não é problema.
  const { data: vehicles, error: vehiclesError } = await supabase
    .from('vehicles')
    .select('id,plate,model,color,current_km,status,maintenance')
    .order('created_at', { ascending: false })

  if (vehiclesError) {
    return { data: null, error: vehiclesError }
  }

  const { data: overdueCharges, error: overdueError } = await listOverdueCharges()

  if (overdueError) {
    return { data: null, error: overdueError }
  }

  // Cobrança preventiva: vencimentos de hoje até 7 dias. Falha aqui também
  // não derruba o Dashboard (é lembrete, igual às pendências).
  const { data: upcomingCharges, error: upcomingError } = await listUpcomingCharges()
  if (upcomingError) {
    console.warn('Falha ao carregar os próximos vencimentos:', upcomingError.message)
  }

  // Falha aqui não derruba o Dashboard inteiro -- Pendências é um lembrete
  // operacional, não pode esconder frota/pagamentos atrasados se der erro.
  const { data: pendingChecklists, error: pendingError } = await listRentalsWithPendingChecklist()
  if (pendingError) {
    console.warn('Falha ao carregar as pendências do checklist:', pendingError.message)
  }

  // Vistorias e revisões: lembrete operacional, falha aqui não derruba o Dashboard.
  const { data: inspectionRows, error: inspectionError } = await listInspectionOverview()
  if (inspectionError) {
    console.warn('Falha ao carregar as pendências de vistoria:', inspectionError.message)
  }

  const { rentedCount, availableCount, maintenanceCount } = summarizeVehicleStatuses(vehicles)

  return {
    data: {
      vehicles: vehicles ?? [],
      rentedCount,
      availableCount,
      maintenanceCount,
      overdueCharges: overdueCharges ?? [],
      upcomingCharges: upcomingCharges ?? [],
      pendingChecklists: pendingChecklists ?? [],
      inspectionPendencies: inspectionError ? [] : buildInspectionPendencies(inspectionRows),
      // Revisão mecânica (menu Manutenção) fica separada da pendência de vistoria fotográfica.
      reviewAlerts: inspectionError ? [] : buildReviewAlerts(inspectionRows),
    },
    error: null,
  }
}

/**
 * Recebimentos + despesas crus (sem filtro) pro Resumo Financeiro do
 * Dashboard -- busca uma vez só e recalcula no cliente com
 * `computePaymentTotals` a cada troca de mês/ano/veículo, sem refazer a
 * consulta ao Supabase a cada clique no filtro.
 */
export async function fetchFinancialRawData() {
  const [{ data: payments, error: paymentsError }, { data: expenses, error: expensesError }] = await Promise.all([
    supabase.from('rental_payments').select('vehicle_id,amount,is_cancelled,destination,payment_date'),
    supabase.from('expenses').select('vehicle_id,amount,expense_date'),
  ])

  if (paymentsError) {
    return { data: null, error: paymentsError }
  }

  if (expensesError) {
    return { data: null, error: expensesError }
  }

  return { data: { payments: payments ?? [], expenses: expenses ?? [] }, error: null }
}

/**
 * Resumo Financeiro: recebimentos/despesas/resultado bruto do período
 * (mês/ano/veículo escolhidos), via a mesma `computePaymentTotals` que
 * Recebimentos usa -- os números batem entre as duas telas.
 */
export async function fetchFinancialSummary({ periodStart, periodEnd, vehicleId } = {}) {
  const { data, error } = await fetchFinancialRawData()

  if (error) {
    return { data: null, error }
  }

  const totals = computePaymentTotals({ payments: data.payments, expenses: data.expenses, periodStart, periodEnd, vehicleId })

  return { data: totals, error: null }
}
