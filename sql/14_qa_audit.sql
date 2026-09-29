-- v1.8 read-only QA audit. Tidak mengubah data.

-- 1) Auth linkage akun
select a.id, a.username, a.status, a.auth_user_id, u.email as internal_auth_email
from public.accounts a
left join auth.users u on u.id = a.auth_user_id
order by a.username;

-- 2) Primary phone consistency
select a.username, ap.phone_e164, ap.is_primary, ap.is_verified
from public.accounts a
join public.account_phones ap on ap.account_id = a.id
order by a.username, ap.is_primary desc, ap.phone_e164;

-- 3) Active transaction totals per account/currency
select a.username, t.currency_code, count(*) as transactions, sum(t.amount) as total
from public.accounts a
join public.transactions t on t.account_id = a.id
where t.deleted_at is null
group by a.username, t.currency_code
order by a.username, t.currency_code;

-- 4) Duplicate monthly budget scopes (idealnya 0 rows)
select account_id, currency_code, category_id, subcategory_id, period_start, period_end, count(*) as duplicate_count
from public.budgets
group by account_id, currency_code, category_id, subcategory_id, period_start, period_end
having count(*) > 1
order by duplicate_count desc;

-- 5) Conversation state yang sudah kedaluwarsa tetapi masih pending
select account_id, phone_id, pending_intent, context_expires_at
from public.conversation_state
where pending_intent is not null
  and context_expires_at is not null
  and context_expires_at < now();

-- 6) Message failures terbaru
select account_id, provider, direction, status, error_text, created_at
from public.message_logs
where status = 'failed'
order by created_at desc
limit 50;
