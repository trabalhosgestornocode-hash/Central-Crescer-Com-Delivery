// Disponibilidade COMERCIAL do produto. Fonte única: produtos.ativo + produtos.pausado (migration 179).
// Independe da situação técnica da ficha e da homologação.
export const disponibilidadeDe = (p) => (p?.ativo === false ? "inativo" : p?.pausado ? "pausado" : "ativo");
