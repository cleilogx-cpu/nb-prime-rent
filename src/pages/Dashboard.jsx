import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { AlertTriangle, CalendarClock, Camera, ClipboardCheck, ShieldCheck, Truck, Wrench } from 'lucide-react'
import { getPendingChecklistItems } from '../lib/rentalChecklist.js'
import { fetchOverviewData, fetchFinancialRawData } from '../services/dashboardService.js'
import { listVehicles } from '../services/vehiclesService.js'
import { computePaymentTotals, monthRange, yearRange, MONTH_LABELS } from '../lib/paymentAggregation.js'
import { getVehicleDisplayStatus, isVehicleAvailable, isVehicleRented } from '../lib/vehicleStatus.js'
import { formatCurrency, formatDate, formatTenantAddress } from '../lib/format.js'
import { DUE_SOON_DAYS, buildChargeMessage, describeUpcoming, todayLocalISO } from '../lib/chargeDue.js'
import LoadingScreen from '../components/LoadingScreen.jsx'
import WhatsAppLink from '../components/WhatsAppLink.jsx'

function InfoCard({ label, value, icon, to }) {
  const content = (
    <div className={`rounded-[28px] border border-white/10 bg-slate-900/80 p-6 shadow-lg shadow-black/20 ${to ? 'transition hover:border-amber-300/30' : ''}`}>
      <div className="flex items-center justify-between gap-4">
        <p className="text-sm uppercase tracking-[0.35em] text-slate-500">{label}</p>
        <div className="inline-flex h-11 w-11 items-center justify-center rounded-2xl bg-amber-300/10 text-amber-300">
          {icon}
        </div>
      </div>
      <p className="mt-6 text-3xl font-semibold text-white">{value}</p>
    </div>
  )

  // Com `to`, o cartão vira atalho pra lista de Veículos já filtrada.
  return to ? (
    <Link to={to} className="block" aria-label={`${label}: ${value}. Abrir lista de veículos`}>
      {content}
    </Link>
  ) : (
    content
  )
}

function OverdueChargeRow({ charge }) {
  const tenant = charge.tenants

  return (
    <div className="rounded-2xl border border-white/10 bg-slate-950/70 px-4 py-3 text-sm">
      <div className="flex items-center justify-between gap-3">
        <Link to="/contracts" className="font-medium text-white hover:text-amber-300">
          {charge.vehicles?.plate || 'Veículo'} — {charge.contracts?.contract_number || 'Contrato'}
        </Link>
        <span className="font-semibold text-rose-300">{formatCurrency(charge.amount)}</span>
      </div>
      <p className="mt-1 text-xs text-slate-500">
        Vencimento: {formatDate(charge.due_date)} · {charge.overdue_days} dia(s) atrasado
      </p>
      <p className="mt-2 text-sm text-slate-300">{tenant?.full_name || 'Locatário não informado'}</p>
      {tenant ? (
        <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-500">
          <span>{tenant.phone || tenant.whatsapp || 'Telefone não informado'}</span>
          <WhatsAppLink phone={tenant.whatsapp || tenant.phone} message={buildChargeMessage(charge, 'overdue')} />
          <span>· {formatTenantAddress(tenant)}</span>
        </div>
      ) : null}
    </div>
  )
}

// Cobrança preventiva: vencimento de hoje até DUE_SOON_DAYS (7) dias.
function UpcomingChargeRow({ charge, today }) {
  const tenant = charge.tenants

  return (
    <div className="rounded-2xl border border-white/10 bg-slate-950/70 px-4 py-3 text-sm">
      <div className="flex items-center justify-between gap-3">
        <Link to="/contracts" className="font-medium text-white hover:text-amber-300">
          {charge.vehicles?.plate || 'Veículo'} — {tenant?.full_name || 'Locatário não informado'}
        </Link>
        <span className="font-semibold text-amber-300">{formatCurrency(charge.amount)}</span>
      </div>
      <p className="mt-1 text-xs text-slate-500">
        Vencimento: {formatDate(charge.due_date)} · {describeUpcoming(charge.due_date, today)}
      </p>
      {tenant ? (
        <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-slate-500">
          <span>{tenant.phone || tenant.whatsapp || 'Telefone não informado'}</span>
          <WhatsAppLink phone={tenant.whatsapp || tenant.phone} message={buildChargeMessage(charge, 'upcoming')} />
        </div>
      ) : null}
    </div>
  )
}

// Só mostra o que falta fazer (concluído fica só no detalhe da locação).
function PendingChecklistRow({ rental }) {
  return (
    <Link
      to={`/locations?open=${rental.id}`}
      className="block min-h-14 rounded-2xl border border-white/10 bg-slate-950/70 px-4 py-3 text-sm transition hover:border-amber-300/30"
    >
      <p className="font-medium text-white">
        {rental.vehicles?.plate || 'Veículo'} — {rental.tenants?.full_name || 'Locatário não informado'}
      </p>
      <ul className="mt-2 space-y-1 text-xs text-amber-300/90">
        {getPendingChecklistItems(rental).map((item) => (
          <li key={item.key}>⚠ {item.pendingLabel}</li>
        ))}
      </ul>
    </Link>
  )
}

const PERIOD_MODE ={ MONTH: 'month', YEAR: 'year', CUSTOM: 'custom' }

const now = new Date()

export default function Dashboard() {
  const [overview, setOverview] = useState(null)
  const [vehicles, setVehicles] = useState([])
  const [payments, setPayments] = useState([])
  const [expenses, setExpenses] = useState([])
  const [error, setError] = useState(null)
  const [loading, setLoading] = useState(true)
  const [periodMode, setPeriodMode] = useState(PERIOD_MODE.MONTH)
  const [month, setMonth] = useState(now.getMonth() + 1)
  const [year, setYear] = useState(now.getFullYear())
  const [customStart, setCustomStart] = useState(monthRange(now.getFullYear(), now.getMonth() + 1).periodStart)
  const [customEnd, setCustomEnd] = useState(monthRange(now.getFullYear(), now.getMonth() + 1).periodEnd)
  const [vehicleId, setVehicleId] = useState('')
  const [fleetFilter, setFleetFilter] = useState('all')

  useEffect(() => {
    const load = async () => {
      setLoading(true)
      const [{ data: overviewData, error: overviewError }, { data: vehiclesData }, { data: financialData, error: financialError }] = await Promise.all([
        fetchOverviewData(),
        listVehicles(),
        fetchFinancialRawData(),
      ])

      if (overviewError) {
        setError(overviewError.message || 'Erro ao carregar dados do Supabase.')
      } else if (financialError) {
        setError(financialError.message || 'Erro ao carregar os dados financeiros.')
      } else {
        setOverview(overviewData)
        setPayments(financialData.payments)
        setExpenses(financialData.expenses)
      }

      setVehicles(vehiclesData ?? [])
      setLoading(false)
    }

    load()
  }, [])

  const { periodStart, periodEnd } = useMemo(() => {
    if (periodMode === PERIOD_MODE.YEAR) {
      return yearRange(year)
    }
    if (periodMode === PERIOD_MODE.CUSTOM) {
      return { periodStart: customStart, periodEnd: customEnd }
    }
    return monthRange(year, month)
  }, [periodMode, year, month, customStart, customEnd])

  const periodLabel = periodMode === PERIOD_MODE.YEAR
    ? `${year}`
    : periodMode === PERIOD_MODE.CUSTOM
      ? `${formatDate(customStart)} — ${formatDate(customEnd)}`
      : `${MONTH_LABELS[month - 1]} / ${year}`

  const financialTotals = useMemo(
    () => computePaymentTotals({ payments, expenses, periodStart, periodEnd, vehicleId: vehicleId || undefined }),
    [payments, expenses, periodStart, periodEnd, vehicleId],
  )

  const selectedVehicleLabel = useMemo(() => {
    if (!vehicleId) {
      return 'Todos os veículos'
    }
    const vehicle = vehicles.find((item) => item.id === vehicleId)
    return vehicle?.plate || 'Veículo'
  }, [vehicleId, vehicles])

  // Ordena disponíveis primeiro, depois alugados, depois o resto (só
  // manutenção, sem estar alugado) -- mesma lógica central de status de
  // src/lib/vehicleStatus.js, sem duplicar a regra aqui.
  const sortedFleetVehicles = useMemo(() => {
    const priority = (vehicle) => {
      if (isVehicleAvailable(vehicle)) return 0
      if (isVehicleRented(vehicle)) return 1
      return 2
    }
    return [...(overview?.vehicles ?? [])].sort((a, b) => priority(a) - priority(b))
  }, [overview])

  const filteredFleetVehicles = useMemo(() => {
    if (fleetFilter === 'available') {
      return sortedFleetVehicles.filter((vehicle) => isVehicleAvailable(vehicle))
    }
    if (fleetFilter === 'rented') {
      return sortedFleetVehicles.filter((vehicle) => isVehicleRented(vehicle))
    }
    return sortedFleetVehicles
  }, [sortedFleetVehicles, fleetFilter])

  if (loading) {
    return <LoadingScreen />
  }

  if (error) {
    return (
      <div className="rounded-3xl border border-rose-500/30 bg-rose-500/10 p-8 text-slate-100">
        <p className="text-lg font-semibold text-rose-100">Falha ao carregar o dashboard</p>
        <p className="mt-3 text-sm text-rose-200">{error}</p>
      </div>
    )
  }

  return (
    <div className="space-y-8">
      {/* Visão Geral */}
      <div className="rounded-[32px] border border-white/10 bg-slate-900/80 p-8 shadow-xl shadow-black/30">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <p className="text-sm uppercase tracking-[0.35em] text-amber-300/80">Visão Geral</p>
            <h2 className="mt-3 text-3xl font-semibold text-white">Frota e vencimentos</h2>
          </div>
          <p className="text-sm text-slate-400">{MONTH_LABELS[now.getMonth()]} de {now.getFullYear()}</p>
        </div>

        <div className="mt-8 grid gap-4 sm:grid-cols-3">
          <InfoCard label="Veículos alugados" value={overview.rentedCount} icon={<Truck size={18} />} to="/vehicles?status=alugado" />
          <InfoCard label="Veículos disponíveis" value={overview.availableCount} icon={<Truck size={18} />} to="/vehicles?status=disponivel" />
          <InfoCard label="Em manutenção" value={overview.maintenanceCount} icon={<ShieldCheck size={18} />} to="/vehicles?status=manutencao" />
        </div>
      </div>

      <div className="rounded-[32px] border border-white/10 bg-slate-900/80 p-6 shadow-xl shadow-black/30 sm:p-8">
        <div className="flex items-center gap-3">
          <CalendarClock size={18} className="text-amber-300" />
          <h3 className="text-lg font-semibold text-white">Pagamentos próximos do vencimento — {overview.upcomingCharges.length}</h3>
        </div>
        <p className="mt-1 text-xs text-slate-500">Vencem hoje ou nos próximos {DUE_SOON_DAYS} dias. Use o WhatsApp para lembrar o locatário antes do vencimento.</p>
        <div className="mt-5 space-y-3">
          {overview.upcomingCharges.length === 0 ? (
            <p className="text-sm text-slate-500">Nenhum pagamento vence nos próximos {DUE_SOON_DAYS} dias.</p>
          ) : (
            overview.upcomingCharges.map((charge) => <UpcomingChargeRow key={charge.id} charge={charge} today={todayLocalISO()} />)
          )}
        </div>
      </div>

      <div className="rounded-[32px] border border-white/10 bg-slate-900/80 p-6 shadow-xl shadow-black/30 sm:p-8">
        <div className="flex items-center gap-3">
          <AlertTriangle size={18} className="text-rose-300" />
          <h3 className="text-lg font-semibold text-white">Pagamentos atrasados — {overview.overdueCharges.length}</h3>
        </div>
        <div className="mt-5 space-y-3">
          {overview.overdueCharges.length === 0 ? (
            <p className="text-sm text-slate-500">Nenhum pagamento atrasado. 🎉</p>
          ) : (
            overview.overdueCharges.map((charge) => <OverdueChargeRow key={charge.id} charge={charge} />)
          )}
        </div>
      </div>

      <div className="rounded-[32px] border border-white/10 bg-slate-900/80 p-6 shadow-xl shadow-black/30 sm:p-8">
        <div className="flex items-center gap-3">
          <ClipboardCheck size={18} className="text-amber-300" />
          <h3 className="text-lg font-semibold text-white">Pendências — {overview.pendingChecklists.length}</h3>
        </div>
        <div className="mt-5 space-y-3">
          {overview.pendingChecklists.length === 0 ? (
            <p className="text-sm text-slate-500">Nenhuma pendência operacional nas locações ativas.</p>
          ) : (
            overview.pendingChecklists.map((rental) => <PendingChecklistRow key={rental.id} rental={rental} />)
          )}
        </div>
      </div>

      <div className="rounded-[32px] border border-white/10 bg-slate-900/80 p-6 shadow-xl shadow-black/30 sm:p-8">
        <div className="flex items-center gap-3">
          <Camera size={18} className="text-amber-300" />
          <h3 className="text-lg font-semibold text-white">Vistorias pendentes — {overview.inspectionPendencies.length}</h3>
        </div>
        <div className="mt-5 space-y-3">
          {overview.inspectionPendencies.length === 0 ? (
            <p className="text-sm text-slate-500">Nenhuma vistoria pendente.</p>
          ) : (
            overview.inspectionPendencies.map((item) => (
              <Link
                key={item.vehicleId}
                to={item.inspectionId ? `/vistorias/${item.inspectionId}` : `/vistorias?veiculo=${item.vehicleId}`}
                className="block min-h-14 rounded-2xl border border-white/10 bg-slate-950/70 px-4 py-3 text-sm transition hover:border-amber-300/30"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <p className="font-medium text-white">{item.name}</p>
                  {item.schedule ? (
                    <span className="rounded-full border border-white/10 bg-slate-900 px-2.5 py-0.5 text-[11px] font-semibold text-sky-200">{item.schedule.label}</span>
                  ) : null}
                </div>
                {item.tenantName ? (
                  <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-400">
                    <span>Locatário: {item.tenantName}</span>
                    {item.phone ? (
                      <span className="inline-flex items-center gap-1">
                        {item.phone}
                        <WhatsAppLink phone={item.phone} message={`Olá, ${item.tenantName}! Sobre a vistoria do veículo ${item.model || ''}, placa ${item.plate}.`} />
                      </span>
                    ) : null}
                    {item.schedule?.dueDate ? <span>Data prevista: {formatDate(item.schedule.dueDate)}</span> : null}
                  </p>
                ) : null}
                <ul className="mt-2 space-y-1 text-xs text-amber-300/90">
                  {item.messages.map((text) => (
                    <li key={text}>⚠ {text}</li>
                  ))}
                </ul>
              </Link>
            ))
          )}
        </div>
      </div>

      {/* Revisões (manutenção mecânica) — separado das vistorias fotográficas */}
      <div className="rounded-[32px] border border-white/10 bg-slate-900/80 p-6 shadow-xl shadow-black/30 sm:p-8">
        <div className="flex items-center gap-3">
          <Wrench size={18} className="text-amber-300" />
          <h3 className="text-lg font-semibold text-white">Revisões — {overview.reviewAlerts.length}</h3>
        </div>
        <div className="mt-5 space-y-3">
          {overview.reviewAlerts.length === 0 ? (
            <p className="text-sm text-slate-500">Nenhuma revisão próxima ou pendente.</p>
          ) : (
            overview.reviewAlerts.map((item) => {
              const overdue = item.exceededKm !== null
              return (
                <Link
                  key={item.vehicleId}
                  to={`/manutencao?veiculo=${item.vehicleId}`}
                  className="block min-h-14 rounded-2xl border border-white/10 bg-slate-950/70 px-4 py-3 text-sm transition hover:border-amber-300/30"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <p className="font-medium text-white">{item.plate} — {item.model}</p>
                    <span className={`rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${overdue ? 'border-rose-400/30 bg-rose-500/10 text-rose-200' : 'border-amber-300/30 bg-amber-300/10 text-amber-200'}`}>{item.label}</span>
                  </div>
                  <p className="mt-2 text-xs text-slate-300">
                    Quilometragem atual: {item.currentKm !== null ? `${Number(item.currentKm).toLocaleString('pt-BR')} km` : '—'} · Revisão prevista: {Number(item.nextKm).toLocaleString('pt-BR')} km
                  </p>
                  <p className={`mt-1 text-xs ${overdue ? 'text-rose-300' : 'text-amber-300/90'}`}>
                    {overdue ? `⚠ Revisão pendente: ${Number(item.exceededKm).toLocaleString('pt-BR')} km excedidos.` : `⚠ Faltam ${Number(item.remainingKm).toLocaleString('pt-BR')} km para a revisão.`}
                  </p>
                </Link>
              )
            })
          )}
        </div>
      </div>

      {/* Resumo Financeiro */}
      <div className="rounded-[32px] border border-white/10 bg-slate-900/80 p-6 shadow-xl shadow-black/30 sm:p-8">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <p className="text-sm uppercase tracking-[0.35em] text-amber-300/80">Resumo Financeiro</p>
            <h2 className="mt-3 text-2xl font-semibold text-white">
              {periodLabel} — {selectedVehicleLabel}
            </h2>
          </div>

          <div className="flex flex-wrap gap-3">
            <div className="inline-flex gap-2 rounded-2xl border border-white/10 bg-slate-950/70 p-1">
              {[
                { value: PERIOD_MODE.MONTH, label: 'Mês' },
                { value: PERIOD_MODE.YEAR, label: 'Ano' },
                { value: PERIOD_MODE.CUSTOM, label: 'Personalizado' },
              ].map((option) => (
                <button
                  key={option.value}
                  type="button"
                  onClick={() => setPeriodMode(option.value)}
                  className={`rounded-xl px-3 py-2 text-xs font-semibold uppercase tracking-[0.2em] transition ${
                    periodMode === option.value ? 'bg-amber-300/15 text-amber-200' : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {option.label}
                </button>
              ))}
            </div>

            {periodMode === PERIOD_MODE.MONTH ? (
              <>
                <select value={month} onChange={(event) => setMonth(Number(event.target.value))} className="rounded-2xl border border-white/10 bg-slate-950/70 px-3 py-2 text-sm text-white outline-none">
                  {MONTH_LABELS.map((label, index) => (
                    <option key={label} value={index + 1}>{label}</option>
                  ))}
                </select>
                <select value={year} onChange={(event) => setYear(Number(event.target.value))} className="rounded-2xl border border-white/10 bg-slate-950/70 px-3 py-2 text-sm text-white outline-none">
                  {[year - 1, year, year + 1].map((option) => (
                    <option key={option} value={option}>{option}</option>
                  ))}
                </select>
              </>
            ) : null}

            {periodMode === PERIOD_MODE.YEAR ? (
              <select value={year} onChange={(event) => setYear(Number(event.target.value))} className="rounded-2xl border border-white/10 bg-slate-950/70 px-3 py-2 text-sm text-white outline-none">
                {[year - 1, year, year + 1].map((option) => (
                  <option key={option} value={option}>{option}</option>
                ))}
              </select>
            ) : null}

            {periodMode === PERIOD_MODE.CUSTOM ? (
              <>
                <input type="date" value={customStart} onChange={(event) => setCustomStart(event.target.value)} className="rounded-2xl border border-white/10 bg-slate-950/70 px-3 py-2 text-sm text-white outline-none" />
                <input type="date" value={customEnd} onChange={(event) => setCustomEnd(event.target.value)} className="rounded-2xl border border-white/10 bg-slate-950/70 px-3 py-2 text-sm text-white outline-none" />
              </>
            ) : null}

            <select value={vehicleId} onChange={(event) => setVehicleId(event.target.value)} className="rounded-2xl border border-white/10 bg-slate-950/70 px-3 py-2 text-sm text-white outline-none">
              <option value="">Todos os veículos</option>
              {vehicles.map((vehicle) => (
                <option key={vehicle.id} value={vehicle.id}>{vehicle.plate}</option>
              ))}
            </select>
          </div>
        </div>

        <div className="mt-8 grid gap-4 lg:grid-cols-3">
          <div className="rounded-[24px] border border-white/10 bg-slate-950/70 p-5">
            <p className="text-sm uppercase tracking-[0.3em] text-slate-500">Recebimentos</p>
            <p className="mt-4 text-2xl font-semibold text-white">{formatCurrency(financialTotals.receivedTotal)}</p>
          </div>
          <div className="rounded-[24px] border border-white/10 bg-slate-950/70 p-5">
            <p className="text-sm uppercase tracking-[0.3em] text-slate-500">Despesas</p>
            <p className="mt-4 text-2xl font-semibold text-white">{formatCurrency(financialTotals.expensesTotal)}</p>
          </div>
          <div className="rounded-[24px] border border-white/10 bg-slate-950/70 p-5">
            <p className="text-sm uppercase tracking-[0.3em] text-slate-500">Resultado bruto</p>
            <p className="mt-4 text-2xl font-semibold text-white">{formatCurrency(financialTotals.grossResult)}</p>
          </div>
        </div>

        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <div className="rounded-[24px] border border-white/10 bg-slate-950/70 p-5">
            <p className="text-sm uppercase tracking-[0.3em] text-slate-500">Pago no período</p>
            <p className="mt-4 text-2xl font-semibold text-white">{formatCurrency(financialTotals.paidTotal)}</p>
          </div>
          <div className="rounded-[24px] border border-white/10 bg-slate-950/70 p-5">
            <p className="text-sm uppercase tracking-[0.3em] text-slate-500">Cancelado</p>
            <p className="mt-4 text-2xl font-semibold text-white">{formatCurrency(financialTotals.cancelledTotal)}</p>
          </div>
        </div>

      </div>

      <div className="rounded-[32px] border border-white/10 bg-slate-900/80 p-8 shadow-xl shadow-black/30">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="text-sm uppercase tracking-[0.35em] text-amber-300/80">Frota</p>
            <h3 className="mt-2 text-2xl font-semibold text-white">Veículos cadastrados</h3>
          </div>

          <div className="inline-flex gap-2 rounded-2xl border border-white/10 bg-slate-950/70 p-1">
            {[
              { value: 'all', label: 'Todos' },
              { value: 'available', label: 'Disponíveis' },
              { value: 'rented', label: 'Alugados' },
            ].map((option) => (
              <button
                key={option.value}
                type="button"
                onClick={() => setFleetFilter(option.value)}
                className={`rounded-xl px-3 py-2 text-xs font-semibold uppercase tracking-[0.2em] transition ${
                  fleetFilter === option.value ? 'bg-amber-300/15 text-amber-200' : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {option.label}
              </button>
            ))}
          </div>
        </div>

        {filteredFleetVehicles.length === 0 ? (
          <p className="mt-6 rounded-3xl border border-white/10 bg-slate-950/50 p-6 text-sm text-slate-400">
            {overview.vehicles.length === 0
              ? <>Nenhum veículo encontrado. Verifique a tabela <strong>vehicles</strong> no Supabase.</>
              : 'Nenhum veículo nessa situação.'}
          </p>
        ) : (
          <div className="mt-6 grid gap-4 md:grid-cols-2">
            {filteredFleetVehicles.map((vehicle) => (
              <div key={vehicle.id} className="rounded-[28px] border border-white/10 bg-slate-950/80 p-5 shadow-sm shadow-black/10">
                <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <p className="text-sm uppercase tracking-[0.35em] text-slate-500">{vehicle.model || 'Modelo não informado'}</p>
                    <h4 className="mt-2 text-xl font-semibold text-white">{vehicle.plate}</h4>
                  </div>
                  <span className="rounded-full bg-amber-300/10 px-3 py-1 text-xs font-semibold uppercase tracking-[0.25em] text-amber-300">
                    {getVehicleDisplayStatus(vehicle)}
                  </span>
                </div>

                <div className="mt-5 grid gap-3 sm:grid-cols-2">
                  <div className="rounded-3xl bg-slate-900/90 px-4 py-4 text-sm text-slate-300">
                    <p className="text-xs uppercase tracking-[0.3em] text-slate-500">Cor</p>
                    <p className="mt-2 text-base text-white">{vehicle.color || 'Não informado'}</p>
                  </div>
                  <div className="rounded-3xl bg-slate-900/90 px-4 py-4 text-sm text-slate-300">
                    <p className="text-xs uppercase tracking-[0.3em] text-slate-500">Quilometragem atual</p>
                    <p className="mt-2 text-base text-white">{vehicle.current_km ? `${Number(vehicle.current_km).toLocaleString('pt-BR')} km` : 'Não informado'}</p>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
