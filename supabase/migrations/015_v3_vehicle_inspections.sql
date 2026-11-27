-- Vistorias semanais (fotos + quilometragem + relatório do ChatGPT) e
-- controle de revisão preventiva por quilometragem.
--
-- Nada aqui altera ou apaga dado existente: só cria tabelas/colunas novas e
-- define o intervalo de revisão inicial (20.000 km / alerta 1.000 km) nos
-- veículos BYD que ainda não têm intervalo configurado.

-- 1) Configurações (por empresa/instalação)
alter table public.company_settings add column if not exists inspection_interval_days integer not null default 7
  check (inspection_interval_days between 1 and 90);
alter table public.company_settings add column if not exists inspection_archive_email text;

-- 2) Revisão preventiva no cadastro do veículo. "Próxima revisão (km)"
-- continua sendo vehicles.next_review_km (campo que já existia); aqui só o
-- intervalo, a antecedência do alerta e o registro da última revisão feita.
alter table public.vehicles add column if not exists review_interval_km integer
  check (review_interval_km is null or review_interval_km > 0);
alter table public.vehicles add column if not exists review_alert_km integer not null default 1000
  check (review_alert_km >= 0);
alter table public.vehicles add column if not exists last_review_km integer;
alter table public.vehicles add column if not exists last_review_at date;

update public.vehicles set review_interval_km = 20000
where review_interval_km is null and model ilike '%byd%';

-- 3) Vistorias. Os dados de locatário/contrato/placa ficam também gravados
-- como texto (snapshot) pra o histórico continuar correto mesmo depois de
-- trocar o locatário do veículo.
create table if not exists public.vehicle_inspections (
  id uuid primary key default gen_random_uuid(),
  vehicle_id uuid not null references public.vehicles(id),
  rental_id uuid references public.rentals(id),
  contract_id uuid references public.contracts(id),
  tenant_id uuid references public.tenants(id),
  plate text,
  vehicle_model text,
  tenant_name text,
  contract_number text,
  inspection_date date not null,
  km integer,
  previous_inspection_id uuid references public.vehicle_inspections(id),
  previous_km integer,
  previous_date date,
  photo_source text check (photo_source in ('presencial', 'locatario')),
  observations text,
  review_snapshot jsonb,
  status text not null default 'Rascunho' check (status in ('Rascunho', 'Aguardando relatório', 'Concluída')),
  created_by uuid references auth.users(id),
  created_by_email text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  exported_at timestamptz,
  report_path text,
  report_filename text,
  report_original_filename text,
  report_imported_at timestamptz,
  concluded_at timestamptz,
  concluded_by uuid references auth.users(id),
  concluded_by_email text,
  photos_deleted_at timestamptz,
  archive_status text check (archive_status in ('Atual', 'Pendente', 'Arquivado', 'Falha')),
  archive_attempts integer not null default 0,
  archive_error text,
  archived_at timestamptz,
  archive_email_to text,
  archive_email_id text,
  report_deleted_at timestamptz
);

create index if not exists vehicle_inspections_vehicle_idx on public.vehicle_inspections (vehicle_id, inspection_date desc);
-- Uma vistoria em andamento por veículo de cada vez.
create unique index if not exists vehicle_inspections_one_open
  on public.vehicle_inspections (vehicle_id) where status in ('Rascunho', 'Aguardando relatório');

create table if not exists public.vehicle_inspection_photos (
  id uuid primary key default gen_random_uuid(),
  inspection_id uuid not null references public.vehicle_inspections(id) on delete cascade,
  slot smallint not null check (slot between 1 and 10),
  storage_path text not null unique,
  mime_type text,
  file_size_bytes integer,
  original_filename text,
  captured_at timestamp,
  gps_lat double precision,
  gps_lng double precision,
  uploaded_at timestamptz not null default now(),
  uploaded_by uuid references auth.users(id),
  unique (inspection_id, slot)
);

-- 4) RLS: mesmo padrão das tabelas de negócio (usuários autenticados da
-- própria instalação). Apagar: só rascunho de vistoria; fotos podem ser
-- trocadas/removidas antes da conclusão.
alter table public.vehicle_inspections enable row level security;
alter table public.vehicle_inspection_photos enable row level security;

drop policy if exists vehicle_inspections_select on public.vehicle_inspections;
create policy vehicle_inspections_select on public.vehicle_inspections for select to authenticated using (true);
drop policy if exists vehicle_inspections_insert on public.vehicle_inspections;
create policy vehicle_inspections_insert on public.vehicle_inspections for insert to authenticated with check (true);
drop policy if exists vehicle_inspections_update on public.vehicle_inspections;
create policy vehicle_inspections_update on public.vehicle_inspections for update to authenticated using (true) with check (true);
drop policy if exists vehicle_inspections_delete on public.vehicle_inspections;
create policy vehicle_inspections_delete on public.vehicle_inspections for delete to authenticated using (status = 'Rascunho');

drop policy if exists vehicle_inspection_photos_select on public.vehicle_inspection_photos;
create policy vehicle_inspection_photos_select on public.vehicle_inspection_photos for select to authenticated using (true);
drop policy if exists vehicle_inspection_photos_insert on public.vehicle_inspection_photos;
create policy vehicle_inspection_photos_insert on public.vehicle_inspection_photos for insert to authenticated with check (true);
drop policy if exists vehicle_inspection_photos_update on public.vehicle_inspection_photos;
create policy vehicle_inspection_photos_update on public.vehicle_inspection_photos for update to authenticated using (true) with check (true);
drop policy if exists vehicle_inspection_photos_delete on public.vehicle_inspection_photos;
create policy vehicle_inspection_photos_delete on public.vehicle_inspection_photos for delete to authenticated using (true);

-- 5) Storage: o bucket privado "documents" não permitia apagar nada (dossiê
-- é imutável). Só a pasta inspections/ passa a permitir apagar, pra trocar
-- uma foto/relatório antes da conclusão e liberar as fotos depois que o
-- relatório final (que as contém) foi confirmado. O resto do bucket continua
-- sem exclusão.
drop policy if exists documents_inspections_delete on storage.objects;
create policy documents_inspections_delete
  on storage.objects for delete to authenticated
  using (bucket_id = 'documents' and name like 'inspections/%');
