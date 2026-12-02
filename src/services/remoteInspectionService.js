import { supabase } from '../lib/supabaseClient.js'
import { readExifMetadata } from '../lib/exif.js'

const MAX_SIDE = 2400
const QUALITY = 0.9

/** Chamada à função do servidor da vistoria remota (sempre com o link). */
async function call(action, token, payload = {}) {
  try {
    const response = await fetch('/api/remote-inspection', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, token, ...payload }),
    })
    const body = await response.json().catch(() => ({}))
    if (!response.ok) {
      return { data: null, error: { message: body?.error || 'Falha de comunicação. Tente de novo.', reason: body?.reason || null, previousKm: body?.previousKm ?? null } }
    }
    return { data: body, error: null }
  } catch {
    return { data: null, error: { message: 'Sem conexão com a internet. Confira o sinal e tente de novo.', reason: 'offline' } }
  }
}

export const loadRemoteInspection = (token) => call('load', token)
export const saveRemoteInspection = (token, { km, observations, confirmLowerKm = false }) => call('save', token, { km, observations, confirmLowerKm })
export const submitRemoteInspection = (token) => call('submit', token)
/** Acessório ausente (registros 11 e 12): note = observação, ou null para desfazer. */
export const setMissingAccessory = (token, slot, note) => call('set-missing', token, { slot, note })

/**
 * Foto da câmera -> JPEG (converte HEIC do iPhone, reduz fotos enormes).
 * A data de captura (EXIF) é lida ANTES da conversão, que a apagaria.
 */
export async function prepareCameraPhoto(file) {
  let capturedAt
  try {
    capturedAt = readExifMetadata(await file.arrayBuffer()).capturedAt
  } catch {
    capturedAt = null
  }

  const bitmap = await createImageBitmap(file)
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(bitmap.width * scale)
  canvas.height = Math.round(bitmap.height * scale)
  const context = canvas.getContext('2d')
  context.fillStyle = '#ffffff'
  context.fillRect(0, 0, canvas.width, canvas.height)
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  bitmap.close?.()
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', QUALITY))
  canvas.width = 0
  canvas.height = 0
  if (!blob) throw new Error('Não foi possível processar a foto. Tente de novo.')
  return { blob, capturedAt }
}

/** Posição do celular, só se o locatário autorizou. Nunca inventa. */
export function getPosition({ timeout = 8000 } = {}) {
  return new Promise((resolve) => {
    if (!navigator.geolocation) {
      resolve(null)
      return
    }
    navigator.geolocation.getCurrentPosition(
      (position) => resolve({ lat: position.coords.latitude, lng: position.coords.longitude }),
      () => resolve(null),
      { enableHighAccuracy: true, timeout, maximumAge: 5 * 60 * 1000 },
    )
  })
}

/** Envia uma foto: autorização do servidor -> Storage -> registro. */
export async function uploadRemotePhoto(token, slot, { blob, capturedAt, position }) {
  const { data: target, error } = await call('upload-url', token, { slot, contentType: 'image/jpeg' })
  if (error) return { error }

  const { error: uploadError } = await supabase.storage
    .from('documents')
    .uploadToSignedUrl(target.path, target.uploadToken, blob, { contentType: 'image/jpeg' })
  if (uploadError) {
    return { error: { message: 'A foto não foi enviada (conexão instável?). Tente de novo.' } }
  }

  return call('register-photo', token, {
    slot,
    path: target.path,
    capturedAt,
    gpsLat: position?.lat ?? null,
    gpsLng: position?.lng ?? null,
  })
}
