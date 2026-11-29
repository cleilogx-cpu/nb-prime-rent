import test from 'node:test'
import assert from 'node:assert/strict'
import { extractPixFields, parseBrMoney } from './pixReceipt.js'

// Textos no formato que o OCR devolve. Dados FICTÍCIOS, só o layout de cada banco.
const BB = `Comprovante BB
R$ 361,00
24/11/2026 às 12:27:02
Pix - QR Code
Recebedor
Loja Exemplo
CNPJ
12.345.678/0001-90
Instituição
60701190 ITAÚ UNIBANCO S.A.
Pagador
Fulano de Tal Souza
CPF
***.156.502-**
Agência
1234-5
Conta
12345-0
Instituição
00000000 BCO DO BRASIL S.A.
Informações adicionais
ID: E0000000020261124152653324896134
Cód.Produto:
SE000XANG00010IM1KM11H3NYZ80OCT7IB
Comprovante emitido em: 24/11/2026 às 12:27:11
Documento: 000000000112401`

const BRADESCO = `bradesco
Comprovante de transferência
Pix
28/11/2026 - 14:05:00
Valor: R$ 215,00
Dados de quem recebeu
Nome
Beltrano Recebedor Silva
CPF/CNPJ
***.175.262-**
Instituição
NU PAGAMENTOS - IP
Chave Pix
exemplo@exemplo.com
Dados da transação
Tipo
Pix
Valor
R$ 215,00
Data do débito
28/11/2026 - 14:04:54
Número de Controle
E6074694820261128170 4A6336UCO96Q
Dados de quem fez a transação
Nome
CICLANO LIMA DA SILVA
CPF
***.567.692-**
Telefones de contato
4002 0022 - Capitais`

const NUBANK = `Comprovante de transferência
28 NOV 2026 - 09:15:33
Valor
R$ 1.500,00
Tipo de transferência
Pix
Destino
Nome
Beltrano Recebedor Silva
CPF
•••.175.262-••
Instituição
NU PAGAMENTOS - IP
Origem
Nome
Maria Aparecida Santos
Instituição
BANCO INTER
CPF
•••.111.222-••
ID da transação:
E18236120202611281215s0a1b2c3d4e`

test('parseBrMoney lê valores brasileiros', () => {
  assert.equal(parseBrMoney('R$ 1.500,00'), 1500)
  assert.equal(parseBrMoney('361,00'), 361)
  assert.equal(parseBrMoney('sem valor'), null)
})

test('comprovante no layout do Banco do Brasil', () => {
  const f = extractPixFields(BB)
  assert.equal(f.amount, 361)
  assert.equal(f.date, '2026-11-24')
  assert.equal(f.time, '12:27:02')
  assert.equal(f.payer.name, 'Fulano de Tal Souza')
  assert.equal(f.payer.document, '***.156.502-**')
  assert.equal(f.payer.institution, 'BCO DO BRASIL S.A.')
  assert.equal(f.receiver.name, 'Loja Exemplo')
  assert.equal(f.receiver.document, '12.345.678/0001-90')
  assert.equal(f.receiver.institution, 'ITAÚ UNIBANCO S.A.')
  assert.equal(f.transactionId, 'E0000000020261124152653324896134')
  assert.equal(f.transactionIdType, 'e2e')
  assert.equal(f.isPix, true)
})

test('comprovante no layout do Bradesco (ID quebrado pelo OCR, data do débito)', () => {
  const f = extractPixFields(BRADESCO)
  assert.equal(f.amount, 215)
  assert.equal(f.date, '2026-11-28')
  assert.equal(f.time, '14:04:54')
  assert.equal(f.payer.name, 'CICLANO LIMA DA SILVA')
  assert.equal(f.payer.document, '***.567.692-**')
  assert.equal(f.payer.institution, 'Bradesco')
  assert.equal(f.receiver.name, 'Beltrano Recebedor Silva')
  assert.equal(f.receiver.institution, 'NU PAGAMENTOS - IP')
  assert.equal(f.transactionId, 'E60746948202611281704A6336UCO96Q')
})

test('comprovante no layout Nubank (Destino/Origem, mês por extenso)', () => {
  const f = extractPixFields(NUBANK)
  assert.equal(f.amount, 1500)
  assert.equal(f.date, '2026-11-28')
  assert.equal(f.time, '09:15:33')
  assert.equal(f.payer.name, 'Maria Aparecida Santos')
  assert.equal(f.payer.institution, 'BANCO INTER')
  assert.equal(f.receiver.name, 'Beltrano Recebedor Silva')
  assert.equal(f.transactionId, 'E18236120202611281215S0A1B2C3D4E')
})

test('sem data legível usa o horário do EndToEnd (UTC -> Brasília)', () => {
  const f = extractPixFields('Pix enviado\nValor R$ 50,00\nE0000000020261124152653324896134')
  assert.equal(f.date, '2026-11-24')
  assert.equal(f.time, '12:26')
})

test('documento ilegível não inventa dados', () => {
  const f = extractPixFields('foto borrada ### ~~ 12')
  assert.equal(f.amount, null)
  assert.equal(f.transactionId, null)
  assert.equal(f.payer.name, null)
  assert.equal(f.legible, false)
})

test('sem EndToEnd usa o número de controle do banco', () => {
  const f = extractPixFields('Comprovante Pix\nValor\nR$ 80,00\nNúmero de controle\n 98765 4321 00\nPagador\nJoão Teste')
  assert.equal(f.transactionId, '98765432100')
  assert.equal(f.transactionIdType, 'controle')
  assert.equal(f.payer.name, 'João Teste')
})
