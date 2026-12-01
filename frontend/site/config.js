// Configuração comercial da landing. Só links públicos: nenhuma credencial, preço ou condição comercial aqui.
// Mudar um valor exige deploy (não há painel ainda — Etapa F).
export const SITE = Object.freeze({
  // Formulário oficial de aplicação (Google Forms, 17 perguntas). Destino de todos os CTAs principais.
  formulario: "https://docs.google.com/forms/d/e/1FAIpQLSfw73v9xzh8ERnMbCEthBYavyA3IdZVAuycD6k2TCMUZ99dSg/viewform",
  // CTA secundário para a Hotmart: DESLIGADO até a confirmação de que a oferta continua vigente.
  // Ligado, mostra apenas um link para a página oficial — nunca preço, parcelas ou garantia.
  hotmart: Object.freeze({
    habilitado: false,
    url: "https://pay.hotmart.com/Y87625328Y",
    rotulo: "Ver a oferta na Hotmart",
  }),
});
