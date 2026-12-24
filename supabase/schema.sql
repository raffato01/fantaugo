-- FANTA UGO - database completo per Supabase.
-- Si esegue per intero nell'SQL Editor. Si puo' rieseguire: non cancella i dati.
--
-- Le tabelle stanno nello schema "fanta", che l'API di Supabase non espone.
-- Il sito puo' chiamare solo le funzioni "public" in fondo al file, e ognuna
-- controlla da sola chi sta chiamando.

create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;
create schema if not exists fanta;
revoke all on schema fanta from public;

-- ---------------------------------------------------------------- tabelle

create table if not exists fanta.config (
  id int primary key default 1 check (id = 1),
  budget int not null default 100 check (budget > 0),
  dimensione int not null default 5 check (dimensione between 1 and 20),
  moltiplicatore int not null default 2 check (moltiplicatore between 1 and 5),
  fase text not null default 'aperte' check (fase in ('aperte', 'chiuse', 'pubblicata'))
);
insert into fanta.config (id) values (1) on conflict do nothing;

create table if not exists fanta.utenti (
  id int generated always as identity primary key,
  username text not null unique,
  nome text not null,
  password_hash text not null,
  is_admin boolean not null default false,
  errori int not null default 0,
  bloccato_fino timestamptz,
  creato timestamptz not null default now()
);

create table if not exists fanta.sessioni (
  token_hash text primary key,
  utente_id int not null references fanta.utenti on delete cascade,
  scade timestamptz not null
);

-- Le azioni che Ugo puo' fare a messa. Punti negativi = malus.
-- Ogni squadra deve contenere almeno un malus.
create table if not exists fanta.azioni (
  id int generated always as identity primary key,
  nome text not null,
  punti int not null check (punti <> 0),
  costo int not null check (costo >= 0),
  fatta boolean not null default false
);

create table if not exists fanta.squadre (
  utente_id int primary key references fanta.utenti on delete cascade,
  nome text not null,
  jolly_id int references fanta.azioni on delete set null,
  aggiornata timestamptz not null default now()
);

create table if not exists fanta.scelte (
  utente_id int not null references fanta.squadre on delete cascade,
  azione_id int not null references fanta.azioni on delete cascade,
  primary key (utente_id, azione_id)
);

alter table fanta.config enable row level security;
alter table fanta.utenti enable row level security;
alter table fanta.sessioni enable row level security;
alter table fanta.azioni enable row level security;
alter table fanta.squadre enable row level security;
alter table fanta.scelte enable row level security;

-- Bozza di partenza, da correggere nella pagina admin.
insert into fanta.azioni (nome, punti, costo)
select * from (values
  ('Indossa un fazzolettone scout', 40, 15),
  ('Augura buon Natale in un''altra lingua', 25, 15),
  ('Fa una predica sotto i 10 minuti', 25, 20),
  ('Cita una canzone o un film nella predica', 20, 20),
  ('Fa una battuta che fa ridere la chiesa', 15, 30),
  ('Canta da solo al microfono', 15, 30),
  ('Fa domande ai bambini durante la predica', 15, 30),
  ('Racconta un ricordo di quando era piccolo', 15, 25),
  ('Scende tra i banchi durante la predica', 15, 20),
  ('Invita tutti a panettone o cioccolata dopo messa', 15, 20),
  ('Saluta gli scout', 10, 25),
  ('Fa partire un applauso', 10, 25),
  ('Ringrazia il coro', 5, 20),
  ('Nomina il Papa nella predica', 5, 20),
  ('Fa gli auguri ai nonni', 5, 15),
  ('Tossisce o starnutisce al microfono', -10, 10),
  ('Perde il segno sul libro', -10, 10),
  ('Rimprovera chi fa rumore', -10, 10),
  ('Dice "e concludo" ma va avanti', -10, 10),
  ('Ha problemi con il microfono', -10, 10),
  ('Inizia con più di 5 minuti di ritardo', -10, 10),
  ('Sbaglia il nome di qualcuno', -10, 10),
  ('Fa una predica oltre i 20 minuti', -10, 10)
) as bozza (nome, punti, costo)
where not exists (select 1 from fanta.azioni);

-- ------------------------------------------------------ funzioni interne

create or replace function fanta.hash_token(t text) returns text
language sql immutable set search_path = '' as $$
  select encode(sha256(convert_to(coalesce(t, ''), 'UTF8')), 'hex')
$$;

create or replace function fanta.password_casuale() returns text
language plpgsql volatile set search_path = '' as $$
declare
  -- 32 simboli senza quelli che si confondono (i l o 0 1): 256/32 e' esatto.
  alfabeto constant text := 'abcdefghjkmnpqrstuvwxyz23456789z';
  b bytea := extensions.gen_random_bytes(8);
  r text := '';
begin
  for i in 0..7 loop
    r := r || substr(alfabeto, (get_byte(b, i) % 32) + 1, 1);
  end loop;
  return r;
end $$;

create or replace function fanta.chi(p_token text) returns fanta.utenti
language plpgsql stable set search_path = '' as $$
declare u fanta.utenti;
begin
  select x.* into u from fanta.sessioni s join fanta.utenti x on x.id = s.utente_id
  where s.token_hash = fanta.hash_token(p_token) and s.scade > now();
  if u.id is null then raise exception 'SESSIONE_SCADUTA'; end if;
  return u;
end $$;

create or replace function fanta.solo_admin(p_token text) returns void
language plpgsql stable set search_path = '' as $$
declare u fanta.utenti := fanta.chi(p_token);
begin
  if not u.is_admin then raise exception 'Serve un account admin.'; end if;
end $$;

create or replace function fanta.squadra(p_utente int) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'nome', s.nome, 'jolly', s.jolly_id,
    'azioni', coalesce((select jsonb_agg(x.azione_id order by x.azione_id)
                        from fanta.scelte x where x.utente_id = s.utente_id), '[]'))
  from fanta.squadre s where s.utente_id = p_utente
$$;

create or replace function fanta.classifica() returns jsonb
language sql stable set search_path = '' as $$
  with t as (
    select s.utente_id, s.nome as squadra, u.nome as giocatore,
      coalesce(sum(a.punti * case when a.id = s.jolly_id
        then (select moltiplicatore from fanta.config) else 1 end), 0)::int as punti
    from fanta.squadre s
    join fanta.utenti u on u.id = s.utente_id
    left join fanta.scelte x on x.utente_id = s.utente_id
    left join fanta.azioni a on a.id = x.azione_id and a.fatta
    group by s.utente_id, s.nome, u.nome
  ), r as (
    select *, rank() over (order by punti desc) as posizione from t
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'posizione', posizione, 'utente', utente_id, 'squadra', squadra,
    'giocatore', giocatore, 'punti', punti,
    'scelte', fanta.squadra(utente_id)) order by posizione, squadra), '[]')
  from r
$$;

create or replace function fanta.elenco_azioni(con_esito boolean) returns jsonb
language sql stable set search_path = '' as $$
  select coalesce(jsonb_agg(
    jsonb_build_object('id', id, 'nome', nome, 'punti', punti, 'costo', costo)
    || case when con_esito then jsonb_build_object('fatta', fatta) else '{}' end
    order by punti desc, nome), '[]')
  from fanta.azioni
$$;

create or replace function fanta.config_json() returns jsonb
language sql stable set search_path = '' as $$
  select to_jsonb(c) - 'id' from fanta.config c
$$;

-- Da lanciare a mano nell'SQL Editor per creare l'admin o cambiarne la password:
--   select fanta.imposta_admin('nomeutente', 'una password lunga');
create or replace function fanta.imposta_admin(p_username text, p_password text) returns text
language plpgsql set search_path = '' as $$
declare v_user text := lower(trim(p_username)); v_id int;
begin
  if v_user = '' then raise exception 'Nome utente vuoto.'; end if;
  if length(p_password) < 10 then raise exception 'La password admin deve avere almeno 10 caratteri.'; end if;
  insert into fanta.utenti (username, nome, password_hash, is_admin)
  values (v_user, trim(p_username), extensions.crypt(p_password, extensions.gen_salt('bf', 10)), true)
  on conflict (username) do update
    set password_hash = excluded.password_hash, is_admin = true, errori = 0, bloccato_fino = null
  returning id into v_id;
  delete from fanta.sessioni where utente_id = v_id;
  return 'Admin pronto: ' || v_user;
end $$;

-- ---------------------------------------------- funzioni chiamate dal sito

-- Gli errori di accesso tornano come dati e non come eccezioni: un'eccezione
-- annullerebbe anche il conteggio dei tentativi falliti.
create or replace function public.accedi(p_username text, p_password text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare u fanta.utenti; v_token text;
begin
  select * into u from fanta.utenti where username = lower(trim(p_username)) for update;
  if u.id is null then return jsonb_build_object('errore', 'Nome utente o password sbagliati.'); end if;
  if u.bloccato_fino > now() then
    return jsonb_build_object('errore', 'Troppi tentativi. Riprova tra un minuto.');
  end if;
  if u.password_hash <> extensions.crypt(coalesce(p_password, ''), u.password_hash) then
    update fanta.utenti set
      errori = case when errori >= 9 then 0 else errori + 1 end,
      bloccato_fino = case when errori >= 9 then now() + interval '1 minute' end
    where id = u.id;
    return jsonb_build_object('errore', 'Nome utente o password sbagliati.');
  end if;
  update fanta.utenti set errori = 0, bloccato_fino = null where id = u.id;
  delete from fanta.sessioni where scade < now();
  v_token := encode(extensions.gen_random_bytes(32), 'hex');
  insert into fanta.sessioni values (fanta.hash_token(v_token), u.id, now() + interval '7 days');
  return jsonb_build_object('token', v_token, 'admin', u.is_admin);
end $$;

create or replace function public.esci(p_token text) returns void
language sql security definer set search_path = '' as $$
  delete from fanta.sessioni where token_hash = fanta.hash_token(p_token)
$$;

create or replace function public.stato(p_token text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  u fanta.utenti := fanta.chi(p_token);
  v_pub boolean := (select fase = 'pubblicata' from fanta.config);
begin
  return jsonb_build_object(
    'io', jsonb_build_object('id', u.id, 'nome', u.nome, 'admin', u.is_admin),
    'config', fanta.config_json(),
    'azioni', fanta.elenco_azioni(v_pub),
    'squadra', fanta.squadra(u.id),
    'classifica', case when v_pub then fanta.classifica() end);
end $$;

create or replace function public.salva_squadra(
  p_token text, p_nome text, p_azioni int[], p_jolly int) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  u fanta.utenti := fanta.chi(p_token);
  c fanta.config;
  v_azioni int[];
  v_quante int;
  v_trovate int;
  v_costo int;
begin
  select * into c from fanta.config for share;
  if c.fase <> 'aperte' then raise exception 'Le squadre sono chiuse: non si puo'' piu'' modificare.'; end if;
  if length(trim(coalesce(p_nome, ''))) not between 1 and 40 then
    raise exception 'Il nome della squadra deve avere da 1 a 40 caratteri.';
  end if;
  select array_agg(distinct x) into v_azioni from unnest(p_azioni) x where x is not null;
  v_quante := coalesce(cardinality(v_azioni), 0);
  if v_quante not between 1 and c.dimensione then
    raise exception 'Devi scegliere da 1 a % azioni.', c.dimensione;
  end if;
  select count(*), sum(costo) into v_trovate, v_costo from fanta.azioni where id = any (v_azioni);
  if v_trovate <> v_quante then raise exception 'Un''azione non esiste piu''. Ricarica la pagina.'; end if;
  if exists (select 1 from fanta.azioni where punti < 0)
    and not exists (select 1 from fanta.azioni where punti < 0 and id = any (v_azioni)) then
    raise exception 'Devi scegliere almeno un malus.';
  end if;
  if v_costo > c.budget then raise exception 'Hai superato il budget: % su %.', v_costo, c.budget; end if;
  if c.moltiplicatore > 1 and (p_jolly is null or p_jolly <> all (v_azioni)) then
    raise exception 'Scegli il jolly tra le tue azioni.';
  end if;
  insert into fanta.squadre (utente_id, nome, jolly_id)
  values (u.id, trim(p_nome), case when p_jolly = any (v_azioni) then p_jolly end)
  on conflict (utente_id) do update
    set nome = excluded.nome, jolly_id = excluded.jolly_id, aggiornata = now();
  delete from fanta.scelte where utente_id = u.id;
  insert into fanta.scelte select u.id, x from unnest(v_azioni) x;
  return fanta.squadra(u.id);
end $$;

-- ------------------------------------------------------- funzioni admin

create or replace function public.admin_stato(p_token text) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  perform fanta.solo_admin(p_token);
  return jsonb_build_object(
    'config', fanta.config_json(),
    'azioni', fanta.elenco_azioni(true),
    'classifica', fanta.classifica(),
    'utenti', coalesce((select jsonb_agg(jsonb_build_object(
        'id', u.id, 'username', u.username, 'nome', u.nome, 'admin', u.is_admin,
        'squadra', fanta.squadra(u.id)) order by u.is_admin desc, u.nome)
      from fanta.utenti u), '[]'));
end $$;

create or replace function public.admin_config(
  p_token text, p_budget int, p_dimensione int, p_moltiplicatore int) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform fanta.solo_admin(p_token);
  update fanta.config set budget = p_budget, dimensione = p_dimensione, moltiplicatore = p_moltiplicatore
  where id = 1;
end $$;

create or replace function public.admin_fase(p_token text, p_fase text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform fanta.solo_admin(p_token);
  update fanta.config set fase = p_fase where id = 1;
end $$;

create or replace function public.admin_salva_azione(
  p_token text, p_id int, p_nome text, p_punti int, p_costo int) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform fanta.solo_admin(p_token);
  if trim(coalesce(p_nome, '')) = '' then raise exception 'Il nome e'' obbligatorio.'; end if;
  if coalesce(p_punti, 0) = 0 then raise exception 'I punti devono essere diversi da zero.'; end if;
  if coalesce(p_costo, -1) < 0 then raise exception 'Il costo non puo'' essere negativo.'; end if;
  if p_id is null then
    insert into fanta.azioni (nome, punti, costo) values (trim(p_nome), p_punti, p_costo);
  else
    update fanta.azioni set nome = trim(p_nome), punti = p_punti, costo = p_costo where id = p_id;
  end if;
end $$;

create or replace function public.admin_elimina_azione(p_token text, p_id int) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform fanta.solo_admin(p_token);
  delete from fanta.azioni where id = p_id;
end $$;

create or replace function public.admin_segna(p_token text, p_id int, p_fatta boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform fanta.solo_admin(p_token);
  update fanta.azioni set fatta = p_fatta where id = p_id;
end $$;

create or replace function public.admin_azzera_punti(p_token text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform fanta.solo_admin(p_token);
  update fanta.azioni set fatta = false where fatta;
end $$;

-- Crea un account per ogni nome e restituisce le password, visibili solo ora.
create or replace function public.admin_crea_account(p_token text, p_nomi text[]) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_nome text; v_base text; v_user text; v_pass text; n int; r jsonb := '[]';
begin
  perform fanta.solo_admin(p_token);
  if cardinality(p_nomi) > 60 then raise exception 'Massimo 60 account per volta.'; end if;
  foreach v_nome in array p_nomi loop
    v_nome := trim(v_nome);
    continue when v_nome = '';
    v_base := translate(lower(v_nome), 'àáâäèéêëìíîïòóôöùúûüçñ', 'aaaaeeeeiiiioooouuuucn');
    v_base := trim(both '.' from regexp_replace(v_base, '[^a-z0-9]+', '.', 'g'));
    if v_base = '' then v_base := 'giocatore'; end if;
    v_user := v_base; n := 1;
    while exists (select 1 from fanta.utenti where username = v_user) loop
      n := n + 1; v_user := v_base || n;
    end loop;
    v_pass := fanta.password_casuale();
    insert into fanta.utenti (username, nome, password_hash)
    values (v_user, v_nome, extensions.crypt(v_pass, extensions.gen_salt('bf', 8)));
    r := r || jsonb_build_object('nome', v_nome, 'username', v_user, 'password', v_pass);
  end loop;
  return r;
end $$;

create or replace function public.admin_nuova_password(p_token text, p_id int) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_pass text := fanta.password_casuale(); u fanta.utenti;
begin
  perform fanta.solo_admin(p_token);
  update fanta.utenti
  set password_hash = extensions.crypt(v_pass, extensions.gen_salt('bf', 8)), errori = 0, bloccato_fino = null
  where id = p_id and not is_admin returning * into u;
  if u.id is null then raise exception 'Account non trovato.'; end if;
  delete from fanta.sessioni where utente_id = p_id;
  return jsonb_build_object('nome', u.nome, 'username', u.username, 'password', v_pass);
end $$;

-- Password nuove per tutti i giocatori: o cambiano tutte o nessuna.
create or replace function public.admin_rigenera_password(p_token text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare u record; r jsonb := '[]';
begin
  perform fanta.solo_admin(p_token);
  for u in select id from fanta.utenti where not is_admin order by nome, id loop
    r := r || public.admin_nuova_password(p_token, u.id);
  end loop;
  return r;
end $$;

create or replace function public.admin_elimina_account(p_token text, p_id int) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform fanta.solo_admin(p_token);
  delete from fanta.utenti where id = p_id and not is_admin;
end $$;

-- -------------------------------------------------------------- permessi

revoke all on all tables in schema fanta from public, anon, authenticated;
revoke all on all functions in schema fanta from public, anon, authenticated;

do $$
declare f regprocedure;
begin
  for f in select p.oid::regprocedure from pg_proc p
    where p.pronamespace = 'public'::regnamespace and p.proname in (
      'accedi', 'esci', 'stato', 'salva_squadra', 'admin_stato', 'admin_config', 'admin_fase',
      'admin_salva_azione', 'admin_elimina_azione', 'admin_segna', 'admin_azzera_punti',
      'admin_crea_account', 'admin_nuova_password', 'admin_rigenera_password', 'admin_elimina_account')
  loop
    execute format('revoke all on function %s from public', f);
    execute format('grant execute on function %s to anon', f);
  end loop;
end $$;

notify pgrst, 'reload schema';
