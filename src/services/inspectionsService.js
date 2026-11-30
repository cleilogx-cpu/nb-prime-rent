import { supabase } from '../lib/supabaseClient.js'
import { todayLocalISO } from '../lib/chargeDue.js'
import { readExifMetadata } from '../lib/exif.js'
import {
  ARCHIVE_STATUS,
  DEFAULT_INSPECTION_INTERVAL_DAYS,
  INSPECTION_STATUS,
  REVIEW_LEVEL,
  SCHEDULE_STATUS,
  computeReviewStatus,
  inspectionReportFileName,
} from '../lib/inspectionRules.js'
import { getCompanySettings } from './settingsService.js'
import {
  LINK_VALIDITY_HOURS,
  REMOTE_STATUS,
  computeRemoteSchedule,
  generateLinkToken,
  scheduledDates,
} from '../lib/remoteInspection.js'

const TABLE = 'vehicle_inspections'
const PHOTOS = 'vehicle_inspection_photos'
const BUCKET = 'documents'

const PHOTO_TYPES = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp']
const MAX_PHOTO_DIMENSION = 2400 // px: compressão moderada, preserva sulcos e detalhes de avarias
const PHOTO_QUALITY = 0.9
const RECOMPRESS_ABOVE_BYTES = 2.5 * 1024 * 1024
const MAX_REPORT_BYTES = 45 * 1024 * 1024

async function currentUser() {
  const { data } = await supabase.auth.getUser()
  return data?.user ?? null
}

/**
 * Visão geral da tela Vistorias e do Dashboard: um item por veículo, com a
 * locação ativa (se houver), a última vistoria concluída, a vistoria em
 * andamento, a situação da agenda semanal e da revisão. Busca só colunas
 * leves -- nenhuma foto ou PDF é carregado aqui.
 */
export async function listInspectionOverview() {
  const [vehiclesResult, rentalsResult, inspectionsResult, settingsResult] = await Promise.all([
    supabase.from('vehicles').select('*').order('plate'),
    supabase
      .from('rentals')
      .select('id, vehicle_id, start_date, status, tenant_id, contract_id, tenants(full_name, phone), contracts(contract_number)')
      .eq('status', 'Ativa'),
    supabase
      .from(TABLE)
      .select('id, vehicle_id, status, inspection_date, km, concluded_at, report_path, report_filename, archive_status, archive_error, report_deleted_at, exported_at, mode, scheduled_date, link_sent_at, remote_submitted_at')
      .order('inspection_date', { ascending: false })
      .order('created_at', { ascending: false }),
    getCompanySettings(),
  ])

  const error = vehiclesResult.error || rentalsResult.error || inspectionsResult.error
  if (error) {
    return { data: [], intervalDays: DEFAULT_INSPECTION_INTERVAL_DAYS, error }
  }

  const intervalDays = Number(settingsResult.data?.inspection_interval_days) || DEFAULT_INSPECTION_INTERVAL_DAYS
  const settings = settingsResult.data || {}
  const today = todayLocalISO()
  const inspections = inspectionsResult.data ?? []

  const rows = (vehiclesResult.data ?? []).map((vehicle) => {
    const rental = (rentalsResult.data ?? []).find((item) => item.vehicle_id === vehicle.id) || null
    const own = inspections.filter((item) => item.vehicle_id === vehicle.id)
    const concluded = own.filter((item) => item.status === INSPECTION_STATUS.DONE)
    const lastConcluded = concluded.sort((a, b) => String(b.concluded_at).localeCompare(String(a.concluded_at)))[0] || null
    const openInspection = own.find((item) => item.status !== INSPECTION_STATUS.DONE) || null
    const currentReport = concluded.find((item) => item.archive_status === ARCHIVE_STATUS.CURRENT && item.report_path) || null
    const archivePending = own.filter((item) => [ARCHIVE_STATUS.PENDING, ARCHIVE_STATUS.FAILED].includes(item.archive_status))
    const lastKm = lastConcluded?.km ?? null
    // Agenda (Configurações -> Vistorias): só veículos com locação ativa e
    // nunca antes da data de implantação.
    const dates = rental
      ? scheduledDates({
          frequency: settings.inspection_frequency,
          reference: settings.inspection_reference,
          weekday: settings.inspection_weekday,
          startDate: settings.inspection_schedule_start,
          rentalStartDate: rental.start_date,
          today,
        })
      : null
    const schedule = rental ? { ...computeRemoteSchedule({ schedule: dates, inspections: own, today }), scheduled: dates } : null
    const review = computeReviewStatus(vehicle, Math.max(Number(vehicle.current_km || 0), Number(lastKm || 0)) || null)

    return { vehicle, rental, lastConcluded, openInspection, currentReport, archivePending, schedule, review, lastKm, count: own.length }
  })

  return { data: rows, intervalDays, error: null }
}

/**
 * Pendências de vistoria/revisão pro Dashboard: vistoria de hoje, atrasada,
 * aguardando relatório, arquivamento com falha e revisão próxima/vencida.
 */
export function buildInspectionPendencies(rows) {
  const items = []
  ;(rows ?? []).forEach((row) => {
    const name = `${row.vehicle.plate} — ${row.vehicle.model || ''}`.trim()
    const messages = []

    let scheduleStatus = null
    if (row.schedule) {
      const due = row.schedule.dueDate ? row.schedule.dueDate.split('-').reverse().join('/') : ''
      if (row.schedule.status === REMOTE_STATUS.AWAITING_LINK) messages.push(`Vistoria prevista para ${due}: aguardando envio do link.`)
      if (row.schedule.status === REMOTE_STATUS.AWAITING_TENANT) messages.push(`Vistoria prevista para ${due}: aguardando vistoria do locatário.`)
      if (row.schedule.status === REMOTE_STATUS.LATE) messages.push(`Vistoria prevista para ${due}: atrasada há ${row.schedule.daysLate} dia${row.schedule.daysLate === 1 ? '' : 's'}.`)
      if (row.schedule.status === REMOTE_STATUS.RECEIVED) messages.push('Vistoria recebida do locatário — aguardando análise.')
      if (row.schedule.status === SCHEDULE_STATUS.AWAITING_REPORT) messages.push('Aguardando importação do relatório do ChatGPT.')
      if (row.schedule.status !== 'em_dia') scheduleStatus = row.schedule
    }
    if (row.archivePending.length > 0) {
      messages.push('Arquivamento por e-mail do relatório anterior pendente.')
    }
    if (row.review.level === REVIEW_LEVEL.SCHEDULE || row.review.level === REVIEW_LEVEL.OVERDUE) {
      const kmText = row.review.currentKm !== null ? `Quilometragem: ${Number(row.review.currentKm).toLocaleString('pt-BR')} km. ` : ''
      messages.push(
        row.review.level === REVIEW_LEVEL.OVERDUE
          ? `${kmText}Revisão de ${Number(row.review.nextKm).toLocaleString('pt-BR')} km vencida.`
          : `${kmText}Agendar com prioridade a revisão de ${Number(row.review.nextKm).toLocaleString('pt-BR')} km.`,
      )
    }

    if (messages.length > 0) {
      items.push({
        vehicleId: row.vehicle.id,
        inspectionId: row.openInspection?.id || null,
        name,
        messages,
        plate: row.vehicle.plate,
        model: row.vehicle.model,
        tenantName: row.rental?.tenants?.full_name || null,
        phone: row.rental?.tenants?.phone || null,
        schedule: scheduleStatus,
      })
    }
  })
  return items
}

export async function getInspection(id) {
  const { data, error } = await supabase
    .from(TABLE)
    .select('*, vehicles(*), vehicle_inspection_photos(*)')
    .eq('id', id)
    .maybeSingle()

  return { data, error }
}

export async function listVehicleInspections(vehicleId) {
  const { data, error } = await supabase
    .from(TABLE)
    .select('*')
    .eq('vehicle_id', vehicleId)
    .order('inspection_date', { ascending: false })
    .order('created_at', { ascending: false })

  return { data: data ?? [], error }
}

/**
 * Abre uma nova vistoria (rascunho) pro veículo. Locatário, contrato e
 * placa vêm dos cadastros existentes e ficam gravados também como texto,
 * pra o histórico continuar correto depois de uma troca de locatário.
 */
export async function createInspection(row, { mode = 'presencial', scheduledDate = null } = {}) {
  const user = await currentUser()
  const { data: previous } = await supabase
    .from(TABLE)
    .select('id, km, inspection_date')
    .eq('vehicle_id', row.vehicle.id)
    .eq('status', INSPECTION_STATUS.DONE)
    .order('concluded_at', { ascending: false })
    .limit(1)
    .maybeSingle()

  const { data, error } = await supabase
    .from(TABLE)
    .insert({
      vehicle_id: row.vehicle.id,
      rental_id: row.rental?.id ?? null,
      contract_id: row.rental?.contract_id ?? null,
      tenant_id: row.rental?.tenant_id ?? null,
      plate: row.vehicle.plate,
      vehicle_model: row.vehicle.model,
      tenant_name: row.rental?.tenants?.full_name ?? null,
      contract_number: row.rental?.contracts?.contract_number ?? null,
      inspection_date: todayLocalISO(),
      previous_inspection_id: previous?.id ?? null,
      previous_km: previous?.km ?? null,
      previous_date: previous?.inspection_date ?? null,
      photo_source: mode === 'remota' ? 'locatario' : 'presencial',
      mode,
      scheduled_date: scheduledDate,
      status: INSPECTION_STATUS.DRAFT,
      created_by: user?.id ?? null,
      created_by_email: user?.email ?? null,
    })
    .select('*')
    .single()

  return { data, error }
}

export async function updateInspection(id, patch) {
  const { data, error } = await supabase
    .from(TABLE)
    .update({ ...patch, updated_at: new Date().toISOString() })
    .eq('id', id)
    .neq('status', INSPECTION_STATUS.DONE)
    .select('*')
    .single()

  return { data, error }
}

/** Descarta uma vistoria ainda em rascunho (e as fotos dela). */
export async function discardDraftInspection(inspection) {
  const paths = (inspection.vehicle_inspection_photos ?? []).map((photo) => photo.storage_path)
  if (paths.length) {
    await supabase.storage.from(BUCKET).remove(paths)
  }
  const { error } = await supabase.from(TABLE).delete().eq('id', inspection.id).eq('status', INSPECTION_STATUS.DRAFT)
  return { error }
}

export async function prepareImage(file) {
  const buffer = await file.arrayBuffer()
  const metadata = file.type === 'image/jpeg' || file.type === 'image/jpg' ? readExifMetadata(buffer) : { capturedAt: null, gpsLat: null, gpsLng: null }

  // Foto pequena o suficiente vai como está (preserva tudo, inclusive EXIF).
  // Só redimensiona/recomprime foto grande -- com qualidade alta, sem
  // apagar carimbos de data/hora/local, que estão na própria imagem.
  let bitmap
  try {
    bitmap = await createImageBitmap(file)
  } catch {
    return { file, metadata }
  }
  const largest = Math.max(bitmap.width, bitmap.height)
  if (file.size <= RECOMPRESS_ABOVE_BYTES && largest <= MAX_PHOTO_DIMENSION && file.type !== 'image/webp') {
    bitmap.close?.()
    return { file, metadata }
  }

  const scale = Math.min(1, MAX_PHOTO_DIMENSION / largest)
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(bitmap.width * scale)
  canvas.height = Math.round(bitmap.height * scale)
  const context = canvas.getContext('2d')
  context.fillStyle = '#ffffff'
  context.fillRect(0, 0, canvas.width, canvas.height)
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  bitmap.close?.()
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', PHOTO_QUALITY))
  if (!blob) {
    return { file, metadata }
  }
  return { file: new File([blob], file.name.replace(/\.\w+$/, '') + '.jpg', { type: 'image/jpeg' }), metadata }
}

/** Envia (ou troca) a foto de uma posição (1 a 10) da vistoria. */
export async function uploadInspectionPhoto(inspection, slot, file, existingPhoto) {
  if (!PHOTO_TYPES.includes(file.type)) {
    return { data: null, error: { message: 'Formato não suportado. Envie uma foto JPG, PNG ou WEBP.' } }
  }

  const user = await currentUser()
  const { file: prepared, metadata } = await prepareImage(file)
  const extension = prepared.type === 'image/png' ? 'png' : prepared.type === 'image/webp' ? 'webp' : 'jpg'
  const path = `inspections/${inspection.id}/foto-${String(slot).padStart(2, '0')}-${crypto.randomUUID()}.${extension}`

  const { error: uploadError } = await supabase.storage.from(BUCKET).upload(path, prepared, { contentType: prepared.type, upsert: false })
  if (uploadError) {
    return { data: null, error: uploadError }
  }

  if (existingPhoto) {
    await supabase.from(PHOTOS).delete().eq('id', existingPhoto.id)
    await supabase.storage.from(BUCKET).remove([existingPhoto.storage_path])
  }

  const { data, error } = await supabase
    .from(PHOTOS)
    .insert({
      inspection_id: inspection.id,
      slot,
      storage_path: path,
      mime_type: prepared.type,
      file_size_bytes: prepared.size,
      original_filename: file.name,
      captured_at: metadata.capturedAt,
      gps_lat: metadata.gpsLat,
      gps_lng: metadata.gpsLng,
      uploaded_by: user?.id ?? null,
    })
    .select('*')
    .single()

  if (error) {
    await supabase.storage.from(BUCKET).remove([path])
  }

  return { data, error }
}

export async function removeInspectionPhoto(photo) {
  const { error } = await supabase.from(PHOTOS).delete().eq('id', photo.id)
  if (!error) {
    await supabase.storage.from(BUCKET).remove([photo.storage_path])
  }
  return { error }
}

export async function getFileUrl(path, expiresInSeconds = 600) {
  const { data, error } = await supabase.storage.from(BUCKET).createSignedUrl(path, expiresInSeconds)
  return { url: data?.signedUrl || null, error }
}

/** Material exportado: a vistoria passa a aguardar o relatório do ChatGPT. */
export async function markExported(id, reviewSnapshot) {
  return updateInspection(id, {
    status: INSPECTION_STATUS.AWAITING_REPORT,
    exported_at: new Date().toISOString(),
    review_snapshot: reviewSnapshot,
  })
}

/** Importa (ou substitui, antes de concluir) o PDF do relatório do ChatGPT. */
export async function uploadInspectionReport(inspection, file) {
  if (file.type !== 'application/pdf') {
    return { data: null, error: { message: 'O relatório precisa ser um arquivo PDF.' } }
  }
  if (file.size > MAX_REPORT_BYTES) {
    return { data: null, error: { message: 'O PDF passa de 45 MB. Peça ao ChatGPT uma versão mais leve, sem perder as fotos.' } }
  }

  const path = `inspections/${inspection.id}/relatorio-${crypto.randomUUID()}.pdf`
  const { error: uploadError } = await supabase.storage.from(BUCKET).upload(path, file, { contentType: 'application/pdf', upsert: false })
  if (uploadError) {
    return { data: null, error: uploadError }
  }

  const { data, error } = await updateInspection(inspection.id, {
    report_path: path,
    report_original_filename: file.name,
    report_filename: inspectionReportFileName(inspection.plate, inspection.inspection_date),
    report_imported_at: new Date().toISOString(),
  })

  if (error) {
    await supabase.storage.from(BUCKET).remove([path])
    return { data: null, error }
  }

  if (inspection.report_path && inspection.report_path !== path) {
    await supabase.storage.from(BUCKET).remove([inspection.report_path])
  }

  return { data, error: null }
}

export async function archiveInspectionReport(inspectionId) {
  const { data: sessionData } = await supabase.auth.getSession()
  const token = sessionData?.session?.access_token
  if (!token) {
    return { error: { message: 'Sessão expirada.' } }
  }

  try {
    const response = await fetch('/api/inspections/archive', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ inspection_id: inspectionId }),
    })
    const body = await response.json().catch(() => ({}))
    if (!response.ok) {
      return { error: { message: body?.error || 'Falha ao arquivar o relatório anterior.' } }
    }
    return { data: body, error: null }
  } catch (error) {
    return { error: { message: error.message } }
  }
}

/**
 * Conclui a vistoria depois que o operador conferiu o relatório:
 * 1) a vistoria vira "Concluída" e o relatório passa a ser o atual;
 * 2) o relatório atual anterior do veículo é marcado pra arquivamento e
 *    enviado por e-mail (o servidor só apaga depois do envio confirmado;
 *    se falhar, fica pendente pra nova tentativa e nada é perdido);
 * 3) as fotos desta vistoria (preservadas dentro do relatório, conforme
 *    confirmado pelo operador) são liberadas do armazenamento.
 */
export async function concludeInspection(inspection) {
  if (!inspection.report_path) {
    return { error: { message: 'Importe o relatório do ChatGPT antes de concluir.' } }
  }

  const user = await currentUser()
  const { data: concluded, error } = await supabase
    .from(TABLE)
    .update({
      status: INSPECTION_STATUS.DONE,
      concluded_at: new Date().toISOString(),
      concluded_by: user?.id ?? null,
      concluded_by_email: user?.email ?? null,
      archive_status: ARCHIVE_STATUS.CURRENT,
      updated_at: new Date().toISOString(),
    })
    .eq('id', inspection.id)
    .eq('status', INSPECTION_STATUS.AWAITING_REPORT)
    .select('*')
    .single()

  if (error || !concluded) {
    return { error: error || { message: 'A vistoria precisa estar aguardando relatório para ser concluída.' } }
  }

  // Quilometragem do cadastro do veículo acompanha a maior registrada.
  if (inspection.km !== null && inspection.km !== undefined) {
    await supabase.from('vehicles').update({ current_km: inspection.km }).eq('id', inspection.vehicle_id).lt('current_km', inspection.km)
    await supabase.from('vehicles').update({ current_km: inspection.km }).eq('id', inspection.vehicle_id).is('current_km', null)
  }

  const { data: previousCurrent } = await supabase
    .from(TABLE)
    .update({ archive_status: ARCHIVE_STATUS.PENDING })
    .eq('vehicle_id', inspection.vehicle_id)
    .eq('archive_status', ARCHIVE_STATUS.CURRENT)
    .neq('id', inspection.id)
    .select('id')

  const archiveResults = []
  for (const item of previousCurrent ?? []) {
    archiveResults.push({ id: item.id, ...(await archiveInspectionReport(item.id)) })
  }

  const photoPaths = (inspection.vehicle_inspection_photos ?? []).map((photo) => photo.storage_path)
  if (photoPaths.length) {
    const { error: removeError } = await supabase.storage.from(BUCKET).remove(photoPaths)
    if (!removeError) {
      await supabase.from(TABLE).update({ photos_deleted_at: new Date().toISOString() }).eq('id', inspection.id)
    }
  }

  return { data: concluded, archiveResults, error: null }
}

/**
 * Registra que a revisão foi realizada: a "Próxima revisão (km)" do
 * cadastro do veículo avança. Só assim o alerta de revisão vencida some.
 */
export async function registerReviewDone(vehicle, { reviewKm, reviewDate, nextKm, vehicleKm }) {
  const user = await currentUser()
  const { data, error } = await supabase
    .from('vehicles')
    .update({
      last_review_km: Number(reviewKm),
      last_review_at: reviewDate,
      next_review_km: nextKm === '' || nextKm === null || nextKm === undefined ? null : Number(nextKm),
    })
    .eq('id', vehicle.id)
    .select('*')
    .single()

  if (!error && data) {
    await supabase.from('audit_logs').insert({
      action: 'REVIEW_DONE',
      entity: 'vehicles',
      entity_id: vehicle.id,
      user_id: user?.id ?? null,
      before_data: vehicle,
      after_data: data,
      justification: `Revisão de ${reviewKm} km registrada em ${reviewDate} (veículo com ${vehicleKm ?? reviewKm} km).`,
    })
  }

  return { data, error }
}

export { REVIEW_LEVEL }

// ---------- Vistoria remota por link ----------
const LINKS = 'vehicle_inspection_links'

/** Link válido (não revogado/usado e dentro da validade) da vistoria, se houver. */
export async function getActiveInspectionLink(inspectionId) {
  const { data } = await supabase
    .from(LINKS)
    .select('*')
    .eq('inspection_id', inspectionId)
    .is('revoked_at', null)
    .is('used_at', null)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()
  return data && new Date(data.expires_at).getTime() > Date.now() ? data : null
}

/** Gera um link novo (vale 1 dia); o anterior, se houver, é revogado. */
export async function createInspectionLink(inspectionId) {
  const user = await currentUser()
  const now = new Date()
  await supabase.from(LINKS).update({ revoked_at: now.toISOString() }).eq('inspection_id', inspectionId).is('revoked_at', null).is('used_at', null)
  const { data, error } = await supabase
    .from(LINKS)
    .insert({
      inspection_id: inspectionId,
      token: generateLinkToken(),
      expires_at: new Date(now.getTime() + LINK_VALIDITY_HOURS * 3600 * 1000).toISOString(),
      created_by: user?.id ?? null,
    })
    .select('*')
    .single()
  if (!error) {
    // Link novo ainda não foi enviado ao locatário.
    await supabase.from(TABLE).update({ link_sent_at: null }).eq('id', inspectionId).is('remote_submitted_at', null)
  }
  return { data, error }
}

export async function revokeInspectionLink(inspectionId) {
  const { error } = await supabase
    .from(LINKS)
    .update({ revoked_at: new Date().toISOString() })
    .eq('inspection_id', inspectionId)
    .is('revoked_at', null)
    .is('used_at', null)
  if (!error) {
    await supabase.from(TABLE).update({ link_sent_at: null }).eq('id', inspectionId).is('remote_submitted_at', null)
  }
  return { error }
}

/** Abrir o WhatsApp não prova o envio: o administrador confirma aqui. */
export async function markInspectionLinkSent(inspectionId) {
  const { data, error } = await supabase
    .from(TABLE)
    .update({ link_sent_at: new Date().toISOString() })
    .eq('id', inspectionId)
    .select('*')
    .single()
  return { data, error }
}

/** Cria a vistoria remota (data programada, se houver) e já gera o link. */
export async function createRemoteInspection(row) {
  const scheduledDate = row.schedule?.scheduled?.current || null
  const { data, error } = await createInspection(row, { mode: 'remota', scheduledDate })
  if (error || !data) return { data, error }
  const { error: linkError } = await createInspectionLink(data.id)
  return { data, error: linkError }
}

export async function getTenantPhone(tenantId) {
  if (!tenantId) return null
  const { data } = await supabase.from('tenants').select('phone').eq('id', tenantId).maybeSingle()
  return data?.phone || null
}
