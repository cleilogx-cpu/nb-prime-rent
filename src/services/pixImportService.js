import { supabase } from '../lib/supabaseClient.js'
import { normalizeName } from '../lib/pixMatch.js'

const ACCEPTED = { 'image/jpeg': 'image/jpeg', 'image/jpg': 'image/jpeg', 'image/png': 'image/png', 'application/pdf': 'application/pdf' }
const EXTENSIONS = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', pdf: 'application/pdf' }
const MAX_SEND_BYTES = 3 * 1024 * 1024
const COMPRESS_ABOVE = 1.5 * 1024 * 1024
const MAX_SIDE = 2400

export const PIX_ACCEPT = '.jpg,.jpeg,.png,.pdf,image/jpeg,image/png,application/pdf'

function mimeOf(file) {
  if (ACCEPTED[file.type]) return ACCEPTED[file.type]
  const ext = String(file.name || '').split('.').pop().toLowerCase()
  return EXTENSIONS[ext] || null
}

/** Foto grande do celular -> JPEG menor (só na memória; nada é salvo). */
async function shrinkImage(file) {
  const bitmap = await createImageBitmap(file)
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(bitmap.width * scale)
  canvas.height = Math.round(bitmap.height * scale)
  const context = canvas.getContext('2d')
  context.fillStyle = '#fff'
  context.fillRect(0, 0, canvas.width, canvas.height)
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  bitmap.close?.()
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.88))
  canvas.width = 0
  canvas.height = 0
  return blob
}

function toBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result).split(',')[1] || '')
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(blob)
  })
}

/**
 * Envia o comprovante para leitura e devolve os campos lidos. O arquivo
 * vive só nesta função (memória do navegador) e no servidor durante a
 * leitura -- não é enviado ao Storage nem gravado em lugar nenhum.
 */
export async function readPixReceipt(file) {
  const mimeType = mimeOf(file)
  if (!mimeType) {
    return { error: { message: 'Formato não aceito. Use JPG, JPEG, PNG ou PDF.' } }
  }

  let blob = file
  let mime = mimeType
  if (mimeType !== 'application/pdf' && file.size > COMPRESS_ABOVE) {
    blob = await shrinkImage(file)
    mime = 'image/jpeg'
  }
  if (blob.size > MAX_SEND_BYTES) {
    return { error: { message: 'Arquivo muito grande (máximo 3 MB). Envie um print ou uma foto menor do comprovante.' } }
  }

  const { data: sessionData } = await supabase.auth.getSession()
  const token = sessionData?.session?.access_token
  if (!token) {
    return { error: { message: 'Sessão expirada. Entre novamente.' } }
  }

  const content = await toBase64(blob)
  try {
    const response = await fetch('/api/pix/read', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ content, mime_type: mime }),
    })
    const body = await response.json().catch(() => ({}))
    if (!response.ok) {
      return { error: { message: body?.error || 'Não foi possível ler o comprovante.' } }
    }
    return { data: body.fields, error: null }
  } catch (error) {
    return { error: { message: `Falha de conexão ao ler o comprovante: ${error.message}` } }
  }
}

/**
 * Duplicidade: com identificador da transação, procura o mesmo
 * identificador em recebimento válido (bloqueia). Sem identificador,
 * procura mesmo valor + mesma data com o mesmo pagador ou a mesma locação
 * (só alerta, para conferência).
 */
export async function findPixDuplicates(fields, rentalId) {
  if (fields.transactionId) {
    const { data } = await supabase
      .from('rental_payments')
      .select('id, payment_date, amount, vehicle_id, pix_payer_name')
      .eq('pix_transaction_id', fields.transactionId)
      .eq('is_cancelled', false)
      .limit(1)
    if (data?.length) {
      return { exact: data[0], possible: [] }
    }
  }

  if (!fields.amount || !fields.date) {
    return { exact: null, possible: [] }
  }

  const { data } = await supabase
    .from('rental_payments')
    .select('id, payment_date, amount, rental_id, vehicle_id, pix_payer_name, pix_transaction_id, pix_transaction_at')
    .eq('is_cancelled', false)
    .eq('payment_date', fields.date)
    .eq('amount', fields.amount)

  const payer = normalizeName(fields.payer?.name)
  const possible = (data ?? []).filter((payment) => {
    // Outro Pix com identificador diferente é outra transação.
    if (fields.transactionId && payment.pix_transaction_id && payment.pix_transaction_id !== fields.transactionId) return false
    const samePayer = payer && normalizeName(payment.pix_payer_name) === payer
    const sameRental = rentalId && payment.rental_id === rentalId
    return samePayer || sameRental
  })
  return { exact: null, possible }
}

/** Próxima cobrança em aberto da locação (a que o recebimento vai quitar). */
export async function getNextOpenCharge(rentalId) {
  if (!rentalId) return null
  const { data } = await supabase
    .from('contract_charges')
    .select('id, due_date, amount, sequence_number')
    .eq('rental_id', rentalId)
    .eq('status', 'Pendente')
    .order('due_date', { ascending: true })
    .limit(1)
    .maybeSingle()
  return data || null
}
