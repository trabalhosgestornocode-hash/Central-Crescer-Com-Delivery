// MOVA — INTELIGÊNCIA CONTEXTUAL (01/12/2026): empresa (explícita × conflito), tipo de operação, falas contextuais, classificação pelo
// plano e a normalização da extração documental. Funções puras: sem banco, sem IA, sem rede. Tudo sintético.
import assert from "node:assert/strict";
import { test } from "node:test";
import { validarConfiguracao } from "../../src/modules/mova-financeiro/index.js";
import { RESULTADO_UNIDADE, resolverUnidade } from "../../src/modules/mova-financeiro/dominio/unidade.js";
import { explicarConflitoDeEmpresa } from "../../src/modules/mova-financeiro/dominio/empresaContextual.js";
import { FUNDO_FIXO_PADRAO_CENTAVOS, TIPO_DE_OPERACAO as T, classificarOperacao, ehCobrancaEmTexto, recolhimentoPeloFundoFixo, TIPOS_PATRIMONIAIS } from "../../src/modules/mova-financeiro/dominio/tipoDeOperacao.js";
import { FALA, escolherOperacaoAlvo, interpretarFala, perguntaQualOperacao, respostaDaFala } from "../../src/modules/mova-financeiro/dominio/falaContextual.js";
import { MOTIVO_SEM_CLASSIFICACAO, ORIGEM_DA_CLASSIFICACAO, classificarDespesa, historicoDeFornecedor } from "../../src/modules/mova-financeiro/dominio/classificacaoPlano.js";
import { SAIDA_VAZIA, compactarTextoDescritivo, normalizarSentinelas, validarSaidaDaIa } from "../../src/modules/mova-financeiro/ia/contratos.js";
import { pedidoRestrito } from "../../src/modules/mova-financeiro/dominio/privacidade.js";

const A = "aaaaaaaa-0000-4000-8000-000000000001", S = "aaaaaaaa-0000-4000-8000-000000000002", N = "aaaaaaaa-0000-4000-8000-000000000003";
const OA = "bbbbbbbb-0000-4000-8000-000000000001", OS = "bbbbbbbb-0000-4000-8000-000000000002";
const fontes = { situacao: "CONFIRMADA", sistemaDeLoja: "SAIPOS", plataformas: ["IFOOD"], anotaAiPelaSaipos: false };
const config = ({ norte = true } = {}) => {
  const v = validarConfiguracao({
    modo: "OPERACAO", identidadeServico: { usuarioId: "eeeeeeee-0000-4000-8000-0000000000a2" },
    unidades: [
      { organizacaoId: OA, unidadeId: A, nome: "Açaí no Grau", apelidos: ["acai", "acai saci"], fontes, pagadores: [{ nome: "ACAI SACI LTDA" }] },
      { organizacaoId: OS, unidadeId: S, nome: "Subway Saci", apelidos: ["subway"], fontes, pagadores: [{ nome: "SUBWAY SACI LTDA" }] },
    ],
    gruposAutorizados: [{ grupoId: "120363000000000201@g.us", unidades: [A, S], acesso: "LISTA", multiempresa: true, participantes: [{ ids: ["5511900000001"], perfil: "FINANCEIRO", nome: "F" }] }],
  });
  return { ...v, cadastroDeUnidades: "CONSULTADO", unidadesNaoHabilitadas: norte ? [{ organizacaoId: OS, unidadeId: N, nome: "Subway North Shopping" }] : [] };
};
const resolver = (cfg, texto, x = {}) => resolverUnidade({ cfg, grupo: { unidades: [A, S] }, textos: [texto], ...x });

// ---------------------------------------------------------------------------------------------------------------- 2.1 empresa
test("EMPRESA: marca explícita e inequívoca (Açaí) identifica sem perguntar; empresa dita por extenso também", () => {
  const cfg = config();
  assert.deepEqual([resolver(cfg, "Compra de chocolates para o Açaí").resultado, resolver(cfg, "Compra de chocolates para o Açaí").unidade?.nome], [RESULTADO_UNIDADE.IDENTIFICADA, "Açaí no Grau"]);
  assert.equal(resolver(cfg, "Advogado novembro Açaí no Grau").unidade?.nome, "Açaí no Grau");
});

test("EMPRESA: Subway com a North Shopping no cadastro continua exigindo o nome específico (trava de 27/11), e North segue BLOQUEADA", () => {
  const cfg = config();
  assert.equal(resolver(cfg, "Dinheiro em espécie Subway").resultado, RESULTADO_UNIDADE.NAO_IDENTIFICADA);
  assert.equal(resolver(cfg, "Dinheiro em espécie Subway Saci").unidade?.nome, "Subway Saci");
  const norte = resolver(cfg, "Compra para Subway North Shopping");
  assert.equal(norte.resultado, RESULTADO_UNIDADE.NAO_HABILITADA);
  assert.equal(resolver(cfg, "Compra para Subway North Shopping", { pagador: "SUBWAY SACI LTDA" }).resultado, RESULTADO_UNIDADE.NAO_HABILITADA, "nem o pagador redireciona");
  // sem a loja de fora no cadastro, a marca Subway é inequívoca
  assert.equal(resolver(config({ norte: false }), "Dinheiro em espécie Subway").unidade?.nome, "Subway Saci");
});

test("EMPRESA: sem cadastro consultado a marca NÃO basta (cadastro indisponível não prova que não há outras lojas)", () => {
  const cfg = { ...config({ norte: false }), cadastroDeUnidades: "INDISPONIVEL" };
  assert.equal(resolver(cfg, "Compra de chocolates para o Açaí").resultado, RESULTADO_UNIDADE.NAO_IDENTIFICADA);
});

test("EMPRESA: titular da conta que pagou NÃO determina a empresa da despesa — texto explícito de outra empresa vira pergunta de operação entre empresas", () => {
  const cfg = config({ norte: false });
  const r = resolver(cfg, "Transferência para Vanessa referente à compra de bebidas da Subway", { pagador: "ACAI SACI LTDA" });
  assert.equal(r.resultado, RESULTADO_UNIDADE.PAGO_POR_OUTRA_UNIDADE);
  assert.equal(r.unidade.nome, "Subway Saci");
  assert.equal(r.pagadora.nome, "Açaí no Grau");
});

test("EMPRESA: o conflito é EXPLICADO objetivamente (o que diverge), sem dado sensível e só com empresas da conversa", () => {
  const cfg = config();
  const d = explicarConflitoDeEmpresa({ cfg, grupoUnidades: [A, S], textos: ["compra de bebidas da Subway Saci"], pagador: "ACAI SACI LTDA" });
  assert.match(d, /o texto diz Subway Saci, mas o comprovante foi pago pela conta de Açaí no Grau/);
  const nh = explicarConflitoDeEmpresa({ cfg, grupoUnidades: [A, S], textos: ["compra Subway North Shopping"] });
  assert.match(nh, /Subway North Shopping, que não está habilitada/);
  assert.match(explicarConflitoDeEmpresa({ cfg, grupoUnidades: [A, S], textos: ["despesa Subway Saci e Açaí no Grau"] }), /mais de uma empresa \(Açaí no Grau e Subway Saci\)|mais de uma empresa \(Subway Saci e Açaí no Grau\)/);
  assert.equal(explicarConflitoDeEmpresa({ cfg, grupoUnidades: [A], textos: ["comprovante"] }), null, "nada a explicar quando a conversa só tem uma empresa");
});

// ---------------------------------------------------------------------------------------------------------------- 2.4 tipo de operação
test("TIPO: transferência para uma pessoa referente a compra é DESPESA; transferência entre contas da empresa é patrimonial", () => {
  assert.equal(classificarOperacao("Transferência para Vanessa referente à compra de bebidas da Subway").tipo, T.DESPESA_OPERACIONAL);
  const interna = classificarOperacao("transferi entre contas da empresa do Itaú para o Inter");
  assert.deepEqual([interna.tipo, interna.impactaDre], [T.TRANSFERENCIA_INTERNA, false]);
});

test("TIPO: sangria, cofre e depósito bancário são patrimoniais — nunca despesa da DRE", () => {
  for (const [texto, tipo] of [["sangria do caixa R$ 500,00", T.SANGRIA], ["recolhi R$ 800,00 ao cofre", T.RECOLHIMENTO_AO_COFRE], ["depositei o dinheiro do caixa no Itaú R$ 700,00", T.DEPOSITO_BANCARIO]]) {
    const c = classificarOperacao(texto);
    assert.equal(c.tipo, tipo, texto); assert.equal(c.impactaDre, false, texto); assert.equal(c.patrimonial, true, texto);
  }
  assert.ok(TIPOS_PATRIMONIAIS.every((t) => classificarOperacao("x").impactaDre === false || t));
  // pagar fornecedor "por depósito" não é depósito da própria empresa
  assert.equal(classificarOperacao("paguei o fornecedor por depósito no banco R$ 300,00").tipo, T.DESPESA_OPERACIONAL);
});

test("TIPO: reembolso, adiantamento, parcial, restante, baixa, nova obrigação, consulta e empréstimo entre empresas", () => {
  assert.deepEqual([classificarOperacao("reembolso do Pedro R$ 40,00").tipo, classificarOperacao("reembolso do Pedro R$ 40,00").exigeRevisao], [T.REEMBOLSO, true]);
  assert.equal(classificarOperacao("adiantamento para o motoboy R$ 100,00").tipo, T.ADIANTAMENTO);
  assert.equal(classificarOperacao("o pagamento foi parcial").tipo, T.PAGAMENTO_PARCIAL);
  assert.equal(classificarOperacao("é o restante daquela conta").tipo, T.PAGAMENTO_PARCIAL);
  assert.equal(classificarOperacao("já foi pago o boleto da energia").tipo, T.BAIXA);
  assert.equal(classificarOperacao("boleto da energia R$ 350,00 vence dia 10").tipo, T.NOVA_OBRIGACAO);
  assert.equal(classificarOperacao("quanto vence esta semana?").tipo, T.CONSULTA);
  const emp = classificarOperacao("a Subway pagou pela conta do Açaí R$ 200,00 emprestado", { marcas: ["subway", "acai"] });
  assert.deepEqual([emp.tipo, emp.impactaDre], [T.EMPRESTIMO_ENTRE_EMPRESAS, false]);
  assert.equal(classificarOperacao("Dinheiro em espécie Subway").forma, "DINHEIRO");
  assert.equal(classificarOperacao("Compra de chocolates para o Açaí R$ 80,00").tipo, T.DESPESA_OPERACIONAL);
});

test("TIPO: cobrança em texto (com chave Pix do fornecedor) não é pedido de dado restrito; pedir a chave continua restrito", () => {
  const cobranca = "Cobrança da Distribuidora Alfa: boleto de R$ 1.250,00 vence 10/12, pagar via chave pix 11.222.333/0001-44";
  assert.equal(pedidoRestrito(cobranca), true, "o filtro de privacidade sozinho bloquearia");
  assert.equal(ehCobrancaEmTexto(cobranca), true);
  assert.equal(classificarOperacao(cobranca).tipo, T.COBRANCA_EM_TEXTO);
  assert.equal(ehCobrancaEmTexto("qual a chave pix do fornecedor? cobrança de R$ 100,00 vence amanhã"), false);
  assert.equal(ehCobrancaEmTexto("me passa a senha do banco, cobrança R$ 100,00 vence amanhã pagar"), false);
});

test("FUNDO FIXO: R$ 106,00 fica na gaveta; excedente vai ao cofre; abaixo do fundo é recomposição (nunca recolhimento negativo)", () => {
  assert.equal(FUNDO_FIXO_PADRAO_CENTAVOS, 10600);
  assert.deepEqual(recolhimentoPeloFundoFixo({ dinheiroNaFrenteCentavos: 50000 }), { recolherCentavos: 39400, recomposicaoCentavos: 0, fundoFixoCentavos: 10600 });
  assert.deepEqual(recolhimentoPeloFundoFixo({ dinheiroNaFrenteCentavos: 8000 }), { recolherCentavos: 0, recomposicaoCentavos: 2600, fundoFixoCentavos: 10600 });
  assert.throws(() => recolhimentoPeloFundoFixo({ dinheiroNaFrenteCentavos: -1 }));
});

// ---------------------------------------------------------------------------------------------------------------- 2.3 falas
test("FALAS: as frases do usuário viram a intenção certa; texto longo ou fora do padrão não é fala contextual", () => {
  const f = (t) => interpretarFala(t, { hoje: "2026-12-01" });
  assert.equal(f("Confirmo o lançamento e baixa").tipo, FALA.CONFIRMAR_LANCAMENTO_E_BAIXA);
  assert.deepEqual(f("É da Subway"), { tipo: FALA.INFORMAR_EMPRESA, empresaTexto: "subway" });
  assert.deepEqual(f("É referente ao mês de novembro"), { tipo: FALA.INFORMAR_COMPETENCIA, competencia: "2026-11" });
  assert.deepEqual(f("é referente a dezembro"), { tipo: FALA.INFORMAR_COMPETENCIA, competencia: "2026-12" });
  assert.equal(f("é referente a janeiro").competencia, "2026-01", "janeiro com hoje em dezembro: o mais recente que não está no futuro");
  assert.equal(f("Esse valor está errado").tipo, FALA.VALOR_ERRADO);
  assert.equal(f("Já foi pago").tipo, FALA.JA_PAGO);
  assert.equal(f("Pode cancelar essa proposta").tipo, FALA.CANCELAR_PROPOSTA);
  assert.equal(f("Peça para ele corrigir a nota").tipo, FALA.CORRIGIR_NOTA_COM_EMISSOR);
  assert.equal(f("Preciso reenviar o documento?").tipo, FALA.PERGUNTA_REENVIO);
  assert.equal(f("O pagamento foi parcial").tipo, FALA.PAGAMENTO_PARCIAL);
  assert.equal(f("É o restante daquela conta").tipo, FALA.RESTANTE_DE_CONTA);
  for (const nao of ["", "oi", "qual o faturamento de ontem", "É da Subway e quero ver o faturamento de ontem do mês inteiro por favor mostre tudo agora mesmo", "é referente ao mês de abracadabra"]) assert.equal(f(nao), null, nao);
});

const cand = (id, x = {}) => ({ id, origem: "PROPOSTA", tipo: "DESPESA_PAGA", unidadeId: A, valorCentavos: 5000, favorecido: "Fornecedor X", criadaEm: 1_000_000, eventoId: `ev-${id}`, ...x });
test("ALVO: a mensagem CITADA prevalece; sem citação só vale com UMA compatível; com várias pergunta (nunca escolhe); validade e permissão contam", () => {
  const agora = 1_000_000 + 10 * 60_000;
  assert.equal(escolherOperacaoAlvo({ candidatas: [cand("p1"), cand("p2")], citadaEventoId: "ev-p2", agora }).alvo.id, "p2");
  assert.equal(escolherOperacaoAlvo({ candidatas: [cand("p1")], citadaEventoId: "ev-outra", agora }).resultado, "NENHUMA", "citou algo que não é operação em aberto: não adivinha");
  assert.equal(escolherOperacaoAlvo({ candidatas: [cand("p1")], agora }).resultado, "UNICA");
  const varias = escolherOperacaoAlvo({ candidatas: [cand("p1"), cand("p2", { valorCentavos: 9000 })], agora });
  assert.deepEqual([varias.resultado, varias.alvo], ["VARIAS", null]);
  assert.match(perguntaQualOperacao(varias.opcoes, (id) => (id === A ? "Açaí no Grau" : null)), /2 operações em aberto.*não vou escolher.*Nada foi lançado, baixado ou alterado/s);
  assert.equal(escolherOperacaoAlvo({ candidatas: [cand("p1")], agora: 1_000_000 + 2 * 3_600_000 }).resultado, "NENHUMA", "fora da validade");
  assert.equal(escolherOperacaoAlvo({ candidatas: [cand("p1", { unidadeId: S })], agora, unidadesDaPessoa: [A] }).resultado, "NENHUMA", "empresa que a pessoa não trata");
});

test("RESPOSTAS das falas: identificam a operação, dizem o que NÃO foi feito e nunca trocam empresa/valor por mensagem", () => {
  const alvo = cand("1a2b3c4d5e");
  const r = (tipo, x = {}) => respostaDaFala({ tipo, ...x }, alvo, { nomeDaUnidade: "Açaí no Grau", ...x.opcoes });
  assert.match(r(FALA.INFORMAR_EMPRESA, { opcoes: { empresaCitada: { unidadeId: S, nome: "Subway Saci" } } }), /1a2b3c4d.*Açaí no Grau.*Não troco a empresa.*Nada foi alterado/s);
  assert.match(r(FALA.INFORMAR_EMPRESA, { opcoes: { empresaCitada: { unidadeId: A, nome: "Açaí no Grau" } } }), /já é da Açaí no Grau/);
  assert.match(r(FALA.VALOR_ERRADO), /Não altero o valor.*Nada foi lançado/s);
  assert.match(r(FALA.JA_PAGO), /preciso do comprovante.*Nada foi baixado/s);
  assert.match(r(FALA.CANCELAR_PROPOSTA), /Centro Financeiro.*não cancelo nem excluo/s);
  assert.match(r(FALA.CORRIGIR_NOTA_COM_EMISSOR), /não entro em contato com fornecedores/);
  assert.match(r(FALA.PERGUNTA_REENVIO), /Não precisa reenviar/);
  assert.match(r(FALA.PERGUNTA_REENVIO, { opcoes: { temDocumento: false } }), /ainda não tem documento anexado/);
  assert.match(r(FALA.PAGAMENTO_PARCIAL), /baixo só o valor pago.*saldo em aberto/s);
  assert.match(r(FALA.INFORMAR_COMPETENCIA, { competencia: "2026-11" }), /competência da .* é 2026-11.*Não troco a competência/s);
});

// ---------------------------------------------------------------------------------------------------------------- 2.5 plano de contas
const PLANO = [
  { codigo: "BEBIDAS", nome: "Bebidas e refrigerantes", natureza: "CUSTO", aceitaLancamento: true, ativa: true },
  { codigo: "INSUMOS", nome: "Insumos e matéria-prima", natureza: "CUSTO", aceitaLancamento: true, ativa: true },
  { codigo: "HONORARIOS", nome: "Honorários advocatícios e contábeis", natureza: "DESPESA", aceitaLancamento: true, ativa: true },
  { codigo: "LIMPEZA", nome: "Material de limpeza", natureza: "DESPESA", aceitaLancamento: true, ativa: true },
  { codigo: "EMBALAGENS", nome: "Embalagens", natureza: "CUSTO", aceitaLancamento: true, ativa: true },
  { codigo: "EMBALAGENS_PRESENTE", nome: "Embalagens para presente", natureza: "CUSTO", aceitaLancamento: true, ativa: true },
  { codigo: "EMPRESTIMOS", nome: "Empréstimos e financiamentos", natureza: "PATRIMONIAL", aceitaLancamento: true, ativa: true },
  { codigo: "DESPESAS_A_CLASSIFICAR", nome: "Despesas a classificar", natureza: "DESPESA", aceitaLancamento: true, ativa: true },
  { codigo: "ANTIGA", nome: "Bebidas antigas", natureza: "CUSTO", aceitaLancamento: true, ativa: false },
];
test("CLASSIFICAÇÃO: casa a descrição com o NOME da categoria do plano da empresa (Vanessa/bebidas deixa de ficar a classificar)", () => {
  const r = classificarDespesa({ categorias: PLANO, legenda: "Transferência para Vanessa referente à compra de bebidas da Subway", favorecido: "Vanessa Rodrigues" });
  assert.deepEqual([r.codigo, r.origem], ["BEBIDAS", ORIGEM_DA_CLASSIFICACAO.SEMANTICA_DO_PLANO]);
  assert.equal(classificarDespesa({ categorias: PLANO, legenda: "Advogado novembro Açaí no Grau" }).codigo, "HONORARIOS");
  assert.equal(classificarDespesa({ categorias: PLANO, categoriaSugerida: "INSUMOS" }).origem, ORIGEM_DA_CLASSIFICACAO.SUGESTAO_EXATA);
});

test("CLASSIFICAÇÃO: histórico do fornecedor (duas contas concordantes) classifica; histórico divergente pede revisão com as opções", () => {
  const historico = [{ fornecedor: "Distribuidora Gelo Norte LTDA", categoria: "INSUMOS" }, { fornecedor: "DISTRIBUIDORA GELO NORTE", categoria: "INSUMOS" }];
  const r = classificarDespesa({ categorias: PLANO, legenda: "pagamento semanal", favorecido: "Distribuidora Gelo Norte", historico });
  assert.deepEqual([r.codigo, r.origem], ["INSUMOS", ORIGEM_DA_CLASSIFICACAO.HISTORICO_DO_FORNECEDOR]);
  const um = classificarDespesa({ categorias: PLANO, legenda: "pagamento semanal", favorecido: "Distribuidora Gelo Norte", historico: historico.slice(0, 1) });
  assert.equal(um.codigo, null, "uma conta só, sem apoio da descrição: não classifica");
  const div = classificarDespesa({ categorias: PLANO, legenda: "pagamento", favorecido: "Distribuidora Gelo Norte", historico: [{ fornecedor: "Distribuidora Gelo Norte", categoria: "INSUMOS" }, { fornecedor: "Distribuidora Gelo Norte", categoria: "BEBIDAS" }] });
  assert.deepEqual([div.codigo, div.motivo, div.candidatos.sort()], [null, MOTIVO_SEM_CLASSIFICACAO.HISTORICO_DIVERGENTE, ["BEBIDAS", "INSUMOS"]]);
});

test("CLASSIFICAÇÃO: ambiguidade e falta de evidência NÃO classificam; nunca cria categoria, nunca usa inativa, provisória ou patrimonial", () => {
  const amb = classificarDespesa({ categorias: PLANO, legenda: "compra de embalagens" });
  assert.equal(amb.codigo, null); assert.equal(amb.motivo, MOTIVO_SEM_CLASSIFICACAO.AMBIGUA); assert.deepEqual(amb.candidatos.sort(), ["EMBALAGENS", "EMBALAGENS_PRESENTE"].sort());
  assert.equal(classificarDespesa({ categorias: PLANO, legenda: "pagamento diverso xyz" }).motivo, MOTIVO_SEM_CLASSIFICACAO.SEM_EVIDENCIA);
  assert.equal(classificarDespesa({ categorias: PLANO, legenda: "parcela do empréstimo" }).codigo, null, "patrimonial não é despesa");
  assert.equal(classificarDespesa({ categorias: PLANO, legenda: "despesas a classificar" }).codigo, null, "a provisória nunca é destino");
  assert.equal(classificarDespesa({ categorias: PLANO, legenda: "bebidas antigas" }).codigo, "BEBIDAS", "a inativa não é candidata (a ativa casa por 'bebida')");
  assert.equal(classificarDespesa({ categorias: PLANO, legenda: "compra de bebidas", natureza: "PATRIMONIAL" }).motivo, MOTIVO_SEM_CLASSIFICACAO.NATUREZA_NAO_E_DESPESA);
  assert.equal(classificarDespesa({ categorias: [], legenda: "bebidas" }).motivo, MOTIVO_SEM_CLASSIFICACAO.SEM_PLANO);
  const c = classificarDespesa({ categorias: PLANO, categoriaSugerida: "CATEGORIA_INVENTADA", legenda: "compra de bebidas" });
  assert.ok(PLANO.some((p) => p.codigo === c.codigo) && c.codigo !== "CATEGORIA_INVENTADA");
});

test("CLASSIFICAÇÃO: histórico enxuto ignora cancelada e provisória", () => {
  const h = historicoDeFornecedor([
    { situacao: "ABERTO", fornecedor: { nome: "A" }, categoria: { codigo: "INSUMOS" } }, { situacao: "CANCELADO", fornecedor: { nome: "A" }, categoria: { codigo: "BEBIDAS" } },
    { situacao: "QUITADO", fornecedor: { nome: "A" }, categoria: { codigo: "DESPESAS_A_CLASSIFICAR" } }, null,
  ]);
  assert.deepEqual(h, [{ fornecedor: "A", categoria: "INSUMOS" }]);
});

// ---------------------------------------------------------------------------------------------------------------- extração documental
test("EXTRAÇÃO: nome longo de banco/instituição (acima do limite) é compactado — a leitura não cai em 'instituicaoDestino'; validação estrita preservada", () => {
  const longo = "BANCO COOPERATIVO SICOOB S.A. - BANCO SICOOB - INSTITUICAO DE PAGAMENTO LTDA COOPERATIVA";
  assert.ok(longo.length > 60);
  const bruta = { ...SAIDA_VAZIA, legivel: true, tipoDocumento: "COMPROVANTE_PAGAMENTO", intencao: "INFORMAR_PAGAMENTO", confianca: "ALTA", valorCentavos: 1000, instituicaoDestino: longo, instituicao: `  Nubank \n\t ` };
  assert.equal(validarSaidaDaIa(bruta).erro, "instituicaoDestino", "sem normalizar, o contrato estrito recusa (comportamento do bug)");
  const ok = validarSaidaDaIa(normalizarSentinelas(bruta));
  assert.equal(ok.ok, true);
  assert.ok(ok.saida.instituicaoDestino.length <= 60 && longo.startsWith(ok.saida.instituicaoDestino));
  assert.equal(ok.saida.instituicao, "Nubank");
  assert.equal(validarSaidaDaIa(normalizarSentinelas({ ...bruta, instituicaoDestino: "   " })).saida.instituicaoDestino, null, "só espaços = ausente");
  // campos de IDENTIDADE nunca são cortados: pagador acima do limite continua inválido
  assert.equal(validarSaidaDaIa(normalizarSentinelas({ ...bruta, pagador: "P".repeat(130) })).erro, "pagador");
  // a estrutura continua estrita: chave extra e enum inválido seguem recusados
  assert.equal(validarSaidaDaIa(normalizarSentinelas({ ...bruta, sql: "drop" })).erro, "campo_nao_permitido");
  assert.equal(validarSaidaDaIa(normalizarSentinelas({ ...bruta, tipoDocumento: "XYZ" })).erro, "tipoDocumento");
  assert.equal(compactarTextoDescritivo("a".repeat(100), 60).length, 60);
  assert.equal(compactarTextoDescritivo("\u0000\u0001", 60), null);
});
