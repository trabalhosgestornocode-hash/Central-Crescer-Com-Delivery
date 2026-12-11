// Produtos / CMV 2.0 no APP REAL, em navegador real (mesma técnica de fichasLoja Doces.browser.test.js: servidor estático
// + API falsa que registra as chamadas + Supabase falso). Sem Playwright o teste é PULADO.
//   CHECKLIST_PLAYWRIGHT_PATH=<...>/node_modules/playwright node --test frontend/test/produtosCmv2.browser.test.js
// Opcional: CMV2_RETRATO=<retrato.json> (gerado por backend/scripts/retrato-cmv2.mjs, só leitura) usa respostas reais;
//           CMV2_SHOTS=<pasta> grava capturas desktop e mobile.
import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve, sep, extname } from "node:path";
import { fileURLToPath } from "node:url";

let chromium;
try { ({ chromium } = createRequire(import.meta.url)(process.env.CHECKLIST_PLAYWRIGHT_PATH || "playwright")); } catch { /* pulado */ }
const PULAR = !chromium && "Configure CHECKLIST_PLAYWRIGHT_PATH (Playwright) para rodar no navegador";
const RAIZ = resolve(fileURLToPath(new URL("..", import.meta.url)));
const UND = { id: "00000000-0000-4000-8000-0000000000c1", nome: "Matriz" };
const CONTA = "00000000-0000-4000-8000-0000000000a1";
const MIME = { ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".html": "text/html; charset=utf-8", ".json": "application/json" };
const PAPEIS = {
  admin: { papelRotulo: "Administrador", permissoes: ["dashboard.ver", "produtos.ver", "produtos.editar", "insumos.ver", "insumos.editar", "cmv.ver", "configuracoes.ver", "configuracoes.gerenciar"] },
  consulta: { papelRotulo: "Consulta", permissoes: ["dashboard.ver", "produtos.ver", "insumos.ver", "cmv.ver", "configuracoes.ver"] },
  // Hipotético perfil de cozinha (proposta da 2.1): vê produtos, edita a ficha, mas SEM cmv.ver.
  cozinha: { papelRotulo: "Cozinha", permissoes: ["dashboard.ver", "produtos.ver", "produtos.editar"] },
  // Papéis REAIS de cozinha (migration 165): conta dedicada, sem cmv.ver; edição só com a concessão explícita.
  kitchen: { papelRotulo: "Cozinha", permissoes: ["produtos.ver"] },
  kitchen_editor: { papelRotulo: "Cozinha (edita ficha operacional)", permissoes: ["produtos.ver", "ficha_operacional.editar"] },
};
// Lista da página Produção (ids no formato UUID, como na API real)
const FICHA_CB = "0f1e2d3c-4b5a-4968-8776-655443322110";
const LISTA_PRODUCAO = [
  { id: FICHA_CB, nome: "CREME BASE", natureza: "preparacao", unidade_rendimento: "g", tem_modo_preparo: true },
  { id: "1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d", nome: "BOLO BASE", natureza: "produto_final", unidade_rendimento: null, tem_modo_preparo: false },
  { id: "2b3c4d5e-6f7a-4b8c-9d0e-1f2a3b4c5d6e", nome: "COOKIE TRADICIONAL", natureza: "produto_final", unidade_rendimento: null, tem_modo_preparo: false },
];
// Ficha operacional sintética (estado do servidor falso, por produto)
const OPS = new Map();
const opVazia = () => ({ versao: 0, operacional: null });
function respOperacional(id, papel) {
  const s = OPS.get(id) ?? opVazia();
  const o = s.operacional ?? {};
  const itens = [["etapas", "Modo de preparo", (o.etapas ?? []).length > 0], ["tempo", "Tempo de preparo ativo", o.tempo_preparo_ativo_min != null], ["armazenamento", "Armazenamento", !!o.armazenamento],
    ["validade", "Validade conferida", !!o.validade_validada_por], ["alergenos", "Alérgenos conferidos", !!o.alergenos_verificados_por]].map(([chave, rotulo, ok]) => ({ chave, rotulo, ok }));
  const ok = itens.filter((i) => i.ok).length;
  const verCusto = PAPEIS[papel].permissoes.includes("cmv.ver");
  return { produto: { id, nome: "CREME BASE", natureza: "preparacao" }, operacional: s.operacional, versao: s.versao, fotos: { oficial: null, etapas: {} },
    completude_operacional: { itens, ok, total: itens.length, pct: (ok / itens.length) * 100, completa: ok === itens.length },
    completude_financeira: { custo_confiavel: false, motivos: ["O rendimento parece estar em outra unidade."], custo_unitario: verCusto ? 20.27 : null, custos_visiveis: verCusto } };
}

// ---------------------------------------------------------------- dados sintéticos (formato idêntico ao da API)
const P = (id, nome, tipo, situacao, pendencias = [], extra = {}) => ({ id, nome, tipo, vendavel: tipo !== "submontagem", homologacao: { elegivel: false, motivos: [] }, situacao, pendencias, rendimento: 1, unidade_rendimento: null, ...extra }); // formato real de /pendencias: homologacao = elegibilidade
const catalogo = {
  rendimento_unidade_suspeita: { criticidade: "critica", onde: "Rendimento e porcionamento", problema: "O rendimento parece estar em uma unidade diferente da informada (ex.: 2,6 kg digitado como 2,6 g).", impacto: "O custo por grama fica ~1.000× maior.", correcao: "Pese o lote pronto e informe 2.6 g." },
  insumo_sem_custo: { criticidade: "critica", onde: "Insumos e embalagens", problema: "Insumo sem preço de compra válido.", impacto: "O custo fica incompleto.", correcao: "Cadastre o preço uma vez." },
  preparacao_comprometida: { criticidade: "alta", onde: "Preparações utilizadas", problema: "Uma preparação usada nesta ficha tem pendência crítica.", impacto: "Custo herdado não confiável.", correcao: "Corrija a preparação indicada." },
  sem_preco_venda: { criticidade: "media", onde: "Preço de venda e canais", problema: "Produto vendável sem preço de venda.", impacto: "Sem CMV %.", correcao: "Informe o preço." },
};
const sintetico = () => {
  const produtos = [
    P("cb", "CREME BASE", "submontagem", "inconsistente", [{ codigo: "rendimento_unidade_suspeita", detalhe: { rendimento: 2.6, unidade: "g", massa_componentes: 2700, sugestao: 2600 } }], { vendavel: false, rendimento: 2.6, unidade_rendimento: "g" }),
    P("bolo", "BOLO BASE", "sobremesa", "incompleta", [{ codigo: "preparacao_comprometida", detalhe: "cb" }, { codigo: "sem_preco_venda" }]),
    P("cap", "CAPPUCCINO", "bebida", "inconsistente", [{ codigo: "insumo_sem_custo", detalhe: "AGUA" }, { codigo: "sem_preco_venda" }]),
    P("cook", "COOKIE TRADICIONAL", "sobremesa", "aguardando_revisao", [{ codigo: "sem_preco_venda" }]),
  ];
  const causas = [
    { chave: "ins:agua", codigo: "insumo_sem_custo", criticidade: "critica", alvo: { tipo: "insumo", id: "agua" }, nome: "AGUA", ...catalogo.insumo_sem_custo, qtd_impactados: 77, qtd_diretos: 70, impactados: ["cap"], diretos: ["cap"] },
    { chave: "rend:cb", codigo: "rendimento_unidade_suspeita", criticidade: "critica", alvo: { tipo: "produto", id: "cb" }, nome: "CREME BASE", detalhe: { rendimento: 2.6, unidade: "g", massa_componentes: 2700, sugestao: 2600 }, ...catalogo.rendimento_unidade_suspeita, qtd_impactados: 2, qtd_diretos: 1, impactados: ["cb", "bolo"], diretos: ["cb"] },
  ];
  const saude = { perfil: { modelo: "marca_propria", recursos: { assistente_receitas: true, homologacao: true, revisao_rendimentos: true } },
    resumo: { produtos_finais: 3, preparacoes: 1, por_situacao: { inconsistente: 2, incompleta: 1, aguardando_revisao: 1 }, insumos: 3, insumos_sem_custo: 1, insumos_custo_zero_declarado: 0, homologadas: 0, elegiveis_homologacao: 1, rendimentos_suspeitos: 1, fichas_sem_pendencia: 1, qualidade_pct: 25 },
    dimensoes: { receita_completa: 4, custo_confiavel: 1, cmv_disponivel: 0, rentabilidade_disponivel: 0 },
    precos: { vendaveis: 3, com_preco: 0, cobertura_pct: 0, linhas: 0, condicoes_configuradas: false }, causas_raiz: causas, evolucao_correcoes: [], ultima_atualizacao_custo: null };
  const reccb = { produto_id: "cb", natureza: "preparacao", nome: "CREME BASE", proxima_etapa: "porcionamento", custo_unitario: 20.0009,
    etapas: [{ etapa: "identificacao", estado: "valida", pendencias: [] }, { etapa: "ingredientes", estado: "valida", pendencias: [] }, { etapa: "aproveitamento", estado: "valida", pendencias: [] },
      { etapa: "porcionamento", estado: "pendente", pendencias: [{ codigo: "rendimento_unidade_suspeita", detalhe: { sugestao: 2600, unidade: "g" }, ...catalogo.rendimento_unidade_suspeita }] }, { etapa: "revisao", estado: "bloqueada", pendencias: [] }],
    dados: { identificacao: { nome: "CREME BASE" }, porcionamento: { rendimento: 2.6, unidade_rendimento: "g" }, precos: [],
      ingredientes: [{ ficha_id: "f1", tipo: "insumo", nome: "INSUMO A", quantidade: 1200, unidade: "g", unidade_base: "g", custo_unitario_base: 0.015, custo_aplicado: 17.7, ativo: true },
        { ficha_id: "f2", tipo: "insumo", nome: "INSUMO D", quantidade: 300, unidade: "g", unidade_base: "g", custo_unitario_base: 0.04, custo_aplicado: 12.1, ativo: true }] }, rascunho: null };
  const recBolo = { ...reccb, produto_id: "bolo", natureza: "produto_final", nome: "BOLO BASE", proxima_etapa: "ingredientes", custo_unitario: 8000,
    etapas: ["identificacao", "ingredientes", "aproveitamento", "porcionamento", "complementares", "precos", "revisao"].map((e) => ({ etapa: e, estado: e === "ingredientes" || e === "precos" ? "pendente" : e === "revisao" ? "bloqueada" : "valida", pendencias: [] })),
    dados: { ...reccb.dados, porcionamento: { rendimento: 12, unidade_rendimento: null }, ingredientes: [{ ficha_id: "f3", tipo: "submontagem", nome: "CREME BASE", quantidade: 400, unidade: "g", unidade_base: "g", custo_unitario_base: 20.0009, custo_aplicado: 8000.36, ativo: true }] } };
  return { saude, pend: { catalogo, causas_raiz: causas, produtos }, homol: { elegiveis: [{ id: "cook", nome: "COOKIE TRADICIONAL", situacao: "aguardando_revisao", elegivel: true, motivos: [] }], bloqueadas: [{ id: "cb", nome: "CREME BASE", situacao: "inconsistente", motivos: [catalogo.rendimento_unidade_suspeita.problema] }], homologadas: 0, padronizadas: 0 },
    rend: { itens: [{ produto_id: "cb", nome: "CREME BASE", unidade: "g", rendimento_atual: 2.6, massa_ingredientes: 2700, linhas_comparaveis: 4, linhas_total: 4, origem: { arquivo: "fichas-doces.xlsx", aba: "B49", rendimento_planilha: 2.6 }, causa: "Valor provavelmente em kg: 2600 g = 97% da massa.", sugestao: 2600, confianca: "alta", rendimento_proposto: 2600, editado: false, custo_unitario_antes: 20.0009, custo_unitario_depois: 0.0200, dependentes: 1, impacto_dependentes: [], reducao_custo_dependentes: 7992.3 },
      { produto_id: "sg", nome: "PEIXE GRELHADO", unidade: "g", rendimento_atual: 1.5, massa_ingredientes: 540, linhas_comparaveis: 3, linhas_total: 3, origem: null, causa: "Nem 1.5 nem 1500 g são compatíveis com 540 g — exige pesagem.", sugestao: null, confianca: "nenhuma", rendimento_proposto: null, editado: false, custo_unitario_antes: 31.2, custo_unitario_depois: null, dependentes: 13, impacto_dependentes: [], reducao_custo_dependentes: 0 }] },
    custoZero: { agua: { insumo: { id: "agua", nome: "AGUA", natureza_custo: "desconhecido", preco_unitario: 0 }, afetados: 77, ficariam_sem_pendencia: 70, continuariam_com_pendencia: 7, itens: [{ id: "cap", nome: "CAPPUCCINO", situacao_antes: "inconsistente", situacao_depois: "aguardando_revisao", pendencias_restantes: [] }], aviso: "Declarar custo zero é uma decisão de metodologia." } },
    recuperacao: { "cb": reccb, bolo: recBolo, cap: { ...recBolo, produto_id: "cap", nome: "CAPPUCCINO" }, cook: { ...recBolo, produto_id: "cook", nome: "COOKIE TRADICIONAL", etapas: recBolo.etapas.map((e) => ({ ...e, estado: e.etapa === "revisao" ? "pronta" : e.etapa === "precos" ? "pendente" : "valida" })) } },
    simulacao: {},
  };
};

const RETRATO = process.env.CMV2_RETRATO ? JSON.parse(readFileSync(process.env.CMV2_RETRATO, "utf8")) : null;
const api = { chamadas: [], corpos: [], papel: "admin", modulos: ["dashboard", "products_cmv", "ingredients", "products_cmv_v2"], d: sintetico(), nomeEmpresa: "Loja Doces" };
const usar = (d, nome) => Object.assign(api, { d, nomeEmpresa: nome, chamadas: [], corpos: [] });
let servidor; let base; let browser;
const json = (res, status, corpo) => { res.writeHead(status, { "Content-Type": "application/json" }); res.end(JSON.stringify(corpo)); };
const lerCorpo = (req) => new Promise((ok) => { let b = ""; req.on("data", (c) => (b += c)); req.on("end", () => { try { ok(b ? JSON.parse(b) : null); } catch { ok(null); } }); });

const servidorTratador = async (req, res) => {
    const u = new URL(req.url, "http://x"); const c = u.pathname; let m;
    if (c === "/api/config") return json(res, 200, { supabaseUrl: "http://127.0.0.1:9", supabaseAnonKey: "x" });
    if (c.startsWith("/api/v1/")) {
      const corpo = req.method === "GET" ? null : await lerCorpo(req);
      api.chamadas.push(`${req.method} ${c}`); if (corpo) api.corpos.push({ chamada: `${req.method} ${c}`, corpo });
      const papel = PAPEIS[api.papel]; const d = api.d;
      const ctx = () => ({ contextToken: "ctx", expiraEm: new Date(Date.now() + 8 * 3600e3).toISOString(), sessionId: "s", perfil: { id: CONTA, nome: "Conta" },
        empresa: { id: "org", nome: api.nomeEmpresa, logoUrl: null, status: "ativa" }, unidade: UND, papel: api.papel, papelRotulo: papel.papelRotulo, permissoes: papel.permissoes, modulos: api.modulos, impersonando: false });
      if (c === "/api/v1/me") return json(res, 200, { data: { id: CONTA, email: "admin@exemplo.test", nome: "Admin", superadmin: false, painelAdministrativo: false, senhaProvisoria: false } });
      if (c === "/api/v1/sessao/perfis") return json(res, 200, { data: [{ id: CONTA, nome: "Admin", ativo: true, temPin: false }] });
      if (c === "/api/v1/sessao/acessos") return json(res, 200, { data: { superadmin: false, painelAdministrativo: false, opcoes: [{ organizacaoId: "org", unidadeId: UND.id, empresaNome: api.nomeEmpresa, unidadeNome: UND.nome, papel: api.papel, papelRotulo: papel.papelRotulo, acessivel: true, empresaStatus: "ativa" }] } });
      if (c === "/api/v1/sessao/selecionar") return json(res, 201, { data: ctx() });
      if (c === "/api/v1/sessao/atual") return json(res, 200, { data: ctx() });
      if (c === "/api/v1/sessao/unidades") return json(res, 200, { data: { unidades: [UND] } });
      if (c === "/api/v1/realtime/credencial") return json(res, 200, { data: { topicos: [], expiraEm: new Date(Date.now() + 300e3).toISOString(), validadeS: 300 } });
      if (c === "/api/v1/cmv") { res.writeHead(400, { "Content-Type": "application/json" }); return res.end(JSON.stringify({ error: "Tabela comercial (balcão) não configurada para esta unidade.", codigo: "TABELA_NAO_CONFIGURADA" })); }
      if (c === "/api/v1/produtos/cmv/saude") return json(res, 200, { data: d.saude });
      // Gestão comercial: só existe quando o cenário traz `d.comercial`.
      if (d.comercial) {
        if (c === "/api/v1/produtos/cmv/catalogo") return json(res, 200, { data: d.comercial.catalogo });
        if (c === "/api/v1/produtos/cmv/disponibilidade") { for (const i of d.comercial.catalogo.itens) if (corpo.ids.includes(i.id)) i.disponibilidade = corpo.status; return json(res, 200, { data: { alterados: corpo.ids.length } }); }
        if ((m = c.match(/^\/api\/v1\/produtos\/([^/]+)\/homologacao$/))) { const i = d.comercial.catalogo.itens.find((y) => y.id === m[1]); i.homologacao = corpo.acao === "homologar" ? "homologada" : "pendente"; i.homologavel = corpo.acao !== "homologar"; return json(res, 200, { data: { id: m[1] } }); }
        if (/\/versoes\/comparar$/.test(c)) return json(res, 200, { data: d.comercial.comparacao });
        if (/\/versoes\/\d+\/restaurar$/.test(c)) return json(res, 200, { data: { versao: 1 } });
        if (/\/versoes$/.test(c)) return json(res, 200, { data: d.comercial.versoes });
        if (c === "/api/v1/produtos/cmv/quantidades") return json(res, 200, { data: d.comercial.quantidades });
        if (c === "/api/v1/produtos/cmv/quantidades/previa") return json(res, 200, { data: { linhas: [{ ficha: "BOLO BASE", preparacao: "CREME BASE", de: 1, para: 1000, unidade: "g" }], fichas: [{ id: "bolo", nome: "BOLO BASE", custo_antes: 1, custo_depois: 9 }] } });
        if (c === "/api/v1/produtos/cmv/quantidades/corrigir") return json(res, 200, { data: { corrigidos: corpo.itens.length } });
        if (/\/quantidades\/[^/]+\/decisao$/.test(c)) return json(res, 200, { data: {} });
        if (c === "/api/v1/produtos/cmv/precos/empresas") return json(res, 200, { data: { empresas: [{ id: "org", nome: "Loja A", atual: true }, { id: "org2", nome: "Loja B", atual: false }] } });
        if (c === "/api/v1/produtos/cmv/precos/previa") return json(res, 200, { data: corpo.aba ? d.comercial.previa(corpo.empresas) : { abas: ["TESTE"] } });
        if (c === "/api/v1/produtos/cmv/precos/aplicar") return json(res, 200, { data: { precos: 2, faixas_peso: 2, empresas: 2 } });
        if (c === "/api/v1/produtos/cmv/buffet") return json(res, 200, { data: { faixas: [{ codigo: "dias", rotulo: "Dias normais", preco_kg: 100 }], itens: [{ id: "cb", nome: "CREME BASE", custo_kg: 25 }] } });
        if (c === "/api/v1/produtos/cmv/revisao-comercial") return json(res, 200, { data: { contagens: { ativos: 3, pausados: 0, inativos: 0, ativos_com_preco: 0, ativos_sem_preco: 3, homologados: 0, duplicidades: 0 }, ativos_sem_preco: [{ id: "bolo", nome: "BOLO BASE" }], duplicados: [], ultima_validacao: null } });
      }
      if (c === "/api/v1/produtos/cmv/catalogo") return json(res, 200, { data: { itens: d.pend.produtos.map((p) => ({ id: p.id, nome: p.nome, tipo: p.tipo, vendavel: p.vendavel, situacao: p.situacao, disponibilidade: "ativo", rendimento: p.rendimento, unidade_rendimento: p.unidade_rendimento, custo: null, canais: [], principal: null, pendencias: p.pendencias.length })), indicadores: {} } });
      if (c === "/api/v1/produtos/cmv/insumos") { const i = (id, nome, unidade, custo, tipo = "outro") => ({ id, nome, tipo, unidade, preco_compra: custo, quantidade_embalagem: 1, custo_unitario: custo, custo_zero: false, referencia: false, atualizado_em: null, fichas: [] });
        return json(res, 200, { data: { itens: [i("agua", "AGUA", "ml", null), i("lc", "INSUMO A", "g", 0.015), i("cx", "CAIXA KRAFT", "un", 1.2, "embalagem")] } }); }
      if (/\/composicao$/.test(c)) return json(res, 200, { data: { rendimento: 1, unidade_rendimento: null, custo_lote: null, custo_embalagem_lote: 0, mao_de_obra: null, itens: [] } });
      if (c === "/api/v1/produtos/cmv/pendencias") return json(res, 200, { data: d.pend });
      if (c === "/api/v1/produtos/cmv/rascunhos" && req.method === "GET") return json(res, 200, { data: [] });
      if (c === "/api/v1/produtos/cmv/rascunhos" && req.method === "POST") return json(res, 200, { data: { id: "r1", ...corpo } });
      if ((m = c.match(/^\/api\/v1\/produtos\/cmv\/rascunhos\/([^/]+)$/)) && req.method === "PUT") return json(res, 200, { data: { id: m[1], ...corpo } });
      if (c === "/api/v1/produtos/cmv/rendimentos/previa") return json(res, 200, { data: d.rend });
      if (c === "/api/v1/produtos/cmv/rendimentos/aplicar") return json(res, 200, { data: { lote_id: "l1", corrigidos: corpo.itens.length, recalculados: 2 } });
      if ((m = c.match(/^\/api\/v1\/produtos\/cmv\/custo-zero\/([^/]+)\/previa$/))) return json(res, 200, { data: d.custoZero[m[1]] ?? Object.values(d.custoZero)[0] });
      if (c === "/api/v1/produtos/cmv/homologacao/previa") return json(res, 200, { data: d.homol });
      if (c === "/api/v1/produtos/cmv/homologacao/lote") return json(res, 200, { data: { homologadas: corpo.ids, recusadas: [] } });
      if (c === "/api/v1/produtos/cmv/fichas/erro/recuperacao") return json(res, 500, { error: { message: "Falha simulada do servidor" } });
      if ((m = c.match(/^\/api\/v1\/produtos\/cmv\/fichas\/([^/]+)\/recuperacao$/))) return json(res, 200, { data: d.recuperacao[m[1]] ?? Object.values(d.recuperacao)[0] });
      if ((m = c.match(/^\/api\/v1\/produtos\/cmv\/fichas\/([^/]+)\/simular$/))) return json(res, 200, { data: d.simulacao[m[1]] ?? { produto: { id: m[1] }, canais: [{ canal: "ifood", preco_oficial: null, origem_preco: null, disponivel: true, custo: 9, preco: corpo.preco ?? 30, condicao_configurada: true, deducoes_pct: 0.295, deducoes_fixas: 0, cmv_pct: 30, margem_bruta: 21, margem_bruta_pct: 70, margem_contribuicao: 12.15, margem_contribuicao_pct: 40.5, preco_para_meta_cmv: 30, preco_para_margem_alvo: 19.6, avisos: [] }], aviso: "Simulação: nenhum preço real é alterado. Margem de contribuição não é lucro líquido (faltam despesas fixas)." } });
      if (c === "/api/v1/produtos/cmv/fichas" && req.method === "POST") return json(res, 200, { data: { id: "novo", nome: corpo.nome } });
      if (c === "/api/v1/produtos/cmv/producao") return json(res, 200, { data: { itens: LISTA_PRODUCAO } });
      // 2.1 — ficha operacional
      if ((m = c.match(/^\/api\/v1\/produtos\/cmv\/fichas\/([^/]+)\/operacional$/)) && req.method === "GET") return json(res, 200, { data: respOperacional(m[1], api.papel) });
      if ((m = c.match(/^\/api\/v1\/produtos\/cmv\/fichas\/([^/]+)\/operacional$/)) && req.method === "PUT") {
        const s = OPS.get(m[1]) ?? opVazia();
        if (corpo.versao !== s.versao) { res.writeHead(409, { "Content-Type": "application/json" }); return res.end(JSON.stringify({ error: "Esta ficha foi alterada por outra pessoa." })); }
        const etapas = corpo.etapas.map((e, i) => ({ id: e.id ?? `00000000-0000-4000-8000-${String(900 + i).padStart(12, "0")}`, texto: e.texto, tempo_min: e.tempo_min ?? null }));
        OPS.set(m[1], { versao: s.versao + 1, operacional: { ...corpo, etapas, validade_validada_por: corpo.confirmar_validade ? "Admin" : null, validade_validada_em: corpo.confirmar_validade ? "2026-11-28T12:00:00Z" : null, alergenos_verificados_por: corpo.confirmar_alergenos ? "Admin" : null, alergenos_verificados_em: corpo.confirmar_alergenos ? "2026-11-28T12:00:00Z" : null } });
        return json(res, 200, { data: { versao: s.versao + 1, alterados: ["etapas"] } });
      }
      if ((m = c.match(/^\/api\/v1\/produtos\/cmv\/fichas\/([^/]+)\/producao$/))) {
        const o = OPS.get(m[1])?.operacional ?? {};
        return json(res, 200, { data: { nome: "CREME BASE", natureza: "preparacao", rendimento: 2600, unidade_rendimento: "g", foto: null,
          composicao: [{ nome: "INSUMO A", tipo: "insumo", quantidade: 1200, unidade: "g" }, { nome: "INSUMO D", tipo: "insumo", quantidade: 300, unidade: "g" }],
          etapas: (o.etapas ?? []).map((e, i) => ({ ordem: i + 1, texto: e.texto, tempo_min: e.tempo_min, foto: null })), tempos: { preparo_ativo_min: o.tempo_preparo_ativo_min ?? null, descanso_min: null, coccao_min: null },
          dificuldade: o.dificuldade ?? null, equipamentos: o.equipamentos ?? [], parametros: o.parametros ?? [], armazenamento: o.armazenamento ?? null,
          validade: o.validade_texto ? { texto: o.validade_texto, conferida: !!o.validade_validada_por } : null, alergenos: { lista: o.alergenos ?? [], conferidos: !!o.alergenos_verificados_por }, padrao_montagem: null, observacoes: null } });
      }
      if ((m = c.match(/^\/api\/v1\/produtos\/cmv\/fichas\/([^/]+)\/escalar$/))) {
        const fator = corpo.tipo === "fator" ? corpo.valor : corpo.valor / 2600;
        return json(res, 200, { data: { fator, rendimento: 2600 * fator, unidade_rendimento: "g", simulacao: true, avisos: ["A proporcionalidade precisa ser confirmada pela cozinha."],
          linhas: [{ nome: "INSUMO A", unidade: "g", quantidade_original: 1200, quantidade: 1200 * fator }, { nome: "Ovo", unidade: "un", quantidade_original: 3, quantidade: 3 * fator, fracionada: !Number.isInteger(3 * fator) }] } });
      }
      if (c.startsWith("/api/v1/insumos") && d.custoZero && !d.custoZero.agua) {
        // retrato real: insumos sem custo (das prévias) + insumos com preço vistos nas fichas
        const vistos = new Map(Object.values(d.custoZero).map((z) => [z.insumo.id, { id: z.insumo.id, nome: z.insumo.nome, unidade_medida: "ml", preco_unitario: 0, tipo: "outro" }]));
        for (const r of Object.values(d.recuperacao)) for (const x of r.dados.ingredientes) if (x.insumo_id && !vistos.has(x.insumo_id)) vistos.set(x.insumo_id, { id: x.insumo_id, nome: x.nome, unidade_medida: x.unidade_base, preco_unitario: x.custo_unitario_base ?? 0, tipo: x.categoria ?? "outro" });
        return json(res, 200, { data: [...vistos.values()] });
      }
      // Formato REAL do backend (insumos.service paraApi): { data: { itens, stats } }, custo_unitario / unidade_base / categoria.
      if (c.startsWith("/api/v1/insumos")) return json(res, 200, { data: { itens: [
        { id: "agua", nome: "AGUA", unidade_base: "ml", custo_unitario: null, sem_custo: true, custo_zero_declarado: false, categoria: "outro" },
        { id: "lc", nome: "INSUMO A", unidade_base: "g", custo_unitario: 0.015, sem_custo: false, custo_zero_declarado: false, categoria: "outro" },
        { id: "cx", nome: "CAIXA KRAFT", unidade_base: "un", custo_unitario: 1.2, sem_custo: false, custo_zero_declarado: false, categoria: "embalagem" }], stats: { total: 3 } } });
      // Formato REAL (produtos.service listarHistoricoProduto): { data: { produto, pendente, alteracoes } }
      if ((m = c.match(/^\/api\/v1\/produtos\/([^/]+)\/historico$/))) return json(res, 200, { data: { produto: m[1], pendente: false, alteracoes: d.historico?.[m[1]] ?? [] } });
      if (c === "/api/v1/produtos/catalogo/fichas") return json(res, 200, { data: { resumo: { total: 0 }, itens: [] } });
      return json(res, 200, { data: [] });
    }
    const arq = resolve(RAIZ, "." + (c === "/" ? "/index.html" : c));
    if (!arq.startsWith(RAIZ + sep)) { res.writeHead(403).end(); return; }
    try { res.setHeader("Content-Type", MIME[extname(arq)] ?? "application/octet-stream"); res.end(readFileSync(arq)); } catch { res.writeHead(404).end(); }
};

before(async () => {
  if (PULAR) return;
  servidor = createServer(servidorTratador);
  await new Promise((r) => servidor.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${servidor.address().port}`;
  browser = await chromium.launch({ headless: true, ...(process.env.CHECKLIST_BROWSER_CHANNEL ? { channel: process.env.CHECKLIST_BROWSER_CHANNEL } : {}) });
});
after(async () => { await browser?.close(); if (servidor) await new Promise((r) => servidor.close(r)); });

async function abrirApp(viewport = { width: 1440, height: 900 }, caminho = "/") {
  const contexto = await browser.newContext({ viewport, deviceScaleFactor: 1 });
  await contexto.route((url) => url.origin !== base, (r) => r.fulfill({ status: 200, contentType: "text/javascript", body: "" }));
  const pagina = await contexto.newPage();
  const erros = []; pagina.__erros = erros; pagina.on("pageerror", (e) => erros.push(e.message));
  await pagina.addInitScript(({ conta }) => {
    window.__sessaoSupabase = { access_token: "jwt", user: { id: conta, email: "admin@exemplo.test" } };
    const canal = { on() { return canal; }, subscribe(cb) { try { cb?.("SUBSCRIBED"); } catch { /* */ } return canal; }, unsubscribe() {}, send() {} };
    window.supabase = { createClient: () => ({ auth: { getSession: async () => ({ data: { session: window.__sessaoSupabase } }), signOut: async () => ({ error: null }), onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }), getUser: async () => ({ data: { user: window.__sessaoSupabase.user } }) }, realtime: { setAuth() {}, connect() {}, disconnect() {} }, channel: () => canal, removeChannel: async () => {} }) };
  }, { conta: CONTA });
  await pagina.goto(base + caminho);
  await pagina.waitForFunction(() => !document.querySelector("#app")?.hidden && document.querySelector("#menu li[data-rota]"));
  return { pagina, contexto, erros };
}
const SHOTS = process.env.CMV2_SHOTS;
const foto = async (pagina, nome, inteira = true) => { if (SHOTS) { await pagina.waitForTimeout(400); await pagina.screenshot({ path: resolve(SHOTS, nome + ".png"), fullPage: inteira }); } };
const abrirProdutos = async (pagina) => {
  await pagina.click('#menu li[data-rota="produtos"]');
  try { await pagina.waitForSelector(".c3-kpis, .c3-vazio", { timeout: 10000 }); }
  catch { throw new Error(`Produtos não abriu: ${await pagina.evaluate(() => document.querySelector("#view")?.innerHTML.slice(0, 500))} | ${(pagina.__erros ?? []).join(" ; ")}`); }
};
const abrirProdutosQualquer = async (pagina) => { await pagina.click('#menu li[data-rota="produtos"]'); await pagina.waitForSelector(".c3-h2", { timeout: 10000 }); };
// telas auxiliares são abertas por um botão dentro da área principal
const VIA = { pendencias: "fichas", precificacao: "rentabilidade", preparacoes: "fichas" };
const area = async (pagina, id) => {
  await pagina.click(`.c2-nav-item[data-area="${VIA[id] ?? id}"]`);
  if (id === "preparacoes") await pagina.click('[data-c3-tipo="preparacao"]');
  else if (VIA[id]) { await pagina.waitForSelector(".c3-h2"); await pagina.click(`[data-area-ir="${id}"]`); }
  await pagina.waitForFunction(() => { const c = document.querySelector("#c2-conteudo"); return c && c.firstElementChild && !c.querySelector(".c2-esqueleto"); });
};
const semRolagemHorizontal = (pagina) => pagina.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
// "Trocar unidade" pelo menu do usuário (sem recarregar a página) e entrar na unidade que o servidor de teste oferece.
async function trocarUnidade(pagina) {
  await pagina.evaluate(() => document.querySelector("#um-trocar").click());
  await pagina.waitForFunction(() => [...document.querySelectorAll("button")].some((b) => /Acessar/.test(b.textContent) && b.offsetParent) || (document.querySelector("#menu li[data-rota]") && !document.querySelector("#app")?.hidden && !document.querySelector(".c2")), null, { timeout: 10000 });
  for (const b of await pagina.$$("button")) if (/Acessar/.test(await b.textContent()) && await b.isVisible()) { await b.click(); break; }
  await pagina.waitForFunction(() => !document.querySelector("#app")?.hidden && document.querySelector("#menu li[data-rota]"));
}
// Segura a resposta de uma rota: busca já (dados da empresa de AGORA) e só entrega quando `soltar()` for chamado.
async function segurar(pagina, padrao) {
  const s = { pedidos: 0 }; const liberado = new Promise((ok) => { s.soltar = ok; });
  await pagina.route(padrao, async (r) => { s.pedidos++; const resp = await r.fetch(); await liberado; await r.fulfill({ response: resp }).catch(() => {}); });
  return s;
}
const vazioD = () => { const d = sintetico(); d.saude = { ...d.saude, perfil: { modelo: "sem_catalogo", recursos: { assistente_receitas: true } }, resumo: { ...d.saude.resumo, produtos_finais: 0, preparacoes: 0, por_situacao: {} } };
  d.pend = { ...d.pend, produtos: [], causas_raiz: [] }; return d; };

describe("Produtos / CMV 2.0 — navegador real", { skip: PULAR, timeout: 600_000 }, () => {
  test("sem o módulo piloto, a tela atual de Produtos continua (nenhuma chamada /cmv/*)", async () => {
    usar(sintetico(), "Empresa sem piloto"); const antes = api.modulos; api.modulos = ["dashboard", "products_cmv", "ingredients"];
    const { pagina, contexto, erros } = await abrirApp();
    try {
      await pagina.click('#menu li[data-rota="produtos"]'); await pagina.waitForTimeout(800);
      assert.equal(await pagina.$(".c2"), null);
      assert.ok(!api.chamadas.some((x) => x.includes("/produtos/cmv/")));
      assert.deepEqual(erros, []);
    } finally { api.modulos = antes; await contexto.close(); }
  });

  test("marca própria: visão geral, causas-raiz, ficha com régua, assistente, rendimentos, custo zero, homologação, precificação", async () => {
    usar(sintetico(), "Loja Doces"); api.papel = "admin";
    const { pagina, contexto, erros } = await abrirApp();
    try {
      await abrirProdutos(pagina);
      assert.match(await pagina.textContent(".c3-kpis"), /Produtos ativos\s*3/);
      assert.doesNotMatch(await pagina.textContent("#c2"), /aprendizado|maturidade|Modo Gestão/i);
      // página da ficha: régua com o erro de rendimento destacado
      await area(pagina, "preparacoes"); await pagina.click('[data-acao="abrir-ficha"][data-id="cb"]'); await pagina.waitForSelector(".c2-abas");
      await pagina.click('.c2-aba[data-aba="custos"]'); await pagina.waitForSelector(".c2-regua");
      assert.ok(await pagina.$(".c2-regua-alerta"), "rendimento suspeito destacado na régua");
      assert.match(await pagina.textContent(".c2-regua"), /20,00/);
      // recuperação: abre direto na etapa pendente; preparação não tem etapa de preço
      await pagina.click('[data-acao="recuperar"]'); await pagina.waitForSelector(".c2-assist");
      assert.equal(await pagina.getAttribute('.c2-etapa[aria-current="step"]', "data-etapa"), "porcionamento");
      assert.equal(await pagina.$('.c2-etapa[data-etapa="precos"]'), null);
      assert.match(await pagina.textContent(".c2-ajuda"), /2\.600 g/);
      await pagina.click('[data-acao="assist-salvar"]'); await pagina.waitForTimeout(300);
      assert.ok(api.corpos.some((x) => x.chamada.includes("/rascunhos") && x.corpo.natureza === "preparacao" && x.corpo.etapa === "porcionamento"), "rascunho salvo com etapa");
      // revisão de rendimentos: PEIXE sem sugestão; aplicar exige seleção e envia justificativa
      await area(pagina, "pendencias"); await pagina.click('[data-acao="rendimentos"]'); await pagina.waitForSelector("#c2-rend-form");
      assert.equal(await pagina.inputValue('li.c2-rev[data-id="sg"] [name="novo"]'), "");
      await pagina.check('li.c2-rev[data-id="cb"] [name="sel"]'); await pagina.fill('li.c2-rev[data-id="cb"] [name="just"]', "lote pesado em 28/11: 2.6 g");
      await pagina.click('#c2-rend-form button[type="submit"]'); await pagina.waitForTimeout(400);
      const ap = api.corpos.find((x) => x.chamada.endsWith("/rendimentos/aplicar"));
      assert.deepEqual(ap.corpo.itens, [{ produto_id: "cb", rendimento_atual: 2.6, rendimento_novo: 2600, justificativa: "lote pesado em 28/11: 2.6 g" }]);
      // custo zero: prévia mostra quantas continuariam com pendência; exige motivo
      await area(pagina, "insumos");
      // a lista precisa carregar com o formato real da API (antes ficava no esqueleto para sempre)
      { const t = await pagina.textContent("#c2-conteudo"); assert.match(t, /Preço de compra/); assert.match(t, /INSUMO A/); assert.match(t, /CAIXA KRAFT/); assert.match(t, /R\$\s?1,20\/un/); assert.match(t, /—/); }
      await pagina.click('[data-c3="expandir"][data-id="agua"]');
      await pagina.click('[data-acao="custo-zero"][data-id="agua"]'); await pagina.waitForSelector('[data-form="custo-zero"]');
      assert.match(await pagina.textContent("#c2-conteudo"), /70.*ficariam sem pendência.*7.*continuariam/s);
      // homologação: elegíveis × bloqueadas com motivo
      await area(pagina, "fichas"); await pagina.click('[data-acao="homologacao"]'); await pagina.waitForSelector("#c2-hom-form");
      assert.match(await pagina.textContent("#c2-conteudo"), /Bloqueadas e por quê/);
      // precificação: não grava preço; texto não chama margem de contribuição de lucro
      await area(pagina, "precificacao"); await pagina.selectOption('#c2-sim [name="produto"]', "cook"); await pagina.fill('#c2-sim [name="preco"]', "30"); await pagina.click('#c2-sim button[type="submit"]');
      await pagina.waitForSelector(".c2-canal");
      assert.match(await pagina.textContent("#c2-sim-res"), /não é lucro líquido/);
      assert.ok(!api.chamadas.some((x) => /PUT .*\/preco$/.test(x)), "simular nunca grava preço");
      assert.deepEqual(erros, []);
    } finally { await contexto.close(); }
  });

  test("contrato real da API: histórico (alteracoes), selo de homologada (situacao), pendências sem repetir as diretas e falha de clique com aviso", async () => {
    const d = sintetico();
    d.pend.produtos = d.pend.produtos.map((p) => (p.id === "cook" ? { ...p, situacao: "homologada", homologacao: { elegivel: false, motivos: ["Já homologada."] } } : p));
    d.historico = { cook: [{ created_at: "2026-11-28T12:00:00Z", usuario_nome: "Gestora", mudancas: [{ campo: "rendimento", rotulo: "Rendimento", valor_anterior: "2,6", valor_novo: "2600" }] }] };
    usar(d, "Loja Doces");
    const { pagina, contexto, erros } = await abrirApp();
    try {
      await abrirProdutos(pagina);
      // Central: CAPPUCCINO só tem pendência explicada pela causa AGUA (diretos) -> não se repete em "por produto"
      await area(pagina, "pendencias");
      const txt = await pagina.textContent("#c2-conteudo");
      assert.equal((txt.match(/CAPPUCCINO/g) ?? []).length, 0, "ficha coberta por causa-raiz não pode reaparecer em 'por produto'");
      // ficha homologada: selo a partir de situacao (homologacao é a elegibilidade, um objeto)
      const abrir = (id) => pagina.evaluate((i) => { const b = document.createElement("button"); b.dataset.acao = "abrir-ficha"; b.dataset.id = i; b.hidden = true; document.querySelector("#c2").appendChild(b); b.click(); b.remove(); }, id);
      await abrir("cook"); await pagina.waitForSelector(".c2-abas");
      assert.match(await pagina.textContent("#c2-conteudo"), /ficha oficial|Oficial/);
      // histórico: lê "alteracoes"
      await pagina.click('.c2-aba[data-aba="historico"]');
      await pagina.waitForFunction(() => /Rendimento 2,6 → 2600/.test(document.querySelector("#c2-conteudo")?.textContent ?? ""), null, { timeout: 5000 });
      assert.match(await pagina.textContent("#c2-conteudo"), /Gestora/);
      // clique cuja API falha: aviso na tela, nada de falha silenciosa
      await pagina.evaluate(() => { const b = document.createElement("button"); b.dataset.acao = "recuperar"; b.dataset.id = "erro"; b.hidden = true; document.querySelector("#c2").appendChild(b); b.click(); b.remove(); });
      await pagina.waitForFunction(() => /Não foi possível concluir/.test(document.querySelector("#toast")?.textContent ?? ""), null, { timeout: 5000 });
      assert.deepEqual(erros, []);
    } finally { await contexto.close(); usar(sintetico(), "Loja Doces"); }
  });

  test("perfil Consulta: vê tudo, sem ações de escrita", async () => {
    usar(sintetico(), "Loja Doces"); api.papel = "consulta";
    const { pagina, contexto, erros } = await abrirApp();
    try {
      await abrirProdutos(pagina);
      assert.equal(await pagina.$('[data-acao="homologacao"]'), null);
      await area(pagina, "pendencias"); await pagina.click('[data-acao="rendimentos"]'); await pagina.waitForSelector("#c2-rend-form");
      assert.equal(await pagina.$('#c2-rend-form button[type="submit"]'), null);
      assert.deepEqual(erros, []);
    } finally { api.papel = "admin"; await contexto.close(); }
  });

  test("2.1 ficha operacional: abas, etapas reordenadas e salvas com versão, produção sem custos, escalonamento", async () => {
    usar(sintetico(), "Loja Doces"); api.papel = "admin"; OPS.clear();
    const { pagina, contexto, erros } = await abrirApp();
    try {
      await abrirProdutos(pagina); await area(pagina, "preparacoes");
      await pagina.click('[data-acao="abrir-ficha"][data-id="cb"]'); await pagina.waitForSelector(".c2-abas");
      // Completudes separadas: custo (números da ficha) × operação (preparo), no cabeçalho.
      assert.match(await pagina.textContent(".c2-numeros"), /Custo por .*Indisponível.*custo com pendência/s, "custo com pendência não vira número");
      assert.doesNotMatch(await pagina.textContent(".c2-ficha-status"), /cadastro|preparo \d/, "sem barras de progresso no cabeçalho");
      await pagina.click('.c2-aba[data-aba="preparo"]'); await pagina.waitForSelector(".c2-adicionar");
      assert.match(await pagina.textContent(".c2-salvar"), /Tudo salvo · versão 0/);
      for (const t of ["Aquecer o leite", "Misturar os demais"]) {
        await pagina.click('[data-op="adicionar-etapa"]'); await pagina.waitForSelector(".c2-etapa-op:last-child textarea");
        await pagina.fill(".c2-etapa-op:last-child textarea", t);
      }
      assert.match(await pagina.textContent(".c2-salvar"), /Alterações não salvas/);
      await pagina.click('[data-op="subir"][data-i="1"]'); await pagina.waitForTimeout(200);
      assert.equal(await pagina.inputValue(".c2-etapa-op:first-child textarea"), "Misturar os demais", "reordenada sem perder o rascunho");
      await pagina.click('[data-op="salvar"]'); await pagina.waitForFunction(() => /versão 1/.test(document.querySelector(".c2-salvar")?.textContent ?? ""));
      const put = api.corpos.find((x) => x.chamada.endsWith("/operacional"));
      assert.equal(put.corpo.versao, 0); assert.deepEqual(put.corpo.etapas.map((e) => e.texto), ["Misturar os demais", "Aquecer o leite"]);
      // apresentação: validade só conta com confirmação explícita
      await pagina.click('.c2-aba[data-aba="apresentacao"]'); await pagina.waitForSelector('[data-campo="validade_texto"]');
      assert.match(await pagina.textContent(".c2-op"), /Ainda não conferido/);
      await pagina.fill('[data-campo="validade_texto"]', "3 dias refrigerado"); await pagina.check('[data-confirmar="validade"]');
      await pagina.click('[data-op="salvar"]'); await pagina.waitForFunction(() => /versão 2/.test(document.querySelector(".c2-salvar")?.textContent ?? ""));
      assert.equal(api.corpos.filter((x) => x.chamada.endsWith("/operacional")).at(-1).corpo.confirmar_validade, true);
      assert.match(await pagina.textContent(".c2-op"), /Conferido por Admin/);
      // escalonamento: simulação
      await pagina.click('.c2-aba[data-aba="producao"]'); await pagina.waitForSelector("#op-escalar");
      await pagina.fill('#op-escalar [name="valor"]', "1,5"); await pagina.click("#op-escalar button"); await pagina.waitForSelector("#op-escalar-res table");
      assert.match(await pagina.textContent("#op-escalar-res"), /Simulação: a receita original não muda/);
      assert.match(await pagina.textContent("#op-escalar-res"), /arredondar/, "ovo fracionado sinalizado");
      // visão de produção: sem custo
      await pagina.click('[data-op="producao"]'); await pagina.waitForSelector(".c2-prod");
      const txt = await pagina.textContent(".c2-prod");
      assert.match(txt, /Misturar os demais/); assert.ok(!/R\$|custo|margem/i.test(txt), "produção sem custos");
      assert.deepEqual(erros, []);
    } finally { await contexto.close(); }
  });

  test("2.1 perfil sem cmv.ver: sem aba de custos e sem custo na composição; consulta não edita a ficha", async () => {
    usar(sintetico(), "Loja Doces"); OPS.clear(); api.papel = "cozinha";
    let { pagina, contexto, erros } = await abrirApp();
    try {
      await abrirProdutos(pagina); await area(pagina, "preparacoes"); await pagina.click('[data-acao="abrir-ficha"][data-id="cb"]'); await pagina.waitForSelector(".c2-abas");
      assert.equal(await pagina.$('.c2-aba[data-aba="custos"]'), null);
      assert.ok(!/R\$/.test(await pagina.textContent(".c2-aba-painel")), "composição sem R$");
      assert.deepEqual(erros, []);
    } finally { await contexto.close(); }
    api.papel = "consulta"; ({ pagina, contexto } = await abrirApp());
    try {
      await abrirProdutos(pagina); await area(pagina, "preparacoes"); await pagina.click('[data-acao="abrir-ficha"][data-id="cb"]'); await pagina.waitForSelector(".c2-abas");
      await pagina.click('.c2-aba[data-aba="preparo"]'); await pagina.waitForSelector(".c2-op");
      assert.equal(await pagina.$('[data-op="adicionar-etapa"]'), null); assert.equal(await pagina.$(".c2-salvar"), null);
    } finally { api.papel = "admin"; await contexto.close(); }
  });

  test("capturas 2.1 (dados sintéticos)", { skip: !process.env.CMV21_SHOTS && "defina CMV21_SHOTS" }, async () => {
    const pasta = process.env.CMV21_SHOTS;
    for (const [w, h, s] of [[1440, 900, "desktop"], [390, 844, "mobile"]]) {
      usar(sintetico(), "Loja Doces"); api.papel = "admin"; OPS.clear();
      OPS.set("cb", { versao: 3, operacional: { etapas: [{ id: "e1", texto: "Aquecer o leite em fogo baixo até 70 °C, sem ferver.", tempo_min: 8 }, { id: "e2", texto: "Juntar os demais ingredientes e mexer até engrossar (ponto de nappé).", tempo_min: 12 }, { id: "e3", texto: "Transferir para pote raso, cobrir com filme em contato e resfriar.", tempo_min: 5 }],
        tempo_preparo_ativo_min: 25, tempo_descanso_min: 120, tempo_coccao_min: 20, dificuldade: "media", equipamentos: ["Panela de fundo grosso", "Fouet", "Termômetro"], parametros: [{ nome: "Cozimento", valor: "70", unidade: "°C" }, { nome: "Resfriamento", valor: "≤ 5", unidade: "°C" }],
        armazenamento: "Refrigerado de 0 a 5 °C em pote com tampa e etiqueta.", validade_texto: "3 dias refrigerado", validade_validada_por: "Admin", validade_validada_em: "2026-11-28T12:00:00Z", alergenos: ["Leite"], alergenos_verificados_por: null, padrao_montagem: null, observacoes: "Mexer sem parar para não grudar no fundo." } });
      const { pagina, contexto } = await abrirApp();
      try {
        await abrirProdutos(pagina); await pagina.setViewportSize({ width: w, height: h });
        await area(pagina, "preparacoes"); await pagina.click('[data-acao="abrir-ficha"][data-id="cb"]'); await pagina.waitForSelector(".c2-abas");
        for (const aba of ["composicao", "preparo", "producao", "custos", "apresentacao"]) {
          await pagina.click(`.c2-aba[data-aba="${aba}"]`); await pagina.waitForTimeout(250);
          if (aba === "producao") { await pagina.fill('#op-escalar [name="valor"]', "1,5"); await pagina.click("#op-escalar button"); await pagina.waitForSelector("#op-escalar-res table"); }
          await pagina.screenshot({ path: `${pasta}/21-${s}-${aba}.png`, fullPage: true });
        }
        await pagina.click('[data-op="producao"]'); await pagina.waitForSelector(".c2-prod"); await pagina.screenshot({ path: `${pasta}/21-${s}-visao-producao.png`, fullPage: true });
        if (s === "desktop") { await pagina.emulateMedia({ media: "print" }); await pagina.screenshot({ path: `${pasta}/21-impressao.png`, fullPage: true }); await pagina.emulateMedia({ media: "screen" }); }
      } finally { await contexto.close(); }
    }
  });

  test("trocar de unidade não mantém as fichas da empresa anterior na tela (cache por contexto)", async () => {
    usar(sintetico(), "Loja Doces");
    const { pagina, contexto, erros } = await abrirApp();
    try {
      await abrirProdutos(pagina);
      const antes = await pagina.textContent(".c3-kpis");
      // Outra empresa (vazia) e "Trocar unidade" pelo menu do usuário: a página não recarrega.
      const d = sintetico(); d.saude = { ...d.saude, perfil: { modelo: "sem_catalogo", recursos: { assistente_receitas: true } }, resumo: { ...d.saude.resumo, produtos_finais: 0, preparacoes: 0, por_situacao: {} } };
      d.pend = { ...d.pend, produtos: [], causas_raiz: [] };
      usar(d, "Loja Nova");
      await pagina.evaluate(() => document.querySelector("#um-trocar").click());
      await pagina.waitForFunction(() => [...document.querySelectorAll("button")].some((b) => /Acessar/.test(b.textContent) && b.offsetParent) || (document.querySelector("#menu li[data-rota]") && document.querySelector("#app") && !document.querySelector("#app").hidden && !document.querySelector(".c2")), null, { timeout: 10000 });
      const acessar = await pagina.$$("button"); for (const b of acessar) if (/Acessar/.test(await b.textContent()) && await b.isVisible()) { await b.click(); break; }
      await pagina.waitForFunction(() => !document.querySelector("#app")?.hidden && document.querySelector("#menu li[data-rota]"));
      await abrirProdutos(pagina);
      assert.ok(await pagina.$(".c3-vazio"), `continuou mostrando a empresa anterior: "${antes}" → "${await pagina.evaluate(() => document.querySelector("#c2-conteudo")?.innerText.slice(0, 80))}"`);
      assert.deepEqual(erros, []);
    } finally { await contexto.close(); usar(sintetico(), "Loja Doces"); }
  });

  test("resposta atrasada da empresa anterior é descartada: ficha aberta e Insumos em voo durante a troca", async () => {
    usar(sintetico(), "Loja Doces");
    const { pagina, contexto, erros } = await abrirApp();
    try {
      await abrirProdutos(pagina); await area(pagina, "preparacoes");
      await pagina.click('[data-acao="abrir-ficha"][data-id="cb"]'); await pagina.waitForSelector(".c2-abas");
      // Ficha aberta na Loja Doces: o assistente é pedido e a resposta só chega DEPOIS de entrar na Loja Nova.
      const ficha = await segurar(pagina, "**/api/v1/produtos/cmv/fichas/cb/recuperacao");
      await pagina.click('[data-acao="recuperar"]');
      await pagina.waitForFunction(() => true);
      usar(vazioD(), "Loja Nova");
      await trocarUnidade(pagina); await abrirProdutos(pagina);
      assert.ok(ficha.pedidos > 0, "a ficha foi pedida antes da troca");
      ficha.soltar(); await pagina.waitForTimeout(700);
      assert.ok(await pagina.$(".c3-vazio"), "a Loja Nova continua no estado vazio");
      assert.equal(await pagina.$(".c2-assist"), null, "o assistente com a ficha da empresa anterior não foi aberto na empresa nova");
      assert.equal(await pagina.$(".c2-abas"), null, "nenhuma ficha da empresa anterior na tela");
      assert.equal(await pagina.$(".c2-erro"), null, "nenhum erro pintado pela resposta descartada");
      const avisos = await pagina.evaluate(() => [...document.querySelectorAll(".toast, [role=status]")].map((t) => t.textContent).join(" "));
      assert.doesNotMatch(avisos, /Não foi possível/);
      // Troca várias vezes seguidas, sem F5: cada entrada mostra a empresa certa.
      for (const [dados, nome, vazio] of [[sintetico(), "Loja Doces", false], [vazioD(), "Loja Nova", true], [sintetico(), "Loja Doces", false]]) {
        usar(dados, nome); await trocarUnidade(pagina); await abrirProdutos(pagina);
        assert.equal(!!(await pagina.$(".c3-vazio")), vazio, `${nome}: tela da empresa certa`);
      }
      // Insumos em voo na Loja Doces; a resposta chega com a Loja Nova aberta.
      const ins = await segurar(pagina, "**/api/v1/produtos/cmv/insumos");
      await pagina.click('.c2-nav-item[data-area="insumos"]');
      usar(vazioD(), "Loja Nova"); await trocarUnidade(pagina); await abrirProdutos(pagina);
      ins.soltar(); await pagina.waitForTimeout(700);
      assert.ok(await pagina.$(".c3-vazio"), "Insumos da empresa anterior não substituíram a tela nova");
      assert.deepEqual(erros, []);
    } finally { await contexto.close(); usar(sintetico(), "Loja Doces"); }
  });

  test("navegação: cinco áreas, sem modo aprendizado; a mesma tela depois de recarregar", async () => {
    usar(sintetico(), "Loja Doces");
    const { pagina, contexto, erros } = await abrirApp();
    try {
      const conferir = async () => {
        await abrirProdutos(pagina);
        assert.deepEqual(await pagina.$$eval(".c2-nav-item", (l) => l.map((x) => x.textContent.trim())), ["Visão geral", "Produtos", "Fichas técnicas", "Insumos", "CMV e rentabilidade"]);
        assert.equal(await pagina.$(".c2-modo-btn"), null);
      };
      await conferir();
      for (const a of ["produtos", "fichas", "insumos", "rentabilidade"]) await area(pagina, a);
      await pagina.reload(); await pagina.waitForSelector("#menu li[data-rota]"); await conferir();
      assert.deepEqual(erros, []);
    } finally { await contexto.close(); }
  });

  test("unidade vazia: estado inicial educativo", async () => {
    const d = vazioD();
    usar(d, "Loja vazia");
    const { pagina, contexto } = await abrirApp();
    try { await abrirProdutos(pagina); assert.match(await pagina.textContent(".c3-vazio"), /Ainda não há produtos/); } finally { await contexto.close(); }
  });

  test("mobile 390px: navegação em abas e sem rolagem horizontal nas telas principais", async () => {
    usar(sintetico(), "Loja Doces");
    const { pagina, contexto } = await abrirApp();
    try {
      await abrirProdutos(pagina); await pagina.setViewportSize({ width: 390, height: 844 }); // o menu lateral do app vira gaveta no celular
      for (const a of ["visao", "produtos", "pendencias", "precificacao"]) { await area(pagina, a); assert.ok(await semRolagemHorizontal(pagina), `sem rolagem horizontal em ${a}`); }
      await area(pagina, "preparacoes"); await pagina.click('[data-acao="abrir-ficha"][data-id="cb"]'); await pagina.waitForSelector(".c2-abas");
      await pagina.click('.c2-aba[data-aba="custos"]'); await pagina.waitForSelector(".c2-regua");
      assert.ok(await semRolagemHorizontal(pagina), "ficha sem rolagem horizontal");
    } finally { await contexto.close(); }
  });

  // Capturas com dados reais (retrato somente leitura). Só roda com CMV2_RETRATO + CMV2_SHOTS.
  test("capturas: quatro empresas, desktop e mobile", { skip: !(RETRATO && SHOTS) && "defina CMV2_RETRATO e CMV2_SHOTS" }, async () => {
    // Nomes das pastas: CMV2_NOMES='{"<orgId>":"<rotulo>"}' (fica fora do repositório); sem ele, org-1, org-2…
    const nomes = process.env.CMV2_NOMES ? JSON.parse(process.env.CMV2_NOMES) : Object.fromEntries(Object.keys(RETRATO).map((k, i) => [k, `org-${i + 1}`]));
    for (const [org, nome] of Object.entries(nomes)) {
      if (!RETRATO[org]) continue;
      for (const vp of [{ w: 1440, h: 900, s: "desktop" }, { w: 390, h: 844, s: "mobile" }]) {
        usar(RETRATO[org], nome); api.papel = "admin";
        const { pagina, contexto, erros } = await abrirApp();
        try {
          await abrirProdutos(pagina); await pagina.setViewportSize({ width: vp.w, height: vp.h }); await foto(pagina, `${nome}-${vp.s}-01-visao`);
          if (RETRATO[org].pend.produtos.length) {
            await area(pagina, "produtos"); await foto(pagina, `${nome}-${vp.s}-02-produtos`, vp.s === "mobile");
            await area(pagina, "preparacoes"); await foto(pagina, `${nome}-${vp.s}-03-preparacoes`, false);
            await area(pagina, "insumos"); await foto(pagina, `${nome}-${vp.s}-04-insumos`, false);
            await area(pagina, "pendencias"); await foto(pagina, `${nome}-${vp.s}-05-pendencias`);
            const alvo = Object.keys(RETRATO[org].recuperacao)[0];
            if (alvo) {
              await pagina.evaluate(() => 0); const id = alvo;
              await area(pagina, RETRATO[org].pend.produtos.find((p) => p.id === id)?.tipo === "submontagem" ? "preparacoes" : "produtos");
              await pagina.click(`[data-acao="abrir-ficha"][data-id="${id}"]`); await pagina.waitForSelector(".c2-regua"); await foto(pagina, `${nome}-${vp.s}-06-ficha`);
              if (await pagina.$('[data-acao="recuperar"]')) { await pagina.click('[data-acao="recuperar"]'); await pagina.waitForSelector(".c2-assist"); await foto(pagina, `${nome}-${vp.s}-07-recuperacao`); }
            }
            if (RETRATO[org].rend.itens.length) { await area(pagina, "pendencias"); await pagina.click('[data-acao="rendimentos"]'); await pagina.waitForSelector("#c2-rend-form"); await foto(pagina, `${nome}-${vp.s}-08-rendimentos`); }
            const cz = Object.keys(RETRATO[org].custoZero)[0];
            if (cz) { await area(pagina, "insumos"); await pagina.click(`[data-acao="custo-zero"][data-id="${cz}"]`); await pagina.waitForSelector('[data-form="custo-zero"]'); await foto(pagina, `${nome}-${vp.s}-09-custo-zero`, false); }
            if (await pagina.$('.c2-nav-item[data-area="visao"]')) { await area(pagina, "visao"); if (await pagina.$('[data-acao="homologacao"]')) { await pagina.click('[data-acao="homologacao"]'); await pagina.waitForSelector("#c2-hom-form"); await foto(pagina, `${nome}-${vp.s}-10-homologacao`, false); } }
            await area(pagina, "precificacao"); const opc = await pagina.$$eval('#c2-sim [name="produto"] option', (o) => o.map((x) => x.value).filter(Boolean));
            const simId = Object.keys(RETRATO[org].simulacao).find((k) => opc.includes(k)) ?? opc[0];
            if (simId) { await pagina.selectOption('#c2-sim [name="produto"]', simId); await pagina.click('#c2-sim button[type="submit"]'); await pagina.waitForSelector(".c2-canal, .c2-aviso, .c2-erro"); }
            await foto(pagina, `${nome}-${vp.s}-11-precificacao`);
            if (Object.keys(nomes)[0] === org) { await area(pagina, "produtos"); const b = await pagina.$('[data-acao="nova-ficha"]'); if (b) { await b.click(); await pagina.waitForSelector(".c2-assist"); await foto(pagina, `${nome}-${vp.s}-12-assistente-novo`); } }
          }
          assert.deepEqual(erros, [], `${nome} ${vp.s} sem erros de página`);
        } finally { await contexto.close(); }
      }
    }
  });
});

describe("Perfil COZINHA + QR Code (2.1) — navegador real", { skip: PULAR, timeout: 600_000 }, () => {
  // As ÚNICAS chamadas que a conta da cozinha pode fazer à API do tenant (mesma lista de middlewares/perfilCozinha.js).
  const ROTAS_COZINHA = [/^GET \/api\/v1\/produtos\/cmv\/producao$/, /^GET \/api\/v1\/produtos\/cmv\/fichas\/[0-9a-f-]{36}\/(producao|operacional)$/,
    /^POST \/api\/v1\/produtos\/cmv\/fichas\/[0-9a-f-]{36}\/(escalar|fotos)$/, /^PUT \/api\/v1\/produtos\/cmv\/fichas\/[0-9a-f-]{36}\/operacional$/];
  const foraDaLista = () => api.chamadas.filter((x) => !/ \/api\/v1\/(me|sessao\/|realtime\/credencial)/.test(x) && !ROTAS_COZINHA.some((r) => r.test(x)));
  const CZ = process.env.CMV21_SHOTS;
  const shot = async (pagina, nome) => { if (CZ) { await pagina.waitForTimeout(350); await pagina.screenshot({ path: resolve(CZ, `${nome}.png`), fullPage: true }); } };

  test("cozinha: entra direto na Produção, só vê esse menu, nada de custo; imprime, escalona e gera etiqueta com QR; não edita", async () => {
    usar(sintetico(), "Loja Doces"); OPS.clear(); api.papel = "kitchen";
    OPS.set(FICHA_CB, { versao: 2, operacional: { etapas: [{ id: "e1", texto: "Aquecer o leite em fogo baixo até 70 °C.", tempo_min: 8 }, { id: "e2", texto: "Misturar os demais ingredientes e mexer até engrossar.", tempo_min: 12 }],
      tempo_preparo_ativo_min: 20, armazenamento: "Refrigerado de 0 a 5 °C, pote fechado e etiquetado.", validade_texto: "3 dias refrigerado", validade_validada_por: "Chef", alergenos: ["Leite"], alergenos_verificados_por: "Chef" } });
    const { pagina, contexto, erros } = await abrirApp({ width: 1280, height: 860 });
    try {
      await pagina.waitForSelector(".c2-prod-lista");
      assert.deepEqual(await pagina.$$eval("#menu li[data-rota]", (l) => l.map((x) => x.dataset.rota)), ["producao"], "menu só com Produção");
      assert.equal(await pagina.isHidden("#btn-agente"), true);
      const lista = await pagina.textContent("#view");
      assert.match(lista, /Fichas de produção/); assert.match(lista, /CREME BASE/); assert.ok(!/R\$|custo|margem|preço/i.test(lista), "lista sem custo");
      await shot(pagina, "cz-01-lista");
      await pagina.fill("[data-busca]", "creme"); assert.equal(await pagina.$$eval(".c2-prod-item", (l) => l.length), 1);
      await pagina.click(`[data-abrir="${FICHA_CB}"]`); await pagina.waitForSelector(".c2-prod");
      const ficha = await pagina.textContent("#view");
      assert.match(ficha, /Aquecer o leite/); assert.ok(!/R\$|custo|margem|preço/i.test(ficha), "ficha de produção sem custo");
      assert.equal(await pagina.$("[data-editar]"), null, "cozinha padrão NÃO edita");
      await pagina.fill('#pe-form [name="valor"]', "2"); await pagina.click("#pe-form button"); await pagina.waitForSelector("#pe-res table");
      assert.match(await pagina.textContent("#pe-res"), /Fator 2/);
      await shot(pagina, "cz-02-ficha-producao");
      await pagina.click('[data-op="etiqueta"]'); await pagina.waitForSelector(".c2-etq svg");
      const svg = await pagina.$eval(".c2-etq-qr", (e) => e.innerHTML);
      assert.match(svg, /^<svg/); assert.doesNotMatch(svg, /<script|href=/i);
      assert.match(await pagina.textContent(".c2-etq"), /Abre só com o login da loja/);
      await shot(pagina, "cz-03-etiqueta-qr");
      await pagina.click('[data-etq="fechar"]');
      assert.deepEqual(foraDaLista(), [], "a conta da cozinha não chamou nada fora da sua lista");
      assert.ok(!api.chamadas.some((x) => /\/(saude|pendencias|simular|preco|insumos|cmv$|dashboard)/.test(x)), "nenhuma rota com custo");
      assert.deepEqual(erros, []);
    } finally { api.papel = "admin"; await contexto.close(); }
  });

  test("QR Code: abrir /?ficha=<id> leva direto à ficha depois do login; o id sai da barra de endereço", async () => {
    usar(sintetico(), "Loja Doces"); api.papel = "kitchen";
    const { pagina, contexto, erros } = await abrirApp({ width: 820, height: 1180 }, `/?ficha=${FICHA_CB}`);
    try {
      await pagina.waitForSelector(".c2-prod");
      assert.match(await pagina.textContent(".c2-prod h1"), /CREME BASE/);
      assert.ok(!(await pagina.evaluate(() => location.search)).includes("ficha="), "URL limpa");
      await shot(pagina, "cz-04-qr-tablet");
      assert.deepEqual(erros, []);
    } finally { api.papel = "admin"; await contexto.close(); }
  });

  test("QR Code de ficha de OUTRA unidade: aviso e lista, nada é aberto", async () => {
    usar(sintetico(), "Loja Doces"); api.papel = "kitchen";
    const { pagina, contexto } = await abrirApp(undefined, "/?ficha=99999999-9999-4999-8999-999999999999");
    try {
      await pagina.waitForSelector(".c2-prod-lista");
      assert.ok(!api.chamadas.some((x) => x.includes("99999999-9999")), "nenhuma chamada com o id desconhecido");
    } finally { api.papel = "admin"; await contexto.close(); }
  });

  test("cozinha COM edição (concessão explícita): edita e salva o modo de preparo, ainda sem nenhum custo", async () => {
    usar(sintetico(), "Loja Doces"); OPS.clear(); api.papel = "kitchen_editor";
    const { pagina, contexto, erros } = await abrirApp({ width: 390, height: 844 });
    try {
      await pagina.waitForSelector(".c2-prod-lista");
      await pagina.click(`[data-abrir="${FICHA_CB}"]`); await pagina.waitForSelector("[data-editar]");
      await pagina.click("[data-editar]"); await pagina.waitForSelector('[data-op="adicionar-etapa"]');
      assert.ok(!/Custo/.test(await pagina.textContent(".c2-compl")), "faixa sem completude de custo");
      await pagina.click('[data-op="adicionar-etapa"]'); await pagina.fill('[data-campo-etapa="texto"][data-i="0"]', "Peneirar a farinha.");
      await pagina.click('[data-op="salvar"]'); await pagina.waitForFunction(() => /versão 1/.test(document.querySelector(".c2-salvar")?.textContent ?? ""));
      assert.ok(api.chamadas.some((x) => x === `PUT /api/v1/produtos/cmv/fichas/${FICHA_CB}/operacional`));
      assert.equal(await pagina.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), true, "sem rolagem horizontal no celular");
      await shot(pagina, "cz-05-editor-mobile");
      assert.deepEqual(foraDaLista(), []);
      assert.deepEqual(erros, []);
    } finally { api.papel = "admin"; await contexto.close(); }
  });

  test("gestão (admin) vê o item Produção no menu e a etiqueta na visão de produção da ficha", async () => {
    usar(sintetico(), "Loja Doces"); api.papel = "admin";
    const { pagina, contexto, erros } = await abrirApp();
    try {
      assert.ok(await pagina.$('#menu li[data-rota="producao"]'));
      await pagina.click('#menu li[data-rota="producao"]'); await pagina.waitForSelector(".c2-prod-lista");
      await pagina.click(`[data-abrir="${FICHA_CB}"]`); await pagina.waitForSelector('[data-op="etiqueta"]');
      assert.ok(await pagina.$("[data-editar]"), "gestão com produtos.editar edita");
      assert.deepEqual(erros, []);
    } finally { await contexto.close(); }
  });
});

// ---------------------------------------------------------------- gestão comercial: disponibilidade, importação, buffet
const comercialSintetico = () => {
  const item = (id, nome, tipo, disponibilidade) => ({ id, nome, tipo, vendavel: tipo !== "submontagem", disponibilidade, homologacao: "pendente", homologavel: id === "bolo", situacao: "aguardando_revisao", pendencias: 0, custo_confiavel: true, custo: 5, custo_lote: 5, rendimento: 1, canais: [], principal: null });
  const itens = [item("bolo", "BOLO BASE", "sobremesa", "ativo"), item("cap", "CAPPUCCINO", "bebida", "pausado"), item("cook", "COOKIE TRADICIONAL", "sobremesa", "ativo"), item("velho", "TORTA ANTIGA", "sobremesa", "inativo"), item("cb", "CREME BASE", "submontagem", "ativo")];
  const catalogoC = { itens, indicadores: { produtos: 2, preparacoes: 1, completas: 2, incompletas: 0, com_preco: 0, custo_conhecido: 2, cmv_medio_simples: null, cmv_medio_amostra: 0, margem_negativa: 0, condicoes_configuradas: false } };
  const previa = (empresas) => ({ abas: ["TESTE"], coluna_preco: "Preço balcão (R$)", coluna_nome: "Produto", empresas: empresas.map((id, n) => ({
    id, nome: n ? "Loja B" : "Loja A", duplicidades: [],
    resumo: { linhas: 2, com_preco_positivo: 2, exatas: 1, sugestoes: 1, ambiguas: 0, sem_correspondencia: 0, zero: 0, vazio: 0, buffet: 0, sistema_fora_da_planilha: 1 },
    peso: [{ codigo: "dias", rotulo: "Dias normais", preco_kg: 100, preco_atual: null, marcado: true, ordem: 0 }],
    produtos: [{ id: `${id}-bolo`, nome: "BOLO BASE", preco_balcao: null, disponibilidade: "ativo" }, { id: `${id}-cook`, nome: "COOKIE TRADICIONAL", preco_balcao: null, disponibilidade: "ativo" }],
    itens: [{ linha: 4, nome: "Bolo Base", categoria: "Doces", tipo: "produto", valor: "positivo", preco: 20, qualidade: "exata", produto_id: `${id}-bolo`, candidatos: [], preco_atual: null, situacao: "novo", marcado: true, permitido: true },
      { linha: 5, nome: "Cookie", categoria: "Doces", tipo: "produto", valor: "positivo", preco: 9, qualidade: "sugestao", produto_id: null, candidatos: [`${id}-cook`], preco_atual: null, situacao: "revisar", marcado: false, permitido: true }] })) });
  const retrato = (qtd, custo, preparo) => ({ produto: { id: "bolo", nome: "BOLO BASE" }, rendimento: 12, unidade_rendimento: null, mao_de_obra: [], preparo, custos: { unitario: custo },
    componentes: [{ tipo: "preparacao", ref_id: "cb", nome: "CREME BASE", quantidade: qtd, unidade: "g", custo: custo, peso_bruto: null }], preparacoes_versoes: [{ produto_id: "cb", numero: 2 }] });
  const dif = { componentes: [{ mudanca: "alterado", nome: "CREME BASE", de: 400, para: 450, unidade: "g", campos: ["quantidade"] }], rendimento: null, preparo: null, mao_de_obra: false, sem_mudanca_tecnica: false };
  const versoes = { atual: { ...retrato(450, 6, null), homologacao: "pendente", sem_preparo: true }, versoes: [{ numero: 1, homologado_em: "2026-12-10T12:00:00Z", homologado_por: "Admin", observacao: "conferida", sem_preparo: true, retrato: retrato(400, 5, null), diferencas: dif,
    financeiro: { custo_homologado: 5, custo_atual: 6, variacao: 1, variacao_pct: 20, preco_balcao: 20, cmv_pct: 30, margem_bruta: 14, pendencia_financeira: false } }] };
  return { catalogo: catalogoC, previa, versoes, comparacao: { ...dif, custo: { custo_homologado: 5, custo_atual: 6, variacao: 1 } } };
};

describe("Produtos / CMV — gestão comercial (navegador real)", { skip: PULAR, timeout: 600_000 }, () => {
  const abrirCatalogo = async (viewport) => {
    usar({ ...sintetico(), comercial: comercialSintetico() }, "Loja A"); api.papel = "admin";
    const app = await abrirApp(viewport); await abrirProdutosQualquer(app.pagina);
    await app.pagina.click('.c2-nav-item[data-area="produtos"]'); await app.pagina.waitForSelector(".c3-tabela");
    return app;
  };
  const nomes = (pagina) => pagina.$$eval(".c3-tabela .c3-nome, .c3-card .c3-nome", (e) => e.map((x) => x.textContent.trim()).sort());

  test("filtros com contagem, menu de três pontos, lote com confirmação e histórico", async () => {
    const { pagina, contexto, erros } = await abrirCatalogo();
    try {
      const filtro = (v) => pagina.selectOption('[data-c3-filtro="situacao"]', v);
      assert.match(await pagina.textContent(".c3-contagem"), /^3 produtos de 4/, "inativos ficam fora da lista padrão");
      await foto(pagina, "comercial-catalogo");
      await filtro("inativo");
      assert.deepEqual(await nomes(pagina), ["TORTA ANTIGA"]);
      await filtro("todas");
      await pagina.click('.c2-menu-btn[data-id="bolo"]');
      assert.deepEqual(await pagina.$$eval(".c2-menu [role=menuitem]", (e) => e.map((x) => x.textContent.replace("✓", "").trim())), ["Ativo", "Pausado", "Inativo", "Editar composição", "Corrigir rendimento", "Alterar preço", "Atualizar custo de insumo", "Editar mão de obra", "Alterar categoria", "Foto e modo de preparo", "Visualizar ficha", "Homologar ficha", "Consultar histórico", "Imprimir ficha"]);
      assert.equal(await pagina.$(".c2-ficha-status"), null, "o menu não abre a ficha");
      await foto(pagina, "comercial-menu", false);
      await pagina.click('.c2-menu [data-status="pausado"]');
      await pagina.waitForSelector('.c3-tabela tr.c3-apagada .c2-menu-btn[data-id="bolo"]');
      assert.deepEqual(api.corpos.at(-1).corpo, { ids: ["bolo"], status: "pausado" });
      await pagina.click('[data-com="selecionar"]');
      await pagina.click('[data-com="todos"]');
      await pagina.click('[data-com="lote"][data-status="inativo"]');
      await pagina.waitForSelector(".c2-dialogo[open]");
      const antes = api.corpos.length;
      await pagina.click('.c2-dialogo button[value="nao"]');
      assert.equal(api.corpos.length, antes, "cancelar não grava");
      await pagina.click('[data-com="lote"][data-status="inativo"]');
      await pagina.click('.c2-dialogo button[value="sim"]');
      await pagina.waitForSelector(".c3-vazio");
      assert.equal(api.corpos.at(-1).corpo.ids.length, 3, "o lote alcança só os filtrados");
      await filtro("inativo");
      assert.match(await pagina.textContent(".c3-contagem"), /^4 produtos/);
      await pagina.click('.c2-menu-btn[data-id="cook"]'); await pagina.click('.c2-menu [data-com="historico"]');
      await pagina.waitForSelector(".c2-dialogo[open] h2");
      assert.deepEqual(erros, []);
    } finally { await contexto.close(); }
  });

  test("vitrine e meta de CMV: mesmos filtros, preferência por empresa que sobrevive ao recarregar, sem bloquear nada", async () => {
    const { pagina, contexto, erros } = await abrirCatalogo();
    try {
      await pagina.click('[data-c3-modo-lista="vitrine"]'); await pagina.waitForSelector(".c3-card");
      assert.deepEqual(await nomes(pagina), ["BOLO BASE", "CAPPUCCINO", "COOKIE TRADICIONAL"]);
      assert.equal(await pagina.$$eval(".c3-card .c3-sem-foto", (l) => l.length), 3);
      await pagina.fill("#c3-busca", "cappu"); await pagina.click('[data-c3-modo-lista="tabela"]'); assert.deepEqual(await nomes(pagina), ["CAPPUCCINO"]);
      await pagina.click('[data-c3-modo-lista="vitrine"]'); await pagina.fill("#c3-busca", "");
      await pagina.fill("#c3-meta", "32,5"); await pagina.press("#c3-meta", "Tab"); await pagina.waitForSelector('[data-c3-filtro="meta"]');
      await pagina.fill("#c3-meta", "200"); await pagina.press("#c3-meta", "Tab");
      assert.equal(await pagina.inputValue("#c3-meta"), "32,5", "valor fora de faixa é recusado");
      await pagina.reload(); await pagina.waitForFunction(() => document.querySelector("#menu li[data-rota]"));
      await abrirProdutosQualquer(pagina); await pagina.click('.c2-nav-item[data-area="produtos"]'); await pagina.waitForSelector(".c3-card");
      assert.equal(await pagina.inputValue("#c3-meta"), "32,5");
      assert.ok(await semRolagemHorizontal(pagina));
      assert.ok(!api.corpos.some((x) => /homologacao/.test(x.chamada)), "meta não mexe em homologação");
      assert.deepEqual(erros, []);
    } finally { await contexto.close(); }
  });

  test("menu: homologar e revisar com confirmação; ação some para quem não é elegível ou não é administrador", async () => {
    const { pagina, contexto, erros } = await abrirCatalogo();
    const acoes = async (id) => { await pagina.click(`.c2-menu-btn[data-id="${id}"]`); const r = await pagina.$$eval(".c2-menu [role=menuitem]", (e) => e.map((x) => x.textContent.replace("✓", "").trim())); await pagina.keyboard.press("Escape"); return r; };
    try {
      assert.ok(!(await acoes("cook")).includes("Homologar ficha"), "com pendência não há homologar");
      await pagina.click('.c2-menu-btn[data-id="bolo"]'); await pagina.click('.c2-menu [data-com="homologar"]');
      await pagina.click('.c2-dialogo button[value="sim"]');
      await pagina.waitForFunction(() => !document.querySelector(".c2-dialogo"));
      for (let n = 0; n < 50 && !api.corpos.some((x) => x.chamada.endsWith("/homologacao")); n++) await pagina.waitForTimeout(100); // a requisição sai depois do diálogo fechar
      assert.deepEqual(api.corpos.findLast((x) => x.chamada.endsWith("/homologacao")).corpo, { acao: "homologar" });
      await pagina.waitForTimeout(600);
      assert.ok((await acoes("bolo")).includes("Revisar homologação"));
      api.papel = "consulta"; await pagina.reload();
      await pagina.waitForFunction(() => document.querySelector("#menu li[data-rota]"));
      await abrirProdutosQualquer(pagina); await pagina.click('.c2-nav-item[data-area="produtos"]'); await pagina.waitForSelector(".c2-menu-btn");
      assert.deepEqual(await acoes("bolo"), ["Visualizar ficha", "Consultar histórico", "Imprimir ficha"]);
      assert.equal(await pagina.$('[data-acao="homologacao"]'), null);
      assert.deepEqual(erros, []);
    } finally { api.papel = "admin"; await contexto.close(); }
  });

  test("versões: custo na homologação × atual, ver ficha aprovada, comparar e recuperar como nova revisão", async () => {
    const { pagina, contexto, erros } = await abrirCatalogo();
    try {
      await pagina.click('.c2-menu-btn[data-id="bolo"]'); await pagina.click('.c2-menu [data-com="ficha"]');
      await pagina.click('.c2-aba[data-aba="historico"]'); await pagina.waitForSelector(".c2-vers-fin");
      const t = await pagina.textContent("#c2-versoes");
      for (const trecho of ["Versão atual", "Versão 1", "Custo na homologação", "20%", "sem modo de preparo", "400 g → 450 g"]) assert.ok(t.includes(trecho), trecho);
      await foto(pagina, "versoes-ficha");
      await pagina.click('[data-com="ver-versao"][data-numero="1"]'); await pagina.waitForSelector(".c2-dialogo[open] table");
      assert.match(await pagina.textContent(".c2-dialogo"), /preparação v2/);
      await foto(pagina, "versoes-retrato", false);
      await pagina.click('.c2-dialogo button');
      await pagina.click('[data-com="comparar"]'); await pagina.waitForFunction(() => /Custo:/.test(document.querySelector("#c2-cmp-res")?.textContent ?? ""));
      await pagina.click('[data-com="restaurar"]'); await pagina.click('.c2-dialogo button[value="sim"]');
      for (let n = 0; n < 50 && !api.chamadas.some((y) => y.endsWith("/versoes/1/restaurar")); n++) await pagina.waitForTimeout(100);
      assert.ok(api.chamadas.some((y) => y.endsWith("/versoes/1/restaurar")));
      assert.deepEqual(erros, []);
    } finally { await contexto.close(); }
  });

  test("importação: arquivo, aba, prévia por empresa, escolha espelhada na outra loja e confirmação", async () => {
    const { pagina, contexto, erros } = await abrirCatalogo();
    try {
      await pagina.click('[data-area-ir="importar"]');
      await pagina.waitForSelector("#c2-imp-arquivo");
      await pagina.check('[data-imp-empresa="org2"]');
      await pagina.setInputFiles("#c2-imp-arquivo", { name: "teste.xlsx", mimeType: "application/octet-stream", buffer: Buffer.from("PK teste") });
      await pagina.selectOption("#c2-imp-aba", "TESTE");
      await pagina.waitForSelector(".c2-tabela-imp");
      await pagina.selectOption('[data-imp-produto][data-emp="org"][data-linha="5"]', "org-cook");
      assert.equal(await pagina.inputValue('[data-imp-produto][data-emp="org2"][data-linha="5"]'), "org2-cook");
      await foto(pagina, "comercial-importacao");
      await pagina.click('[data-com="imp-aplicar"]');
      await pagina.click('.c2-dialogo button[value="sim"]');
      await pagina.waitForFunction(() => !document.querySelector(".c2-dialogo"));
      await pagina.waitForTimeout(500);
      const envio = api.corpos.find((x) => x.chamada.endsWith("/precos/aplicar")).corpo;
      assert.deepEqual(envio.empresas.map((e) => e.itens.map((i) => i.produto_id)), [["org-bolo", "org-cook"], ["org2-bolo", "org2-cook"]]);
      assert.ok(!JSON.stringify(envio.empresas).includes('"preco":'), "o preço não é enviado pelo navegador");
      assert.deepEqual(erros, []);
    } finally { await contexto.close(); }
  });

  test("buffet, revisão comercial e celular sem rolagem horizontal", async () => {
    const { pagina, contexto, erros } = await abrirCatalogo();
    try {
      await pagina.setViewportSize({ width: 390, height: 844 });
      assert.ok(await semRolagemHorizontal(pagina), "catálogo no celular");
      await pagina.click('.c2-menu-btn[data-id="bolo"]');
      await foto(pagina, "comercial-celular", false);
      await pagina.keyboard.press("Escape");
      await area(pagina, "precificacao");
      await pagina.waitForSelector("#c2-buffet");
      assert.match(await pagina.textContent("#c2-bf-res"), /25%/);
      assert.ok(await semRolagemHorizontal(pagina), "buffet no celular");
      await area(pagina, "produtos");
      await pagina.click('[data-area-ir="revisao"]');
      await pagina.waitForSelector('[data-com="validar"]');
      assert.ok(await semRolagemHorizontal(pagina), "revisão no celular");
      assert.deepEqual(erros, []);
    } finally { await contexto.close(); }
  });
});

describe("Produtos / CMV — quantidades a conferir (navegador real)", { skip: PULAR, timeout: 600_000 }, () => {
  const item = (id, ficha, evidencia, sugestao) => ({ linha_id: id, ficha_id: "bolo", preparacao_id: "cb", ficha, preparacao: "CREME BASE", quantidade: 1, unidade: "g", rendimento: 3000, sugestao, evidencia, adiada: false, motivo: "motivo de teste", custo_atual: 1, custo_sugerido: sugestao ? 9 : null, dependentes: [] });
  const abrir = async (viewport) => {
    const comercial = comercialSintetico();
    comercial.quantidades = { itens: [item("l1", "BOLO BASE", "documento", 1000), item("l2", "COOKIE", "sem_documento", null)], lotes: [] };
    const d = { ...sintetico(), comercial };
    d.pend.causas_raiz.push({ chave: "qtd:cb", codigo: "quantidade_unidade_suspeita", criticidade: "alta", alvo: { tipo: "produto", id: "cb" }, nome: "CREME BASE", problema: "x", impacto: "y", correcao: "z", onde: "w", qtd_impactados: 1, qtd_diretos: 1, impactados: ["bolo"], diretos: ["bolo"] });
    usar(d, "Loja A"); api.papel = "admin";
    const app = await abrirApp(); await abrirProdutosQualquer(app.pagina);
    if (viewport) await app.pagina.setViewportSize(viewport);
    await area(app.pagina, "pendencias");
    await app.pagina.click('header [data-area-ir="quantidades"]'); await app.pagina.waitForSelector(".c2-qtd");
    return app;
  };
  const esperar = async (pagina, fim) => { for (let n = 0; n < 50 && !api.corpos.some((y) => y.chamada.endsWith(fim)); n++) await pagina.waitForTimeout(100); return api.corpos.findLast((y) => y.chamada.endsWith(fim))?.corpo; };

  test("sugestão só com documento; lote com prévia e aprovação; confirmar exige justificativa", async () => {
    const { pagina, contexto, erros } = await abrir();
    try {
      assert.equal(await pagina.inputValue('[data-linha="l1"] [name="nova"]'), "1000");
      assert.equal(await pagina.inputValue('[data-linha="l2"] [name="nova"]'), "");
      assert.equal(await pagina.$('[data-linha="l2"] [name="lote"]'), null, "sem documento não entra no lote");
      await foto(pagina, "quantidades");
      await pagina.click('[data-linha="l2"] [data-qtd="confirmar"]');
      await pagina.waitForTimeout(300);
      assert.ok(!api.chamadas.some((y) => y.endsWith("/decisao")), "sem justificativa não grava");
      await pagina.check("#c2-qtd-todas"); await pagina.click('[data-qtd="lote"]');
      await pagina.waitForSelector(".c2-dialogo[open]"); await foto(pagina, "quantidades-previa", false);
      await pagina.click('.c2-dialogo button[value="nao"]'); await pagina.waitForTimeout(300);
      assert.ok(!api.chamadas.some((y) => y.endsWith("/quantidades/corrigir")), "cancelar não grava");
      await pagina.click('[data-qtd="lote"]'); await pagina.click('.c2-dialogo button[value="sim"]');
      const corpo = await esperar(pagina, "/quantidades/corrigir");
      assert.deepEqual(corpo.itens, [{ linha_id: "l1", quantidade_atual: 1, quantidade_nova: 1000 }]);
      assert.ok(corpo.justificativa);
      assert.deepEqual(erros, []);
    } finally { await contexto.close(); }
  });

  test("celular sem rolagem horizontal e revisar depois", async () => {
    const { pagina, contexto, erros } = await abrir({ width: 390, height: 844 });
    try {
      assert.ok(await semRolagemHorizontal(pagina));
      await pagina.click('[data-linha="l2"] [data-qtd="adiar"]');
      assert.equal((await esperar(pagina, "/decisao")).decisao, "adiar");
      assert.deepEqual(erros, []);
    } finally { await contexto.close(); }
  });
});
