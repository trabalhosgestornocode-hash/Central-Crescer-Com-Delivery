// PAINEL DE ATIVAÇÃO POR UNIDADE (migração 0022). O administrador financeiro da empresa ativa unidades em lote, define
// quem opera e quem administra. Mesmo login da Crescer (plataforma.js): a decisão é sempre do servidor (administrador da
// empresa na plataforma + administrador financeiro corporativo, empresa = a da sessão). Sem TOTP a cada ato, sem
// atestante, sem SQL. Nada é escolhido automaticamente.
import { criarConsultor, definirTransporte, enviar } from "./consulta.js";
import { credenciaisDaPlataforma, criarTransportePlataforma, estadoDoErro } from "./plataforma.js";
import { esc } from "./formatar.js";

definirTransporte(criarTransportePlataforma({ credenciais: credenciaisDaPlataforma }));
const $ = (s) => document.querySelector(s);
// 11/12 (incidente da concessão indevida): a seleção da pessoa é SEMPRE por identificador estável (perfilId), nunca pela posição; a lista
// recarrega sem trocar a seleção; sem pessoa escolhida (ou lista em recarga / unidade trocada) não há envio; antes de gravar, uma
// confirmação mostra beneficiário, empresa, unidade e o que entra/sai; o servidor ainda confere o estado (estadoEsperado).
let orgNome = "Empresa";
let pessoasDaLista = new Map();   // perfilId -> {nome, acoes, estado, nivel}
let niveisDaLista = {};
let unidadeDaLista = null;
let listaCarregando = false;
const nomeAcao = (a) => String(a).replace("financeiro_v2.", "").replaceAll("_", " ");
const nomeDaUnidade = () => $("#un-acessos").selectedOptions[0]?.textContent ?? "";
/** Confere a seleção e devolve { perfilId, p } ou escreve o motivo e devolve null. */
function selecaoValida(f, saida) {
  const perfilId = f.querySelector('select[name="perfil"]').value;
  if (listaCarregando) { saida.textContent = "A lista está atualizando. Aguarde e escolha a pessoa de novo."; return null; }
  if (unidadeDaLista !== $("#un-acessos").value) { saida.textContent = "A unidade mudou. Aguarde a lista e escolha a pessoa de novo."; return null; }
  const p = pessoasDaLista.get(perfilId);
  if (!perfilId || !p) { saida.textContent = "Escolha a pessoa (a seleção foi limpa ao atualizar a lista)."; return null; }
  return { perfilId, p };
}
const confirmar = (p, depois, nivelRotulo) => {
  const add = depois.filter((a) => !p.acoes.includes(a)); const rem = p.acoes.filter((a) => !depois.includes(a));
  return window.confirm([
    "CONFIRME A CONCESSÃO", "", `Pessoa: ${p.nome}`, `Empresa: ${orgNome}`, `Unidade: ${nomeDaUnidade()}`, `Perfil solicitado: ${nivelRotulo}`, "",
    `Vai ADICIONAR (${add.length}): ${add.map(nomeAcao).join(", ") || "nada"}`, `Vai REMOVER (${rem.length}): ${rem.map(nomeAcao).join(", ") || "nada"}`, "", "Confirmar?"].join("\n"));
};
const MOTIVOS = {
  SEM_AUTORIDADE_ADMINISTRATIVA: "Só o administrador da empresa acessa a ativação do Financeiro v2.",
  NAO_E_ADMINISTRADOR_CORPORATIVO: "Você ainda não é administrador financeiro desta empresa. Peça a um administrador financeiro para incluir você.",
  ESTADO_MUDOU: "O acesso desta pessoa mudou (ou a seleção trocou) desde que a tela carregou. Nada foi gravado: confira a lista e repita.",
  ESTADO_ESPERADO_AUSENTE: "Recarregue a tela e escolha a pessoa de novo.",
  UNIDADE_FORA_DA_EMPRESA: "Alguma unidade não pertence a esta empresa.",
  PESSOA_SEM_VINCULO: "A pessoa não tem vínculo ativo com a unidade.",
  CONTA_COMPARTILHADA: "Conta compartilhada não opera o financeiro: use uma conta pessoal.",
  NAO_E_ADMIN_DA_EMPRESA: "Só administradores da empresa na plataforma podem ser administradores financeiros.",
  JUSTIFICATIVA_INSUFICIENTE: "Escreva a justificativa (mínimo 20 caracteres).",
  IDENTIDADE_OPERACIONAL_NAO_CONFIGURADA: "A identidade operacional do MOVA ainda não foi configurada no servidor.",
};
const mensagem = (r) => MOTIVOS[r.motivo] ?? MOTIVOS[r.erro] ?? estadoDoErro(r).mensagem ?? r.mensagem;
let contexto = null;
const nomeNivel = { CONSULTA: "Consulta", OPERADOR: "Operador", FINANCEIRO: "Financeiro", COMPLETO: "Completo", NENHUM: "Sem acesso", PERSONALIZADO: "Personalizado" };

async function carregar() {
  const r = await criarConsultor().consultar("/api/fv2/corporativo/contexto");
  $("#conteudo").removeAttribute("aria-busy");
  if (!r) return;
  if (!r.ok) {
    orgNome = contexto.organizacao.nome ?? "Empresa";
  $("#estado").textContent = mensagem(r);
    if (r.motivo === "NAO_E_ADMINISTRADOR_CORPORATIVO") $("#sec-inicial").hidden = false;
    return;
  }
  $("#sec-inicial").hidden = true;
  contexto = r.dados;
  $("#estado").textContent = `${contexto.organizacao.nome ?? "Empresa"} — ${contexto.unidades.length} unidade(s) com banco financeiro preparado.`;
  for (const s of ["#sec-unidades", "#sec-acessos", "#sec-adm", "#sec-mova"]) $(s).hidden = false;
  $("#lista-unidades").innerHTML = contexto.unidades.map((u) => `<li><label><input type="checkbox" name="unidade" value="${esc(u.id)}"> <strong>${esc(u.nome)}</strong>
    — ${u.liberada ? (u.escrita ? "ativa (consulta e lançamentos)" : "ativa só para consulta") : "desligada"}</label></li>`).join("");
  $("#un-mova").innerHTML = contexto.unidades.map((u) => `<option value="${esc(u.id)}">${esc(u.nome)}</option>`).join("");
  $("#un-acessos").innerHTML = contexto.unidades.map((u) => `<option value="${esc(u.id)}">${esc(u.nome)}</option>`).join("");
  $("#lista-adm").innerHTML = contexto.administradores.map((a) => `<li>${a.eu ? "Você" : esc(a.contaId.slice(0, 8) + "…")}</li>`).join("");
  $('#form-adm select[name="conta"]').innerHTML = contexto.candidatosAAdministrador.length
    ? contexto.candidatosAAdministrador.filter((c) => !contexto.administradores.some((a) => a.contaId === c)).map((c) => `<option value="${esc(c)}">${esc(c.slice(0, 8))}…</option>`).join("") : "<option value=''>Nenhum candidato</option>";
  await carregarPessoas();
}

async function carregarPessoas() {
  const unidade = $("#un-acessos").value;
  if (!unidade) return;
  const antes = { acesso: $("#form-acesso select[name=perfil]").value, aditivo: $("#form-aditivo select[name=perfil]").value, unidade: unidadeDaLista };
  listaCarregando = true; pessoasDaLista = new Map();
  const r = await criarConsultor().consultar(`/api/fv2/corporativo/pessoas?unidade=${encodeURIComponent(unidade)}`);
  if (!r) { listaCarregando = false; return; }
  if (!r.ok) { listaCarregando = false; $("#pessoas").textContent = mensagem(r); return; }
  const pessoas = r.dados.pessoas;
  niveisDaLista = r.dados.niveis ?? {};
  pessoasDaLista = new Map(pessoas.map((p) => [p.perfilId, p]));
  unidadeDaLista = unidade; listaCarregando = false;
  const opcoes = (lista, mantida) => `<option value="">— escolha a pessoa —</option>` + lista.map((p) => `<option value="${esc(p.perfilId)}"${p.perfilId === mantida && antes.unidade === unidade ? " selected" : ""}>${esc(p.nome)}</option>`).join("");
  $("#pessoas").innerHTML = pessoas.length ? `<ul class="mini">${pessoas.map((p) => `<li>${esc(p.nome)} — <strong>${esc(nomeNivel[p.nivel] ?? p.nivel)}</strong>${p.contaPessoal ? "" : " (conta compartilhada: não pode operar)"}${p.euMesmo ? " (você)" : ""}</li>`).join("")}</ul>` : "<p>Nenhuma pessoa com vínculo nesta unidade.</p>";
  const f = $("#form-acesso");
  f.hidden = !pessoas.length;
  f.querySelector('select[name="perfil"]').innerHTML = opcoes(pessoas.filter((p) => p.contaPessoal && !p.euMesmo), antes.acesso);
  const fa = $("#form-aditivo");
  fa.hidden = !pessoas.length;
  fa.querySelector('select[name="perfil"]').innerHTML = opcoes(pessoas.filter((p) => p.contaPessoal && !p.euMesmo && p.nivel !== "NENHUM"), antes.aditivo);
}

$("#un-acessos").addEventListener("change", carregarPessoas);
$("#form-inicial").addEventListener("submit", async (e) => {
  e.preventDefault();
  const f = e.currentTarget;
  const saida = f.querySelector(".resultado-acao");
  saida.textContent = "Enviando…";
  const r = await enviar("/api/fv2/administracao/administrador-corporativo-inicial", { justificativa: new FormData(f).get("justificativa") });
  saida.textContent = r.ok ? "Você agora é administrador financeiro desta empresa." : (r.motivo === "SEM_PROVA_DE_SEGUNDO_FATOR" || /segundo fator|autenticador/i.test(r.mensagem ?? "") ? "Entre de novo com o código do autenticador (TOTP) e repita." : mensagem(r));
  if (r.ok) carregar();
});
$("#form-lib").addEventListener("submit", async (e) => {
  e.preventDefault();
  const f = e.currentTarget;
  const saida = f.querySelector(".resultado-acao");
  const unidades = [...f.querySelectorAll('input[name="unidade"]:checked')].map((x) => x.value);
  if (!unidades.length) { saida.textContent = "Marque ao menos uma unidade."; return; }
  const ativa = e.submitter?.dataset.ativa === "true";
  const corpo = { unidades, ativa, justificativa: new FormData(f).get("justificativa") };
  if (e.submitter?.dataset.escrita === "false") corpo.escrita = false;
  saida.textContent = "Enviando…";
  const r = await enviar("/api/fv2/corporativo/liberacao", corpo);
  saida.textContent = r.ok ? `${r.dados.unidadesAlteradas} unidade(s) atualizada(s).` : mensagem(r);
  if (r.ok) carregar();
});
$("#form-acesso").addEventListener("submit", async (e) => {
  e.preventDefault();
  const f = e.currentTarget;
  const saida = f.querySelector(".resultado-acao");
  const d = Object.fromEntries(new FormData(f));
  const sel = selecaoValida(f, saida); if (!sel) return;
  const depois = niveisDaLista[d.nivel] ?? [];
  if (!confirmar(sel.p, depois, f.querySelector('select[name="nivel"]').selectedOptions[0].textContent)) { saida.textContent = "Cancelado. Nada foi gravado."; return; }
  saida.textContent = "Enviando…";
  const r = await enviar("/api/fv2/corporativo/acessos", { unidade: $("#un-acessos").value, perfil: sel.perfilId, nivel: d.nivel, justificativa: d.justificativa, estadoEsperado: sel.p.estado });
  if (!r.ok) { saida.textContent = mensagem(r); return; }
  if (r.dados?.beneficiario?.perfilId !== sel.perfilId) { saida.textContent = "ATENÇÃO: o servidor aplicou em outra pessoa. Confira na lista e reverta."; carregarPessoas(); return; }
  await carregarPessoas();
  const p2 = pessoasDaLista.get(sel.perfilId);
  saida.textContent = p2 && p2.acoes.length === depois.length ? `Verificado: ${sel.p.nome} agora tem ${p2.acoes.length} ações nesta unidade.` : "Salvo, mas a verificação não confere: recarregue e confira.";
});
$("#form-aditivo").addEventListener("submit", async (e) => {
  e.preventDefault();
  const f = e.currentTarget;
  const saida = f.querySelector(".resultado-acao");
  const acoes = [...f.querySelectorAll('input[name="acao"]:checked')].map((x) => x.value);
  if (!acoes.length) { saida.textContent = "Marque ao menos uma ação."; return; }
  const d = Object.fromEntries(new FormData(f));
  const sel = selecaoValida(f, saida); if (!sel) return;
  if (!confirmar(sel.p, [...new Set([...sel.p.acoes, ...acoes])], "Somar ações específicas")) { saida.textContent = "Cancelado. Nada foi gravado."; return; }
  saida.textContent = "Enviando…";
  const r = await enviar("/api/fv2/corporativo/acessos-adicionais", { unidade: $("#un-acessos").value, perfil: sel.perfilId, acoes, justificativa: d.justificativa, estadoEsperado: sel.p.estado });
  if (!r.ok) { saida.textContent = mensagem(r); return; }
  if (r.dados?.beneficiario?.perfilId !== sel.perfilId) { saida.textContent = "ATENÇÃO: o servidor aplicou em outra pessoa. Confira na lista e reverta."; carregarPessoas(); return; }
  await carregarPessoas();
  saida.textContent = r.dados.semMudanca ? "A pessoa já tinha essas ações: nada mudou." : `Verificado: ${sel.p.nome} recebeu ${(r.dados.adicionadas ?? []).length} ação(ões). Valem na próxima operação da pessoa.`;
});
$("#form-adm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const f = e.currentTarget;
  const saida = f.querySelector(".resultado-acao");
  const d = Object.fromEntries(new FormData(f));
  saida.textContent = "Enviando…";
  const r = await enviar("/api/fv2/corporativo/administradores", { conta: d.conta, ativo: true, justificativa: d.justificativa });
  saida.textContent = r.ok ? "Administrador financeiro adicionado." : mensagem(r);
  if (r.ok) carregar();
});
$("#form-mova").addEventListener("submit", async (e) => {
  e.preventDefault();
  const f = e.currentTarget;
  const saida = f.querySelector(".resultado-acao");
  const d = new FormData(f);
  const acao = e.submitter?.dataset.acao === "REVOGAR" ? "REVOGAR" : "CONCEDER";
  saida.textContent = "Enviando…";
  const r = await enviar("/api/fv2/corporativo/mova-operacional", { unidade: d.get("unidade"), acao, juros: d.get("juros") === "on", justificativa: d.get("justificativa") });
  saida.textContent = r.ok ? (acao === "REVOGAR" ? "MOVA revogado nesta unidade." : "MOVA autorizado nesta unidade.") : mensagem(r);
});
carregar();
