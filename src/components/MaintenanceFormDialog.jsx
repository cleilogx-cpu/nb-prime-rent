import { useMemo, useState } from 'react'
import { todayLocalISO } from '../lib/chargeDue.js'
import { CATEGORY, CATEGORY_LABEL, EXPENSE_SOURCES, GENERAL_TYPES, PAYMENT_METHODS, reviewSummary, validateMaintenanceForm } from '../lib/maintenance.js'
import { createMaintenanceRecord, updateMaintenanceRecord } from '../services/maintenanceService.js'

const inputClass = 'w-full rounded-2xl border border-white/10 bg-slate-900 px-4 py-3 text-sm text-white outline-none focus:border-amber-300/40 disabled:opacity-60'
const labelClass = 'block space-y-2'
const spanClass = 'text-sm text-slate-300'

function Field({ label, error, hint, children }) {
  return (
    <label className={labelClass}>
      <span className={spanClass}>{label}</span>
      {children}
      {hint ? <span className="block text-xs text-slate-500">{hint}</span> : null}
      {error ? <span className="block text-xs text-rose-300">{error}</span> : null}
    </label>
  )
}

/**
 * Registrar / editar uma revisão periódica ou manutenção geral.
 * O valor total vira UM custo em Custos (categoria Manutenção), ligado a
 * este registro -- editar aqui atualiza o custo, nunca cria outro.
 */
export default function MaintenanceFormDialog({ vehicles, records, initial, defaultVehicleId, defaultCategory, onClose, onSaved }) {
  const editing = Boolean(initial?.id)
  const startVehicle = vehicles.find((item) => item.id === (initial?.vehicle_id || defaultVehicleId)) || null
  const startSummary = startVehicle ? reviewSummary(startVehicle, startVehicle.current_km) : null

  const [form, setForm] = useState(() => ({
    vehicle_id: initial?.vehicle_id || defaultVehicleId || '',
    category: initial?.category || defaultCategory || CATEGORY.REVIEW,
    maintenance_type: initial?.category === CATEGORY.GENERAL ? initial.maintenance_type : '',
    performed_at: initial?.performed_at || todayLocalISO(),
    km: initial?.km ?? (startVehicle?.current_km || ''),
    workshop: initial?.workshop || '',
    description: initial?.description || '',
    parts_replaced: initial?.parts_replaced || '',
    total_amount: initial?.total_amount ?? '',
    expense_source: initial?.expense_source || '',
    payment_method: initial?.payment_method || 'PIX',
    review_milestone_km: initial?.review_milestone_km ?? startSummary?.nextKm ?? '',
    notes: initial?.notes || '',
  }))
  const [saving, setSaving] = useState(false)
  const [submitted, setSubmitted] = useState(false)
  const [serverError, setServerError] = useState('')

  const vehicle = vehicles.find((item) => item.id === form.vehicle_id) || null
  const { errors, warnings } = useMemo(
    () => validateMaintenanceForm({ form, vehicle, records, editingId: initial?.id || null, today: todayLocalISO() }),
    [form, vehicle, records, initial],
  )
  const isReview = form.category === CATEGORY.REVIEW

  const change = (key, value) => setForm((current) => ({ ...current, [key]: value }))

  const changeVehicle = (vehicleId) => {
    const next = vehicles.find((item) => item.id === vehicleId)
    setForm((current) => ({
      ...current,
      vehicle_id: vehicleId,
      km: next?.current_km || current.km,
      review_milestone_km: next ? reviewSummary(next, next.current_km).nextKm ?? '' : '',
    }))
  }

  const handleSave = async () => {
    setSubmitted(true)
    setServerError('')
    if (Object.keys(errors).length > 0) return
    setSaving(true)
    const result = editing
      ? await updateMaintenanceRecord(initial.id, form, vehicle, initial.expense_id)
      : await createMaintenanceRecord(form, vehicle)
    setSaving(false)
    if (result.error && !result.data) {
      setServerError(result.error.message || 'Não foi possível salvar.')
      return
    }
    onSaved?.({ record: result.data, notice: result.error?.message || null })
  }

  const show = (key) => (submitted ? errors[key] : undefined)

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/70 px-4 py-6">
      <div className="w-full max-w-2xl rounded-[28px] border border-white/10 bg-slate-950 p-5 shadow-2xl shadow-black/50 sm:p-6">
        <p className="text-sm uppercase tracking-[0.35em] text-amber-300/80">{editing ? 'Editar registro' : 'Novo registro'}</p>
        <h3 className="mt-2 text-xl font-semibold text-white">{isReview ? 'Revisão periódica' : 'Manutenção geral'}</h3>

        <div className="mt-5 grid gap-4 sm:grid-cols-2">
          <Field label="Veículo" error={show('vehicle_id')}>
            <select className={inputClass} value={form.vehicle_id} disabled={editing} onChange={(event) => changeVehicle(event.target.value)}>
              <option value="">Selecione o veículo</option>
              {vehicles.map((item) => (
                <option key={item.id} value={item.id}>{item.plate} — {item.model}</option>
              ))}
            </select>
          </Field>
          <Field label="Categoria" error={show('category')}>
            <select className={inputClass} value={form.category} onChange={(event) => change('category', event.target.value)}>
              <option value={CATEGORY.REVIEW}>{CATEGORY_LABEL[CATEGORY.REVIEW]}</option>
              <option value={CATEGORY.GENERAL}>{CATEGORY_LABEL[CATEGORY.GENERAL]}</option>
            </select>
          </Field>

          {isReview ? (
            <Field label="Revisão realizada (km do marco)" error={show('review_milestone_km')} hint="Ex.: 20000. Vale mesmo se a revisão foi feita um pouco antes ou depois desse km. Depois de salva, o sistema passa a acompanhar a revisão seguinte.">
              <input type="number" inputMode="numeric" className={`${inputClass} no-spinner`} value={form.review_milestone_km} onChange={(event) => change('review_milestone_km', event.target.value)} onWheel={(event) => event.currentTarget.blur()} />
            </Field>
          ) : (
            <Field label="Tipo de manutenção" error={show('maintenance_type')}>
              <input className={inputClass} list="maintenance-types" value={form.maintenance_type} onChange={(event) => change('maintenance_type', event.target.value)} placeholder="Ex.: Freios" />
              <datalist id="maintenance-types">
                {GENERAL_TYPES.map((item) => <option key={item} value={item} />)}
              </datalist>
            </Field>
          )}
          <Field label="Data da realização" error={show('performed_at')}>
            <input type="date" className={inputClass} value={form.performed_at} max={todayLocalISO()} onChange={(event) => change('performed_at', event.target.value)} />
          </Field>

          <Field label="Quilometragem do veículo no serviço" error={show('km')}>
            <input type="number" inputMode="numeric" className={`${inputClass} no-spinner`} value={form.km} onChange={(event) => change('km', event.target.value)} onWheel={(event) => event.currentTarget.blur()} />
          </Field>
          <Field label="Oficina ou concessionária">
            <input className={inputClass} value={form.workshop} onChange={(event) => change('workshop', event.target.value)} />
          </Field>
        </div>

        <div className="mt-4 space-y-4">
          <Field label="Descrição dos serviços realizados">
            <textarea rows={3} className={inputClass} value={form.description} onChange={(event) => change('description', event.target.value)} />
          </Field>
          <Field label="Peças e componentes substituídos">
            <textarea rows={2} className={inputClass} value={form.parts_replaced} onChange={(event) => change('parts_replaced', event.target.value)} />
          </Field>
        </div>

        <div className="mt-4 grid gap-4 sm:grid-cols-3">
          <Field label="Valor total gasto (R$)" error={show('total_amount')}>
            <input type="number" inputMode="decimal" step="0.01" min="0" className={`${inputClass} no-spinner`} value={form.total_amount} onChange={(event) => change('total_amount', event.target.value)} onWheel={(event) => event.currentTarget.blur()} />
          </Field>
          <Field label="Origem do recurso" error={show('expense_source')}>
            <select className={inputClass} value={form.expense_source} onChange={(event) => change('expense_source', event.target.value)}>
              <option value="">Selecione</option>
              {EXPENSE_SOURCES.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
            </select>
          </Field>
          <Field label="Forma de pagamento">
            <select className={inputClass} value={form.payment_method} onChange={(event) => change('payment_method', event.target.value)}>
              {PAYMENT_METHODS.map((item) => <option key={item} value={item}>{item}</option>)}
            </select>
          </Field>
        </div>
        <p className="mt-2 text-xs text-slate-500">O valor é lançado automaticamente em Custos (categoria Manutenção), sem duplicar: editar este registro atualiza o mesmo custo.</p>

        <div className="mt-4">
          <Field label="Observações">
            <textarea rows={2} className={inputClass} value={form.notes} onChange={(event) => change('notes', event.target.value)} />
          </Field>
        </div>

        {warnings.map((text) => (
          <p key={text} className="mt-3 rounded-2xl border border-amber-300/25 bg-amber-300/10 px-4 py-3 text-sm text-amber-100">⚠ {text}</p>
        ))}
        {submitted && Object.keys(errors).length > 0 ? <p className="mt-3 text-sm text-rose-300">Confira os campos destacados.</p> : null}
        {serverError ? <p className="mt-3 text-sm text-rose-300">{serverError}</p> : null}

        <div className="mt-6 flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
          <button type="button" onClick={onClose} className="min-h-11 rounded-2xl border border-white/10 bg-slate-900 px-4 py-3 text-sm text-slate-200">Cancelar</button>
          <button type="button" disabled={saving} onClick={handleSave} className="min-h-11 rounded-2xl border border-emerald-400/20 bg-emerald-500/10 px-4 py-3 text-sm font-semibold text-emerald-200 disabled:opacity-60">
            {saving ? 'Salvando...' : editing ? 'Salvar alterações' : 'Salvar registro'}
          </button>
        </div>
      </div>
    </div>
  )
}
