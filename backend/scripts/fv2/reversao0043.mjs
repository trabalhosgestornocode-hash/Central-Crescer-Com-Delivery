// REVERSÃO da 0043 (Colaboradores herda as permissões do Financeiro) — para ensaios em PostgreSQL ISOLADO e base do kit de
// produção (só com autorização). Devolve EXATAMENTE a fv2_tem_acao da 0034 e remove a função de herança. Não toca em dado:
// depois dela, o módulo volta a exigir concessão explícita das ações colaboradores_* (nenhuma concessão existente as tem).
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

export function reversaoDa0043() {
  const temAcao = textoAplicado(trecho(ler("0034_"), "create or replace function fv2_tem_acao(", "\n$$;")); // texto APLICADO (schema dedicado)
  return `-- REVERSÃO da 0043 (gerada; não editar à mão).
set local search_path = financeiro_v2, pg_catalog, public;
-- as funções são do guardião: o aplicador assume o papel só durante a reversão (como na aplicação das migrações)
grant fv2_guardiao to current_user;
grant create on schema financeiro_v2 to fv2_guardiao;
${temAcao}
drop function fv2__acoes_com_heranca(text[]);
revoke create on schema financeiro_v2 from fv2_guardiao;
revoke fv2_guardiao from current_user;
delete from fv2_migracao where nome like '0043\\_%';
do $$ begin
  if exists (select 1 from pg_proc where pronamespace = 'financeiro_v2'::regnamespace and prosrc ~ 'fv2__acoes_com_heranca') then
    raise exception '0043 reversão: ainda há referência à herança — nada foi feito';
  end if;
end $$;
`;
}
