import test from 'node:test'
import assert from 'node:assert/strict'
import { checkReceiver, cpfCompatible, matchPixToLocation, nameScore, pixTimestamp, suggestReceiptType } from './pixMatch.js'

const loc = (id, name, cpf, extra = {}) => ({ id, contract_id: `c-${id}`, payment_amount: 500, tenants: { full_name: name, cpf }, vehicles: { plate: `PL${id}` }, ...extra })

test('nameScore', () => {
  assert.equal(nameScore('CICLANO LIMA DA SILVA', 'Ciclano Lima da Silva'), 1)
  assert.equal(nameScore('José da Silva', 'Jose Carlos da Silva'), 0.9)
  assert.equal(nameScore('Ana Paula Souza', 'Ana Souza Lima'), 0.6)
  assert.equal(nameScore('Pedro Souza', 'Ana Souza'), 0)
})

test('cpfCompatible com CPF mascarado', () => {
  assert.equal(cpfCompatible('***.567.692-**', '123.567.692-00'), true)
  assert.equal(cpfCompatible('***.567.692-**', '123.567.693-00'), false)
  assert.equal(cpfCompatible('•••.567.692-••', '12356769200'), true)
  assert.equal(cpfCompatible('12.345.678/0001-90', '12356769200'), null)
  assert.equal(cpfCompatible(null, '12356769200'), null)
})

test('identifica locatário único pelo nome + CPF', () => {
  const result = matchPixToLocation({ name: 'CICLANO LIMA DA SILVA', document: '***.567.692-**' }, [loc(1, 'Ciclano Lima da Silva', '111.567.692-22'), loc(2, 'Outra Pessoa', '999.999.999-99')])
  assert.equal(result.status, 'matched')
  assert.equal(result.location.id, 1)
})

test('CPF divergente descarta homônimo', () => {
  const result = matchPixToLocation({ name: 'Ciclano Lima da Silva', document: '***.000.000-**' }, [loc(1, 'Ciclano Lima da Silva', '111.567.692-22')])
  assert.equal(result.status, 'none')
})

test('duas locações do mesmo locatário = ambíguo, não vincula sozinho', () => {
  const result = matchPixToLocation({ name: 'Ciclano Lima da Silva' }, [loc(1, 'Ciclano Lima da Silva', '11156769222'), loc(2, 'Ciclano Lima da Silva', '11156769222')])
  assert.equal(result.status, 'ambiguous')
  assert.equal(result.candidates.length, 2)
})

test('pagamento de terceiro fica para escolha manual', () => {
  const result = matchPixToLocation({ name: 'Empresa Qualquer Ltda', document: '12.345.678/0001-90' }, [loc(1, 'Ciclano Lima da Silva', '11156769222')])
  assert.equal(result.status, 'none')
})

test('sugere Caução só quando o valor é o saldo da caução', () => {
  const location = loc(1, 'X Y', null)
  const deposits = [{ contract_id: 'c-1', status: 'Pendente', total_amount: 1000, received_amount: 400 }]
  assert.equal(suggestReceiptType({ amount: 600, location, deposits }).type, 'deposit')
  assert.equal(suggestReceiptType({ amount: 500, location, deposits }).type, 'rent')
  assert.equal(suggestReceiptType({ amount: 215, location, deposits }).type, 'rent')
})

test('checkReceiver', () => {
  const names = 'Cleideilson Nogueira Santos\nEdson Amorim Barroso'
  assert.equal(checkReceiver('Cleideilson Nogueira Santos', names), 'ok')
  assert.equal(checkReceiver('Loja Exemplo', names), 'mismatch')
  assert.equal(checkReceiver('Loja Exemplo', ''), 'unknown')
})

test('pixTimestamp', () => {
  assert.equal(pixTimestamp('2026-11-24', '12:27:02'), '2026-11-24T12:27:02-03:00')
  assert.equal(pixTimestamp('2026-11-24', '12:26'), '2026-11-24T12:26:00-03:00')
  assert.equal(pixTimestamp(null, '12:00'), null)
})
