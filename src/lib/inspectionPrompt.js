/**
 * Prompt padronizado enviado ao ChatGPT junto com o material da vistoria.
 * Só leva dados do veículo/vistoria -- nunca CPF, CNH, endereço ou outros
 * documentos pessoais do locatário.
 *
 * Seções A-F = critérios da análise (não mexer sem necessidade).
 * Seção G = modelo visual do relatório final da NB Prime Rent.
 */

const fmt = (value, fallback = 'Não informado') => {
  if (value === null || value === undefined || String(value).trim() === '') return fallback
  return String(value)
}

const km = (value) => (value === null || value === undefined || value === '' ? 'Não informado' : `${Number(value).toLocaleString('pt-BR')} km`)
const kmPerDay = (value) => (value === null || value === undefined ? 'Não se aplica' : `${Number(value).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} km/dia`)

function reviewLines(data) {
  const lines = [`Situação da revisão: ${data.reviewMessage ? `${data.reviewStatusLabel} — ${data.reviewMessage}` : fmt(data.reviewStatusLabel)}`]
  if (data.exceededKm !== null && data.exceededKm !== undefined) {
    lines.push(`Quilometragem excedida: ${km(data.exceededKm)} (REVISÃO PENDENTE)`)
  } else {
    lines.push(`Quilometragem restante para a revisão: ${data.remainingKm === null || data.remainingKm === undefined ? 'Não se aplica' : km(data.remainingKm)}`)
  }
  lines.push(`Progresso até a próxima revisão: ${data.reviewProgress === null || data.reviewProgress === undefined ? 'Não calculável (não desenhar barra de progresso)' : `${data.reviewProgress}%`}`)
  return lines.join('\n\n')
}

const hasAccessories = (data) => !(data.requiredPhotos && data.requiredPhotos < 12)

function accessoryLines(data) {
  if (!hasAccessories(data)) {
    return '\nRegistros fotográficos desta vistoria: 10 (vistoria no modelo anterior, sem os registros de acessórios)\n'
  }
  const missing = data.accessoriesMissing || {}
  const line = (slot, name) =>
    missing[slot] ? `${name}: AUSENTE (sem fotografia) — observação registrada: ${missing[slot]}` : `${name}: fotografia anexada (Foto ${String(slot).padStart(2, '0')})`
  return `\nRegistros fotográficos desta vistoria: 12 (10 do veículo + 2 acessórios)\n\n${line(11, 'Chave/controle do veículo')}\n\n${line(12, 'Kit de reparo de pneus')}\n`
}

const ACCESSORIES_ANALYSIS = `C2. ANÁLISE DOS ACESSÓRIOS

Analise a fotografia da chave/controle do veículo (Foto 11) e a do kit de reparo de pneus (Foto 12):
- Presença do item e se aparenta estar completo;
- Estado de conservação aparente (danos, peças faltando, sujeira excessiva);
- Alterações em relação à vistoria anterior (item que existia e não aparece mais, ou ficou incompleto).

Quando o acessório estiver declarado como AUSENTE nos dados da vistoria, registre-o como "ausente declarado" com a observação informada, compare com a vistoria anterior e recomende a providência (localizar, repor ou confirmar com o locatário). Não conclua nada sobre acessório sem fotografia nem declaração.
Não declare que o kit está funcional ou que a chave funciona: a análise é apenas visual.

`

export function buildInspectionPrompt(data) {
  const comparative = data.hasPreviousReport
    ? `Esta é uma vistoria COMPARATIVA: o relatório da vistoria anterior (${fmt(data.previousDate)}, ${km(data.previousKm)}) está anexado ao final deste mesmo documento, com as fotografias anteriores. Os arquivos atuais estão identificados com a data ${fmt(data.date)}. Não misture fotografias antigas com as atuais.`
    : 'Esta é a PRIMEIRA vistoria registrada deste veículo no sistema: não há relatório anterior para comparação.'

  return `Você atuará como assistente especializado em análise visual de conservação de veículos de uma locadora.

Estou encaminhando o material fotográfico de uma vistoria realizada em um veículo da nossa frota.

Quando houver relatório anterior anexado, utilize-o como referência para realizar uma análise comparativa.

Sua tarefa é analisar as fotografias, identificar as condições aparentes de conservação, apontar possíveis alterações e produzir um relatório profissional em PDF.

${comparative}

DADOS DA VISTORIA

Empresa: ${fmt(data.company)}

Número identificador da vistoria: ${fmt(data.code)}

Tipo de vistoria: ${data.hasPreviousReport ? 'Comparativa' : 'Inicial'}

Veículo (marca e modelo): ${fmt(data.vehicle)}

Placa: ${fmt(data.plate)}

Locatário: ${fmt(data.tenant)}

Contrato: ${fmt(data.contract)}

Data da vistoria: ${fmt(data.date)}

Data da vistoria anterior: ${fmt(data.previousDate, data.hasPreviousReport ? 'Não informado' : 'Não se aplica (primeira vistoria)')}

Quilometragem anterior: ${km(data.previousKm)}

Quilometragem atual (declarada): ${km(data.km)}

Quilômetros percorridos: ${data.kmDriven === null || data.kmDriven === undefined ? 'Não se aplica' : km(data.kmDriven)}

Intervalo entre as vistorias: ${data.days === null || data.days === undefined ? 'Não se aplica' : `${data.days} dia${data.days === 1 ? '' : 's'}`}

Média diária de quilometragem: ${kmPerDay(data.dailyAverage)}
${data.kmDecreased ? '\nALERTA DO SISTEMA: a quilometragem atual é MENOR que a anterior — destacar "VALIDAR QUILOMETRAGEM".\n' : ''}
Próxima revisão: ${km(data.nextReviewKm)}

${reviewLines(data)}

Observações encaminhadas: ${fmt(data.observations, 'Nenhuma')}

Origem das fotografias: ${fmt(data.photoSource)}
${accessoryLines(data)}
Histórico de revisões e manutenções: veja o bloco "HISTÓRICO DE REVISÕES E MANUTENÇÕES" neste material (registros oficiais do sistema).

A. ANÁLISE EXTERNA

Analise individualmente:
- Frente;
- Lateral esquerda;
- Traseira;
- Lateral direita.

Verifique, quando visualmente identificável:
- Arranhões;
- Amassados;
- Riscos;
- Danos na pintura;
- Danos em para-choques;
- Danos em retrovisores;
- Danos em faróis e lanternas;
- Danos aparentes nos vidros;
- Desalinhamentos aparentes;
- Outros sinais de avarias.

Identifique a região do veículo em que cada ocorrência foi observada.

B. ANÁLISE INTERNA

Analise:
- Painel;
- Volante;
- Console;
- Bancos dianteiros;
- Bancos traseiros;
- Revestimentos visíveis;
- Estado geral de limpeza e conservação.

Identifique possíveis:
- Manchas;
- Rasgos;
- Desgastes;
- Sujeira excessiva;
- Danos aparentes;
- Alterações em relação à vistoria anterior.

C. ANÁLISE DOS PNEUS

Analise separadamente:
- Dianteiro esquerdo;
- Dianteiro direito;
- Traseiro esquerdo;
- Traseiro direito.

Verifique:
- Condição visual da banda de rodagem;
- Aparência dos sulcos;
- Desgaste aparente;
- Desgaste irregular;
- Cortes visíveis;
- Deformações aparentes;
- Outros sinais que mereçam atenção.

Não estime a profundidade dos sulcos em milímetros sem uma referência de medição adequada.
Não declare que um pneu está seguro para circulação exclusivamente com base em fotografias.
Quando necessário, recomende inspeção presencial.

${hasAccessories(data) ? ACCESSORIES_ANALYSIS : ''}D. ANÁLISE COMPARATIVA

Quando houver relatório anterior, compare as fotografias correspondentes.

Classifique as ocorrências como:
- Avaria preexistente;
- Possível nova avaria;
- Agravamento aparente de avaria anterior;
- Melhoria observada;
- Sem alteração relevante identificada;
- Não foi possível avaliar.

Considere diferenças de iluminação, ângulo, distância, sujeira e qualidade das imagens.
Não classifique uma diferença de iluminação ou enquadramento automaticamente como nova avaria.
Não atribua responsabilidade ao locatário exclusivamente com base na análise fotográfica.
Quando houver dúvida, informe expressamente a necessidade de conferência presencial.

E. QUILOMETRAGEM E REVISÃO

Apresente:
- Quilometragem anterior;
- Quilometragem atual;
- Quilômetros percorridos;
- Intervalo entre as vistorias${data.days === null || data.days === undefined ? '' : ` (${data.days} dias)`};
- Próxima revisão prevista;
- Quilometragem restante para a revisão${data.remainingKm === null || data.remainingKm === undefined ? '' : ` (${km(data.remainingKm)})`}.

Respeite as informações de revisão fornecidas pelo sistema.

Quando houver alerta de revisão próxima, destacar:
ATENÇÃO — AGENDAR COM PRIORIDADE A REVISÃO DO VEÍCULO.

Quando houver revisão pendente, destacar:
ATENÇÃO — REVISÃO PENDENTE.

REGISTROS OFICIAIS DE MANUTENÇÃO: antes de emitir qualquer recomendação, considere o bloco "HISTÓRICO DE REVISÕES E MANUTENÇÕES" deste material. Ele traz os registros oficiais do sistema (última revisão, próxima revisão programada, situação e serviços realizados desde a última vistoria).
- Não emita alerta de revisão pendente quando a revisão já constar como realizada nesse bloco; use a situação informada ("Em dia", "Revisão próxima" ou "Revisão pendente").
- Considere os serviços e peças substituídas desde a última vistoria ao interpretar diferenças nas fotografias (ex.: pneu ou peça trocada) e não os trate como avaria.
- Manutenção geral não substitui a revisão periódica.

F. CLASSIFICAÇÃO GERAL

Apresente uma classificação visual geral do estado de conservação:
- Excelente;
- Bom;
- Regular;
- Necessita atenção;
- Necessita inspeção presencial prioritária.

Justifique brevemente a classificação.
Não apresentar conclusões mecânicas que não possam ser obtidas por meio das imagens.

G. RELATÓRIO FINAL — MODELO VISUAL DA NB PRIME RENT

Gere o relatório final em PDF seguindo este modelo. O conteúdo técnico vem das análises A a F; o modelo abaixo define a apresentação, a ordem e a identidade visual. Não altere critérios de análise para "caber" no modelo.

G1. FORMATO E IDENTIDADE VISUAL
- Papel A4 retrato; margens de 18 mm nas laterais e 15 mm em cima e embaixo; fundo branco.
- Fonte sem serifa moderna e legível (Helvetica, Arial ou equivalente). Títulos de seção em 12 pt negrito; texto em 9,5 pt; legendas em 8 pt.
- Cores (use com moderação, sem enfeites):
  azul-marinho #0B1F3A para títulos e cabeçalhos de tabela;
  dourado discreto #B8962E só em filetes e detalhes institucionais;
  cinza-claro #E5E7EB para divisões e fundos de tabela;
  verde #15803D = situação satisfatória; âmbar #B45309 = ponto de atenção; vermelho #B91C1C = situação crítica; cinza #6B7280 = não avaliado ou inconclusivo.
- Títulos alinhados à esquerda; textos narrativos justificados; tabelas alinhadas com linhas finas.
- Não crie capa de página inteira: a primeira página já começa com o cabeçalho, a identificação e os indicadores.
- Sem páginas em branco, sem texto cortado, sem elementos sobrepostos. Quando uma tabela, quadro ou fotografia não couber inteira, passe para a página seguinte. Não fixe número de páginas.
- Não repita a mesma conclusão em várias seções.
- O documento precisa ficar legível no celular e na impressão.

G2. CABEÇALHO INSTITUCIONAL (topo da primeira página, compacto)
- À esquerda, em azul-marinho e negrito, com letras espaçadas: NB PRIME RENT. Logo abaixo, em dourado e letra pequena: GESTÃO E MONITORAMENTO DE FROTA. Não invente logotipo.
- À direita: RELATÓRIO DE VISTORIA SEMANAL; Nº ${fmt(data.code)}; Data: ${fmt(data.date)}; Tipo: ${data.hasPreviousReport ? 'Comparativa' : 'Inicial'}${data.hasPreviousReport ? `; Vistoria anterior: ${fmt(data.previousDate)}` : ''}.
- Um filete dourado fino separa o cabeçalho do conteúdo.
- Empresa responsável: ${fmt(data.company)}. Nunca escreva "Empresa não informada".

G3. IDENTIFICAÇÃO DO VEÍCULO E DO LOCATÁRIO
Quadro compacto em duas colunas (rótulo em cinza, valor em preto), com: Marca e modelo; Placa; Locatário; Contrato; Data da vistoria; Data da vistoria anterior; Origem das fotografias; Observações encaminhadas. Informação indisponível = "Não informado". Não invente dados.

G4. RESUMO EXECUTIVO (logo após a identificação)
- Uma faixa de destaque com borda e etiqueta colorida mostrando a SITUAÇÃO GERAL, escolhendo UMA das opções conforme o resultado efetivo da análise:
  SEM ALTERAÇÕES RELEVANTES IDENTIFICADAS (verde);
  PONTOS DE ATENÇÃO IDENTIFICADOS (âmbar);
  NECESSITA INSPEÇÃO PRESENCIAL (âmbar);
  NECESSITA INSPEÇÃO PRESENCIAL PRIORITÁRIA (vermelho).
- Abaixo, no máximo cinco tópicos curtos: principais alterações; possíveis novas avarias; situação da manutenção; pendências relevantes; necessidade de inspeção presencial.
- Não apresente a avaliação fotográfica como garantia de segurança mecânica.

G5. CONTROLE DE QUILOMETRAGEM
- Uma linha de cinco quadros numéricos (valor grande, rótulo pequeno embaixo): Quilometragem anterior | Quilometragem atual | Quilômetros percorridos | Intervalo entre as vistorias | Média diária.
- Use exatamente os valores informados em DADOS DA VISTORIA; não refaça os cálculos.
- Diferencie quilometragem DECLARADA de quilometragem CONFIRMADA: procure o hodômetro na Foto 05 (painel). Se o valor estiver legível e coincidir, escreva "Confirmada pela fotografia do hodômetro"; se não estiver legível, "Declarada — hodômetro não legível na fotografia"; se divergir, destaque em âmbar "Divergência: declarada X km; hodômetro indica Y km — validar".
- Quilometragem menor que a anterior, excessiva para o intervalo ou divergente: destaque em âmbar ou vermelho "VALIDAR QUILOMETRAGEM" e explique em uma linha.

G6. REVISÃO PREVENTIVA
- Quadro com: Quilometragem atual | Próxima revisão | Quilometragem restante (ou Quilometragem excedida) | Situação.
- Barra de progresso horizontal SOMENTE quando "Progresso até a próxima revisão" tiver percentual: verde em "Em dia", âmbar em "Revisão próxima", vermelho em "Revisão pendente". Sem percentual, não desenhe barra.
- Revisão pendente: faixa vermelha com o texto REVISÃO PENDENTE e, abaixo, o valor excedido (ex.: "5.000 km excedidos"). Nunca mostre quilometragem restante negativa.
- Revisão próxima: destaque em âmbar "ATENÇÃO — AGENDAR COM PRIORIDADE A REVISÃO DO VEÍCULO."
- Sem controle de revisão: escreva "Sem controle de revisão cadastrado" em cinza.

G7. QUADRO RESUMIDO DAS CONDIÇÕES DO VEÍCULO
Tabela com três colunas — Componente | Situação | Observação resumida — e estas linhas, nesta ordem: Dianteira; Lateral esquerda; Lateral direita; Traseira; Vidros e retrovisores; Interior; Pneus; ${hasAccessories(data) ? 'Acessórios (chave/controle e kit de reparo de pneus); ' : ''}Revisão preventiva.
Na coluna Situação use somente uma destas etiquetas, com um pequeno marcador colorido:
  Sem alteração aparente (verde); Melhoria identificada (verde); Avaria preexistente (cinza-escuro); Necessita limpeza (âmbar); Necessita verificação (âmbar); Possível agravamento (âmbar); Indício de nova avaria (vermelho); Não avaliado (cinza); Inconclusivo (cinza).
Nunca classifique como satisfatório um componente que as imagens não permitem avaliar. Observação resumida: uma frase curta.

G8. ANÁLISE DETALHADA (seções numeradas)
1. Condições externas — 1.1 Dianteira; 1.2 Traseira; 1.3 Lateral esquerda; 1.4 Lateral direita.
2. Condições internas — painel, bancos, revestimentos, limpeza e demais componentes visíveis.
3. Condições dos pneus — 3.1 Dianteiro esquerdo; 3.2 Dianteiro direito; 3.3 Traseiro esquerdo; 3.4 Traseiro direito.
${hasAccessories(data) ? '3A. Acessórios — chave/controle e kit de reparo de pneus (presença, estado aparente e comparação; acessório ausente declarado = "ausente declarado" com a observação informada).\n' : ''}4. Comparação com a vistoria anterior — separe em: Possíveis novas avarias; Avarias preexistentes; Possíveis agravamentos; Melhorias identificadas; Componentes sem alterações relevantes; Situações inconclusivas. ${data.hasPreviousReport ? '' : 'Como é a primeira vistoria, escreva "Primeira vistoria registrada — sem base de comparação" e registre as avarias preexistentes para servirem de referência na próxima vistoria.'}
5. Providências recomendadas — lista numerada, objetiva, começando pelo que exige intervenção imediata; marque cada item como [IMEDIATA], [PROGRAMAR] ou [ACOMPANHAR].
Preserve o conteúdo técnico produzido pela análise. Indício não é dano confirmado: use "possível", "indício" ou "aparente" quando for o caso.

G9. COMPARATIVO FOTOGRÁFICO DE AVARIAS
${data.hasPreviousReport ? `Crie esta seção somente quando houver indício de nova avaria ou possível agravamento E existir fotografia correspondente no relatório anterior anexado.
- Para cada ponto: a fotografia da vistoria anterior e a da vistoria atual do MESMO componente, lado a lado, com a mesma altura e proporção preservada.
- Rótulos acima das imagens: "ANTERIOR — ${fmt(data.previousDate)}" e "ATUAL — ${fmt(data.date)}".
- Abaixo das imagens, uma observação objetiva sobre a alteração identificada.
- Use somente fotografias reais: as atuais deste material e as do relatório anterior anexado. Não gere, retoque ou altere imagens. Não compare componentes diferentes como se fossem equivalentes.
- Se ângulo, iluminação ou enquadramento não permitirem comparação confiável, escreva "Comparação inconclusiva" e o motivo.
- Não repita todas as fotografias anteriores: mostre apenas os pontos com alteração relevante. Sem pontos assim, omita a seção.` : 'Não se aplica nesta vistoria (primeira vistoria): omita esta seção.'}

G10. CONCLUSÃO E PROVIDÊNCIAS
Texto curto e objetivo com: situação geral do veículo; classificação geral da conservação (item F, com breve justificativa); principais pontos de atenção; necessidade de manutenção; necessidade de inspeção presencial; providências prioritárias (cite as principais, sem repetir a lista inteira do item 5).
Ao final, em letra pequena e cinza, a ressalva exatamente assim:
"Relatório elaborado a partir de análise visual assistida por inteligência artificial, com base nas fotografias e informações disponibilizadas. Não substitui inspeção técnica presencial, não atesta a segurança mecânica do veículo e não determina, isoladamente, responsabilidade por eventuais avarias."
Não apresente o documento como laudo pericial.

G11. ANEXO FOTOGRÁFICO (${hasAccessories(data) ? 'as doze fotografias atuais, salvo acessório declarado ausente' : 'as dez fotografias atuais'})
- Organize por categoria, com subtítulos: VISTA EXTERNA (01 Frente, 02 Lateral esquerda, 03 Traseira, 04 Lateral direita); VISTA INTERNA (05 Painel, 06 Bancos); PNEUS (07 Dianteiro esquerdo, 08 Dianteiro direito, 09 Traseiro esquerdo, 10 Traseiro direito)${hasAccessories(data) ? '; ACESSÓRIOS (11 Chave/controle, 12 Kit de reparo de pneus — para item ausente declarado, mostre o quadro "ITEM AUSENTE" com a observação em vez da foto).' : '.'}
- Grade de duas colunas, preferencialmente até quatro fotografias por página, desde que fiquem legíveis; fotografias com detalhe relevante de avaria podem ocupar a largura inteira.
- Fotografias centralizadas, com a proporção original: não distorça, não recorte indevidamente e não modifique as imagens.
- Legenda curta embaixo de cada foto: número e componente (ex.: "Foto 07 — Pneu dianteiro esquerdo"); Captura: data e hora da captura (ou "não informada"); Inserida: data e hora de envio/cadastro. Use as datas impressas acima de cada fotografia neste material. Acrescente observação específica só quando necessária; não repita textos genéricos em todas as legendas.
- Se o conteúdo da foto não corresponder à posição cadastrada (ex.: a Foto 08 mostra outro pneu), escreva a ressalva em âmbar na legenda.
- Mantenha resolução suficiente para a comparação na próxima vistoria.

G12. RODAPÉ (todas as páginas)
Filete cinza-claro e, em letra pequena: à esquerda "NB PRIME RENT · ${fmt(data.vehicle)} · ${fmt(data.plate)} · Vistoria de ${fmt(data.date)}"; à direita "Página X de Y".

G13. REGRAS GERAIS
É obrigatório manter as fotografias atuais dentro do relatório final, pois esse documento será utilizado como referência na vistoria seguinte.
Preserve também o registro das avarias anteriores que continuarem relevantes.
Não invente informações, avarias ou medições.
Caso não consiga acessar ou analisar alguma fotografia, informe expressamente essa limitação.
O relatório representa uma análise visual assistida por inteligência artificial e não substitui uma vistoria técnica presencial.
Nome sugerido do arquivo: ${fmt(data.reportFileName, 'relatorio_vistoria.pdf')}

Entregue o relatório em PDF para download.`
}
