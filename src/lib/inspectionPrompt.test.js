import test from 'node:test'
import assert from 'node:assert/strict'
import { buildInspectionPrompt } from './inspectionPrompt.js'

const base = {
  company: 'Locadora Exemplo',
  code: 'VS-UIZ9D65-20261127',
  vehicle: 'BYD Dolphin Mini',
  plate: 'UIZ9D65',
  tenant: 'Maria Exemplo',
  contract: 'NB-2026-0001',
  date: '27/11/2026',
  km: 19350,
  previousKm: 18200,
  kmDriven: 1150,
  days: 7,
  dailyAverage: 164.3,
  nextReviewKm: 20000,
  remainingKm: 650,
  exceededKm: null,
  reviewProgress: 97,
  reviewStatusLabel: 'Agendar com prioridade',
  reviewMessage: 'ATENÇÃO — AGENDAR COM PRIORIDADE A REVISÃO DO VEÍCULO.',
  observations: '',
  photoSource: 'Vistoria presencial realizada pela locadora',
  hasPreviousReport: true,
  previousDate: '20/11/2026',
  reportFileName: 'VISTORIA_UIZ9D65_2026-11-27.pdf',
}

test('prompt preenchido com os dados reais da vistoria', () => {
  const prompt = buildInspectionPrompt(base)
  assert.match(prompt, /Empresa: Locadora Exemplo/)
  assert.match(prompt, /Número identificador da vistoria: VS-UIZ9D65-20261127/)
  assert.match(prompt, /Tipo de vistoria: Comparativa/)
  assert.match(prompt, /Placa: UIZ9D65/)
  assert.match(prompt, /Data da vistoria anterior: 20\/11\/2026/)
  assert.match(prompt, /Quilometragem anterior: 18\.200 km/)
  assert.match(prompt, /Quilometragem atual \(declarada\): 19\.350 km/)
  assert.match(prompt, /Quilômetros percorridos: 1\.150 km/)
  assert.match(prompt, /Intervalo entre as vistorias: 7 dias/)
  assert.match(prompt, /Média diária de quilometragem: 164,3 km\/dia/)
  assert.match(prompt, /Próxima revisão: 20\.000 km/)
  assert.match(prompt, /Situação da revisão: Agendar com prioridade — ATENÇÃO — AGENDAR COM PRIORIDADE/)
  assert.match(prompt, /Quilometragem restante para a revisão: 650 km/)
  assert.match(prompt, /Progresso até a próxima revisão: 97%/)
  assert.match(prompt, /Observações encaminhadas: Nenhuma/)
  assert.match(prompt, /vistoria COMPARATIVA/)
  assert.match(prompt, /Entregue o relatório em PDF para download\.$/)
})

test('modelo visual: identidade, seções e ressalva obrigatória', () => {
  const prompt = buildInspectionPrompt(base)
  for (const piece of [
    'NB PRIME RENT',
    'GESTÃO E MONITORAMENTO DE FROTA',
    'RELATÓRIO DE VISTORIA SEMANAL; Nº VS-UIZ9D65-20261127',
    '#0B1F3A',
    'SEM ALTERAÇÕES RELEVANTES IDENTIFICADAS',
    'NECESSITA INSPEÇÃO PRESENCIAL PRIORITÁRIA',
    'QUADRO RESUMIDO DAS CONDIÇÕES DO VEÍCULO',
    'Indício de nova avaria (vermelho)',
    'COMPARATIVO FOTOGRÁFICO DE AVARIAS',
    '"ANTERIOR — 20/11/2026" e "ATUAL — 27/11/2026"',
    'Grade de duas colunas',
    'Página X de Y',
    'NB PRIME RENT · BYD Dolphin Mini · UIZ9D65 · Vistoria de 27/11/2026',
    'não determina, isoladamente, responsabilidade por eventuais avarias.',
    'Não apresente o documento como laudo pericial.',
    'Nunca escreva "Empresa não informada"',
  ]) {
    assert.ok(prompt.includes(piece), `faltou: ${piece}`)
  }
})

test('revisão vencida: mostra o excedido e nunca km restante negativo', () => {
  const prompt = buildInspectionPrompt({ ...base, remainingKm: null, exceededKm: 5000, reviewProgress: 100, reviewStatusLabel: 'Revisão pendente', reviewMessage: 'ATENÇÃO — REVISÃO PENDENTE.' })
  assert.match(prompt, /Quilometragem excedida: 5\.000 km \(REVISÃO PENDENTE\)/)
  assert.doesNotMatch(prompt, /-5\.000/)
  assert.doesNotMatch(prompt, /Quilometragem restante para a revisão: /)
})

test('sem intervalo de revisão: não pede barra de progresso', () => {
  const prompt = buildInspectionPrompt({ ...base, reviewProgress: null })
  assert.match(prompt, /Progresso até a próxima revisão: Não calculável \(não desenhar barra de progresso\)/)
})

test('km menor que a anterior gera alerta de validação', () => {
  const prompt = buildInspectionPrompt({ ...base, km: 18000, kmDriven: -200, dailyAverage: null, kmDecreased: true })
  assert.match(prompt, /ALERTA DO SISTEMA: a quilometragem atual é MENOR que a anterior/)
})

test('primeira vistoria não fala em relatório anterior anexado nem em comparativo', () => {
  const prompt = buildInspectionPrompt({ ...base, hasPreviousReport: false, previousDate: null, previousKm: null, kmDriven: null, days: null, dailyAverage: null })
  assert.match(prompt, /PRIMEIRA vistoria/)
  assert.match(prompt, /Tipo de vistoria: Inicial/)
  assert.match(prompt, /Data da vistoria anterior: Não se aplica \(primeira vistoria\)/)
  assert.match(prompt, /Quilometragem anterior: Não informado/)
  assert.match(prompt, /Quilômetros percorridos: Não se aplica/)
  assert.match(prompt, /Não se aplica nesta vistoria \(primeira vistoria\): omita esta seção\./)
  assert.doesNotMatch(prompt, /"ANTERIOR — /)
})

test('prompt nunca leva dado pessoal sensível', () => {
  const prompt = buildInspectionPrompt({ ...base, cpf: '111.444.777-35', cnh: '123' })
  assert.doesNotMatch(prompt, /111\.444\.777-35/)
  assert.doesNotMatch(prompt, /CPF/)
})

test('12 registros: acessórios entram na análise, no anexo e na tabela', () => {
  const prompt = buildInspectionPrompt({ ...base, requiredPhotos: 12, accessoriesMissing: {} })
  assert.match(prompt, /Registros fotográficos desta vistoria: 12/)
  assert.match(prompt, /Chave\/controle do veículo: fotografia anexada \(Foto 11\)/)
  assert.match(prompt, /Kit de reparo de pneus: fotografia anexada \(Foto 12\)/)
  assert.match(prompt, /C2\. ANÁLISE DOS ACESSÓRIOS/)
  assert.match(prompt, /Acessórios \(chave\/controle e kit de reparo de pneus\)/)
  assert.match(prompt, /ACESSÓRIOS \(11 Chave\/controle, 12 Kit de reparo de pneus/)
  assert.match(prompt, /as doze fotografias atuais/)
})

test('acessório ausente vai declarado no prompt, com a observação', () => {
  const prompt = buildInspectionPrompt({ ...base, requiredPhotos: 12, accessoriesMissing: { 12: 'Kit não veio no carro' } })
  assert.match(prompt, /Kit de reparo de pneus: AUSENTE \(sem fotografia\) — observação registrada: Kit não veio no carro/)
  assert.match(prompt, /Chave\/controle do veículo: fotografia anexada/)
})

test('vistoria antiga (10 fotos) mantém o modelo anterior, sem acessórios', () => {
  const prompt = buildInspectionPrompt({ ...base, requiredPhotos: 10 })
  assert.match(prompt, /Registros fotográficos desta vistoria: 10 \(vistoria no modelo anterior/)
  assert.doesNotMatch(prompt, /C2\. ANÁLISE DOS ACESSÓRIOS/)
  assert.match(prompt, /as dez fotografias atuais/)
  assert.doesNotMatch(prompt, /Foto 11/)
})

test('regras de manutenção no prompt: usar registros oficiais e não alertar revisão já feita', () => {
  const prompt = buildInspectionPrompt(base)
  assert.match(prompt, /HISTÓRICO DE REVISÕES E MANUTENÇÕES/)
  assert.match(prompt, /Não emita alerta de revisão pendente quando a revisão já constar como realizada/)
  assert.match(prompt, /Manutenção geral não substitui a revisão periódica/)
})
