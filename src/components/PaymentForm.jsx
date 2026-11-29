import { useEffect, useState } from 'react'
import { createPaymentWithDestinationRules, updatePayment } from '../services/paymentsService.js'
import { findPixDuplicates, getNextOpenCharge } from '../services/pixImportService.js'
import { nameScore, pixTimestamp } from '../lib/pixMatch.js'
import { CONTRACT_STATUS, PERIODICITY_LABELS, RECEIPT_TYPE } from '../lib/constants.js'
import { formatCurrency, formatDate } from '../lib/format.js'
import { todayLocalISO } from '../lib/chargeDue.js'

const todayIso = () => todayLocalISO()

// Observação do recebimento: placa - locatário (+ quem pagou, se for outra pessoa).
function pixNote(location, pixImport, suffix = '') {
  const tenant = location?.tenants?.full_name || ''
  const base = location ? `${location.vehicles?.plate || ''} - ${tenant}${suffix}` : ''
  const payer = pixImport?.fields?.payer?.name
  if (!payer || (tenant && nameScore(payer, tenant) >= 0.9)) return base
  return `${base}${base ? ' | ' : ''}Pix pago por ${payer}`
}

/** Formulário já preenchido a partir de um comprovante Pix importado. */
function buildPixForm(pixImport) {
  const { fields, match, suggestion } = pixImport
  const location = match?.status === 'matched' ? match.location : null
  const base = {
    ...buildInitialForm(null, null),
    receipt_type: suggestion?.type || RECEIPT_TYPE.RENT,
    payment_method: 'PIX',
    payment_date: fields.date || todayIso(),
    amount: fields.amount ?? '',
    provisional_receipt: fields.transactionId ? `Pix ${fields.transactionId}` : '',
    notes: pixNote(null, pixImport),
  }
  if (!location) return base
  const common = { contract_id: location.contract_id || '', tenant_id: location.tenant_id, vehicle_id: location.vehicle_id }
  if (base.receipt_type === RECEIPT_TYPE.DEPOSIT) {
    return { ...base, ...common, notes: pixNote(location, pixImport, ' (Caução)') }
  }
  return { ...base, ...common, location_id: location.id, periodicity: location.periodicity || 'weekly', notes: pixNote(location, pixImport) }
}

function buildInitialForm(payment, lockedContext, pixImport) {
  if (pixImport && !payment) {
    return buildPixForm(pixImport)
  }
  return {
    receipt_type: lockedContext?.receipt_type || payment?.receipt_type || payment?.type || RECEIPT_TYPE.RENT,
    location_id: payment?.location_id || payment?.rental_id || '',
    contract_id: lockedContext?.contract_id || payment?.contract_id || '',
    tenant_id: payment?.tenant_id || lockedContext?.tenant_id || '',
    vehicle_id: payment?.vehicle_id || lockedContext?.vehicle_id || '',
    payment_date: payment?.payment_date || todayIso(),
    amount: payment?.amount || lockedContext?.amount || '',
    payment_method: payment?.payment_method || 'PIX',
    periodicity: payment?.periodicity || 'weekly',
    notes: payment?.notes || lockedContext?.notes || '',
    provisional_receipt: payment?.provisional_receipt || '',
  }
}

/**
 * `locations` = locações ativas (pra Aluguel). `deposits` = cauções de
 * todo contrato ainda não Devolvida (pra Caução, que pode ser cobrada
 * antes mesmo da assinatura — não dá pra exigir uma locação ativa nesse
 * caso). `lockedContext`, quando presente (aberto a partir do módulo
 * Caução), pré-preenche e trava tudo, deixando só valor/data editáveis —
 * é a mesma tabela/lógica de Recebimentos, só um atalho de preenchimento.
 */
export default function PaymentForm({ open, onClose, locations = [], vehicles = [], deposits = [], payment, onSaved, userId, lockedContext, pixImport }) {
  const [form, setForm] = useState(() => buildInitialForm(payment, lockedContext, pixImport))
  const [loading, setLoading] = useState(false)
  const [message, setMessage] = useState('')
  const [pixChecks, setPixChecks] = useState({ credited: false, notDuplicate: false })
  const [pixInfo, setPixInfo] = useState({ duplicates: { exact: null, possible: [] }, charge: null, loaded: false })

  useEffect(() => {
    if (open) {
      setForm(buildInitialForm(payment, lockedContext, pixImport))
      setMessage('')
      setPixChecks({ credited: false, notDuplicate: false })
    }
  }, [open, payment, lockedContext, pixImport])

  // Comprovante importado: confere duplicidade e acha a cobrança em aberto
  // da locação escolhida (muda quando o administrador troca a locação).
  const pixLocationId = form.location_id
  useEffect(() => {
    if (!open || !pixImport) return undefined
    let cancelled = false
    Promise.all([findPixDuplicates(pixImport.fields, pixLocationId || null), getNextOpenCharge(pixLocationId || null)]).then(([duplicates, charge]) => {
      if (!cancelled) setPixInfo({ duplicates, charge, loaded: true })
    })
    return () => {
      cancelled = true
    }
  }, [open, pixImport, pixLocationId])

  if (!open) {
    return null
  }

  const selectedLocation = locations.find((location) => location.id === form.location_id)
  const selectedVehicle = vehicles.find((vehicle) => vehicle.id === form.vehicle_id)
  // Só contrato com locação ativa recebe caução nova -- se já encerrou, o
  // único movimento que falta é a devolução (feita em Cauções), nunca um
  // recebimento novo.
  const availableDeposits = deposits.filter(
    (deposit) => deposit.status !== 'Devolvida' && deposit.contracts?.status === CONTRACT_STATUS.ATIVO,
  )
  // Pra Caução, `location_id` fica vazio de propósito (a locação pode nem
  // estar ativa ainda) -- o nome do locatário precisa vir do depósito
  // selecionado, não de `locations` (que só tem locações ativas).
  const selectedDeposit = deposits.find((deposit) => deposit.contract_id === form.contract_id)

  const handleReceiptTypeChange = (value) => {
    setForm((current) => ({
      ...buildInitialForm(null, null),
      receipt_type: value,
      payment_date: current.payment_date,
      payment_method: current.payment_method,
      // Comprovante importado: o valor e a referência vêm do Pix, não mudam com o tipo.
      ...(pixImport ? { amount: current.amount, provisional_receipt: current.provisional_receipt, notes: pixNote(null, pixImport) } : {}),
    }))
  }

  const handleSelectLocation = (locationId) => {
    const location = locations.find((item) => item.id === locationId)
    if (!location) {
      return
    }

    setForm((current) => ({
      ...current,
      location_id: location.id,
      contract_id: location.contract_id || '',
      tenant_id: location.tenant_id,
      vehicle_id: location.vehicle_id,
      periodicity: location.periodicity || 'weekly',
      // Com comprovante, vale o valor do Pix (pode ser parcial), não o do contrato.
      amount: pixImport ? current.amount : location.payment_amount || current.amount,
      notes: pixImport ? pixNote(location, pixImport) : `${location.vehicles?.plate || ''} - ${location.tenants?.full_name || ''}`,
    }))
  }

  const handleSelectDeposit = (contractId) => {
    // O <select> usa contract_id como value (cada caução é 1:1 com um
    // contrato) -- procurar por deposit.id aqui nunca batia com nada, e o
    // form ficava sem atualizar (o select controlado voltava sempre pro
    // placeholder, dando a impressão de que não deixava escolher).
    const deposit = deposits.find((item) => item.contract_id === contractId)
    if (!deposit) {
      return
    }

    const balance = Math.max(0, Number(deposit.total_amount || 0) - Number(deposit.received_amount || 0))

    setForm((current) => ({
      ...current,
      contract_id: deposit.contract_id,
      location_id: '',
      vehicle_id: deposit.vehicle_id,
      tenant_id: deposit.tenant_id,
      amount: pixImport ? current.amount : balance > 0 ? balance : current.amount,
      notes: pixImport
        ? pixNote({ vehicles: deposit.vehicles, tenants: deposit.tenants }, pixImport, ' (Caução)')
        : `${deposit.vehicles?.plate || ''} - ${deposit.tenants?.full_name || ''} (Caução)`,
    }))
  }

  const handleSubmit = async (event) => {
    event.preventDefault()
    setMessage('')

    if (pixImport) {
      if (pixInfo.duplicates.exact) {
        setMessage('Este Pix já foi lançado. Não é possível lançar de novo.')
        return
      }
      if (!pixChecks.credited) {
        setMessage('Confira no extrato do banco se o valor entrou e marque a confirmação.')
        return
      }
      if (pixInfo.duplicates.possible.length && !pixChecks.notDuplicate) {
        setMessage('Há um recebimento parecido já lançado. Confira e marque que este é um pagamento diferente.')
        return
      }
    }
    setLoading(true)

    const payload = {
      ...form,
      created_by: userId || 'system',
      location_id: form.location_id,
      rental_id: form.location_id || null,
      contract_id: form.contract_id || null,
      tenant_id: form.tenant_id || selectedLocation?.tenant_id || null,
      vehicle_id: form.vehicle_id,
      payment_date: form.payment_date || todayIso(),
      amount: form.amount,
      receipt_type: form.receipt_type,
      payment_method: form.payment_method,
      notes: form.notes,
      provisional_receipt: form.provisional_receipt,
      ...(pixImport
        ? {
            pix_transaction_id: pixImport.fields.transactionId,
            pix_payer_name: pixImport.fields.payer?.name,
            pix_payer_document: pixImport.fields.payer?.document,
            pix_payer_bank: pixImport.fields.payer?.institution,
            pix_transaction_at: pixTimestamp(pixImport.fields.date, pixImport.fields.time),
          }
        : {}),
    }

    const action = payment ? updatePayment(payment.id, payload) : createPaymentWithDestinationRules(payload)
    const { data, error } = await action

    if (error) {
      setMessage(error.message || 'Não foi possível salvar o recebimento.')
    } else {
      setMessage('Recebimento salvo com sucesso.')
      onSaved?.(data)
      onClose()
    }

    setLoading(false)
  }

  const isDeposit = form.receipt_type === RECEIPT_TYPE.DEPOSIT

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 px-4 py-6">
      <div className="max-h-[90vh] w-full max-w-3xl overflow-y-auto rounded-[32px] border border-white/10 bg-slate-950 p-6 shadow-2xl shadow-black/50">
        <div className="flex items-start justify-between gap-4">
          <div>
            <p className="text-sm uppercase tracking-[0.35em] text-amber-300/80">{payment ? 'Editar recebimento' : pixImport ? 'Comprovante Pix' : 'Novo recebimento'}</p>
            <h3 className="mt-3 text-2xl font-semibold text-white">{pixImport ? 'Conferir e confirmar' : 'Registrar recebimento'}</h3>
          </div>
          <button type="button" onClick={onClose} className="rounded-full border border-white/10 px-3 py-2 text-sm text-slate-300">Fechar</button>
        </div>

        {pixImport ? <PixSummary pixImport={pixImport} info={pixInfo} form={form} /> : null}

        <form onSubmit={handleSubmit} className="mt-8 grid gap-6 md:grid-cols-2">
          <label className="space-y-2 md:col-span-2">
            <span className="text-sm font-medium text-slate-300">Tipo de recebimento</span>
            <select
              value={form.receipt_type}
              onChange={(event) => handleReceiptTypeChange(event.target.value)}
              disabled={Boolean(lockedContext)}
              className="w-full rounded-2xl border border-white/10 bg-slate-900 px-4 py-3 text-sm text-white outline-none disabled:opacity-60"
            >
              <option value={RECEIPT_TYPE.RENT}>Aluguel</option>
              <option value={RECEIPT_TYPE.DEPOSIT}>Caução</option>
            </select>
          </label>

          {lockedContext ? (
            <div className="space-y-1 rounded-2xl border border-white/10 bg-slate-900/60 p-4 text-sm text-slate-300 md:col-span-2">
              <p><span className="text-slate-500">Veículo:</span> {lockedContext.vehicleLabel}</p>
              <p><span className="text-slate-500">Contrato:</span> {lockedContext.contractLabel}</p>
              <p><span className="text-slate-500">Locatário:</span> {lockedContext.tenantLabel}</p>
              <p><span className="text-slate-500">Saldo pendente da caução:</span> {lockedContext.balanceLabel}</p>
            </div>
          ) : isDeposit ? (
            <label className="space-y-2 md:col-span-2">
              <span className="text-sm font-medium text-slate-300">Contrato (Veículo → Locatário)</span>
              <select
                value={form.contract_id}
                onChange={(event) => handleSelectDeposit(event.target.value)}
                className="w-full rounded-2xl border border-white/10 bg-slate-900 px-4 py-3 text-sm text-white outline-none"
                required
              >
                <option value="">Selecione um contrato</option>
                {availableDeposits.map((deposit) => (
                  <option key={deposit.id} value={deposit.contract_id}>
                    {deposit.vehicles?.plate} — {deposit.tenants?.full_name} (saldo {formatCurrency(Math.max(0, Number(deposit.total_amount || 0) - Number(deposit.received_amount || 0)))})
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <>
              <label className="space-y-2">
                <span className="text-sm font-medium text-slate-300">Locação ativa</span>
                <select value={form.location_id} onChange={(event) => handleSelectLocation(event.target.value)} className="w-full rounded-2xl border border-white/10 bg-slate-900 px-4 py-3 text-sm text-white outline-none" required>
                  <option value="">Selecione uma locação</option>
                  {locations.map((location) => (
                    <option key={location.id} value={location.id}>{location.vehicles?.plate} — {location.tenants?.full_name}</option>
                  ))}
                </select>
              </label>

              <label className="space-y-2">
                <span className="text-sm font-medium text-slate-300">Periodicidade (do contrato)</span>
                <input value={PERIODICITY_LABELS[form.periodicity] || 'Semanal'} readOnly className="w-full rounded-2xl border border-white/10 bg-slate-900 px-4 py-3 text-sm text-slate-400 outline-none" />
              </label>
            </>
          )}

          {!lockedContext ? (
            <>
              <label className="space-y-2">
                <span className="text-sm font-medium text-slate-300">Veículo</span>
                <input value={selectedVehicle?.plate || ''} readOnly className="w-full rounded-2xl border border-white/10 bg-slate-900 px-4 py-3 text-sm text-white outline-none" />
              </label>

              <label className="space-y-2">
                <span className="text-sm font-medium text-slate-300">Locatário</span>
                <input value={(isDeposit ? selectedDeposit?.tenants?.full_name : selectedLocation?.tenants?.full_name) || ''} readOnly className="w-full rounded-2xl border border-white/10 bg-slate-900 px-4 py-3 text-sm text-white outline-none" />
              </label>
            </>
          ) : null}

          <label className="space-y-2">
            <span className="text-sm font-medium text-slate-300">Data recebida</span>
            <input
              type="date"
              value={form.payment_date}
              onChange={(event) => setForm((current) => ({ ...current, payment_date: event.target.value }))}
              className="w-full rounded-2xl border border-white/10 bg-slate-900 px-4 py-3 text-sm text-white outline-none"
              required
            />
          </label>

          <label className="space-y-2">
            <span className="text-sm font-medium text-slate-300">Valor</span>
            <input
              type="number"
              min="0"
              step="0.01"
              value={form.amount}
              onChange={(event) => setForm((current) => ({ ...current, amount: event.target.value }))}
              className="w-full rounded-2xl border border-white/10 bg-slate-900 px-4 py-3 text-sm text-white outline-none"
              required
            />
          </label>

          <label className="space-y-2">
            <span className="text-sm font-medium text-slate-300">Forma de pagamento</span>
            <select
              value={form.payment_method}
              onChange={(event) => setForm((current) => ({ ...current, payment_method: event.target.value }))}
              className="w-full rounded-2xl border border-white/10 bg-slate-900 px-4 py-3 text-sm text-white outline-none"
            >
              <option value="PIX">PIX</option>
              <option value="Dinheiro">Dinheiro</option>
              <option value="Transferência">Transferência</option>
              <option value="Cartão">Cartão</option>
            </select>
          </label>

          <label className="space-y-2 md:col-span-2">
            <span className="text-sm font-medium text-slate-300">Observação</span>
            <textarea value={form.notes} onChange={(event) => setForm((current) => ({ ...current, notes: event.target.value }))} rows="4" className="w-full rounded-2xl border border-white/10 bg-slate-900 px-4 py-3 text-sm text-white outline-none" />
          </label>

          <label className="space-y-2 md:col-span-2">
            <span className="text-sm font-medium text-slate-300">Comprovante provisório</span>
            <input value={form.provisional_receipt} onChange={(event) => setForm((current) => ({ ...current, provisional_receipt: event.target.value }))} placeholder="Link ou referência provisória" className="w-full rounded-2xl border border-white/10 bg-slate-900 px-4 py-3 text-sm text-white outline-none" />
          </label>

          {pixImport ? (
            <div className="space-y-3 rounded-2xl border border-white/10 bg-slate-900/60 p-4 text-sm text-slate-200 md:col-span-2">
              <label className="flex items-start gap-3">
                <input type="checkbox" className="mt-1 h-4 w-4" checked={pixChecks.credited} onChange={(event) => setPixChecks((current) => ({ ...current, credited: event.target.checked }))} />
                <span>Conferi no extrato do banco que este valor entrou na conta. <span className="text-slate-400">(O comprovante sozinho não confirma o recebimento.)</span></span>
              </label>
              {pixInfo.duplicates.possible.length ? (
                <label className="flex items-start gap-3">
                  <input type="checkbox" className="mt-1 h-4 w-4" checked={pixChecks.notDuplicate} onChange={(event) => setPixChecks((current) => ({ ...current, notDuplicate: event.target.checked }))} />
                  <span>Conferi: este é um pagamento diferente do recebimento parecido já lançado.</span>
                </label>
              ) : null}
            </div>
          ) : null}

          {message ? <p className="md:col-span-2 rounded-2xl border border-amber-300/20 bg-amber-300/10 px-4 py-3 text-sm text-amber-100">{message}</p> : null}

          <div className="md:col-span-2 flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
            <button type="button" onClick={onClose} className="rounded-2xl border border-white/10 bg-slate-900 px-4 py-3 text-sm text-slate-200">Cancelar</button>
            <button type="submit" disabled={loading || Boolean(pixImport && pixInfo.duplicates.exact)} className="rounded-2xl border border-amber-300/20 bg-amber-300/15 px-4 py-3 text-sm font-semibold text-amber-200 disabled:opacity-50">
              {loading ? 'Salvando…' : pixImport ? 'Confirmar recebimento' : 'Salvar recebimento'}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}

const notRead = 'Não identificado'
const show = (value) => value || notRead
const brTime = (time) => (time ? time.slice(0, 5) : '')

function Notice({ tone, children }) {
  const tones = {
    ok: 'border-emerald-400/20 bg-emerald-400/10 text-emerald-100',
    warn: 'border-amber-300/25 bg-amber-300/10 text-amber-100',
    error: 'border-rose-400/30 bg-rose-500/10 text-rose-100',
  }
  return <p className={`rounded-2xl border px-4 py-3 text-sm ${tones[tone]}`}>{children}</p>
}

/** O que foi lido do comprovante + avisos (locatário, recebedor, duplicidade, cobrança). */
function PixSummary({ pixImport, info, form }) {
  const { fields, match, suggestion, receiverStatus } = pixImport
  const amount = Number(form.amount || 0)
  const charge = form.receipt_type === RECEIPT_TYPE.RENT ? info.charge : null
  const rows = [
    ['Pagador', fields.payer?.name ? `${fields.payer.name}${fields.payer.document ? ` (${fields.payer.document})` : ''}` : notRead],
    ['Banco de origem', show(fields.payer?.institution)],
    ['Recebedor', fields.receiver?.name ? `${fields.receiver.name}${fields.receiver.document ? ` (${fields.receiver.document})` : ''}` : notRead],
    ['Banco de destino', show(fields.receiver?.institution)],
    ['Valor', fields.amount ? formatCurrency(fields.amount) : notRead],
    ['Data e hora', fields.date ? `${formatDate(fields.date)} ${brTime(fields.time)}`.trim() : notRead],
    ['Identificador da transação', show(fields.transactionId)],
  ]

  return (
    <div className="mt-6 space-y-3">
      <div className="rounded-2xl border border-white/10 bg-slate-900/60 p-4">
        <p className="text-xs font-semibold uppercase tracking-[0.25em] text-slate-400">Lido do comprovante</p>
        <dl className="mt-3 grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
          {rows.map(([label, value]) => (
            <div key={label} className="min-w-0">
              <dt className="text-xs text-slate-500">{label}</dt>
              <dd className={`break-words ${value === notRead ? 'text-slate-500 italic' : 'text-white'}`}>{value}</dd>
            </div>
          ))}
        </dl>
      </div>

      {!fields.isPix ? <Notice tone="warn">Este documento não parece ser um comprovante Pix. Confira antes de lançar.</Notice> : null}
      {info.duplicates.exact ? (
        <Notice tone="error">
          Este Pix já foi lançado em {formatDate(info.duplicates.exact.payment_date)} ({formatCurrency(info.duplicates.exact.amount)}). Não é possível lançar de novo.
        </Notice>
      ) : null}
      {!info.duplicates.exact && info.duplicates.possible.length ? (
        <Notice tone="warn">
          Possível duplicidade: já existe recebimento de {formatCurrency(info.duplicates.possible[0].amount)} em {formatDate(info.duplicates.possible[0].payment_date)}
          {info.duplicates.possible[0].pix_payer_name ? ` (Pix de ${info.duplicates.possible[0].pix_payer_name})` : ''}. Confira antes de confirmar.
        </Notice>
      ) : null}
      {receiverStatus === 'mismatch' ? (
        <Notice tone="warn">
          Atenção: o recebedor deste Pix ({fields.receiver?.name}) não está entre os nomes cadastrados em Configurações. Confira se é mesmo um pagamento à locadora.
        </Notice>
      ) : null}
      <Notice tone={match.status === 'matched' ? 'ok' : 'warn'}>
        {match.reason}
        {match.status === 'ambiguous' ? ` Possíveis: ${match.candidates.map((item) => `${item.vehicles?.plate} — ${item.tenants?.full_name}`).join('; ')}.` : ''}
      </Notice>
      {suggestion?.reason ? <Notice tone="ok">Tipo sugerido: Caução. {suggestion.reason}</Notice> : null}
      {charge ? (
        <Notice tone={Math.abs(amount - Number(charge.amount)) < 0.01 ? 'ok' : 'warn'}>
          Cobrança em aberto: parcela {charge.sequence_number}, vencimento {formatDate(charge.due_date)}, {formatCurrency(charge.amount)}.
          {amount && amount < Number(charge.amount) - 0.009 ? ` O Pix é menor (diferença de ${formatCurrency(Number(charge.amount) - amount)}): confira se é pagamento parcial.` : ''}
          {amount > Number(charge.amount) + 0.009 ? ` O Pix é maior que a parcela (diferença de ${formatCurrency(amount - Number(charge.amount))}).` : ''}
        </Notice>
      ) : null}
    </div>
  )
}
