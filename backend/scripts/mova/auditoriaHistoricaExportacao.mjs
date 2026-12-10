#!/usr/bin/env node
// AUDITORIA HISTÓRICA OFFLINE da exportação do WhatsApp (10/12/2026). SÓ LEITURA LOCAL:
//   node scripts/mova/auditoriaHistoricaExportacao.mjs --exportacao <pasta da exportação> --manifesto <manifesto.json> --saida <arquivo.json> [--inicio AAAA-MM-DD] [--fim AAAA-MM-DD]
// - período livre (inclusive antes de 22/11): sem registro na MOVA, o anexo só vira item para classificar, nunca conta;
// - o que o hash não casar ganha ASSOCIAÇÃO POR EVIDÊNCIA (data/hora, remetente, legenda, nome do arquivo, tipo): só PROPOSTA para revisão humana.
// - lê a conversa exportada (.txt) e calcula o SHA-256 de cada anexo da pasta;
// - casa cada anexo com a mensagem registrada pela MOVA pelo hash (manifesto privado gerado da produção: id, sha256, em, legenda);
// - escreve a prévia (casados, faltantes, anexos sem registro na MOVA). NÃO conecta em banco, NÃO usa rede, NÃO envia mensagens,
//   NÃO grava nada no Financeiro. A saída contém dados reais: o script RECUSA gravá-la dentro do repositório (que é público).
import { createHash } from "node:crypto";
import { readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, extname, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { casarAnexos, casarPorEvidencia, filtrarPeriodo, lerConversaExportada } from "../../src/modules/mova-financeiro/auditoria/historicoExportado.js";

const RAIZ_REPO = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");

export function dentroDoRepositorio(caminho, raiz = RAIZ_REPO) {
  const r = relative(resolve(raiz), resolve(caminho));
  return r === "" || (!r.startsWith("..") && !isAbsolute(r));
}

export function auditarPasta(pasta, manifestoCompleto, periodo = {}) {
  const manifesto = filtrarPeriodo(manifestoCompleto, periodo);
  const nomes = readdirSync(pasta).filter((n) => statSync(join(pasta, n)).isFile());
  const conversa = nomes.find((n) => extname(n).toLowerCase() === ".txt");
  if (!conversa) throw new Error("a pasta não tem o .txt da conversa exportada");
  const mensagens = filtrarPeriodo(lerConversaExportada(readFileSync(join(pasta, conversa), "utf8")), periodo);
  const arquivos = nomes.filter((n) => n !== conversa).map((nome) => {
    const bytes = readFileSync(join(pasta, nome));
    return { nome, sha256: createHash("sha256").update(bytes).digest("hex"), tamanhoBytes: bytes.length };
  });
  const r = casarAnexos({ mensagens, arquivos, manifesto });
  const porEvidencia = casarPorEvidencia({ mensagens, faltantes: r.faltantes, anexosLivres: r.semRegistroNaMova.map((a) => a.nome) });
  const datas = mensagens.map((m) => m.em).sort();
  return { conversa: basename(conversa), periodo: { inicio: periodo.inicio ?? null, fim: periodo.fim ?? null }, porEvidencia, cobertura: { primeira: datas[0] ?? null, ultima: datas.at(-1) ?? null, mensagens: mensagens.length, anexos: arquivos.length }, ...r };
}

function argumento(nome) {
  const i = process.argv.indexOf(`--${nome}`);
  return i > 0 ? process.argv[i + 1] : null;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const pasta = argumento("exportacao");
  const manifesto = argumento("manifesto");
  const saida = argumento("saida");
  if (!pasta || !manifesto || !saida) {
    console.error("uso: --exportacao <pasta> --manifesto <manifesto.json> --saida <arquivo.json fora do repositório>");
    process.exit(2);
  }
  if (dentroDoRepositorio(saida)) {
    console.error("RECUSADO: a prévia contém dados reais e não pode ser gravada dentro do repositório público.");
    process.exit(3);
  }
  const resultado = auditarPasta(pasta, JSON.parse(readFileSync(manifesto, "utf8")), { inicio: argumento("inicio"), fim: argumento("fim") });
  writeFileSync(saida, JSON.stringify({ geradoEm: new Date().toISOString(), somenteLeitura: true, ...resultado }, null, 2));
  console.log(`cobertura ${resultado.cobertura.primeira} → ${resultado.cobertura.ultima}; casados ${resultado.casados.length}; faltantes ${resultado.faltantes.length}; sem registro na MOVA ${resultado.semRegistroNaMova.length}`);
}
