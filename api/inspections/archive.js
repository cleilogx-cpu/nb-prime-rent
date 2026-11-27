import { createClient } from '@supabase/supabase-js'

const BUCKET = 'documents'
const DEFAULT_FROM = 'NB Prime Rent <onboarding@resend.dev>'

/**
 * Arquiva por e-mail o relatório de uma vistoria que deixou de ser o
 * relatório atual do veículo (porque uma vistoria mais nova foi concluída)
 * e só DEPOIS do envio aceito pelo serviço de e-mail apaga o arquivo do
 * armazenamento. Regras (pedido, seção 21):
 * - nunca apaga antes de confirmar o envio;
 * - falhou -> mantém o arquivo, registra a falha, permite nova tentativa;
 * - nova tentativa não duplica o e-mail (Idempotency-Key do Resend).
 * A chave do Resend fica só aqui no servidor.
 */
export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Método não permitido.' })
    return
  }

  const resendKey = process.env.RESEND_API_KEY
  if (!resendKey || !process.env.SUPABASE_SERVICE_ROLE_KEY || !process.env.VITE_SUPABASE_URL) {
    res.status(503).json({ error: 'Envio de e-mail não configurado no servidor (RESEND_API_KEY).', code: 'not_configured' })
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

  const inspectionId = req.body?.inspection_id
  if (!inspectionId) {
    res.status(400).json({ error: 'Vistoria não informada.' })
    return
  }

  const { data: inspection, error: inspectionError } = await admin
    .from('vehicle_inspections')
    .select('*')
    .eq('id', inspectionId)
    .maybeSingle()

  if (inspectionError || !inspection) {
    res.status(404).json({ error: 'Vistoria não encontrada.' })
    return
  }

  const fail = async (message, status = 500) => {
    await admin
      .from('vehicle_inspections')
      .update({ archive_status: 'Falha', archive_error: message, archive_attempts: (inspection.archive_attempts || 0) + 1 })
      .eq('id', inspection.id)
    res.status(status).json({ error: message })
  }

  // Já arquivado: só termina de liberar o arquivo, se ainda existir.
  if (inspection.archive_status === 'Arquivado') {
    if (inspection.report_path && !inspection.report_deleted_at) {
      const { error: removeError } = await admin.storage.from(BUCKET).remove([inspection.report_path])
      if (!removeError) {
        await admin.from('vehicle_inspections').update({ report_deleted_at: new Date().toISOString(), archive_error: null }).eq('id', inspection.id)
      }
    }
    res.status(200).json({ ok: true, already: true })
    return
  }

  if (!['Pendente', 'Falha'].includes(inspection.archive_status)) {
    res.status(409).json({ error: 'Este relatório não está marcado para arquivamento.' })
    return
  }

  // Segurança: só arquiva se existir uma vistoria MAIS NOVA concluída do
  // mesmo veículo (o relatório atual nunca é arquivado/apagado).
  const { count: newerCount } = await admin
    .from('vehicle_inspections')
    .select('id', { count: 'exact', head: true })
    .eq('vehicle_id', inspection.vehicle_id)
    .eq('status', 'Concluída')
    .gt('concluded_at', inspection.concluded_at)

  if (!newerCount) {
    res.status(409).json({ error: 'Não há relatório mais novo para este veículo; o atual não é arquivado.' })
    return
  }

  if (!inspection.report_path) {
    await fail('Arquivo do relatório não encontrado para arquivar.', 409)
    return
  }

  const { data: settings } = await admin.from('company_settings').select('*').maybeSingle()
  const archiveTo = (settings?.inspection_archive_email || '').trim()
  if (!archiveTo) {
    await fail('E-mail de arquivamento não configurado (Configurações → Vistorias).', 400)
    return
  }

  const { data: file, error: downloadError } = await admin.storage.from(BUCKET).download(inspection.report_path)
  if (downloadError || !file) {
    await fail(`Não foi possível ler o relatório para arquivar: ${downloadError?.message || 'arquivo ausente'}.`)
    return
  }

  const content = Buffer.from(await file.arrayBuffer()).toString('base64')
  const company = settings?.company_trade_name || settings?.company_name || 'Empresa não informada'
  const date = inspection.inspection_date
  const dateBr = date ? date.split('-').reverse().join('/') : ''
  const fileName = inspection.report_filename || `VISTORIA_${inspection.plate || 'VEICULO'}_${date}.pdf`
  const kmText = inspection.km !== null && inspection.km !== undefined ? `${Number(inspection.km).toLocaleString('pt-BR')} km` : 'Não informada'

  const text = [
    'Relatório de vistoria arquivado automaticamente pelo NB Prime Rent.',
    '',
    `Empresa: ${company}`,
    `Veículo: ${inspection.vehicle_model || ''}`,
    `Placa: ${inspection.plate || ''}`,
    `Locatário: ${inspection.tenant_name || 'Não informado'}`,
    `Contrato: ${inspection.contract_number || 'Não informado'}`,
    `Data da vistoria: ${dateBr}`,
    `Quilometragem: ${kmText}`,
    '',
    'O relatório correspondente encontra-se anexado a este e-mail para preservação do histórico.',
  ].join('\n')

  let emailId
  try {
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${resendKey}`,
        'Content-Type': 'application/json',
        // Mesma chave em nova tentativa = o Resend não manda de novo um e-mail
        // que já aceitou. Muda só depois de uma falha registrada.
        'Idempotency-Key': `inspection-archive-${inspection.id}-${inspection.archive_attempts || 0}`,
      },
      body: JSON.stringify({
        from: process.env.CONTACT_FROM_EMAIL || DEFAULT_FROM,
        to: [archiveTo],
        subject: `NB PRIME RENT | VISTORIA ARQUIVADA | ${inspection.plate || ''} | ${dateBr}`,
        text,
        attachments: [{ filename: fileName, content }],
      }),
    })

    const body = await response.json().catch(() => ({}))
    if (!response.ok || !body?.id) {
      await fail(`O serviço de e-mail recusou o envio (${response.status}): ${body?.message || 'sem detalhes'}.`, 502)
      return
    }
    emailId = body.id
  } catch (error) {
    await fail(`Falha de rede ao enviar o e-mail: ${error.message}.`, 502)
    return
  }

  // Envio confirmado pelo serviço (id do e-mail) -> registra e só então apaga.
  await admin
    .from('vehicle_inspections')
    .update({
      archive_status: 'Arquivado',
      archived_at: new Date().toISOString(),
      archive_email_to: archiveTo,
      archive_email_id: emailId,
      archive_error: null,
    })
    .eq('id', inspection.id)

  const { error: removeError } = await admin.storage.from(BUCKET).remove([inspection.report_path])
  if (removeError) {
    await admin
      .from('vehicle_inspections')
      .update({ archive_error: `Arquivado por e-mail, mas o arquivo ainda não foi removido: ${removeError.message}` })
      .eq('id', inspection.id)
    res.status(200).json({ ok: true, emailId, removed: false })
    return
  }

  await admin.from('vehicle_inspections').update({ report_deleted_at: new Date().toISOString() }).eq('id', inspection.id)
  res.status(200).json({ ok: true, emailId, removed: true })
}
