import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { ArrowLeft, Camera, CheckCircle2, Download, Eye, FileText, ImagePlus, Trash2, Upload } from 'lucide-react'
import LoadingScreen from '../components/LoadingScreen.jsx'
import ConfirmDialog from '../components/ConfirmDialog.jsx'
import RemoteInspectionPanel from '../components/RemoteInspectionPanel.jsx'
import { useCompany } from '../hooks/useCompany.js'
import {
  concludeInspection,
  discardDraftInspection,
  getFileUrl,
  getInspection,
  listVehicleInspections,
  markExported,
  removeInspectionPhoto,
  updateInspection,
  uploadInspectionPhoto,
  uploadInspectionReport,
} from '../services/inspectionsService.js'
import {
  ARCHIVE_STATUS,
  INSPECTION_STATUS,
  MAX_MISSING_NOTE,
  PHOTO_SOURCES,
  applyMissingDeclaration,
  REVIEW_LEVEL,
  companyOrDefault,
  computeKmProgress,
  computeReviewStatus,
  dailyAverageKm,
  inspectionCode,
  inspectionReportFileName,
  missingAccessories,
  missingSlots,
  requiredPhotosOf,
  reviewReportFigures,
  slotsFor,
} from '../lib/inspectionRules.js'
import { buildMaintenanceBlock, reviewSummary } from '../lib/maintenance.js'
import { buildInspectionPrompt } from '../lib/inspectionPrompt.js'
import { appendPreviousReport, buildInspectionMaterialPdf, loadPhotoAsJpeg } from '../lib/inspectionExportPdf.js'
import { listVehicleMaintenance } from '../services/maintenanceService.js'
import { formatDate } from '../lib/format.js'

const inputClass = 'w-full rounded-2xl border border-white/10 bg-slate-900 px-4 py-3 text-sm text-white outline-none focus:border-amber-300/40 disabled:opacity-60'
const buttonClass = 'inline-flex min-h-11 items-center justify-center gap-2 rounded-2xl border border-white/10 bg-slate-900 px-3 py-2 text-sm text-slate-200 transition hover:bg-white/5 disabled:opacity-50'
const primaryClass = 'inline-flex min-h-11 items-center justify-center gap-2 rounded-2xl border border-amber-300/20 bg-amber-300/15 px-4 py-2 text-sm font-semibold text-amber-200 disabled:opacity-50'
const kmText = (value) => (value === null || value === undefined || value === '' ? 'Não informada' : `${Number(value).toLocaleString('pt-BR')} km`)
const brDateTime = (iso) => (iso ? new Date(iso).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) : '—')

function downloadBlob(blob, fileName) {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = fileName
  document.body.appendChild(link)
  link.click()
  document.body.removeChild(link)
  setTimeout(() => URL.revokeObjectURL(url), 2000)
}

function Section({ title, children, subtitle }) {
  return (
    <section className="rounded-[28px] border border-white/10 bg-slate-900/80 p-5 shadow-lg shadow-black/20 sm:p-6">
      <h3 className="text-lg font-semibold text-white">{title}</h3>
      {subtitle ? <p className="mt-1 text-sm text-slate-400">{subtitle}</p> : null}
      <div className="mt-4">{children}</div>
    </section>
  )
}

function PhotoSlot({ slot, photo, url, disabled, busy, deleted, missingNote, onMissing, onPick, onRemove }) {
  const [asking, setAsking] = useState(false)
  const [draft, setDraft] = useState('')
  return (
    <div className="rounded-2xl border border-white/10 bg-slate-950/70 p-3">
      <p className="text-sm font-semibold text-white">{slot.label}</p>
      <p className="mt-1 text-xs text-slate-400">{slot.hint}</p>
      <div className="mt-3 flex aspect-[4/3] items-center justify-center overflow-hidden rounded-xl border border-white/10 bg-slate-900">
        {photo && url ? (
          <a href={url} target="_blank" rel="noopener noreferrer" title="Ver foto em tamanho real" className="h-full w-full">
            <img src={url} alt={slot.label} loading="lazy" className="h-full w-full object-cover" />
          </a>
        ) : photo ? (
          <span className="text-xs text-slate-500">{deleted ? 'Preservada no relatório' : 'Carregando…'}</span>
        ) : (
          <span className="text-xs text-slate-500">{busy ? 'Enviando…' : 'Sem foto'}</span>
        )}
      </div>
      {photo ? (
        <p className="mt-2 text-[11px] text-slate-500">
          Captura: {photo.captured_at ? brDateTime(photo.captured_at) : 'não informada pela foto'} · Inserida: {brDateTime(photo.uploaded_at)}
        </p>
      ) : null}
      {slot.accessory && !photo && missingNote ? (
        <div className="mt-3 rounded-xl border border-amber-300/30 bg-amber-300/10 p-3 text-sm text-amber-100">
          <p className="font-semibold">ITEM AUSENTE</p>
          <p className="mt-1">{missingNote}</p>
          {!disabled ? (
            <button type="button" className={`${buttonClass} mt-2`} disabled={busy} onClick={() => onMissing(null)}>Desfazer (vou enviar a foto)</button>
          ) : null}
        </div>
      ) : null}
      {slot.accessory && !photo && !missingNote && !disabled ? (
        asking ? (
          <div className="mt-3 space-y-2">
            <textarea rows={2} maxLength={MAX_MISSING_NOTE} className={inputClass} placeholder="Observação obrigatória: por que não há foto? (ex.: chave reserva não localizada)" value={draft} onChange={(event) => setDraft(event.target.value)} />
            <div className="flex flex-wrap gap-2">
              <button type="button" className={primaryClass} disabled={busy || !draft.trim()} onClick={async () => { await onMissing(draft.trim()); setAsking(false); setDraft('') }}>Registrar ausência</button>
              <button type="button" className={buttonClass} onClick={() => { setAsking(false); setDraft('') }}>Cancelar</button>
            </div>
          </div>
        ) : (
          <button type="button" className={`${buttonClass} mt-3`} disabled={busy} onClick={() => setAsking(true)}>Este item está ausente</button>
        )
      ) : null}
      {!disabled && !(slot.accessory && !photo && missingNote) ? (
        <div className="mt-3 flex flex-wrap gap-2">
          <label className={`${buttonClass} cursor-pointer`}>
            <Camera size={15} /> {photo ? 'Refazer' : 'Câmera'}
            <input type="file" accept="image/jpeg,image/png,image/webp" capture="environment" className="hidden" disabled={busy} onChange={(event) => { onPick(event.target.files?.[0]); event.target.value = '' }} />
          </label>
          <label className={`${buttonClass} cursor-pointer`}>
            <ImagePlus size={15} /> {photo ? 'Substituir' : 'Galeria'}
            <input type="file" accept="image/jpeg,image/png,image/webp" className="hidden" disabled={busy} onChange={(event) => { onPick(event.target.files?.[0]); event.target.value = '' }} />
          </label>
          {photo ? (
            <button type="button" className={`${buttonClass} text-rose-200`} disabled={busy} onClick={onRemove}>
              <Trash2 size={15} /> Remover
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}

/**
 * Uma vistoria: dados + km + 10 fotos -> exportar pro ChatGPT -> importar
 * o PDF do relatório -> conferir e concluir.
 */
export default function InspectionDetail() {
  const { id } = useParams()
  const navigate = useNavigate()
  const { settings, displayName } = useCompany()
  const [inspection, setInspection] = useState(null)
  const [history, setHistory] = useState([])
  const [urls, setUrls] = useState({})
  const [loading, setLoading] = useState(true)
  const [form, setForm] = useState({ km: '', photo_source: 'presencial', observations: '' })
  const [kmConfirmed, setKmConfirmed] = useState(false)
  const [busySlot, setBusySlot] = useState(null)
  const [busy, setBusy] = useState('')
  const [message, setMessage] = useState({ type: '', text: '' })
  const [exportPack, setExportPack] = useState(null)
  const [checks, setChecks] = useState({ matches: false, photos: false })
  const [confirmDiscard, setConfirmDiscard] = useState(false)

  const load = useCallback(async () => {
    const { data, error } = await getInspection(id)
    if (error || !data) {
      setMessage({ type: 'error', text: error?.message || 'Vistoria não encontrada.' })
      setLoading(false)
      return null
    }
    setInspection(data)
    setForm({ km: data.km ?? '', photo_source: data.photo_source || 'presencial', observations: data.observations || '' })
    const { data: list } = await listVehicleInspections(data.vehicle_id)
    setHistory(list)
    setLoading(false)

    const entries = await Promise.all(
      (data.vehicle_inspection_photos ?? []).map(async (photo) => [photo.id, (await getFileUrl(photo.storage_path, 3600)).url]),
    )
    setUrls(Object.fromEntries(entries))
    return data
  }, [id])

  useEffect(() => {
    let cancelled = false
    getInspection(id).then(async ({ data, error }) => {
      if (cancelled) return
      if (error || !data) {
        setMessage({ type: 'error', text: error?.message || 'Vistoria não encontrada.' })
        setLoading(false)
        return
      }
      setInspection(data)
      setForm({ km: data.km ?? '', photo_source: data.photo_source || 'presencial', observations: data.observations || '' })
      const { data: list } = await listVehicleInspections(data.vehicle_id)
      if (cancelled) return
      setHistory(list)
      setLoading(false)
      const entries = await Promise.all(
        (data.vehicle_inspection_photos ?? []).map(async (photo) => [photo.id, (await getFileUrl(photo.storage_path, 3600)).url]),
      )
      if (!cancelled) setUrls(Object.fromEntries(entries))
    })
    return () => {
      cancelled = true
    }
  }, [id])

  const vehicle = inspection?.vehicles
  const photos = useMemo(() => [...(inspection?.vehicle_inspection_photos ?? [])].sort((a, b) => a.slot - b.slot), [inspection])
  const requiredPhotos = requiredPhotosOf(inspection)
  const slots = useMemo(() => slotsFor(inspection), [inspection])
  const declaredMissing = missingAccessories(inspection)
  const pendingSlots = missingSlots({ inspection, photoSlots: photos.map((photo) => photo.slot) })
  const recordsDone = requiredPhotos - pendingSlots.length
  const recordsComplete = pendingSlots.length === 0
  const isDraft = inspection?.status === INSPECTION_STATUS.DRAFT
  const isAwaiting = inspection?.status === INSPECTION_STATUS.AWAITING_REPORT
  const isDone = inspection?.status === INSPECTION_STATUS.DONE
  const savedKm = inspection?.km
  const review = useMemo(() => (vehicle ? computeReviewStatus(vehicle, form.km || savedKm || vehicle.current_km) : null), [vehicle, form.km, savedKm])
  const progress = useMemo(
    () => computeKmProgress({ km: form.km, previousKm: inspection?.previous_km, date: inspection?.inspection_date, previousDate: inspection?.previous_date }),
    [form.km, inspection],
  )
  const previousReport = useMemo(
    () => history.find((item) => item.id !== inspection?.id && item.status === INSPECTION_STATUS.DONE && item.archive_status === ARCHIVE_STATUS.CURRENT && item.report_path) || null,
    [history, inspection],
  )

  if (loading) {
    return <LoadingScreen />
  }

  if (!inspection) {
    return <p className="text-sm text-rose-300">{message.text}</p>
  }

  const notify = (type, text) => setMessage({ type, text })
  const companyName = companyOrDefault(displayName || settings.company_name)
  const reviewFigures = reviewReportFigures(review, vehicle?.review_interval_km)
  const dailyAverage = dailyAverageKm(progress.kmDriven, progress.days)
  const previousDateText = previousReport ? formatDate(previousReport.inspection_date) : inspection.previous_date ? formatDate(inspection.previous_date) : null

  const handleSave = async () => {
    if (form.km === '' || Number(form.km) <= 0) {
      notify('error', 'Informe a quilometragem atual.')
      return false
    }
    if (progress.decreased && !kmConfirmed) {
      notify('error', `A quilometragem informada (${kmText(form.km)}) é menor que a da vistoria anterior (${kmText(inspection.previous_km)}). Confira e marque a confirmação antes de salvar.`)
      return false
    }
    setBusy('save')
    const { data, error } = await updateInspection(inspection.id, {
      km: Number(form.km),
      photo_source: form.photo_source,
      observations: form.observations.trim() || null,
    })
    setBusy('')
    if (error || !data) {
      notify('error', error?.message || 'Não foi possível salvar.')
      return false
    }
    setInspection((current) => ({ ...current, ...data }))
    notify('success', 'Rascunho salvo.')
    return true
  }

  /** Acessório ausente (registros 11/12): grava (ou limpa, com null) a declaração + observação. */
  const handleMissing = async (slotNumber, note, { silent = false } = {}) => {
    const checked = applyMissingDeclaration(inspection, slotNumber, note || null)
    if (checked.error) {
      if (!silent) notify('error', checked.error)
      return
    }
    setBusySlot(slotNumber)
    const { data, error } = await updateInspection(inspection.id, { accessories_missing: checked.map })
    setBusySlot(null)
    if (error || !data) {
      if (!silent) notify('error', error?.message || 'Não foi possível registrar a ausência.')
      return
    }
    setInspection((current) => ({ ...current, ...data }))
    setExportPack(null)
  }

  const handlePhoto = async (slot, file) => {
    if (!file) return
    setBusySlot(slot.slot)
    notify('', '')
    const existing = photos.find((photo) => photo.slot === slot.slot)
    const { data, error } = await uploadInspectionPhoto(inspection, slot.slot, file, existing)
    setBusySlot(null)
    if (error || !data) {
      notify('error', error?.message || 'Falha ao enviar a foto.')
      return
    }
    if (declaredMissing[slot.slot]) await handleMissing(slot.slot, null, { silent: true })
    const { url } = await getFileUrl(data.storage_path, 3600)
    setUrls((current) => ({ ...current, [data.id]: url }))
    setInspection((current) => ({
      ...current,
      vehicle_inspection_photos: [...(current.vehicle_inspection_photos ?? []).filter((photo) => photo.slot !== slot.slot), data],
    }))
    setExportPack(null)
  }

  const handleRemovePhoto = async (photo) => {
    setBusySlot(photo.slot)
    const { error } = await removeInspectionPhoto(photo)
    setBusySlot(null)
    if (error) {
      notify('error', error.message || 'Não foi possível remover a foto.')
      return
    }
    setInspection((current) => ({ ...current, vehicle_inspection_photos: current.vehicle_inspection_photos.filter((item) => item.id !== photo.id) }))
    setExportPack(null)
  }

  const promptData = () => ({
    company: companyName,
    vehicle: vehicle?.model,
    plate: inspection.plate,
    tenant: inspection.tenant_name,
    contract: inspection.contract_number,
    date: formatDate(inspection.inspection_date),
    km: form.km || inspection.km,
    previousKm: inspection.previous_km,
    kmDriven: progress.kmDriven,
    days: progress.days,
    dailyAverage,
    kmDecreased: progress.decreased,
    nextReviewKm: review?.nextKm,
    remainingKm: reviewFigures.remainingKm,
    exceededKm: reviewFigures.exceededKm,
    reviewProgress: reviewFigures.progressPercent,
    reviewStatusLabel: review?.label,
    reviewMessage: review?.message,
    observations: form.observations,
    photoSource: PHOTO_SOURCES[form.photo_source],
    hasPreviousReport: Boolean(previousReport),
    previousDate: previousDateText,
    requiredPhotos,
    accessoriesMissing: declaredMissing,
    code: inspectionCode(inspection.plate, inspection.inspection_date),
    reportFileName: inspectionReportFileName(inspection.plate, inspection.inspection_date),
  })

  // Tudo que entra no material: mudou algo -> o PDF é montado de novo.
  const materialKey = JSON.stringify({
    km: form.km,
    source: form.photo_source,
    obs: form.observations,
    photos: photos.map((photo) => `${photo.id}:${photo.storage_path}`),
    missing: declaredMissing,
    required: requiredPhotos,
    previous: previousReport ? `${previousReport.id}:${previousReport.report_path}` : null,
    review: review ? [review.level, review.nextKm, review.remainingKm] : null,
    company: companyName,
  })

  /** Devolve o PDF do material, montando (ou remontando) só quando preciso. */
  const buildMaterial = async () => {
    if (!recordsComplete) {
      notify('error', `Faltam ${pendingSlots.length} registro(s) fotográfico(s) para gerar o documento (acessório ausente precisa de observação).`)
      return null
    }
    if (exportPack && exportPack.key === materialKey) {
      return exportPack
    }
    if (isDraft && !(await handleSave())) {
      return null
    }
    setBusy('export')
    notify('', '')
    try {
      const prompt = buildInspectionPrompt(promptData())
      const { data: maintenanceRecords } = await listVehicleMaintenance(inspection.vehicle_id)
      const maintenance = buildMaintenanceBlock({
        summary: reviewSummary(vehicle, form.km || inspection.km || vehicle?.current_km),
        records: maintenanceRecords,
        sinceDate: inspection.previous_date,
      })
      const images = await Promise.all(
        photos.map(async (photo) => {
          const { url } = await getFileUrl(photo.storage_path, 600)
          return { ...photo, image: url ? await loadPhotoAsJpeg(url) : null }
        }),
      )
      const title = previousReport ? 'MATERIAL PARA ANÁLISE — VISTORIA COMPARATIVA' : 'MATERIAL PARA ANÁLISE — PRIMEIRA VISTORIA'
      const doc = buildInspectionMaterialPdf({
        title,
        prompt,
        review,
        meta: {
          requiredPhotos,
          accessoriesMissing: declaredMissing,
          maintenance,
          code: inspectionCode(inspection.plate, inspection.inspection_date),
          date: formatDate(inspection.inspection_date),
          type: previousReport ? 'Comparativa' : 'Inicial',
          vehicle: vehicle?.model || '',
          plate: inspection.plate,
          figures: { previousKm: inspection.previous_km, km: form.km || inspection.km, kmDriven: progress.kmDriven, days: progress.days, dailyAverage, decreased: progress.decreased },
          reviewFigures,
        },
        previous: previousReport
          ? { date: previousReport.inspection_date, km: previousReport.km, fileName: previousReport.report_filename || inspectionReportFileName(inspection.plate, previousReport.inspection_date) }
          : null,
        info: [
          ['Empresa', companyName],
          ['Número da vistoria', inspectionCode(inspection.plate, inspection.inspection_date)],
          ['Marca e modelo', vehicle?.model || 'Não informado'],
          ['Placa', inspection.plate],
          ['Locatário', inspection.tenant_name || 'Não informado'],
          ['Contrato', inspection.contract_number || 'Não informado'],
          ['Data da vistoria', formatDate(inspection.inspection_date)],
          ['Data da vistoria anterior', previousDateText || 'Não se aplica (primeira vistoria)'],
          ['Origem das fotografias', PHOTO_SOURCES[form.photo_source]],
          ['Observações encaminhadas', form.observations || 'Nenhuma'],
        ],
        photos: images,
      })
      let pdf = doc.output('blob')
      let previousMissing = false
      if (previousReport) {
        // Relatório anterior vai DENTRO do mesmo PDF (um arquivo só pro ChatGPT).
        const { url } = await getFileUrl(previousReport.report_path, 600)
        const merged = url ? await appendPreviousReport(pdf, await (await fetch(url)).blob()) : { blob: pdf, appended: false }
        pdf = merged.blob
        previousMissing = !merged.appended
      }
      const pack = { key: materialKey, pdf, materialName: `MATERIAL_${inspectionReportFileName(inspection.plate, inspection.inspection_date)}` }
      setExportPack(pack)

      if (!isAwaiting) {
        const { data } = await markExported(inspection.id, { level: review?.level, nextKm: review?.nextKm, remainingKm: review?.remainingKm, label: review?.label })
        if (data) setInspection((current) => ({ ...current, ...data }))
      }
      if (previousMissing) {
        notify('error', 'Não foi possível incluir o relatório anterior no documento. Ele continua disponível no Histórico do veículo.')
      }
      return pack
    } catch (error) {
      notify('error', `Não foi possível gerar o documento: ${error.message}`)
      return null
    } finally {
      setBusy('')
    }
  }

  const viewMaterial = async () => {
    // Abre a aba já no clique (celular bloqueia janela aberta depois de esperar).
    const fresh = exportPack && exportPack.key === materialKey
    const win = fresh ? null : window.open('', '_blank')
    if (win) win.document.write('<p style="font-family:sans-serif;padding:24px">Gerando documento…</p>')
    const pack = await buildMaterial()
    if (!pack) {
      win?.close()
      return
    }
    const url = URL.createObjectURL(pack.pdf)
    if (win) {
      win.location.href = url
    } else if (!window.open(url, '_blank')) {
      downloadBlob(pack.pdf, pack.materialName)
    }
    setTimeout(() => URL.revokeObjectURL(url), 60000)
  }

  const downloadMaterial = async () => {
    const pack = await buildMaterial()
    if (pack) downloadBlob(pack.pdf, pack.materialName)
  }

  const handleReport = async (file) => {
    if (!file) return
    setBusy('report')
    const { data, error } = await uploadInspectionReport(inspection, file)
    setBusy('')
    if (error || !data) {
      notify('error', error?.message || 'Falha ao importar o relatório.')
      return
    }
    setInspection((current) => ({ ...current, ...data }))
    setChecks({ matches: false, photos: false })
    notify('success', 'Relatório importado. Visualize, confira e conclua a vistoria.')
  }

  const viewReport = async () => {
    const { url } = await getFileUrl(inspection.report_path)
    if (url) window.open(url, '_blank', 'noopener,noreferrer')
  }

  const handleConclude = async () => {
    setBusy('conclude')
    const { error, archiveResults } = await concludeInspection(inspection)
    setBusy('')
    if (error) {
      notify('error', error.message || 'Não foi possível concluir.')
      return
    }
    const failed = (archiveResults ?? []).filter((item) => item.error)
    const fresh = await load()
    notify(
      failed.length ? 'error' : 'success',
      failed.length
        ? `Vistoria concluída. O relatório anterior NÃO foi arquivado (${failed[0].error.message}) e continua guardado; tente de novo pelo Histórico.`
        : `Vistoria concluída${(archiveResults ?? []).length ? ' e relatório anterior arquivado por e-mail' : ''}.`,
    )
    if (fresh) setExportPack(null)
  }

  const handleBackToEdit = async () => {
    const { data } = await updateInspection(inspection.id, { status: INSPECTION_STATUS.DRAFT })
    if (data) setInspection((current) => ({ ...current, ...data }))
    setExportPack(null)
  }

  const handleDiscard = async () => {
    setConfirmDiscard(false)
    const { error } = await discardDraftInspection(inspection)
    if (error) {
      notify('error', error.message || 'Não foi possível descartar.')
      return
    }
    navigate('/vistorias')
  }

  // Vistoria remota: enquanto o locatário não envia, km e fotos são dele.
  const isRemote = inspection.mode === 'remota'
  const remoteWaiting = isRemote && isDraft && !inspection.remote_submitted_at
  const canEditPhotos = isDraft && !remoteWaiting
  const reviewAlert = review && (review.level === REVIEW_LEVEL.SCHEDULE || review.level === REVIEW_LEVEL.OVERDUE)

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <button type="button" onClick={() => navigate('/vistorias')} className={buttonClass}>
        <ArrowLeft size={16} /> Voltar às vistorias
      </button>

      <div className="rounded-[32px] border border-white/10 bg-slate-900/80 p-6 shadow-xl shadow-black/30">
        <p className="text-sm uppercase tracking-[0.35em] text-amber-300/80">Vistoria semanal · {isRemote ? 'Remota (pelo locatário) · ' : ''}{inspection.status}</p>
        <h2 className="mt-3 text-2xl font-semibold text-white">{inspection.plate} — {inspection.vehicle_model || vehicle?.model}</h2>
        <div className="mt-4 grid gap-2 text-sm text-slate-300 sm:grid-cols-2">
          <p>Empresa: {companyName}</p>
          <p>Locatário: {inspection.tenant_name || '—'}</p>
          <p>Contrato: {inspection.contract_number || '—'}</p>
          <p>Data da vistoria: {formatDate(inspection.inspection_date)}</p>
          <p>Responsável: {inspection.created_by_email || '—'}</p>
          <p>Vistoria anterior: {inspection.previous_date ? `${formatDate(inspection.previous_date)} · ${kmText(inspection.previous_km)}` : 'Primeira vistoria'}</p>
        </div>
      </div>

      {isRemote ? (
        <RemoteInspectionPanel
          inspection={inspection}
          company={companyName}
          photoCount={recordsDone}
          requiredPhotos={requiredPhotos}
          onUpdated={(patch) => setInspection((current) => ({ ...current, ...patch }))}
          onReload={load}
        />
      ) : null}

      {message.text ? (
        <p role={message.type === 'error' ? 'alert' : 'status'} className={`rounded-2xl border px-4 py-3 text-sm ${message.type === 'error' ? 'border-rose-500/30 bg-rose-500/10 text-rose-200' : 'border-emerald-400/30 bg-emerald-500/10 text-emerald-200'}`}>
          {message.text}
        </p>
      ) : null}

      <Section title="Quilometragem e observações">
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="block space-y-2">
            <span className="text-sm text-slate-300">Quilometragem atual *</span>
            <input type="number" inputMode="numeric" className={`${inputClass} no-spinner`} disabled={!isDraft || remoteWaiting} value={form.km} onWheel={(event) => event.currentTarget.blur()} onChange={(event) => { setForm((current) => ({ ...current, km: event.target.value })); setKmConfirmed(false) }} />
          </label>
          <div className="rounded-2xl border border-white/10 bg-slate-950/70 p-3 text-sm text-slate-300">
            <p>Anterior: {kmText(inspection.previous_km)}</p>
            <p>Percorridos: {progress.kmDriven === null ? 'Não se aplica' : kmText(progress.kmDriven)}</p>
            <p>Dias entre vistorias: {progress.days === null ? 'Não se aplica' : progress.days}</p>
          </div>
        </div>
        {progress.decreased && isDraft ? (
          <label className="mt-3 flex items-start gap-2 rounded-2xl border border-amber-300/30 bg-amber-300/10 p-3 text-sm text-amber-100">
            <input type="checkbox" className="mt-1" checked={kmConfirmed} onChange={(event) => setKmConfirmed(event.target.checked)} />
            A quilometragem é MENOR que a da vistoria anterior ({kmText(inspection.previous_km)}). Conferi no painel e está correta.
          </label>
        ) : null}
        <label className="mt-4 block space-y-2">
          <span className="text-sm text-slate-300">Origem das fotografias</span>
          <select className={inputClass} disabled={!isDraft || remoteWaiting} value={form.photo_source} onChange={(event) => setForm((current) => ({ ...current, photo_source: event.target.value }))}>
            {Object.entries(PHOTO_SOURCES).map(([value, label]) => (
              <option key={value} value={value}>{label}</option>
            ))}
          </select>
        </label>
        {form.photo_source === 'locatario' ? (
          <p className="mt-2 text-xs text-amber-200/90">
            Peça ao locatário para usar, de preferência, um aplicativo de câmera que grave data, hora e localização na própria foto.
            O sistema mantém esses carimbos e mostra a data de captura só quando ela vier na foto — nunca inventa.
          </p>
        ) : null}
        <label className="mt-4 block space-y-2">
          <span className="text-sm text-slate-300">Observações do vistoriador</span>
          <textarea rows={3} className={inputClass} disabled={!isDraft || remoteWaiting} value={form.observations} onChange={(event) => setForm((current) => ({ ...current, observations: event.target.value }))} />
        </label>
        {isDraft && !remoteWaiting ? (
          <button type="button" className={`${primaryClass} mt-4`} disabled={busy === 'save'} onClick={handleSave}>
            {busy === 'save' ? 'Salvando…' : 'Salvar rascunho'}
          </button>
        ) : null}
      </Section>

      {review ? (
        <Section title="Revisão preventiva">
          <p className="text-sm text-slate-300">
            Próxima revisão: {review.nextKm ? kmText(review.nextKm) : 'não configurada no cadastro do veículo'}
            {review.remainingKm !== null ? (review.remainingKm > 0 ? ` · faltam ${kmText(review.remainingKm)}` : ` · ultrapassada em ${kmText(-review.remainingKm)}`) : ''}
          </p>
          {reviewAlert ? <p className={`mt-2 text-sm font-bold ${review.level === REVIEW_LEVEL.OVERDUE ? 'text-rose-300' : 'text-amber-300'}`}>{review.message}</p> : null}
          {reviewAlert ? <Link to={`/manutencao?veiculo=${inspection.vehicle_id}`} className="mt-2 inline-block text-sm font-semibold text-amber-300 hover:underline">Abrir em Manutenção →</Link> : null}
          {reviewAlert ? <p className="mt-1 text-xs text-slate-500">Depois de fazer a revisão, registre-a no menu Manutenção (o alerta some sozinho).</p> : null}
        </Section>
      ) : null}

      <Section title={`Registro fotográfico: ${recordsDone} de ${requiredPhotos} registros`} subtitle={isDone && inspection.photos_deleted_at ? 'As fotos desta vistoria estão preservadas dentro do relatório concluído.' : 'Você pode salvar e continuar depois — não precisa enviar todas de uma vez.'}>
        <div className="h-2 w-full overflow-hidden rounded-full bg-slate-800">
          <div className="h-full bg-amber-300/70 transition-all" style={{ width: `${(recordsDone / requiredPhotos) * 100}%` }} />
        </div>
        {['Exterior', 'Interior', 'Pneus', 'Acessórios'].filter((group) => slots.some((slot) => slot.group === group)).map((group) => (
          <div key={group} className="mt-5">
            <p className="text-xs uppercase tracking-[0.3em] text-slate-500">{group}</p>
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              {slots.filter((slot) => slot.group === group).map((slot) => {
                const photo = photos.find((item) => item.slot === slot.slot)
                return (
                  <PhotoSlot
                    key={slot.slot}
                    slot={slot}
                    photo={photo}
                    url={photo ? urls[photo.id] : null}
                    disabled={!canEditPhotos || (isDone && inspection.photos_deleted_at)}
                    busy={busySlot === slot.slot}
                    deleted={Boolean(inspection.photos_deleted_at)}
                    missingNote={declaredMissing[slot.slot]}
                    onMissing={(note) => handleMissing(slot.slot, note)}
                    onPick={(file) => handlePhoto(slot, file)}
                    onRemove={() => handleRemovePhoto(photo)}
                  />
                )
              })}
            </div>
          </div>
        ))}
      </Section>

      {!isDone && !remoteWaiting ? (
        <Section title="Material para o ChatGPT" subtitle={`Documento com os dados, os ${requiredPhotos} registros fotográficos, o histórico de revisões e o prompt de análise. Basta anexar no ChatGPT.`}>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={primaryClass} disabled={busy === 'export' || !recordsComplete} onClick={viewMaterial}>
              <Eye size={16} /> {busy === 'export' ? 'Gerando documento…' : 'Visualizar documento'}
            </button>
            <button type="button" className={buttonClass} disabled={busy === 'export' || !recordsComplete} onClick={downloadMaterial}>
              <Download size={15} /> Baixar PDF
            </button>
          </div>
          {!recordsComplete ? <p className="mt-2 text-xs text-slate-500">Disponível com os {requiredPhotos} registros (fotos ou acessório ausente com observação) e a quilometragem preenchidas.</p> : null}
        </Section>
      ) : null}

      {isAwaiting ? (
        <Section title="Importar relatório da vistoria" subtitle="Envie o PDF gerado pelo ChatGPT, confira e conclua.">
          {inspection.report_path ? (
            <div className="space-y-3 text-sm text-slate-300">
              <p>Arquivo: {inspection.report_original_filename} (será guardado como {inspection.report_filename})</p>
              <p>Importado em: {brDateTime(inspection.report_imported_at)}</p>
              <div className="flex flex-wrap gap-2">
                <button type="button" className={buttonClass} onClick={viewReport}><FileText size={15} /> Visualizar relatório</button>
                <label className={`${buttonClass} cursor-pointer`}>
                  <Upload size={15} /> Substituir arquivo
                  <input type="file" accept="application/pdf" className="hidden" onChange={(event) => { handleReport(event.target.files?.[0]); event.target.value = '' }} />
                </label>
              </div>
              <label className="flex items-start gap-2">
                <input type="checkbox" className="mt-1" checked={checks.matches} onChange={(event) => setChecks((current) => ({ ...current, matches: event.target.checked }))} />
                Conferi: o relatório é do veículo {inspection.plate} e desta vistoria ({formatDate(inspection.inspection_date)}).
              </label>
              <label className="flex items-start gap-2">
                <input type="checkbox" className="mt-1" checked={checks.photos} onChange={(event) => setChecks((current) => ({ ...current, photos: event.target.checked }))} />
                O relatório traz o anexo com as fotografias desta vistoria (as fotos avulsas serão removidas do armazenamento).
              </label>
              <button type="button" className="inline-flex min-h-11 items-center gap-2 rounded-2xl border border-emerald-400/20 bg-emerald-500/10 px-4 py-2 text-sm font-semibold text-emerald-200 disabled:opacity-50" disabled={!checks.matches || !checks.photos || busy === 'conclude'} onClick={handleConclude}>
                <CheckCircle2 size={16} /> {busy === 'conclude' ? 'Concluindo…' : 'Confirmar e concluir vistoria'}
              </button>
            </div>
          ) : (
            <label className={`${primaryClass} cursor-pointer`}>
              <Upload size={16} /> {busy === 'report' ? 'Enviando…' : 'Importar relatório da vistoria (PDF)'}
              <input type="file" accept="application/pdf" className="hidden" disabled={busy === 'report'} onChange={(event) => { handleReport(event.target.files?.[0]); event.target.value = '' }} />
            </label>
          )}
          <button type="button" className={`${buttonClass} mt-4`} onClick={handleBackToEdit}>Voltar para edição das fotos</button>
        </Section>
      ) : null}

      {isDone ? (
        <Section title="Vistoria concluída">
          <p className="text-sm text-slate-300">Concluída em {brDateTime(inspection.concluded_at)} por {inspection.concluded_by_email || '—'}.</p>
          <p className="mt-1 text-sm text-slate-300">Relatório: {inspection.report_filename || '—'} · {inspection.archive_status === ARCHIVE_STATUS.CURRENT ? 'relatório atual do veículo' : inspection.archive_status}</p>
          {inspection.report_path && !inspection.report_deleted_at ? (
            <button type="button" className={`${buttonClass} mt-3`} onClick={viewReport}><FileText size={15} /> Visualizar relatório</button>
          ) : null}
        </Section>
      ) : null}

      {isDraft ? (
        <button type="button" className={`${buttonClass} text-rose-200`} onClick={() => setConfirmDiscard(true)}>
          <Trash2 size={15} /> Descartar este rascunho
        </button>
      ) : null}

      <ConfirmDialog
        open={confirmDiscard}
        title="Descartar rascunho"
        message="Apagar este rascunho de vistoria e as fotos já enviadas? As vistorias concluídas não são afetadas."
        confirmLabel="Descartar"
        onCancel={() => setConfirmDiscard(false)}
        onConfirm={handleDiscard}
      />
    </div>
  )
}
