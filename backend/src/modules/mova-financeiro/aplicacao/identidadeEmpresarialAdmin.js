// MOVA 3.0 · Frente D — CONFIRMAÇÃO ADMINISTRATIVA da identidade empresarial (documento do tomador de cada unidade), pela Central.
//
// Por quê: o CNPJ da empresa não está no cadastro e o MOVA NÃO pode "aprender" sozinho (sem CNPJ, nenhuma nota confere; com CNPJ aprendido de
// nota recebida, qualquer nota dita o próprio tomador). Um administrador confirma, olhando a evidência, e o dado fica no banco — nunca no código
// nem no repositório (que é público).
//
// Três passos, todos protegidos pela permissão de configurar (checada na rota) e restritos à UNIDADE da sessão (isolamento):
//   sugestoes  — só leitura: evidência por unidade (razão social lida, documento candidato MASCARADO, notas, titular bancário, origem, divergências);
//   previa     — só leitura: o que mudaria e o efeito simulado nas notas da unidade;
//   confirmar  — grava em mova.identidade_fiscal_tomador (situacao CONFIGURADO) + auditoria. DESLIGADA por padrão (`gravar=false`): sem a chave,
//                responde GRAVACAO_DESLIGADA e não escreve nada. Exige o documento digitado de novo e justificativa. Idempotente e reversível (`revogar`).
// O documento completo só trafega no corpo da confirmação (digitado pelo administrador); sugestões e prévia mostram o documento mascarado.
import { cnpjValido, cnpjsDaUnidade, sugerirDocumentosDasUnidades, papeisDaLeitura, PAPEL } from "../dominio/identidadeEmpresarial.js";
import { classificarNota } from "../dominio/simulacaoNotas.js";
import { mascararDocumento } from "../dominio/identidadeFiscal.js";
import { documentoUtil, nomeCorresponde, nomeDoPagador } from "../dominio/pagador.js";

const recusa = (codigo, mensagem) => Object.assign(new Error(mensagem), { codigo, publico: true });
const digitos = (t) => String(t ?? "").replace(/\D/g, "");

export function criarIdentidadeEmpresarialAdmin({ cfg, armazenamento: a, relogio = () => new Date(), gravar = false }) {
  const unidadeDe = (id) => cfg.unidades.find((u) => u.unidadeId === id) ?? null;
  const fiscal = () => a.identidadesFiscais ?? null;

  async function notasDaUnidade(escopo) {
    if (typeof a.notasEntregador?.listar !== "function") return [];
    return (await a.notasEntregador.listar(escopo)).filter((n) => n.leitura);
  }

  /** Evidência por unidade (somente leitura). `escopo` = { organizacaoId, unidadeId } da sessão: só a própria unidade é analisada. */
  async function sugestoes(escopo) {
    const unidade = unidadeDe(escopo.unidadeId);
    if (!unidade) throw recusa("UNIDADE_DESCONHECIDA", "Unidade fora da configuração do MOVA.");
    const notas = await notasDaUnidade(escopo);
    const leituras = notas.map((n) => ({ unidadeId: n.unidadeId, leitura: n.leitura }));
    const [s] = sugerirDocumentosDasUnidades({ unidades: [unidade], leituras });
    const confirmado = fiscal() ? await fiscal().tomadorDaUnidade(escopo.unidadeId) : null;
    // quem mais, entre as unidades configuradas, já usa esse documento (nunca duas unidades viram "uma só" sem evidência adicional)
    const outras = s.documento ? cfg.unidades.filter((u) => u.unidadeId !== unidade.unidadeId && cnpjsDaUnidade(u).includes(s.documento)).map((u) => u.nome) : [];
    const tomadores = notas.map((n) => papeisDaLeitura(n.leitura)[PAPEL.TOMADOR]).filter(Boolean);
    const doCandidato = s.documento ? tomadores.filter((t) => documentoUtil(String(t.documento ?? "")) === s.documento) : [];
    const contagemNomes = new Map();
    for (const t of doCandidato) if (t.nome) contagemNomes.set(t.nome.trim().toUpperCase(), (contagemNomes.get(t.nome.trim().toUpperCase()) ?? 0) + 1);
    const razao = [...contagemNomes].sort((x, y) => y[1] - x[1])[0]?.[0] ?? null;
    const titular = razao ? (unidade.pagadores?.nomes ?? []).find((n) => nomeCorresponde(nomeDoPagador(razao), n)) ?? null : null;
    const divergencias = [];
    if (s.situacao === "EVIDENCIA_CONFLITANTE") divergencias.push("MAIS_DE_UM_DOCUMENTO_LIDO_COM_O_MESMO_NOME");
    if (s.situacao === "SUGERIDO" && s.dvValido === false) divergencias.push("DIGITOS_VERIFICADORES_INVALIDOS");
    if (outras.length) divergencias.push("DOCUMENTO_JA_USADO_POR_OUTRA_UNIDADE");
    if (s.documento && !titular) divergencias.push("NOME_LIDO_NAO_E_TITULAR_CADASTRADO");
    const outrosDocs = new Set(tomadores.map((t) => documentoUtil(String(t.documento ?? ""))).filter((d) => d && d !== s.documento));
    if (s.documento && outrosDocs.size) divergencias.push("OUTROS_DOCUMENTOS_LIDOS_COMO_TOMADOR");
    return Object.freeze({
      unidadeId: unidade.unidadeId, unidadeProposta: unidade.nome ?? null, empresa: unidade.empresa ?? null,
      situacao: confirmado?.documento ? "CONFIRMADO" : s.situacao,
      documentoConfirmado: confirmado?.documento ? mascararDocumento(confirmado.documento) : null, situacaoConfirmacao: confirmado?.situacao ?? null,
      documentoCandidato: s.documento ? mascararDocumento(s.documento) : null, razaoSocialIdentificada: razao, notasCorrespondentes: doCandidato.length, notasAnalisadas: tomadores.length,
      titularBancarioRelacionado: titular, documentosJaCadastrados: cnpjsDaUnidade(unidade).map(mascararDocumento),
      origemDasInformacoes: Object.freeze(["Notas dos entregadores (tomador lido)", "Titulares cadastrados da unidade", ...(confirmado ? ["Confirmação administrativa anterior"] : [])]),
      divergencias: Object.freeze(divergencias), outrasUnidadesComEsteDocumento: Object.freeze(outras),
      exigeConfirmacaoHumana: true, gravacaoLigada: Boolean(gravar),
    });
  }

  /** O que mudaria e o efeito simulado nas notas da unidade (sem escrever). */
  async function previa(escopo, { documento }) {
    const doc = documentoUtil(String(documento ?? ""));
    if (doc.length !== 14) throw recusa("DOCUMENTO_INVALIDO", "Informe um CNPJ completo (14 dígitos).");
    const unidade = unidadeDe(escopo.unidadeId);
    if (!unidade) throw recusa("UNIDADE_DESCONHECIDA", "Unidade fora da configuração do MOVA.");
    const atual = fiscal() ? await fiscal().tomadorDaUnidade(escopo.unidadeId) : null;
    const notas = await notasDaUnidade(escopo);
    const outras = cfg.unidades.filter((u) => u.unidadeId !== unidade.unidadeId && cnpjsDaUnidade(u).includes(doc)).map((u) => u.nome);
    const cad = [...cnpjsDaUnidade(unidade), ...(atual?.documento ? [atual.documento] : [])];
    const efeito = { semMudanca: 0, passamAConferirNoTomador: 0, continuamPorOutraDivergencia: 0, tomadorDiferente: 0 };
    for (const n of notas) {
      const motivos = Array.isArray(n.leitura?.motivos) ? n.leitura.motivos : [];
      const lido = papeisDaLeitura(n.leitura)[PAPEL.TOMADOR]?.documento ?? null;
      const antes = classificarNota({ estado: n.estado, motivos, tomadorLido: lido, cadastrados: cad, liberado: false, pago: false, notificado: false });
      const depois = classificarNota({ estado: n.estado, motivos, tomadorLido: lido, cadastrados: [...cad, doc], liberado: false, pago: false, notificado: false });
      if (antes.tomadorIdentificado === depois.tomadorIdentificado) efeito.semMudanca += 1;
      else if (depois.tomadorIdentificado === "IDENTIFICADO") { if (depois.divergenciasRestantes.length) efeito.continuamPorOutraDivergencia += 1; else efeito.passamAConferirNoTomador += 1; }
      else if (depois.tomadorIdentificado === "DIVERGENTE") efeito.tomadorDiferente += 1;
    }
    return Object.freeze({ unidadeId: unidade.unidadeId, unidadeProposta: unidade.nome ?? null, documento: mascararDocumento(doc), dvValido: cnpjValido(doc), jaConfirmadoNestaUnidade: atual?.documento === doc,
      substituiriaOutroDocumento: Boolean(atual?.documento && atual.documento !== doc), outrasUnidadesComEsteDocumento: Object.freeze(outras), efeitoNasNotas: Object.freeze(efeito), notasAnalisadas: notas.length,
      aprovaNotas: false, observacao: "Confirmar o tomador NÃO aprova nenhuma nota: as demais divergências continuam e a aprovação segue humana." });
  }

  /** Confirma o documento do tomador da UNIDADE DA SESSÃO. Sem a chave `gravar`, nada é escrito. */
  async function confirmar(escopo, { documento, confirmacaoDigitada, justificativa, evidenciaAdicional = null, por = null }) {
    if (!gravar) throw recusa("GRAVACAO_DESLIGADA", "A gravação da identidade empresarial está desligada nesta etapa.");
    if (!fiscal() || typeof fiscal().definirTomador !== "function" || !(await fiscal().disponivel?.())) throw recusa("SEM_MIGRACAO_0029", "Identidade fiscal indisponível (migração 0029).");
    const doc = documentoUtil(String(documento ?? ""));
    if (doc.length !== 14) throw recusa("DOCUMENTO_INVALIDO", "Informe um CNPJ completo (14 dígitos).");
    if (digitos(confirmacaoDigitada) !== doc) throw recusa("CONFIRMACAO_DIVERGENTE", "Digite o CNPJ novamente para confirmar.");
    if (!cnpjValido(doc)) throw recusa("CNPJ_INVALIDO", "CNPJ com dígitos verificadores inválidos.");
    if (typeof justificativa !== "string" || justificativa.trim().length < 10) throw recusa("JUSTIFICATIVA_OBRIGATORIA", "Informe a justificativa (10+ caracteres).");
    const unidade = unidadeDe(escopo.unidadeId);
    if (!unidade) throw recusa("UNIDADE_DESCONHECIDA", "Unidade fora da configuração do MOVA.");
    const outras = cfg.unidades.filter((u) => u.unidadeId !== unidade.unidadeId && cnpjsDaUnidade(u).includes(doc));
    if (outras.length && (typeof evidenciaAdicional !== "string" || evidenciaAdicional.trim().length < 20)) throw recusa("DOCUMENTO_DE_OUTRA_UNIDADE", "Este documento já pertence a outra unidade: informe a evidência adicional (20+ caracteres).");
    const atual = await fiscal().tomadorDaUnidade(escopo.unidadeId);
    if (atual?.documento === doc && atual.situacao === "CONFIGURADO") return Object.freeze({ resultado: "SEM_MUDANCA", unidadeId: escopo.unidadeId, documento: mascararDocumento(doc) });
    await fiscal().definirTomador({ organizacaoId: escopo.organizacaoId, unidadeId: escopo.unidadeId, documento: doc, situacao: "CONFIGURADO" });
    await a.auditoria.registrar({ acao: "IDENTIDADE_EMPRESARIAL_CONFIRMADA", atorTipo: "USUARIO", atorRef: por, alvo: escopo.unidadeId, dados: { antes: atual?.documento ? mascararDocumento(atual.documento) : null, antesSituacao: atual?.situacao ?? null,
      depois: mascararDocumento(doc), justificativa: justificativa.trim().slice(0, 300), evidenciaAdicional: evidenciaAdicional ? String(evidenciaAdicional).trim().slice(0, 300) : null, em: relogio().toISOString() } });
    return Object.freeze({ resultado: "CONFIRMADO", unidadeId: escopo.unidadeId, documento: mascararDocumento(doc), antes: atual?.documento ? mascararDocumento(atual.documento) : null });
  }

  /** Desfaz a confirmação (volta a "sem evidência"); a conferência do tomador volta a depender do cadastro. Auditado. */
  async function revogar(escopo, { justificativa, por = null }) {
    if (!gravar) throw recusa("GRAVACAO_DESLIGADA", "A gravação da identidade empresarial está desligada nesta etapa.");
    if (typeof justificativa !== "string" || justificativa.trim().length < 10) throw recusa("JUSTIFICATIVA_OBRIGATORIA", "Informe a justificativa (10+ caracteres).");
    const atual = fiscal() ? await fiscal().tomadorDaUnidade(escopo.unidadeId) : null;
    if (!atual?.documento) return Object.freeze({ resultado: "SEM_MUDANCA", unidadeId: escopo.unidadeId });
    await fiscal().definirTomador({ organizacaoId: escopo.organizacaoId, unidadeId: escopo.unidadeId, documento: null, situacao: "EVIDENCIA_INSUFICIENTE" });
    await a.auditoria.registrar({ acao: "IDENTIDADE_EMPRESARIAL_REVOGADA", atorTipo: "USUARIO", atorRef: por, alvo: escopo.unidadeId, dados: { antes: mascararDocumento(atual.documento), justificativa: justificativa.trim().slice(0, 300), em: relogio().toISOString() } });
    return Object.freeze({ resultado: "REVOGADO", unidadeId: escopo.unidadeId, antes: mascararDocumento(atual.documento) });
  }

  return Object.freeze({ sugestoes, previa, confirmar, revogar, gravacaoLigada: Boolean(gravar) });
}
