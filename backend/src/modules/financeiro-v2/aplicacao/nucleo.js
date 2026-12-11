// Montagem do núcleo Financeiro v2. Recebe as dependências por injeção; não lê ambiente, banco nem rede.
import { randomUUID } from "node:crypto";
import { exigirRepositorio } from "../contratos/repositorio.js";
import { criarPoliticaDeEscopo } from "../dominio/contexto.js";
import { criarBase } from "./base.js";
import { operacoesDeAbertura } from "./abertura.js";
import { operacoesDeTaxasContratadas } from "./taxasContratadas.js";
import { operacoesDeFechamentoManual } from "./fechamentoManual.js";
import { operacoesDeCaixaFisico } from "./caixaFisico.js";
import { operacoesDeCoberturaDeImportacoes } from "./coberturaImportacoes.js";
import { operacoesDoCanalSaipos } from "./canalSaipos.js";
import { operacoesDeMovimentosDeCaixa } from "./movimentosDeCaixa.js";
import { operacoesDeSangriasComoDespesa } from "./sangriasComoDespesa.js";
import { operacoesDePrestacaoDeSangria } from "./prestacaoDeSangria.js";
import { operacoesEntreEmpresas } from "./intercompany.js";
import { operacoesDeDespesasCompartilhadas } from "./despesasCompartilhadas.js";
import { operacoesDeColaboradores } from "./colaboradores.js";
import { operacoesDoCanalPlataforma } from "./canalPlataforma.js";
import { operacoesDaComparacaoDeFontes } from "./comparacaoFontes.js";
import { operacoesDoResultadoDeImportacao } from "./resultadoImportacao.js";
import { operacoesDoCalendarioFaturamento } from "./calendarioFaturamento.js";
import { operacoesDoFaturamentoDiario } from "./faturamentoDiario.js";
import { operacoesDoPainelDeFechamento } from "./painelFechamento.js";
import { operacoesDeImportacoesPorCanal } from "./importacoesPorCanal.js";
import { operacoesDeFontesDeFaturamento } from "./fontesDeFaturamento.js";
import { operacoesDaConferenciaSwf } from "./conferenciaSwf.js";
import { operacoesDeSangriasSwf } from "./sangriasSwf.js";
import { operacoesDoDemonstrativoIfood } from "./demonstrativoIfood.js";
import { operacoesDaConciliacaoIfood } from "./conciliacaoIfood.js";
import { operacoesDoRelatorio99Food } from "./relatorio99Food.js";
import { operacoesDeCaixa } from "./caixa.js";
import { operacoesDeCompetencia } from "./competencias.js";
import { operacoesDeConciliacao } from "./conciliacao.js";
import { operacoesDeDocumentos } from "./documentos.js";
import { operacoesEconomicas } from "./economico.js";
import { operacoesDeImportacao } from "./importacoes.js";
import { operacoesDeAcesso } from "./acessos.js";
import { operacoesDeConfiguracao } from "./configuracoes.js";
import { operacoesDeCofreDocumental } from "./cofreDocumental.js";
import { operacoesDeFormacao } from "./formacao.js";
import { operacoesDaConciliacaoBancaria } from "./conciliacaoBancaria.js";
import { operacoesDeApuracao } from "./apuracao.js";
import { operacoesDeTesouraria } from "./tesouraria.js";
import { operacoesDeVendasERecebimentos } from "./vendasRecebimentos.js";
import { operacoesDeConferencias } from "./conferencias.js";
import { criarRegistroDeFontes } from "../importacao/fontes/index.js";
import { criarRegistroDeAcessosNegadosMemoria } from "../infra/cofreDisco.js";
import { operacoesDePlano } from "./plano.js";
import { operacoesDeVendas } from "./vendas.js";
import { operacoesDeReclassificacao } from "./reclassificacao.js";
import { operacoesDeContaAPagarEstreita } from "./contaAPagarEstreita.js";
import { operacoesDeEvidencias } from "./evidencias.js";
import { operacoesDeBaixaPorExtrato } from "./baixaPorExtrato.js";
import { operacoesDeBaixaPorComprovante } from "./baixaPorComprovante.js";
import { operacoesDeDespesaPagaPorComprovante } from "./despesaPagaPorComprovante.js";
import { operacoesDeBaixaAgrupada } from "./baixaAgrupada.js";
import { operacoesDeEntregadoresProprios } from "./entregadoresProprios.js";
import { operacoesDeExtras } from "./extrasEntregadores.js";
import { operacoesDeQuantidadesDeEntregas } from "./quantidadesDeEntregas.js";

/**
 * @param {object} deps
 * @param {{transacao:Function, leitura:Function}} deps.repositorio adaptador da porta em contratos/repositorio.js
 * @param {Array<{organizacaoId:string, unidadeId:string}>} deps.escoposAutorizados pares em que o núcleo pode operar (obrigatório)
 * @param {() => Date} [deps.relogio]
 * @param {() => string} [deps.gerarId]
 * @param {string} [deps.fuso] fuso da data civil da operação
 * @param {object} [deps.cofre] cofre PRIVADO de documentos (contratos/cofre.js); sem ele, importações ficam indisponíveis
 * @param {object} [deps.fontes] registro de adaptadores de fonte (padrão: todos os da Execução 02)
 * @param {(escopo:object, fonte:string) => string[]|null} [deps.estabelecimentosDaUnidade] códigos de estabelecimento de cada unidade
 * @param {{registrar:Function}} [deps.acessosNegados] onde registrar tentativas de leitura negadas (padrão: memória)
 * @param {boolean} [deps.exigirConcessaoPersistida] 06D: confere a permissão contra a concessão GRAVADA em cada operação
 * @param {{verificar:(ato:object)=>Promise<{ok:boolean, autoridadeId?:string, nivelAutenticacao?:string}>}} [deps.autoridadeDeProvisionamento]
 *        06D/07B: autoridade externa, já autenticada (aal2), que atesta o administrador inicial de uma unidade
 * @param {{fonte?:object, inicioDaOperacao?:string|null, cofreDeNotas?:object|null}} [deps.entregadores] apuração do parser (porta), primeira semana automática e cofre durável das notas
 * @param {boolean} [deps.cargaCompletaDeReferencia] 07B — SOMENTE testes de equivalência: as telas otimizadas voltam a
 *        ler o histórico inteiro, para comparar o resultado com a carga dirigida
 * @param {boolean} [deps.conferirCargaDirigida] 08C — SOMENTE testes: cada consulta otimizada também calcula com a carga
 *        completa e falha (INTEGRIDADE_VIOLADA) se o resultado diferir
 */
export function criarNucleoFinanceiro({
  repositorio, escoposAutorizados, relogio = () => new Date(), gerarId = randomUUID, fuso = "America/Sao_Paulo",
  cofre = null, fontes = criarRegistroDeFontes(), estabelecimentosDaUnidade = null, acessosNegados = criarRegistroDeAcessosNegadosMemoria(),
  exigirConcessaoPersistida = false, autoridadeDeProvisionamento = null, cargaCompletaDeReferencia = false, conferirCargaDirigida = false,
  entregadores = null, despesasCompartilhadas = false, conciliacaoExperimental = false, cifraDeDadosPessoais = null,
}) {
  exigirRepositorio(repositorio);
  const politica = criarPoliticaDeEscopo(escoposAutorizados);
  const base = criarBase({ repositorio, politica, relogio, gerarId, fuso, exigirConcessaoPersistida, despesasCompartilhadas, conciliacaoExperimental });
  const operacoes = {
    ...operacoesDePlano(base),
    ...operacoesEconomicas(base),
    ...operacoesDeReclassificacao(base),
    ...operacoesDeContaAPagarEstreita(base), // 28/11 (0037) MOVA Operador Financeiro fase 2
    ...operacoesDeVendas(base),
    ...operacoesDeCaixa(base),
    ...operacoesDeDocumentos(base),
    ...operacoesDeConciliacao(base),
    ...operacoesDeImportacao(base, { cofre, fontes, estabelecimentosDaUnidade, acessosNegados }),
    ...operacoesDeAcesso(base, { politica, autoridade: autoridadeDeProvisionamento, acessosNegados }),
    ...operacoesDeConfiguracao(base),
    ...operacoesDeCofreDocumental(base, { cofre, acessosNegados }),
    ...operacoesDeEvidencias(base, { cofre }),
    ...operacoesDeBaixaPorExtrato(base),
    ...operacoesDeBaixaPorComprovante(base),
    ...operacoesDeDespesaPagaPorComprovante(base, { cofre }),
    ...operacoesDeBaixaAgrupada(base),
    ...operacoesDeEntregadoresProprios(base, { acessosNegados, ...(entregadores ?? {}) }),
    ...operacoesDeExtras(base),
    ...operacoesDeQuantidadesDeEntregas(base, { fonte: entregadores?.fonte ?? null }),
    ...operacoesDeFormacao(base),
    ...operacoesDaConciliacaoBancaria(base, operacoesDeFormacao(base)), // 04/12: Central de Conciliação Bancária
    ...operacoesDeAbertura(base),
    ...operacoesDeTaxasContratadas(base),
    ...operacoesDeFechamentoManual(base),
    ...operacoesDeCaixaFisico(base, { cofre }), // Financeiro 3.0 (0038): envelope, conferência, cofre e depósitos
    ...operacoesDeCoberturaDeImportacoes(base), // Financeiro 3.0: calendário de cobertura das importações
    ...operacoesDoCanalSaipos(base),
    ...operacoesDeMovimentosDeCaixa(base),
    ...operacoesDeSangriasComoDespesa(base),
    ...operacoesDePrestacaoDeSangria(base),
    ...operacoesEntreEmpresas(base),
    ...operacoesDeDespesasCompartilhadas(base), // 0039: despesas compartilhadas entre empresas do grupo
    ...operacoesDeColaboradores(base, { cifra: cifraDeDadosPessoais, cofre }), // 0040: Colaboradores (folha, ponto, conferência; só prévia de obrigações)
    ...operacoesDoCanalPlataforma(base),
    ...operacoesDaComparacaoDeFontes(base),
    ...operacoesDoResultadoDeImportacao(base),
    ...operacoesDoCalendarioFaturamento(base),
    ...operacoesDoFaturamentoDiario(base, operacoesDoCalendarioFaturamento(base)),
    ...operacoesDeImportacoesPorCanal(base, { fontes }),
    ...operacoesDeFontesDeFaturamento(base),
    ...operacoesDaConferenciaSwf(base),
    ...operacoesDeSangriasSwf(base),
    ...operacoesDoDemonstrativoIfood(base),
    ...operacoesDaConciliacaoIfood(base),
    ...operacoesDoRelatorio99Food(base),
    ...operacoesDeApuracao(base),
    ...operacoesDeTesouraria(base, { cargaCompleta: cargaCompletaDeReferencia, conferirCarga: conferirCargaDirigida }),
    ...operacoesDeVendasERecebimentos(base, { cargaCompleta: cargaCompletaDeReferencia, conferirCarga: conferirCargaDirigida }),
    ...operacoesDeConferencias(base, { fontes, cargaCompleta: cargaCompletaDeReferencia, conferirCarga: conferirCargaDirigida }),
    ...operacoesDeCompetencia(base, { repositorio, politica, cargaCompleta: cargaCompletaDeReferencia, conferirCarga: conferirCargaDirigida }),
  };
  // 04/12: painel de fechamento mensal — só compõe as consultas acima (nenhuma regra própria de cálculo).
  Object.assign(operacoes, operacoesDoPainelDeFechamento(base, operacoes));
  // Toda operação é assíncrona e falha por rejeição (nunca por exceção síncrona), inclusive erros de validação.
  return Object.freeze(Object.fromEntries(Object.entries(operacoes).map(([nome, op]) => [nome, async (...args) => op(...args)])));
}
