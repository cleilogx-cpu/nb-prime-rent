/**
 * Leitura de comprovante Pix a partir do TEXTO devolvido pelo OCR (Google
 * Document AI). Não depende do layout de um banco só: procura os rótulos
 * comuns ("Pagador", "Dados de quem recebeu", "De", "Para"...), o valor em
 * R$, a data/hora e o identificador EndToEnd (formato fixo do Banco
 * Central). O que não for encontrado volta como null -- nunca é inventado.
 *
 * Usado no servidor (api/pix/read.js); sem dependências, testável em node.
 */

// ISPB (8 primeiros dígitos do EndToEnd) dos bancos mais comuns.
export const ISPB_BANKS = {
  '00000000': 'Banco do Brasil',
  '00360305': 'Caixa Econômica Federal',
  '00416968': 'Banco Inter',
  '10573521': 'Mercado Pago',
  '18236120': 'Nubank',
  '22896431': 'PicPay',
  '31872495': 'C6 Bank',
  '60701190': 'Itaú Unibanco',
  '60746948': 'Bradesco',
  '90400888': 'Santander',
}

const MONTHS = { jan: 1, fev: 2, mar: 3, abr: 4, mai: 5, jun: 6, jul: 7, ago: 8, set: 9, out: 10, nov: 11, dez: 12 }

const norm = (value) =>
  String(value || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[:]+\s*$/, '')
    .replace(/\s+/g, ' ')
    .trim()

const pad = (n) => String(n).padStart(2, '0')

export function parseBrMoney(text) {
  const match = String(text || '').match(/(\d{1,3}(?:\.\d{3})*|\d+),(\d{2})/)
  if (!match) return null
  const value = Number(`${match[1].replace(/\./g, '')}.${match[2]}`)
  return Number.isFinite(value) && value > 0 ? value : null
}

const RECEIVER_HEADERS = [
  'recebedor', 'dados de quem recebeu', 'quem recebeu', 'destino', 'dados do destino', 'destinatario',
  'favorecido', 'dados do favorecido', 'dados do recebedor', 'para', 'beneficiario', 'dados do beneficiario', 'recebido por',
]
const PAYER_HEADERS = [
  'pagador', 'dados de quem fez a transacao', 'dados de quem pagou', 'quem pagou', 'origem', 'dados da origem',
  'de', 'dados do pagador', 'pago por', 'remetente', 'dados de quem enviou', 'quem enviou',
]
const STOP = /^(dados da transacao|informacoes adicionais|id\b|id da transacao|numero de controle|autenticacao|comprovante emitido|documento|telefones|sac\b|ouvidoria|central de|tipo$|valor$|descricao|mensagem|codigo|cod\.?\s*produto)/
const LABELS = /^(nome|nome completo|razao social|cpf|cnpj|cpf\/cnpj|cpf ou cnpj|documento|instituicao|banco|agencia|conta|tipo de conta|chave|chave pix|ag[eê]ncia e conta)$/

function sectionKind(line) {
  const n = norm(line)
  if (RECEIVER_HEADERS.includes(n)) return 'receiver'
  if (PAYER_HEADERS.includes(n)) return 'payer'
  return null
}

function looksLikeName(line) {
  const n = norm(line)
  if (!n || LABELS.test(n) || STOP.test(n)) return false
  if (/\d/.test(line) || /@/.test(line)) return false
  return /^[a-z][a-z .'&-]{2,}$/.test(n)
}

function findDocument(lines) {
  const joined = lines.join(' ')
  const cnpj = joined.match(/\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2}/)
  if (cnpj) return cnpj[0]
  const cpf = joined.match(/[\d*•x]{3}\.?[\d*•]{3}\.?[\d*•]{3}-?[\d*•x]{2}/i)
  if (cpf && /\d{3}/.test(cpf[0])) return cpf[0]
  return null
}

function valueAfterLabel(lines, labelRegex) {
  for (let i = 0; i < lines.length; i += 1) {
    const n = norm(lines[i])
    if (labelRegex.test(n)) {
      const inline = lines[i].split(':').slice(1).join(':').trim()
      if (inline) return inline
      if (lines[i + 1]) return lines[i + 1].trim()
    }
  }
  return null
}

function parseInstitution(raw) {
  if (!raw) return { institution: null, ispb: null }
  const match = raw.match(/^(\d{8})\s+(.+)$/)
  if (match) return { institution: match[2].trim(), ispb: match[1] }
  return { institution: raw.trim(), ispb: null }
}

function parseParty(lines) {
  const nameAfterLabel = valueAfterLabel(lines, /^(nome|nome completo|razao social)$/)
  const name = nameAfterLabel && looksLikeName(nameAfterLabel) ? nameAfterLabel : lines.find(looksLikeName) || null
  const { institution, ispb } = parseInstitution(valueAfterLabel(lines, /^(instituicao|banco|instituicao financeira)$/))
  return { name: name ? name.trim() : null, document: findDocument(lines), institution, ispb }
}

function extractParties(lines) {
  const result = { payer: null, receiver: null }
  for (let i = 0; i < lines.length; i += 1) {
    const kind = sectionKind(lines[i])
    if (!kind || result[kind]) continue
    const block = []
    for (let j = i + 1; j < lines.length && block.length < 14; j += 1) {
      if (sectionKind(lines[j]) || STOP.test(norm(lines[j]))) break
      block.push(lines[j])
    }
    if (block.length) result[kind] = parseParty(block)
  }
  return result
}

function extractAmount(lines) {
  const candidates = []
  lines.forEach((line, index) => {
    if (!/R\$/.test(line)) return
    const value = parseBrMoney(line.slice(line.indexOf('R$')))
    if (value === null) return
    const context = norm(`${lines[index - 1] || ''} ${line}`)
    if (/tarifa|saldo|limite|juros|multa/.test(context)) return
    candidates.push({ value, labeled: /valor/.test(context) })
  })
  // "R$" numa linha e o número na seguinte (alguns OCRs quebram assim)
  if (!candidates.length) {
    lines.forEach((line, index) => {
      if (norm(line) === 'r$' && lines[index + 1]) {
        const value = parseBrMoney(lines[index + 1])
        if (value !== null) candidates.push({ value, labeled: true })
      }
    })
  }
  return (candidates.find((item) => item.labeled) || candidates[0] || {}).value ?? null
}

function findDateTimes(lines) {
  const found = []
  lines.forEach((line, index) => {
    const numeric = /(\d{2})\/(\d{2})\/(\d{4})(?:\s*(?:às|as|-|,|\|)?\s*(\d{2}):(\d{2})(?::(\d{2}))?)?/i.exec(line)
    const written = /(\d{1,2})\s+(jan|fev|mar|abr|mai|jun|jul|ago|set|out|nov|dez)[a-z]*\.?\s+(\d{4})(?:\s*(?:às|as|-|,)?\s*(\d{2}):(\d{2})(?::(\d{2}))?)?/i.exec(norm(line))
    let parts = null
    if (numeric) parts = { d: +numeric[1], m: +numeric[2], y: +numeric[3], hh: numeric[4], mm: numeric[5], ss: numeric[6] }
    else if (written) parts = { d: +written[1], m: MONTHS[written[2]], y: +written[3], hh: written[4], mm: written[5], ss: written[6] }
    if (!parts || parts.m < 1 || parts.m > 12 || parts.d < 1 || parts.d > 31) return

    if (!parts.hh) {
      const nextTime = /\b([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?\b/.exec(`${line.slice(line.search(/\d{4}/) + 4)} ${lines[index + 1] || ''}`)
      if (nextTime) [parts.hh, parts.mm, parts.ss] = [nextTime[1], nextTime[2], nextTime[3]]
    }
    const context = norm(`${lines[index - 1] || ''} ${line}`)
    found.push({
      date: `${parts.y}-${pad(parts.m)}-${pad(parts.d)}`,
      time: parts.hh ? `${parts.hh}:${parts.mm}${parts.ss ? `:${parts.ss}` : ''}` : null,
      emitted: /emitid|gerad|consult|impress|vencimento|validade/.test(context),
      labeled: /debito|transacao|transferencia|pagamento|realizad|efetuad|data e hora|horario/.test(context),
    })
  })
  const usable = found.filter((item) => !item.emitted)
  return usable.find((item) => item.labeled && item.time) || usable.find((item) => item.labeled) || usable[0] || null
}

const E2E = /E(\d{8})(20\d{2})(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])([01]\d|2[0-3])([0-5]\d)([A-Za-z0-9]{11})/

function extractEndToEnd(text) {
  const match = E2E.exec(String(text).replace(/\s+/g, ''))
  if (!match) return null
  const [id, ispb, y, m, d, hh, mm] = match
  return { id: id.toUpperCase(), ispb, utc: { y: +y, m: +m, d: +d, hh: +hh, mm: +mm } }
}

/** Data/hora de Brasília (UTC-3) a partir do horário UTC embutido no EndToEnd. */
function e2eLocalDateTime({ y, m, d, hh, mm }) {
  const local = new Date(Date.UTC(y, m - 1, d, hh, mm) - 3 * 3600 * 1000)
  return {
    date: `${local.getUTCFullYear()}-${pad(local.getUTCMonth() + 1)}-${pad(local.getUTCDate())}`,
    time: `${pad(local.getUTCHours())}:${pad(local.getUTCMinutes())}`,
  }
}

export function extractPixFields(rawText) {
  const text = String(rawText || '').replace(/\r/g, '')
  const lines = text.split('\n').map((line) => line.trim()).filter(Boolean)

  const amount = extractAmount(lines)
  const parties = extractParties(lines)
  const e2e = extractEndToEnd(text)
  const when = findDateTimes(lines) || (e2e ? { ...e2eLocalDateTime(e2e.utc), fromId: true } : null)

  let transactionId = e2e?.id || null
  let transactionIdType = e2e ? 'e2e' : null
  if (!transactionId) {
    const control = valueAfterLabel(lines, /^(numero de controle|id da transacao|identificador|codigo da transacao|id\/transacao|id)$/)
    const compact = control ? control.replace(/\s+/g, '') : ''
    if (compact.length >= 8 && /\d/.test(compact)) {
      transactionId = compact.toUpperCase()
      transactionIdType = 'controle'
    }
  }

  const payer = parties.payer || { name: null, document: null, institution: null, ispb: null }
  const receiver = parties.receiver || { name: null, document: null, institution: null, ispb: null }
  if (!payer.institution && e2e && ISPB_BANKS[e2e.ispb]) {
    payer.institution = ISPB_BANKS[e2e.ispb]
  }
  if (!receiver.institution && receiver.ispb && ISPB_BANKS[receiver.ispb]) {
    receiver.institution = ISPB_BANKS[receiver.ispb]
  }

  const isPix = /\bpix\b/i.test(text) || Boolean(e2e)

  return {
    amount,
    date: when?.date || null,
    time: when?.time || null,
    payer: { name: payer.name, document: payer.document, institution: payer.institution },
    receiver: { name: receiver.name, document: receiver.document, institution: receiver.institution },
    transactionId,
    transactionIdType,
    isPix,
    legible: Boolean(amount || transactionId),
  }
}
