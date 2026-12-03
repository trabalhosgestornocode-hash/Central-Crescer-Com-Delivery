// REVERSÃO da 0038 (caixa físico: envelopes e cofre) — para ensaios em PostgreSQL ISOLADO e, se um dia aplicada, para revisão
// antes de qualquer uso em produção (exige autorização). Restaura EXATAMENTE o que a 0037 deixou: o catálogo de ações vem do
// texto da 0037 e fv2_tabela_do_tipo do texto da 0034 (última definição antes da 0038). Recusa se houver dado nas tabelas novas
// ou concessão com a ação nova: nunca apaga dado financeiro.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { PASTA_DE_MIGRACOES } from "./ambiente.mjs";

const ler = (prefixo) => {
  const nome = readdirSync(PASTA_DE_MIGRACOES).find((n) => n.startsWith(prefixo));
  if (!nome) throw new Error(`migração ${prefixo} não encontrada`);
  return readFileSync(join(PASTA_DE_MIGRACOES, nome), "utf8").replaceAll(String.fromCharCode(13, 10), String.fromCharCode(10));
};
const trecho = (texto, inicio, fim) => {
  const i = texto.indexOf(inicio);
  if (i < 0) throw new Error(`trecho não encontrado: ${inicio}`);
  const j = texto.indexOf(fim, i);
  return texto.slice(i, j + fim.length);
};

export function reversaoDa0038() {
  const m37 = ler("0037_");
  const m34 = ler("0034_");
  const restricao = trecho(m37, "alter table fv2_concessao add constraint fv2_concessao_acoes_lista", "::jsonb);");
  const funcao = trecho(m34, "create or replace function fv2_tabela_do_tipo(", "\n$$;");
  return `-- REVERSÃO da 0038 (gerada; não editar à mão).
set local search_path = financeiro_v2;
do $$ begin
  if exists (select 1 from fv2_envelope_caixa) or exists (select 1 from fv2_movimento_cofre) or exists (select 1 from fv2_sangria_caixa) then
    raise exception '0038 reversão: há envelopes ou movimentos do cofre gravados — nada foi feito';
  end if;
  if exists (select 1 from fv2_concessao where acoes ? 'financeiro_v2.conferir_caixa_fisico') then
    raise exception '0038 reversão: há concessão com financeiro_v2.conferir_caixa_fisico — revogue antes; nada foi feito';
  end if;
end $$;
drop table fv2_sangria_caixa;
drop function fv2_sangria_caixa_imutavel();
drop table fv2_movimento_cofre;
drop table fv2_envelope_caixa;
drop function fv2_envelope_caixa_conferencia();
drop function fv2_movimento_cofre_imutavel();
${funcao}
alter table fv2_concessao drop constraint fv2_concessao_acoes_lista;
${restricao}
delete from fv2_migracao where nome like '0038\_%';
`;
}
