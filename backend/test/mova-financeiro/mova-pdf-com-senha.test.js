// MOVA — PDF protegido por senha (fatura com a senha na legenda). Dados SINTÉTICOS: o PDF é montado aqui, criptografado com o
// manipulador padrão (RC4 40 bits, R2), sem nenhum arquivo real.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { RESULTADO_PDF, abrirPdfProtegido, pdfCriptografado, senhasDaLegenda } from "../../src/modules/mova-financeiro/ia/pdfProtegido.js";
import { ErroDeIa, criarExtratorAnthropic } from "../../src/modules/mova-financeiro/ia/provedorAnthropic.js";
import { respostaDaFalhaDeLeitura } from "../../src/modules/mova-financeiro/aplicacao/motor.js";

const PAD = Buffer.from("28BF4E5E4E758A4164004E56FFFA01082E2E00B6D0683E802F0CA9FE6453697A", "hex");
const md5 = (...b) => createHash("md5").update(Buffer.concat(b)).digest();
const rc4 = (chave, dados) => {
  const s = [...Array(256).keys()];
  for (let i = 0, j = 0; i < 256; i++) { j = (j + s[i] + chave[i % chave.length]) & 255; [s[i], s[j]] = [s[j], s[i]]; }
  const saida = Buffer.alloc(dados.length);
  for (let k = 0, i = 0, j = 0; k < dados.length; k++) { i = (i + 1) & 255; j = (j + s[i]) & 255; [s[i], s[j]] = [s[j], s[i]]; saida[k] = dados[k] ^ s[(s[i] + s[j]) & 255]; }
  return saida;
};
const preencher = (senha) => Buffer.concat([Buffer.from(senha, "latin1"), PAD]).subarray(0, 32);

/** PDF de uma página com o texto dado; `senha` = senha de usuário (null ⇒ PDF comum, sem criptografia). */
function pdfSintetico(texto, senha = null, dono = "dono-sintetico") {
  const id = Buffer.from("0123456789abcdef0123456789abcdef", "hex");
  const P = -44;
  const pBytes = Buffer.alloc(4); pBytes.writeInt32LE(P);
  let chave = null, O = null, U = null;
  if (senha !== null) {
    O = rc4(md5(preencher(dono)).subarray(0, 5), preencher(senha));
    chave = md5(preencher(senha), O, pBytes, id).subarray(0, 5);
    U = rc4(chave, PAD);
  }
  const cifrar = (num, dados) => {
    if (!chave) return dados;
    const sal = Buffer.from([num & 255, (num >> 8) & 255, (num >> 16) & 255, 0, 0]);
    return rc4(md5(chave, sal).subarray(0, 10), dados);
  };
  const conteudo = cifrar(4, Buffer.from(`BT /F1 12 Tf 72 720 Td (${texto}) Tj ET`, "latin1"));
  const objetos = [
    Buffer.from("<< /Type /Catalog /Pages 2 0 R >>"),
    Buffer.from("<< /Type /Pages /Kids [3 0 R] /Count 1 >>"),
    Buffer.from("<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>"),
    Buffer.concat([Buffer.from(`<< /Length ${conteudo.length} >>\nstream\n`), conteudo, Buffer.from("\nendstream")]),
    Buffer.from("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"),
  ];
  if (chave) objetos.push(Buffer.from(`<< /Filter /Standard /V 1 /R 2 /O <${O.toString("hex")}> /U <${U.toString("hex")}> /P ${P} >>`));
  const partes = [Buffer.from("%PDF-1.4\n")];
  const offsets = [];
  let pos = partes[0].length;
  objetos.forEach((o, i) => {
    const b = Buffer.concat([Buffer.from(`${i + 1} 0 obj\n`), o, Buffer.from("\nendobj\n")]);
    offsets.push(pos); pos += b.length; partes.push(b);
  });
  const xref = `xref\n0 ${objetos.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`;
  const trailer = `trailer\n<< /Size ${objetos.length + 1} /Root 1 0 R${chave ? ` /Encrypt 6 0 R` : ""} /ID [<${id.toString("hex")}> <${id.toString("hex")}>] >>\nstartxref\n${pos}\n%%EOF\n`;
  return new Uint8Array(Buffer.concat([...partes, Buffer.from(xref + trailer)]));
}

const TEXTO = "FATURA SINTETICA Valor R$ 43,70 Vencimento 20/12/2026";

test("PS-1 senhas candidatas: primeiro a que vem depois de 'senha', depois trechos com dígito; sem duplicatas e com limite", () => {
  assert.deepEqual(senhasDaLegenda("Fatura loja alfa senha 98765").slice(0, 1), ["98765"]);
  assert.ok(senhasDaLegenda("senha: ab12cd, vence dia 20/12").includes("ab12cd"));
  assert.ok(senhasDaLegenda("a senha é 1234-5").includes("12345"), "só dígitos também é tentado");
  assert.deepEqual(senhasDaLegenda("fatura do mês"), []);
  assert.ok(senhasDaLegenda(Array.from({ length: 30 }, (_, i) => `x${i}y`).join(" ")).length <= 8);
});

test("PS-2 detecta criptografia só no PDF protegido", () => {
  assert.equal(pdfCriptografado(pdfSintetico(TEXTO)), false);
  assert.equal(pdfCriptografado(pdfSintetico(TEXTO, "98765")), true);
});

test("PS-3 abre com a senha da legenda e devolve o texto; senha errada ou ausente ⇒ resultado próprio (nunca texto)", async () => {
  const pdf = pdfSintetico(TEXTO, "98765");
  const ok = await abrirPdfProtegido(pdf, "Fatura loja alfa senha 98765");
  assert.equal(ok.resultado, RESULTADO_PDF.ABERTO);
  assert.equal(ok.comSenha, true);
  assert.match(ok.texto, /43,70/);
  assert.match(ok.texto, /20\/12\/2026/);
  assert.equal((await abrirPdfProtegido(pdf, "Fatura loja alfa senha 11111")).resultado, RESULTADO_PDF.SENHA_INVALIDA);
  assert.equal((await abrirPdfProtegido(pdf, "Fatura loja alfa")).resultado, RESULTADO_PDF.SENHA_AUSENTE);
  assert.equal((await abrirPdfProtegido(pdf, null)).resultado, RESULTADO_PDF.SENHA_AUSENTE);
});

test("PS-4 senha vazia de usuário (só senha de proprietário) abre sem legenda", async () => {
  const r = await abrirPdfProtegido(pdfSintetico(TEXTO, ""), null);
  assert.equal(r.resultado, RESULTADO_PDF.ABERTO);
  assert.equal(r.comSenha, false);
});

function extratorCom(bytes) {
  const pedidos = [];
  const cliente = { beta: { messages: { create: async (req) => { pedidos.push(req); throw Object.assign(new Error("fim do teste"), { status: 400 }); } } } };
  const extrator = criarExtratorAnthropic({ cliente, obterEvidencia: async () => bytes });
  return { extrator, pedidos };
}

test("PS-5 extrator: PDF protegido aberto vai à IA como TEXTO (sem bloco de documento); a senha não abre ⇒ PDF_COM_SENHA sem chamar a IA", async () => {
  const pdf = pdfSintetico(TEXTO, "98765");
  const a = extratorCom(pdf);
  await assert.rejects(a.extrator.extrair({ texto: "Fatura loja alfa senha 98765", tipo: "DOCUMENTO", midia: { mime: "application/pdf", referencia: "r1" } }));
  assert.equal(a.pedidos.length, 1);
  const blocos = a.pedidos[0].messages[0].content;
  assert.equal(blocos.some((b) => b.type === "document"), false);
  assert.ok(blocos.some((b) => b.type === "text" && /DOCUMENTO_PDF/.test(b.text) && /43,70/.test(b.text)));

  const b = extratorCom(pdf);
  await assert.rejects(b.extrator.extrair({ texto: "Fatura loja alfa", tipo: "DOCUMENTO", midia: { mime: "application/pdf", referencia: "r2" } }),
    (e) => e instanceof ErroDeIa && e.codigo === "PDF_COM_SENHA");
  assert.equal(b.pedidos.length, 0);

  const c = extratorCom(pdfSintetico(TEXTO));
  await assert.rejects(c.extrator.extrair({ texto: null, tipo: "DOCUMENTO", midia: { mime: "application/pdf", referencia: "r3" } }));
  assert.equal(c.pedidos[0].messages[0].content[0].type, "document", "PDF comum continua indo como documento");
});

test("PS-6 resposta ao grupo por causa: senha ⇒ pede a senha na legenda; ilegível ⇒ pede PDF sem senha ou foto", () => {
  const ev = { midia: { mime: "application/pdf" } };
  assert.match(respostaDaFalhaDeLeitura({ codigo: "PDF_COM_SENHA", motivo: "EXTRATOR_FALHOU:PDF_COM_SENHA" }, ev), /senha na legenda/);
  assert.match(respostaDaFalhaDeLeitura({ codigo: "PDF_PROTEGIDO_ILEGIVEL", motivo: "EXTRATOR_FALHOU:PDF_PROTEGIDO_ILEGIVEL" }, ev), /sem senha ou uma foto/);
});
