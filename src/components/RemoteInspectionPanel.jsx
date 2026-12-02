import { useEffect, useState } from 'react'
import { CheckCircle2, Copy, Link2, RefreshCw, Send, XCircle } from 'lucide-react'
import {
  createInspectionLink,
  getActiveInspectionLink,
  getTenantPhone,
  markInspectionLinkSent,
  revokeInspectionLink,
} from '../services/inspectionsService.js'
import { buildRemoteLinkUrl, buildRemoteWhatsAppMessage } from '../lib/remoteInspection.js'
import { buildWhatsAppLink } from '../lib/format.js'

const buttonClass = 'inline-flex min-h-11 items-center justify-center gap-2 rounded-2xl border border-white/10 bg-slate-900 px-3 py-2 text-sm text-slate-200 transition hover:bg-white/5 disabled:opacity-50'
const brDateTime = (iso) => (iso ? new Date(iso).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) : '—')

/**
 * Vistoria remota (feita pelo locatário pelo link): gerar/copiar/enviar o
 * link, confirmar o envio, revogar e acompanhar o recebimento.
 */
export default function RemoteInspectionPanel({ inspection, company, photoCount, requiredPhotos = 12, onUpdated, onReload }) {
  const [link, setLink] = useState(undefined)
  const [phone, setPhone] = useState(null)
  const [busy, setBusy] = useState('')
  const [note, setNote] = useState('')
  const submitted = Boolean(inspection.remote_submitted_at)

  useEffect(() => {
    let cancelled = false
    Promise.all([getActiveInspectionLink(inspection.id), getTenantPhone(inspection.tenant_id)]).then(([active, tenantPhone]) => {
      if (cancelled) return
      setLink(active)
      setPhone(tenantPhone)
    })
    return () => {
      cancelled = true
    }
  }, [inspection.id, inspection.tenant_id])

  const url = link ? buildRemoteLinkUrl(window.location.origin, link.token) : ''
  const message = link
    ? buildRemoteWhatsAppMessage({ tenantName: inspection.tenant_name, model: inspection.vehicle_model, plate: inspection.plate, link: url, company })
    : ''
  const whatsapp = link ? buildWhatsAppLink(phone, message) : null

  const regenerate = async () => {
    setBusy('new')
    const { data, error } = await createInspectionLink(inspection.id)
    setBusy('')
    if (error || !data) {
      setNote(error?.message || 'Não foi possível gerar o link.')
      return
    }
    setLink(data)
    onUpdated({ link_sent_at: null })
    setNote('Link novo gerado (vale 1 dia). O anterior deixou de funcionar.')
  }

  const revoke = async () => {
    setBusy('revoke')
    const { error } = await revokeInspectionLink(inspection.id)
    setBusy('')
    if (error) {
      setNote(error.message || 'Não foi possível cancelar o link.')
      return
    }
    setLink(null)
    onUpdated({ link_sent_at: null })
    setNote('Link cancelado. O locatário não consegue mais usá-lo.')
  }

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url)
      setNote('Link copiado. Cole na conversa do WhatsApp com o locatário.')
    } catch {
      setNote('Não foi possível copiar automaticamente: selecione o link acima e copie.')
    }
  }

  const markSent = async () => {
    setBusy('sent')
    const { data, error } = await markInspectionLinkSent(inspection.id)
    setBusy('')
    if (error || !data) {
      setNote(error?.message || 'Não foi possível registrar o envio.')
      return
    }
    onUpdated({ link_sent_at: data.link_sent_at })
    setNote('Envio registrado. Situação: aguardando vistoria do locatário.')
  }

  if (submitted) {
    return (
      <div className="rounded-[28px] border border-emerald-400/20 bg-emerald-500/10 p-5 text-sm text-emerald-100">
        <p className="flex items-center gap-2 font-semibold"><CheckCircle2 size={17} /> Vistoria remota recebida em {brDateTime(inspection.remote_submitted_at)}</p>
        <p className="mt-2 text-emerald-100/80">
          Fotografias tiradas pelo locatário pela câmera do celular, pelo link. Data e hora de recebimento registradas; localização só quando o locatário autorizou.
          Confira a quilometragem e as fotos abaixo e siga com o material para o ChatGPT, como de costume.
        </p>
      </div>
    )
  }

  return (
    <div className="space-y-4 rounded-[28px] border border-sky-400/20 bg-sky-500/5 p-5">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <p className="text-xs uppercase tracking-[0.3em] text-sky-300/80">Vistoria remota · pelo locatário</p>
          <p className="mt-1 text-sm font-semibold text-white">
            {inspection.link_sent_at ? `Link enviado em ${brDateTime(inspection.link_sent_at)} — aguardando vistoria do locatário` : 'Aguardando envio do link'}
          </p>
          <p className="mt-1 text-xs text-slate-400">Registros fotográficos recebidos até agora: {photoCount} de {requiredPhotos}.</p>
        </div>
        <button type="button" className={buttonClass} onClick={onReload}><RefreshCw size={15} /> Atualizar</button>
      </div>

      {link === undefined ? <p className="text-sm text-slate-400">Carregando link…</p> : null}

      {link ? (
        <>
          <div className="space-y-1">
            <input readOnly value={url} onFocus={(event) => event.target.select()} className="w-full rounded-2xl border border-white/10 bg-slate-900 px-4 py-3 text-xs text-slate-200" />
            <p className="text-xs text-slate-500">Válido até {brDateTime(link.expires_at)}. Só funciona para esta vistoria.</p>
          </div>
          <div className="flex flex-wrap gap-2">
            {whatsapp ? (
              <a href={whatsapp} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center justify-center gap-2 rounded-2xl border border-emerald-400/30 bg-emerald-500/15 px-3 py-2 text-sm font-semibold text-emerald-100">
                <Send size={15} /> Abrir WhatsApp com a mensagem
              </a>
            ) : null}
            <button type="button" className={buttonClass} onClick={copy}><Copy size={15} /> Copiar link</button>
            {!inspection.link_sent_at ? (
              <button type="button" className={buttonClass} disabled={busy === 'sent'} onClick={markSent}><CheckCircle2 size={15} /> Marquei como enviado</button>
            ) : null}
            <button type="button" className={buttonClass} disabled={busy === 'new'} onClick={regenerate}><Link2 size={15} /> Gerar novo link</button>
            <button type="button" className={`${buttonClass} text-rose-200`} disabled={busy === 'revoke'} onClick={revoke}><XCircle size={15} /> Cancelar link</button>
          </div>
          {!phone ? <p className="text-xs text-amber-200/80">Locatário sem telefone válido no cadastro: use “Copiar link” e cole no WhatsApp.</p> : null}
          <p className="text-xs text-slate-500">Abrir o WhatsApp não confirma o envio: depois de mandar a mensagem, clique em “Marquei como enviado”.</p>
        </>
      ) : null}

      {link === null ? (
        <div className="space-y-2">
          <p className="text-sm text-amber-100">Não há link válido (expirou ou foi cancelado).</p>
          <button type="button" className={buttonClass} disabled={busy === 'new'} onClick={regenerate}><Link2 size={15} /> Gerar novo link</button>
        </div>
      ) : null}

      {note ? <p className="text-xs text-sky-100">{note}</p> : null}
    </div>
  )
}
