// AvanteOne SIMULADO — só para a prévia local e as capturas. Dados 100% FICTÍCIOS, ambiente "demonstracao-ficticia".
// Liga o ponto NESTE processo (variáveis só em memória) e troca o `fetch` global por um respondedor local: o endereço do ambiente
// fictício responde daqui; QUALQUER outro destino externo é recusado (nenhuma requisição sai do computador, nenhum token real existe).
// Responde só os endpoints documentados que o adaptador usa (company, employees, time-records, schedules, month-register).
export const AMBIENTE_FICTICIO = "demonstracao-ficticia";
export const BASE_FICTICIA = `https://${AMBIENTE_FICTICIO}.avanteone.com`;

const EMPRESA = { id: 9001, name: "Empresa Demonstração (fictícia)", cnpj: "00.000.000/0001-91", timezone: "America/Fortaleza",
  units: [{ id: 1, name: "Loja Centro (fictícia)", cnpj: null, disabled: false }, { id: 2, name: "Loja Shopping (fictícia)", cnpj: null, disabled: false }] };
// Mesmos nomes do cenário (correspondência por nome = PROVÁVEL, nunca automática) + uma conta técnica e uma pessoa só do ponto.
const FUNCIONARIOS = [
  ["Ana Ribeiro (fictícia)", 1], ["Bruno Matos (fictício)", 1], ["Carla Nunes (fictícia)", 1], ["Diego Prado (fictício)", 1], ["Elisa Moura (fictícia)", 1],
  ["Fábio Lima (fictício)", 2], ["Gabriela Sá (fictícia)", 2], ["Heitor Alves (fictício)", 2], ["Quiosque autoatendimento (conta técnica fictícia)", 2], ["Lucas Vieira (fictício, só no ponto)", 2],
].map(([name, u], k) => ({ id: 101 + k, name, registration_number: `D-${String(101 + k).padStart(4, "0")}`, is_active: true, sector: { id: 1, name: "Operação" }, unit: { id: u, name: EMPRESA.units[u - 1].name }, contracts: [] }));

const json = (corpo, status = 200) => new Response(JSON.stringify(corpo), { status, headers: { "content-type": "application/json" } });
const pag = (results) => ({ count: results.length, next: null, previous: null, results });
const diasEntre = (ini, fim) => { const out = []; for (let d = new Date(`${ini}T12:00:00Z`); d <= new Date(`${fim}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + 1)) out.push(d.toISOString().slice(0, 10)); return out; };
// Só OUTUBRO tem marcações e escalas no ponto fictício: o mês de novembro do cenário (base das capturas) não muda.
const doHistorico = (dia) => dia >= "2026-10-01" && dia <= "2026-10-31";
const util = (dia) => ![0, 6].includes(new Date(`${dia}T12:00:00Z`).getUTCDay());

function marcacoes(empId, ini, fim) {
  const out = [];
  for (const dia of diasEntre(ini, fim).filter((d) => doHistorico(d) && util(d))) {
    // 08:00 · 12:00 · 13:00 · 16:20 locais (UTC−3); no dia 15 a saída foi ajustada no ponto (original guardado).
    [["11:00", "11:00"], ["15:00", "15:00"], ["16:00", "16:00"], ["19:20", dia.endsWith("-15") ? "19:05" : "19:20"]].forEach(([efetivo, original], k) => out.push({
      id: Number(`${empId}${dia.replaceAll("-", "").slice(4)}${k}`), employee_id: empId, unit_id: 1, original_at: `${dia}T${original}:00Z`, effective_at: `${dia}T${efetivo}:00Z`,
      is_adjusted: efetivo !== original, timezone: "America/Fortaleza", source: "REP-P fictício", status: "confirmed", is_valid: true, is_disabled: dia.endsWith("-20") && k === 3 }));
  }
  return out;
}
const escalas = (empId, ini, fim) => diasEntre(ini, fim).filter(doHistorico).map((dia) => ({ employee_id: empId, date: dia, timezone: "America/Fortaleza", type: util(dia) ? "WORK" : "DAY_OFF",
  scale_id: 7, scale_source: "Escala 5x2 fictícia", intervals: util(dia) ? [{ start: "08:00", end: "12:00" }, { start: "13:00", end: "16:20" }] : [], breaks: [], work_interval_seconds: util(dia) ? 26400 : 0, counts_breaks: false, planned_seconds: util(dia) ? 26400 : 0 }));

function mesDoFornecedor(empId, ano, mes) {
  const f = FUNCIONARIOS.find((x) => x.id === Number(empId));
  if (!f) return json({ detail: "Funcionário não encontrado (simulado)." }, 404);
  const fim = new Date(Date.UTC(ano, mes, 0)).getUTCDate();
  const iso = (d) => `${ano}-${String(mes).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  return json({ employee: { id: f.id, name: f.name }, period: { year: ano, month: mes, start: iso(1), end: iso(fim) }, report_calculate_night_hours: true,
    schedule_items: [{ code: "E1", label: "Escala 5x2 fictícia" }], reason_items: [],
    rows: Array.from({ length: fim }, (_, i) => ({ date: iso(i + 1), schedule_code: "E1", entry: "08:00", interval: "12:00-13:00", exit: "16:20", delay_absence: i === 5 ? "00:18" : null, extra: i % 7 === 2 ? "01:30" : null, extra_holiday: null })),
    totals: { worked_total: "176:20", extra_50_total: "10:00", net_extra_50_total: "09:42", balance_total: "09:42", delays_total: "00:18", absences_total: "00:00", night_worked_total: "00:00" } });
}

function responder(u) {
  const q = u.searchParams; const c = u.pathname.replace(/\/+$/, "/");
  if (c === "/api/rh/integrations/v1/company/") return json(EMPRESA);
  if (c === "/api/rh/integrations/v1/employees/") return json(pag(FUNCIONARIOS.filter((f) => String(f.unit.id) === q.get("unit_id"))));
  if (c === "/api/rh/integrations/v1/time-records/") return json(pag(marcacoes(Number(q.get("employee_id")), q.get("start_date"), q.get("end_date"))));
  if (c === "/api/rh/integrations/v1/schedules/") return json(pag(escalas(Number(q.get("employee_id")), q.get("start_date"), q.get("end_date"))));
  if (c === "/api/rh/reports/month-register/") return mesDoFornecedor(q.get("employee_id"), Number(q.get("year")), Number(q.get("month")));
  return json({ detail: "Endpoint fora da simulação." }, 404);
}

/** Liga o ponto fictício NESTE processo. Chame antes de iniciar a plataforma simulada. */
export function ligarAvanteOneSimulado() {
  process.env.FV2_PONTO_HABILITADO = "1";
  process.env.FV2_AVANTEONE_AMBIENTES = `${AMBIENTE_FICTICIO}=${BASE_FICTICIA}`;
  process.env.FV2_AVANTEONE_TOKEN_DEMONSTRACAO_FICTICIA = "simulado-sem-valor-real"; // não é credencial: o respondedor local ignora
  const original = globalThis.fetch;
  globalThis.fetch = async (alvo, init) => {
    const u = alvo instanceof URL ? alvo : new URL(typeof alvo === "string" ? alvo : alvo.url);
    if (u.origin === BASE_FICTICIA) return responder(u);
    if (u.hostname === "127.0.0.1" || u.hostname === "localhost") return original(alvo, init);
    throw new Error(`Prévia local: requisição externa bloqueada (${u.hostname}).`);
  };
}
