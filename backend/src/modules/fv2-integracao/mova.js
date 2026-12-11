// MONTAGEM do MOVA na integração do Financeiro v2. É AQUI — a única camada autorizada a importar o núcleo — que o MOVA recebe
// o contrato do Financeiro e um núcleo de leitura com a identidade de serviço.
//
// Execução 05 — o MOVA roda num BACKEND DE HOMOLOGAÇÃO SEPARADO (outro serviço, outro banco). O backend de produção não liga MOVA.
// TUDO DESLIGADO POR PADRÃO. Variáveis (o ambiente chega SEMPRE por parâmetro; só o index lê o ambiente do processo):
//   MOVA_HABILITADO=1                 base (rotas do Centro Financeiro)
//   MOVA_DATABASE_URL                 banco MOVA (papel de login membro de mova_app)
//   MOVA_SERVICO_USUARIO_ID           identidade de serviço das leituras (concessão financeiro_v2.ver nas unidades de TESTE)
//   MOVA_MODO=HOMOLOGACAO + MOVA_AMBIENTE=homologacao + MOVA_HOMOLOGACAO_MARCADOR=<segredo curto>
//                                     homologação: o banco MOVA E o banco do Financeiro precisam ter o comentário
//                                     `MOVA_HOMOLOGACAO:<marcador>` (o de produção não tem ⇒ recusa)
//   MOVA_GATEWAY_SECRET               segredo HMAC do canal isolado Gateway ⇄ MOVA (≠ WHATSAPP_GATEWAY_SECRET)
//   MOVA_GATEWAY_URL                  endereço do Gateway para o envio das respostas (rota /internal/mova/messages)
//   MOVA_RECEBIMENTO_HABILITADO=1     rota /internal/mova/eventos/mova-grupo
//   MOVA_PROCESSAMENTO_HABILITADO=1   worker da fila (exige recebimento)
//   MOVA_IA_HABILITADA=1              Claude (ANTHROPIC_API_KEY) — exige processamento; orçamento persistente obrigatório
//   MOVA_ENVIO_HABILITADO=1           respostas (exige processamento e MOVA_GATEWAY_URL)
//   MOVA_SUSPENSO=1                   desliga TUDO (vence qualquer outra)
//   MOVA_RELE_DATABASE_URL            (homologação) fila durável do relé (papel mova_rele_consumidor); com recebimento ligado,
//                                     o backend CONSOME o relé em vez de receber direto do Gateway (Execução 11)
//   MOVA_PG_CA                        CA do provedor do banco (PEM); na falta, usa FV2_PG_CA. TLS nunca deixa de ser verificado
//   16A — PILOTO de consultas com dados REAIS (MOVA_MODO=PILOTO + MOVA_AMBIENTE=piloto + MOVA_HOMOLOGACAO_MARCADOR):
//   MOVA_FINANCEIRO_LEITURA_URL       credencial PRÓPRIA de leitura do Financeiro (membro só de fv2_leitor_mova, migração 0028);
//                                     conferida no banco antes de montar (não escreve, não é administrativa)
//   MOVA_PILOTO_UNIDADE_ID            a ÚNICA unidade do piloto. O banco do MOVA continua o de homologação (marcador);
//                                     só conversas privadas, só consultas (nenhuma proposta), identidade = IDENTIDADE_MOVA
//   Agente 2 — OPERACAO em GRUPOS REAIS (MOVA_MODO=OPERACAO + MOVA_AMBIENTE=operacao + MOVA_OPERACAO_MARCADOR):
//     o estado do MOVA fica num schema `mova` PRÓPRIO no banco de produção, marcado `comment on schema mova is
//     'MOVA_OPERACAO:<marcador>'` (database/mova-financeiro/producao/instalar.sql). O banco de HOMOLOGAÇÃO é recusado
//     (dados reais nunca se misturam aos de teste) e o marcador de homologação na OPERACAO é contradição.
//   mesmas barreiras do PILOTO (credencial só-leitura do Financeiro, identidade do MOVA, banco do MOVA marcado) e mais:
//   MOVA_OPERACAO_UNIDADES            lista FECHADA de unidades (uuid,uuid): qualquer unidade ativa fora dela recusa a montagem
//   grupos só por LISTA de participantes; conversas privadas só as derivadas da lista; comandos simples sem IA;
//   documentos/propostas DESLIGADOS (só consultas) até a Frente B ser liberada (MOVA_OPERACAO_DOCUMENTOS=1).
//   MOVA_OPERACAO_DOCUMENTOS_SEM_IA=1: PDF/foto de quem envia documentos é conferido, guardado e fica "aguardando conferência" na
//     Central (sem IA, sem proposta, sem escrita no Financeiro). Independe da IA e do orçamento.
// Além das variáveis, a tabela mova.controle desliga cada etapa NA HORA (sem reiniciar nada) — reversão funcional.
import { criarAvaliadorDeAlertas, estadoGeral } from "./movaSaude.js";
import { Router } from "express";
import express from "express";
import pg from "pg";
import { ACAO, ErroFinanceiro, comandos, criarNucleoFinanceiro, planoDeContas } from "../financeiro-v2/index.js";
import { criarPortaOperacional } from "../mova-financeiro/index.js";
import { criarLeitorNotaImagemAnthropic } from "../mova-financeiro/ia/notaFiscalImagem.js";
import {
  MODELOS_PERMITIDOS, carregarConfiguracao, criarRedator, criarSaidaPeloRele, ehConversaPrivada, clienteComOrcamento, criarConsumidorRele, criarControle, criarEnviadorDeRespostas, criarExtratorAnthropic, criarMova, criarOrcamentoIa, criarOrcamentoRenovavel, regimeDeOrcamento, criarTitularPorGeracao, NOME_DA_CONEXAO_DO_WORKER, criarWorker, validarConfiguracao, configuracaoViva,
} from "../mova-financeiro/index.js";
import { LIMITE_CORPO_MOVA_BYTES, ROTA_EVENTO_MOVA, criarRotaEventosMova } from "../mova-financeiro/gateway/rota.js";
import { assinarRequisicao, exigirHmac } from "../comunicacao/gateway/whatsappGateway.hmac.js";
import { IDENTIDADE_MOVA, criarLeitorFinanceiroMova } from "./leitorMova.js";
import { lerPdf } from "../financeiro-v2/importacao/formatos/pdf.js";
import { lerNotaDeServico } from "../financeiro-v2/dominio/notaFiscalServico.js";

/** 28/11: leitura DETERMINÍSTICA do PDF da NFS-e (layout nacional) para o MOVA — sem IA; layout desconhecido ou PDF digitalizado ⇒ null (cai na IA). */
const leitorDeNotaPdf = (bytes) => lerNotaDeServico(lerPdf(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)).paginas.flatMap((p) => p.linhas));
import { configuracaoDaConversa } from "../mova-core/conversaWhatsapp.js";
import { montarConversaCore } from "./movaCoreConversa.js";
import { criarRepositorioDePropostasPostgres } from "../mova-core/persistenciaPropostas.js";

/** Repositório das propostas do MOVA CORE só se a migração 0020 estiver registrada no banco do MOVA (senão null: só consulta). */
export async function repositorioDePropostasSeInstalado(pool) {
  try {
    const r = await pool.query("select 1 from mova.mova_migracao where left(nome, 5) = '0020_' limit 1");
    return r.rowCount ? criarRepositorioDePropostasPostgres(pool) : null;
  } catch { return null; }
}

export const CONTRATO_FINANCEIRO = Object.freeze({ ACAO, ErroFinanceiro, validarObrigacao: comandos.validarObrigacao, validarContaParcelada: comandos.validarContaParcelada, categoriaProvisoria: planoDeContas.CATEGORIA_DESPESA_A_CLASSIFICAR });
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// Identidades técnicas que NUNCA são a operacional (leitura do MOVA, executor do bootstrap, entregadores).
const IDENTIDADES_TECNICAS_RESERVADAS = Object.freeze([IDENTIDADE_MOVA, "00000000-0000-4000-8000-0000000b0075", "00000000-0000-4000-8000-00000000e7e9"]);
const sim = (v) => v === "1";

/** Lê a configuração (nunca imprime valores). Ausente, inválida ou CONTRADITÓRIA ⇒ desligado com motivo. */
export function lerConfiguracaoMova(env) {
  if (env.MOVA_HABILITADO !== "1") return { habilitado: false, motivo: "DESLIGADO" };
  if (sim(env.MOVA_SUSPENSO)) return { habilitado: false, motivo: "SUSPENSO" };
  const faltando = ["MOVA_DATABASE_URL", "MOVA_SERVICO_USUARIO_ID"].filter((k) => !env[k]);
  if (faltando.length) return { habilitado: false, motivo: "CONFIGURACAO_INCOMPLETA", faltando };
  if (!UUID.test(env.MOVA_SERVICO_USUARIO_ID)) return { habilitado: false, motivo: "CONFIGURACAO_INCOMPLETA", faltando: ["MOVA_SERVICO_USUARIO_ID"] };
  const recebimento = sim(env.MOVA_RECEBIMENTO_HABILITADO);
  const processamento = sim(env.MOVA_PROCESSAMENTO_HABILITADO);
  const ia = sim(env.MOVA_IA_HABILITADA);
  const envio = sim(env.MOVA_ENVIO_HABILITADO);
  const contradicoes = [];
  // Modo: HOMOLOGACAO precisa das três confirmações; qualquer sinal parcial é contradição (nunca cai em outro modo em silêncio).
  const operacao = env.MOVA_MODO === "OPERACAO";
  const piloto = env.MOVA_MODO === "PILOTO" || operacao; // a OPERACAO herda TODAS as barreiras do piloto (leitor, identidade, marcador)
  const sinaisHomolog = [env.MOVA_MODO === "HOMOLOGACAO", env.MOVA_AMBIENTE === "homologacao", Boolean(env.MOVA_HOMOLOGACAO_MARCADOR)];
  const homologacao = !piloto && sinaisHomolog.every(Boolean);
  if (!piloto && sinaisHomolog.some(Boolean) && !homologacao) contradicoes.push("HOMOLOGACAO_INCOMPLETA");
  if (env.MOVA_MODO && !["HOMOLOGACAO", "SIMULACAO", "PILOTO", "OPERACAO"].includes(env.MOVA_MODO)) contradicoes.push("MODO_DESCONHECIDO");
  const marcadorValido = (m) => /^[A-Za-z0-9_-]{12,64}$/.test(m ?? "");
  if ((homologacao || (piloto && !operacao)) && !marcadorValido(env.MOVA_HOMOLOGACAO_MARCADOR)) contradicoes.push("MARCADOR_INVALIDO");
  // OPERACAO: marcador PRÓPRIO do schema de produção; o de homologação junto é contradição (nunca o banco de teste).
  if (operacao && !marcadorValido(env.MOVA_OPERACAO_MARCADOR)) contradicoes.push("MARCADOR_INVALIDO");
  if (operacao && env.MOVA_HOMOLOGACAO_MARCADOR) contradicoes.push("OPERACAO_COM_MARCADOR_DE_HOMOLOGACAO");
  if (!operacao && env.MOVA_OPERACAO_MARCADOR) contradicoes.push("MARCADOR_DE_OPERACAO_FORA_DA_OPERACAO");
  // 16A: o piloto lê o Financeiro REAL só pela credencial de leitura; o estado do MOVA continua no banco de homologação.
  if (piloto) {
    if (env.MOVA_AMBIENTE !== (operacao ? "operacao" : "piloto")) contradicoes.push(operacao ? "OPERACAO_INCOMPLETA" : "PILOTO_INCOMPLETO");
    const leitura = env.MOVA_FINANCEIRO_LEITURA_URL;
    if (!leitura) contradicoes.push("PILOTO_SEM_LEITOR");
    // Nunca a mesma credencial de NENHUM outro banco configurado (aplicação, autoridade, MOVA, relé ou qualquer outro).
    else if (Object.entries(env).some(([k, v]) => k !== "MOVA_FINANCEIRO_LEITURA_URL" && /_DATABASE_URL$/.test(k) && v === leitura)) contradicoes.push("PILOTO_LEITOR_COM_OUTRA_CREDENCIAL");
    if (!operacao && !UUID.test(env.MOVA_PILOTO_UNIDADE_ID ?? "")) contradicoes.push("PILOTO_SEM_UNIDADE");
    const unidadesOperacao = String(env.MOVA_OPERACAO_UNIDADES ?? "").split(",").map((x) => x.trim()).filter(Boolean);
    if (operacao && (!unidadesOperacao.length || !unidadesOperacao.every((u) => UUID.test(u)))) contradicoes.push("OPERACAO_SEM_UNIDADES");
    if (operacao && env.MOVA_PILOTO_UNIDADE_ID) contradicoes.push("OPERACAO_COM_UNIDADE_DO_PILOTO");
    if (String(env.MOVA_SERVICO_USUARIO_ID ?? "").toLowerCase() !== IDENTIDADE_MOVA) contradicoes.push("PILOTO_IDENTIDADE_DIFERENTE_DO_LEITOR");
  }
  // Agente 2 — Frente C: AUTONOMIA (conferência com o extrato + políticas; só leitura) e ESCRITA (liquidação pelo serviço oficial).
  // Escrita exige a autonomia, a OPERACAO e uma identidade OPERACIONAL própria (nunca a de leitura do MOVA).
  // 25/11 — FALHA SEGURA DAS ESCRITAS: uma configuração de escrita inválida NÃO derruba o MOVA (consultas, documentos e a rotina
  // dos entregadores seguem); ela desliga SÓ a autonomia, a escrita e as chaves que dependem dela, e o motivo fica registrado.
  let autonomia = sim(env.MOVA_OPERACAO_AUTONOMIA);
  let escrita = sim(env.MOVA_OPERACAO_ESCRITA);
  const escritaRecusada = [];
  if ((autonomia || escrita) && !operacao) escritaRecusada.push("AUTONOMIA_FORA_DA_OPERACAO");
  if (escrita && !autonomia) escritaRecusada.push("ESCRITA_SEM_AUTONOMIA");
  if (sim(env.MOVA_OPERACAO_CRIAR_DESPESAS) && !sim(env.MOVA_OPERACAO_PAGAMENTO_POR_COMPROVANTE)) escritaRecusada.push("CRIAR_DESPESAS_SEM_PAGAMENTO_POR_COMPROVANTE");
  if (sim(env.MOVA_OPERACAO_REGISTRAR_JUROS) && !sim(env.MOVA_OPERACAO_PAGAMENTO_POR_COMPROVANTE)) escritaRecusada.push("REGISTRAR_JUROS_SEM_PAGAMENTO_POR_COMPROVANTE");
  if (sim(env.MOVA_OPERACAO_CRIAR_CONTAS) && !autonomia) escritaRecusada.push("CRIAR_CONTAS_SEM_AUTONOMIA");
  if (sim(env.MOVA_OPERACAO_CORRIGIR_CONTAS) && !autonomia) escritaRecusada.push("CORRIGIR_CONTAS_SEM_AUTONOMIA");
  if (sim(env.MOVA_OPERACAO_OPERAR_CONTAS) && !autonomia) escritaRecusada.push("OPERAR_CONTAS_SEM_AUTONOMIA");
  if (escrita && !UUID.test(env.MOVA_IDENTIDADE_OPERACIONAL ?? "")) escritaRecusada.push("ESCRITA_SEM_IDENTIDADE_OPERACIONAL");
  if (escrita && String(env.MOVA_IDENTIDADE_OPERACIONAL ?? "").toLowerCase() === String(env.MOVA_SERVICO_USUARIO_ID ?? "").toLowerCase()) escritaRecusada.push("IDENTIDADE_OPERACIONAL_IGUAL_A_LEITURA");
  if (escrita && IDENTIDADES_TECNICAS_RESERVADAS.includes(String(env.MOVA_IDENTIDADE_OPERACIONAL ?? "").toLowerCase())) escritaRecusada.push("IDENTIDADE_OPERACIONAL_RESERVADA");
  const escritaDesligada = escritaRecusada.length > 0;
  if (escritaDesligada) { autonomia = false; escrita = false; }
  const chaveDeEscrita = (v) => !escritaDesligada && sim(v);
  // Agente 2 — Frente D: entregadores no privado (só OPERACAO) e a rotina semanal (exige os entregadores).
  const entregadores = sim(env.MOVA_ENTREGADORES);
  const rotinaEntregadores = sim(env.MOVA_ENTREGADORES_ROTINA);
  if (entregadores && !operacao) contradicoes.push("ENTREGADORES_FORA_DA_OPERACAO");
  if (rotinaEntregadores && !entregadores) contradicoes.push("ROTINA_SEM_ENTREGADORES");
  if (processamento && !recebimento) contradicoes.push("PROCESSAMENTO_SEM_RECEBIMENTO");
  if (ia && !processamento) contradicoes.push("IA_SEM_PROCESSAMENTO");
  if (envio && !processamento) contradicoes.push("ENVIO_SEM_PROCESSAMENTO");
  // 15B: o Gateway é serviço PRIVADO — em homologação o envio vai pela fila de saída do relé (MOVA_RELE_DATABASE_URL);
  // MOVA_GATEWAY_URL (chamada direta) só serve para um backend dentro da rede privada do Render.
  if (envio && !env.MOVA_GATEWAY_URL && !env.MOVA_RELE_DATABASE_URL) contradicoes.push("ENVIO_SEM_TRANSPORTE");
  // 15A: envio exige o MARCO de ativação (ISO UTC): respostas criadas antes dele nunca são enviadas (nada retroativo).
  const envioNaoAntesDe = env.MOVA_ENVIO_NAO_ANTES_DE || null;
  if (envio && !(envioNaoAntesDe && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/.test(envioNaoAntesDe))) contradicoes.push("ENVIO_SEM_MARCO");
  if ((recebimento || envio) && !(String(env.MOVA_GATEWAY_SECRET ?? "").length >= 32)) contradicoes.push("CANAL_SEM_SEGREDO");
  if (env.MOVA_GATEWAY_SECRET && env.MOVA_GATEWAY_SECRET === env.WHATSAPP_GATEWAY_SECRET) contradicoes.push("SEGREDO_IGUAL_AO_PRINCIPAL");
  if (env.MOVA_DATABASE_URL && env.FV2_APP_DATABASE_URL && env.MOVA_DATABASE_URL === env.FV2_APP_DATABASE_URL && !homologacao) contradicoes.push("BANCO_COMPARTILHADO_FORA_DA_HOMOLOGACAO");
  // Teto estrito por chamada (Execução 13B): as duas chaves juntas, inteiras e positivas; esforço opcional e de lista fechada.
  const tetoSaida = env.MOVA_IA_TETO_SAIDA, tetoEntrada = env.MOVA_IA_TETO_ENTRADA, tetoEsforco = env.MOVA_IA_TETO_ESFORCO || null;
  let teto = null;
  if (tetoSaida || tetoEntrada || tetoEsforco) {
    if (!/^[1-9][0-9]{1,5}$/.test(tetoSaida ?? "") || !/^[1-9][0-9]{1,6}$/.test(tetoEntrada ?? "") || (tetoEsforco && !["low", "medium", "high"].includes(tetoEsforco))) contradicoes.push("TETO_IA_INVALIDO");
    else teto = Object.freeze({ maxSaida: Number(tetoSaida), maxEntrada: Number(tetoEntrada), esforco: tetoEsforco });
  }
  // Modelo da IA: lista FECHADA (hoje só Claude Haiku 5.5, decisão do proprietário em 21/11/2026); vazio = o padrão (Haiku).
  const modeloIa = env.MOVA_IA_MODELO || null;
  if (modeloIa && !MODELOS_PERMITIDOS.includes(modeloIa)) contradicoes.push("MODELO_IA_NAO_PERMITIDO"); // só Haiku 5.5 (decisão 21/11)
  if (contradicoes.length) return { habilitado: false, motivo: "CONFIGURACAO_CONTRADITORIA", contradicoes };
  return {
    habilitado: true, databaseUrl: env.MOVA_DATABASE_URL, servicoUsuarioId: env.MOVA_SERVICO_USUARIO_ID.toLowerCase(),
    recebimento, processamento, ia, envio, orcamentoRenovavel: env.MOVA_ORCAMENTO_RENOVAVEL === "1", modo: operacao ? "OPERACAO" : piloto ? "PILOTO" : homologacao ? "HOMOLOGACAO" : "SIMULACAO", marcador: operacao ? env.MOVA_OPERACAO_MARCADOR : homologacao || piloto ? env.MOVA_HOMOLOGACAO_MARCADOR : null,
    ...(piloto && !operacao ? { pilotoUnidadeId: env.MOVA_PILOTO_UNIDADE_ID.toLowerCase(), leituraUrl: env.MOVA_FINANCEIRO_LEITURA_URL, somenteConsultas: true } : {}),
    ...(operacao ? { operacaoUnidades: String(env.MOVA_OPERACAO_UNIDADES).split(",").map((x) => x.trim().toLowerCase()).filter(Boolean), leituraUrl: env.MOVA_FINANCEIRO_LEITURA_URL,
      somenteConsultas: !sim(env.MOVA_OPERACAO_DOCUMENTOS), recebimentoDocumental: sim(env.MOVA_OPERACAO_DOCUMENTOS_SEM_IA), comandosDeterministicos: true, autonomia, escrita,
      pagamentoPorComprovante: chaveDeEscrita(env.MOVA_OPERACAO_PAGAMENTO_POR_COMPROVANTE),
      // 23/11: criar a conta a pagar de despesa sem conta prévia (exige o pagamento por comprovante; padrão DESLIGADA).
      criarDespesas: chaveDeEscrita(env.MOVA_OPERACAO_CRIAR_DESPESAS),
      // 23/11: registrar juros/multa confirmados junto com o pagamento por comprovante (exige o pagamento por comprovante; padrão DESLIGADA).
      registrarJuros: chaveDeEscrita(env.MOVA_OPERACAO_REGISTRAR_JUROS),
      // 24/11: conta a pagar NOVA a partir de boleto/nota e vínculo da nota com a conta existente (padrão DESLIGADA; exige a autonomia).
      criarContas: chaveDeEscrita(env.MOVA_OPERACAO_CRIAR_CONTAS),
      // 28/11 (0036): correção CADASTRAL de conta a pagar pelo WhatsApp (fornecedor, vencimento, descrição, observação, forma), sempre com
      // confirmação de um FINANCEIRO e a ação estreita corrigir_conta_a_pagar (padrão DESLIGADA; exige a autonomia).
      corrigirContas: chaveDeEscrita(env.MOVA_OPERACAO_CORRIGIR_CONTAS),
      // 28/11 (0037): fase 2 — reclassificar, ajustar valor, mudar competência e cancelar conta a pagar (padrão DESLIGADA; exige a autonomia).
      operarContas: chaveDeEscrita(env.MOVA_OPERACAO_OPERAR_CONTAS),
      // Piloto de leitura documental: com IA ligada, ela lê SÓ arquivos (texto solto nunca gasta orçamento). Padrão LIGADO;
      // desligar exige MOVA_IA_SOMENTE_DOCUMENTOS=0 explícito.
      iaSomenteDocumentos: env.MOVA_IA_SOMENTE_DOCUMENTOS === undefined || env.MOVA_IA_SOMENTE_DOCUMENTOS === "" ? true : sim(env.MOVA_IA_SOMENTE_DOCUMENTOS), entregadores, rotinaEntregadores,
      // 24/11: com a IA só de documentos, permite ler a RESPOSTA em texto a uma pergunta pendente do MOVA (padrão DESLIGADA).
      iaRespostasPendentes: sim(env.MOVA_IA_RESPOSTAS_PENDENTES),
      identidadeOperacional: escrita ? env.MOVA_IDENTIDADE_OPERACIONAL.toLowerCase() : null } : {}), escritaRecusada, teto, modeloIa, envioNaoAntesDe: envio ? envioNaoAntesDe : null, transporteEnvio: envio ? (env.MOVA_RELE_DATABASE_URL ? "RELE" : "DIRETO") : null,
    // 15I: teto de respostas por processo (teste controlado). Vazio = sem teto; inválido = 0 (nada sai).
    envioMaximo: env.MOVA_ENVIO_MAXIMO ? (/^[0-9]{1,4}$/.test(env.MOVA_ENVIO_MAXIMO) ? Number(env.MOVA_ENVIO_MAXIMO) : 0) : null,
    // 23/11: teto operacional DIÁRIO (persistente, 00h Fortaleza) e por conversa (anti-laço; padrão 10 quando há teto diário).
    // Vazio = sem teto diário; inválido = 0 (nada sai). Só a configuração amplia; o código nunca.
    envioMaximoDia: env.MOVA_ENVIO_MAXIMO_DIA ? (/^[0-9]{1,4}$/.test(env.MOVA_ENVIO_MAXIMO_DIA) ? Number(env.MOVA_ENVIO_MAXIMO_DIA) : 0) : null,
    envioMaximoPorConversaDia: env.MOVA_ENVIO_MAXIMO_POR_CONVERSA_DIA ? (/^[0-9]{1,3}$/.test(env.MOVA_ENVIO_MAXIMO_POR_CONVERSA_DIA) ? Number(env.MOVA_ENVIO_MAXIMO_POR_CONVERSA_DIA) : 0) : (env.MOVA_ENVIO_MAXIMO_DIA ? 10 : null),
    // 28/11: fila de saída priorizada (limites configuráveis em mova.limite_envio, sem deploy). Exige a migração 0028; sem ela o código segue
    // com o enviador legado (a detecção é automática) e os tetos MOVA_ENVIO_MAXIMO_* abaixo continuam valendo. Com a flag, eles são ignorados.
    filaPrioridade: sim(env.MOVA_FILA_PRIORIDADE),
    respostasNaturais: ia && sim(env.MOVA_RESPOSTAS_NATURAIS),
    // MOVA CORE: conversa natural (SOMBRA | RESPOSTA) só com a IA do MOVA ligada e só nas unidades de MOVA_CORE_CONVERSA_UNIDADES.
    conversaCore: ia ? configuracaoDaConversa(env) : Object.freeze({ modo: "DESLIGADO", motivo: "SEM_IA", unidades: [] }),
    modeloCore: env.MOVA_CORE_MODELO && /^claude-haiku-/.test(env.MOVA_CORE_MODELO) ? env.MOVA_CORE_MODELO : null,
    // 23/11: "<unidadeId>=<grupo>@g.us[,…]" — grupo da gerência COMPARTILHADO indicado pelo proprietário para os avisos de uma
    // unidade sem grupo exclusivo. Entrada inválida é ignorada (o aviso fica pendente, como sem grupo).
    avisosNoGrupo: Object.freeze(Object.fromEntries(String(env.MOVA_AVISOS_NO_GRUPO ?? "").split(",").map((x) => x.trim().toLowerCase().split("="))
      .filter(([u, g, ...r]) => !r.length && UUID.test(u ?? "") && /^[0-9]{10,30}@g\.us$/.test(g ?? "")))),
    // 26/11: aviso diário de contas a pagar (sem IA). MOVA_AVISO_CONTAS_GRUPOS = "<grupo>@g.us[,…]" (vazio = desligado; o grupo
    // ainda precisa ser de LISTA autorizado); MOVA_AVISO_CONTAS_JANELAS = "10:00,15:00" (padrão; horário de Fortaleza).
    avisosDiarios: Object.freeze({
      grupos: String(env.MOVA_AVISO_CONTAS_GRUPOS ?? "").split(",").map((x) => x.trim().toLowerCase()).filter((g) => /^[0-9]{10,30}@g\.us$/.test(g)),
      janelas: String(env.MOVA_AVISO_CONTAS_JANELAS ?? "").split(",").map((x) => x.trim()).filter(Boolean),
      // 28/11: MOVA_AVISO_CONTAS_DESDE = "AAAA-MM" — contas de competência anterior não entram no aviso (vazio/inválido = todas).
      competenciaInicial: /^\d{4}-(0[1-9]|1[0-2])$/.test(String(env.MOVA_AVISO_CONTAS_DESDE ?? "").trim()) ? String(env.MOVA_AVISO_CONTAS_DESDE).trim() : null,
    }),
  };
}

/**
 * 16A: o piloto opera UMA unidade, por conversas PRIVADAS (sem grupo). Qualquer outra configuração ativa no banco do MOVA
 * (segunda unidade, grupo, unidade diferente da declarada) ⇒ recusa a montagem.
 */
export function exigirEscopoDoPiloto(configuracao, unidadeId) {
  const motivos = [];
  if (configuracao.unidades.length !== 1) motivos.push("PILOTO_EXIGE_UMA_UNIDADE");
  else if (configuracao.unidades[0].unidadeId !== unidadeId) motivos.push("PILOTO_UNIDADE_DIFERENTE");
  if (configuracao.gruposAutorizados.length === 0) motivos.push("PILOTO_SEM_CONVERSA");
  if (configuracao.gruposAutorizados.some((g) => !ehConversaPrivada(g.grupoId))) motivos.push("PILOTO_COM_GRUPO");
  if (motivos.length) throw Object.assign(new Error("Configuração fora do escopo do piloto."), { codigo: "PILOTO_FORA_DO_ESCOPO", motivos });
}

/**
 * Agente 2 — OPERACAO: só unidades da lista fechada; todo grupo por LISTA (validarConfiguracao já exige); nenhuma conversa
 * privada que não seja derivada da lista. Qualquer desvio ⇒ recusa a montagem (nada sobe pela metade).
 */
/**
 * 11/12 (incidente) — ISOLAMENTO POR UNIDADE, inclusive em GRUPO COMPARTILHADO (fail-closed só para a inconsistente).
 * Unidade ativa fora da lista fechada (MOVA_OPERACAO_UNIDADES) é BLOQUEADA: sai de `unidades`, dos grupos e das listas de participantes e
 * passa a constar como "loja NÃO HABILITADA" (o mesmo mecanismo das lojas da empresa que não estão no MOVA): uma mensagem que a cite é
 * reconhecida e BLOQUEADA ("não habilitada"), nunca consultada nem registrada; mensagem sem citação inequívoca segue as regras
 * normais (pergunta/ambígua). As demais unidades seguem com a autorização individual de sempre.
 * Salvaguardas: participante restrito cuja lista ficaria VAZIA é removido (lista vazia = todas as unidades: ampliaria o acesso);
 * grupo sem unidade restante é descartado; sem nenhuma unidade restante a montagem continua recusada (bloqueio geral).
 * Nunca autoriza unidade ausente da lista. Retorna a configuração, a relação das bloqueadas (id + motivo) e o que reconhecer como não habilitada.
 */
export function separarUnidadesForaDoEscopo(bruta, unidades) {
  const lista = new Set(unidades);
  const bloqueadasU = bruta.unidades.filter((u) => !lista.has(u.unidadeId));
  if (!bloqueadasU.length) return { configuracao: bruta, bloqueadas: [], naoHabilitadas: [] };
  const fora = new Set(bloqueadasU.map((u) => u.unidadeId));
  const mantidas = bruta.unidades.filter((u) => !fora.has(u.unidadeId));
  const filtrarPart = (parts) => (parts ?? []).flatMap((p) => {
    if (!Array.isArray(p.unidades) || !p.unidades.length) return [p];
    const resto = p.unidades.filter((x) => !fora.has(x));
    return resto.length ? [{ ...p, unidades: resto }] : [];
  });
  const grupos = (bruta.gruposAutorizados ?? []).flatMap((g) => {
    const resto = (g.unidades ?? []).filter((x) => !fora.has(x));
    if (!resto.length) return [];
    return [{ ...g, unidades: resto, ...(g.participantes ? { participantes: filtrarPart(g.participantes) } : {}) }];
  });
  const ids = new Set(mantidas.map((u) => u.unidadeId));
  return {
    bloqueadas: bloqueadasU.map((u) => ({ unidadeId: u.unidadeId, motivo: "UNIDADE_ATIVA_FORA_DA_LISTA" })),
    naoHabilitadas: bloqueadasU.map((u) => ({ unidadeId: u.unidadeId, organizacaoId: u.organizacaoId, nome: u.nome })),
    configuracao: {
      ...bruta, unidades: mantidas.map((u) => (u.participantes ? { ...u, participantes: filtrarPart(u.participantes) } : u)),
      gruposAutorizados: grupos, entregadores: (bruta.entregadores ?? []).filter((e) => ids.has(e.unidadeId)),
    },
  };
}
/**
 * Diagnóstico PRÉVIO (antes de ativar uma unidade ou publicar a configuração): compara as unidades ativas no banco com a lista fechada.
 * Pura e sem efeito. `ok=false` ⇒ não ativar/publicar até alinhar a lista (nunca é alinhada automaticamente).
 */
export function diagnosticarEscopoDaOperacao({ ativasNoBanco, listaAutorizada, unidadesComPolitica = null }) {
  const lista = new Set(listaAutorizada);
  const problemas = [];
  for (const id of ativasNoBanco) if (!lista.has(id)) problemas.push({ unidadeId: id, problema: "ATIVA_FORA_DA_LISTA" });
  const ativas = new Set(ativasNoBanco);
  for (const id of lista) if (!ativas.has(id)) problemas.push({ unidadeId: id, problema: "NA_LISTA_SEM_CADASTRO_ATIVO" });
  if (unidadesComPolitica) for (const id of ativasNoBanco) if (!unidadesComPolitica.includes(id)) problemas.push({ unidadeId: id, problema: "SEM_POLITICA_DE_AUTONOMIA" });
  return { ok: problemas.length === 0, problemas };
}
let unidadesBloqueadasAtual = [];
let naoHabilitadasDoEscopo = [];
let diagnosticoAtual = null;
export function exigirEscopoDaOperacao(configuracao, unidades) {
  const motivos = [];
  if (configuracao.unidades.some((u) => !unidades.includes(u.unidadeId))) motivos.push("OPERACAO_UNIDADE_FORA_DA_LISTA");
  if (!configuracao.gruposAutorizados.some((g) => g.grupoId.endsWith("@g.us"))) motivos.push("OPERACAO_SEM_GRUPO");
  if (configuracao.gruposAutorizados.some((g) => !g.grupoId.endsWith("@g.us") && !g.derivada)) motivos.push("OPERACAO_COM_CONVERSA_AVULSA");
  if (configuracao.gruposAutorizados.some((g) => g.acesso !== "LISTA")) motivos.push("OPERACAO_GRUPO_SEM_LISTA");
  if (motivos.length) throw Object.assign(new Error("Configuração fora do escopo da operação."), { codigo: "OPERACAO_FORA_DO_ESCOPO", motivos });
}

/** Recusa (lança) se o banco não for o de HOMOLOGAÇÃO marcado. Banco de produção não tem o comentário ⇒ recusa. */
export async function exigirBancoDeHomologacao(pool, marcador) {
  const r = await pool.query("select shobj_description(d.oid, 'pg_database') as c from pg_database d where d.datname = current_database()");
  if (!marcador || r.rows[0]?.c !== `MOVA_HOMOLOGACAO:${marcador}`) throw Object.assign(new Error("Banco não é o de homologação do MOVA."), { codigo: "BANCO_NAO_E_DE_HOMOLOGACAO" });
}

/**
 * OPERACAO: recusa (lança) se o schema `mova` não for o da operação marcado, ou se o banco for o de HOMOLOGAÇÃO.
 * Dados reais ficam só no schema próprio de produção; o banco de teste nunca guarda estado da operação.
 */
export async function exigirBancoDaOperacao(pool, marcador) {
  const r = await pool.query(
    "select obj_description(n.oid, 'pg_namespace') as s, (select shobj_description(d.oid, 'pg_database') from pg_database d where d.datname = current_database()) as d from pg_namespace n where n.nspname = 'mova'");
  const linha = r.rows[0];
  if (typeof linha?.d === "string" && linha.d.startsWith("MOVA_HOMOLOGACAO:")) throw Object.assign(new Error("Banco de homologação não guarda a operação."), { codigo: "BANCO_DE_HOMOLOGACAO_NA_OPERACAO" });
  if (!marcador || linha?.s !== `MOVA_OPERACAO:${marcador}`) throw Object.assign(new Error("Schema mova não é o da operação."), { codigo: "BANCO_NAO_E_DA_OPERACAO" });
}

/** Extrator quando a IA está DESLIGADA: nada vai a provedor externo; o evento falha com código claro (não é transitório). */
export const EXTRATOR_DESLIGADO = Object.freeze({ async extrair() { throw Object.assign(new Error("IA_DESLIGADA"), { codigo: "IA_DESLIGADA" }); } });
/** Piloto documental: a IA só recebe mensagens COM arquivo; texto solto segue como se a IA estivesse desligada (sem custo). */
// 24/11: exceção ESTREITA (chave própria, padrão DESLIGADA): o texto que RESPONDE a uma pergunta pendente do MOVA a esta pessoa
// ("Lança como pago hoje", "Cadastra essa despesa") pode ser lido — uma leitura por resposta, no MESMO orçamento/teto. Texto solto
// continua sem IA.
export const extratorSoDeDocumentos = (extrator, { respostasPendentes = false } = {}) => Object.freeze({ async extrair(e) {
  return e?.midia || (respostasPendentes && e?.contexto?.perguntaPendente) ? extrator.extrair(e) : EXTRATOR_DESLIGADO.extrair(e);
} });

/** 27/11: intervalo da atualização do cadastro de lojas (CONSULTADO) e da nova tentativa quando está INDISPONIVEL. */
export const CADASTRO_ATUALIZAR_MS = 15 * 60 * 1000;
export const CADASTRO_TENTAR_DE_NOVO_MS = 60 * 1000;
/** Uma leitura boa vale por até 6 h se as seguintes falharem; depois disso, INDISPONIVEL (lojas novas podem ter surgido). */
export const CADASTRO_VALIDADE_MS = 6 * 60 * 60 * 1000;
/**
 * 27/11: CADASTRO DE LOJAS da plataforma (mesmas empresas do MOVA). `estado()` = {unidadesNaoHabilitadas, cadastroDeUnidades}.
 * Falha de leitura NUNCA é tratada como "não há outras lojas": sem leitura boa válida, a situação é INDISPONIVEL.
 */
export function criarCadastroDeLojas({ ler, relogio = () => Date.now(), registrar = () => {} }) {
  let lista = [], situacao = "INDISPONIVEL", lidoEm = 0, tentou = false, timer = null;
  async function atualizar(organizacoes) {
    tentou = true;
    try {
      const nova = await ler(organizacoes);
      if (!Array.isArray(nova)) throw Object.assign(new Error("cadastro inválido"), { codigo: "CADASTRO_INVALIDO" });
      lista = nova; situacao = "CONSULTADO"; lidoEm = relogio();
      registrar({ tipo: "MOVA_CADASTRO_DE_UNIDADES", situacao, total: lista.length });
    } catch (e) {
      if (!lidoEm || relogio() - lidoEm > CADASTRO_VALIDADE_MS) situacao = "INDISPONIVEL";
      registrar({ tipo: "MOVA_CADASTRO_DE_UNIDADES_INDISPONIVEL", situacao, codigo: String(e?.codigo ?? e?.code ?? "ERRO").slice(0, 40) });
    }
    return estado();
  }
  function estado() { return { unidadesNaoHabilitadas: lista, cadastroDeUnidades: situacao }; }
  function manterAtualizado(organizacoes, aplicar) {
    const proxima = () => {
      timer = setTimeout(async () => { aplicar(await atualizar(organizacoes)); proxima(); }, situacao === "CONSULTADO" ? CADASTRO_ATUALIZAR_MS : CADASTRO_TENTAR_DE_NOVO_MS);
      timer.unref?.();
    };
    proxima();
    return () => clearTimeout(timer);
  }
  return Object.freeze({ atualizar, estado, manterAtualizado, lidoAlgumaVez: () => tentou });
}

/**
 * Monta o MOVA sobre o pool do schema `mova` e o repositório do Financeiro. Testável: tudo injetável.
 * @param {{cfg:object, pool:object, repositorio:object, verificarBancoFinanceiro?:() => Promise<void>, criarClienteIa?:() => object,
 *          enviarAoGateway?:Function, relogio?:() => Date, registrar?:Function}} p
 */
export async function montarMova({ cfg: cfgRecebida, pool, repositorio, verificarBancoFinanceiro = null, criarClienteIa = null, enviarAoGateway = null, releSaida = null, relogio = () => new Date(), registrar = () => {}, comAutomacao = null, operacionalDaPlataforma = null, titularDaFila = null, unidadesDaPlataforma = null }) {
  let cfg = cfgRecebida;
  if (cfg.modo === "HOMOLOGACAO" || cfg.modo === "PILOTO" || cfg.modo === "OPERACAO") {
    // HOMOLOGACAO/PILOTO: estado no banco de homologação marcado. OPERACAO: schema próprio de produção marcado (nunca o de teste).
    if (cfg.modo === "OPERACAO") await exigirBancoDaOperacao(pool, cfg.marcador);
    else await exigirBancoDeHomologacao(pool, cfg.marcador);
    if (!verificarBancoFinanceiro) throw Object.assign(new Error("Sem verificação do banco do Financeiro."), { codigo: "BANCO_FINANCEIRO_NAO_VERIFICADO" });
    // HOMOLOGACAO: o Financeiro também é o de homologação. PILOTO: a credencial do Financeiro é de leitura pura (0028).
    await verificarBancoFinanceiro();
  }
  // 27/11: lojas das mesmas empresas no CADASTRO da plataforma (para reconhecer e bloquear documento de loja não habilitada).
  // CONSULTADO só depois de uma leitura bem-sucedida; falha nunca vira "lista vazia = não há outras lojas" (INDISPONIVEL ⇒ só o
  // nome específico identifica a loja). Atualizado periodicamente, nunca por mensagem.
  const cadastro = unidadesDaPlataforma ? criarCadastroDeLojas({ ler: unidadesDaPlataforma, relogio: () => relogio().getTime(), registrar }) : null;
  const lerConfiguracao = async () => {
    let bruta = await carregarConfiguracao(pool, { identidadeServico: { usuarioId: cfg.servicoUsuarioId }, modo: cfg.modo ?? "SIMULACAO" });
    if (cfg.modo === "OPERACAO") {
      const diag = diagnosticarEscopoDaOperacao({ ativasNoBanco: bruta.unidades.map((u) => u.unidadeId), listaAutorizada: cfg.operacaoUnidades ?? [] });
      diagnosticoAtual = { ...diag, verificadoEm: new Date().toISOString() };
      registrar({ tipo: "MOVA_DIAGNOSTICO_ESCOPO", ok: diag.ok, problemas: diag.problemas.length });
      const r = separarUnidadesForaDoEscopo(bruta, cfg.operacaoUnidades ?? []);
      bruta = r.configuracao; unidadesBloqueadasAtual = r.bloqueadas; naoHabilitadasDoEscopo = r.naoHabilitadas;
      if (r.bloqueadas.length) registrar({ tipo: "MOVA_UNIDADE_BLOQUEADA_FORA_DO_ESCOPO", unidades: r.bloqueadas.length });
    }
    if (cadastro && !cadastro.lidoAlgumaVez()) await cadastro.atualizar([...new Set(bruta.unidades.map((u) => u.organizacaoId))]);
    const est = cadastro ? cadastro.estado() : {};
    const extras = naoHabilitadasDoEscopo.filter((x) => !(est.unidadesNaoHabilitadas ?? []).some((y) => y.unidadeId === x.unidadeId));
    return validarConfiguracao({ ...bruta, ...est, ...(extras.length ? { unidadesNaoHabilitadas: [...(est.unidadesNaoHabilitadas ?? []), ...extras] } : {}) });
  };
  // 23/11: só a lista de entregadores é recarregada em funcionamento (a cada envio/rotina, no máximo 1×/min, ou na hora pelo cadastro).
  const configuracao = configuracaoViva(await lerConfiguracao(), { recarregar: lerConfiguracao, relogio: () => relogio().getTime() });
  if (cadastro) cadastro.manterAtualizado([...new Set(configuracao.unidades.map((u) => u.organizacaoId))], (e) => configuracao.trocarCadastro({ ...e, lista: [...(e.lista ?? []), ...naoHabilitadasDoEscopo.filter((x) => !(e.lista ?? []).some((y) => y.unidadeId === x.unidadeId))] }));
  if (cfg.modo === "PILOTO") exigirEscopoDoPiloto(configuracao, cfg.pilotoUnidadeId);
  if (cfg.modo === "OPERACAO") exigirEscopoDaOperacao(configuracao, cfg.operacaoUnidades);
  const escopos = configuracao.unidades.map((u) => ({ organizacaoId: u.organizacaoId, unidadeId: u.unidadeId }));
  if (escopos.length === 0) throw Object.assign(new Error("Nenhuma conversa/unidade configurada."), { codigo: "SEM_CONFIGURACAO" });
  const nucleoBase = criarNucleoFinanceiro({ repositorio, exigirConcessaoPersistida: true, escoposAutorizados: escopos, relogio });
  // Leituras do worker (sem pessoa): cada chamada roda no contexto de AUTOMAÇÃO da plataforma, que abre a sessão de banco da
  // identidade de serviço só se ela tiver concessão ativa na unidade. Sem o contexto (testes/memória), o núcleo é usado direto.
  const nucleoServico = comAutomacao
    ? Object.freeze(Object.fromEntries(Object.entries(nucleoBase).map(([k, f]) => [k, typeof f === "function" ? (...a) => comAutomacao(() => f(...a)) : f])))
    : nucleoBase;
  const controle = criarControle({ pool });
  // MOVA CORE F0: renovável (mensal/diário/por requisição) SÓ em homologação com MOVA_ORCAMENTO_RENOVAVEL=1; senão, o acumulado de sempre.
  const orcamento = regimeDeOrcamento({ ligado: cfg.orcamentoRenovavel === true, modo: cfg.modo }) === "RENOVAVEL" ? criarOrcamentoRenovavel({ pool, registrar }) : criarOrcamentoIa({ pool });
  let mova = null;
  const obterEvidencia = (ref) => mova.evidencias.obter(ref);
  const extratorIa = cfg.ia && criarClienteIa
    ? criarExtratorAnthropic({ cliente: clienteComOrcamento(criarClienteIa(), { orcamento, controle, teto: cfg.teto ?? null }), obterEvidencia, relogio, ...(cfg.modeloIa ? { modelo: cfg.modeloIa } : {}) })
    : EXTRATOR_DESLIGADO;
  const extrator = extratorIa !== EXTRATOR_DESLIGADO && cfg.iaSomenteDocumentos === true ? extratorSoDeDocumentos(extratorIa, { respostasPendentes: cfg.iaRespostasPendentes === true }) : extratorIa;
  // 07/12: leitura da NFS-e em foto/impressão (entregadores) — mesmo cliente, orçamento e teto do extrator; sem IA ligada, nada.
  const leitorNotaIa = cfg.ia && criarClienteIa ? criarLeitorNotaImagemAnthropic({ cliente: clienteComOrcamento(criarClienteIa(), { orcamento, controle, teto: cfg.teto ?? null }), obterEvidencia, ...(cfg.modeloIa ? { modelo: cfg.modeloIa } : {}) }) : null;
  // 15A: respostas naturais — desligadas por padrão; exigem IA ligada e passam pelo MESMO orçamento/teto do extrator.
  const redator = cfg.ia && cfg.respostasNaturais && cfg.iaSomenteDocumentos !== true && criarClienteIa
    ? criarRedator({ cliente: clienteComOrcamento(criarClienteIa(), { orcamento, controle, teto: cfg.teto ?? null }), registrar })
    : null;
  // MOVA CORE: o núcleo só é montado depois do MOVA (usa a porta dele); até lá, e sem unidade do piloto, devolve null (motor atual).
  const conversaCore = cfg.conversaCore && cfg.conversaCore.modo !== "DESLIGADO" && criarClienteIa ? cfg.conversaCore : null;
  let conversaReal = null;
  const conversaNova = conversaCore ? Object.freeze({ atender: async (x) => (conversaReal ? conversaReal.atender(x) : null) }) : null;
  // Agente 2 — Frente C: a escrita só existe com a identidade OPERACIONAL implantada pela plataforma (núcleo de escrita + concessões
  // dela). 25/11 — FALHA SEGURA: sem isso (ou se o provedor falhar) só a ESCRITA fica desligada, com evento; o MOVA segue com
  // consultas, documentos e entregadores. Sem `escrita`, o MOVA confere e propõe, nunca escreve.
  if (cfg.escritaRecusada?.length) registrar({ tipo: "MOVA_ESCRITA_DESLIGADA", motivo: "CONFIGURACAO_DE_ESCRITA_INVALIDA", contradicoes: cfg.escritaRecusada });
  let operacional = null;
  if (cfg.escrita) {
    let op = null;
    let falhou = false;
    try { op = operacionalDaPlataforma ? await operacionalDaPlataforma({ identidade: cfg.identidadeOperacional, escopos }) : null; }
    catch (e) { registrar({ tipo: "MOVA_ESCRITA_DESLIGADA", motivo: "IDENTIDADE_OPERACIONAL_FALHOU", erro: String(e?.codigo ?? e?.code ?? "ERRO").slice(0, 80) }); falhou = true; }
    if (op?.nucleo && op?.concessoes) {
      operacional = criarPortaOperacional({ nucleo: op.nucleo, concessoes: op.concessoes, financeiro: CONTRATO_FINANCEIRO, identidade: cfg.identidadeOperacional, identidadeLeitura: cfg.servicoUsuarioId });
    } else {
      if (!falhou) registrar({ tipo: "MOVA_ESCRITA_DESLIGADA", motivo: "IDENTIDADE_OPERACIONAL_NAO_IMPLANTADA" });
      cfg = { ...cfg, autonomia: false, escrita: false, pagamentoPorComprovante: false, criarDespesas: false, registrarJuros: false, criarContas: false, corrigirContas: false, operarContas: false };
    }
  }
  mova = criarMova({ configuracao, nucleo: nucleoServico, leitorNotaIa, autonomia: cfg.autonomia === true, operacional, entregadores: cfg.entregadores === true, pagamentoPorComprovante: cfg.pagamentoPorComprovante === true, criarDespesas: cfg.criarDespesas === true, registrarJuros: cfg.registrarJuros === true, criarContas: cfg.criarContas === true, corrigirContas: cfg.corrigirContas === true, operarContas: cfg.operarContas === true, avisosNoGrupo: cfg.avisosNoGrupo ?? {}, avisosDiarios: cfg.modo === "OPERACAO" && cfg.envio ? cfg.avisosDiarios ?? null : null, concessoes: { listar: async () => [] }, financeiro: CONTRATO_FINANCEIRO, extrator, pool, relogio, registrar, controle, redator, somenteConsultas: cfg.somenteConsultas === true, comandosDeterministicos: cfg.comandosDeterministicos === true, leitorDeNota: leitorDeNotaPdf, recebimentoDocumental: cfg.recebimentoDocumental === true, conversaNova, titularDaFila });
  if (conversaCore) {
    try {
      // 25/11: operações pela conversa só com MOVA_CORE_OPERACOES e a migração 0020 (propostas) aplicada; sem ela, só consulta
      const repositorioDePropostas = conversaCore.operacoes && conversaCore.operacoes !== "DESLIGADO" ? await repositorioDePropostasSeInstalado(pool) : null;
      conversaReal = await montarConversaCore({ conversaCore, servicoUsuarioId: cfg.servicoUsuarioId, configuracao, porta: mova.porta, acaoVer: ACAO.VER, orcamento, controle, criarClienteIa, registrar, relogio, modelo: cfg.modeloCore ?? null,
        operacional, armazenamento: mova.armazenamento, repositorioDePropostas });
    }
    catch (e) { registrar({ tipo: "MOVA_CORE_CONVERSA_NAO_MONTADA", erro: String(e?.message ?? e).slice(0, 200) }); } // falha segura: o motor atual segue sozinho
  }
  const worker = cfg.processamento ? criarWorker({ receptor: mova.receptor, registrar }) : null;
  const enviadorBase = criarEnviadorDeRespostas({ armazenamento: mova.armazenamento, controle, registrar,
    enviar: enviarAoGateway ?? (async () => { throw Object.assign(new Error("sem gateway"), { codigo: "GATEWAY_NAO_CONFIGURADO" }); }),
    habilitado: Boolean(cfg.envio && (enviarAoGateway || releSaida)), naoAntesDe: cfg.envioNaoAntesDe ?? null, rele: releSaida, maximoDeEnvios: cfg.envioMaximo ?? null,
    maximoPorDia: cfg.filaPrioridade ? null : cfg.envioMaximoDia ?? null, maximoPorConversaDia: cfg.filaPrioridade ? null : cfg.envioMaximoPorConversaDia ?? null,
    politica: cfg.filaPrioridade ? {
      regras: () => mova.armazenamento.limitesDeEnvio.regrasAtivas(),
      // Alerta de uso/represamento: vai ao grupo financeiro da unidade (ou ao primeiro grupo financeiro autorizado), como aviso administrativo crítico.
      avisarAdministracao: async ({ texto, unidadeId }) => {
        const gs = configuracao.gruposAutorizados.filter((g) => !g.privada && !g.entregador && g.politicaResposta === "GRUPO_FINANCEIRO");
        const g = gs.find((x) => unidadeId && x.unidades?.includes(unidadeId)) ?? gs[0];
        if (g) await mova.armazenamento.saida.enfileirar({ grupoId: g.grupoId, respostaA: null, eventoId: null, texto, categoria: "ADMINISTRATIVA", prioridade: 0 });
      } } : null,
    // Homologação/piloto: só conversas PRIVADAS autorizadas. OPERACAO: os grupos por LISTA e as privadas DERIVADAS da lista.
    destinosPermitidos: () => configuracao.gruposAutorizados.map((g) => g.grupoId).filter((j) => cfg.modo === "OPERACAO" || ehConversaPrivada(j)) });
  const recarregar = async () => {
    try { const r = await configuracao.recarregarEntregadores(); if (r.trocado) registrar({ tipo: "MOVA_ENTREGADORES_RECARREGADOS" }); else if (r.motivo === "OUTRAS_MUDANCAS_EXIGEM_REINICIO") registrar({ tipo: "MOVA_CONFIGURACAO_EXIGE_REINICIO" }); }
    catch (e) { registrar({ tipo: "MOVA_ENTREGADORES_RECARGA_FALHOU", codigo: e?.codigo ?? e?.code ?? "ERRO" }); } // mantém a lista atual
  };
  const enviador = Object.freeze({ ...enviadorBase, async enviarPendentes(o) { await recarregar(); return enviadorBase.enviarPendentes(o); } });
  // Rotina dos entregadores: um passo a cada 5 min (idempotente; automação desligada/pausada por unidade não envia nada).
  const rotina = cfg.rotinaEntregadores && mova.entregadores ? criarRotinaPeriodica(async () => { await recarregar(); return mova.entregadores.rotina(); }, { registrar }) : null;
  // 26/11: aviso diário de contas a pagar — a MESMA rotina periódica (um passo a cada 5 min; idempotente por grupo/data/janela).
  const rotinaAvisos = mova.avisos ? criarRotinaPeriodica(() => mova.avisos.passo(), { registrar }) : null;
  // 27/11: notificação de pagamento ao entregador — passo a cada 60 s (idempotente; sem a automação ENTREGADORES_PAGAMENTO ligada na
  // unidade não cria nem envia nada). Lê só as baixas já gravadas no Financeiro; a mensagem sai pelo mesmo enviador de sempre.
  const rotinaPagamentos = cfg.rotinaEntregadores && mova.pagamentos ? criarRotinaPeriodica(async () => { await recarregar(); return mova.pagamentos.passada(); }, { registrar, intervaloMs: 60_000 }) : null;
  const saude = async () => {
    const q = (t) => pool.query(t);
    const [ev, pend, fila, ok] = await Promise.all([
      q("select max(recebido_em) as v from mova.evento"), q("select count(*)::int as n from mova.mensagem_pendente where resolvida_em is null"),
      q("select count(*)::int as n from mova.resposta where enviada_em is null and estado <> 'ENVIADA'"), q("select max(enviada_em) as v from mova.resposta")]);
    const iso = (x) => (x ? new Date(x).toISOString() : null);
    return {
      ultimoEventoEm: iso(ev.rows[0].v), ultimoProcessamentoOkEm: iso(ok.rows[0].v), filaPendente: fila.rows[0].n, mensagensPendentes: pend.rows[0].n,
      unidadesConfiguradas: configuracao.unidades.length + unidadesBloqueadasAtual.length, unidadesOperacionais: configuracao.unidades.length,
      unidades: [...configuracao.unidades.map((u) => ({ unidadeId: u.unidadeId, nome: u.nome, estado: "OPERACIONAL" })), ...unidadesBloqueadasAtual.map((u) => ({ unidadeId: u.unidadeId, nome: null, estado: "BLOQUEADA", motivo: u.motivo }))],
    };
  };
  return { mova, worker, enviador, configuracao, controle, orcamento, rotina, rotinaAvisos, rotinaPagamentos, saude };
}

/** Cliente de envio pelo canal isolado do Gateway (rota /internal/mova/messages, segredo MOVA). */
export function criarEnvioPeloCanal({ gatewayUrl, segredo, fetchFn = (...a) => fetch(...a), timeoutMs = 15_000 }) {
  const caminho = "/internal/mova/messages";
  return async ({ grupoId, texto, idempotencia }) => {
    const corpo = JSON.stringify({ grupoJid: grupoId, texto, idempotencyKey: idempotencia });
    const headers = { ...assinarRequisicao({ segredo, metodo: "POST", caminho, corpo }), "Content-Type": "application/json" };
    const ctrl = new AbortController(); const t = setTimeout(() => ctrl.abort(), timeoutMs);
    let r;
    // 15A (achado G-1): o Gateway gera id de mensagem aleatório e NÃO deduplica pela chave de idempotência. Então só é
    // seguro repetir o que comprovadamente NÃO chegou a ser enviado; o resto é ENVIO_INCERTO (sem nova tentativa automática).
    try { r = await fetchFn(`${gatewayUrl.replace(/\/$/, "")}${caminho}`, { method: "POST", headers, body: corpo, signal: ctrl.signal }); }
    catch (e) {
      // Tempo esgotado: o Gateway pode ter enviado e a resposta se perdido. Falha de conexão (antes de qualquer byte): seguro repetir.
      if (e?.name === "AbortError") throw Object.assign(new Error("resposta do gateway incerta"), { codigo: "ENVIO_INCERTO" });
      throw Object.assign(new Error("gateway inalcançável"), { codigo: "GATEWAY_INALCANCAVEL" });
    }
    finally { clearTimeout(t); }
    const j = await r.json().catch(() => ({}));
    if (r.ok && j.providerMessageId) return { providerMessageId: j.providerMessageId };
    if (r.ok) throw Object.assign(new Error("gateway sem id"), { codigo: "ENVIO_INCERTO" }); // 2xx sem id: pode ter saído
    throw Object.assign(new Error("gateway recusou"), { codigo: j.error ?? (r.status >= 500 ? "ENVIO_INCERTO" : `GATEWAY_${r.status}`) });
  };
}

/**
 * 27/11 — retrato ATUAL dos membros de um grupo MOVA pelo canal isolado (rota /internal/mova/membros, segredo MOVA, somente leitura).
 * Devolve {membros, verificadoEm} ou null (Gateway fora, grupo fora da lista, sem conexão). Nunca lança.
 */
export function criarRetratoPeloCanal({ gatewayUrl, segredo, fetchFn = (...a) => fetch(...a), timeoutMs = 10_000 }) {
  const caminho = "/internal/mova/membros";
  return async (grupoId) => {
    const corpo = JSON.stringify({ grupoJid: grupoId });
    const headers = { ...assinarRequisicao({ segredo, metodo: "POST", caminho, corpo }), "Content-Type": "application/json" };
    const ctrl = new AbortController(); const t = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const r = await fetchFn(`${String(gatewayUrl).replace(/\/$/, "")}${caminho}`, { method: "POST", headers, body: corpo, signal: ctrl.signal });
      if (!r.ok) return null;
      const j = await r.json().catch(() => null);
      return j && Array.isArray(j.membros) && typeof j.verificadoEm === "string" ? { membros: j.membros.filter((x) => typeof x === "string").slice(0, 1024), verificadoEm: j.verificadoEm } : null;
    } catch { return null; } finally { clearTimeout(t); }
  };
}

// ------------------------------------------------------------------ montagem da PLATAFORMA (preguiçosa, única por processo)
let instancia = null;
let obterDependenciasFv2 = null;
/** Chamado por criarFinanceiroV2DaPlataforma: entrega o repositório do Financeiro (mesma conexão e regras das rotas). */
export function registrarDependenciasFv2(fn) { obterDependenciasFv2 = fn; }

/** MOVA da plataforma, ou null (desligado/incompleto/recusado). Nunca derruba o backend. */
/** Passo periódico sem sobreposição (um de cada vez); falha só registra. `parar()` encerra. */
export function criarRotinaPeriodica(passo, { intervaloMs = 5 * 60 * 1000, registrar = () => {} } = {}) {
  let rodando = false;
  const tick = async () => {
    if (rodando) return null;
    rodando = true;
    try { return await passo(); } catch (e) { registrar({ tipo: "MOVA_ROTINA_FALHOU", codigo: e?.codigo ?? e?.code ?? "ERRO" }); return null; } finally { rodando = false; }
  };
  const timer = setInterval(tick, intervaloMs);
  timer.unref?.();
  return Object.freeze({ tick, parar: () => clearInterval(timer) });
}
/** Instante da subida DESTE processo (13 dígitos): identifica a instância mais nova numa troca de deploy. */
const GERACAO_DA_INSTANCIA = Date.now();
/** Conexões do papel de leitura por instância: o papel tem limite 2 no banco e o deploy mantém duas instâncias vivas. */
export const LEITOR_CONEXOES_POR_INSTANCIA = 1;
/**
 * Quanto a conexão de leitura fica aberta sem uso. 25/11: era 5 s — cada mensagem abria conexão nova (TLS + autenticação pelo
 * Supavisor), o maior custo fixo das consultas simples. Com UMA conexão por instância, duas instâncias vivas no deploy somam 2
 * (o limite do papel), então manter a conexão aberta não tira a vaga da instância nova.
 */
export const LEITOR_OCIOSO_MS = 120_000;
export async function movaDaPlataforma({ env, registrar = () => {} }) {
  let cfg = lerConfiguracaoMova(env); // 27/11: let — o aviso diário recebe o retrato pelo canal (abaixo)
  if (!cfg.habilitado || (!obterDependenciasFv2 && cfg.modo !== "PILOTO" && cfg.modo !== "OPERACAO")) return null;
  if (instancia) return instancia;
  const abertos = []; // 24/11: pools desta TENTATIVA — fechados se a montagem falhar (senão cada nova tentativa vazaria conexões)
  instancia = (async () => {
    // TLS SEMPRE verificado; a CA do provedor (ex.: raiz do Supabase) vem de MOVA_PG_CA ou, na falta, de FV2_PG_CA.
    const ca = env.MOVA_PG_CA ?? env.FV2_PG_CA ?? null;
    const ssl = ca ? { ca, rejectUnauthorized: true } : { rejectUnauthorized: true };
    // 25/11: as conexões levam a GERAÇÃO desta instância (instante da subida): numa troca de instância, a mais nova assume a fila.
    const pool = new pg.Pool({ connectionString: cfg.databaseUrl, max: 4, idleTimeoutMillis: 30000, ssl, application_name: `${NOME_DA_CONEXAO_DO_WORKER}:${GERACAO_DA_INSTANCIA}` });
    // Pelo Supavisor o banco vê application_name = 'Supavisor': a geração vai também por SET na própria conexão (modo sessão).
    pool.on("connect", (c) => { c.query(`set application_name = '${NOME_DA_CONEXAO_DO_WORKER}:${GERACAO_DA_INSTANCIA}'`).catch(() => {}); });
    pool.on("error", () => {});
    abertos.push(pool);
    const verificarBancoFinanceiro = async () => {
      const c = new pg.Client({ connectionString: env.FV2_APP_DATABASE_URL, ssl });
      await c.connect();
      try { await exigirBancoDeHomologacao(c, cfg.marcador); } finally { await c.end(); }
    };
    // 27/11: cadastro de lojas da plataforma (só id, empresa e nome), lido pelo cliente de serviço; import tardio (testes sem .env).
    const unidadesDaPlataforma = async (organizacoes) => {
      const { supabase } = await import("../../config/supabase.js");
      const { data, error } = await supabase.from("unidades").select("id, organizacao_id, nome").in("organizacao_id", organizacoes);
      if (error) throw Object.assign(new Error("cadastro de unidades indisponível"), { codigo: error.code ?? "SUPABASE" });
      return (data ?? []).map((u) => ({ unidadeId: u.id, organizacaoId: u.organizacao_id, nome: u.nome }));
    };
    let criarClienteIa = null;
    if (cfg.ia && !env.ANTHROPIC_API_KEY) registrar({ evento: "MOVA_IA_SEM_CHAVE", aviso: "MOVA_IA_HABILITADA=1 sem ANTHROPIC_API_KEY: leitura por IA fica desligada" }); // falha segura: o resto segue
    if (cfg.ia && env.ANTHROPIC_API_KEY) { const { default: Anthropic } = await import("@anthropic-ai/sdk"); criarClienteIa = () => new Anthropic({ maxRetries: 0, timeout: 60_000 }); } // sem nova tentativa oculta: cada tentativa passa pela reserva
    const enviarAoGateway = cfg.envio && cfg.transporteEnvio === "DIRETO" ? criarEnvioPeloCanal({ gatewayUrl: env.MOVA_GATEWAY_URL, segredo: env.MOVA_GATEWAY_SECRET }) : null;
    // 27/11: o aviso diário pede um retrato NOVO dos membros pelo MESMO canal isolado (somente leitura) quando o guardado está velho.
    if (enviarAoGateway && cfg.avisosDiarios?.grupos?.length) {
      cfg = { ...cfg, avisosDiarios: Object.freeze({ ...cfg.avisosDiarios, atualizarMembros: criarRetratoPeloCanal({ gatewayUrl: env.MOVA_GATEWAY_URL, segredo: env.MOVA_GATEWAY_SECRET }) }) };
    }
    const releSaida = cfg.envio && cfg.transporteEnvio === "RELE" ? criarSaidaPeloRele({ pool: obterPoolRele(env) }) : null;
    if (cfg.modo === "PILOTO" || cfg.modo === "OPERACAO") {
      // 16A: Financeiro REAL só pela credencial de leitura do MOVA (pool próprio, 2 conexões, consulta com teto de tempo).
      // 25/11: o papel de leitura aceita 2 conexões NO TOTAL, somando as instâncias. UMA por instância garante que, na troca
      // de deploy (duas instâncias vivas), o total nunca passa de 2. Ociosa fica aberta (LEITOR_OCIOSO_MS); esperar vaga tem limite (5 s) —
      // nunca uma espera sem fim que trave o pool.
      const poolLeitor = new pg.Pool({ connectionString: cfg.leituraUrl, max: LEITOR_CONEXOES_POR_INSTANCIA, idleTimeoutMillis: LEITOR_OCIOSO_MS, connectionTimeoutMillis: 5000, ssl, statement_timeout: 15000, application_name: cfg.modo === "OPERACAO" ? "mova-operacao-leitor" : "mova-piloto-leitor" });
      poolLeitor.on("error", () => {});
      abertos.push(poolLeitor);
      const leitor = criarLeitorFinanceiroMova({ pool: poolLeitor });
      // Escrita (Frente C/D): só se a plataforma registrar o provedor da identidade operacional (implantação do Agente 1).
      const operacionalDaPlataforma = cfg.escrita ? (obterDependenciasFv2?.()?.operacionalMova ?? null) : null;
      return montarMova({ cfg, pool, repositorio: leitor.repositorio, comAutomacao: null, verificarBancoFinanceiro: leitor.verificar, criarClienteIa, enviarAoGateway, releSaida, registrar, operacionalDaPlataforma, titularDaFila: criarTitularPorGeracao({ pool, geracao: GERACAO_DA_INSTANCIA, registrar }), unidadesDaPlataforma });
    }
    const dep = obterDependenciasFv2();
    return montarMova({ cfg, pool, repositorio: dep.repositorio, comAutomacao: dep.comAutomacaoMova ?? null, verificarBancoFinanceiro, criarClienteIa, enviarAoGateway, releSaida, registrar, unidadesDaPlataforma });
  })().catch(async (e) => {
    instancia = null;
    await Promise.allSettled(abertos.map((x) => x.end()));
    registrar({ tipo: "MOVA_MONTAGEM_FALHOU", codigo: e?.codigo ?? e?.code ?? "ERRO", conexoesFechadas: abertos.length });
    return null;
  });
  return instancia;
}

/**
 * Router ISOLADO do canal Gateway ⇄ MOVA (app.js monta em /internal/mova): HMAC com MOVA_GATEWAY_SECRET (nunca o segredo
 * principal). Só existe com MOVA habilitado e recebimento ligado; senão null (a rota não existe).
 */
export function criarRouterMovaIsolado(env, { obterMova = () => movaDaPlataforma({ env }) } = {}) {
  const cfg = lerConfiguracaoMova(env);
  if (!cfg.habilitado || !cfg.recebimento) return null;
  const r = Router();
  r.use(express.raw({ type: "*/*", limit: LIMITE_CORPO_MOVA_BYTES }), exigirHmac(env.MOVA_GATEWAY_SECRET));
  const receptor = {
    async receber(payload, o) { const m = await obterMova(); return m ? m.mova.receptor.receber(payload, o) : { status: "INDISPONIVEL", motivo: "MOVA_NAO_MONTADO" }; },
    async reenviarSemEntrega(payload) { const m = await obterMova(); return m?.mova?.receptor?.reenviarSemEntrega ? m.mova.receptor.reenviarSemEntrega(payload) : { status: "INDISPONIVEL", motivo: "MOVA_NAO_MONTADO" }; },
  };
  r.use(criarRotaEventosMova({ receptor }));
  return r;
}

/** Compatibilidade (Execução 03): injeção no router do Gateway principal — não é mais usada pelo app.js. */
export function movaParaGateway(env) {
  const cfg = lerConfiguracaoMova(env);
  if (!cfg.habilitado || !cfg.recebimento) return null;
  const receptor = { async receber(payload, o) { const m = await movaDaPlataforma({ env }); return m ? m.mova.receptor.receber(payload, o) : { status: "INDISPONIVEL", motivo: "MOVA_NAO_MONTADO" }; } };
  return { receptor, rota: criarRotaEventosMova, limiteBytes: LIMITE_CORPO_MOVA_BYTES, caminho: ROTA_EVENTO_MOVA };
}

let laco = null;
let consumidorRele = null;
let poolReleUnico = null;
/** Pool ÚNICO do relé (papel mova_rele_consumidor): entrada (consumidor) e saída (fila de respostas) usam a mesma conexão. */
function obterPoolRele(env) {
  if (poolReleUnico) return poolReleUnico;
  const ca = env.MOVA_PG_CA ?? env.FV2_PG_CA ?? null;
  poolReleUnico = new pg.Pool({ connectionString: env.MOVA_RELE_DATABASE_URL, max: 2, idleTimeoutMillis: 30000, ssl: ca ? { ca, rejectUnauthorized: true } : { rejectUnauthorized: true } });
  poolReleUnico.on("error", () => {});
  return poolReleUnico;
}
/**
 * 24/11 (produção: deploy 03:04Z, `MOVA_MONTAGEM_FALHOU 53300`): na troca de instância, a antiga ainda segura conexões e o banco
 * pode recusar novas. Antes, a montagem falhava UMA vez no boot e o MOVA ficava parado até o deploy seguinte.
 * Agora a montagem é uma MÁQUINA DE ESTADOS única por processo:
 *   - falha TRANSITÓRIA (banco/rede) ⇒ nova tentativa com espera exponencial e JITTER (15 s … 5 min, ±20%, sem limite);
 *   - falha de CONFIGURAÇÃO ou SEGURANÇA ⇒ para de vez (FALHOU), sem insistir;
 *   - nunca duas montagens simultâneas nem worker/consumidor/laço duplicados; desligar cancela a tentativa pendente e impede
 *     que uma tentativa em andamento ligue algo depois do desligamento;
 *   - os pools de uma tentativa que falhou são fechados (movaDaPlataforma).
 * `estadoMova()` alimenta /health/mova (o /health geral não diz que o MOVA está operacional).
 */
export const CODIGOS_TRANSITORIOS_DE_MONTAGEM = Object.freeze(["53300", "57P01", "57P02", "57P03", "08000", "08001", "08003", "08004", "08006", "ECONNREFUSED", "ECONNRESET", "ETIMEDOUT", "ENOTFOUND", "EAI_AGAIN", "EPIPE"]);
/** Recusa por segurança (banco errado, papel/senha, permissão, banco inexistente): nunca re-tentada. */
export const CODIGOS_DE_SEGURANCA_DE_MONTAGEM = Object.freeze(["BANCO_NAO_E_DE_HOMOLOGACAO", "BANCO_NAO_E_DE_OPERACAO", "28P01", "28000", "42501", "3D000"]);
export const categoriaDaFalhaDeMontagem = (codigo) => (CODIGOS_TRANSITORIOS_DE_MONTAGEM.includes(codigo) ? "TRANSITORIA" : CODIGOS_DE_SEGURANCA_DE_MONTAGEM.includes(codigo) ? "SEGURANCA" : "CONFIGURACAO");
const ESPERA_MONTAGEM_MS = Object.freeze({ inicial: 15_000, maxima: 5 * 60_000, jitter: 0.2 });
/** Espera da tentativa `n` (0 = primeira nova tentativa): exponencial até 5 min, com ±20% de jitter. */
export const esperaDaTentativa = (tentativa, aleatorio = Math.random) => {
  const base = Math.min(ESPERA_MONTAGEM_MS.inicial * 2 ** tentativa, ESPERA_MONTAGEM_MS.maxima);
  return Math.round(base * (1 - ESPERA_MONTAGEM_MS.jitter + 2 * ESPERA_MONTAGEM_MS.jitter * aleatorio()));
};
const disponibilidade = { estado: "NAO_INICIADO", desde: null, tentativas: 0, ultimaFalha: null, categoria: null, proximaEm: null, montadoEm: null };
let novaTentativa = null;
let emAndamento = null;
let instanciaAtiva = null;
let geracao = 0; // muda a cada desligamento: tentativa de uma geração antiga não liga nada
const historicoDeIncidentes = []; // transições de estado DESTE processo (máx. 50). O histórico persistente exigiria tabela própria (não incluída).
const marcar = (estado, extra = {}) => {
  const de = disponibilidade.estado;
  Object.assign(disponibilidade, { estado, desde: new Date().toISOString() }, extra);
  if (de !== estado) { historicoDeIncidentes.push({ em: disponibilidade.desde, de, para: estado, codigo: disponibilidade.ultimaFalha ?? null }); if (historicoDeIncidentes.length > 50) historicoDeIncidentes.shift(); }
};
const INICIO_DO_PROCESSO = new Date().toISOString();
/**
 * FOTOGRAFIA COMPLETA da saúde (SÓ para rotas autenticadas): estado geral, por unidade, último evento/processamento, fila, diagnóstico e
 * histórico de incidentes do processo. O estado do gateway não é verificável por este processo (ele vive em outro serviço): "DESCONHECIDO".
 */
export async function saudeDaMova(agora = () => new Date()) {
  const e = estadoMova();
  const base = { ...e, verificadoEm: agora().toISOString(), gateway: "DESCONHECIDO", historico: historicoDeIncidentes.map((x) => ({ ...x })),
    unidadesBloqueadasDetalhe: unidadesBloqueadasDetalhe(), diagnosticoDetalhe: diagnosticoAtual, filaPendente: null, ultimoEventoEm: null, ultimoProcessamentoOkEm: null, unidades: [] };
  if (instanciaAtiva?.saude) {
    try { Object.assign(base, await instanciaAtiva.saude()); } catch (x) { base.erroDeLeitura = String(x?.code ?? x?.codigo ?? "ERRO").slice(0, 40); }
  }
  return { ...base, estadoGeral: estadoGeral({ ...base, diagnostico: base.diagnostico }) };
}
let avaliadorDeAlertas = null;
/** Avaliação periódica (1/min) SÓ EM LOG INTERNO: nenhum disparo externo é feito sem autorização. */
function iniciarAvaliacaoDeAlertas(log) {
  if (avaliadorDeAlertas) return;
  avaliadorDeAlertas = criarAvaliadorDeAlertas();
  const t = setInterval(async () => {
    try { const s = await saudeDaMova(); for (const a of avaliadorDeAlertas.avaliar(s)) log("warn", "mova.evento", { tipo: "MOVA_ALERTA", alerta: a.tipo, detalhe: a.detalhe, externo: false }); avaliadorDeAlertas.resolvidos(s); } catch { /* nunca derruba */ }
  }, 60_000);
  t.unref?.();
}
/** Detalhe (com ids) das unidades bloqueadas — SÓ para rotas autenticadas. */
export const unidadesBloqueadasDetalhe = () => unidadesBloqueadasAtual.map((u) => ({ ...u }));
/** Disponibilidade do MOVA neste processo (para /health/mova). */
export function estadoMova() {
  // Só contagens (endpoint público): nenhum identificador de unidade. Detalhe por unidade: `unidadesBloqueadasDetalhe()` (autenticado).
  return { ...disponibilidade, worker: Boolean(instanciaAtiva?.worker), rele: Boolean(consumidorRele), envio: Boolean(laco), iniciadoEm: INICIO_DO_PROCESSO, unidadesBloqueadas: unidadesBloqueadasAtual.length, degradado: disponibilidade.estado === "ATIVO" && (unidadesBloqueadasAtual.length > 0 || diagnosticoAtual?.ok === false), diagnostico: diagnosticoAtual ? { ok: diagnosticoAtual.ok, problemas: diagnosticoAtual.problemas.length } : null };
}

/** Worker + enviador em laço (server.js, depois do listen). Desligado por padrão; nunca derruba o backend. */
export async function iniciarMovaEmbutido(opcoes) {
  iniciarAvaliacaoDeAlertas(opcoes.log ?? (() => {}));
  if (emAndamento) return emAndamento; // uma montagem por vez
  emAndamento = tentarMontar(opcoes).finally(() => { emAndamento = null; });
  return emAndamento;
}
async function tentarMontar({ env, log = () => {}, montar = (o) => movaDaPlataforma(o), agendar = (fn, ms) => { const h = setTimeout(fn, ms); h.unref?.(); return h; }, aleatorio = Math.random, tentativa = 0 }) {
  const cfg = lerConfiguracaoMova(env);
  if (!cfg.habilitado) { marcar("DESLIGADO"); return { habilitado: false, motivo: cfg.motivo }; }
  // Fase B: só recebimento pelo relé (sem processamento) também inicia — o consumidor enfileira no MOVA, o worker fica parado.
  if (!cfg.processamento && !(env.MOVA_RELE_DATABASE_URL && cfg.recebimento)) { marcar("DESLIGADO"); return { habilitado: false, motivo: "PROCESSAMENTO_DESLIGADO" }; }
  if (instanciaAtiva) return { habilitado: true, envio: Boolean(laco), rele: Boolean(consumidorRele), jaAtivo: true };
  const minhaGeracao = geracao;
  marcar("MONTANDO", { tentativas: tentativa + 1 });
  let codigoFalha = null;
  const m = await montar({ env, registrar: (e) => { if (e?.tipo === "MOVA_MONTAGEM_FALHOU") codigoFalha = String(e.codigo ?? ""); log("warn", "mova.evento", e); } });
  if (minhaGeracao !== geracao) return { habilitado: false, motivo: "DESLIGADO_DURANTE_A_MONTAGEM" };
  if (!m) {
    const categoria = categoriaDaFalhaDeMontagem(codigoFalha);
    if (categoria !== "TRANSITORIA") {
      marcar("FALHOU", { ultimaFalha: codigoFalha, categoria, proximaEm: null });
      log("warn", "mova.evento", { tipo: "MOVA_MONTAGEM_DESISTIU", codigo: codigoFalha, categoria });
      return { habilitado: false, motivo: "MOVA_NAO_MONTADO", categoria };
    }
    const emMs = esperaDaTentativa(tentativa, aleatorio);
    if (novaTentativa) clearTimeout(novaTentativa);
    novaTentativa = agendar(() => {
      novaTentativa = null;
      if (minhaGeracao !== geracao) return;
      iniciarMovaEmbutido({ env, log, montar, agendar, aleatorio, tentativa: tentativa + 1 })
        .then((r) => { if (r.habilitado && !r.jaAtivo) log("warn", "mova.evento", { tipo: "MOVA_MONTADO_APOS_NOVA_TENTATIVA", tentativas: tentativa + 2 }); })
        .catch(() => {});
    }, emMs);
    marcar("RETENTANDO", { ultimaFalha: codigoFalha, categoria, proximaEm: new Date(Date.now() + emMs).toISOString() });
    log("warn", "mova.evento", { tipo: "MOVA_MONTAGEM_NOVA_TENTATIVA", codigo: codigoFalha, emMs, tentativa: tentativa + 1 });
    return { habilitado: false, motivo: "MOVA_NAO_MONTADO", retentando: true, codigo: codigoFalha, emMs };
  }
  instanciaAtiva = m;
  m.worker?.iniciar(); // idempotente
  if (env.MOVA_RELE_DATABASE_URL && cfg.recebimento && !consumidorRele) {
    consumidorRele = criarConsumidorRele({ pool: obterPoolRele(env), receptor: m.mova.receptor, segredo: env.MOVA_GATEWAY_SECRET, controle: m.controle, registrar: (e) => log("warn", "mova.rele", e) });
    consumidorRele.iniciar();
  }
  if (m.enviador.habilitado && !laco) laco = setInterval(() => { m.enviador.enviarPendentes().catch(() => {}); }, 5000);
  marcar("ATIVO", { montadoEm: new Date().toISOString(), proximaEm: null, categoria: null });
  return { habilitado: true, envio: m.enviador.habilitado, rele: Boolean(consumidorRele) };
}
export async function pararMovaEmbutido({ env }) {
  geracao += 1;
  if (novaTentativa) { clearTimeout(novaTentativa); novaTentativa = null; }
  consumidorRele?.parar(); consumidorRele = null;
  if (laco) { clearInterval(laco); laco = null; }
  const m = instanciaAtiva ?? (instancia ? await instancia : null);
  m?.worker?.parar();
  m?.rotina?.parar(); m?.rotinaAvisos?.parar(); m?.rotinaPagamentos?.parar(); // 26/11: as rotinas periódicas também param (a idempotência no banco cobre o resto)
  instanciaAtiva = null;
  marcar("PARADO", { proximaEm: null });
  void env;
}
