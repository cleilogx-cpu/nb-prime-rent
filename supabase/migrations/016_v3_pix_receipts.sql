-- 016: Importar comprovante Pix em Recebimentos.
-- Guarda só os dados estruturados da transação (nunca o arquivo nem o texto
-- do comprovante) e impede lançar duas vezes o mesmo Pix.

alter table public.rental_payments add column if not exists pix_transaction_id text;
alter table public.rental_payments add column if not exists pix_payer_name text;
alter table public.rental_payments add column if not exists pix_payer_document text;
alter table public.rental_payments add column if not exists pix_payer_bank text;
alter table public.rental_payments add column if not exists pix_transaction_at timestamptz;

-- Mesmo identificador não pode existir em dois recebimentos válidos
-- (um recebimento cancelado libera o identificador para novo lançamento).
create unique index if not exists ux_rental_payments_pix_transaction
  on public.rental_payments (pix_transaction_id)
  where pix_transaction_id is not null and is_cancelled = false;

-- Nomes que recebem os Pix da locadora (um por linha) -- usado para avisar
-- quando o comprovante é de um Pix para outra pessoa.
alter table public.company_settings add column if not exists pix_receiver_names text;

update public.company_settings
   set pix_receiver_names = 'Cleideilson Nogueira Santos' || chr(10) || 'Edson Amorim Barroso'
 where pix_receiver_names is null;
