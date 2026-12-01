-- Testes do ESTOQUE (167 + 168 + 169 + 170). Dados SINTÉTICOS. Rodar depois da cadeia 157→165 + 167..169.
\set ON_ERROR_STOP on
set client_min_messages = notice;
create or replace function t_ok(cond boolean, msg text) returns void language plpgsql as $$
begin if cond is not true then raise exception 'FALHA: %', msg; end if; raise notice 'ok - %', msg; end $$;
-- executa SQL que DEVE falhar com mensagem contendo `esperado`
create or replace function t_err(sql text, esperado text, msg text) returns void language plpgsql as $$
begin
  begin execute sql; exception when others then
    if position(esperado in sqlerrm) > 0 then raise notice 'ok - % (%)', msg, esperado; return; end if;
    raise exception 'FALHA: % — erro inesperado: %', msg, sqlerrm;
  end;
  raise exception 'FALHA: % — deveria ter falhado com %', msg, esperado;
end $$;

-- ---------------------------------------------------------------- semente sintética
-- org A = 'Subway X' (seed), org B = 'Subway Y' (seed). Unidades novas. Insumos com unidades variadas.
insert into unidades (id, organizacao_id, nome) values
 ('e1000000-0000-4000-8000-00000000000a', 'a0000000-0000-4000-8000-000000000001', 'Loja A1'),
 ('e1000000-0000-4000-8000-00000000000b', 'b0000000-0000-4000-8000-000000000002', 'Loja B1');
insert into insumos (id, organizacao_id, nome, unidade_medida, preco_unitario, tipo) values
 ('e2000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001', 'Leite', 'l', 5, 'outro'),
 ('e2000000-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000001', 'Açúcar', 'g', 0.006, 'doce'),
 ('e2000000-0000-4000-8000-000000000003', 'a0000000-0000-4000-8000-000000000001', 'Ovo', 'un', 0.8, 'outro');
create temp table ctx as select
  'a0000000-0000-4000-8000-000000000001'::uuid org, 'e1000000-0000-4000-8000-00000000000a'::uuid uni,
  'b0000000-0000-4000-8000-000000000002'::uuid orgb, 'e1000000-0000-4000-8000-00000000000b'::uuid unib,
  '11111111-0000-4000-8000-000000000002'::uuid frango,  -- kg
  '11111111-0000-4000-8000-000000000001'::uuid pao,     -- un
  'e2000000-0000-4000-8000-000000000001'::uuid leite,   -- l
  'e2000000-0000-4000-8000-000000000002'::uuid acucar,  -- g
  'e2000000-0000-4000-8000-000000000003'::uuid ovo;     -- un
grant select on ctx to public;

-- ---------------------------------------------------------------- segurança e estrutura
select t_ok(not exists (select 1 from information_schema.role_table_grants where table_name in
  ('estoque','movimentacoes_estoque','lotes','estoque_local','locais_estoque','estoque_config','inventarios','inventario_itens','estoque_fechamentos','insumo_custo_historico','ficha_versoes')
  and grantee in ('anon','authenticated')), 'tabelas de estoque sem privilégio para anon/authenticated');
select t_ok(not exists (select 1 from information_schema.role_table_grants where table_name in ('fornecedores','vendas','vendas_itens','pedidos_compra')
  and grantee in ('anon','authenticated') and privilege_type in ('TRUNCATE','TRIGGER','REFERENCES')), 'tabelas vizinhas sem TRUNCATE/TRIGGER/REFERENCES');
select t_ok(not has_function_privilege('authenticated', 'fn_estoque_movimentar(uuid,uuid,uuid,uuid,text,numeric,text,numeric,timestamptz,text,text,text,uuid,text,text,uuid,uuid,text,uuid)', 'execute'), 'authenticated não executa fn_estoque_movimentar');
select t_ok((select bool_and(relrowsecurity) from pg_class where relname in ('estoque','movimentacoes_estoque','estoque_local','locais_estoque','inventarios','inventario_itens','estoque_config')), 'RLS ligado nas tabelas de estoque');
select t_ok((select tgenabled = 'D' from pg_trigger where tgname = 'trg_baixa_estoque_venda'), '168: gatilho legado DESLIGADO (não removido)');

-- ---------------------------------------------------------------- unidades de medida
select t_ok(fn_estoque_converter(2.5, 'kg', 'g') = 2500, 'kg→g');
select t_ok(fn_estoque_converter(250, 'ml', 'l') = 0.25, 'ml→l');
select t_ok(fn_estoque_converter(0.001, 'kg', 'g') = 1, 'fração: 0,001 kg = 1 g');
select t_err($$select fn_estoque_converter(1, 'kg', 'ml')$$, 'UNIDADE_INCOMPATIVEL', 'massa não vira volume');
select t_err($$select fn_estoque_converter(1, 'un', 'g')$$, 'UNIDADE_INCOMPATIVEL', 'unidade não vira massa');

-- ---------------------------------------------------------------- ativação, saldo indisponível
select t_err($$select fn_estoque_movimentar((select org from ctx),(select uni from ctx),gen_random_uuid(),(select frango from ctx),'entrada_manual',1,'kg',10,now(),'compra',null,'chave-0001',null,'Teste')$$,
  'ESTOQUE_NAO_ATIVADO', 'sem ativação não movimenta');
select t_err($$select fn_estoque_ativar((select org from ctx),(select uni from ctx),'[]'::jsonb,'Teste')$$, 'ESTOQUE_SEM_LOCAL', 'ativação exige um local');
select fn_estoque_ativar((select org from ctx), (select uni from ctx), '[{"nome":"Despensa","tipo":"seco"},{"nome":"Câmara fria","tipo":"refrigerado"},{"nome":"despensa"}]', 'Teste');
select t_ok((select count(*) from locais_estoque where unidade_id = (select uni from ctx)) = 2, 'locais criados; nome repetido (caixa diferente) ignorado');
create temp table loc as select (select id from locais_estoque where nome = 'Despensa') desp, (select id from locais_estoque where nome = 'Câmara fria') cam;
grant select on loc to public;
select t_err($$select fn_estoque_ativar((select org from ctx),(select unib from ctx),'[{"nome":"X"}]','Teste')$$, 'UNIDADE_DE_OUTRA_EMPRESA', 'isolamento: org A não ativa unidade da org B');
select t_err($$select fn_estoque_movimentar((select org from ctx),(select uni from ctx),(select desp from loc),(select frango from ctx),'entrada_manual',1,'kg',10,now(),'compra',null,'chave-0002',null,'Teste')$$,
  'ESTOQUE_SEM_INVENTARIO_INICIAL', 'antes do inventário inicial o saldo é indisponível (nenhuma entrada comum)');
select t_err($$select fn_inventario_criar((select org from ctx),(select uni from ctx),'completo','{}',true,null,null,'Teste')$$, 'ESTOQUE_SEM_INVENTARIO_INICIAL', 'inventário completo exige o inicial antes');

-- ---------------------------------------------------------------- inventário inicial (contagem, não contado ≠ zero, custo desconhecido)
select fn_inventario_criar((select org from ctx), (select uni from ctx), 'inicial', '{"insumos":["11111111-0000-4000-8000-000000000002","11111111-0000-4000-8000-000000000001","e2000000-0000-4000-8000-000000000001","e2000000-0000-4000-8000-000000000002","e2000000-0000-4000-8000-000000000003"]}', true, 'Abertura', null, 'Contador');
create temp table inv as select id, versao from inventarios where tipo = 'inicial';
grant select on inv to public;
select t_ok((select count(*) from inventario_itens where inventario_id = (select id from inv)) = 10, 'inicial: 5 insumos × 2 locais = 10 itens');
select t_ok((select bool_and(saldo_sistema is null) from inventario_itens where inventario_id = (select id from inv)), 'inicial: sem saldo do sistema');
select t_err($$select fn_inventario_criar((select org from ctx),(select uni from ctx),'inicial','{}',true,null,null,'Teste')$$, 'INVENTARIO_INICIAL_JA_APLICADO', 'inventário inicial duplicado é recusado');
create or replace function item(p_ins uuid, p_loc uuid) returns uuid language sql as $$
  select id from inventario_itens where inventario_id = (select id from inv) and insumo_id = p_ins and local_id = p_loc $$;
-- Frango: 2,5 kg na câmara a R$ 30/kg informado em g (2500 g a R$ 0,03/g)
select fn_inventario_contar((select org from ctx), (select id from inv), item((select frango from ctx), (select cam from loc)), 2500, 'g', false, 0.03, null, 'Contador');
-- Pão: 40 un na despensa a R$ 1,25
select fn_inventario_contar((select org from ctx), (select id from inv), item((select pao from ctx), (select desp from loc)), 40, null, false, 1.25, null, 'Contador');
-- Leite: 6 l na câmara, CUSTO DESCONHECIDO
select fn_inventario_contar((select org from ctx), (select id from inv), item((select leite from ctx), (select cam from loc)), 6, 'l', false, null, null, 'Contador');
-- Açúcar: zero CONFIRMADO na despensa; Ovo: NÃO contado
select fn_inventario_contar((select org from ctx), (select id from inv), item((select acucar from ctx), (select desp from loc)), null, null, true, null, null, 'Contador');
select t_ok((select quantidade_contada from inventario_itens where id = item((select frango from ctx), (select cam from loc))) = 2.5, 'contagem em g normalizada para kg (2500 g = 2,5 kg)');
select t_ok((select custo_unitario from inventario_itens where id = item((select frango from ctx), (select cam from loc))) = 30, 'custo informado por g convertido para R$/kg');
select t_ok((select situacao from inventario_itens where id = item((select acucar from ctx), (select desp from loc))) = 'zero_confirmado', 'zero confirmado é distinto de não contado');
select t_ok((select situacao from inventario_itens where id = item((select ovo from ctx), (select desp from loc))) = 'nao_contado', 'ovo segue não contado');
select t_err($$select fn_inventario_aprovar((select org from ctx),(select id from inv),(select versao from inventarios where id=(select id from inv)),false,null,null,'Gerente')$$, 'STATUS_INVALIDO', 'aprovar exige revisão antes');
select fn_inventario_enviar_revisao((select org from ctx), (select id from inv), (select versao from inventarios where id = (select id from inv)));
-- revisão pede recontagem do pão; recontagem fica pendente e bloqueia a aprovação
select fn_inventario_pedir_recontagem((select org from ctx), (select id from inv), array[item((select pao from ctx), (select desp from loc))], 'Divergente');
select t_err($$select fn_inventario_aprovar((select org from ctx),(select id from inv),(select versao from inventarios where id=(select id from inv)),false,null,null,'Gerente')$$, 'HA_RECONTAGEM_PENDENTE', 'recontagem pendente bloqueia aprovação');
select fn_inventario_contar((select org from ctx), (select id from inv), item((select pao from ctx), (select desp from loc)), 38, null, false, 1.25, null, 'Contador 2');
select t_ok((select jsonb_array_length(contagens) = 2 from inventario_itens where id = item((select pao from ctx), (select desp from loc))), 'histórico guarda contagem e recontagem');
select t_err($$select fn_inventario_aprovar((select org from ctx),(select id from inv),1,false,null,null,'Gerente')$$, 'VERSAO_DESATUALIZADA', 'aprovação com versão velha recusada');
select fn_inventario_aprovar((select org from ctx), (select id from inv), (select versao from inventarios where id = (select id from inv)), false, 'Inventário inicial', null, 'Gerente');
select t_ok((select saldo_disponivel_desde is not null from estoque_config where unidade_id = (select uni from ctx)), 'aprovação do inicial libera o saldo');
select t_ok((select quantidade_atual from estoque where unidade_id = (select uni from ctx) and insumo_id = (select pao from ctx)) = 38, 'pão = 38 (recontagem prevaleceu)');
select t_ok((select custo_medio from estoque where unidade_id = (select uni from ctx) and insumo_id = (select frango from ctx)) = 30, 'frango custo médio 30');
select t_ok((select custo_medio is null and custo_pendente from estoque where unidade_id = (select uni from ctx) and insumo_id = (select leite from ctx)), 'leite: custo DESCONHECIDO (não inventado) e pendente');
select t_ok((select quantidade_atual = 0 from estoque where unidade_id = (select uni from ctx) and insumo_id = (select acucar from ctx)), 'açúcar inventariado com zero');
select t_ok(not exists (select 1 from estoque where unidade_id = (select uni from ctx) and insumo_id = (select ovo from ctx)), 'ovo não contado: sem saldo (indisponível), não vira zero');
select t_ok((select count(*) from movimentacoes_estoque where unidade_id = (select uni from ctx)) = 3, 'inicial gera 3 lançamentos (zero não lança)');
select t_err($$select fn_estoque_movimentar((select org from ctx),(select uni from ctx),(select desp from loc),(select pao from ctx),'inventario_inicial',1,null,1,now(),'inventario',null,'chave-0003',null,'X')$$, 'INVENTARIO_INICIAL_JA_APLICADO', 'não há segundo inventário inicial por lançamento');

-- ---------------------------------------------------------------- custo médio ponderado e idempotência
-- Frango: 2,5 kg a 30 + 1,5 kg a 34 => (75 + 51) / 4 = 31,5
select fn_estoque_movimentar((select org from ctx),(select uni from ctx),(select cam from loc),(select frango from ctx),'entrada_fornecedor',1500,'g',0.034,now(),'compra',null,'compra-0001',null,'Recebedor');
select t_ok((select custo_medio from estoque where unidade_id = (select uni from ctx) and insumo_id = (select frango from ctx)) = 31.5, 'custo médio ponderado = 31,5');
select t_ok((select quantidade_atual from estoque where unidade_id = (select uni from ctx) and insumo_id = (select frango from ctx)) = 4, 'frango 4 kg');
select fn_estoque_movimentar((select org from ctx),(select uni from ctx),(select cam from loc),(select frango from ctx),'entrada_fornecedor',1500,'g',0.034,now(),'compra',null,'compra-0001',null,'Recebedor');
select t_ok((select count(*) from movimentacoes_estoque where chave_idempotencia = 'compra-0001') = 1 and
            (select quantidade_atual from estoque where unidade_id = (select uni from ctx) and insumo_id = (select frango from ctx)) = 4, 'reenvio idêntico: 1 lançamento, saldo não duplica');
select t_err($$select fn_estoque_movimentar((select org from ctx),(select uni from ctx),(select cam from loc),(select frango from ctx),'entrada_fornecedor',9,'kg',30,now(),'compra',null,'compra-0001',null,'X')$$, 'IDEMPOTENCIA_CONFLITO', 'mesma chave com outro conteúdo é recusada');
-- saída valorizada ao custo médio; fração
select fn_estoque_movimentar((select org from ctx),(select uni from ctx),(select cam from loc),(select frango from ctx),'consumo_interno',0.125,'kg',null,now(),'manual','Refeição da equipe','consumo-0001',null,'Cozinha');
select t_ok((select custo_unitario = 31.5 and custo_total = 3.9375 and quantidade = -0.125 from movimentacoes_estoque where chave_idempotencia = 'consumo-0001'), 'saída fracionada ao custo médio (0,125 kg × 31,5)');
select t_err($$select fn_estoque_movimentar((select org from ctx),(select uni from ctx),(select cam from loc),(select frango from ctx),'perda',0.1,'kg',null,now(),'perda','','perda-0001',null,'X')$$, 'JUSTIFICATIVA_OBRIGATORIA', 'perda exige justificativa');
select t_err($$select fn_estoque_movimentar((select org from ctx),(select uni from ctx),(select cam from loc),(select frango from ctx),'entrada_manual',-1,'kg',1,now(),'manual',null,'neg-00001',null,'X')$$, 'QUANTIDADE_DEVE_SER_POSITIVA', 'entrada negativa recusada');

-- ---------------------------------------------------------------- estoque negativo
select t_err($$select fn_estoque_movimentar((select org from ctx),(select uni from ctx),(select desp from loc),(select pao from ctx),'perda',39,null,null,now(),'perda','Mofo','perda-0002',null,'X')$$, 'ESTOQUE_NEGATIVO', 'negativo bloqueado por padrão');
select t_err($$select fn_estoque_movimentar((select org from ctx),(select uni from ctx),(select cam from loc),(select pao from ctx),'perda',1,null,null,now(),'perda','Mofo','perda-0003',null,'X')$$, 'ESTOQUE_NEGATIVO', 'negativo bloqueado também por LOCAL (pão não está na câmara)');

-- ---------------------------------------------------------------- transferência interna
select fn_estoque_transferir((select org from ctx),(select uni from ctx),(select desp from loc),(select cam from loc),(select pao from ctx),10,null,now(),'Reposição','transf-0001',null,'Estoquista');
select t_ok((select quantidade from estoque_local where local_id = (select desp from loc) and insumo_id = (select pao from ctx)) = 28
        and (select quantidade from estoque_local where local_id = (select cam from loc) and insumo_id = (select pao from ctx)) = 10
        and (select quantidade_atual from estoque where unidade_id = (select uni from ctx) and insumo_id = (select pao from ctx)) = 38, 'transferência: locais 28/10, total da unidade inalterado (38)');
select t_ok((select custo_medio from estoque where unidade_id = (select uni from ctx) and insumo_id = (select pao from ctx)) = 1.25, 'transferência não mexe no custo médio');
select t_err($$select fn_estoque_transferir((select org from ctx),(select uni from ctx),(select desp from loc),(select desp from loc),(select pao from ctx),1,null,now(),null,'transf-0002',null,'X')$$, 'TRANSFERENCIA_MESMO_LOCAL', 'transferência para o mesmo local recusada');

-- ---------------------------------------------------------------- estorno
select fn_estoque_estornar((select org from ctx), (select id from movimentacoes_estoque where chave_idempotencia = 'compra-0001'), 'NF lançada em duplicidade', 'estorno-0001', null, 'Gerente');
select t_ok((select quantidade_atual from estoque where unidade_id = (select uni from ctx) and insumo_id = (select frango from ctx)) = 2.375, 'estorno da compra: 4 − 0,125 − 1,5 = 2,375 kg');
select t_ok((select abs(custo_medio - 29.921053) < 0.000001 from estoque where unidade_id = (select uni from ctx) and insumo_id = (select frango from ctx)), 'estorno tira a compra do custo médio: (3,875 × 31,5 − 1,5 × 34) ÷ 2,375 = 29,921053');
select t_err($$select fn_estoque_estornar((select org from ctx),(select id from movimentacoes_estoque where chave_idempotencia='compra-0001'),'de novo','estorno-0002',null,'X')$$, 'JA_ESTORNADA', 'não estorna duas vezes');
select t_err($$select fn_estoque_estornar((select org from ctx),(select id from movimentacoes_estoque where chave_idempotencia='estorno-0001'),'x','estorno-0003',null,'X')$$, 'ESTORNO_DE_ESTORNO', 'não estorna um estorno');
select t_err($$select fn_estoque_estornar((select orgb from ctx),(select id from movimentacoes_estoque where chave_idempotencia='consumo-0001'),'x','estorno-0004',null,'X')$$, 'MOVIMENTACAO_NAO_ENCONTRADA', 'isolamento: org B não estorna lançamento da org A');

-- ---------------------------------------------------------------- imutabilidade
select t_err($$update movimentacoes_estoque set quantidade = 999 where chave_idempotencia = 'consumo-0001'$$, 'MOVIMENTACAO_IMUTAVEL', 'UPDATE na razão recusado');
select t_err($$delete from movimentacoes_estoque where chave_idempotencia = 'consumo-0001'$$, 'MOVIMENTACAO_IMUTAVEL', 'DELETE na razão recusado');
select t_err($$truncate movimentacoes_estoque cascade$$, 'MOVIMENTACAO_IMUTAVEL', 'TRUNCATE na razão recusado');

-- ---------------------------------------------------------------- isolamento multiempresa
select t_err($$select fn_estoque_movimentar((select orgb from ctx),(select uni from ctx),(select desp from loc),(select pao from ctx),'entrada_manual',1,null,1,now(),'manual',null,'iso-00001',null,'X')$$, 'UNIDADE_DE_OUTRA_EMPRESA', 'org B não movimenta unidade da org A');
select fn_estoque_ativar((select orgb from ctx), (select unib from ctx), '[{"nome":"Depósito B"}]', 'B');
update estoque_config set saldo_disponivel_desde = now() where unidade_id = (select unib from ctx);   -- atalho só no teste
select t_err($$select fn_estoque_movimentar((select orgb from ctx),(select unib from ctx),(select desp from loc),'11111111-0000-4000-8000-000000000003','entrada_manual',1,null,1,now(),'manual',null,'iso-00002',null,'X')$$, 'LOCAL_INVALIDO', 'org B não usa local da org A');
select t_err($$select fn_estoque_movimentar((select orgb from ctx),(select unib from ctx),(select id from locais_estoque where nome='Depósito B'),(select pao from ctx),'entrada_manual',1,null,1,now(),'manual',null,'iso-00003',null,'X')$$, 'INSUMO_DE_OUTRA_EMPRESA', 'org B não usa insumo da org A');
select fn_estoque_movimentar((select orgb from ctx),(select unib from ctx),(select id from locais_estoque where nome='Depósito B'),'11111111-0000-4000-8000-000000000003','entrada_fornecedor',5,null,1.4,(current_date - 5)::timestamptz,'compra',null,'compra-0001',null,'B');
select t_ok((select count(*) from movimentacoes_estoque where chave_idempotencia = 'compra-0001') = 2, 'chave de idempotência é por empresa (a mesma chave em outra empresa é outro lançamento)');

-- ---------------------------------------------------------------- inventário parcial (cego, saldo mudou durante a contagem)
select t_err($$select fn_inventario_criar((select org from ctx),(select uni from ctx),'parcial','{}',true,null,null,'X')$$, 'ESCOPO_OBRIGATORIO', 'parcial exige escopo');
select fn_inventario_criar((select org from ctx), (select uni from ctx), 'parcial', jsonb_build_object('locais', jsonb_build_array((select cam from loc)), 'insumos', jsonb_build_array((select pao from ctx), (select leite from ctx))), true, null, null, 'Contador');
create temp table invp as select id from inventarios where tipo = 'parcial';
grant select on invp to public;
select t_ok((select count(*) from inventario_itens where inventario_id = (select id from invp)) = 2, 'parcial: só câmara × (pão, leite)');
select t_ok((select saldo_sistema from inventario_itens where inventario_id = (select id from invp) and insumo_id = (select pao from ctx)) = 10, 'parcial guarda a foto do saldo (10)');
select t_err($$select fn_inventario_criar((select org from ctx),(select uni from ctx),'completo','{}',true,null,null,'X')$$, 'INVENTARIO_EM_ANDAMENTO', 'um inventário aberto por unidade');
select fn_inventario_contar((select org from ctx), (select id from invp), (select id from inventario_itens where inventario_id = (select id from invp) and insumo_id = (select pao from ctx)), 7, null, false, null, null, 'Contador');
select t_err($$select fn_inventario_contar((select org from ctx),(select id from invp),(select id from inventario_itens where inventario_id=(select id from invp) and insumo_id=(select pao from ctx)),1,null,false,9,null,'X')$$, 'CUSTO_SO_NO_INVENTARIO_INICIAL', 'custo só no inventário inicial');
-- movimento DURANTE a contagem
select fn_estoque_movimentar((select org from ctx),(select uni from ctx),(select cam from loc),(select pao from ctx),'perda',1,null,null,now(),'perda','Queda','perda-0004',null,'Cozinha');
select fn_inventario_enviar_revisao((select org from ctx), (select id from invp), (select versao from inventarios where id = (select id from invp)));
select t_err($$select fn_inventario_aprovar((select org from ctx),(select id from invp),(select versao from inventarios where id=(select id from invp)),false,null,null,'Gerente')$$, 'INVENTARIO_SALDO_MUDOU', 'saldo mudou durante a contagem: exige confirmação');
select fn_inventario_aprovar((select org from ctx), (select id from invp), (select versao from inventarios where id = (select id from invp)), true, 'Parcial câmara', null, 'Gerente');
select t_ok((select quantidade from estoque_local where local_id = (select cam from loc) and insumo_id = (select pao from ctx)) = 7, 'ajuste = contado − saldo ATUAL (9 → 7)');
select t_ok((select quantidade = -2 and custo_unitario = 1.25 from movimentacoes_estoque where tipo::text = 'ajuste_inventario' and insumo_id = (select pao from ctx)), 'falta de inventário valorizada ao custo médio');
select t_ok((select quantidade_atual from estoque where unidade_id = (select uni from ctx) and insumo_id = (select leite from ctx)) = 6, 'leite não contado no parcial: saldo intacto (não vira zero)');

-- ---------------------------------------------------------------- conciliação razão × saldo
select t_ok((select count(*) from fn_estoque_conciliar((select org from ctx), (select uni from ctx))) = 0, 'conciliação: razão, saldo da unidade, saldos por local e encadeamento batem');
-- adulteração deliberada do saldo (fora das funções) é detectada
update estoque set quantidade_atual = quantidade_atual + 1 where unidade_id = (select uni from ctx) and insumo_id = (select pao from ctx);
select t_ok((select count(*) from fn_estoque_conciliar((select org from ctx), (select uni from ctx)) where problema = 'saldo_unidade_difere_da_razao') = 1, 'conciliação detecta saldo adulterado');
update estoque set quantidade_atual = quantidade_atual - 1 where unidade_id = (select uni from ctx) and insumo_id = (select pao from ctx);

-- ---------------------------------------------------------------- 168: explosão correta e baixa por venda travada
update produtos set rendimento = 2 where id = '22222222-0000-4000-8000-000000000001';   -- Recheio rende 2
select t_ok((select quantidade from fn_estoque_explodir_produto('22222222-0000-4000-8000-000000000002', 3) where insumo_id = (select frango from ctx)) = 0.228,
  'explosão divide pelo rendimento: 3 sand. × 2 recheio × 0,076 kg ÷ 2 = 0,228 kg');
select t_ok(not exists (select 1 from fn_estoque_explodir_produto('22222222-0000-4000-8000-000000000003', 1) where insumo_id = (select pao from ctx)), 'linha inativa da ficha não baixa');
update produtos set rendimento = 1 where id = '22222222-0000-4000-8000-000000000001';
select t_ok((select count(*) from fn_estoque_simular_baixa((select org from ctx), (select uni from ctx), '22222222-0000-4000-8000-000000000002', 1)) = 2, 'simulação de baixa (só leitura)');
insert into vendas (id, unidade_id, valor_total) values ('e3000000-0000-4000-8000-000000000001', (select uni from ctx), 10);
insert into vendas_itens (id, venda_id, produto_id, quantidade) values ('e3000000-0000-4000-8000-000000000002', 'e3000000-0000-4000-8000-000000000001', '22222222-0000-4000-8000-000000000002', 1);
select t_ok((select count(*) from movimentacoes_estoque where referencia_tipo = 'venda_item') = 0, 'INSERT em vendas_itens não baixa estoque (gatilho legado desligado)');
select t_err($$select fn_estoque_baixar_venda_item((select org from ctx),'e3000000-0000-4000-8000-000000000002',(select cam from loc),null,'X')$$, 'BAIXA_POR_VENDA_DESABILITADA', 'baixa por venda recusada nesta entrega');
select t_err($$update estoque_config set baixa_automatica_vendas = true where unidade_id = (select uni from ctx)$$, 'estoque_config_sem_baixa_automatica', 'baixa automática não habilitável (CHECK)');

-- ---------------------------------------------------------------- 169: histórico de custo e versões de ficha
select t_ok((select count(*) from insumo_custo_historico where origem = 'carga_inicial') >= 5, '169: carga inicial do histórico de custo');
update insumos set preco_unitario = 32 where id = (select frango from ctx);
select t_ok((select preco_unitario from insumo_custo_historico where insumo_id = (select frango from ctx) order by id desc limit 1) = 32, 'mudança de preço registrada com vigência');
select t_ok(fn_custo_insumo_em((select frango from ctx), now() - interval '100 years') is null, 'antes do 1º registro: custo histórico desconhecido (não usa o atual)');
update insumos set preco_unitario = 30 where id = (select frango from ctx);
select t_ok((fn_ficha_registrar_versao((select org from ctx), '22222222-0000-4000-8000-000000000002', 'homologação', 'Chef')->>'versao')::int = 1, 'ficha: versão 1');
select t_ok((fn_ficha_registrar_versao((select org from ctx), '22222222-0000-4000-8000-000000000002', 'sem mudança', 'Chef')->>'nova')::boolean = false, 'sem mudança não cria versão');
select t_err($$select fn_ficha_registrar_versao((select orgb from ctx),'22222222-0000-4000-8000-000000000002','x','X')$$, 'PRODUTO_DE_OUTRA_EMPRESA', 'versão de ficha isolada por empresa');
select t_err($$update ficha_versoes set motivo = 'x'$$, 'HISTORICO_IMUTAVEL', 'versão de ficha imutável');

-- ---------------------------------------------------------------- 170: fechamento do CMV real
-- período passado com eventos datados: inventário inicial (data_referencia = agora) — usamos datas futuras relativas
select t_err($$select fn_estoque_fechar_periodo((select org from ctx),(select uni from ctx),current_date,current_date,'fech-0001',null,'X')$$, 'PERIODO_NAO_ENCERRADO', 'não fecha período em aberto');
select t_ok(((fn_estoque_cmv_real((select org from ctx), (select uni from ctx), current_date, current_date))->>'incompleto')::boolean, 'prévia de hoje: incompleta (leite com custo desconhecido)');
select t_ok(((fn_estoque_cmv_real((select org from ctx), (select uni from ctx), current_date, current_date))->>'diferenca_conferencia')::numeric = 0, 'prévia: EI + entradas − saídas ± ajustes − EF = 0');
select t_ok(((fn_estoque_cmv_real((select org from ctx), (select uni from ctx), current_date, current_date))->>'cmv_real')::numeric =
            ((fn_estoque_cmv_real((select org from ctx), (select uni from ctx), current_date, current_date))->>'consumo_valor')::numeric
          + ((fn_estoque_cmv_real((select org from ctx), (select uni from ctx), current_date, current_date))->>'perdas_valor')::numeric
          - ((fn_estoque_cmv_real((select org from ctx), (select uni from ctx), current_date, current_date))->>'ajustes_valor')::numeric, 'CMV real = consumo + perdas − ajustes');
\echo '--- unidade B: período encerrado e fechado'
select fn_estoque_movimentar((select orgb from ctx),(select unib from ctx),(select id from locais_estoque where nome='Depósito B'),'11111111-0000-4000-8000-000000000003','consumo_interno',2,null,null,(current_date - 3)::timestamptz + interval '10 hours','manual','Uso','cons-b-0001',null,'B');
select fn_estoque_fechar_periodo((select orgb from ctx), (select unib from ctx), current_date - 10, current_date - 1, 'fech-b-0001', null, 'Gerente B');
select t_ok((select count(*) from estoque_fechamentos where unidade_id = (select unib from ctx)) = 1, 'fechamento gravado');
select t_ok((select cmv_real from estoque_fechamentos where unidade_id = (select unib from ctx)) = 2.80, 'CMV real B = 2 un × 1,40');
select fn_estoque_fechar_periodo((select orgb from ctx), (select unib from ctx), current_date - 10, current_date - 1, 'fech-b-0001', null, 'Gerente B');
select t_ok((select count(*) from estoque_fechamentos where unidade_id = (select unib from ctx)) = 1, 'fechamento idempotente');
select t_err($$select fn_estoque_fechar_periodo((select orgb from ctx),(select unib from ctx),current_date-5,current_date-2,'fech-b-0002',null,'X')$$, 'PERIODO_SOBREPOSTO', 'períodos fechados não se sobrepõem');
select t_err($$select fn_estoque_movimentar((select orgb from ctx),(select unib from ctx),(select id from locais_estoque where nome='Depósito B'),'11111111-0000-4000-8000-000000000003','consumo_interno',1,null,null,(current_date-2)::timestamptz,'manual','Uso','cons-b-0002',null,'B')$$, 'PERIODO_FECHADO', 'lançamento retroativo em período fechado recusado');
select t_err($$update estoque_fechamentos set cmv_real = 0$$, 'FECHAMENTO_IMUTAVEL', 'fechamento imutável');

-- ---------------------------------------------------------------- preservação das fichas Subway
select t_ok((select count(*) from snap_custo s where s.id::text like '22222222%' and abs(fn_custo_produto(s.id) - s.custo) > 1e-12) = 0, 'fichas e custos das Subways idênticos após 167–170');
