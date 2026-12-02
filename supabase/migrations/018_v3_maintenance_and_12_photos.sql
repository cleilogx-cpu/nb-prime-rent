-- 018: Vistoria com 12 registros (chave/controle e kit de reparo de pneus) +
-- menu Manutenção (revisões periódicas e manutenções gerais).
-- Só AMPLIA: nada existente é apagado; vistorias antigas (10 fotos) continuam valendo.

-- 1) Vistoria: 12 registros. As já existentes ficam com required_photos = 10.
do $$
declare c record;
begin
  for c in
    select conname from pg_constraint
    where conrelid = 'public.vehicle_inspection_photos'::regclass and contype = 'c'
      and pg_get_constraintdef(oid) ilike '%slot%'
  loop
    execute format('alter table public.vehicle_inspection_photos drop constraint %I', c.conname);
  end loop;
end $$;
alter table public.vehicle_inspection_photos add constraint vehicle_inspection_photos_slot_check check (slot between 1 and 12);

alter table public.vehicle_inspections add column if not exists required_photos smallint not null default 10
  check (required_photos in (10, 12));
alter table public.vehicle_inspections alter column required_photos set default 12;
-- Acessório ausente (11 chave/controle, 12 kit de reparo): {"11": "observação"}
alter table public.vehicle_inspections add column if not exists accessories_missing jsonb not null default '{}'::jsonb;

-- 2) Revisão por marco: a revisão "de 20.000 km" vale mesmo feita aos 19.800.
alter table public.vehicles add column if not exists last_review_milestone_km integer;
update public.vehicles set last_review_milestone_km = last_review_km
where last_review_milestone_km is null and last_review_km is not null;

-- 3) Registros de manutenção (histórico por veículo)
create table if not exists public.maintenance_records (
  id uuid primary key default gen_random_uuid(),
  vehicle_id uuid not null references public.vehicles(id),
  category text not null check (category in ('revisao_periodica', 'manutencao_geral')),
  maintenance_type text not null,
  performed_at date not null,
  km integer not null check (km >= 0),
  workshop text,
  description text,
  parts_replaced text,
  total_amount numeric(12,2) not null default 0 check (total_amount >= 0),
  -- Só revisão periódica: marco que foi cumprido (ex.: 20000).
  review_milestone_km integer check (review_milestone_km is null or review_milestone_km > 0),
  notes text,
  created_by uuid references auth.users(id),
  created_by_email text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (category <> 'revisao_periodica' or review_milestone_km is not null)
);
create index if not exists maintenance_records_vehicle_idx on public.maintenance_records (vehicle_id, performed_at desc);
-- Um marco de revisão só pode ser registrado uma vez por veículo.
create unique index if not exists maintenance_records_milestone_unique
  on public.maintenance_records (vehicle_id, review_milestone_km)
  where category = 'revisao_periodica' and review_milestone_km is not null;

-- 4) Custos: o valor da manutenção é UM lançamento em expenses, ligado ao
-- registro (sem duplicar). Apagar a manutenção geral apaga o custo junto.
alter table public.expenses add column if not exists maintenance_record_id uuid unique
  references public.maintenance_records(id) on delete cascade;

alter table public.maintenance_records enable row level security;
drop policy if exists maintenance_records_select on public.maintenance_records;
create policy maintenance_records_select on public.maintenance_records for select to authenticated using (true);
drop policy if exists maintenance_records_insert on public.maintenance_records;
create policy maintenance_records_insert on public.maintenance_records for insert to authenticated with check (true);
drop policy if exists maintenance_records_update on public.maintenance_records;
create policy maintenance_records_update on public.maintenance_records for update to authenticated using (true) with check (true);
-- Revisão periódica faz parte do histórico: não se apaga (corrige-se editando).
drop policy if exists maintenance_records_delete on public.maintenance_records;
create policy maintenance_records_delete on public.maintenance_records for delete to authenticated using (category = 'manutencao_geral');

select (select count(*) from information_schema.columns where table_name = 'vehicle_inspections' and column_name in ('required_photos', 'accessories_missing')) as colunas_vistoria,
       (select count(*) from information_schema.tables where table_name = 'maintenance_records') as tabela_manutencao,
       (select count(*) from information_schema.columns where table_name = 'expenses' and column_name = 'maintenance_record_id') as coluna_custos,
       (select count(*) from public.vehicle_inspections where required_photos = 10) as vistorias_antigas;
