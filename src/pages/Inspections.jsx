import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { Camera, ClipboardList, FileText, History, Send, Wrench, X } from 'lucide-react'
import LoadingScreen from '../components/LoadingScreen.jsx'
import ReviewDoneDialog from '../components/ReviewDoneDialog.jsx'
import {
  archiveInspectionReport,
  createInspection,
  createRemoteInspection,
  getFileUrl,
  listInspectionOverview,
  listVehicleInspections,
} from '../services/inspectionsService.js'
import { ARCHIVE_STATUS, REVIEW_LEVEL, SCHEDULE_STATUS } from '../lib/inspectionRules.js'
import { REMOTE_STATUS } from '../lib/remoteInspection.js'
import { formatDate } from '../lib/format.js'

const km = (value) => (value === null || value === undefined || value === '' ? 'Não registrada' : `${Number(value).toLocaleString('pt-BR')} km`)

function scheduleStyle(status) {
  if (status === SCHEDULE_STATUS.LATE || status === REMOTE_STATUS.LATE) return 'border-rose-400/20 bg-rose-500/10 text-rose-200'
  if (status === SCHEDULE_STATUS.TODAY || status === REMOTE_STATUS.AWAITING_LINK) return 'border-amber-300/20 bg-amber-300/10 text-amber-200'
  if (status === SCHEDULE_STATUS.AWAITING_REPORT || status === REMOTE_STATUS.AWAITING_TENANT || status === REMOTE_STATUS.RECEIVED) return 'border-sky-400/20 bg-sky-500/10 text-sky-200'
  return 'border-emerald-400/20 bg-emerald-500/10 text-emerald-200'
}

function reviewStyle(level) {
  if (level === REVIEW_LEVEL.OVERDUE) return 'text-rose-300'
  if (level === REVIEW_LEVEL.SCHEDULE) return 'text-amber-300'
  return 'text-slate-300'
}

const buttonClass = 'inline-flex min-h-11 items-center justify-center gap-2 rounded-2xl border border-white/10 bg-slate-900 px-3 py-2 text-sm text-slate-200 transition hover:bg-white/5 disabled:opacity-50'

function HistoryDialog({ row, onClose }) {
  const [items, setItems] = useState(null)
  const [busyId, setBusyId] = useState(null)
  const [message, setMessage] = useState('')

  useEffect(() => {
    let cancelled = false
    listVehicleInspections(row.vehicle.id).then(({ data }) => {
      if (!cancelled) setItems(data)
    })
    return () => {
      cancelled = true
    }
  }, [row.vehicle.id])

  const retryArchive = async (item) => {
    setBusyId(item.id)
    setMessage('')
    const { error } = await archiveInspectionReport(item.id)
    const { data } = await listVehicleInspections(row.vehicle.id)
    setItems(data)
    setBusyId(null)
    setMessage(error ? `Falhou de novo: ${error.message}` : 'Relatório arquivado por e-mail com sucesso.')
  }

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/75 px-3 py-6">
      <div className="max-h-[90vh] w-full max-w-3xl overflow-y-auto rounded-[32px] border border-white/10 bg-slate-950 p-5 sm:p-6">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-sm uppercase tracking-[0.35em] text-amber-300/80">Histórico de vistorias</p>
            <h3 className="mt-2 text-xl font-semibold text-white">{row.vehicle.plate} — {row.vehicle.model}</h3>
          </div>
          <button type="button" onClick={onClose} className="rounded-2xl border border-white/10 bg-slate-900 p-2 text-slate-200" aria-label="Fechar">
            <X size={18} />
          </button>
        </div>
        {message ? <p className="mt-4 rounded-2xl border border-white/10 bg-slate-900 px-4 py-3 text-sm text-slate-200">{message}</p> : null}
        {!items ? <p className="mt-6 text-sm text-slate-400">Carregando…</p> : null}
        {items && items.length === 0 ? <p className="mt-6 text-sm text-slate-400">Nenhuma vistoria registrada para este veículo.</p> : null}
        <div className="mt-5 space-y-3">
          {(items ?? []).map((item) => (
            <div key={item.id} className="rounded-2xl border border-white/10 bg-slate-900/70 p-4 text-sm text-slate-300">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="font-semibold text-white">{formatDate(item.inspection_date)} · {km(item.km)}</p>
                <span className="rounded-full border border-white/10 px-3 py-1 text-xs uppercase tracking-wider text-slate-300">
                  {item.status}{item.archive_status ? ` · ${item.archive_status}` : ''}
                </span>
              </div>
              <p className="mt-2">Locatário: {item.tenant_name || '—'} · Contrato: {item.contract_number || '—'}</p>
              <p className="mt-1">Responsável: {item.concluded_by_email || item.created_by_email || '—'}</p>
              {item.report_filename ? <p className="mt-1">Arquivo: {item.report_filename}</p> : null}
              {item.archived_at ? (
                <p className="mt-1">Arquivado por e-mail em {formatDate(item.archived_at.slice(0, 10))} para {item.archive_email_to}{item.archive_email_id ? ` (envio ${item.archive_email_id})` : ''}</p>
              ) : null}
              {item.archive_error ? <p className="mt-1 text-rose-300">{item.archive_error}</p> : null}
              <div className="mt-3 flex flex-wrap gap-2">
                {item.status !== 'Concluída' ? (
                  <Link to={`/vistorias/${item.id}`} className={buttonClass}>Abrir vistoria</Link>
                ) : null}
                {item.archive_status === ARCHIVE_STATUS.CURRENT && item.report_path ? (
                  <button
                    type="button"
                    className={buttonClass}
                    onClick={async () => {
                      const { url } = await getFileUrl(item.report_path)
                      if (url) window.open(url, '_blank', 'noopener,noreferrer')
                    }}
                  >
                    <FileText size={16} /> Visualizar relatório
                  </button>
                ) : null}
                {[ARCHIVE_STATUS.PENDING, ARCHIVE_STATUS.FAILED].includes(item.archive_status) ? (
                  <button type="button" className={buttonClass} disabled={busyId === item.id} onClick={() => retryArchive(item)}>
                    {busyId === item.id ? 'Enviando…' : 'Tentar arquivar de novo'}
                  </button>
                ) : null}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}

/**
 * Menu Vistorias: veículos com locação ativa primeiro, com a situação da
 * vistoria semanal e da revisão preventiva.
 */
export default function Inspections() {
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const [rows, setRows] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [showAll, setShowAll] = useState(false)
  const [historyRow, setHistoryRow] = useState(null)
  const [reviewVehicle, setReviewVehicle] = useState(null)
  const [creatingId, setCreatingId] = useState(null)
  const focusVehicle = searchParams.get('veiculo')

  const reload = async () => {
    const { data, error: loadError } = await listInspectionOverview()
    setRows(data)
    setError(loadError ? loadError.message || 'Falha ao carregar as vistorias.' : '')
    setLoading(false)
  }

  useEffect(() => {
    let cancelled = false
    listInspectionOverview().then(({ data, error: loadError }) => {
      if (cancelled) return
      setRows(data)
      setError(loadError ? loadError.message || 'Falha ao carregar as vistorias.' : '')
      setLoading(false)
    })
    return () => {
      cancelled = true
    }
  }, [])

  const visible = useMemo(() => {
    const active = rows.filter((row) => row.rental)
    const others = rows.filter((row) => !row.rental)
    const ordered = [...active, ...(showAll ? others : [])]
    return focusVehicle ? [...ordered.filter((row) => row.vehicle.id === focusVehicle), ...ordered.filter((row) => row.vehicle.id !== focusVehicle)] : ordered
  }, [rows, showAll, focusVehicle])

  const handleNew = async (row, mode = 'presencial') => {
    if (row.openInspection) {
      navigate(`/vistorias/${row.openInspection.id}`)
      return
    }
    setCreatingId(row.vehicle.id)
    const { data, error: createError } = mode === 'remota' ? await createRemoteInspection(row) : await createInspection(row)
    setCreatingId(null)
    if (createError || !data) {
      setError(createError?.message || 'Não foi possível abrir a vistoria.')
      return
    }
    navigate(`/vistorias/${data.id}`)
  }

  const openReport = async (row) => {
    const { url } = await getFileUrl(row.currentReport.report_path)
    if (url) window.open(url, '_blank', 'noopener,noreferrer')
  }

  if (loading) {
    return <LoadingScreen />
  }

  return (
    <div className="space-y-8">
      <div className="rounded-[32px] border border-white/10 bg-slate-900/80 p-6 shadow-xl shadow-black/30 sm:p-8">
        <p className="text-sm uppercase tracking-[0.35em] text-amber-300/80">Vistorias</p>
        <h2 className="mt-3 text-3xl font-semibold text-white">Vistorias semanais da frota</h2>
        <p className="mt-2 text-sm text-slate-400">
          10 fotos padronizadas + quilometragem. A análise é feita no ChatGPT e o relatório em PDF volta para o sistema.
        </p>
      </div>

      {error ? <div className="rounded-[28px] border border-rose-500/30 bg-rose-500/10 p-4 text-sm text-rose-200">{error}</div> : null}

      {visible.length === 0 ? (
        <div className="rounded-[28px] border border-white/10 bg-slate-900/70 p-8 text-center text-sm text-slate-400">
          <ClipboardList className="mx-auto text-amber-300" size={22} />
          <p className="mt-3">Nenhum veículo com locação ativa no momento.</p>
        </div>
      ) : (
        <div className="grid gap-5 xl:grid-cols-2">
          {visible.map((row) => (
            <article key={row.vehicle.id} className={`rounded-[28px] border bg-slate-900/80 p-5 shadow-lg shadow-black/20 sm:p-6 ${row.vehicle.id === focusVehicle ? 'border-amber-300/40' : 'border-white/10'}`}>
              <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                <div>
                  <p className="text-sm uppercase tracking-[0.35em] text-amber-300/80">{row.vehicle.plate}</p>
                  <h3 className="mt-2 text-xl font-semibold text-white">{row.vehicle.model || 'Modelo não informado'}</h3>
                  <p className="mt-1 text-sm text-slate-400">{row.rental ? `Locatário: ${row.rental.tenants?.full_name || '—'}` : 'Sem locação ativa'}</p>
                </div>
                {row.schedule ? (
                  <span className={`inline-flex w-fit rounded-full border px-3 py-1 text-xs font-semibold uppercase tracking-wider ${scheduleStyle(row.schedule.status)}`}>
                    {row.schedule.label}
                  </span>
                ) : null}
              </div>

              <div className="mt-5 grid gap-3 text-sm sm:grid-cols-2">
                <div className="rounded-2xl border border-white/10 bg-slate-950/70 p-3">
                  <p className="text-[10px] uppercase tracking-[0.3em] text-slate-500">Última vistoria</p>
                  <p className="mt-1 text-white">{row.lastConcluded ? formatDate(row.lastConcluded.inspection_date) : 'Nenhuma concluída'}</p>
                </div>
                <div className="rounded-2xl border border-white/10 bg-slate-950/70 p-3">
                  <p className="text-[10px] uppercase tracking-[0.3em] text-slate-500">Próxima vistoria</p>
                  <p className="mt-1 text-white">{row.schedule ? formatDate(row.schedule.dueDate) : '—'}</p>
                </div>
                <div className="rounded-2xl border border-white/10 bg-slate-950/70 p-3">
                  <p className="text-[10px] uppercase tracking-[0.3em] text-slate-500">Última quilometragem</p>
                  <p className="mt-1 text-white">{km(row.lastKm ?? row.vehicle.current_km)}</p>
                </div>
                <div className="rounded-2xl border border-white/10 bg-slate-950/70 p-3">
                  <p className="text-[10px] uppercase tracking-[0.3em] text-slate-500">Próxima revisão</p>
                  <p className={`mt-1 ${reviewStyle(row.review.level)}`}>
                    {row.review.nextKm ? `${km(row.review.nextKm)} · ${row.review.label}` : 'Sem revisão configurada'}
                  </p>
                </div>
              </div>

              {row.review.message ? <p className={`mt-3 text-sm font-semibold ${reviewStyle(row.review.level)}`}>{row.review.message}</p> : null}
              {row.archivePending.length ? <p className="mt-3 text-sm text-rose-300">Arquivamento por e-mail pendente — veja o histórico.</p> : null}

              <div className="mt-5 flex flex-wrap gap-2">
                {row.rental && row.openInspection ? (
                  <button type="button" className="inline-flex min-h-11 items-center justify-center gap-2 rounded-2xl border border-amber-300/20 bg-amber-300/15 px-3 py-2 text-sm font-semibold text-amber-200" onClick={() => handleNew(row)}>
                    <Camera size={16} />
                    {row.openInspection.mode === 'remota' ? 'Abrir vistoria remota' : 'Continuar vistoria'}
                  </button>
                ) : null}
                {row.rental && !row.openInspection ? (
                  <>
                    <button type="button" className="inline-flex min-h-11 items-center justify-center gap-2 rounded-2xl border border-amber-300/20 bg-amber-300/15 px-3 py-2 text-sm font-semibold text-amber-200 disabled:opacity-50" disabled={creatingId === row.vehicle.id} onClick={() => handleNew(row, 'presencial')}>
                      <Camera size={16} />
                      {creatingId === row.vehicle.id ? 'Abrindo…' : 'Realizar vistoria presencial'}
                    </button>
                    <button type="button" className="inline-flex min-h-11 items-center justify-center gap-2 rounded-2xl border border-sky-400/25 bg-sky-500/10 px-3 py-2 text-sm font-semibold text-sky-100 disabled:opacity-50" disabled={creatingId === row.vehicle.id} onClick={() => handleNew(row, 'remota')}>
                      <Send size={16} />
                      Enviar link ao locatário
                    </button>
                  </>
                ) : null}
                <button type="button" className={buttonClass} disabled={!row.currentReport} onClick={() => openReport(row)}>
                  <FileText size={16} /> Último relatório
                </button>
                <button type="button" className={buttonClass} onClick={() => setHistoryRow(row)}>
                  <History size={16} /> Histórico
                </button>
                {row.review.level === REVIEW_LEVEL.SCHEDULE || row.review.level === REVIEW_LEVEL.OVERDUE ? (
                  <button type="button" className={buttonClass} onClick={() => setReviewVehicle(row.vehicle)}>
                    <Wrench size={16} /> Registrar revisão realizada
                  </button>
                ) : null}
              </div>
            </article>
          ))}
        </div>
      )}

      <button type="button" className={buttonClass} onClick={() => setShowAll((value) => !value)}>
        {showAll ? 'Mostrar só veículos locados' : 'Mostrar também veículos sem locação'}
      </button>

      {historyRow ? <HistoryDialog row={historyRow} onClose={() => { setHistoryRow(null); reload() }} /> : null}
      {reviewVehicle ? (
        <ReviewDoneDialog
          vehicle={reviewVehicle}
          onClose={() => setReviewVehicle(null)}
          onSaved={() => {
            setReviewVehicle(null)
            reload()
          }}
        />
      ) : null}
    </div>
  )
}
