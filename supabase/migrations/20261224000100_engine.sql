-- =============================================================================
-- Bingo de Natal — motor do jogo (schema `engine`)
-- Owner: Agente 03 (Game Engine). Spec: docs/architecture.md §2.
--
-- Funções puras (sem efeitos colaterais), exceto as de aleatoriedade.
-- O TypeScript em src/engine espelha estas funções para exibição; o teste
-- src/engine/sql-parity.test.ts garante a paridade.
--
-- Convenções:
--   * Cartela: smallint[25] linha a linha (index = row*5 + col; Postgres é
--     1-based, então a célula i fica em numbers[i+1]). Centro (i = 12) = 0.
--   * Máscara: int de 25 bits, bit i = célula i.
--   * Padrão: lista de alternativas int[]; ganha se (marked & m) = m p/ algum m.
--
-- Este schema NÃO é exposto pela API: somente o dono (postgres) e as RPCs
-- SECURITY DEFINER o utilizam.
-- =============================================================================

create schema if not exists engine;

-- No Supabase o pgcrypto já vive em `extensions`; isto é um no-op lá.
create extension if not exists pgcrypto with schema extensions;

-- -----------------------------------------------------------------------------
-- Catálogo de padrões
-- -----------------------------------------------------------------------------

-- Alternativas (máscaras) de cada padrão do catálogo. null para chave
-- desconhecida ou 'custom' (máscara enviada pelo organizador).
create or replace function engine.pattern_masks(p_key text)
returns int[]
language sql
immutable
parallel safe
set search_path = ''
as $$
  select case p_key
    -- linhas 0..4 (topo → base)
    when 'line_h' then array[31, 992, 31744, 1015808, 32505856]
    -- todos os pares de linhas (0,1),(0,2),(0,3),(0,4),(1,2),(1,3),(1,4),(2,3),(2,4),(3,4)
    when 'two_lines_h' then array[1023, 31775, 1015839, 32505887, 32736,
                                  1016800, 32506848, 1047552, 32537600, 33521664]
    -- colunas B, I, N, G, O
    when 'line_v' then array[1082401, 2164802, 4329604, 8659208, 17318416]
    -- 5 linhas, 5 colunas, diagonal principal, diagonal secundária
    when 'line_any' then array[31, 992, 31744, 1015808, 32505856,
                               1082401, 2164802, 4329604, 8659208, 17318416,
                               17043521, 1118480]
    -- células 0, 4, 20, 24
    when 'four_corners' then array[17825809]
    -- células 0, 6, 12, 18, 24
    when 'diag_main' then array[17043521]
    -- células 4, 8, 12, 16, 20
    when 'diag_anti' then array[1118480]
    -- as duas diagonais
    when 'letter_x' then array[18157905]
    -- linha 0 + coluna 2
    when 'letter_t' then array[4329631]
    -- coluna 0 + linha 4
    when 'letter_l' then array[32539681]
    -- todas as 25 células
    when 'full' then array[33554431]
    else null
  end::int[];
$$;

-- Nome padrão (português) de cada padrão; null para chave desconhecida.
create or replace function engine.pattern_default_name(p_key text)
returns text
language sql
immutable
parallel safe
set search_path = ''
as $$
  select case p_key
    when 'line_h' then 'Uma linha horizontal'
    when 'two_lines_h' then 'Duas linhas horizontais'
    when 'line_v' then 'Uma linha vertical'
    when 'line_any' then 'Uma linha (horizontal, vertical ou diagonal)'
    when 'four_corners' then 'Quatro cantos'
    when 'diag_main' then 'Diagonal principal'
    when 'diag_anti' then 'Diagonal secundária'
    when 'letter_x' then 'Letra X'
    when 'letter_t' then 'Letra T'
    when 'letter_l' then 'Letra L'
    when 'full' then 'Cartela cheia'
    when 'custom' then 'Personalizado'
    else null
  end;
$$;

-- Máscara válida: 0 < mask < 2^25. null → false.
create or replace function engine.validate_mask(p_mask int)
returns boolean
language sql
immutable
parallel safe
set search_path = ''
as $$
  select coalesce(p_mask > 0 and p_mask < 33554432, false);
$$;

-- -----------------------------------------------------------------------------
-- Aleatoriedade (CSPRNG do pgcrypto)
-- -----------------------------------------------------------------------------

-- Inteiro uniforme em [0, p_max). Lê 32 bits de extensions.gen_random_bytes e
-- usa amostragem por rejeição: valores >= limite (maior múltiplo de p_max que
-- cabe em 2^32) são descartados, eliminando o viés do módulo.
create or replace function engine.random_int(p_max int)
returns int
language plpgsql
volatile
parallel safe
set search_path = ''
as $$
declare
  v_bytes bytea;
  v_value bigint;
  v_limit bigint;
begin
  if p_max is null or p_max <= 0 then
    raise exception 'engine.random_int: p_max must be > 0 (got %)', p_max
      using errcode = '22023';
  end if;

  v_limit := 4294967296 - (4294967296 % p_max);
  loop
    v_bytes := extensions.gen_random_bytes(4);
    v_value := (get_byte(v_bytes, 0)::bigint << 24)
             | (get_byte(v_bytes, 1)::bigint << 16)
             | (get_byte(v_bytes, 2)::bigint << 8)
             |  get_byte(v_bytes, 3)::bigint;
    if v_value < v_limit then
      return (v_value % p_max)::int;
    end if;
  end loop;
end;
$$;

-- -----------------------------------------------------------------------------
-- Cartelas
-- -----------------------------------------------------------------------------

-- Gera uma cartela 75 bolas: coluna c recebe números distintos de
-- [15c+1, 15c+15] (5 números; 4 na coluna N), em ordem crescente de cima para
-- baixo; índice 12 (centro) = 0. Escolha via Fisher–Yates parcial com
-- engine.random_int (uniforme sobre todos os subconjuntos).
create or replace function engine.generate_card()
returns smallint[]
language plpgsql
volatile
parallel safe
set search_path = ''
as $$
declare
  v_card smallint[] := array_fill(0::smallint, array[25]);
  v_pool smallint[];
  v_pick smallint[];
  v_tmp smallint;
  v_need int;
  v_size int;
  v_j int;
  v_row int;
  v_k int;
  c int;
  k int;
begin
  for c in 0..4 loop
    v_pool := array(select g::smallint from generate_series(15 * c + 1, 15 * c + 15) g);
    v_need := case when c = 2 then 4 else 5 end;
    v_size := 15;
    -- Fisher–Yates parcial: troca o escolhido para o fim do pool ativo.
    for k in 1..v_need loop
      v_j := engine.random_int(v_size) + 1;
      v_tmp := v_pool[v_j];
      v_pool[v_j] := v_pool[v_size];
      v_pool[v_size] := v_tmp;
      v_size := v_size - 1;
    end loop;
    v_pick := array(select x from unnest(v_pool[v_size + 1:15]) x order by x);

    v_k := 1;
    for v_row in 0..4 loop
      if c = 2 and v_row = 2 then
        continue; -- espaço livre
      end if;
      v_card[v_row * 5 + c + 1] := v_pick[v_k];
      v_k := v_k + 1;
    end loop;
  end loop;
  return v_card;
end;
$$;

-- Validação estrutural completa de uma cartela: 1 dimensão, limite inferior 1,
-- 25 elementos sem null, centro = 0, cada coluna dentro do intervalo e
-- estritamente crescente de cima para baixo (logo, distinta).
create or replace function engine.is_valid_card(p_numbers smallint[])
returns boolean
language plpgsql
immutable
parallel safe
set search_path = ''
as $$
declare
  c int;
  r int;
  v int;
  v_prev int;
begin
  if p_numbers is null
     or array_ndims(p_numbers) is distinct from 1
     or array_lower(p_numbers, 1) <> 1
     or cardinality(p_numbers) <> 25
     or array_position(p_numbers, null) is not null then
    return false;
  end if;

  if p_numbers[13] <> 0 then
    return false;
  end if;

  for c in 0..4 loop
    v_prev := 15 * c; -- abaixo do mínimo da coluna
    for r in 0..4 loop
      continue when c = 2 and r = 2;
      v := p_numbers[r * 5 + c + 1];
      if v <= v_prev or v > 15 * c + 15 then
        return false;
      end if;
      v_prev := v;
    end loop;
  end loop;
  return true;
end;
$$;

-- -----------------------------------------------------------------------------
-- Avaliação
-- -----------------------------------------------------------------------------

-- Máscara das células marcadas: bit i se numbers[i+1] foi sorteado, mais o
-- bit 12 (espaço livre) sempre. p_drawn null é tratado como vazio;
-- p_numbers null → null.
create or replace function engine.marked_mask(p_numbers smallint[], p_drawn smallint[])
returns int
language sql
immutable
parallel safe
set search_path = ''
as $$
  select case
    when p_numbers is null then null
    else 4096 | coalesce((
      select bit_or(1 << (i - 1))
      from generate_series(1, 25) as i
      where i <> 13
        and p_numbers[i] = any (coalesce(p_drawn, '{}'::smallint[]))
    ), 0)
  end;
$$;

-- Verdadeiro se alguma alternativa m satisfaz (marked & m) = m.
-- Lista null/vazia → false.
create or replace function engine.matches(p_marked int, p_masks int[])
returns boolean
language sql
immutable
parallel safe
set search_path = ''
as $$
  select coalesce((
    select bool_or((p_marked & m) = m)
    from unnest(p_masks) as m
    where m is not null
  ), false);
$$;

-- Menor número de células faltantes entre as alternativas:
-- min(popcount(m & ~marked)). Lista null/vazia → null.
create or replace function engine.missing_cells(p_marked int, p_masks int[])
returns int
language sql
immutable
parallel safe
set search_path = ''
as $$
  select min(bit_count(((m & ~p_marked) & 33554431)::bit(32)))::int
  from unnest(p_masks) as m
  where m is not null;
$$;

-- -----------------------------------------------------------------------------
-- Privilégios: nada do schema engine é acessível pela API.
-- -----------------------------------------------------------------------------

revoke all on schema engine from public;
revoke all on all functions in schema engine from public;

do $$
declare
  v_role text;
begin
  foreach v_role in array array['anon', 'authenticated'] loop
    if exists (select 1 from pg_catalog.pg_roles where rolname = v_role) then
      execute format('revoke all on schema engine from %I', v_role);
      execute format('revoke all on all functions in schema engine from %I', v_role);
    end if;
  end loop;
end
$$;
