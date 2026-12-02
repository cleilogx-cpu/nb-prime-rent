import { useEffect, useState } from 'react'
import { useParams } from 'react-router-dom'
import { AlertTriangle, ArrowLeft, Camera, CheckCircle2, ChevronRight, Loader2, RotateCcw } from 'lucide-react'
import CarShotDiagram from '../components/CarShotDiagram.jsx'
import { MAX_MISSING_NOTE, PHOTO_SLOTS } from '../lib/inspectionRules.js'
import { LINK_PROBLEM_MESSAGE, isPhotoTooOld } from '../lib/remoteInspection.js'
import {
  getPosition,
  loadRemoteInspection,
  prepareCameraPhoto,
  saveRemoteInspection,
  setMissingAccessory,
  submitRemoteInspection,
  uploadRemotePhoto,
} from '../services/remoteInspectionService.js'

const LINK_REASONS = Object.keys(LINK_PROBLEM_MESSAGE)
const brDate = (iso) => (iso ? String(iso).slice(0, 10).split('-').reverse().join('/') : '')
const kmText = (value) => `${Number(value).toLocaleString('pt-BR')} km`
const primary = 'flex min-h-14 w-full items-center justify-center gap-2 rounded-2xl bg-[#D4AF37] px-5 py-3 text-base font-semibold text-black disabled:opacity-40'
const secondary = 'flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl border border-white/15 bg-white/5 px-4 py-3 text-sm font-medium text-slate-100 disabled:opacity-40'
const field = 'w-full rounded-2xl border border-white/15 bg-[#111] px-4 py-3 text-base text-white outline-none focus:border-[#D4AF37]/60'

function Shell({ company, children }) {
  return (
    <div className="min-h-screen bg-[#060606] text-slate-100">
      <header className="border-b border-white/10 bg-[#0b0b0b] px-4 py-3">
        <p className="mx-auto max-w-md truncate text-sm font-bold uppercase tracking-wide text-[#D4AF37]">{company || 'Vistoria do veículo'}</p>
      </header>
      <main className="mx-auto max-w-md space-y-5 px-4 py-5">{children}</main>
    </div>
  )
}

/** Câmera nativa do celular (sem opção de galeria na maioria dos aparelhos). */
function CameraButton({ label, onFile, disabled, variant = primary }) {
  return (
    <label className={`${variant} ${disabled ? 'pointer-events-none opacity-40' : 'cursor-pointer'}`}>
      <Camera size={20} /> {label}
      <input
        type="file"
        accept="image/*"
        capture="environment"
        className="hidden"
        disabled={disabled}
        onChange={(event) => {
          const file = event.target.files?.[0]
          event.target.value = ''
          if (file) onFile(file)
        }}
      />
    </label>
  )
}

/**
 * Página pública da vistoria remota (link enviado pelo WhatsApp). Sem login:
 * o servidor confere o link a cada passo e só mostra/grava esta vistoria.
 */
export default function RemoteInspection() {
  const { token } = useParams()
  const [phase, setPhase] = useState('loading')
  const [problem, setProblem] = useState('')
  const [info, setInfo] = useState(null)
  const [km, setKm] = useState('')
  const [observations, setObservations] = useState('')
  const [photos, setPhotos] = useState({})
  const [step, setStep] = useState(1)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [lowerKm, setLowerKm] = useState(null)
  const [confirmLower, setConfirmLower] = useState(false)
  const [geoAllowed, setGeoAllowed] = useState(false)
  const [missing, setMissing] = useState({}) // acessório ausente: { 11: 'observação' }
  const [askingMissing, setAskingMissing] = useState(false)
  const [missingDraft, setMissingDraft] = useState('')

  // 12 registros nas vistorias novas; 10 nas antigas (o servidor informa).
  const required = info?.requiredPhotos || 12
  const slots = PHOTO_SLOTS.filter((slot) => slot.slot <= required)
  const isDone = (slot) => Boolean(photos[slot.slot] || (slot.accessory && missing[slot.slot]))
  const doneCount = slots.filter(isDone).length
  const firstMissing = slots.find((slot) => !isDone(slot))?.slot || null

  useEffect(() => {
    let cancelled = false
    loadRemoteInspection(token).then(({ data, error: loadError }) => {
      if (cancelled) return
      if (loadError) {
        setProblem(loadError.message)
        setPhase(loadError.reason === 'submitted' ? 'done' : 'blocked')
        return
      }
      setInfo(data)
      setKm(data.km ? String(data.km) : '')
      setObservations(data.observations || '')
      const loaded = Object.fromEntries((data.photos || []).filter((photo) => photo.url).map((photo) => [photo.slot, photo.url]))
      setPhotos(loaded)
      setMissing(data.accessoriesMissing || {})
      setPhase('intro')
    })
    return () => {
      cancelled = true
    }
  }, [token])

  const handleLinkError = (err) => {
    if (LINK_REASONS.includes(err?.reason)) {
      setProblem(err.message)
      setPhase(err.reason === 'submitted' ? 'done' : 'blocked')
      return true
    }
    return false
  }

  const saveKm = async () => {
    const value = Number(String(km).replace(/\D/g, ''))
    if (!value) {
      setError('Informe a quilometragem que aparece no painel.')
      return false
    }
    setBusy(true)
    const { error: saveError } = await saveRemoteInspection(token, { km: value, observations, confirmLowerKm: confirmLower })
    setBusy(false)
    if (saveError) {
      if (handleLinkError(saveError)) return false
      if (saveError.reason === 'km_lower') {
        setLowerKm(saveError.previousKm)
        setError('')
        return false
      }
      setError(saveError.message)
      return false
    }
    setError('')
    return true
  }

  const start = async () => {
    if (!(await saveKm())) return
    // Pede a localização uma vez (opcional). Negar não impede a vistoria.
    const position = await getPosition({ timeout: 10000 })
    setGeoAllowed(Boolean(position))
    setStep(firstMissing || 1)
    setAskingMissing(false)
    setPhase(firstMissing ? 'photo' : 'review')
  }

  const takePhoto = async (slot, file) => {
    setBusy(true)
    setError('')
    try {
      const { blob, capturedAt } = await prepareCameraPhoto(file)
      if (isPhotoTooOld(capturedAt)) {
        setError('Esta foto não foi tirada agora (parece ser da galeria). Use o botão e tire a foto com a câmera, neste momento.')
        return
      }
      const position = geoAllowed ? await getPosition({ timeout: 4000 }) : null
      const { error: uploadError } = await uploadRemotePhoto(token, slot, { blob, capturedAt, position })
      if (uploadError) {
        if (!handleLinkError(uploadError)) setError(uploadError.message)
        return
      }
      setPhotos((current) => ({ ...current, [slot]: URL.createObjectURL(blob) }))
      setMissing((current) => {
        const next = { ...current }
        delete next[slot]
        return next
      })
    } catch (err) {
      setError(err.message || 'Não foi possível usar esta foto. Tente de novo.')
    } finally {
      setBusy(false)
    }
  }

  /** Declara (ou desfaz) acessório ausente no servidor. */
  const declareMissing = async (slot, note) => {
    setBusy(true)
    setError('')
    const { data, error: missingError } = await setMissingAccessory(token, slot, note)
    setBusy(false)
    if (missingError) {
      if (!handleLinkError(missingError)) setError(missingError.message)
      return false
    }
    setMissing(data.accessoriesMissing || {})
    setAskingMissing(false)
    setMissingDraft('')
    return true
  }

  const goNext = () => {
    const next = slots.find((slot) => slot.slot > step && !isDone(slot))?.slot || firstMissing
    if (next && next !== step) {
      setStep(next)
    } else if (doneCount >= required) {
      setPhase('review')
    } else if (step < required) {
      setStep(step + 1)
    }
    setError('')
    window.scrollTo(0, 0)
  }

  const send = async () => {
    if (!(await saveKm())) return
    setBusy(true)
    const { error: submitError } = await submitRemoteInspection(token)
    setBusy(false)
    if (submitError) {
      if (!handleLinkError(submitError)) setError(submitError.message)
      return
    }
    setProblem('')
    setPhase('done')
    window.scrollTo(0, 0)
  }

  if (phase === 'loading') {
    return (
      <Shell>
        <p className="flex items-center justify-center gap-2 py-20 text-slate-400"><Loader2 className="animate-spin" size={20} /> Carregando a vistoria…</p>
      </Shell>
    )
  }

  if (phase === 'blocked') {
    return (
      <Shell company={info?.company}>
        <div className="rounded-3xl border border-amber-300/25 bg-amber-300/10 p-6 text-center">
          <AlertTriangle className="mx-auto text-amber-300" size={28} />
          <p className="mt-3 text-base text-amber-50">{problem}</p>
        </div>
      </Shell>
    )
  }

  if (phase === 'done') {
    return (
      <Shell company={info?.company}>
        <div className="rounded-3xl border border-emerald-400/25 bg-emerald-500/10 p-6 text-center">
          <CheckCircle2 className="mx-auto text-emerald-300" size={34} />
          <p className="mt-3 text-lg font-semibold text-white">
            {problem || 'Vistoria enviada com sucesso! As informações foram encaminhadas à locadora para análise. Obrigado pela colaboração.'}
          </p>
        </div>
      </Shell>
    )
  }

  const identification = (
    <div className="rounded-3xl border border-white/10 bg-[#111] p-4 text-sm">
      <p className="text-xs uppercase tracking-[0.25em] text-[#D4AF37]">Vistoria do veículo</p>
      <p className="mt-2 text-lg font-semibold text-white">{info.model} · {info.plate}</p>
      <p className="mt-1 text-slate-300">Locatário: {info.tenantName}</p>
      <p className="text-slate-300">Data da vistoria: {brDate(info.date)}</p>
    </div>
  )

  const lowerKmBox = lowerKm ? (
    <div className="space-y-2 rounded-2xl border border-amber-300/30 bg-amber-300/10 p-4 text-sm text-amber-50">
      <p>A quilometragem informada é menor que a da vistoria anterior ({kmText(lowerKm)}). Confira o painel.</p>
      <label className="flex items-start gap-3">
        <input type="checkbox" className="mt-1 h-5 w-5" checked={confirmLower} onChange={(event) => setConfirmLower(event.target.checked)} />
        <span>Conferi: a quilometragem do painel é esta mesma.</span>
      </label>
    </div>
  ) : null

  const errorBox = error ? <p role="alert" className="rounded-2xl border border-rose-400/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-100">{error}</p> : null

  if (phase === 'intro') {
    return (
      <Shell company={info.company}>
        {identification}
        <div className="space-y-2 text-sm text-slate-300">
          <p className="font-semibold text-white">Como funciona</p>
          <p>1. Informe a quilometragem que aparece no painel.</p>
          <p>2. Tire as {required} fotografias, uma de cada vez, seguindo o desenho.{required > 10 ? ' As duas últimas são da chave/controle e do kit de reparo de pneus; se algum não existir, é só informar.' : ''}</p>
          <p>3. Confira tudo e toque em “Enviar vistoria”.</p>
          <p className="text-xs text-slate-500">As fotos precisam ser tiradas agora, com a câmera do celular. Se o celular pedir, permita o uso da câmera e da localização.</p>
        </div>
        <label className="block space-y-2">
          <span className="text-sm font-semibold text-white">Quilometragem atual (km) *</span>
          <input
            className={field}
            inputMode="numeric"
            placeholder="Ex.: 23450"
            value={km}
            onChange={(event) => {
              setKm(event.target.value.replace(/\D/g, ''))
              setLowerKm(null)
              setConfirmLower(false)
            }}
          />
        </label>
        {lowerKmBox}
        {errorBox}
        <button type="button" className={primary} disabled={busy || !km || (lowerKm && !confirmLower)} onClick={start}>
          {busy ? <Loader2 className="animate-spin" size={20} /> : null}
          {doneCount > 0 ? `Continuar (${doneCount} de ${required} registros feitos)` : 'Começar as fotografias'}
        </button>
      </Shell>
    )
  }

  if (phase === 'photo') {
    const slot = slots.find((item) => item.slot === step) || slots[0]
    const url = photos[slot.slot]
    const declared = slot.accessory ? missing[slot.slot] : null
    const isTire = slot.group === 'Pneus'
    return (
      <Shell company={info.company}>
        <div>
          <p className="text-sm text-slate-300">{doneCount} de {required} registros concluídos</p>
          <div className="mt-2 h-2 overflow-hidden rounded-full bg-white/10">
            <div className="h-full rounded-full bg-[#D4AF37] transition-all" style={{ width: `${(doneCount / required) * 100}%` }} />
          </div>
        </div>
        <div className="rounded-3xl border border-white/10 bg-[#111] p-4">
          <p className="text-xs uppercase tracking-[0.25em] text-slate-500">{slot.group}</p>
          <h1 className="mt-1 text-xl font-semibold text-white">{slot.label}</h1>
          {url ? (
            <img src={url} alt={slot.label} className="mt-4 max-h-[50vh] w-full rounded-2xl object-contain" />
          ) : (
            <CarShotDiagram slot={slot.slot} className="mx-auto mt-3 h-56 w-full" />
          )}
          <p className="mt-3 text-sm text-slate-300">{slot.hint}</p>
          {isTire ? <p className="mt-2 text-sm font-medium text-amber-200">Os sulcos do pneu (a parte que encosta no chão) precisam aparecer bem na foto.</p> : null}
        </div>
        {errorBox}
        {busy ? <p className="flex items-center justify-center gap-2 text-sm text-slate-300"><Loader2 className="animate-spin" size={18} /> Enviando…</p> : null}
        {declared ? (
          <div className="space-y-3">
            <div className="rounded-2xl border border-amber-300/30 bg-amber-300/10 p-4 text-sm text-amber-50">
              <p className="font-semibold">Item ausente registrado</p>
              <p className="mt-1">{declared}</p>
            </div>
            <button type="button" className={primary} disabled={busy} onClick={goNext}>
              {doneCount >= required ? 'Revisar e enviar' : 'Próximo'} <ChevronRight size={20} />
            </button>
            <button type="button" className={secondary} disabled={busy} onClick={() => declareMissing(slot.slot, null)}>Desfazer: vou tirar a foto</button>
          </div>
        ) : url ? (
          <div className="space-y-3">
            <button type="button" className={primary} disabled={busy} onClick={goNext}>
              {doneCount >= required ? 'Revisar e enviar' : 'Próxima foto'} <ChevronRight size={20} />
            </button>
            <CameraButton label="Refazer fotografia" variant={secondary} disabled={busy} onFile={(file) => takePhoto(slot.slot, file)} />
          </div>
        ) : (
          <div className="space-y-3">
            <CameraButton label="Tirar fotografia" disabled={busy} onFile={(file) => takePhoto(slot.slot, file)} />
            {slot.accessory ? (
              askingMissing ? (
                <div className="space-y-2 rounded-2xl border border-white/10 bg-[#111] p-4">
                  <label className="block space-y-2">
                    <span className="text-sm font-semibold text-white">Por que não há foto? (obrigatório)</span>
                    <textarea rows={3} maxLength={MAX_MISSING_NOTE} className={field} placeholder="Ex.: a chave reserva não está comigo / o carro não veio com o kit" value={missingDraft} onChange={(event) => setMissingDraft(event.target.value)} />
                  </label>
                  <button type="button" className={primary} disabled={busy || !missingDraft.trim()} onClick={() => declareMissing(slot.slot, missingDraft.trim())}>Registrar item ausente</button>
                  <button type="button" className={secondary} disabled={busy} onClick={() => { setAskingMissing(false); setMissingDraft('') }}>Cancelar</button>
                </div>
              ) : (
                <button type="button" className={secondary} disabled={busy} onClick={() => setAskingMissing(true)}>Este item não existe / está ausente</button>
              )
            ) : null}
          </div>
        )}
        <div className="grid grid-cols-2 gap-3">
          <button type="button" className={secondary} disabled={busy} onClick={() => { setAskingMissing(false); if (slot.slot > 1) setStep(slot.slot - 1); else setPhase('intro') }}>
            <ArrowLeft size={16} /> Voltar
          </button>
          <button type="button" className={secondary} disabled={busy} onClick={() => setPhase('review')}>Ver todas</button>
        </div>
      </Shell>
    )
  }

  // revisão
  const ready = Boolean(km) && doneCount >= required
  return (
    <Shell company={info.company}>
      <h1 className="text-xl font-semibold text-white">Confira antes de enviar</h1>
      {identification}
      <label className="block space-y-2">
        <span className="text-sm font-semibold text-white">Quilometragem atual (km) *</span>
        <input className={field} inputMode="numeric" value={km} onChange={(event) => { setKm(event.target.value.replace(/\D/g, '')); setLowerKm(null); setConfirmLower(false) }} />
      </label>
      {lowerKmBox}
      <div>
        <p className="text-sm text-slate-300">{doneCount} de {required} registros. Toque em um item para refazer.</p>
        <div className="mt-3 grid grid-cols-2 gap-3">
          {slots.map((slot) => (
            <button key={slot.slot} type="button" onClick={() => { setStep(slot.slot); setPhase('photo'); window.scrollTo(0, 0) }} className="overflow-hidden rounded-2xl border border-white/10 bg-[#111] text-left">
              {photos[slot.slot] ? (
                <img src={photos[slot.slot]} alt={slot.label} className="h-28 w-full object-cover" />
              ) : slot.accessory && missing[slot.slot] ? (
                <div className="flex h-28 items-center justify-center px-2 text-center text-xs text-amber-200">Item ausente: {missing[slot.slot]}</div>
              ) : (
                <div className="flex h-28 items-center justify-center text-xs text-rose-200">Falta esta foto</div>
              )}
              <p className="flex items-center gap-1 px-2 py-2 text-xs text-slate-200"><RotateCcw size={12} /> {slot.label.replace(/^Foto \d+ — /, `${slot.slot}. `)}</p>
            </button>
          ))}
        </div>
      </div>
      <label className="block space-y-2">
        <span className="text-sm font-semibold text-white">Observações (opcional)</span>
        <textarea
          rows={4}
          className={field}
          placeholder="Avarias, problemas mecânicos, ruídos, pneus ou outra situação que queira informar."
          value={observations}
          maxLength={2000}
          onChange={(event) => setObservations(event.target.value)}
        />
      </label>
      {errorBox}
      <button type="button" className={primary} disabled={!ready || busy || (lowerKm && !confirmLower)} onClick={send}>
        {busy ? <Loader2 className="animate-spin" size={20} /> : null} Enviar vistoria
      </button>
      {!ready ? <p className="text-center text-xs text-slate-500">O envio libera com a quilometragem e os {required} registros (foto ou item ausente com observação).</p> : null}
    </Shell>
  )
}
