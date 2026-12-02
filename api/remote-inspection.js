import { randomUUID } from 'node:crypto'
import { createClient } from '@supabase/supabase-js'
import { LINK_PROBLEM_MESSAGE, evaluateLink, isValidTokenFormat } from '../src/lib/remoteInspection.js'
import { applyMissingDeclaration, companyOrDefault, missingAccessories, missingSlots, requiredPhotosOf } from '../src/lib/inspectionRules.js'

const BUCKET = 'documents'
const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp']
const MAX_KM = 2000000
const DEFAULT_FROM = 'NB Prime Rent <onboarding@resend.dev>'

const pad = (n) => String(n).padStart(2, '0')
const send = (res, status, body) => res.status(status).json(body)

function cleanCapturedAt(value) {
  const text = String(value || '')
  return /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/.test(text) ? text : null
}
function cleanCoord(value, limit) {
  const number = Number(value)
  return value !== null && value !== undefined && value !== '' && Number.isFinite(number) && Math.abs(number) <= limit ? number : null
}

/**
 * Página pública da vistoria remota. O locatário não tem login: cada
 * chamada traz o identificador do link e o SERVIDOR confere tudo (existe,
 * não expirou, não foi revogado nem usado, vistoria aberta, locação ativa)
 * antes de ler ou gravar qualquer coisa -- e só daquela vistoria.
 * Fotos sobem direto pro Storage privado com autorização de uso único
 * (createSignedUploadUrl), sem passar por aqui.
 */
export default async function handler(req, res) {
  if (req.method !== 'POST') return send(res, 405, { error: 'Método não permitido.' })
  if (!process.env.SUPABASE_SERVICE_ROLE_KEY || !process.env.VITE_SUPABASE_URL) {
    return send(res, 503, { error: 'Servidor não configurado.' })
  }

  const { action, token } = req.body || {}
  if (!isValidTokenFormat(token)) {
    return send(res, 404, { reason: 'not_found', error: LINK_PROBLEM_MESSAGE.not_found })
  }

  const admin = createClient(process.env.VITE_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY)
  const { data: link } = await admin.from('vehicle_inspection_links').select('*').eq('token', token).maybeSingle()
  const { data: inspection } = link
    ? await admin.from('vehicle_inspections').select('*').eq('id', link.inspection_id).maybeSingle()
    : { data: null }
  const { data: rental } = inspection?.rental_id
    ? await admin.from('rentals').select('status').eq('id', inspection.rental_id).maybeSingle()
    : { data: null }

  const verdict = evaluateLink({ link, inspection, rentalStatus: rental?.status, now: new Date() })
  if (!verdict.ok) {
    return send(res, 410, { reason: verdict.reason, error: LINK_PROBLEM_MESSAGE[verdict.reason] })
  }

  // 12 registros nas vistorias novas; as antigas (10) continuam com 10.
  const required = requiredPhotosOf(inspection)

  const photosOf = async () => {
    const { data } = await admin.from('vehicle_inspection_photos').select('id, slot, storage_path, uploaded_at').eq('inspection_id', inspection.id)
    return data ?? []
  }

  try {
    if (action === 'load') {
      await admin.from('vehicle_inspection_links').update({ last_access_at: new Date().toISOString() }).eq('id', link.id)
      const { data: settings } = await admin.from('company_settings').select('company_trade_name, company_name').maybeSingle()
      const photos = await Promise.all(
        (await photosOf()).map(async (photo) => {
          const { data } = await admin.storage.from(BUCKET).createSignedUrl(photo.storage_path, 3600)
          return { slot: photo.slot, url: data?.signedUrl || null }
        }),
      )
      return send(res, 200, {
        company: companyOrDefault(settings?.company_trade_name || settings?.company_name),
        tenantName: inspection.tenant_name || '',
        model: inspection.vehicle_model || '',
        plate: inspection.plate || '',
        date: inspection.scheduled_date || inspection.inspection_date,
        km: inspection.km,
        observations: inspection.observations || '',
        expiresAt: link.expires_at,
        photos,
        requiredPhotos: required,
        accessoriesMissing: missingAccessories(inspection),
      })
    }

    if (action === 'set-missing') {
      const note = req.body.note === null || req.body.note === undefined ? null : req.body.note
      const result = applyMissingDeclaration(inspection, req.body.slot, note)
      if (result.error) return send(res, 400, { error: result.error })
      if (note !== null && (await photosOf()).some((photo) => photo.slot === Number(req.body.slot))) {
        return send(res, 400, { error: 'Já existe foto neste registro. Remova a foto antes de declarar o item ausente.' })
      }
      await admin.from('vehicle_inspections').update({ accessories_missing: result.map, updated_at: new Date().toISOString() }).eq('id', inspection.id)
      return send(res, 200, { ok: true, accessoriesMissing: result.map })
    }

    if (action === 'save') {
      const km = Number(req.body.km)
      if (!Number.isInteger(km) || km <= 0 || km > MAX_KM) {
        return send(res, 400, { error: 'Informe a quilometragem atual (somente números).' })
      }
      if (inspection.previous_km && km < inspection.previous_km && !req.body.confirmLowerKm) {
        return send(res, 409, { reason: 'km_lower', previousKm: inspection.previous_km, error: 'A quilometragem informada é menor que a da vistoria anterior.' })
      }
      const observations = String(req.body.observations ?? inspection.observations ?? '').slice(0, 2000).trim() || null
      await admin
        .from('vehicle_inspections')
        .update({ km, observations, photo_source: 'locatario', updated_at: new Date().toISOString() })
        .eq('id', inspection.id)
      return send(res, 200, { ok: true })
    }

    if (action === 'upload-url') {
      const slot = Number(req.body.slot)
      if (!Number.isInteger(slot) || slot < 1 || slot > required) return send(res, 400, { error: 'Foto inválida.' })
      if (!IMAGE_TYPES.includes(req.body.contentType)) return send(res, 400, { error: 'Formato de foto não aceito.' })
      const path = `inspections/${inspection.id}/remoto-${pad(slot)}-${randomUUID()}.jpg`
      const { data, error } = await admin.storage.from(BUCKET).createSignedUploadUrl(path)
      if (error || !data) return send(res, 500, { error: 'Não foi possível preparar o envio da foto.' })
      return send(res, 200, { path: data.path || path, uploadToken: data.token })
    }

    if (action === 'register-photo') {
      const slot = Number(req.body.slot)
      const path = String(req.body.path || '')
      const prefix = `inspections/${inspection.id}/remoto-${pad(slot)}-`
      if (!Number.isInteger(slot) || slot < 1 || slot > required || !path.startsWith(prefix) || path.includes('..')) {
        return send(res, 400, { error: 'Foto inválida.' })
      }
      const fileName = path.slice(`inspections/${inspection.id}/`.length)
      const { data: listed } = await admin.storage.from(BUCKET).list(`inspections/${inspection.id}`, { search: fileName })
      const stored = (listed ?? []).find((item) => item.name === fileName)
      if (!stored) return send(res, 400, { error: 'A foto não chegou ao servidor. Tente de novo.' })

      const existing = (await photosOf()).filter((photo) => photo.slot === slot)
      if (existing.length) {
        await admin.from('vehicle_inspection_photos').delete().in('id', existing.map((photo) => photo.id))
        await admin.storage.from(BUCKET).remove(existing.map((photo) => photo.storage_path).filter((item) => item !== path))
      }
      const { error } = await admin.from('vehicle_inspection_photos').insert({
        inspection_id: inspection.id,
        slot,
        storage_path: path,
        mime_type: 'image/jpeg',
        file_size_bytes: stored.metadata?.size ?? null,
        original_filename: `foto-${pad(slot)}-locatario.jpg`,
        captured_at: cleanCapturedAt(req.body.capturedAt),
        gps_lat: cleanCoord(req.body.gpsLat, 90),
        gps_lng: cleanCoord(req.body.gpsLng, 180),
      })
      if (error) {
        await admin.storage.from(BUCKET).remove([path])
        return send(res, 500, { error: 'Não foi possível registrar a foto. Tente de novo.' })
      }
      // Subiu a foto de um acessório antes declarado ausente: a declaração perde o sentido.
      if (missingAccessories(inspection)[slot]) {
        const cleared = applyMissingDeclaration(inspection, slot, null)
        if (cleared.map) await admin.from('vehicle_inspections').update({ accessories_missing: cleared.map }).eq('id', inspection.id)
      }
      return send(res, 200, { ok: true })
    }

    if (action === 'submit') {
      const photos = await photosOf()
      const pending = missingSlots({ inspection, photoSlots: photos.map((photo) => photo.slot) })
      if (!inspection.km || inspection.km <= 0) return send(res, 400, { error: 'Informe a quilometragem antes de enviar.' })
      if (pending.length > 0) return send(res, 400, { error: `Faltam ${pending.length} registro(s) fotográfico(s) (acessório ausente precisa de observação).` })

      const now = new Date().toISOString()
      // Envio único: só marca se o link ainda não foi usado (corrida entre dois cliques).
      const { data: used } = await admin.from('vehicle_inspection_links').update({ used_at: now }).eq('id', link.id).is('used_at', null).select('id')
      if (!used?.length) return send(res, 410, { reason: 'submitted', error: LINK_PROBLEM_MESSAGE.submitted })
      await admin.from('vehicle_inspections').update({ remote_submitted_at: now, photo_source: 'locatario', updated_at: now }).eq('id', inspection.id)

      await notifyAdmin(admin, inspection, req).catch(() => {})
      return send(res, 200, { ok: true })
    }

    return send(res, 400, { error: 'Ação inválida.' })
  } catch (error) {
    console.error('Falha na vistoria remota:', error.message)
    return send(res, 500, { error: 'Falha inesperada. Tente de novo em instantes.' })
  }
}

/** Aviso por e-mail (melhor esforço): vistoria recebida, aguardando análise. */
async function notifyAdmin(admin, inspection, req) {
  const key = process.env.RESEND_API_KEY
  const { data: settings } = await admin.from('company_settings').select('inspection_archive_email').maybeSingle()
  const to = (settings?.inspection_archive_email || process.env.CONTACT_TO_EMAIL || '').trim()
  if (!key || !to) return
  const host = req.headers['x-forwarded-host'] || req.headers.host
  const url = host ? `https://${host}/#/vistorias/${inspection.id}` : ''
  await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', 'Idempotency-Key': `remote-inspection-${inspection.id}` },
    body: JSON.stringify({
      from: process.env.CONTACT_FROM_EMAIL || DEFAULT_FROM,
      to: [to],
      subject: `NB PRIME RENT | VISTORIA RECEBIDA | ${inspection.plate || ''}`,
      text: [
        'O locatário enviou a vistoria pelo link.',
        '',
        `Veículo: ${inspection.vehicle_model || ''}`,
        `Placa: ${inspection.plate || ''}`,
        `Locatário: ${inspection.tenant_name || ''}`,
        '',
        'A vistoria está aguardando análise no sistema.',
        url,
      ].join('\n'),
    }),
  })
}
