import test from 'node:test'
import assert from 'node:assert/strict'
import { buildInspectionPrompt } from './inspectionPrompt.js'

const base = {
  company: 'Locadora Exemplo',
  vehicle: 'BYD Dolphin Mini',
  plate: 'UIZ9D65',
  tenant: 'Maria Exemplo',
  contract: 'NB-2026-0001',
  date: '27/11/2026',
  km: 19350,
  previousKm: 18200,
  kmDriven: 1150,
  days: 7,
  nextReviewKm: 20000,
  remainingKm: 650,
  reviewStatusLabel: 'Agendar com prioridade',
  reviewMessage: 'ATENÇÃO — AGENDAR COM PRIORIDADE A REVISÃO DO VEÍCULO.',
  observations: '',
  photoSource: 'Vistoria presencial realizada pela locadora',
  hasPreviousReport: true,
  previousDate: '20/11/2026',
}

test('prompt preenchido com os dados reais da vistoria', () => {
  const prompt = buildInspectionPrompt(base)
  assert.match(prompt, /Empresa: Locadora Exemplo/)
  assert.match(prompt, /Placa: UIZ9D65/)
  assert.match(prompt, /Quilometragem anterior: 18\.200 km/)
  assert.match(prompt, /Quilometragem atual: 19\.350 km/)
  assert.match(prompt, /Quilômetros percorridos: 1\.150 km/)
  assert.match(prompt, /Próxima revisão: 20\.000 km/)
  assert.match(prompt, /Situação da revisão: Agendar com prioridade — ATENÇÃO — AGENDAR COM PRIORIDADE/)
  assert.match(prompt, /Observações do vistoriador: Nenhuma/)
  assert.match(prompt, /vistoria COMPARATIVA/)
  assert.match(prompt, /Entregue o relatório em PDF para download\.$/)
})

test('primeira vistoria não fala em relatório anterior anexado', () => {
  const prompt = buildInspectionPrompt({ ...base, hasPreviousReport: false, previousKm: null, kmDriven: null })
  assert.match(prompt, /PRIMEIRA vistoria/)
  assert.match(prompt, /Quilometragem anterior: Não informado/)
  assert.match(prompt, /Quilômetros percorridos: Não se aplica/)
})

test('prompt nunca leva dado pessoal sensível', () => {
  const prompt = buildInspectionPrompt({ ...base, cpf: '111.444.777-35', cnh: '123' })
  assert.doesNotMatch(prompt, /111\.444\.777-35/)
  assert.doesNotMatch(prompt, /CPF/)
})
