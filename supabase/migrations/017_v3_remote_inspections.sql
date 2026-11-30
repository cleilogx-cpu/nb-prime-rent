-- 017: Vistoria remota por link (o locatário tira as fotos pelo celular).
-- Só AMPLIA o módulo de Vistorias: nada existente é alterado ou apagado.

-- 1) Agenda das vistorias (Configurações -> Vistorias)
alter table public.company_settings add column if not exists inspection_frequency text not null default 'semanal'
  check (inspection_frequency in ('semanal', 'quinzenal'));
alter table public.company_settings add column if not exists inspection_reference text not null default 'dia_fixo'
  check (inspection_reference in ('dia_fixo', 'inicio_locacao'));
alter table public.company_settings add column if not exists inspection_weekday smallint not null default 1
  check (inspection_weekday between 0 and 6);
-- Data de implantação: nenhuma pendência é criada para datas anteriores.
alter table public.company_settings add column if not exists inspection_schedule_start date;
update public.company_settings set inspection_schedule_start = current_date + 1 where inspection_schedule_start is null;

-- 2) Vistoria: presencial (como hoje) ou remota (pelo link)
alter table public.vehicle_inspections add column if not exists mode text not null default 'presencial'
  check (mode in ('presencial', 'remota'));
alter table public.vehicle_inspections add column if not exists scheduled_date date;
alter table public.vehicle_inspections add column if not exists link_sent_at timestamptz;
alter table public.vehicle_inspections add column if not exists remote_submitted_at timestamptz;

-- 3) Links de vistoria: identificador aleatório de 256 bits, validade,
-- envio único, revogação. Só usuários logados do sistema leem/criam; o
-- locatário NUNCA acessa o banco -- tudo passa pelo servidor
-- (api/remote-inspection.js), que confere o link a cada passo.
create table if not exists public.vehicle_inspection_links (
  id uuid primary key default gen_random_uuid(),
  inspection_id uuid not null references public.vehicle_inspections(id) on delete cascade,
  token text not null unique check (char_length(token) = 43),
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  created_by uuid references auth.users(id),
  revoked_at timestamptz,
  used_at timestamptz,
  last_access_at timestamptz
);
create index if not exists vehicle_inspection_links_inspection_idx on public.vehicle_inspection_links (inspection_id);
-- No máximo um link válido por vistoria.
create unique index if not exists vehicle_inspection_links_one_active
  on public.vehicle_inspection_links (inspection_id) where revoked_at is null and used_at is null;

alter table public.vehicle_inspection_links enable row level security;
drop policy if exists vehicle_inspection_links_select on public.vehicle_inspection_links;
create policy vehicle_inspection_links_select on public.vehicle_inspection_links for select to authenticated using (true);
drop policy if exists vehicle_inspection_links_insert on public.vehicle_inspection_links;
create policy vehicle_inspection_links_insert on public.vehicle_inspection_links for insert to authenticated with check (true);
drop policy if exists vehicle_inspection_links_update on public.vehicle_inspection_links;
create policy vehicle_inspection_links_update on public.vehicle_inspection_links for update to authenticated using (true) with check (true);
