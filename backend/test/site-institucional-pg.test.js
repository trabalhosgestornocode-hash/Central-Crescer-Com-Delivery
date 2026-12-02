// Site Institucional contra um Postgres LOCAL e DESCARTÁVEL com a migration 175 REAL (checks, índices únicos,
// gatilhos de somente-inserção). Serviços reais; Storage, auditoria e métricas falsos em memória.
//   CHECKLIST_PERFIL_PG_URL=postgresql://postgres@127.0.0.1:<porta>/postgres node --test test/site-institucional-pg.test.js
// Sem a variável (ou com host não local) o arquivo é PULADO — não é falha.
import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { motivoPular, criarBancoDescartavel, sql } from "./helpers/pg-descartavel.js";
import { criarClientePg } from "./helpers/pg-supabase-mini.js";
import * as conteudo from "../src/modules/site-institucional/conteudo.js";
import * as casos from "../src/modules/site-institucional/casos.js";
import * as inscricoes from "../src/modules/site-institucional/inscricoes.js";
import * as midias from "../src/modules/site-institucional/midias.js";
import * as configuracoes from "../src/modules/site-institucional/configuracoes.js";
import { renderizarLanding } from "../src/modules/site-publico/sitePublico.js";

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const MIGRACAO = path.join(RAIZ, "database/migrations/175_site_institucional.sql");
const MODELO = readFileSync(path.join(RAIZ, "frontend/site/landing.html"), "utf8");
const U1 = "11111111-1111-4111-8111-111111111111", U2 = "22222222-2222-4222-8222-222222222222";
const SEGREDO = "s".repeat(48);
const ORG = "33333333-3333-4333-8333-333333333333";

let banco, deps, auditoria;
const autor1 = { id: U1, nome: "Editora", email: "e@exemplo.test" }, autor2 = { id: U2, nome: "Revisor", email: "r@exemplo.test" };
const TODAS = new Set(["site.conteudo.editar", "site.conteudo.revisar", "site.conteudo.publicar"]);
const storageMem = () => { const m = new Map(); return { arquivos: m, async enviar(c, b) { m.set(c, b); }, async baixar(c) { if (!m.has(c)) throw new Error("x"); return m.get(c); } }; };
const RESPOSTAS = () => ({
  nome: "Maria Teste", whatsapp: "(86) 98877-6655", email: "Maria@Exemplo.test", restaurante: "Açaí Exemplo Centro", endereco: "Rua A, 10, Centro, Teresina - PI",
  qtdRestaurantes: "2", qtdComDelivery: "2", instagram: "https://instagram.com/acaiexemplo", logistica: "Trabalho com entregadores próprios",
  canais: "Apenas iFood", faturamentoDelivery: "R$ 85.400,50", faturamentoSalao: "R$ 0,00", funcionarios: "7",
  dre: "Acompanho, mas os números não batem", prioridade: "Indicadores, Gestão, Capacidade, DRE, Fluxo de Caixa, Prestação de Contas, Receita, Despesas, Rentabilidade e Orçamento.",
  desafio: "Margem baixa no iFood.", objetivo: "Crescer com lucro.",
});
const abertura = () => inscricoes.emitirAbertura(SEGREDO, Date.now() - 10_000);
const uuid = () => crypto.randomUUID();

describe("Site Institucional (Postgres local + migration 175)", { skip: motivoPular }, () => {
  before(() => {
    banco = criarBancoDescartavel("site167");
    sql(banco.url, `create extension if not exists pgcrypto;
      do $$ begin create role anon; exception when duplicate_object then null; end $$;
      do $$ begin create role authenticated; exception when duplicate_object then null; end $$;
      create table perfis (id uuid primary key, nome text, email text);
      create table painel_administrativo_usuarios (usuario_id uuid primary key, ativo boolean default true);
      create function set_updated_at() returns trigger language plpgsql as $f$ begin new.updated_at = now(); return new; end $f$;
      insert into perfis values ('${U1}', 'Editora', 'e@exemplo.test'), ('${U2}', 'Revisor', 'r@exemplo.test');
      insert into painel_administrativo_usuarios values ('${U2}', true);`);
    sql(banco.url, null, { arquivo: MIGRACAO });
    auditoria = [];
    const base = { supabase: criarClientePg(banco.url), auditar: async (e) => { auditoria.push(e); }, storage: storageMem(), segredo: SEGREDO, modo: "previa" };
    deps = { ...base, metricas: { registrou: [], async registrar(ev) { this.registrou.push(ev); }, async totais() { return { visualizacao_pagina: 10, inicio_formulario: 4, conclusao_formulario: 2, clique_hotmart: 3 }; } } };
  });
  after(() => banco?.derrubar());

  test("fluxo editorial: rascunho → revisão → aprovado → publicado; editar não muda o que está no ar", async () => {
    const f = await conteudo.criar({ corpo: { tipo: "faq", dados: { pergunta: "Como participar?", resposta: "Preencha a aplicação." } }, autor: autor1 }, deps);
    assert.equal(f.status, "rascunho");
    assert.equal((await conteudo.pacote({}, deps)).faq.length, 0, "rascunho nunca é público");
    await assert.rejects(conteudo.transicionar({ id: f.id, acao: "publicar", autor: autor1, perms: TODAS }, deps), /Não é possível/);
    await conteudo.transicionar({ id: f.id, acao: "enviar_revisao", autor: autor1, perms: TODAS }, deps);
    assert.equal((await conteudo.pacote({}, deps)).faq.length, 0, "em revisão nunca é público");
    await conteudo.transicionar({ id: f.id, acao: "aprovar", autor: autor2, perms: TODAS }, deps);
    const pub = await conteudo.transicionar({ id: f.id, acao: "publicar", autor: autor2, perms: TODAS }, deps);
    assert.equal(pub.publicado_versao, 1);
    let p = await conteudo.pacote({}, deps);
    assert.equal(p.faq[0].resposta, "Preencha a aplicação.");
    const ed = await conteudo.editar({ id: f.id, corpo: { dados: { pergunta: "Como participar?", resposta: "TEXTO NOVO" }, versao: 1 }, autor: autor1 }, deps);
    assert.equal(ed.status, "rascunho");
    p = await conteudo.pacote({}, deps);
    assert.equal(p.faq[0].resposta, "Preencha a aplicação.", "a versão no ar continua a publicada");
    assert.equal((await conteudo.pacote({ fonte: "previa", incluirDemonstrativo: true }, deps)).faq[0].resposta, "TEXTO NOVO", "a prévia mostra o rascunho");
    await assert.rejects(conteudo.editar({ id: f.id, corpo: { dados: { pergunta: "x", resposta: "y" }, versao: 1 }, autor: autor1 }, deps), /alterado por outra pessoa/);
    // concorrência: revisor com a tela da v1 aberta tenta agir depois da edição (v2) → recusado, nada publicado errado
    await assert.rejects(conteudo.transicionar({ id: f.id, acao: "enviar_revisao", corpo: { versao: 1 }, autor: autor1, perms: TODAS }, deps), /mudou desde que você abriu/);
    // dois editores salvando ao mesmo tempo sobre a mesma versão: só um vence
    const corrida = await Promise.allSettled([1, 2].map((k) => conteudo.editar({ id: f.id, corpo: { dados: { pergunta: "Como participar?", resposta: `Editor ${k}` }, versao: 2 }, autor: autor1 }, deps)));
    assert.equal(corrida.filter((x) => x.status === "fulfilled").length, 1);
    assert.match(String(corrida.find((x) => x.status === "rejected").reason?.message), /alterado por outra pessoa/);
    const h = await conteudo.obter({ id: f.id }, deps);
    assert.deepEqual(h.historico.map((x) => x.acao).reverse(), ["criado", "enviado_revisao", "aprovado", "publicado", "editado", "editado"]);
    assert.equal((await conteudo.pacote({}, deps)).faq.find((x) => x.pergunta === "Como participar?").resposta, "Preencha a aplicação.", "a corrida não mexeu no que está no ar");
  });

  test("transições simultâneas no mesmo item (homologação no projeto de teste, 02/12): só uma grava, sem histórico em dobro", async () => {
    const f = await conteudo.criar({ corpo: { tipo: "faq", dados: { pergunta: "Corrida de transições?", resposta: "Só uma vence." } }, autor: autor1 }, deps);
    const envio = await Promise.allSettled([1, 2].map(() => conteudo.transicionar({ id: f.id, acao: "enviar_revisao", corpo: { versao: f.versao }, autor: autor1, perms: TODAS }, deps)));
    assert.equal(envio.filter((x) => x.status === "fulfilled").length, 1, "uma vence");
    assert.match(String(envio.find((x) => x.status === "rejected").reason?.message), /alterado por outra pessoa/);
    await conteudo.transicionar({ id: f.id, acao: "aprovar", autor: autor2, perms: TODAS }, deps);
    const pub = await Promise.allSettled([1, 2].map(() => conteudo.transicionar({ id: f.id, acao: "publicar", autor: autor2, perms: TODAS }, deps)));
    assert.equal(pub.filter((x) => x.status === "fulfilled").length, 1, "uma só publicação");
    const h = await conteudo.obter({ id: f.id }, deps);
    assert.deepEqual(h.historico.map((x) => x.acao).reverse(), ["criado", "enviado_revisao", "aprovado", "publicado"], "nenhum passo em dobro");
  });

  test("retirar do ar: some do público na hora e a auditoria interna fica", async () => {
    const f = await conteudo.criar({ corpo: { tipo: "faq", dados: { pergunta: "Retirar?", resposta: "Sim." } }, autor: autor1 }, deps);
    for (const [acao, a] of [["enviar_revisao", autor1], ["aprovar", autor2], ["publicar", autor2]]) await conteudo.transicionar({ id: f.id, acao, autor: a, perms: TODAS }, deps);
    assert.ok((await conteudo.pacote({}, deps)).faq.some((x) => x.pergunta === "Retirar?"));
    await assert.rejects(conteudo.transicionar({ id: f.id, acao: "retirar", corpo: {}, autor: autor2, perms: TODAS }, deps), /motivo/);
    await conteudo.transicionar({ id: f.id, acao: "retirar", corpo: { motivo: "Pedido do titular" }, autor: autor2, perms: TODAS }, deps);
    assert.ok(!(await conteudo.pacote({}, deps)).faq.some((x) => x.pergunta === "Retirar?"));
    const h = await conteudo.obter({ id: f.id }, deps);
    assert.equal(h.status, "arquivado");
    assert.equal(h.historico[0].acao, "retirado");
    assert.equal(h.historico[0].motivo, "Pedido do titular");
  });

  test("histórico é somente inserção (gatilho do banco)", () => {
    assert.throws(() => sql(banco.url, "update site_conteudos_historico set motivo = 'x'"), /somente inser/);
  });

  test("HTML e script são recusados; sem permissão não transiciona", async () => {
    await assert.rejects(conteudo.criar({ corpo: { tipo: "faq", dados: { pergunta: "<script>alert(1)</script>", resposta: "x" } }, autor: autor1 }, deps), /sem HTML/);
    await assert.rejects(conteudo.criar({ corpo: { tipo: "faq", dados: { pergunta: "ok", resposta: "<img src=x onerror=1>" } }, autor: autor1 }, deps), /sem HTML/);
    const f = await conteudo.criar({ corpo: { tipo: "faq", dados: { pergunta: "Sem perm", resposta: "x" } }, autor: autor1 }, deps);
    await assert.rejects(conteudo.transicionar({ id: f.id, acao: "enviar_revisao", autor: autor1, perms: new Set() }, deps), /permissão/);
  });

  test("conteúdo de demonstração nunca entra no pacote público", async () => {
    const d = await conteudo.criar({ corpo: { tipo: "faq", demonstrativo: true, dados: { pergunta: "Demo?", resposta: "Sim." } }, autor: autor1 }, deps);
    for (const [acao, a] of [["enviar_revisao", autor1], ["aprovar", autor2], ["publicar", autor2]]) await conteudo.transicionar({ id: d.id, acao, autor: a, perms: TODAS }, deps);
    assert.ok(!(await conteudo.pacote({ incluirDemonstrativo: false }, deps)).faq.some((x) => x.pergunta === "Demo?"));
    assert.ok((await conteudo.pacote({ incluirDemonstrativo: true }, deps)).faq.some((x) => x.pergunta === "Demo?"));
  });

  test("estudo de caso: exige indicadores, autorização e aprovação por OUTRA pessoa; o público nunca recebe a origem", async () => {
    const c = await conteudo.criar({ corpo: { tipo: "caso", dados: { titulo: "Caso Teste", identificacao: "anonimizada", rotuloAnonimo: "Hamburgueria no Piauí", exibir: { valoresAbsolutos: false, graficos: true } } }, autor: autor1 }, deps);
    const s = casos.serieSintetica("2026-12");
    const analise = casos.analisar({ ...s, antes: s.sugestao.antes, depois: s.sugestao.depois, hojeYm: "2026-12" });
    const retrato = casos.retrato(analise, ["vendas", "taxas"], { organizacaoId: ORG });
    await conteudo.editar({ id: c.id, corpo: { dados: c.dados, versao: 1, _indicadores: retrato }, autor: autor1 }, deps);
    await conteudo.transicionar({ id: c.id, acao: "enviar_revisao", autor: autor1, perms: TODAS }, deps);
    await assert.rejects(conteudo.transicionar({ id: c.id, acao: "aprovar", autor: autor2, perms: TODAS }, deps), /autorização/);
    const atual = await conteudo.obter({ id: c.id }, deps);
    await conteudo.editar({ id: c.id, corpo: { dados: { ...atual.dados, autorizacao: { registrada: true, titular: "Dono", forma: "Termo assinado", data: "2026-12-01" } }, versao: atual.versao }, autor: autor1 }, deps);
    await conteudo.transicionar({ id: c.id, acao: "enviar_revisao", autor: autor1, perms: TODAS }, deps);
    await assert.rejects(conteudo.transicionar({ id: c.id, acao: "aprovar", autor: autor1, perms: TODAS }, deps), /outra pessoa/);
    await conteudo.transicionar({ id: c.id, acao: "aprovar", autor: autor2, perms: TODAS }, deps);
    await conteudo.transicionar({ id: c.id, acao: "publicar", autor: autor2, perms: TODAS }, deps);
    const pub = (await conteudo.pacote({}, deps)).casos.find((x) => x.titulo === "Caso Teste");
    assert.equal(pub.empresa, "Hamburgueria no Piauí");
    const json = JSON.stringify(pub);
    assert.ok(!json.includes(ORG), "a empresa de origem não vai ao público");
    assert.ok(!json.includes("Termo assinado"), "a autorização não vai ao público");
    const vendas = pub.indicadores.itens.find((i) => i.chave === "vendas");
    assert.equal(vendas.antes, undefined, "sem valores absolutos quando não autorizado");
    assert.ok(vendas.serie.every((p) => p.valor === undefined && p.indice != null), "gráfico só em índice");
  });

  test("construtor de caso: períodos desiguais, abertos, incompletos e divergentes nunca viram número", () => {
    const s = casos.serieSintetica("2026-12");
    assert.throws(() => casos.analisar({ ...s, antes: { de: s.meses[0], ate: s.meses[4] }, depois: s.sugestao.depois, hojeYm: "2026-12" }), /mesmo número/);
    assert.throws(() => casos.analisar({ ...s, antes: s.sugestao.antes, depois: { de: s.meses[6], ate: "2026-12" }, hojeYm: "2026-12" }), /mesmo número|encerrado/);
    const furada = s.serie.map((m, i) => (i === 2 ? { ...m, valorVendas: null } : m));
    const a = casos.analisar({ serie: furada, antes: s.sugestao.antes, depois: s.sugestao.depois, hojeYm: "2026-12" });
    assert.equal(a.itens.find((i) => i.chave === "vendas").situacao, "incompleto");
    assert.throws(() => casos.retrato(a, ["vendas"]), /não pode ser divulgado/);
    const div = casos.analisar({ ...s, divergencias: [{ mes: s.meses[7], campo: "qtdPedidos", grupo: "desempenho", resolvidaPor: null }], antes: s.sugestao.antes, depois: s.sugestao.depois, hojeYm: "2026-12" });
    assert.equal(div.itens.find((i) => i.chave === "pedidos").situacao, "divergente");
    assert.equal(div.itens.find((i) => i.chave === "vendas").situacao, "disponivel");
    const zerada = s.serie.map((m, i) => (i < 6 ? { ...m, qtdPedidos: 0 } : m));
    const z = casos.analisar({ serie: zerada, antes: s.sugestao.antes, depois: s.sugestao.depois, hojeYm: "2026-12" });
    assert.equal(z.itens.find((i) => i.chave === "ticket").situacao, "sem_base", "ticket com zero pedidos não divide por zero");
    assert.equal(z.itens.find((i) => i.chave === "pedidos").situacao, "sem_base", "crescimento sobre base zero não vira percentual");
    const negativa = s.serie.map((m, i) => (i === 7 ? { ...m, valorVendas: -50000 } : m));
    const n = casos.analisar({ serie: negativa, antes: s.sugestao.antes, depois: s.sugestao.depois, hojeYm: "2026-12" });
    assert.equal(n.itens.find((i) => i.chave === "vendas").situacao, "inconsistente");
    assert.ok(n.itens.every((i) => [i.antes, i.depois, i.variacaoPercentual, i.pontosPercentuais].every((v) => v == null || Number.isFinite(v))), "nada de NaN/Infinity");
    const mud = casos.analisar({ ...s, mudancas: [{ mes: s.meses[8], de: "marketplace", para: "full_service" }], antes: s.sugestao.antes, depois: s.sugestao.depois, hojeYm: "2026-12" });
    assert.equal(mud.itens.find((i) => i.chave === "custos_ifood").situacao, "nao_comparavel");
  });

  test("inscrição: válida, idempotente, duplicada por restaurante, restaurante diferente aceito", async () => {
    const chave = uuid();
    const corpo = { abertura: abertura(), chaveIdempotencia: chave, respostas: RESPOSTAS(), consentimento: { aceito: true }, origem: { utm_source: "Instagram", referencia: "https://l.instagram.com/x" } };
    const r1 = await inscricoes.receber({ corpo, ip: "200.1.2.3" }, deps);
    assert.match(r1.protocolo, /^CR-[0-9A-Z]{6}$/);
    assert.deepEqual(await inscricoes.receber({ corpo, ip: "200.1.2.3" }, deps), { protocolo: r1.protocolo, repetido: true });
    const r3 = await inscricoes.receber({ corpo: { ...corpo, chaveIdempotencia: uuid(), respostas: { ...RESPOSTAS(), restaurante: "açaí  EXEMPLO centro" } } }, deps);
    assert.deepEqual(r3, { duplicada: true }, "duplicidade não revela o protocolo de outra pessoa");
    const r4 = await inscricoes.receber({ corpo: { ...corpo, chaveIdempotencia: uuid(), respostas: { ...RESPOSTAS(), restaurante: "Pizzaria Outra" } } }, deps);
    assert.notEqual(r4.protocolo, r1.protocolo);
    const linha = JSON.parse(sql(banco.url, `select row_to_json(i) from site_inscricoes i where protocolo = '${r1.protocolo}'`));
    assert.equal(linha.email, "maria@exemplo.test");
    assert.equal(linha.uf, "PI");
    assert.equal(linha.faturamento_delivery_centavos, 8540050);
    assert.equal(linha.faixa_faturamento, "80k_150k");
    assert.equal(linha.respostas.instagram, "@acaiexemplo");
    assert.equal(linha.origem.utm_source, "instagram");
    assert.equal(linha.origem.referencia, "l.instagram.com");
    assert.notEqual(linha.ip_hmac, "200.1.2.3");
    assert.equal(Object.keys(linha.respostas).filter((k) => !k.endsWith("Centavos")).length, 17, "as 17 respostas");
    assert.ok(deps.metricas.registrou.includes("conclusao_formulario"));
    assert.ok(auditoria.every((a) => !JSON.stringify(a.detalhes ?? {}).includes("maria@")), "auditoria sem dado pessoal");
  });

  test("inscrição: isca, envio rápido demais, sem consentimento e respostas inválidas são recusados", async () => {
    const base = { abertura: abertura(), chaveIdempotencia: uuid(), respostas: RESPOSTAS(), consentimento: { aceito: true } };
    await assert.rejects(inscricoes.receber({ corpo: { ...base, website: "http://spam" } }, deps), /Não foi possível enviar/);
    await assert.rejects(inscricoes.receber({ corpo: { ...base, abertura: inscricoes.emitirAbertura(SEGREDO) } }, deps), /validar o envio/);
    await assert.rejects(inscricoes.receber({ corpo: { ...base, abertura: "1.2.forjado" } }, deps), /validar o envio/);
    await assert.rejects(inscricoes.receber({ corpo: { ...base, consentimento: {} } }, deps), /aviso/);
    const ruim = { ...RESPOSTAS(), email: "sem-arroba", whatsapp: "123", qtdRestaurantes: "1", qtdComDelivery: "3", canais: "Inventado", faturamentoDelivery: "muito" };
    await assert.rejects(inscricoes.receber({ corpo: { ...base, respostas: ruim } }, deps), (e) => {
      assert.deepEqual(Object.keys(e.details.erros).sort(), ["canais", "email", "faturamentoDelivery", "qtdComDelivery", "whatsapp"]);
      return true;
    });
  });

  test("central comercial: filtros, status com histórico, exportação segura e anonimização", async () => {
    const lista = await inscricoes.listar({ filtros: { uf: "PI", faixa: "80k_150k" } }, deps);
    assert.ok(lista.total >= 1);
    const id = lista.itens[0].id;
    const det = await inscricoes.atualizar({ id, corpo: { status: "reuniao_agendada", responsavelId: U2, prioridade: "alta", dataRetorno: "2026-12-10", proximaAcao: "Confirmar horário" }, autor: autor2 }, deps);
    assert.equal(det.status, "reuniao_agendada");
    assert.equal(det.responsavel_nome, "Revisor");
    await assert.rejects(inscricoes.atualizar({ id, corpo: { responsavelId: U1 } }, deps), /Painel Administrativo/);
    await inscricoes.registrar({ id, corpo: { tipo: "contato", canal: "whatsapp", texto: "Falei com a Maria." }, autor: autor2 }, deps);
    const k = await inscricoes.kanban({}, deps);
    assert.equal(k.colunas.find((c) => c.id === "reuniao_agendada").total, 1);
    const vg = await inscricoes.visaoGeral({}, { ...deps });
    assert.equal(vg.reunioesAgendadas, 1);
    assert.equal(vg.vendasHotmart, null, "vendas nunca estimadas");
    assert.equal(vg.taxaConclusao, 50);
    sql(banco.url, `update site_inscricoes set nome = '=HYPERLINK("x")' where id = '${id}'`);
    const csv = await inscricoes.exportar({ filtros: {}, autor: autor2 }, deps);
    assert.ok(csv.conteudo.includes(`"'=HYPERLINK(""x"")"`), "célula com fórmula é neutralizada");
    assert.ok(auditoria.some((a) => a.acao === "site.inscricao.exportada"));
    const anon = await inscricoes.anonimizar({ id, corpo: { motivo: "Pedido do titular" }, autor: autor2 }, deps);
    assert.equal(anon.nome, "[anonimizado]");
    assert.equal(anon.email, "[anonimizado]");
    assert.ok(anon.respostas.every((r) => !["nome", "email", "whatsapp", "endereco", "desafio"].includes(r.id) || r.resposta == null));
    await assert.rejects(inscricoes.atualizar({ id, corpo: { status: "convertido" } }, deps), /anonimizada/);
  });

  test("mídias: tipo pelos bytes, duplicidade pelo SHA-256, pública só com autorização, arquivo privado nunca sai", async () => {
    const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAIAAAADCAIAAAA2iEnWAAAAEklEQVR4nGP4z8DAwMDAwMAAAA4AAWSHdRwAAAAASUVORK5CYII=", "base64");
    assert.deepEqual({ ...midias.inspecionarImagem(png) }, { mime: "image/png", ext: "png", largura: 2, altura: 3 });
    assert.equal(midias.inspecionarImagem(Buffer.from("<svg onload=alert(1)>".padEnd(40))), null);
    await assert.rejects(midias.enviarImagem({ corpo: { arquivo: Buffer.from("GIF89a....................................").toString("base64") }, autor: autor1 }, deps), /Formato não aceito/);
    const m = await midias.enviarImagem({ corpo: { arquivo: png.toString("base64"), alt: "Teste" }, autor: autor1 }, deps);
    const de_novo = await midias.enviarImagem({ corpo: { arquivo: png.toString("base64") }, autor: autor1 }, deps);
    assert.equal(de_novo.id, m.id);
    assert.equal(de_novo.duplicada, true);
    assert.equal(deps.storage.arquivos.size, 1);
    assert.equal(await midias.arquivoPublico({ id: m.id }, deps), null, "privada não é servida");
    await assert.rejects(midias.alterar({ id: m.id, corpo: { publica: true } }, deps), /autorização/);
    assert.throws(() => sql(banco.url, `update site_midias set publica = true where id = '${m.id}'`), /check/i);
    await midias.alterar({ id: m.id, corpo: { publica: true, autorizacao: { registrada: true, titular: "Equipe", forma: "Foto própria", data: "2026-12-01" } } }, deps);
    assert.ok((await midias.arquivoPublico({ id: m.id }, deps)).buffer.equals(png));
  });

  test("configurações: Hotmart desligada por padrão; ligar exige oferta vigente; nunca expõe condições não aprovadas", async () => {
    const cfg = await configuracoes.ler(deps);
    assert.equal(cfg.hotmart.habilitado, false);
    assert.equal(configuracoes.publicas(cfg).hotmart, null);
    await assert.rejects(configuracoes.salvar({ chave: "hotmart", corpo: { ...cfg.hotmart, habilitado: true, ofertaVigente: "" }, autor: autor2 }, deps), /oferta/);
    await assert.rejects(configuracoes.salvar({ chave: "hotmart", corpo: { ...cfg.hotmart, checkout: "https://pagamento-falso.com/x" }, autor: autor2 }, deps), /domínio/);
    const h = await configuracoes.salvar({ chave: "hotmart", corpo: { ...cfg.hotmart, habilitado: true, ofertaVigente: "Turma confirmada em 02/12 (teste)", _versao: cfg.hotmart._versao }, autor: autor2 }, deps);
    assert.equal(h._versao, cfg.hotmart._versao + 1);
    const pubH = configuracoes.publicas(await configuracoes.ler(deps)).hotmart;
    assert.equal(pubH.condicoes, null);
    assert.ok(pubH.url.startsWith("https://hotmart.com/"));
  });

  test("landing montada com o conteúdo publicado: seções aparecem no modo público só com conteúdo real", async () => {
    const dados = { pacote: await conteudo.pacote({}, deps), publicas: configuracoes.publicas(await configuracoes.ler(deps)), midias: {} };
    const html = renderizarLanding(MODELO, { modo: "publico", origem: null, dados });
    assert.match(html, /id="resultados"/, "há caso publicado → seção de resultados no ar");
    assert.match(html, /href="\/casos\/caso-teste"/);
    assert.match(html, /href="#resultados">Resultados/, "o menu ganha o item");
    assert.doesNotMatch(html, /Operação A|pendente-tag|aviso-previa/);
    assert.match(html, /Como participar\?/, "FAQ publicada substitui a lista padrão");
    assert.match(html, /data-cta="hotmart"[^>]*>Ver a oferta na Hotmart/);
    assert.doesNotMatch(html, /<script>alert/);
  });
});
