import { createClient } from '@supabase/supabase-js'
import { processDocument } from '../_lib/documentAi.js'
import { extractPixFields } from '../../src/lib/pixReceipt.js'

const ALLOWED = ['image/jpeg', 'image/png', 'application/pdf']
const MAX_BYTES = 3 * 1024 * 1024

/**
 * Lê um comprovante Pix e devolve SÓ os campos estruturados.
 * O arquivo chega no corpo da requisição, fica apenas na memória desta
 * chamada e é descartado no fim -- nunca vai pro Storage nem pro banco.
 * O texto extraído também não é gravado nem registrado em log.
 * Document AI (leitura imediata) processa em memória e não persiste o
 * documento (docs.cloud.google.com/document-ai/docs/data-usage).
 */
export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Método não permitido.' })
    return
  }

  const configured = Boolean(
    process.env.SUPABASE_SERVICE_ROLE_KEY &&
      process.env.GOOGLE_DOCUMENT_AI_CREDENTIALS &&
      process.env.GOOGLE_DOCUMENT_AI_PROJECT_ID &&
      process.env.GOOGLE_DOCUMENT_AI_LOCATION &&
      process.env.GOOGLE_DOCUMENT_AI_PROCESSOR_ID,
  )
  if (!configured) {
    res.status(503).json({ error: 'Leitura de documentos não configurada no servidor.' })
    return
  }

  const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '')
  if (!token) {
    res.status(401).json({ error: 'Não autenticado.' })
    return
  }
  const admin = createClient(process.env.VITE_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY)
  const { data: userData, error: userError } = await admin.auth.getUser(token)
  if (userError || !userData?.user) {
    res.status(401).json({ error: 'Sessão inválida.' })
    return
  }

  const { content, mime_type: mimeType } = req.body || {}
  if (!content || !ALLOWED.includes(mimeType)) {
    res.status(400).json({ error: 'Envie uma imagem JPG/PNG ou um PDF.' })
    return
  }
  if (Buffer.byteLength(content, 'base64') > MAX_BYTES) {
    res.status(413).json({ error: 'Arquivo muito grande (máximo 3 MB).' })
    return
  }

  try {
    const text = await processDocument({
      credentialsJson: process.env.GOOGLE_DOCUMENT_AI_CREDENTIALS,
      projectId: process.env.GOOGLE_DOCUMENT_AI_PROJECT_ID,
      location: process.env.GOOGLE_DOCUMENT_AI_LOCATION,
      processorId: process.env.GOOGLE_DOCUMENT_AI_PROCESSOR_ID,
      contentBase64: content,
      mimeType,
    })
    const fields = extractPixFields(text)
    res.status(200).json({ fields })
  } catch (error) {
    console.error('Falha na leitura do comprovante Pix:', error.message?.slice(0, 300))
    res.status(502).json({ error: 'Não foi possível ler o comprovante agora. Tente de novo ou lance manualmente.' })
  }
}
