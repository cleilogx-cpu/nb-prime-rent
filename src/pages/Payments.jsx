import { useEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangle, FileUp, PlusCircle, Search, Wallet2 } from 'lucide-react'
import ConfirmDialog from '../components/ConfirmDialog.jsx'
import PaymentCard from '../components/PaymentCard.jsx'
import PaymentDetailsDrawer from '../components/PaymentDetailsDrawer.jsx'
import PaymentFilters, { PERIOD_MODE } from '../components/PaymentFilters.jsx'
import PaymentForm from '../components/PaymentForm.jsx'
import CancelPaymentDialog from '../components/CancelPaymentDialog.jsx'
import Toast from '../components/Toast.jsx'
import { cancelPayment, listPayments } from '../services/paymentsService.js'
import { listActiveLocations } from '../services/locationsService.js'
import { listDeposits } from '../services/depositsService.js'
import { listContracts } from '../services/contractsService.js'
import { useAuth } from '../hooks/useAuth.jsx'
import { useCompany } from '../hooks/useCompany.js'
import { PIX_ACCEPT, readPixReceipt } from '../services/pixImportService.js'
import { checkReceiver, matchPixToLocation, suggestReceiptType } from '../lib/pixMatch.js'
import { supabase } from '../lib/supabaseClient.js'
import { computePaymentTotals, monthRange, yearRange } from '../lib/paymentAggregation.js'

const now = new Date()

/**
 * Barras horizontais simples (sem lib de chart, seção 18 do pedido) --
 * agrega os recebimentos já filtrados por veículo, respondendo aos mesmos
 * filtros da tela (mesma fonte de dado do Total Recebido, sem estrutura
 * financeira paralela).
 */
function PaymentsByVehicleChart({ payments, vehicles }) {
  const totals = useMemo(() => {
    const byVehicle = new Map()
    payments
      .filter((payment) => !payment.is_cancelled)
      .forEach((payment) => {
        const current = byVehicle.get(payment.vehicle_id) || 0
        byVehicle.set(payment.vehicle_id, current + Number(payment.amount ?? 0))
      })

    return Array.from(byVehicle.entries())
      .map(([vehicleId, total]) => ({
        vehicleId,
        total,
        plate: vehicles.find((vehicle) => vehicle.id === vehicleId)?.plate || 'Sem placa',
      }))
      .sort((a, b) => b.total - a.total)
  }, [payments, vehicles])

  const maxTotal = Math.max(1, ...totals.map((item) => item.total))

  if (totals.length === 0) {
    return <p className="text-sm text-slate-500">Nenhum recebimento no período pra montar o gráfico.</p>
  }

  return (
    <div className="space-y-3">
      {totals.map((item) => (
        <div key={item.vehicleId} className="space-y-1">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>{item.plate}</span>
            <span>R$ {item.total.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}</span>
          </div>
          <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-800">
            <div
              className="h-full rounded-full bg-amber-300/70"
              style={{ width: `${(item.total / maxTotal) * 100}%` }}
            />
          </div>
        </div>
      ))}
    </div>
  )
}

export default function Payments() {
  const { user } = useAuth()
  const { settings } = useCompany()
  const pixInputRef = useRef(null)
  const [pixImport, setPixImport] = useState(null)
  const [pixReading, setPixReading] = useState(false)
  const [payments, setPayments] = useState([])
  const [locations, setLocations] = useState([])
  const [deposits, setDeposits] = useState([])
  const [vehicles, setVehicles] = useState([])
  const [contracts, setContracts] = useState([])
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState('')
  const [periodMode, setPeriodMode] = useState(PERIOD_MODE.MONTH)
  const [month, setMonth] = useState(now.getMonth() + 1)
  const [year, setYear] = useState(now.getFullYear())
  const [customStart, setCustomStart] = useState(monthRange(now.getFullYear(), now.getMonth() + 1).periodStart)
  const [customEnd, setCustomEnd] = useState(monthRange(now.getFullYear(), now.getMonth() + 1).periodEnd)
  const [vehicleFilter, setVehicleFilter] = useState('')
  const [contractFilter, setContractFilter] = useState('')
  const [hasSearched, setHasSearched] = useState(false)
  const [showForm, setShowForm] = useState(false)
  const [showDetails, setShowDetails] = useState(false)
  const [selectedPayment, setSelectedPayment] = useState(null)
  const [showCancelDialog, setShowCancelDialog] = useState(false)
  const [toast, setToast] = useState({ message: '', type: 'success' })

  const loadData = async () => {
    setLoading(true)
    const [{ data: paymentsData, error: paymentsError }, { data: locationsData }, { data: depositsData }, { data: vehiclesData }, { data: contractsData }] = await Promise.all([
      listPayments(),
      listActiveLocations(),
      listDeposits(),
      supabase.from('vehicles').select('*').order('created_at', { ascending: false }),
      listContracts(),
    ])

    if (paymentsError) {
      setToast({ message: paymentsError.message || 'Falha ao carregar recebimentos.', type: 'error' })
    }

    setPayments(paymentsData ?? [])
    setLocations(locationsData ?? [])
    setDeposits(depositsData ?? [])
    setVehicles(vehiclesData ?? [])
    setContracts(contractsData ?? [])
    setLoading(false)
  }

 useEffect(() => {
  loadData()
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

  const filteredPayments = useMemo(() => {
    return payments.filter((payment) => {
      const metadata = typeof payment.notes === 'string' ? (() => {
        try {
          return JSON.parse(payment.notes)
        } catch (error) {
          return {}
        }
      })() : {}
      const searchText = `${payment.vehicle_id || ''} ${payment.notes || ''} ${metadata.locationTenant || ''}`.toLowerCase()
      const matchesSearch = !search || searchText.includes(search.toLowerCase())
      const matchesVehicle = !vehicleFilter || payment.vehicle_id === vehicleFilter
      const matchesContract = !contractFilter || payment.contract_id === contractFilter
      const paymentDate = payment.payment_date || ''
      const matchesPeriod = paymentDate >= periodStart && paymentDate <= periodEnd
      return matchesSearch && matchesVehicle && matchesContract && matchesPeriod
    })
  }, [payments, search, periodStart, periodEnd, vehicleFilter, contractFilter])

  // Total recebido/cancelado e o gráfico usam exatamente os mesmos
  // recebimentos filtrados acima -- pesquisa/veículo/contrato/período batem
  // sempre entre os números e a lista, sem uma segunda fonte de verdade.
  const totals = useMemo(
    () => computePaymentTotals({ payments: filteredPayments, periodStart, periodEnd }),
    [filteredPayments, periodStart, periodEnd],
  )

  const resetToCurrentMonth = () => {
    setPeriodMode(PERIOD_MODE.MONTH)
    setMonth(now.getMonth() + 1)
    setYear(now.getFullYear())
  }

  const openCreate = () => {
    setSelectedPayment(null)
    setPixImport(null)
    setShowForm(true)
  }

  // Importar comprovante Pix: lê, tenta achar a locação e abre o mesmo
  // formulário de recebimento já preenchido. O arquivo não é guardado.
  const handlePixFile = async (event) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) {
      return
    }

    setPixReading(true)
    const { data: fields, error } = await readPixReceipt(file)
    setPixReading(false)

    if (error) {
      setToast({ message: error.message, type: 'error' })
      return
    }
    if (!fields?.legible) {
      setToast({ message: 'Não consegui ler o valor nem o identificador deste comprovante. Tente uma imagem mais nítida ou use "Novo recebimento".', type: 'error' })
      return
    }

    const match = matchPixToLocation(fields.payer, locations)
    const suggestion = suggestReceiptType({ amount: fields.amount, location: match.status === 'matched' ? match.location : null, deposits })
    const receiverStatus = checkReceiver(fields.receiver?.name, settings?.pix_receiver_names)
    setSelectedPayment(null)
    setPixImport({ fields, match, suggestion, receiverStatus })
    setShowForm(true)
  }

  const handleSave = async () => {
    await loadData()
  }

  const openDetails = (payment) => {
    setSelectedPayment(payment)
    setShowDetails(true)
  }

  const requestCancel = (payment) => {
    setSelectedPayment(payment)
    setShowCancelDialog(true)
  }

  const handleCancel = async (reason) => {
    if (!selectedPayment) {
      return
    }

    const { error } = await cancelPayment(selectedPayment.id, { cancellation_reason: reason, cancelled_by: user?.id || null })
    if (error) {
      setToast({ message: error.message || 'Não foi possível cancelar o recebimento.', type: 'error' })
    } else {
      setToast({ message: 'Recebimento cancelado com sucesso.', type: 'success' })
      await loadData()
    }

    setShowCancelDialog(false)
    setSelectedPayment(null)
  }

  const { paidTotal, cancelledTotal } = totals

  return (
    <div className="space-y-8">
      <Toast message={toast.message} type={toast.type} onClose={() => setToast({ message: '', type: 'success' })} />

      <section className="rounded-[32px] border border-white/10 bg-slate-900/80 p-6 shadow-xl shadow-black/30 sm:p-8">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <p className="text-sm uppercase tracking-[0.35em] text-amber-300/80">Recebimentos</p>
            <h2 className="mt-3 text-3xl font-semibold text-white">Registre e acompanhe os valores recebidos das locações.</h2>
          </div>
          <div className="flex flex-col gap-3 sm:flex-row">
            <button type="button" onClick={openCreate} className="inline-flex items-center justify-center gap-2 rounded-2xl border border-amber-300/20 bg-amber-300/15 px-4 py-3 text-sm font-semibold text-amber-200 transition hover:bg-amber-300/25">
              <PlusCircle size={18} />
              Novo recebimento
            </button>
            <button type="button" onClick={() => pixInputRef.current?.click()} disabled={pixReading || loading} className="inline-flex items-center justify-center gap-2 rounded-2xl border border-white/10 bg-slate-950/70 px-4 py-3 text-sm font-semibold text-slate-100 transition hover:bg-white/5 disabled:opacity-50">
              <FileUp size={18} />
              {pixReading ? 'Lendo comprovante…' : 'Importar comprovante Pix'}
            </button>
            <input ref={pixInputRef} type="file" accept={PIX_ACCEPT} className="hidden" onChange={handlePixFile} />
          </div>
        </div>
      </section>

      <section className="rounded-[32px] border border-white/10 bg-slate-900/80 p-6 shadow-xl shadow-black/30">
        <PaymentFilters
          search={search} setSearch={setSearch}
          periodMode={periodMode} setPeriodMode={setPeriodMode}
          month={month} setMonth={setMonth}
          year={year} setYear={setYear}
          customStart={customStart} setCustomStart={setCustomStart}
          customEnd={customEnd} setCustomEnd={setCustomEnd}
          onResetToCurrentMonth={resetToCurrentMonth}
          vehicleFilter={vehicleFilter} setVehicleFilter={setVehicleFilter}
          vehicles={vehicles}
          contractFilter={contractFilter} setContractFilter={setContractFilter}
          contracts={contracts}
        />

        <button
          type="button"
          onClick={() => setHasSearched(true)}
          className="mt-5 inline-flex items-center justify-center gap-2 rounded-2xl border border-amber-300/20 bg-amber-300/15 px-4 py-3 text-sm font-semibold text-amber-200 transition hover:bg-amber-300/25"
        >
          <Search size={16} />
          Consultar recebimentos
        </button>
      </section>

      <section className="rounded-[32px] border border-white/10 bg-slate-900/80 p-6 shadow-xl shadow-black/30 sm:p-8">
        <div className="grid gap-4 md:grid-cols-2">
          <div className="rounded-[24px] border border-amber-300/20 bg-amber-300/5 p-5">
            <p className="text-sm uppercase tracking-[0.35em] text-amber-300/80">Total recebido</p>
            <p className="mt-5 text-3xl font-semibold text-white">R$ {paidTotal.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}</p>
          </div>
          <div className="rounded-[24px] border border-white/10 bg-slate-950/70 p-5">
            <p className="text-sm uppercase tracking-[0.35em] text-slate-500">Total cancelado</p>
            <p className="mt-5 text-3xl font-semibold text-white">R$ {cancelledTotal.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}</p>
          </div>
        </div>
      </section>

      <section className="rounded-[32px] border border-white/10 bg-slate-900/80 p-6 shadow-xl shadow-black/30 sm:p-8">
        <p className="text-sm uppercase tracking-[0.35em] text-amber-300/80">Recebimentos por veículo</p>
        <div className="mt-5">
          <PaymentsByVehicleChart payments={filteredPayments} vehicles={vehicles} />
        </div>
      </section>

      {loading ? (
        <div className="rounded-[28px] border border-white/10 bg-slate-900/70 p-8 text-center text-slate-400">Carregando recebimentos…</div>
      ) : null}

      {!loading && hasSearched && filteredPayments.length === 0 ? (
        <div className="rounded-[28px] border border-white/10 bg-slate-900/70 p-8 text-center shadow-lg shadow-black/20">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-amber-300/10 text-amber-300">
            <AlertTriangle size={20} />
          </div>
          <h3 className="mt-4 text-xl font-semibold text-white">Nenhum recebimento encontrado</h3>
          <p className="mt-2 text-sm text-slate-400">Ajuste os filtros ou crie um novo recebimento.</p>
        </div>
      ) : null}

      {!loading && hasSearched && filteredPayments.length > 0 ? (
        <div className="grid gap-5 xl:grid-cols-2">
          {filteredPayments.map((payment) => (
            <PaymentCard key={payment.id} payment={payment} onView={openDetails} onCancel={requestCancel} />
          ))}
        </div>
      ) : null}

      {pixReading ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 px-4">
          <div className="rounded-[28px] border border-white/10 bg-slate-950 px-6 py-5 text-center text-sm text-slate-200 shadow-2xl">
            Lendo o comprovante Pix…
            <p className="mt-1 text-xs text-slate-500">O arquivo é usado só para a leitura e não fica guardado.</p>
          </div>
        </div>
      ) : null}

      <PaymentForm
        open={showForm}
        onClose={() => {
          setShowForm(false)
          setPixImport(null)
        }}
        locations={locations}
        vehicles={vehicles}
        deposits={deposits}
        onSaved={handleSave}
        userId={user?.id || user?.email}
        pixImport={pixImport}
      />
      <PaymentDetailsDrawer open={showDetails} payment={selectedPayment} onClose={() => setShowDetails(false)} />
      <CancelPaymentDialog open={showCancelDialog} payment={selectedPayment} onCancel={() => { setShowCancelDialog(false); setSelectedPayment(null) }} onConfirm={handleCancel} />
    </div>
  )
}

