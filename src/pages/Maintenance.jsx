import { useCallback, useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Pencil, Plus, Trash2, Wrench } from 'lucide-react'
import LoadingScreen from '../components/LoadingScreen.jsx'
import ConfirmDialog from '../components/ConfirmDialog.jsx'
import MaintenanceFormDialog from '../components/MaintenanceFormDialog.jsx'
import { listVehicles } from '../services/vehiclesService.js'
import { deleteMaintenanceRecord, listMaintenanceRecords } from '../services/maintenanceService.js'
import { REVIEW_LEVEL } from '../lib/inspectionRules.js'
import { CATEGORY, CATEGORY_LABEL, reviewSummary } from '../lib/maintenance.js'
import { formatCurrency, formatDate } from '../lib/format.js'

const buttonClass = 'inline-flex min-h-11 items-center justify-center gap-2 rounded-2xl border border-white/10 bg-slate-900 px-3 py-2 text-sm text-slate-200 transition hover:bg-white/5 disabled:opacity-50'
const primaryClass = 'inline-flex min-h-11 items-center justify-center gap-2 rounded-2xl border border-amber-300/20 bg-amber-300/15 px-4 py-2 text-sm font-semibold text-amber-200 disabled:opacity-50'
const kmText = (value) => (value === null || value === undefined ? '—' : `${Number(value).toLocaleString('pt-BR')} km`)

const LEVEL_STYLE = {
  [REVIEW_LEVEL.NORMAL]: 'border-emerald-400/25 bg-emerald-500/10 text-emerald-200',
  [REVIEW_LEVEL.SCHEDULE]: 'border-amber-300/30 bg-amber-300/10 text-amber-200',
  [REVIEW_LEVEL.OVERDUE]: 'border-rose-400/30 bg-rose-500/10 text-rose-200',
  [REVIEW_LEVEL.NONE]: 'border-white/10 bg-slate-800 text-slate-300',
}

function Stat({ label, value, strong }) {
  return (
    <div>
      <p className="text-[11px] uppercase tracking-wider text-slate-500">{label}</p>
      <p className={`mt-1 text-sm ${strong ? 'font-semibold text-white' : 'text-slate-200'}`}>{value}</p>
    </div>
  )
}

function VehicleReviewCard({ vehicle, selected, onNew, onSelect }) {
  const summary = reviewSummary(vehicle, vehicle.current_km)
  return (
    <article id={`veiculo-${vehicle.id}`} className={`rounded-[28px] border bg-slate-900/80 p-5 shadow-lg shadow-black/20 sm:p-6 ${selected ? 'border-amber-300/40' : 'border-white/10'}`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-lg font-semibold text-white">{vehicle.plate}</p>
          <p className="text-sm text-slate-400">{vehicle.model}</p>
        </div>
        <span className={`rounded-full border px-3 py-1 text-xs font-semibold ${LEVEL_STYLE[summary.level]}`}>{summary.label}</span>
      </div>

      <div className="mt-4 grid grid-cols-2 gap-4 sm:grid-cols-3">
        <Stat label="Quilometragem atual" value={kmText(summary.currentKm)} strong />
        <Stat label="Última revisão" value={summary.lastDate ? `${formatDate(summary.lastDate)} · ${kmText(summary.lastKm)}` : 'Nenhuma registrada'} />
        <Stat label="Próxima revisão" value={summary.nextKm ? kmText(summary.nextKm) : 'Sem controle'} strong />
        {summary.exceededKm !== null ? (
          <Stat label="Quilometragem excedida" value={kmText(summary.exceededKm)} strong />
        ) : (
          <Stat label="Quilometragem restante" value={summary.remainingKm !== null ? kmText(summary.remainingKm) : '—'} />
        )}
        <Stat label="Intervalo de revisão" value={kmText(summary.intervalKm)} />
      </div>
      {summary.message ? (
        <p className={`mt-3 text-sm font-bold ${summary.level === REVIEW_LEVEL.OVERDUE ? 'text-rose-300' : 'text-amber-300'}`}>{summary.message}</p>
      ) : null}

      <div className="mt-4 flex flex-wrap gap-2">
        <button type="button" className={primaryClass} onClick={() => onNew(vehicle.id, CATEGORY.REVIEW)}>
          <Wrench size={16} /> Registrar revisão
        </button>
        <button type="button" className={buttonClass} onClick={() => onNew(vehicle.id, CATEGORY.GENERAL)}>
          <Plus size={16} /> Registrar manutenção
        </button>
        <button type="button" className={buttonClass} onClick={() => onSelect(vehicle.id)}>Ver histórico</button>
      </div>
    </article>
  )
}

export default function Maintenance() {
  const [params, setParams] = useSearchParams()
  const [vehicles, setVehicles] = useState([])
  const [records, setRecords] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [dialog, setDialog] = useState(null) // { initial?, vehicleId?, category? }
  const [toDelete, setToDelete] = useState(null)
  const [categoryFilter, setCategoryFilter] = useState('')

  const selectedVehicleId = params.get('veiculo') || ''

  const load = useCallback(async () => {
    const [{ data: vehicleData, error: vehicleError }, { data: recordData, error: recordError }] = await Promise.all([listVehicles(), listMaintenanceRecords()])
    if (vehicleError || recordError) {
      setError((vehicleError || recordError).message || 'Não foi possível carregar a Manutenção.')
    } else {
      setError('')
    }
    setVehicles(vehicleData ?? [])
    setRecords(recordData ?? [])
    setLoading(false)
  }, [])

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load()
  }, [load])

  // Vindo do Dashboard/Vistorias (?veiculo=ID): rola até o veículo.
  useEffect(() => {
    if (loading || !selectedVehicleId) return
    document.getElementById(`veiculo-${selectedVehicleId}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }, [loading, selectedVehicleId])

  const vehicleById = useMemo(() => Object.fromEntries(vehicles.map((item) => [item.id, item])), [vehicles])
  const history = useMemo(
    () => records.filter((item) => (!selectedVehicleId || item.vehicle_id === selectedVehicleId) && (!categoryFilter || item.category === categoryFilter)),
    [records, selectedVehicleId, categoryFilter],
  )

  const selectVehicle = (id) => {
    const next = new URLSearchParams(params)
    if (id) next.set('veiculo', id)
    else next.delete('veiculo')
    setParams(next, { replace: true })
  }

  const handleSaved = async ({ notice: message }) => {
    setDialog(null)
    setNotice(message || 'Registro salvo. A revisão do veículo e o Custos foram atualizados.')
    await load()
  }

  const handleDelete = async () => {
    const { error: deleteError } = await deleteMaintenanceRecord(toDelete)
    setToDelete(null)
    if (deleteError) {
      setError(deleteError.message || 'Não foi possível apagar.')
      return
    }
    setNotice('Manutenção apagada (e o custo ligado a ela, em Custos).')
    await load()
  }

  if (loading) return <LoadingScreen />

  return (
    <div className="space-y-6">
      <section className="rounded-[32px] border border-white/10 bg-slate-900/80 p-6 shadow-xl shadow-black/30 sm:p-8">
        <p className="text-sm uppercase tracking-[0.35em] text-amber-300/80">Manutenção</p>
        <h2 className="mt-3 text-3xl font-semibold text-white">Revisões e manutenções da frota.</h2>
        <p className="mt-3 max-w-3xl text-sm leading-6 text-slate-400">
          Revisão periódica (a cada intervalo de km, 20.000 km por padrão) e manutenção geral ficam separadas. Os valores entram em Custos automaticamente. Uma vistoria concluída atualiza a quilometragem e os alertas.
        </p>
        <div className="mt-5 flex flex-wrap gap-3">
          <button type="button" className={primaryClass} onClick={() => setDialog({ category: CATEGORY.REVIEW, vehicleId: selectedVehicleId })}>
            <Wrench size={16} /> Registrar revisão
          </button>
          <button type="button" className={buttonClass} onClick={() => setDialog({ category: CATEGORY.GENERAL, vehicleId: selectedVehicleId })}>
            <Plus size={16} /> Registrar manutenção geral
          </button>
        </div>
      </section>

      {error ? <p className="rounded-2xl border border-rose-400/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-200">{error}</p> : null}
      {notice ? <p className="rounded-2xl border border-emerald-400/30 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-100">{notice}</p> : null}

      <div className="grid gap-4 lg:grid-cols-2">
        {vehicles.map((vehicle) => (
          <VehicleReviewCard
            key={vehicle.id}
            vehicle={vehicle}
            selected={vehicle.id === selectedVehicleId}
            onNew={(vehicleId, category) => setDialog({ vehicleId, category })}
            onSelect={selectVehicle}
          />
        ))}
        {vehicles.length === 0 ? <p className="text-sm text-slate-500">Nenhum veículo cadastrado.</p> : null}
      </div>

      <section className="rounded-[32px] border border-white/10 bg-slate-900/80 p-5 shadow-xl shadow-black/30 sm:p-8">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <h3 className="text-lg font-semibold text-white">Histórico{selectedVehicleId && vehicleById[selectedVehicleId] ? ` — ${vehicleById[selectedVehicleId].plate}` : ' de todos os veículos'}</h3>
          <div className="flex flex-wrap gap-2">
            <select className="min-h-11 rounded-2xl border border-white/10 bg-slate-900 px-3 py-2 text-sm text-white" value={selectedVehicleId} onChange={(event) => selectVehicle(event.target.value)}>
              <option value="">Todos os veículos</option>
              {vehicles.map((item) => <option key={item.id} value={item.id}>{item.plate}</option>)}
            </select>
            <select className="min-h-11 rounded-2xl border border-white/10 bg-slate-900 px-3 py-2 text-sm text-white" value={categoryFilter} onChange={(event) => setCategoryFilter(event.target.value)}>
              <option value="">Todas as categorias</option>
              <option value={CATEGORY.REVIEW}>{CATEGORY_LABEL[CATEGORY.REVIEW]}</option>
              <option value={CATEGORY.GENERAL}>{CATEGORY_LABEL[CATEGORY.GENERAL]}</option>
            </select>
          </div>
        </div>

        <div className="mt-5 space-y-3">
          {history.length === 0 ? <p className="text-sm text-slate-500">Nenhum registro ainda.</p> : null}
          {history.map((item) => (
            <article key={item.id} className="rounded-2xl border border-white/10 bg-slate-950/70 p-4 text-sm">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <p className="font-semibold text-white">{vehicleById[item.vehicle_id]?.plate || 'Veículo'} — {item.maintenance_type}</p>
                  <p className="mt-1 text-xs text-slate-400">
                    <span className={`mr-2 rounded-full border px-2 py-0.5 ${item.category === CATEGORY.REVIEW ? 'border-sky-400/30 text-sky-200' : 'border-white/15 text-slate-300'}`}>{CATEGORY_LABEL[item.category]}</span>
                    {formatDate(item.performed_at)} · {kmText(item.km)}{item.workshop ? ` · ${item.workshop}` : ''}
                  </p>
                </div>
                <p className="font-semibold text-amber-200">{Number(item.total_amount) > 0 ? formatCurrency(item.total_amount) : 'Sem custo'}</p>
              </div>
              {item.description ? <p className="mt-2 text-slate-300">{item.description}</p> : null}
              {item.parts_replaced ? <p className="mt-1 text-xs text-slate-400">Peças/componentes: {item.parts_replaced}</p> : null}
              {item.notes ? <p className="mt-1 text-xs text-slate-500">Obs.: {item.notes}</p> : null}
              <div className="mt-3 flex flex-wrap gap-2">
                <button type="button" className={buttonClass} onClick={() => setDialog({ initial: item })}><Pencil size={15} /> Editar</button>
                {item.category === CATEGORY.GENERAL ? (
                  <button type="button" className={`${buttonClass} text-rose-200`} onClick={() => setToDelete(item)}><Trash2 size={15} /> Apagar</button>
                ) : null}
              </div>
            </article>
          ))}
        </div>
      </section>

      {dialog ? (
        <MaintenanceFormDialog
          vehicles={vehicles}
          records={records}
          initial={dialog.initial}
          defaultVehicleId={dialog.vehicleId}
          defaultCategory={dialog.category}
          onClose={() => setDialog(null)}
          onSaved={handleSaved}
        />
      ) : null}
      <ConfirmDialog
        open={Boolean(toDelete)}
        title="Apagar esta manutenção?"
        message={toDelete ? `${toDelete.maintenance_type} de ${formatDate(toDelete.performed_at)}. O custo lançado em Custos (${formatCurrency(toDelete.total_amount || 0)}) também será removido. Isso não pode ser desfeito.` : ''}
        onCancel={() => setToDelete(null)}
        onConfirm={handleDelete}
      />
    </div>
  )
}
