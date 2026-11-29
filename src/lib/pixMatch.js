/**
 * Liga um comprovante Pix lido a uma locação ativa -- regras puras
 * (testáveis em node). Só devolve "matched" quando há UMA locação
 * compatível; na dúvida, a escolha fica com o administrador.
 */

const CONNECTORS = new Set(['DE', 'DA', 'DO', 'DAS', 'DOS', 'E'])

export function normalizeName(value) {
  return String(value || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toUpperCase()
    .replace(/[^A-Z ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

const tokens = (value) => normalizeName(value).split(' ').filter((token) => token && !CONNECTORS.has(token))

/**
 * 1 = mesmo nome; 0.9 = mesmo primeiro e último nome e um contém o outro
 * (nome abreviado no comprovante); 0.6 = mesmo primeiro nome e mais um
 * sobrenome em comum; 0 = diferente.
 */
export function nameScore(a, b) {
  const ta = tokens(a)
  const tb = tokens(b)
  if (!ta.length || !tb.length) return 0
  if (ta.join(' ') === tb.join(' ')) return 1
  if (ta[0] !== tb[0]) return 0
  const setA = new Set(ta)
  const setB = new Set(tb)
  const common = ta.filter((token) => setB.has(token)).length
  const contained = ta.every((token) => setB.has(token)) || tb.every((token) => setA.has(token))
  if (contained && ta.at(-1) === tb.at(-1) && Math.min(ta.length, tb.length) >= 2) return 0.9
  if (common >= 2) return 0.6
  return 0
}

/**
 * Compara o CPF mascarado do comprovante (ex.: ***.156.502-**) com o CPF
 * cadastrado. true = dígitos visíveis batem; false = não batem;
 * null = não dá pra comparar (sem dígitos visíveis, CNPJ, CPF ausente).
 */
export function cpfCompatible(masked, cpf) {
  const pattern = String(masked || '').replace(/[.\-/\s]/g, '')
  const digits = String(cpf || '').replace(/\D/g, '')
  if (pattern.length !== 11 || digits.length !== 11) return null
  let compared = 0
  for (let i = 0; i < 11; i += 1) {
    if (/\d/.test(pattern[i])) {
      if (pattern[i] !== digits[i]) return false
      compared += 1
    }
  }
  return compared >= 3 ? true : null
}

/**
 * Procura a locação ativa do pagador. `locations` = locações ativas com
 * `tenants` e `vehicles` (mesmo formato de listActiveLocations).
 */
export function matchPixToLocation(payer, locations = []) {
  if (!payer?.name && !payer?.document) {
    return { status: 'none', candidates: [], reason: 'O comprovante não mostra o nome do pagador.' }
  }

  const scored = locations
    .map((location) => {
      const score = nameScore(payer.name, location.tenants?.full_name)
      const cpf = cpfCompatible(payer.document, location.tenants?.cpf)
      return { location, score, cpf }
    })
    .filter((item) => item.cpf !== false)

  const confident = scored.filter((item) => item.score >= 0.9 || (item.score >= 0.6 && item.cpf === true))

  if (confident.length === 1) {
    const { location, score, cpf } = confident[0]
    const how = cpf === true ? 'pelo nome e pelos dígitos do CPF' : score === 1 ? 'pelo nome completo' : 'pelo nome'
    return { status: 'matched', location, candidates: [location], reason: `Locatário identificado ${how}.` }
  }

  if (confident.length > 1) {
    return {
      status: 'ambiguous',
      candidates: confident.map((item) => item.location),
      reason: 'Mais de uma locação compatível com o pagador. Selecione a locação correta.',
    }
  }

  const possible = scored.filter((item) => item.score >= 0.6).map((item) => item.location)
  return {
    status: 'none',
    candidates: possible,
    reason: 'Não foi possível identificar o locatário com segurança (pode ser pagamento de terceiro). Selecione a locação.',
  }
}

/**
 * Sugere Caução só quando o valor é exatamente o saldo pendente da caução
 * do contrato e diferente do valor do aluguel; senão, Aluguel.
 */
export function suggestReceiptType({ amount, location, deposits = [] }) {
  if (!amount || !location?.contract_id) return { type: 'rent', reason: null }
  const deposit = deposits.find((item) => item.contract_id === location.contract_id && item.status !== 'Devolvida')
  if (!deposit) return { type: 'rent', reason: null }
  const balance = Math.max(0, Number(deposit.total_amount || 0) - Number(deposit.received_amount || 0))
  const rent = Number(location.payment_amount || 0)
  if (balance > 0 && Math.abs(balance - amount) < 0.01 && Math.abs(rent - amount) >= 0.01) {
    return { type: 'deposit', reason: 'O valor é igual ao saldo pendente da caução deste contrato.' }
  }
  return { type: 'rent', reason: null }
}

/** Confere se o recebedor do Pix é um dos nomes cadastrados em Configurações. */
export function checkReceiver(receiverName, acceptedNames) {
  const accepted = String(acceptedNames || '')
    .split(/\n|;/)
    .map((name) => name.trim())
    .filter(Boolean)
  if (!accepted.length || !receiverName) return 'unknown'
  return accepted.some((name) => nameScore(receiverName, name) >= 0.9) ? 'ok' : 'mismatch'
}

/** "2026-11-24" + "12:27:02" -> timestamp com fuso de Brasília. */
export function pixTimestamp(date, time) {
  if (!date) return null
  const hhmmss = time ? (time.length === 5 ? `${time}:00` : time) : '00:00:00'
  return `${date}T${hhmmss}-03:00`
}
