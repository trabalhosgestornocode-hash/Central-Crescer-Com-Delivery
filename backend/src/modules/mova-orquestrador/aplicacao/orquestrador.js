// MOVA 3.0 · Fase 2 — ORQUESTRADOR (camada de aplicação): registra e acompanha TAREFAS sem executar nada financeiro.
// Modos: DESLIGADO (nenhuma leitura/escrita; comportamento atual intacto) · OBSERVAR (só registra o que os motores já fazem) · PROPOR (além disso,
// pode marcar "proposta pronta"/"aguardando decisão" — ainda sem executar) · EXECUTAR (futuro: NÃO disponível, recusado na criação).
// Princípios: o orquestrador é PASSIVO — falha de persistência nunca derruba o fluxo que o chamou (devolve efeito "FALHA_REGISTRADA");
// não envia mensagem, não grava no Financeiro, não aprova nada, não expira tarefa. Concorrência: compare-and-set por versão com nova tentativa.
import { randomUUID } from "node:crypto";
import { ESTADO, ErroTarefa, MODO, MODOS_DISPONIVEIS, TERMINAIS, entradaDeHistorico, novaTarefa, registrarFalha, transicionar, RESPONSAVEL } from "../dominio/tarefa.js";

const SISTEMA = Object.freeze({ tipo: "SISTEMA", ref: "orquestrador" });
const SO_PROPOR = new Set([ESTADO.PROPOSTA_PRONTA, ESTADO.AGUARDANDO_DECISAO_HUMANA]); // marcar proposta/decisão exige PROPOR (OBSERVAR só registra o que já aconteceu)
const NENHUM = Object.freeze({ efeito: "NENHUM" });

export function criarOrquestrador({ repositorio, modo = MODO.DESLIGADO, relogio = () => new Date(), gerarId = randomUUID, registrar = () => {}, tentativasDeConflito = 3 }) {
  if (!Object.values(MODO).includes(modo)) throw new ErroTarefa("MODO_INVALIDO", "modo inválido");
  if (!MODOS_DISPONIVEIS.includes(modo)) throw new ErroTarefa("MODO_INDISPONIVEL", `${modo} ainda não está disponível nesta fase`);
  const desligado = modo === MODO.DESLIGADO;

  /** Executa `fn` sem nunca propagar falha de infraestrutura: o fluxo chamador segue exatamente como seguiria sem o orquestrador. */
  async function passivo(nome, fn) {
    if (desligado) return NENHUM;
    try { return await fn(); }
    catch (e) {
      if (e instanceof ErroTarefa && !["CONFLITO_DE_VERSAO", "TAREFA_NAO_ENCONTRADA"].includes(e.codigo)) throw e; // regra de negócio violada = erro do chamador (testável)
      registrar({ evento: "orquestrador_falha", operacao: nome, codigo: e?.codigo ?? e?.code ?? "ERRO" });
      return { efeito: "FALHA_REGISTRADA", codigo: e?.codigo ?? "ERRO_PERSISTENCIA" };
    }
  }

  async function aplicar(org, id, mutar) {
    for (let i = 0; i < tentativasDeConflito; i++) {
      const atual = await repositorio.obter(org, id);
      if (!atual) throw new ErroTarefa("TAREFA_NAO_ENCONTRADA", "tarefa inexistente nesta empresa");
      const { tarefa, entrada } = mutar(atual);
      try {
        const salva = await repositorio.salvar({ organizacaoId: org, id, versaoEsperada: atual.versao, nova: tarefa, entradas: [entrada] });
        return { efeito: "REGISTRADO", tarefa: salva };
      } catch (e) { if (e.codigo !== "CONFLITO_DE_VERSAO" || i === tentativasDeConflito - 1) throw e; }
    }
    throw new ErroTarefa("CONFLITO_DE_VERSAO", "esgotadas as tentativas");
  }

  return Object.freeze({
    modo,
    /** Abre (ou reencontra, por chave) uma tarefa. Idempotente: a mesma origem+referência+índice devolve a mesma tarefa. */
    abrir: (p) => passivo("abrir", async () => {
      const agora = relogio();
      const t = novaTarefa({ id: gerarId(), modo, agora, proximaAcao: p.proximaAcao ?? { responsavel: RESPONSAVEL.SISTEMA, descricao: "Acompanhar" }, ...p });
      const entrada = entradaDeHistorico({ seq: null, tipo: "CRIADA", para: t.estado, por: p.por ?? SISTEMA, motivo: null, dados: { origem: t.origem, intencao: t.intencao }, agora });
      const { tarefa, criada } = await repositorio.criar(t, entrada);
      return { efeito: criada ? "CRIADA" : "JA_EXISTIA", tarefa };
    }),
    /** Liga mensagem/documento/pergunta/proposta/operação à tarefa. Idempotente; nunca associa por conteúdo — quem chama informa a evidência da associação. */
    vincular: (org, tarefaId, v) => passivo("vincular", async () => {
      const { criado, vinculo } = await repositorio.vincular(org, tarefaId, { ...v, em: relogio().toISOString(), por: v.por ?? SISTEMA });
      return { efeito: criado ? "VINCULADO" : "JA_VINCULADO", vinculo };
    }),
    /** Move a tarefa de estado (com próxima ação, resultado ou decisão conforme o destino). Estados de proposta exigem PROPOR. */
    avancar: (org, tarefaId, p) => passivo("avancar", async () => {
      if (SO_PROPOR.has(p.para) && modo !== MODO.PROPOR) return { efeito: "IGNORADO_PELO_MODO", motivo: `${p.para} exige o modo PROPOR` };
      return aplicar(org, tarefaId, (t) => transicionar(t, { ...p, por: p.por ?? SISTEMA, agora: relogio() }));
    }),
    falha: (org, tarefaId, p) => passivo("falha", async () => aplicar(org, tarefaId, (t) => registrarFalha(t, { ...p, por: p.por ?? SISTEMA, agora: relogio() }))),
    obter: (org, id) => repositorio.obter(org, id),
    historico: (org, id) => repositorio.historicoDe(org, id),
    vinculos: (org, id) => repositorio.vinculosDe(org, id),
    listar: (org, filtro) => repositorio.listar(org, filtro),
    abertas: (org, filtro = {}) => repositorio.listar(org, { ...filtro, estados: Object.values(ESTADO).filter((e) => !TERMINAIS.includes(e)) }),
    porVinculo: (org, tipo, ref) => repositorio.porVinculo(org, tipo, ref),
  });
}
