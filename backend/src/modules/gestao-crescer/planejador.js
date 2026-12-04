// Planejador da (re)importação da planilha: compara o que o arquivo traz com TUDO o que já existe no banco — inclusive o
// que foi excluído — e decide, registro a registro: NOVO (será criado), EXISTENTE (já está no sistema; nada muda),
// EXCLUÍDO ANTES (foi importado e excluído pela equipe; nunca é recriado), DIVERGENTE (o arquivo diz outra coisa;
// o sistema é mantido e vira pendência de conferência) ou AMBÍGUO (não dá para saber com segurança; nada é criado e vira
// pendência — a equipe pode pedir, na prévia, para importar como contrato novo).
//
// Identidade do CONTRATO (nunca só o texto do cabeçalho):
//   1. a chave da importação anterior (texto do cabeçalho normalizado) — caso comum: mesmo arquivo;
//   2. senão, o CONJUNTO de empresas (CNPJ, ou razão social quando não há CNPJ) igual ao de um contrato existente E pelo
//      menos um critério a mais: mesma data do contrato, mesmo valor contratado ou ≥ 50% das parcelas com mesmo
//      número e vencimento. Um único candidato assim = é o mesmo contrato (cabeçalho alterado → pendência informativa);
//   3. empresas em comum sem critério suficiente, ou mais de um candidato = AMBÍGUO.
// Empresa: dentro do contrato, pelo CNPJ/razão. Parcela: dentro da empresa, por número/total. Despesa: mês + descrição.
// Registro editado pela equipe (versão > 1) com valor diferente do arquivo = edição preservada, sem pendência.

import { createHash } from "node:crypto";
import { norm } from "./situacao.js";

const hash = (s) => createHash("sha256").update(String(s)).digest("hex").slice(0, 20);
const chaveTexto = (s) => norm(s).replace(/[^A-Z0-9]+/g, " ").trim();
const cent = (v) => (v == null || v === "" ? null : Math.round(Number(v) * 100));
const dia = (v) => (v ? String(v).slice(0, 10) : null);
export const idEmpresa = (cnpj, razao) => cnpj || `R:${chaveTexto(razao)}`;
const ESTADOS = ["novo", "existente", "excluido", "divergente", "ambiguo"];
export const ROTULO_ESTADO = { novo: "Novo", existente: "Já existe", excluido: "Excluído anteriormente", divergente: "Possível divergência", ambiguo: "Ambíguo (não importado)" };

function agrupar(lista, campo) {
  const m = new Map();
  for (const x of lista) { if (!m.has(x[campo])) m.set(x[campo], []); m.get(x[campo]).push(x); }
  return m;
}

/**
 * @param {ReturnType<import("./leitor.js").lerRelatorio>} lido
 * @param {{clientes:any[],contratos:any[],empresas:any[],parcelas:any[],despesas:any[],conferencias:string[]}} estado
 * @param {{importarComoNovos?: string[]}} [opcoes] contratos AMBÍGUOS (chave da prévia) que a equipe decidiu importar como novos
 */
export function planejar(lido, estado, { importarComoNovos = [] } = {}) {
  const E = { clientes: [], contratos: [], empresas: [], parcelas: [], despesas: [], conferencias: [], ...(estado ?? {}) };
  const comoNovos = new Set(importarComoNovos);
  const porChave = (l) => new Map(l.filter((x) => x.origem_chave).map((x) => [x.origem_chave, x]));
  const cliK = porChave(E.clientes); const conK = porChave(E.contratos); const empK = porChave(E.empresas);
  const parK = porChave(E.parcelas); const desK = porChave(E.despesas);
  const chavesUsadas = new Set([...cliK.keys(), ...conK.keys(), ...empK.keys(), ...parK.keys(), ...desK.keys()]);
  const confExistentes = new Set(E.conferencias);
  const cliPorId = new Map(E.clientes.map((x) => [x.id, x]));
  const empsDe = agrupar(E.empresas, "contrato_id"); const parcsDe = agrupar(E.parcelas, "empresa_id");
  const setDe = (emps) => [...new Set(emps.map((e) => idEmpresa(e.cnpj, e.razao_social)))].sort();
  const setContrato = new Map(E.contratos.map((k) => [k.id, setDe(empsDe.get(k.id) ?? [])]));

  const status = Object.fromEntries(["clientes", "contratos", "empresas", "parcelas", "despesas"].map((k) => [k, Object.fromEntries(ESTADOS.map((s) => [s, 0]))]));
  const conta = (ent, st, n = 1) => { status[ent][st] += n; };
  const itens = []; // detalhes para a prévia (divergências, excluídos, ambíguos)
  const ambiguos = [];
  const ins = { clientes: [], contratos: [], empresas: [], parcelas: [], despesas: [], conferencias: [] };
  const destinoParcela = new Map(); // chave da parcela no arquivo → { parcelaId } | { parcelaChave }
  const unica = (base) => { let k = base; let n = 1; while (chavesUsadas.has(k)) k = `${base}#${++n}`; chavesUsadas.add(k); return k; };
  const pendencia = (tipo, base, descricao, dados, extra = {}) => {
    const chave = `conf:reimp:${tipo}:${base}:${hash(JSON.stringify(dados))}`;
    if (confExistentes.has(chave) || ins.conferencias.some((c) => c.chave === chave)) return;
    ins.conferencias.push({ chave, tipo: tipo === "ambiguo" ? "reimportacao_ambigua" : "reimportacao_divergente", mes: null, descricao, dados, ...extra });
  };
  const item = (estado_, entidade, descricao) => itens.push({ estado: estado_, entidade, descricao });

  const fEmpsDe = agrupar(lido.empresas, "contratoChave");
  const fParcsDe = agrupar(lido.parcelas, "empresaChave");
  const fCliPorChave = new Map(lido.clientes.map((c) => [c.chave, c]));
  const clientesInseridos = new Set();
  const contratosUsados = new Set();
  const clientesVistos = new Set();

  const contarFilhos = (fEmps, st) => {
    conta("empresas", st, fEmps.length);
    conta("parcelas", st, fEmps.reduce((s, e) => s + (fParcsDe.get(e.chave) ?? []).length, 0));
  };

  // 1ª passada: contratos reconhecidos pela chave da importação anterior ficam reservados ANTES de qualquer comparação por
  // empresas — assim a ordem dos blocos no arquivo nunca faz uma renovação "roubar" a identidade do contrato original.
  for (const c of lido.contratos) { const k = conK.get(c.chave); if (k) contratosUsados.add(k.id); }

  for (const c of lido.contratos) {
    const fEmps = fEmpsDe.get(c.chave) ?? [];
    const conjunto = setDe(fEmps);
    let db = conK.get(c.chave) ?? null;
    let porEmpresas = false;

    if (!db && !comoNovos.has(c.chave)) {
      const mesmoConjunto = E.contratos.filter((k) => !contratosUsados.has(k.id) && conjunto.length && JSON.stringify(setContrato.get(k.id)) === JSON.stringify(conjunto));
      const fParcs = fEmps.flatMap((e) => (fParcsDe.get(e.chave) ?? []).map((p) => `${idEmpresa(e.cnpj, e.razao_social)}|${p.numero}/${p.total}|${p.vencimento}`));
      const fortes = mesmoConjunto.filter((k) => {
        if (c.data_contrato && dia(k.data_contrato) === c.data_contrato) return true;
        if (c.valor_contratado != null && cent(k.valor_contratado) === cent(c.valor_contratado)) return true;
        const dbParcs = new Set((empsDe.get(k.id) ?? []).flatMap((e) => (parcsDe.get(e.id) ?? []).map((p) => `${idEmpresa(e.cnpj, e.razao_social)}|${p.numero}/${p.total}|${dia(p.vencimento)}`)));
        return fParcs.length > 0 && fParcs.filter((x) => dbParcs.has(x)).length / fParcs.length >= 0.5;
      });
      const parciais = E.contratos.filter((k) => !contratosUsados.has(k.id) && !mesmoConjunto.includes(k) && (setContrato.get(k.id) ?? []).some((x) => conjunto.includes(x)));
      if (fortes.length === 1) { db = fortes[0]; porEmpresas = true; }
      else if (mesmoConjunto.length || parciais.length) {
        const candidatos = [...mesmoConjunto, ...parciais].map((k) => k.descricao);
        const motivo = fortes.length > 1 ? "mais de um contrato existente combina com este" : mesmoConjunto.length ? "há contrato com as mesmas empresas, mas datas, valor e cronograma não coincidem" : "algumas empresas já pertencem a outro contrato";
        ambiguos.push({ chave: c.chave, descricao: c.descricao, celula: c.origem.celula, motivo, candidatos });
        item("ambiguo", "contrato", `${c.descricao} (${c.origem.celula}): ${motivo}. Não importado.`);
        pendencia("ambiguo", c.chave, `Contrato da planilha não importado por ambiguidade: "${c.descricao}" — ${motivo}. Se for um contrato novo, reimporte marcando "importar como novo" na prévia ou cadastre manualmente.`,
          { planilha: { celula: c.origem.celula, descricao: c.descricao, valorContratado: c.valor_contratado, dataContrato: c.data_contrato, empresas: fEmps.map((e) => e.rotulo_original) }, candidatos });
        conta("contratos", "ambiguo"); contarFilhos(fEmps, "ambiguo");
        continue;
      }
    }

    if (db) {
      contratosUsados.add(db.id);
      if (db.excluido) {
        item("excluido", "contrato", `${c.descricao}: foi excluído no sistema — não será recriado.`);
        conta("contratos", "excluido"); contarFilhos(fEmps, "excluido");
        continue;
      }
      // Contrato existente: o cabeçalho e o cliente do sistema prevalecem; diferenças viram conferência.
      const difs = [];
      if (porEmpresas) difs.push(`cabeçalho na planilha "${c.descricao}" × sistema "${db.descricao}"`);
      if (db.versao === 1 && c.valor_contratado != null && cent(db.valor_contratado) !== cent(c.valor_contratado)) difs.push(`valor contratado ${c.valor_contratado} × ${db.valor_contratado}`);
      const cliArq = fCliPorChave.get(c.clienteChave)?.nome; const cliDb = cliPorId.get(db.cliente_id)?.nome;
      if (cliArq && cliDb && norm(cliArq) !== norm(cliDb)) {
        difs.push(`cliente "${cliArq}" × "${cliDb}"`);
        if (!clientesVistos.has(db.cliente_id)) { conta("clientes", "divergente"); clientesVistos.add(db.cliente_id); }
      } else if (!clientesVistos.has(db.cliente_id)) { conta("clientes", "existente"); clientesVistos.add(db.cliente_id); }
      if (difs.length) {
        conta("contratos", "divergente");
        item("divergente", "contrato", `${db.descricao}: ${difs.join("; ")}. Mantido o do sistema.`);
        pendencia("divergente", `contrato:${db.id}`, `Reimportação: o contrato "${db.descricao}" mudou na planilha (${difs.join("; ")}). O sistema foi mantido.`,
          { planilha: { celula: c.origem.celula, descricao: c.descricao, cliente: cliArq, valorContratado: c.valor_contratado }, sistema: { descricao: db.descricao, cliente: cliDb, valorContratado: db.valor_contratado } });
      } else conta("contratos", "existente");

      const dbEmps = empsDe.get(db.id) ?? [];
      const empsUsadas = new Set();
      for (const fe of fEmps) {
        const fParcs = fParcsDe.get(fe.chave) ?? [];
        const porK = empK.get(fe.chave);
        const dbE = (porK && porK.contrato_id === db.id ? porK : null) ?? dbEmps.find((e) => !empsUsadas.has(e.id) && idEmpresa(e.cnpj, e.razao_social) === idEmpresa(fe.cnpj, fe.razao_social));
        if (!dbE) {   // empresa nova num contrato existente
          const chave = unica(`${db.origem_chave ?? `contrato:${db.id}`}|${fe.cnpj ?? hash(chaveTexto(fe.razao_social))}`);
          ins.empresas.push({ ...fe, chave, contratoChave: undefined, contratoId: db.id, ordem: dbEmps.length + ins.empresas.filter((x) => x.contratoId === db.id).length });
          conta("empresas", "novo"); item("novo", "empresa", `${fe.razao_social}: nova empresa no contrato "${db.descricao}".`);
          for (const p of fParcs) { const pc = unica(`${chave}|p${p.numero}/${p.total}`); ins.parcelas.push({ ...p, chave: pc, empresaChave: chave }); destinoParcela.set(p.chave, { parcelaChave: pc }); conta("parcelas", "novo"); }
          continue;
        }
        empsUsadas.add(dbE.id);
        if (dbE.excluido) {
          conta("empresas", "excluido"); conta("parcelas", "excluido", fParcs.length);
          item("excluido", "empresa", `${fe.razao_social}: foi excluída no sistema — não será recriada.`);
          continue;
        }
        conta("empresas", "existente");
        const dbParcs = parcsDe.get(dbE.id) ?? [];
        const parcsUsadas = new Set();
        for (const p of fParcs) {
          const porKp = parK.get(p.chave);
          const dbP = (porKp && porKp.empresa_id === dbE.id ? porKp : null) ?? dbParcs.find((x) => !parcsUsadas.has(x.id) && x.numero === p.numero && x.total === p.total);
          if (!dbP) {
            const pc = unica(`${dbE.origem_chave ?? `empresa:${dbE.id}`}|p${p.numero}/${p.total}`);
            ins.parcelas.push({ ...p, chave: pc, empresaChave: undefined, empresaId: dbE.id });
            destinoParcela.set(p.chave, { parcelaChave: pc });
            conta("parcelas", "novo"); item("novo", "parcela", `${dbE.razao_social}: parcela ${p.numero}/${p.total} nova.`);
            continue;
          }
          parcsUsadas.add(dbP.id);
          destinoParcela.set(p.chave, { parcelaId: dbP.id });
          if (dbP.excluido) { conta("parcelas", "excluido"); item("excluido", "parcela", `${dbE.razao_social}: parcela ${p.numero}/${p.total} foi excluída no sistema — não será recriada.`); continue; }
          const difs2 = [];
          if (cent(dbP.valor) !== cent(p.valor)) difs2.push(`valor ${p.valor} × ${Number(dbP.valor)}`);
          if (dia(dbP.vencimento) !== p.vencimento) difs2.push(`vencimento ${p.vencimento ?? "—"} × ${dia(dbP.vencimento) ?? "—"}`);
          if (difs2.length && dbP.versao === 1) {
            conta("parcelas", "divergente");
            item("divergente", "parcela", `${dbE.razao_social}, parcela ${p.numero}/${p.total}: ${difs2.join("; ")} (planilha × sistema). Mantido o do sistema.`);
            pendencia("divergente", `parcela:${dbP.id}`, `Reimportação: a parcela ${p.numero}/${p.total} de ${dbE.razao_social} mudou na planilha (${difs2.join("; ")}). O sistema foi mantido.`,
              { planilha: { celula: p.origem.celula, valor: p.valor, vencimento: p.vencimento, situacao: p.situacao }, sistema: { valor: Number(dbP.valor), vencimento: dia(dbP.vencimento), situacao: dbP.situacao } }, { parcelaId: dbP.id });
          } else conta("parcelas", "existente");   // igual, ou editada pela equipe depois da importação (edição preservada)
        }
      }
      continue;
    }

    // Contrato NOVO (inclusive ambíguo que a equipe pediu para importar como novo).
    const cli = cliK.get(c.clienteChave);
    let clienteRef;
    if (cli && !cli.excluido) { clienteRef = { clienteId: cli.id }; if (!clientesVistos.has(cli.id)) { conta("clientes", "existente"); clientesVistos.add(cli.id); } }
    else if (cli && cli.excluido) {
      ambiguos.push({ chave: c.chave, descricao: c.descricao, celula: c.origem.celula, motivo: "o cliente foi excluído no sistema", candidatos: [] });
      item("ambiguo", "contrato", `${c.descricao}: o cliente "${cli.nome}" foi excluído no sistema. Não importado.`);
      conta("contratos", "ambiguo"); contarFilhos(fEmps, "ambiguo");
      continue;
    } else {
      clienteRef = { clienteChave: c.clienteChave };
      if (!clientesInseridos.has(c.clienteChave)) {
        ins.clientes.push(fCliPorChave.get(c.clienteChave));
        chavesUsadas.add(c.clienteChave);
        clientesInseridos.add(c.clienteChave); conta("clientes", "novo");
      }
    }
    const chaveC = conK.has(c.chave) ? unica(c.chave) : (chavesUsadas.add(c.chave), c.chave);
    ins.contratos.push({ ...c, chave: chaveC, clienteChave: undefined, ...clienteRef });
    conta("contratos", "novo");
    for (const fe of fEmps) {
      const ce = unica(fe.chave.replace(c.chave, chaveC));
      ins.empresas.push({ ...fe, chave: ce, contratoChave: chaveC });
      conta("empresas", "novo");
      for (const p of fParcsDe.get(fe.chave) ?? []) {
        const pc = unica(p.chave.replace(fe.chave, ce));
        ins.parcelas.push({ ...p, chave: pc, empresaChave: ce });
        destinoParcela.set(p.chave, { parcelaChave: pc });
        conta("parcelas", "novo");
      }
    }
  }

  // ---------------- Despesas ----------------
  const despUsadas = new Set();
  for (const d of lido.despesas) {
    const dbD = desK.get(d.chave) ?? E.despesas.find((x) => !despUsadas.has(x.id) && String(x.mes).slice(0, 7) === d.mes.slice(0, 7) && chaveTexto(x.descricao) === chaveTexto(d.descricao));
    if (!dbD) { ins.despesas.push({ ...d, chave: unica(d.chave) }); conta("despesas", "novo"); continue; }
    despUsadas.add(dbD.id);
    if (dbD.excluido) { conta("despesas", "excluido"); item("excluido", "despesa", `${d.descricao} (${d.mes.slice(0, 7)}): foi excluída no sistema — não será recriada.`); continue; }
    if (dbD.versao === 1 && cent(dbD.valor_estimado) !== cent(d.valor_estimado)) {
      conta("despesas", "divergente");
      item("divergente", "despesa", `${d.descricao}: valor estimado ${d.valor_estimado} × ${Number(dbD.valor_estimado)} (planilha × sistema). Mantido o do sistema.`);
      pendencia("divergente", `despesa:${dbD.id}`, `Reimportação: a despesa "${d.descricao}" mudou na planilha (valor estimado ${d.valor_estimado} × ${Number(dbD.valor_estimado)}). O sistema foi mantido.`,
        { planilha: { celula: d.origem.celula, valorEstimado: d.valor_estimado }, sistema: { valorEstimado: Number(dbD.valor_estimado) } });
    } else conta("despesas", "existente");
  }

  // ---------------- Conferências do próprio arquivo (quadro × cronograma etc.) ----------------
  for (const cf of lido.conferencias) {
    if (confExistentes.has(cf.chave)) continue;
    const dest = cf.parcelaChave ? destinoParcela.get(cf.parcelaChave) : null;
    ins.conferencias.push({ ...cf, parcelaChave: dest?.parcelaChave, parcelaId: dest?.parcelaId });
  }

  return { status, itens, ambiguos, inserir: ins };
}
