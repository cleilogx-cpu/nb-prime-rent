import { useState } from 'react'
import { registerReviewDone } from '../services/inspectionsService.js'
import { nextReviewKm } from '../lib/inspectionRules.js'
import { todayLocalISO } from '../lib/chargeDue.js'

const inputClass = 'w-full rounded-2xl border border-white/10 bg-slate-900 px-4 py-3 text-sm text-white outline-none'

/**
 * Registrar revisão realizada: avança a "Próxima revisão (km)" do cadastro
 * do veículo (o mesmo campo usado em Veículos). Sem isso o alerta de
 * revisão vencida não some -- nada avança sozinho.
 */
export default function ReviewDoneDialog({ vehicle, onClose, onSaved }) {
  const milestone = nextReviewKm(vehicle)
  const interval = Number(vehicle?.review_interval_km || 0)
  const [reviewKm, setReviewKm] = useState(vehicle?.current_km ?? '')
  const [reviewDate, setReviewDate] = useState(todayLocalISO())
  const [nextKm, setNextKm] = useState(milestone && interval ? milestone + interval : '')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  if (!vehicle) {
    return null
  }

  const handleSave = async () => {
    if (!reviewKm || !reviewDate) {
      setError('Informe a quilometragem e a data da revisão.')
      return
    }
    setSaving(true)
    const { error: saveError } = await registerReviewDone(vehicle, { reviewKm: milestone || reviewKm, reviewDate, nextKm, vehicleKm: reviewKm })
    setSaving(false)
    if (saveError) {
      setError(saveError.message || 'Não foi possível registrar a revisão.')
      return
    }
    onSaved?.()
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 px-4">
      <div className="w-full max-w-md rounded-[28px] border border-white/10 bg-slate-950 p-6 shadow-2xl shadow-black/50">
        <p className="text-sm uppercase tracking-[0.35em] text-amber-300/80">Revisão preventiva</p>
        <h3 className="mt-3 text-xl font-semibold text-white">
          Registrar revisão realizada — {vehicle.plate}
        </h3>
        <p className="mt-2 text-sm text-slate-400">
          {milestone ? `Revisão prevista: ${Number(milestone).toLocaleString('pt-BR')} km.` : 'Veículo sem revisão prevista cadastrada.'} O custo da revisão, se houver,
          continua sendo lançado em Custos (categoria Manutenção).
        </p>
        <div className="mt-5 space-y-4">
          <label className="block space-y-2">
            <span className="text-sm text-slate-300">Quilometragem do veículo na revisão</span>
            <input type="number" inputMode="numeric" className={`${inputClass} no-spinner`} value={reviewKm} onChange={(event) => setReviewKm(event.target.value)} onWheel={(event) => event.currentTarget.blur()} />
          </label>
          <label className="block space-y-2">
            <span className="text-sm text-slate-300">Data da revisão</span>
            <input type="date" className={inputClass} value={reviewDate} onChange={(event) => setReviewDate(event.target.value)} />
          </label>
          <label className="block space-y-2">
            <span className="text-sm text-slate-300">Próxima revisão (km)</span>
            <input type="number" inputMode="numeric" className={`${inputClass} no-spinner`} value={nextKm} onChange={(event) => setNextKm(event.target.value)} onWheel={(event) => event.currentTarget.blur()} />
            {interval ? <span className="block text-xs text-slate-500">Intervalo do veículo: a cada {interval.toLocaleString('pt-BR')} km.</span> : null}
          </label>
        </div>
        {error ? <p className="mt-3 text-sm text-rose-300">{error}</p> : null}
        <div className="mt-6 flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
          <button type="button" onClick={onClose} className="min-h-11 rounded-2xl border border-white/10 bg-slate-900 px-4 py-3 text-sm text-slate-200">
            Cancelar
          </button>
          <button type="button" disabled={saving} onClick={handleSave} className="min-h-11 rounded-2xl border border-emerald-400/20 bg-emerald-500/10 px-4 py-3 text-sm font-semibold text-emerald-200 disabled:opacity-60">
            {saving ? 'Salvando...' : 'Registrar revisão'}
          </button>
        </div>
      </div>
    </div>
  )
}
