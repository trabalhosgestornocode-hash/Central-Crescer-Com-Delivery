// DIAGNÓSTICO das conexões AvanteOne (Colaboradores, fase 4) — SOMENTE LEITURA (GET nos 4 endpoints documentados).
//
//   node scripts/fv2/avanteoneDiagnostico.mjs --credenciais <arquivo fora do repositório> --saida <pasta privada> [--inicio AAAA-MM-DD --fim AAAA-MM-DD] [--apelidos sub=apelido,...]
//
// O arquivo de credenciais fica FORA do Git. Formatos aceitos: blocos "nome / https://<ambiente>.avanteone.com/ / token" separados
// por linha em branco, ou linhas AVANTEONE_TOKEN_<AMBIENTE>=<token> com AVANTEONE_URL_<AMBIENTE>=<url>.
// Tokens nunca são impressos nem gravados. Os dados retornados (nomes, marcações) vão SÓ para a pasta --saida (privada); a saída
// do terminal traz apenas contagens. Requisições em série, com pausa curta entre elas, para respeitar o fornecedor.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { criarTransporte, criarConectorDePonto, ErroDoConector } from "../../src/modules/financeiro-v2/integracao/ponto/conector.js";
import { criarAdaptadorAvanteOne, CAMINHOS_AVANTEONE } from "../../src/modules/financeiro-v2/integracao/ponto/adaptadorAvanteOne.js";

// Nome do ambiente = subdomínio do AvanteOne, ou o apelido dado em --apelidos sub=apelido[,…] (nenhum endereço real fica no código).
const lerApelidos = (texto = "") => Object.fromEntries(String(texto).split(",").map((x) => x.trim().split("=")).filter((p) => p.length === 2 && p[0] && p[1]));

export function lerCredenciais(texto, apelidos = {}) {
  const linhas = texto.replace(/^﻿/, "").split(/\r?\n/).map((l) => l.trim());
  const saida = new Map();
  const chaves = Object.fromEntries(linhas.filter((l) => /^AVANTEONE_(TOKEN|URL)_[A-Z0-9_]+=/.test(l)).map((l) => { const i = l.indexOf("="); return [l.slice(0, i), l.slice(i + 1).trim()]; }));
  for (const [k, v] of Object.entries(chaves)) {
    const m = /^AVANTEONE_URL_(.+)$/.exec(k);
    if (m && chaves[`AVANTEONE_TOKEN_${m[1]}`]) saida.set(m[1].toLowerCase().replaceAll("_", "-"), { baseUrl: v, token: chaves[`AVANTEONE_TOKEN_${m[1]}`] });
  }
  for (let i = 0; i < linhas.length; i += 1) {
    if (!/^https:\/\//.test(linhas[i])) continue;
    const url = new URL(linhas[i]);
    if (!/^[a-z0-9-]+\.avanteone\.com$/.test(url.hostname)) continue;
    const host = url.hostname.split(".")[0];
    const token = linhas[i + 1];
    if (token && !/^https?:/.test(token)) saida.set(apelidos[host] ?? host, { baseUrl: url.origin, token });
  }
  return saida;
}

const args = Object.fromEntries(process.argv.slice(2).reduce((a, x, i, v) => (x.startsWith("--") ? [...a, [x.slice(2), v[i + 1]]] : a), []));
const pausa = (ms) => new Promise((r) => setTimeout(r, ms));

async function diagnosticar(ambiente, { baseUrl, token }, { inicio, fim, saida }) {
  const chamadas = [];
  const fetchMedido = async (url, opcoes) => {
    await pausa(150);
    const t0 = Date.now();
    try {
      const r = await fetch(url, opcoes);
      const cab = {};
      for (const k of ["content-type", "retry-after", "x-ratelimit-limit", "x-ratelimit-remaining", "x-ratelimit-reset", "ratelimit-limit", "ratelimit-remaining", "server"]) if (r.headers.get(k)) cab[k] = r.headers.get(k);
      chamadas.push({ caminho: new URL(url).pathname, consulta: [...new URL(url).searchParams.keys()].join(","), status: r.status, ms: Date.now() - t0, cabecalhos: cab });
      return r;
    } catch (e) { chamadas.push({ caminho: new URL(url).pathname, status: 0, ms: Date.now() - t0, falha: e.name }); throw e; }
  };
  const transporte = (tk) => criarTransporte({ baseUrl, credenciais: async () => ({ cabecalhos: { authorization: `Bearer ${tk}` } }), fetch: fetchMedido, tempoLimiteMs: 30000, maxTentativas: 3 });
  const adaptador = criarAdaptadorAvanteOne({ ambiente, baseUrl });
  const t = transporte(token);
  const conector = criarConectorDePonto({ habilitado: true, adaptador, transporte: t, maxPaginas: 200 });
  const r = { ambiente, baseUrl, quando: new Date().toISOString(), periodo: { inicio, fim } };
  const falha = (e) => ({ motivo: e instanceof ErroDoConector ? e.motivo : "ERRO", mensagem: String(e.message).slice(0, 200), status: e?.detalhes?.status ?? null });

  // 1) Autenticação e empresa
  try { r.empresa = await adaptador.empresa(t); r.autenticacao = "OK"; } catch (e) { r.autenticacao = falha(e); }
  // 2) Comportamento com credencial inválida (GET inofensivo)
  try { await adaptador.empresa(transporte("token-invalido-diagnostico")); r.credencialInvalida = "ACEITA (inesperado)"; } catch (e) { r.credencialInvalida = falha(e); }
  if (r.autenticacao !== "OK") return { r, chamadas, dados: {} };

  const dados = { colaboradores: [], marcacoes: {}, escalas: [] };
  // 3) Colaboradores por unidade (todas as páginas; status=active, como documentado)
  r.colaboradores = [];
  for (const u of r.empresa.unidades) {
    try {
      const l = await conector.buscar("COLABORADORES", { unidadeExterna: u.idExterno });
      dados.colaboradores.push(...l.registros);
      r.colaboradores.push({ unidade: u.idExterno, total: l.total, recebidos: l.registros.length, paginas: l.paginas, repetidos: l.repetidos, erros: l.erros.length, completo: l.completo,
        comMatricula: l.registros.filter((x) => x.matricula).length, comContratos: l.registros.filter((x) => Array.isArray(x.contratos) && x.contratos.length).length,
        setores: [...new Set(l.registros.map((x) => x.setor))], chavesDeContrato: [...new Set(l.registros.flatMap((x) => (Array.isArray(x.contratos) ? x.contratos.flatMap((k) => Object.keys(k ?? {})) : [])))] });
    } catch (e) { r.colaboradores.push({ unidade: u.idExterno, falha: falha(e) }); }
  }
  // 4) Marcações do período, por funcionário (employee_id é parâmetro documentado)
  const m = { funcionarios: 0, comMarcacoes: 0, total: 0, paginas: 0, ajustadas: 0, invalidas: 0, desabilitadas: 0, situacoes: {}, origens: {}, fusos: {}, unidades: {}, efetivoDiferente: 0, falhas: [], incompletas: 0, diasImpares: 0, dias: 0 };
  for (const c of dados.colaboradores) {
    m.funcionarios += 1;
    try {
      const l = await conector.buscar("MARCACOES", { inicio, fim, colaboradorExterno: c.idExterno });
      dados.marcacoes[c.idExterno] = l.registros;
      m.paginas += l.paginas; m.total += l.registros.length; if (l.registros.length) m.comMarcacoes += 1; if (!l.completo) m.incompletas += 1;
      const porDia = {};
      for (const x of l.registros) {
        const o = x.origem ?? {};
        if (o.ajustada) m.ajustadas += 1; if (o.valida === false) m.invalidas += 1; if (o.desabilitada) m.desabilitadas += 1;
        if (o.momentoOriginalTexto && o.momentoOriginalTexto !== o.momentoEfetivoTexto) m.efetivoDiferente += 1;
        for (const [k, v] of [["situacoes", o.situacao], ["origens", x.origemMarcacao], ["fusos", o.fuso], ["unidades", x.unidadeExterna]]) m[k][v ?? "null"] = (m[k][v ?? "null"] ?? 0) + 1;
        const dia = (o.momentoEfetivoTexto ?? x.momento).slice(0, 10);
        if (o.valida !== false && !o.desabilitada) porDia[dia] = (porDia[dia] ?? 0) + 1;
      }
      m.dias += Object.keys(porDia).length; m.diasImpares += Object.values(porDia).filter((n) => n % 2).length;
    } catch (e) { m.falhas.push({ funcionario: c.idExterno, ...falha(e) }); }
  }
  r.marcacoes = m;
  // 5) Escalas por funcionário e período (a API exige start_date, end_date e employee_id)
  try {
    const l = { registros: [], total: 0, paginas: 0, repetidos: 0, erros: [], completo: true, falhas: [] };
    for (const c of dados.colaboradores) {
      try {
        const x = await conector.buscar("ESCALAS", { inicio, fim, colaboradorExterno: c.idExterno });
        l.registros.push(...x.registros); l.total += x.total ?? 0; l.paginas += x.paginas; l.repetidos += x.repetidos; l.erros.push(...x.erros); l.completo &&= x.completo;
      } catch (e) { l.falhas.push({ funcionario: c.idExterno, ...falha(e) }); l.completo = false; }
    }
    dados.escalas = l.registros;
    const datas = l.registros.map((x) => x.data).sort();
    const tipos = {}; for (const x of l.registros) tipos[x.tipo ?? "null"] = (tipos[x.tipo ?? "null"] ?? 0) + 1;
    const forma = (v) => (Array.isArray(v) ? (v.length ? `lista de ${typeof v[0] === "object" ? `objetos {${Object.keys(v[0] ?? {}).join(",")}}` : typeof v[0]}` : "lista vazia") : v == null ? "null" : typeof v);
    r.escalas = { total: l.total, recebidas: l.registros.length, paginas: l.paginas, repetidas: l.repetidos, erros: l.erros.length, completo: l.completo, de: datas[0] ?? null, ate: datas.at(-1) ?? null,
      funcionarios: new Set(l.registros.map((x) => x.colaboradorExterno)).size, tipos, comPrevisto: l.registros.filter((x) => x.previstoSeg > 0).length,
      formasDeIntervalos: [...new Set(l.registros.map((x) => forma(x.intervalos)))], formasDePausas: [...new Set(l.registros.map((x) => forma(x.pausas)))],
      origens: [...new Set(l.registros.map((x) => x.origemEscala))], contaPausas: [...new Set(l.registros.map((x) => x.contaPausas))], falhas: l.falhas,
      exemploIntervalo: l.registros.find((x) => Array.isArray(x.intervalos) && x.intervalos.length)?.intervalos?.[0] ?? null, exemploPausa: l.registros.find((x) => Array.isArray(x.pausas) && x.pausas.length)?.pausas?.[0] ?? null };
  } catch (e) { r.escalas = { falha: falha(e) }; }
  return { r, chamadas, dados };
}

if (args.credenciais || args.saida) {
  const { credenciais, saida, inicio = "2026-11-01", fim = "2026-11-30" } = args;
  if (!credenciais || !saida) { process.stderr.write("uso: --credenciais <arquivo> --saida <pasta privada> [--inicio --fim]\n"); process.exit(2); }
  const creds = lerCredenciais(readFileSync(credenciais, "utf8"), lerApelidos(args.apelidos));
  mkdirSync(saida, { recursive: true });
  const resumo = [];
  for (const [ambiente, c] of creds) {
    const { r, chamadas, dados } = await diagnosticar(ambiente, c, { inicio, fim, saida });
    writeFileSync(join(saida, `${ambiente}-${inicio}_${fim}-diagnostico.json`), JSON.stringify({ ...r, chamadas }, null, 2));
    writeFileSync(join(saida, `${ambiente}-${inicio}_${fim}-dados.json`), JSON.stringify(dados));
    resumo.push({ ambiente, autenticacao: r.autenticacao, credencialInvalida: r.credencialInvalida?.status ?? r.credencialInvalida, 
      unidades: r.empresa?.unidades?.length, colaboradores: r.colaboradores?.reduce((t, x) => t + (x.recebidos ?? 0), 0), marcacoes: r.marcacoes?.total, escalas: r.escalas?.recebidas, chamadas: chamadas.length,
      statusVistos: [...new Set(chamadas.map((x) => x.status))] });
  }
  process.stdout.write(`${JSON.stringify(resumo, null, 2)}\n`);
}
