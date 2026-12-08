// Documentos de folha SINTÉTICOS (nenhum nome, código ou valor de pessoa real) com a MESMA geometria do relatório do Fortes Pessoal
// (itens de texto com x/y por página) e com a mesma forma da planilha de eventos do DP (fração de dia nas horas).
const reais = (c) => { const s = String(Math.abs(c)).padStart(3, "0"); const i = s.slice(0, -2).replace(/\B(?=(\d{3})+(?!\d))/g, "."); return `${c < 0 ? "-" : ""}${i},${s.slice(-2)}`; };
export const hm = (h, m = 0) => (h * 60 + m) * 60;
const refTexto = (seg) => { const m = Math.round(seg / 60); const h = Math.floor(m / 60); const r = m % 60; return r ? `${h}h${String(r).padStart(2, "0")}min` : `${h}h`; };

/**
 * colaboradores: [{ codigo, nome, cargo, admissao "dd/mm/aaaa", cargaH, salario (centavos), ocorrenciaAntes?: "Férias (dd/mm/aaaa a dd/mm/aaaa)",
 *   eventos: [{ codigo, descricao, ref?: texto, provento?: centavos, desconto?: centavos, segundos?: para somar no total }], fgts }]
 * Total Geral é calculado das linhas (ou sobrescrito por `totalGeral`). `porPagina`: colaboradores por página.
 */
export function folhaFortesSintetica({ cnpj = "11.111.111/0001-91", empresa = "EMPRESA SINTETICA LTDA", competencia = "11/2026", emissao = "07/12/2026", colaboradores, porPagina = 3, totalGeral = null, horasTotal = {} }) {
  const paginas = [];
  let pg = null; let y = 0; let n = 0;
  const item = (x, t) => pg.push({ x, y, t });
  const nova = () => {
    pg = []; paginas.push(pg); y = 755;
    item(554, `Pag.: ${paginas.length}`); y = 753; item(30, "Folha de Pagamento"); y = 740;
    item(29, "Empresa:"); item(68, `${empresa} - CNPJ: ${cnpj}`); item(500, "Fortes Pessoal 8.30.1"); y = 728; item(29, `Mês/Ano: ${competencia}`);
    y = 718; item(29, `Emissão: ${emissao}`); y = 704; ["Código@29", "Empregado@69", "Evento@228", "Referência@430", "Provento@491", "Desconto@545"].forEach((s) => { const [t, x] = s.split("@"); item(Number(x), t); });
    y = 689;
  };
  const valor = (c, desconto) => item(desconto ? (c >= 100000 ? 548 : c >= 10000 ? 554 : 559) : (c >= 100000 ? 492 : c >= 10000 ? 499 : 508), reais(c));
  nova();
  const total = new Map();
  for (const c of colaboradores) {
    if (n && n % porPagina === 0) { y = 34; item(545, "Continua..."); nova(); }
    n += 1;
    if (c.ocorrenciaAntes) { item(29, c.ocorrenciaAntes); y -= 12; }
    item(29, c.codigo); item(69, c.nome); y -= 13; item(29, `Cargo: ${c.cargo ?? "OPERADOR(A) DE LOJA"}`); y -= 11;
    let p = 0; let d = 0;
    for (const e of c.eventos) {
      item(228, `${e.codigo} ${e.descricao}`);
      if (e.ref) item(e.ref.length > 6 ? 435 : 452, e.ref);
      if (e.provento != null) { valor(e.provento, false); p += e.provento; }
      if (e.desconto != null) { valor(e.desconto, true); d += e.desconto; }
      y -= 12;
      const t = total.get(e.codigo) ?? { ...e, provento: e.provento == null ? null : 0, desconto: e.desconto == null ? null : 0, seg: 0, dias: 0 };
      if (e.provento != null) t.provento += e.provento; if (e.desconto != null) t.desconto += e.desconto;
      const ms = /^(\d+)h(?:(\d+)min)?$/.exec(e.ref ?? ""); if (ms) t.seg += hm(Number(ms[1]), Number(ms[2] ?? 0));
      const md = /^(\d+) dia\(s\)$/.exec(e.ref ?? ""); if (md) t.dias += Number(md[1]);
      total.set(e.codigo, t);
    }
    valor(p, false); if (d) valor(d, true); y -= 12;
    item(389, `FGTS: ${reais(c.fgts)}`); item(458, "Líquido a receber:"); valor(p - d, true); y -= 15;
    item(271, "/"); item(301, "/"); y -= 4; item(229, "Data:"); item(329, "Assinatura:"); y -= 11;
    ["Admissão@41", "Dep.@84", "Filhos@116", "Hr/mês@155", "Sal. Cont.@203", "BC-INSS@263", "BC-FGTS@316"].forEach((s) => { const [t, x] = s.split("@"); item(Number(x), t); });
    y -= 9; item(36, c.admissao); item(96, "0"); item(132, "0"); item(156, `${c.cargaH}:00`); item(206, reais(c.salario)); item(262, reais(p)); item(318, reais(p));
    y -= 18;
    c._p = p; c._d = d;
  }
  // Total Geral
  y = 34; item(545, "Continua..."); nova();
  item(29, "Total Geral"); item(76, `(${colaboradores.length} empregados)`); y -= 12;
  for (const [codigo, t] of [...total.entries()].sort()) {
    item(228, `${codigo} ${t.descricao}`);
    const seg = horasTotal[codigo] ?? t.seg;
    if (seg) item(431, refTexto(seg)); else if (t.dias) item(437, `${t.dias} dia(s)`);
    if (t.provento != null) valor(t.provento, false); if (t.desconto != null) valor(t.desconto, true);
    y -= 12;
  }
  const P = colaboradores.reduce((s, c) => s + c._p, 0); const D = colaboradores.reduce((s, c) => s + c._d, 0); const F = colaboradores.reduce((s, c) => s + c.fgts, 0);
  const tg = { proventos: P, descontos: D, fgts: F, ...(totalGeral ?? {}) };
  valor(tg.proventos, false); valor(tg.descontos, true); y -= 12;
  item(379, `FGTS: ${reais(tg.fgts)}`); item(458, "Líquido a receber:"); valor(tg.proventos - tg.descontos, true); y -= 19;
  item(417, `BC-INSS: ${reais(P)}`); item(505, `BC-FGTS: ${reais(P)}`); y = 34; item(568, "Fim");
  return paginas;
}

/** Bytes "PDF" sintéticos só para a impressão digital (o leitor de PDF real não é usado nos testes do núcleo). */
export const bytesSinteticos = (texto) => new Uint8Array(Buffer.from(`%PDF-sintetico ${texto}`, "utf8"));

/** Planilha de eventos sintética (matriz), na forma do relatório do DP: horas como fração de dia. */
export function eventosSinteticos({ titulo = "EVENTOS MÊS DE NOVEMBRO / 2026", empresa = "EMPRESA SINTETICA - LTDA", cnpj = "11.111.111/0001-91", linhas, observacoes = [] }) {
  const dia = (seg) => (seg == null ? null : seg / 86400);
  return [
    [null, null, titulo, null, null, null, null, null, null, null, null, null],
    [empresa, null, null, null, null, `CNPJ/CEI : ${cnpj}`, null, null, null, null, null, null],
    ["ENDEREÇO : RUA SINTETICA, 1", null, null, null, null, null, null, null, null, null, null, null],
    [null, "HORISTAS", "HORAS EXTRAS", null, null, "OUTROS", null, null, null, null, "DESCRIÇÃO HORAS DE FALTAS", "DESCRIÇÃO HORAS EXTRAS"],
    ["NOMES", "HORAS NORMAIS", 0.5, 0.7, 1, "ADCIONAL NOTURNO", "GRATIFICAÇÃO FIXA", "QUEBRA DE CAIXA", "HORAS DE FALTAS", "DIAS ATESTADO MÉDICO", null, null],
    ...linhas.map((l) => [l.nome ?? null, dia(l.normais), dia(l.he50), dia(l.he70), dia(l.he100), dia(l.noturno), l.gratificacao ?? null, l.quebra ?? null, dia(l.faltas), l.atestado ?? null, null, "-"]),
    ["FUNCIONÁRIO", null, "OBSERVAÇÕES", null, null, null, null, null, null, null, null, null],
    ...observacoes.map(([nome, obs]) => [nome, null, obs, null, null, null, null, null, null, null, null, null]),
  ];
}
