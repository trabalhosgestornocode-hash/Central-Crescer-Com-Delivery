// Formulário de APLICAÇÃO da mentoria — fonte ÚNICA das perguntas, usada pela validação do servidor e pela tela pública.
//
// Reproduz o formulário oficial (Google Forms "Formulário de Aplicação/Diagnóstico de Crescimento"), conferido em
// 02/12/2026: as MESMAS 17 perguntas, os MESMOS textos e alternativas, TODAS obrigatórias. Nada foi removido, nenhum
// campo deixou de ser obrigatório e o faturamento continua sendo o VALOR informado (não faixa). A faixa usada nos
// filtros da central comercial é calculada internamente e nunca aparece para o interessado.
// Regra do formulário oficial: 1 formulário = 1 restaurante.

export const FORMULARIO_VERSAO = "google-forms-2026-12-02";

export const ETAPAS = Object.freeze([
  { id: "identificacao", titulo: "Identificação", descricao: "Quem está preenchendo." },
  { id: "restaurante", titulo: "Informações do restaurante", descricao: "1 formulário = 1 restaurante." },
  { id: "operacao", titulo: "Operação e logística", descricao: "Como as entregas funcionam hoje." },
  { id: "financeiro", titulo: "Desempenho financeiro", descricao: "Valores do mês passado, deste restaurante." },
  { id: "gestao", titulo: "Gestão e maturidade", descricao: "Como você acompanha os números." },
  { id: "objetivos", titulo: "Desafios e objetivos", descricao: "O que você quer resolver." },
]);

const LOGISTICA = ["Trabalho com entregadores próprios", "Trabalho com a logística do iFood", "Trabalho com logística terceirizada",
  "Trabalho com logística própria + terceirizada", "Não faço entrega ainda"];
const CANAIS = ["iFood e venda direta (Anota AI, por exemplo)", "iFood, 99 food e venda direta", "Apenas iFood", "Apenas venda direta", "Outros"];
const DRE = ["Sim", "Acompanho, mas os números não batem", "Controlo meu financeiro pela conta bancária", "Não tenho esses relatórios"];
const PRIORIDADE = [
  "CMV, Estoque, Processos, Padronização, Controle, Eficiencia, Perdas, Indicadores, Planejamento e Fluxo.",
  "Indicadores, Gestão, Capacidade, DRE, Fluxo de Caixa, Prestação de Contas, Receita, Despesas, Rentabilidade e Orçamento.",
  "Cardápio, Conversões, Promoções, Marketing, Delivery, Faturamento, Atração, Clientes, Estratégia e Meta ADS.",
];

/** tipo: texto | paragrafo | telefone | email | inteiro | moeda | instagram | escolha. `max` em caracteres. */
export const PERGUNTAS = Object.freeze([
  { id: "nome", etapa: "identificacao", tipo: "texto", max: 120, rotulo: "Digite abaixo seu nome:" },
  { id: "whatsapp", etapa: "identificacao", tipo: "telefone", max: 20, rotulo: "Digite abaixo seu DDD + WhatsApp:", exemplo: "(86)988776655" },
  { id: "email", etapa: "identificacao", tipo: "email", max: 160, rotulo: "Digite abaixo o seu e-mail:" },
  { id: "restaurante", etapa: "restaurante", tipo: "texto", max: 120, rotulo: "Digite abaixo o nome do seu restaurante:", exemplo: "Subway Saci Teresina" },
  { id: "endereco", etapa: "restaurante", tipo: "paragrafo", max: 300, rotulo: "Digite abaixo o endereço completo do seu restaurante:" },
  { id: "qtdRestaurantes", etapa: "restaurante", tipo: "inteiro", min: 1, maxValor: 9999, rotulo: "Quantos restaurantes você tem?" },
  { id: "qtdComDelivery", etapa: "restaurante", tipo: "inteiro", min: 0, maxValor: 9999, rotulo: "Dos restaurantes que você tem, quantos deles tem delivery?" },
  { id: "instagram", etapa: "restaurante", tipo: "instagram", max: 80, rotulo: "Qual o Instagram do seu restaurante?" },
  { id: "logistica", etapa: "operacao", tipo: "escolha", opcoes: LOGISTICA, rotulo: "Como funciona a logística das suas entregas?" },
  { id: "canais", etapa: "operacao", tipo: "escolha", opcoes: CANAIS, rotulo: "Selecione os seus canais de venda de delivery atualmente." },
  { id: "faturamentoDelivery", etapa: "financeiro", tipo: "moeda", rotulo: "Digite o faturamento no delivery desse restaurante no mês passado:", exemplo: "R$234.895,05" },
  { id: "faturamentoSalao", etapa: "financeiro", tipo: "moeda", rotulo: "Digite o faturamento no salão desse restaurante no mês passado:", exemplo: "R$102.782,54" },
  { id: "funcionarios", etapa: "operacao", tipo: "inteiro", min: 0, maxValor: 99999, rotulo: "Quantos funcionários tem nesse restaurante?" },
  { id: "dre", etapa: "gestao", tipo: "escolha", opcoes: DRE, rotulo: "Você acompanha relatórios de DRE e Fluxo de Caixa?" },
  { id: "prioridade", etapa: "gestao", tipo: "escolha", opcoes: PRIORIDADE, rotulo: "Se você pudesse escolher uma dessas opções para resolver suas principais necessidades, qual você escolheria 1°?" },
  { id: "desafio", etapa: "objetivos", tipo: "paragrafo", max: 2000, rotulo: "Qual é o principal desafio ou dificuldade no seu delivery?" },
  { id: "objetivo", etapa: "objetivos", tipo: "paragrafo", max: 2000, rotulo: "Qual o seu principal objetivo no delivery?" },
]);

/** Rótulos curtos das alternativas de prioridade (só para a central interna). */
export const PRIORIDADE_CURTA = Object.freeze({ [PRIORIDADE[0]]: "Operação e custos", [PRIORIDADE[1]]: "Gestão e finanças", [PRIORIDADE[2]]: "Vendas e marketing" });

/** Faixa INTERNA do faturamento informado (filtro e distribuição da central; nunca exibida ao interessado). */
export function faixaFaturamento(centavos) {
  if (centavos == null) return null;
  const r = centavos / 100;
  if (r < 30_000) return "ate_30k";
  if (r < 80_000) return "30k_80k";
  if (r < 150_000) return "80k_150k";
  if (r < 300_000) return "150k_300k";
  return "acima_300k";
}
export const FAIXAS = Object.freeze({ ate_30k: "Até R$ 30 mil", "30k_80k": "R$ 30–80 mil", "80k_150k": "R$ 80–150 mil", "150k_300k": "R$ 150–300 mil", acima_300k: "Acima de R$ 300 mil" });

/** Versão pública (sem nada interno) para a tela do formulário. */
export const definicaoPublica = () => ({ versao: FORMULARIO_VERSAO, etapas: ETAPAS, perguntas: PERGUNTAS.map(({ id, etapa, tipo, rotulo, exemplo, opcoes, max, min, maxValor }) => ({ id, etapa, tipo, rotulo, exemplo, opcoes, max, min, maxValor })) });
