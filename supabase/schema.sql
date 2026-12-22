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

create table if not exists fanta.concorrenti (
  id int generated always as identity primary key,
  nome text not null,
  descrizione text not null default '',
  costo int not null check (costo >= 0)
);

create table if not exists fanta.bonus (
  id int generated always as identity primary key,
  nome text not null,
  punti int not null check (punti <> 0)
);

create table if not exists fanta.assegnazioni (
  id int generated always as identity primary key,
  concorrente_id int not null references fanta.concorrenti on delete cascade,
  bonus_id int not null references fanta.bonus on delete cascade,
  creato timestamptz not null default now()
);

create table if not exists fanta.squadre (
  utente_id int primary key references fanta.utenti on delete cascade,
  nome text not null,
  capitano_id int references fanta.concorrenti on delete set null,
  aggiornata timestamptz not null default now()
);

create table if not exists fanta.membri (
  utente_id int not null references fanta.squadre on delete cascade,
  concorrente_id int not null references fanta.concorrenti on delete cascade,
  primary key (utente_id, concorrente_id)
);

alter table fanta.config enable row level security;
alter table fanta.utenti enable row level security;
alter table fanta.sessioni enable row level security;
alter table fanta.concorrenti enable row level security;
alter table fanta.bonus enable row level security;
alter table fanta.assegnazioni enable row level security;
alter table fanta.squadre enable row level security;
alter table fanta.membri enable row level security;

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

create or replace function fanta.punti_concorrente(p_id int) returns int
language sql stable set search_path = '' as $$
  select coalesce(sum(b.punti), 0)::int
  from fanta.assegnazioni a join fanta.bonus b on b.id = a.bonus_id
  where a.concorrente_id = p_id
$$;

create or replace function fanta.squadra(p_utente int) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'nome', s.nome, 'capitano', s.capitano_id,
    'membri', coalesce((select jsonb_agg(m.concorrente_id order by m.concorrente_id)
                        from fanta.membri m where m.utente_id = s.utente_id), '[]'))
  from fanta.squadre s where s.utente_id = p_utente
$$;

create or replace function fanta.classifica() returns jsonb
language sql stable set search_path = '' as $$
  with p as (
    select c.id, fanta.punti_concorrente(c.id) as punti from fanta.concorrenti c
  ), t as (
    select s.utente_id, s.nome as squadra, u.nome as giocatore,
      coalesce(sum(p.punti * case when p.id = s.capitano_id
        then (select moltiplicatore from fanta.config) else 1 end), 0)::int as punti
    from fanta.squadre s
    join fanta.utenti u on u.id = s.utente_id
    left join fanta.membri m on m.utente_id = s.utente_id
    left join p on p.id = m.concorrente_id
    group by s.utente_id, s.nome, u.nome
  ), r as (
    select *, rank() over (order by punti desc) as posizione from t
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'posizione', posizione, 'utente', utente_id, 'squadra', squadra,
    'giocatore', giocatore, 'punti', punti,
    'rosa', fanta.squadra(utente_id)) order by posizione, squadra), '[]')
  from r
$$;

create or replace function fanta.elenco_concorrenti(con_punti boolean) returns jsonb
language sql stable set search_path = '' as $$
  select coalesce(jsonb_agg(
    jsonb_build_object('id', c.id, 'nome', c.nome, 'descrizione', c.descrizione, 'costo', c.costo)
    || case when con_punti then jsonb_build_object(
      'punti', fanta.punti_concorrente(c.id),
      'azioni', coalesce((select jsonb_agg(jsonb_build_object('nome', b.nome, 'punti', b.punti) order by a.id)
        from fanta.assegnazioni a join fanta.bonus b on b.id = a.bonus_id
        where a.concorrente_id = c.id), '[]'))
      else '{}' end
    order by c.costo desc, c.nome), '[]')
  from fanta.concorrenti c
$$;

create or replace function fanta.elenco_bonus() returns jsonb
language sql stable set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'nome', nome, 'punti', punti)
    order by punti desc, nome), '[]') from fanta.bonus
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
    'concorrenti', fanta.elenco_concorrenti(v_pub),
    'bonus', fanta.elenco_bonus(),
    'squadra', fanta.squadra(u.id),
    'classifica', case when v_pub then fanta.classifica() end);
end $$;

create or replace function public.salva_squadra(
  p_token text, p_nome text, p_membri int[], p_capitano int) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  u fanta.utenti := fanta.chi(p_token);
  c fanta.config;
  v_membri int[];
  v_trovati int;
  v_costo int;
begin
  select * into c from fanta.config for share;
  if c.fase <> 'aperte' then raise exception 'Le squadre sono chiuse: non si puo'' piu'' modificare.'; end if;
  if length(trim(coalesce(p_nome, ''))) not between 1 and 40 then
    raise exception 'Il nome della squadra deve avere da 1 a 40 caratteri.';
  end if;
  select array_agg(distinct x) into v_membri from unnest(p_membri) x where x is not null;
  if coalesce(cardinality(v_membri), 0) <> c.dimensione then
    raise exception 'Devi scegliere esattamente % concorrenti.', c.dimensione;
  end if;
  select count(*), sum(costo) into v_trovati, v_costo from fanta.concorrenti where id = any (v_membri);
  if v_trovati <> c.dimensione then raise exception 'Un concorrente non esiste piu''. Ricarica la pagina.'; end if;
  if v_costo > c.budget then raise exception 'Hai superato il budget: % su %.', v_costo, c.budget; end if;
  if p_capitano is null or p_capitano <> all (v_membri) then
    raise exception 'Scegli il capitano tra i tuoi concorrenti.';
  end if;
  insert into fanta.squadre (utente_id, nome, capitano_id) values (u.id, trim(p_nome), p_capitano)
  on conflict (utente_id) do update
    set nome = excluded.nome, capitano_id = excluded.capitano_id, aggiornata = now();
  delete from fanta.membri where utente_id = u.id;
  insert into fanta.membri select u.id, x from unnest(v_membri) x;
  return fanta.squadra(u.id);
end $$;

-- ------------------------------------------------------- funzioni admin

create or replace function public.admin_stato(p_token text) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  perform fanta.solo_admin(p_token);
  return jsonb_build_object(
    'config', fanta.config_json(),
    'concorrenti', fanta.elenco_concorrenti(true),
    'bonus', fanta.elenco_bonus(),
    'classifica', fanta.classifica(),
    'assegnazioni', coalesce((select jsonb_agg(jsonb_build_object(
        'id', a.id, 'concorrente', c.nome, 'bonus', b.nome, 'punti', b.punti, 'quando', a.creato) order by a.id desc)
      from fanta.assegnazioni a
      join fanta.concorrenti c on c.id = a.concorrente_id
      join fanta.bonus b on b.id = a.bonus_id), '[]'),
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

create or replace function public.admin_salva_concorrente(
  p_token text, p_id int, p_nome text, p_descrizione text, p_costo int) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform fanta.solo_admin(p_token);
  if trim(coalesce(p_nome, '')) = '' then raise exception 'Il nome e'' obbligatorio.'; end if;
  if p_id is null then
    insert into fanta.concorrenti (nome, descrizione, costo)
    values (trim(p_nome), trim(coalesce(p_descrizione, '')), p_costo);
  else
    update fanta.concorrenti
    set nome = trim(p_nome), descrizione = trim(coalesce(p_descrizione, '')), costo = p_costo
    where id = p_id;
  end if;
end $$;

create or replace function public.admin_elimina_concorrente(p_token text, p_id int) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform fanta.solo_admin(p_token);
  delete from fanta.concorrenti where id = p_id;
end $$;

create or replace function public.admin_salva_bonus(
  p_token text, p_id int, p_nome text, p_punti int) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform fanta.solo_admin(p_token);
  if trim(coalesce(p_nome, '')) = '' then raise exception 'Il nome e'' obbligatorio.'; end if;
  if coalesce(p_punti, 0) = 0 then raise exception 'I punti devono essere diversi da zero.'; end if;
  if p_id is null then
    insert into fanta.bonus (nome, punti) values (trim(p_nome), p_punti);
  else
    update fanta.bonus set nome = trim(p_nome), punti = p_punti where id = p_id;
  end if;
end $$;

create or replace function public.admin_elimina_bonus(p_token text, p_id int) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform fanta.solo_admin(p_token);
  delete from fanta.bonus where id = p_id;
end $$;

create or replace function public.admin_assegna(p_token text, p_concorrente int, p_bonus int) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform fanta.solo_admin(p_token);
  insert into fanta.assegnazioni (concorrente_id, bonus_id) values (p_concorrente, p_bonus);
end $$;

create or replace function public.admin_annulla(p_token text, p_id int) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform fanta.solo_admin(p_token);
  delete from fanta.assegnazioni where id = p_id;
end $$;

create or replace function public.admin_azzera_punti(p_token text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform fanta.solo_admin(p_token);
  delete from fanta.assegnazioni where true;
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
      'admin_salva_concorrente', 'admin_elimina_concorrente', 'admin_salva_bonus',
      'admin_elimina_bonus', 'admin_assegna', 'admin_annulla', 'admin_azzera_punti',
      'admin_crea_account', 'admin_nuova_password', 'admin_elimina_account')
  loop
    execute format('revoke all on function %s from public', f);
    execute format('grant execute on function %s to anon', f);
  end loop;
end $$;

notify pgrst, 'reload schema';
