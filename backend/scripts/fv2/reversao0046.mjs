// REVERSÃO da 0046 (configuração de VR/VT) — para ensaios em PostgreSQL ISOLADO e base do kit de produção (só com autorização).
// Recusa se houver registro gravado; remove a tabela e devolve EXATAMENTE o fv2_tabela_do_tipo da 0045. Não toca em outro dado.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { PASTA_DE_MIGRACOES, textoAplicado } from "./ambiente.mjs";

const ler = (prefixo) => {
  const nome = readdirSync(PASTA_DE_MIGRACOES).find((n) => n.startsWith(prefixo));
  if (!nome) throw new Error(`migração ${prefixo} não encontrada`);
  return readFileSync(join(PASTA_DE_MIGRACOES, nome), "utf8").replaceAll(String.fromCharCode(13, 10), String.fromCharCode(10));
};
const trecho = (texto, inicio, fim) => {
  const i = texto.indexOf(inicio);
  if (i < 0) throw new Error(`trecho não encontrado: ${inicio}`);
  const j = texto.indexOf(fim, i);
  if (j < 0) throw new Error(`fim do trecho não encontrado: ${fim}`);
  return texto.slice(i, j + fim.length);
};

export function reversaoDa0046() {
  const tabelaDoTipo = textoAplicado(trecho(ler("0045_"), "create or replace function fv2_tabela_do_tipo(", "\n$$;"));
  return `-- REVERSÃO da 0046 (gerada; não editar à mão).
set local search_path = financeiro_v2, pg_catalog, public;
do $$ begin
  if exists (select 1 from fv2_config_beneficio) then
    raise exception '0046 reversão: há registros em fv2_config_beneficio — nada foi feito';
  end if;
end $$;
drop table fv2_config_beneficio;
grant fv2_guardiao to current_user;
grant create on schema financeiro_v2 to fv2_guardiao;
${tabelaDoTipo}
revoke create on schema financeiro_v2 from fv2_guardiao;
revoke fv2_guardiao from current_user;
delete from fv2_migracao where nome like '0046\\_%';
do $$ begin
  if exists (select 1 from pg_proc where pronamespace = 'financeiro_v2'::regnamespace and prosrc ~ 'fv2_config_beneficio') then
    raise exception '0046 reversão: ainda há referência a fv2_config_beneficio — nada foi feito';
  end if;
end $$;
`;
}
