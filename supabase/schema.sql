-- =====================================================================
-- GuíaVisión — esquema Supabase (PostgreSQL) con Row Level Security
-- Ejecutar completo en: Supabase Dashboard → SQL Editor → New query.
-- Requisito: Authentication → Providers → habilitar "Allow anonymous sign-ins".
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Tablas
-- ---------------------------------------------------------------------

-- Perfil y preferencias de cada persona usuaria (id = auth.users.id)
create table if not exists public.profiles (
  id                  uuid primary key references auth.users (id) on delete cascade,
  display_name        text,
  voice_rate          numeric(3,2) not null default 1.00
                        check (voice_rate between 0.50 and 2.00),
  detail_level        text not null default 'normal'
                        check (detail_level in ('breve', 'normal', 'detallado')),
  haptic_sensitivity  text not null default 'media'
                        check (haptic_sensitivity in ('baja', 'media', 'alta')),
  -- Código corto que la persona usuaria comparte con su tutor/familiar para vincularse
  pair_code           text not null unique
                        default upper(substr(md5(random()::text || clock_timestamp()::text), 1, 6)),
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);

-- Vínculos tutor ↔ persona usuaria (se crean solo con la función link_tutor)
create table if not exists public.tutor_links (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references public.profiles (id) on delete cascade,
  tutor_id    uuid not null references auth.users (id) on delete cascade,
  created_at  timestamptz not null default now(),
  unique (user_id, tutor_id),
  check (user_id <> tutor_id)
);

-- Rutas habituales: origen, destino y puntos intermedios
create table if not exists public.saved_routes (
  id                  uuid primary key default gen_random_uuid(),
  user_id             uuid not null references public.profiles (id) on delete cascade,
  name                text not null check (char_length(name) between 1 and 120),
  origin_label        text not null default '',
  origin_lat          double precision check (origin_lat between -90 and 90),
  origin_lng          double precision check (origin_lng between -180 and 180),
  destination_label   text not null default '',
  destination_lat     double precision check (destination_lat between -90 and 90),
  destination_lng     double precision check (destination_lng between -180 and 180),
  -- [{ "lat": -12.04, "lng": -77.03, "label": "Esquina farmacia" }, ...]
  waypoints           jsonb not null default '[]'::jsonb
                        check (jsonb_typeof(waypoints) = 'array'),
  created_at          timestamptz not null default now()
);

-- Recorridos: traza GPS ligera + eventos disparados (id generado en el cliente para upserts offline)
create table if not exists public.trip_logs (
  id          uuid primary key,
  user_id     uuid not null references public.profiles (id) on delete cascade,
  started_at  timestamptz not null default now(),
  ended_at    timestamptz,
  -- [{ "lat": .., "lng": .., "t": 1712345678000, "acc": 12 }, ...]
  trace       jsonb not null default '[]'::jsonb check (jsonb_typeof(trace) = 'array'),
  -- [{ "id": .., "t": .., "type": "ayuda|alerta_brusca|obstaculo|cambio_entorno|anotacion",
  --    "message": .., "lat": .., "lng": .., "clip_path": "<uid>/<clip>.webm" }, ...]
  events      jsonb not null default '[]'::jsonb check (jsonb_typeof(events) = 'array'),
  distance_m  integer not null default 0 check (distance_m >= 0),
  created_at  timestamptz not null default now()
);

-- Anotaciones geolocalizadas del tutor ("Grada rota en esta esquina")
create table if not exists public.tutor_annotations (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references public.profiles (id) on delete cascade,
  tutor_id    uuid references auth.users (id) on delete set null default auth.uid(),
  latitude    double precision not null check (latitude between -90 and 90),
  longitude   double precision not null check (longitude between -180 and 180),
  radius_m    integer not null default 25 check (radius_m between 5 and 500),
  message     text not null check (char_length(message) between 1 and 280),
  -- Ruta en Storage (bucket event-clips), URL https o "local:<id>" para clips solo locales
  clip_url    text,
  created_at  timestamptz not null default now()
);

create index if not exists saved_routes_user_idx       on public.saved_routes (user_id, created_at desc);
create index if not exists trip_logs_user_idx          on public.trip_logs (user_id, started_at desc);
create index if not exists tutor_annotations_user_idx  on public.tutor_annotations (user_id);
create index if not exists tutor_annotations_geo_idx   on public.tutor_annotations (latitude, longitude);
create index if not exists tutor_links_tutor_idx       on public.tutor_links (tutor_id);

-- ---------------------------------------------------------------------
-- 2. Funciones auxiliares
-- ---------------------------------------------------------------------

create or replace function public.touch_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists profiles_touch_updated_at on public.profiles;
create trigger profiles_touch_updated_at
  before update on public.profiles
  for each row execute function public.touch_updated_at();

-- ¿El usuario autenticado es tutor de "target"? (SECURITY DEFINER evita recursión de RLS)
create or replace function public.is_tutor_of(target uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.tutor_links l
    where l.user_id = target and l.tutor_id = auth.uid()
  );
$$;

-- Vincula al usuario autenticado como tutor de quien comparte el código
create or replace function public.link_tutor(code text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  target uuid;
begin
  if auth.uid() is null then
    raise exception 'Se requiere sesión';
  end if;

  select id into target from public.profiles where pair_code = upper(trim(code));
  if target is null then
    raise exception 'Código no válido';
  end if;
  if target = auth.uid() then
    raise exception 'No puede vincularse consigo mismo';
  end if;

  insert into public.tutor_links (user_id, tutor_id)
  values (target, auth.uid())
  on conflict (user_id, tutor_id) do nothing;

  return target;
end;
$$;

-- Crea el perfil automáticamente al registrarse (incluye sesiones anónimas)
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id) values (new.id) on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

revoke all on function public.link_tutor(text) from public, anon;
grant execute on function public.link_tutor(text) to authenticated;
grant execute on function public.is_tutor_of(uuid) to authenticated;

-- ---------------------------------------------------------------------
-- 3. Row Level Security
-- ---------------------------------------------------------------------

alter table public.profiles           enable row level security;
alter table public.tutor_links        enable row level security;
alter table public.saved_routes       enable row level security;
alter table public.trip_logs          enable row level security;
alter table public.tutor_annotations  enable row level security;

-- profiles: la persona usuaria gestiona el suyo; sus tutores pueden verlo y ajustarlo
drop policy if exists profiles_select on public.profiles;
create policy profiles_select on public.profiles
  for select to authenticated
  using (id = auth.uid() or public.is_tutor_of(id));

drop policy if exists profiles_insert on public.profiles;
create policy profiles_insert on public.profiles
  for insert to authenticated
  with check (id = auth.uid());

drop policy if exists profiles_update on public.profiles;
create policy profiles_update on public.profiles
  for update to authenticated
  using (id = auth.uid() or public.is_tutor_of(id))
  with check (id = auth.uid() or public.is_tutor_of(id));

-- tutor_links: visibles para ambas partes; se crean únicamente con link_tutor()
drop policy if exists tutor_links_select on public.tutor_links;
create policy tutor_links_select on public.tutor_links
  for select to authenticated
  using (user_id = auth.uid() or tutor_id = auth.uid());

drop policy if exists tutor_links_delete on public.tutor_links;
create policy tutor_links_delete on public.tutor_links
  for delete to authenticated
  using (user_id = auth.uid() or tutor_id = auth.uid());

-- saved_routes: dueño y tutores vinculados
drop policy if exists saved_routes_all on public.saved_routes;
create policy saved_routes_all on public.saved_routes
  for all to authenticated
  using (user_id = auth.uid() or public.is_tutor_of(user_id))
  with check (user_id = auth.uid() or public.is_tutor_of(user_id));

-- trip_logs: el dueño escribe; los tutores solo leen
drop policy if exists trip_logs_owner_all on public.trip_logs;
create policy trip_logs_owner_all on public.trip_logs
  for all to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

drop policy if exists trip_logs_tutor_select on public.trip_logs;
create policy trip_logs_tutor_select on public.trip_logs
  for select to authenticated
  using (public.is_tutor_of(user_id));

-- tutor_annotations: leen el dueño, el autor y los tutores; escribe el autor (tutor o el propio usuario)
drop policy if exists tutor_annotations_select on public.tutor_annotations;
create policy tutor_annotations_select on public.tutor_annotations
  for select to authenticated
  using (user_id = auth.uid() or tutor_id = auth.uid() or public.is_tutor_of(user_id));

drop policy if exists tutor_annotations_insert on public.tutor_annotations;
create policy tutor_annotations_insert on public.tutor_annotations
  for insert to authenticated
  with check (
    tutor_id = auth.uid()
    and (user_id = auth.uid() or public.is_tutor_of(user_id))
  );

drop policy if exists tutor_annotations_update on public.tutor_annotations;
create policy tutor_annotations_update on public.tutor_annotations
  for update to authenticated
  using (tutor_id = auth.uid() or user_id = auth.uid())
  with check (user_id = auth.uid() or public.is_tutor_of(user_id));

drop policy if exists tutor_annotations_delete on public.tutor_annotations;
create policy tutor_annotations_delete on public.tutor_annotations
  for delete to authenticated
  using (tutor_id = auth.uid() or user_id = auth.uid());

-- ---------------------------------------------------------------------
-- 4. Storage: bucket privado para clips de evento (10 s)
-- Ruta de objeto: <user_id>/<clip_id>.webm
-- ---------------------------------------------------------------------

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('event-clips', 'event-clips', false, 52428800, array['video/webm', 'video/mp4'])
on conflict (id) do nothing;

drop policy if exists event_clips_insert on storage.objects;
create policy event_clips_insert on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'event-clips'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists event_clips_select on storage.objects;
create policy event_clips_select on storage.objects
  for select to authenticated
  using (
    bucket_id = 'event-clips'
    and (
      (storage.foldername(name))[1] = auth.uid()::text
      or public.is_tutor_of(((storage.foldername(name))[1])::uuid)
    )
  );

drop policy if exists event_clips_delete on storage.objects;
create policy event_clips_delete on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'event-clips'
    and (storage.foldername(name))[1] = auth.uid()::text
  );
