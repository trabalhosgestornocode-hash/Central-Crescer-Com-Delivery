// Formulário INTERNO de aplicação. As perguntas vêm do servidor (fonte única, idênticas ao formulário oficial).
// As respostas ficam SÓ em memória enquanto a página está aberta (nada em localStorage/sessionStorage/cookie).
// Envio: chave de idempotência por preenchimento, assinatura de abertura do servidor, campo isca, um envio por vez.
const raiz = document.querySelector("#apl-app");
const estado = { def: null, respostas: {}, etapa: 0, erros: {}, enviando: false, iniciou: false, chave: (crypto.randomUUID?.() ?? `${Date.now()}-${Math.random()}`), consentimento: false };
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const params = new URLSearchParams(location.search);
const origem = Object.fromEntries(["utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term"].map((k) => [k, params.get(k)]).filter(([, v]) => v));
if (document.referrer) { try { if (new URL(document.referrer).origin !== location.origin) origem.referencia = document.referrer; } catch { /* ignora */ } }
origem.pagina = "/aplicacao";

function evento(nome) {
  try { fetch("/api/publico/site/eventos", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ evento: nome, origem: origem.utm_source }), keepalive: true }); } catch { /* ignora */ }
}

// ---------------------------------------------------------------------------
// Máscaras e validação no navegador (o servidor valida tudo de novo)
// ---------------------------------------------------------------------------
const so = (s) => String(s ?? "").replace(/\D/g, "");
function mascaraTelefone(v) {
  const d = so(v).slice(0, 11);
  if (d.length <= 2) return d ? `(${d}` : "";
  if (d.length <= 6) return `(${d.slice(0, 2)}) ${d.slice(2)}`;
  if (d.length <= 10) return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`;
  return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
}
function mascaraMoeda(v) {
  const d = so(v).replace(/^0+(?=\d)/, "").slice(0, 11);
  if (!d) return "";
  const c = d.padStart(3, "0");
  return `R$ ${Number(c.slice(0, -2)).toLocaleString("pt-BR")},${c.slice(-2)}`;
}
function validar(p, v) {
  const s = typeof v === "string" ? v.trim() : v;
  if (s == null || s === "") return "Esta pergunta é obrigatória.";
  if (p.tipo === "email" && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(s)) return "Confira o e-mail (ex.: nome@empresa.com.br).";
  if (p.tipo === "telefone" && !/^[1-9]{2}9?\d{8}$/.test(so(s).replace(/^55(?=\d{10,11}$)/, ""))) return "Informe DDD + número, por exemplo (86) 98877-6655.";
  if (p.tipo === "inteiro") { if (!/^\d{1,5}$/.test(s)) return "Informe um número."; if (Number(s) < p.min || Number(s) > p.maxValor) return `Informe um número entre ${p.min} e ${p.maxValor}.`; }
  if (p.tipo === "moeda" && !/^R\$ [\d.]+,\d{2}$/.test(s)) return "Informe o valor em reais.";
  if (p.tipo === "escolha" && !p.opcoes.includes(s)) return "Escolha uma das opções.";
  if (p.max && String(s).length > p.max) return `Até ${p.max} caracteres.`;
  if (/<\s*[a-zA-Z!\/?]/.test(String(s))) return "Use texto simples.";
  if (p.id === "qtdComDelivery" && estado.respostas.qtdRestaurantes && Number(s) > Number(estado.respostas.qtdRestaurantes)) return "Não pode ser maior que o total de restaurantes.";
  return null;
}

// ---------------------------------------------------------------------------
// Telas
// ---------------------------------------------------------------------------
const etapas = () => [...estado.def.etapas, { id: "revisao", titulo: "Revisão e envio", descricao: "Confira antes de enviar." }];
const perguntasDa = (id) => estado.def.perguntas.filter((p) => p.etapa === id);

function progresso() {
  const lista = etapas();
  return `<nav class="apl-progresso" aria-label="Etapas do formulário"><p class="apl-passo">Etapa ${estado.etapa + 1} de ${lista.length}</p>
    <div class="apl-barra" aria-hidden="true"><span style="--p:${((estado.etapa + 1) / lista.length) * 100}%"></span></div>
    <ol>${lista.map((e, i) => `<li class="${i < estado.etapa ? "feita" : i === estado.etapa ? "atual" : ""}"${i === estado.etapa ? ' aria-current="step"' : ""}><button type="button" data-ir="${i}" ${i > estado.etapa ? "disabled" : ""}>${esc(e.titulo)}</button></li>`).join("")}</ol></nav>`;
}

function campo(p) {
  const v = estado.respostas[p.id] ?? "";
  const erro = estado.erros[p.id];
  const idErro = `erro-${p.id}`, desc = [p.exemplo ? `ex-${p.id}` : null, erro ? idErro : null].filter(Boolean).join(" ");
  const extra = `${desc ? ` aria-describedby="${desc}"` : ""}${erro ? ' aria-invalid="true"' : ""} required`;
  const rotulo = `<span class="apl-rotulo">${esc(p.rotulo)}</span>${p.exemplo ? `<span class="apl-exemplo" id="ex-${p.id}">Exemplo: ${esc(p.exemplo)}</span>` : ""}`;
  const msg = erro ? `<span class="apl-erro" id="${idErro}" role="alert">${esc(erro)}</span>` : "";
  if (p.tipo === "escolha") {
    return `<fieldset class="apl-campo apl-escolha${erro ? " invalido" : ""}"${erro ? ` aria-describedby="${idErro}"` : ""}><legend>${rotulo}</legend>
      ${p.opcoes.map((o, i) => `<label class="apl-opcao"><input type="radio" name="${p.id}" value="${esc(o)}"${v === o ? " checked" : ""} required /><span>${esc(o)}</span></label>`).join("")}${msg}</fieldset>`;
  }
  const tipos = { email: 'type="email" autocomplete="email" inputmode="email"', telefone: 'type="tel" autocomplete="tel" inputmode="tel"', inteiro: 'type="text" inputmode="numeric" pattern="[0-9]*"', moeda: 'type="text" inputmode="numeric"', texto: 'type="text"', instagram: 'type="text" autocapitalize="off" spellcheck="false"' };
  const auto = { nome: ' autocomplete="name"', restaurante: ' autocomplete="organization"', endereco: ' autocomplete="street-address"' }[p.id] ?? "";
  const ctrl = p.tipo === "paragrafo"
    ? `<textarea id="c-${p.id}" name="${p.id}" rows="${p.max > 400 ? 5 : 3}" maxlength="${p.max}"${auto}${extra}>${esc(v)}</textarea>`
    : `<input id="c-${p.id}" name="${p.id}" ${tipos[p.tipo] ?? 'type="text"'}${p.max ? ` maxlength="${p.max}"` : ""}${auto} value="${esc(v)}"${extra} />`;
  return `<label class="apl-campo${erro ? " invalido" : ""}" for="c-${p.id}">${rotulo}${ctrl}${msg}</label>`;
}

function telaEtapa() {
  const e = etapas()[estado.etapa];
  if (e.id === "revisao") return telaRevisao();
  return `${progresso()}<form class="apl-form" novalidate data-form-etapa>
    <h2 class="apl-etapa-titulo" tabindex="-1">${esc(e.titulo)}</h2><p class="apl-etapa-desc">${esc(e.descricao)}</p>
    ${perguntasDa(e.id).map(campo).join("")}
    <div class="apl-isca" aria-hidden="true"><label>Não preencha este campo<input type="text" name="website" tabindex="-1" autocomplete="off" /></label></div>
    <div class="apl-acoes">${estado.etapa > 0 ? '<button type="button" class="btn-sec" data-voltar>Voltar</button>' : "<span></span>"}<button type="submit" class="btn-brilho">${estado.etapa === estado.def.etapas.length - 1 ? "Revisar respostas" : "Continuar"}</button></div></form>`;
}

function telaRevisao() {
  const blocos = estado.def.etapas.map((e, i) => `<section class="apl-rev"><div class="apl-rev-topo"><h3>${esc(e.titulo)}</h3><button type="button" class="apl-editar" data-ir="${i}">Editar<span class="so-leitor"> ${esc(e.titulo)}</span></button></div>
    <dl>${perguntasDa(e.id).map((p) => `<div><dt>${esc(p.rotulo)}</dt><dd>${esc(estado.respostas[p.id])}</dd></div>`).join("")}</dl></section>`).join("");
  return `${progresso()}<form class="apl-form" novalidate data-form-envio>
    <h2 class="apl-etapa-titulo" tabindex="-1">Revisão e envio</h2><p class="apl-etapa-desc">Confira as respostas. Você pode voltar a qualquer etapa.</p>
    ${blocos}
    <div class="apl-aviso"><h3>Como usamos estes dados</h3>
      <p>As respostas são usadas pela equipe da Crescer com Delivery para avaliar o momento do seu delivery e entrar em contato pelo WhatsApp ou e-mail informados. Elas não criam conta na plataforma, não são publicadas e não vão para ferramentas de análise de público. Os valores de faturamento ficam restritos à equipe comercial.</p>
      <!-- política definitiva: validar institucionalmente antes da publicação -->
      <p class="apl-aviso-pendente" data-so-previa>Texto provisório: a política de privacidade definitiva e as bases de tratamento ainda serão validadas pela Crescer.</p>
      <label class="apl-consentimento${estado.erros._consentimento ? " invalido" : ""}"><input type="checkbox" name="consentimento"${estado.consentimento ? " checked" : ""} required /><span>Li e concordo com o uso das minhas respostas descrito acima.</span></label>
      ${estado.erros._consentimento ? `<span class="apl-erro" role="alert">${esc(estado.erros._consentimento)}</span>` : ""}
    </div>
    <div class="apl-isca" aria-hidden="true"><label>Não preencha este campo<input type="text" name="website" tabindex="-1" autocomplete="off" /></label></div>
    ${estado.erros._envio ? `<p class="apl-erro apl-erro--geral" role="alert">${esc(estado.erros._envio)}</p>` : ""}
    <div class="apl-acoes"><button type="button" class="btn-sec" data-voltar>Voltar</button><button type="submit" class="btn-brilho" ${estado.enviando ? "disabled aria-busy=\"true\"" : ""}>${estado.enviando ? "Enviando…" : "Enviar aplicação"}</button></div></form>`;
}

function telaConcluida(r) {
  raiz.innerHTML = `<section class="apl-ok" tabindex="-1"><span class="apl-ok-luz" aria-hidden="true"></span>
    <h2>${r.duplicada ? "Já recebemos a aplicação deste restaurante" : "Aplicação recebida"}</h2>
    <p>${r.duplicada ? "Encontramos uma aplicação recente para este mesmo restaurante e WhatsApp. Não é preciso enviar de novo: a equipe já tem as suas respostas." : "Obrigado. A equipe vai analisar o momento do seu delivery e falar com você pelo WhatsApp informado."}</p>
    ${r.protocolo ? `<p class="apl-protocolo">Protocolo <strong>${esc(r.protocolo)}</strong></p>` : ""}
    <p class="apl-dica">Tem outro restaurante? Envie uma nova aplicação para ele: 1 formulário = 1 restaurante.</p>
    <div class="apl-acoes"><a class="btn-sec" href="/?site">Voltar ao site</a><a class="btn-brilho" href="/aplicacao">Nova aplicação</a></div></section>`;
  raiz.querySelector(".apl-ok").focus();
}

function render({ focar = true } = {}) {
  raiz.innerHTML = telaEtapa();
  if (!focar) return;
  const primeiroErro = raiz.querySelector('[aria-invalid="true"], .invalido input');
  (primeiroErro ?? raiz.querySelector(".apl-etapa-titulo"))?.focus();
}

// ---------------------------------------------------------------------------
// Eventos
// ---------------------------------------------------------------------------
function lerEtapa(form) {
  for (const p of perguntasDa(etapas()[estado.etapa].id)) {
    if (p.tipo === "escolha") estado.respostas[p.id] = form.querySelector(`input[name="${p.id}"]:checked`)?.value ?? "";
    else estado.respostas[p.id] = form.elements[p.id]?.value ?? "";
  }
}
function validarEtapa() {
  estado.erros = {};
  for (const p of perguntasDa(etapas()[estado.etapa].id)) { const e = validar(p, estado.respostas[p.id]); if (e) estado.erros[p.id] = e; }
  return !Object.keys(estado.erros).length;
}

raiz.addEventListener("input", (e) => {
  const el = e.target;
  if (!estado.iniciou) { estado.iniciou = true; evento("inicio_formulario"); }
  const p = estado.def?.perguntas.find((x) => x.id === el.name);
  if (!p) return;
  if (p.tipo === "telefone") el.value = mascaraTelefone(el.value);
  if (p.tipo === "moeda") el.value = mascaraMoeda(el.value);
  if (p.tipo === "inteiro") el.value = so(el.value).slice(0, 5);
});
raiz.addEventListener("focusout", (e) => {
  const el = e.target;
  const p = estado.def?.perguntas.find((x) => x.id === el.name);
  if (!p || p.tipo === "escolha" || !el.value) return;
  const erro = validar(p, el.value);
  const label = el.closest(".apl-campo");
  label?.classList.toggle("invalido", !!erro);
  el.toggleAttribute("aria-invalid", !!erro);
  let msg = label?.querySelector(".apl-erro");
  if (erro && !msg) { msg = document.createElement("span"); msg.className = "apl-erro"; msg.id = `erro-${p.id}`; msg.setAttribute("role", "alert"); label.appendChild(msg); el.setAttribute("aria-describedby", [el.getAttribute("aria-describedby"), msg.id].filter(Boolean).join(" ")); }
  if (msg) msg.textContent = erro ?? "";
});
raiz.addEventListener("click", (e) => {
  const ir = e.target.closest("[data-ir]");
  if (ir && !ir.disabled) { const form = raiz.querySelector("[data-form-etapa]"); if (form) lerEtapa(form); estado.erros = {}; estado.etapa = Number(ir.dataset.ir); render(); return; }
  if (e.target.closest("[data-voltar]")) { const form = raiz.querySelector("[data-form-etapa]"); if (form) lerEtapa(form); estado.consentimento = !!raiz.querySelector('input[name="consentimento"]')?.checked; estado.erros = {}; estado.etapa -= 1; render(); }
});
raiz.addEventListener("submit", async (e) => {
  e.preventDefault();
  const form = e.target;
  if (form.matches("[data-form-etapa]")) {
    lerEtapa(form);
    if (!validarEtapa()) { render(); return; }
    estado.etapa += 1; render(); return;
  }
  if (estado.enviando) return;
  estado.consentimento = !!form.elements.consentimento?.checked;
  estado.erros = {};
  if (!estado.consentimento) { estado.erros._consentimento = "Confirme que leu como usamos os dados para enviar."; render(); return; }
  estado.enviando = true; render({ focar: false });
  try {
    const r = await fetch("/api/publico/site/inscricoes", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ abertura: estado.def.abertura, chaveIdempotencia: estado.chave, respostas: estado.respostas, consentimento: { aceito: true, versao: estado.def.avisoVersao }, origem, website: form.elements.website?.value ?? "" }),
    });
    const j = await r.json().catch(() => ({}));
    if (r.ok) { telaConcluida(j.data); return; }
    estado.enviando = false;
    const erros = j?.details?.erros;
    if (r.status === 400 && erros) {
      const primeira = estado.def.perguntas.find((p) => erros[p.id]);
      estado.etapa = estado.def.etapas.findIndex((x) => x.id === primeira.etapa);
      estado.erros = erros; render(); return;
    }
    estado.erros._envio = r.status === 429 ? "Muitas tentativas a partir desta conexão. Aguarde alguns minutos e tente de novo." : (j?.error || "Não foi possível enviar agora. Suas respostas continuam aqui: tente de novo.");
    render();
  } catch {
    estado.enviando = false;
    estado.erros._envio = "Sem conexão com o servidor. Suas respostas continuam aqui: verifique a internet e tente de novo.";
    render();
  }
});

(async () => {
  try {
    const r = await fetch("/api/publico/site/formulario", { headers: { Accept: "application/json" } });
    if (!r.ok) throw new Error();
    estado.def = (await r.json()).data;
    render({ focar: false });
  } catch {
    raiz.innerHTML = `<p class="apl-erro apl-erro--geral" role="alert">O formulário não está disponível agora. Use o <a href="https://docs.google.com/forms/d/e/1FAIpQLSfw73v9xzh8ERnMbCEthBYavyA3IdZVAuycD6k2TCMUZ99dSg/viewform">formulário oficial</a>.</p>`;
  }
})();
