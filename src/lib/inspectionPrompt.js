/**
 * Prompt padronizado enviado ao ChatGPT junto com o material da vistoria.
 * Só leva dados do veículo/vistoria -- nunca CPF, CNH, endereço ou outros
 * documentos pessoais do locatário.
 */

const fmt = (value, fallback = 'Não informado') => {
  if (value === null || value === undefined || String(value).trim() === '') return fallback
  return String(value)
}

const km = (value) => (value === null || value === undefined || value === '' ? 'Não informado' : `${Number(value).toLocaleString('pt-BR')} km`)

export function buildInspectionPrompt(data) {
  const reviewLine = data.reviewMessage ? `${data.reviewStatusLabel} — ${data.reviewMessage}` : fmt(data.reviewStatusLabel)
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

Veículo: ${fmt(data.vehicle)}

Placa: ${fmt(data.plate)}

Locatário: ${fmt(data.tenant)}

Contrato: ${fmt(data.contract)}

Data da vistoria: ${fmt(data.date)}

Quilometragem anterior: ${km(data.previousKm)}

Quilometragem atual: ${km(data.km)}

Quilômetros percorridos: ${data.kmDriven === null || data.kmDriven === undefined ? 'Não se aplica' : km(data.kmDriven)}

Próxima revisão: ${km(data.nextReviewKm)}

Situação da revisão: ${reviewLine}

Observações do vistoriador: ${fmt(data.observations, 'Nenhuma')}

Origem das fotografias: ${fmt(data.photoSource)}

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

D. ANÁLISE COMPARATIVA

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

Quando houver revisão vencida, destacar:
ATENÇÃO — REVISÃO VENCIDA.

F. CLASSIFICAÇÃO GERAL

Apresente uma classificação visual geral do estado de conservação:
- Excelente;
- Bom;
- Regular;
- Necessita atenção;
- Necessita inspeção presencial prioritária.

Justifique brevemente a classificação.
Não apresentar conclusões mecânicas que não possam ser obtidas por meio das imagens.

G. RELATÓRIO FINAL

Gere um arquivo PDF profissional, organizado, legível e pronto para armazenamento no sistema NB Prime Rent, com a estrutura abaixo (use estes títulos):

RELATÓRIO DE VISTORIA SEMANAL — identificação do veículo e da locação.
RESUMO DA VISTORIA — apresentação objetiva dos principais resultados.
QUILOMETRAGEM E REVISÃO — controle da utilização e manutenção preventiva.
ANÁLISE EXTERNA — condições da carroceria e componentes visíveis.
ANÁLISE INTERNA — conservação e limpeza.
ANÁLISE DOS PNEUS — avaliação visual individual.
COMPARAÇÃO COM A VISTORIA ANTERIOR — alterações identificadas (quando houver).
PONTOS DE ATENÇÃO — possíveis avarias e providências recomendadas.
CONCLUSÃO — classificação geral da conservação.
ANEXO FOTOGRÁFICO — as dez fotografias atuais, identificadas e organizadas.

O relatório deverá conter obrigatoriamente:
1. Identificação da empresa.
2. Identificação do veículo.
3. Identificação da vistoria.
4. Resumo executivo.
5. Quilometragem e revisão preventiva.
6. Análise externa.
7. Análise interna.
8. Análise individual dos quatro pneus.
9. Comparação com a vistoria anterior, quando disponível.
10. Relação das avarias identificadas.
11. Recomendações e providências.
12. Classificação geral.
13. Conclusão.
14. Anexo fotográfico completo da vistoria atual.

O anexo fotográfico deverá conter as dez fotografias atuais, devidamente identificadas.
As fotografias deverão preservar resolução suficiente para permitir a comparação na próxima vistoria.

É obrigatório manter as fotografias atuais dentro do relatório final, pois esse documento será utilizado como referência na vistoria seguinte.

Preserve também o registro das avarias anteriores que continuarem relevantes.

Utilize uma apresentação profissional, evitando páginas desnecessárias, sem comprometer a qualidade das imagens.

Não invente informações, avarias ou medições.
Caso não consiga acessar ou analisar alguma fotografia, informe expressamente essa limitação.

O relatório representa uma análise visual assistida por inteligência artificial e não substitui uma vistoria técnica presencial.

Entregue o relatório em PDF para download.`
}
