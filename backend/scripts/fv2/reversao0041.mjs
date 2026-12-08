// REVERSÃO da 0041 (Colaboradores, fase 3 — gestão salarial) — para ensaios em PostgreSQL ISOLADO (e base de um futuro kit de produção;
// só com autorização). Devolve EXATAMENTE o que a 0040 deixou: fv2_tabela_do_tipo do texto da 0040 e a lista de tipos de regra sem
// VENCIMENTO. RECUSA (nada é feito) se houver registro nas tabelas da 0041 ou regra VENCIMENTO gravada.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { PASTA_DE_MIGRACOES } from "./ambiente.mjs";

export const TABELAS_0041 = Object.freeze(["fv2_vinculo_empregaticio", "fv2_evento_colaborador", "fv2_provisao_salarial", "fv2_exportacao_eventos"]);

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

export function reversaoDa0041() {
  const tabelaDoTipo = trecho(ler("0040_"), "create or replace function fv2_tabela_do_tipo(", "\n$$;");
  return `-- REVERSÃO da 0041 (gerada; não editar à mão).
set local search_path = financeiro_v2, pg_catalog, public;
do $$ begin
  if ${TABELAS_0041.map((t) => `exists (select 1 from ${t})`).join(" or ")} or exists (select 1 from fv2_regra_trabalhista where tipo in ('VENCIMENTO', 'CLASSIFICACAO_CONTABIL', 'PROPORCIONALIDADE')) then
    raise exception '0041 reversão: há registros da gestão salarial gravados — nada foi feito';
  end if;
end $$;
${[...TABELAS_0041].reverse().map((t) => `drop table ${t};`).join("\n")}
drop function fv2_provisao_salarial_conversao();
drop function fv2_exportacao_eventos_imutavel();
drop function fv2_vinculo_empregaticio_imutavel();
alter table fv2_regra_trabalhista drop constraint fv2_regra_trabalhista_tipo_check;
alter table fv2_regra_trabalhista add constraint fv2_regra_trabalhista_tipo_check check (tipo in ('ADICIONAL_NOTURNO', 'HORA_EXTRA', 'DSR', 'FERIADO', 'BANCO_DE_HORAS', 'FALTA', 'ENCARGO_PATRONAL', 'DIVISOR_HORAS'));
${tabelaDoTipo}
delete from fv2_migracao where nome like '0041\\_%';
do $$ declare resto text; begin
  select string_agg(x, ', ') into resto from (
    select relname x from pg_class where relnamespace = 'financeiro_v2'::regnamespace and relname = any(array[${TABELAS_0041.map((t) => `'${t}'`).join(", ")}])
    union all
    select proname from pg_proc where pronamespace = 'financeiro_v2'::regnamespace and prosrc ~ '(fv2_provisao_salarial|fv2_exportacao_eventos|fv2_vinculo_empregaticio|fv2_evento_colaborador)') r;
  if resto is not null then
    raise exception '0041 reversão: ainda há referência à 0041 (%) — nada foi feito', resto;
  end if;
end $$;
`;
}
