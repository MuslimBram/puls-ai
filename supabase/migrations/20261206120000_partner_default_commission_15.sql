-- Default referral commission: 15% of the referred Business Owner's first payment (see generate-commissions).
alter table public.partner_accounts alter column commission_rate set default 15;
