-- ============================================================
-- WA Expense v1.10.2 — taxonomy migration based on the ACTUAL
-- category tree already present in this project.
--
-- Why v1.10.2:
-- - Existing DB already has social_gifts as a parent and social_family
--   as its child. We preserve that hierarchy instead of trying to create
--   a second global slug called social_family.
-- - Reuses existing categories wherever possible.
-- - Adds only globally-unique missing slugs.
-- - Imports legacy staging rows idempotently.
-- - Moves active NULL/Lainnya transactions out of catch-all categories.
-- - Deactivates Lainnya instead of hard-deleting rows referenced by FKs.
--
-- Safe to rerun.
-- Run the WHOLE file once in Supabase SQL Editor.
-- ============================================================

begin;

-- ---------- 0. PREFLIGHT / ACTUAL TREE GUARDS ----------
-- This project uses a system-wide unique slug namespace for global categories.
-- The known existing social_family row MUST remain a child of social_gifts.
do $$
declare
  v_parent_slug text;
begin
  select p.slug
    into v_parent_slug
  from public.categories c
  left join public.categories p on p.id = c.parent_id
  where c.account_id is null
    and c.slug = 'social_family'
  limit 1;

  if v_parent_slug is not null and v_parent_slug <> 'social_gifts' then
    raise exception
      'Unexpected taxonomy: slug social_family belongs under %, expected social_gifts',
      v_parent_slug;
  end if;
end $$;

-- ---------- 1. NORMALIZE DISPLAY NAMES OF EXISTING MAIN CATEGORIES ----------
with labels(slug, name) as (
  values
    ('administration', 'Administrasi & Dokumen'),
    ('shopping',       'Belanja & Kebutuhan'),
    ('entertainment',  'Hiburan & Rekreasi'),
    ('health',         'Kesehatan'),
    ('subscriptions',  'Langganan'),
    ('food_drink',     'Makanan & Minuman'),
    ('education',      'Pendidikan'),
    ('personal_care',  'Perawatan Diri'),
    ('travel',         'Perjalanan'),
    ('social_gifts',   'Sosial, Hadiah & Keluarga'),
    ('utilities',      'Tagihan & Utilitas'),
    ('housing',        'Tempat Tinggal & Rumah'),
    ('transfer_person','Transfer ke Orang'),
    ('transport',      'Transportasi')
)
update public.categories c
set name = l.name,
    is_active = true
from labels l
where c.account_id is null
  and c.parent_id is null
  and c.slug = l.slug;

-- ---------- 2. ADD ONLY TWO MISSING MAIN CATEGORIES ----------
-- Prefixes avoid collisions with old child slugs and make their role explicit.
with seed(slug, name, icon) as (
  values
    ('expense_finance',       'Keuangan & Cicilan', 'wallet-cards'),
    ('expense_work_business', 'Kerja & Usaha',      'briefcase-business')
)
insert into public.categories (account_id, parent_id, name, slug, icon, source, is_active)
select null, null, s.name, s.slug, s.icon, 'system', true
from seed s
where not exists (
  select 1
  from public.categories c
  where c.account_id is null
    and c.slug = s.slug
);

-- ---------- 3. IMPROVE LABELS OF EXISTING SUBCATEGORIES ----------
with labels(slug, name) as (
  values
    ('food_delivery',          'Pesan Antar'),
    ('food_grocery',           'Bahan Makanan'),
    ('food_coffee',            'Kopi & Kafe'),
    ('food_dining',            'Makan di Luar'),
    ('food_beverage',          'Minuman'),
    ('food_snack',             'Jajan & Camilan'),
    ('shopping_daily',         'Kebutuhan Harian'),
    ('shopping_marketplace',   'Marketplace & Belanja Online'),
    ('shopping_clothing',      'Pakaian & Fashion'),
    ('shopping_household',     'Peralatan & Kebutuhan Rumah'),
    ('shopping_electronics',   'Elektronik & Peralatan'),
    ('transport_fuel',         'Bensin & BBM'),
    ('transport_ride_hailing', 'Ojek Online'),
    ('personal_toiletries',    'Toiletries & Sabun'),
    ('social_donation',        'Sumbangan & Donasi'),
    ('social_family',          'Kebutuhan Keluarga')
)
update public.categories c
set name = l.name,
    is_active = true
from labels l
where c.account_id is null
  and c.slug = l.slug;

-- ---------- 4. ADD DETAILED SUBCATEGORIES UNDER EXISTING PARENTS ----------
with seed(parent_slug, slug, name) as (
  values
    ('food_drink', 'food_produce', 'Buah & Sayur'),
    ('food_drink', 'food_protein', 'Daging, Ikan & Telur'),
    ('food_drink', 'food_cooking', 'Bumbu & Bahan Masak'),

    ('transport', 'transport_vehicle_care',  'Cuci & Perawatan Kendaraan'),
    ('transport', 'transport_vehicle_parts', 'Aksesori & Suku Cadang'),

    ('shopping', 'shopping_minimarket', 'Minimarket & Supermarket'),
    ('shopping', 'shopping_decor',      'Dekorasi & Aksesori Rumah'),
    ('shopping', 'shopping_mixed',      'Belanja Campuran'),
    ('shopping', 'shopping_tailoring',  'Jahit & Permak Pakaian'),

    ('utilities', 'utilities_gas', 'Gas'),

    ('health', 'health_vitamins',   'Vitamin & Suplemen'),
    ('health', 'health_clinic_lab', 'Klinik, Lab & Pemeriksaan'),

    ('personal_care', 'personal_haircare',  'Perawatan Rambut'),
    ('personal_care', 'personal_bodycare',  'Body Care & Spa'),
    ('personal_care', 'personal_fragrance', 'Parfum & Kosmetik'),

    ('housing', 'housing_laundry',  'Laundry'),
    ('housing', 'housing_ironing',  'Setrika'),
    ('housing', 'housing_cleaning', 'Kebersihan Rumah'),
    ('housing', 'housing_waste',    'Sampah'),
    ('housing', 'housing_linen',    'Seprai & Perlengkapan Kamar'),

    ('social_gifts', 'social_religious',   'Kegiatan Keagamaan'),
    ('social_gifts', 'social_bereavement', 'Kedukaan & Melayat'),

    ('administration', 'admin_license',      'SIM, Izin & Dokumen'),
    ('administration', 'admin_registration', 'Pendaftaran & Administrasi'),
    ('administration', 'admin_printing',     'Cetak Dokumen & Administrasi'),

    ('expense_finance', 'finance_installment', 'Cicilan'),
    ('expense_finance', 'finance_other_fees',  'Biaya Keuangan Lain'),

    ('expense_work_business', 'business_payroll',    'Gaji & Upah'),
    ('expense_work_business', 'business_printing',   'Cetak, Spanduk & Promosi'),
    ('expense_work_business', 'business_operations', 'Operasional Usaha')
)
insert into public.categories (account_id, parent_id, name, slug, source, is_active)
select null, p.id, s.name, s.slug, 'system', true
from seed s
join public.categories p
  on p.account_id is null
 and p.parent_id is null
 and p.slug = s.parent_slug
where not exists (
  -- IMPORTANT: global slugs are unique across the WHOLE category tree,
  -- not only within one parent.
  select 1
  from public.categories c
  where c.account_id is null
    and c.slug = s.slug
);

-- ---------- 5. DETERMINISTIC KEYWORD RULES ----------
-- No temporary staging relation is used here; this is intentionally SQL-Editor safe.
with seed(term, parent_slug, sub_slug, priority) as (
  values
  ('sate','food_drink','food_dining',150),
  ('bakso','food_drink','food_dining',150),
  ('soto','food_drink','food_dining',150),
  ('pecel','food_drink','food_dining',150),
  ('makan pagi','food_drink','food_dining',160),
  ('makan siang','food_drink','food_dining',160),
  ('makan malam','food_drink','food_dining',160),
  ('nasi goreng','food_drink','food_dining',150),
  ('martabak','food_drink','food_snack',150),
  ('pisang goreng','food_drink','food_snack',150),
  ('pisang gapit','food_drink','food_snack',150),
  ('kue','food_drink','food_snack',130),
  ('keripik','food_drink','food_snack',150),
  ('lupis','food_drink','food_snack',150),
  ('kopi','food_drink','food_coffee',160),
  ('ronde','food_drink','food_beverage',150),
  ('beras','food_drink','food_grocery',160),
  ('susu','food_drink','food_grocery',140),
  ('roti','food_drink','food_grocery',140),
  ('bumbu','food_drink','food_cooking',170),
  ('bawang','food_drink','food_cooking',170),
  ('minyak goreng','food_drink','food_cooking',170),
  ('sayur','food_drink','food_produce',170),
  ('buah','food_drink','food_produce',170),
  ('petai','food_drink','food_produce',160),
  ('ayam','food_drink','food_protein',170),
  ('ikan','food_drink','food_protein',170),
  ('iwak','food_drink','food_protein',170),
  ('telor','food_drink','food_protein',170),
  ('telur','food_drink','food_protein',170),

  ('bensin','transport','transport_fuel',220),
  ('pertalite','transport','transport_fuel',220),
  ('pertamax','transport','transport_fuel',220),
  ('solar','transport','transport_fuel',220),
  ('parkir','transport','transport_parking',210),
  ('tol','transport','transport_toll',210),
  ('grab','transport','transport_ride_hailing',180),
  ('gojek','transport','transport_ride_hailing',180),
  ('cuci mobil','transport','transport_vehicle_care',230),
  ('cuci motor','transport','transport_vehicle_care',230),
  ('jok sepeda motor','transport','transport_vehicle_parts',230),
  ('jok sepeda listrik','transport','transport_vehicle_parts',230),
  ('suku cadang','transport','transport_vehicle_parts',200),

  ('indomaret','shopping','shopping_minimarket',180),
  ('alfamart','shopping','shopping_minimarket',180),
  ('shopee','shopping','shopping_marketplace',180),
  ('tokopedia','shopping','shopping_marketplace',180),
  ('baju','shopping','shopping_clothing',180),
  ('celana','shopping','shopping_clothing',180),
  ('jahit baju','shopping','shopping_tailoring',220),
  ('permak','shopping','shopping_tailoring',200),
  ('hiasan','shopping','shopping_decor',190),
  ('plastik','shopping','shopping_daily',150),
  ('regulator','shopping','shopping_household',170),
  ('mcb','shopping','shopping_electronics',190),
  ('sabun','shopping','shopping_daily',100),

  ('token listrik','utilities','utilities_electricity',240),
  ('listrik','utilities','utilities_electricity',190),
  ('wifi','utilities','utilities_internet',220),
  ('internet','utilities','utilities_internet',190),
  ('paket data','utilities','utilities_mobile_data',220),
  ('kartu sim','utilities','utilities_mobile_data',210),
  ('pulsa','utilities','utilities_phone_credit',220),
  ('beli gas','utilities','utilities_gas',200),
  ('tabung gas','utilities','utilities_gas',200),

  ('obat','health','health_medicine',220),
  ('pencahar','health','health_medicine',230),
  ('vitamin','health','health_vitamins',220),
  ('redoxon','health','health_vitamins',230),
  ('klinik','health','health_clinic_lab',200),
  ('laboratorium','health','health_clinic_lab',200),

  ('serum rambut','personal_care','personal_haircare',230),
  ('cream rambut','personal_care','personal_haircare',230),
  ('krim rambut','personal_care','personal_haircare',230),
  ('lulur','personal_care','personal_bodycare',220),
  ('luluran','personal_care','personal_bodycare',220),
  ('parfum','personal_care','personal_fragrance',150),
  ('toiletries','personal_care','personal_toiletries',190),

  ('laundry','housing','housing_laundry',230),
  ('loundry','housing','housing_laundry',230),
  ('setrika','housing','housing_ironing',230),
  ('setrikaan','housing','housing_ironing',230),
  ('sampah','housing','housing_waste',240),
  ('seprai','housing','housing_linen',230),

  ('sumbangan','social_gifts','social_donation',220),
  ('donasi','social_gifts','social_donation',220),
  ('maulid','social_gifts','social_religious',230),
  ('melayat','social_gifts','social_bereavement',240),
  ('kubur','social_gifts','social_bereavement',200),
  ('jajan adit','social_gifts','social_family',210),
  ('jajan aji','social_gifts','social_family',210),
  ('jajan mama','social_gifts','social_family',210),

  ('ujian','education','education_exam',220),
  ('kursus','education','education_course',200),
  ('buku','education','education_books',190),
  ('alat tulis','education','education_stationery',200),

  ('buat sim','administration','admin_license',250),
  ('perpanjang sim','administration','admin_license',250),
  ('pendaftaran','administration','admin_registration',160),

  ('cicilan','expense_finance','finance_installment',240),

  ('gaji','expense_work_business','business_payroll',220),
  ('upah karyawan','expense_work_business','business_payroll',230),
  ('spanduk','expense_work_business','business_printing',240),
  ('banner','expense_work_business','business_printing',220)
),
resolved as (
  select
    s.term,
    s.priority,
    main.id as category_id,
    sub.id as subcategory_id
  from seed s
  join public.categories main
    on main.account_id is null
   and main.parent_id is null
   and main.slug = s.parent_slug
  join public.categories sub
    on sub.account_id is null
   and sub.parent_id = main.id
   and sub.slug = s.sub_slug
),
updated as (
  update public.keyword_rules kr
  set category_id = r.category_id,
      subcategory_id = r.subcategory_id,
      source = 'system',
      priority = r.priority,
      confidence = 0.98,
      is_active = true
  from resolved r
  where kr.account_id is null
    and lower(kr.normalized_term) = lower(r.term)
  returning lower(kr.normalized_term) as normalized_term
)
insert into public.keyword_rules (
  account_id, term, normalized_term, match_type,
  category_id, subcategory_id, source, priority, confidence, is_active
)
select
  null, r.term, lower(r.term), 'contains',
  r.category_id, r.subcategory_id, 'system', r.priority, 0.98, true
from resolved r
where not exists (
  select 1
  from updated u
  where u.normalized_term = lower(r.term)
)
and not exists (
  select 1
  from public.keyword_rules kr
  where kr.account_id is null
    and lower(kr.normalized_term) = lower(r.term)
);

-- ---------- 6. MERCHANT RULES ----------
with seed(term, canonical_merchant, parent_slug, sub_slug, priority) as (
  values
  ('indomaret','Indomaret','shopping','shopping_minimarket',180),
  ('alfamart','Alfamart','shopping','shopping_minimarket',180),
  ('shopee','Shopee','shopping','shopping_marketplace',180),
  ('tokopedia','Tokopedia','shopping','shopping_marketplace',180),
  ('grab','Grab','transport','transport_ride_hailing',160),
  ('gojek','Gojek','transport','transport_ride_hailing',160)
),
resolved as (
  select
    s.term,
    s.canonical_merchant,
    s.priority,
    main.id as category_id,
    sub.id as subcategory_id
  from seed s
  join public.categories main
    on main.account_id is null
   and main.parent_id is null
   and main.slug = s.parent_slug
  join public.categories sub
    on sub.account_id is null
   and sub.parent_id = main.id
   and sub.slug = s.sub_slug
),
updated as (
  update public.merchant_rules mr
  set canonical_merchant = r.canonical_merchant,
      category_id = r.category_id,
      subcategory_id = r.subcategory_id,
      source = 'system',
      priority = r.priority,
      confidence = 0.95,
      is_active = true
  from resolved r
  where mr.account_id is null
    and lower(mr.normalized_term) = lower(r.term)
  returning lower(mr.normalized_term) as normalized_term
)
insert into public.merchant_rules (
  account_id, term, normalized_term, canonical_merchant, match_type,
  category_id, subcategory_id, source, priority, confidence, is_active
)
select
  null, r.term, lower(r.term), r.canonical_merchant, 'contains',
  r.category_id, r.subcategory_id, 'system', r.priority, 0.95, true
from resolved r
where not exists (
  select 1
  from updated u
  where u.normalized_term = lower(r.term)
)
and not exists (
  select 1
  from public.merchant_rules mr
  where mr.account_id is null
    and lower(mr.normalized_term) = lower(r.term)
);

-- ---------- 7. ENRICH LEGACY STAGING ----------
do $$
begin
  if to_regclass('public.legacy_transactions_import') is not null then
    alter table public.legacy_transactions_import add column if not exists mapped_category_slug text;
    alter table public.legacy_transactions_import add column if not exists mapped_subcategory_slug text;
    alter table public.legacy_transactions_import add column if not exists mapping_note text;

    update public.legacy_transactions_import s
    set
      mapped_category_slug = case
        -- transport
        when lower(concat_ws(' ', s.item_description, s.original_message)) ~
             '(bensin|pertalite|pertamax|solar|parkir|cuci mobil|cuci motor|jok sepeda|grab|gojek|tol)'
          then 'transport'

        -- health before food because a mixed row contains "bumbu ... redoxon"
        when lower(concat_ws(' ', s.item_description, s.original_message)) ~
             '(pencahar|obat|vitamin|redoxon|klinik|dokter|laboratorium)'
          then 'health'

        -- utilities
        when lower(concat_ws(' ', s.item_description, s.original_message)) ~
             '(token listrik|bayar listrik|wifi|internet|pulsa|paket data|kartu sim|beli gas|tabung gas)'
          then 'utilities'

        -- personal care
        when lower(concat_ws(' ', s.item_description, s.original_message)) ~
             '(serum rambut|cream rambut|krim rambut|lulur|luluran|sabun|toiletries)'
          then 'personal_care'

        -- housing/services
        when lower(concat_ws(' ', s.item_description, s.original_message)) ~
             '(laundry|loundry|setrika|setrikaan|sampah|seprai)'
          then 'housing'

        -- social/family
        when lower(concat_ws(' ', s.item_description, s.original_message)) ~
             '(sumbangan|donasi|maulid|melayat|kubur|jajan adit|jajan aji|jajan mama)'
          then 'social_gifts'

        -- education
        when lower(concat_ws(' ', s.item_description, s.original_message)) ~
             '(ujian|kursus|buku|alat tulis)'
          then 'education'

        -- admin
        when lower(concat_ws(' ', s.item_description, s.original_message)) ~
             '(buat sim|perpanjang sim)'
          then 'administration'

        -- finance
        when lower(concat_ws(' ', s.item_description, s.original_message)) ~ '(cicilan)'
          then 'expense_finance'

        -- business
        when lower(concat_ws(' ', s.item_description, s.original_message)) ~
             '(pengeluaran gaji|spanduk|banner)'
          then 'expense_work_business'

        -- a person-only legacy note: treat as transfer/family, not "Other"
        when lower(trim(coalesce(s.item_description,''))) = 'aji'
          then 'transfer_person'

        -- shopping
        when lower(concat_ws(' ', s.item_description, s.original_message)) ~
             '(indomaret|alfamart|shopee|tokopedia|baju|celana|jahit|tas tumbler|hiasan|plastik|regulator|mcb)'
          then 'shopping'

        -- food
        when s.legacy_category = 'Makanan'
          or lower(concat_ws(' ', s.item_description, s.original_message)) ~
             '(makan|sate|bakso|soto|pecel|martabak|pisang|kue|keripik|lupis|kopi|ronde|beras|susu|roti|bumbu|bawang|sayur|buah|petai|ayam|ikan|iwak|telor|telur)'
          then 'food_drink'

        -- old category fallbacks
        when s.legacy_category = 'Transportasi' then 'transport'
        when s.legacy_category = 'Listrik' then 'utilities'
        when s.legacy_category = 'Pakaian' then 'shopping'
        when s.legacy_category = 'Sampah' then 'housing'

        -- historical fallback only; future bot input should ask for clarification
        else 'shopping'
      end,

      mapped_subcategory_slug = case
        -- transport
        when lower(concat_ws(' ', s.item_description, s.original_message)) ~
             '(bensin|pertalite|pertamax|solar)'
          then 'transport_fuel'
        when lower(concat_ws(' ', s.item_description, s.original_message)) ~ '(parkir)'
          then 'transport_parking'
        when lower(concat_ws(' ', s.item_description, s.original_message)) ~ '(^|[^a-z])tol([^a-z]|$)'
          then 'transport_toll'
        when lower(concat_ws(' ', s.item_description, s.original_message)) ~ '(cuci mobil|cuci motor)'
          then 'transport_vehicle_care'
        when lower(concat_ws(' ', s.item_description, s.original_message)) ~ '(jok sepeda|suku cadang)'
          then 'transport_vehicle_parts'
        when lower(concat_ws(' ', s.item_description, s.original_message)) ~ '(grab|gojek)'
          then 'transport_ride_hailing'

        -- health
        when lower(concat_ws(' ', s.item_description, s.original_message)) ~ '(pencahar|obat)'
          then 'health_medicine'
        when lower(concat_ws(' ', s.item_description, s.original_message)) ~ '(vitamin|redoxon)'
          then 'health_vitamins'
        when lower(concat_ws(' ', s.item_description, s.original_message)) ~ '(klinik|laboratorium)'
          then 'health_clinic_lab'
        when lower(concat_ws(' ', s.item_description, s.original_message)) ~ '(dokter)'
          then 'health_doctor'

        -- utilities
        when lower(concat_ws(' ', s.item_description, s.original_message)) ~ '(token listrik|bayar listrik|listrik)'
          then 'utilities_electricity'
        when lower(concat_ws(' ', s.item_description, s.original_message)) ~ '(wifi|internet)'
          then 'utilities_internet'
        when lower(concat_ws(' ', s.item_description, s.original_message)) ~ '(paket data|kartu sim)'
          then 'utilities_mobile_data'
        when lower(concat_ws(' ', s.item_description, s.original_message)) ~ '(pulsa)'
          then 'utilities_phone_credit'
        when lower(concat_ws(' ', s.item_description, s.original_message)) ~ '(beli gas|tabung gas)'
          then 'utilities_gas'

        -- personal care
        when lower(concat_ws(' ', s.item_description, s.original_message)) ~ '(serum rambut|cream rambut|krim rambut)'
          then 'personal_haircare'
        when lower(concat_ws(' ', s.item_description, s.original_message)) ~ '(lulur|luluran)'
          then 'personal_bodycare'
        when lower(concat_ws(' ', s.item_description, s.original_message)) ~ '(sabun|toiletries)'
          then 'personal_toiletries'

        -- housing
        when lower(concat_ws(' ', s.item_description, s.original_message)) ~ '(laundry|loundry|parfum loundry|parfum laundry)'
          then 'housing_laundry'
        when lower(concat_ws(' ', s.item_description, s.original_message)) ~ '(setrika|setrikaan)'
          then 'housing_ironing'
        when lower(concat_ws(' ', s.item_description, s.original_message)) ~ '(sampah)'
          then 'housing_waste'
        when lower(concat_ws(' ', s.item_description, s.original_message)) ~ '(seprai)'
          then 'housing_linen'

        -- social
        when lower(concat_ws(' ', s.item_description, s.original_message)) ~ '(melayat|kubur)'
          then 'social_bereavement'
        when lower(concat_ws(' ', s.item_description, s.original_message)) ~ '(maulid)'
          then 'social_religious'
        when lower(concat_ws(' ', s.item_description, s.original_message)) ~ '(sumbangan|donasi)'
          then 'social_donation'
        when lower(concat_ws(' ', s.item_description, s.original_message)) ~ '(jajan adit|jajan aji|jajan mama)'
          then 'social_family'

        -- education/admin/finance/business
        when lower(concat_ws(' ', s.item_description, s.original_message)) ~ '(ujian)'
          then 'education_exam'
        when lower(concat_ws(' ', s.item_description, s.original_message)) ~ '(buat sim|perpanjang sim)'
          then 'admin_license'
        when lower(concat_ws(' ', s.item_description, s.original_message)) ~ '(cicilan)'
          then 'finance_installment'
        when lower(concat_ws(' ', s.item_description, s.original_message)) ~ '(pengeluaran gaji)'
          then 'business_payroll'
        when lower(concat_ws(' ', s.item_description, s.original_message)) ~ '(spanduk|banner)'
          then 'business_printing'

        -- person-only legacy note
        when lower(trim(coalesce(s.item_description,''))) = 'aji'
          then 'transfer_family'

        -- shopping
        when lower(concat_ws(' ', s.item_description, s.original_message)) ~ '(indomaret|alfamart)'
          then 'shopping_minimarket'
        when lower(concat_ws(' ', s.item_description, s.original_message)) ~ '(shopee|tokopedia)'
          then 'shopping_marketplace'
        when lower(concat_ws(' ', s.item_description, s.original_message)) ~ '(jahit)'
          then 'shopping_tailoring'
        when lower(concat_ws(' ', s.item_description, s.original_message)) ~ '(baju|celana)'
          then 'shopping_clothing'
        when lower(concat_ws(' ', s.item_description, s.original_message)) ~ '(hiasan)'
          then 'shopping_decor'
        when lower(concat_ws(' ', s.item_description, s.original_message)) ~ '(mcb)'
          then 'shopping_electronics'
        when lower(concat_ws(' ', s.item_description, s.original_message)) ~ '(regulator)'
          then 'shopping_household'
        when lower(concat_ws(' ', s.item_description, s.original_message)) ~ '(plastik|tas tumbler)'
          then 'shopping_daily'

        -- food
        when lower(concat_ws(' ', s.item_description, s.original_message)) ~ '(ayam|ikan|iwak|telor|telur)'
          then 'food_protein'
        when lower(concat_ws(' ', s.item_description, s.original_message)) ~ '(sayur|buah|petai)'
          then 'food_produce'
        when lower(concat_ws(' ', s.item_description, s.original_message)) ~ '(bumbu|bawang|minyak goreng)'
          then 'food_cooking'
        when lower(concat_ws(' ', s.item_description, s.original_message)) ~ '(kopi)'
          then 'food_coffee'
        when lower(concat_ws(' ', s.item_description, s.original_message)) ~ '(ronde)'
          then 'food_beverage'
        when lower(concat_ws(' ', s.item_description, s.original_message)) ~ '(keripik|martabak|pisang goreng|pisang gapit|kue|lupis)'
          then 'food_snack'
        when lower(concat_ws(' ', s.item_description, s.original_message)) ~ '(makan|sate|bakso|soto|pecel|nasi goreng)'
          then 'food_dining'
        when lower(concat_ws(' ', s.item_description, s.original_message)) ~ '(beras|susu|roti)'
          then 'food_grocery'

        -- legacy category fallbacks
        when s.legacy_category = 'Transportasi' then 'transport_ride_hailing'
        when s.legacy_category = 'Listrik' then 'utilities_electricity'
        when s.legacy_category = 'Pakaian' then 'shopping_clothing'
        when s.legacy_category = 'Sampah' then 'housing_waste'
        when s.legacy_category = 'Makanan' then 'food_dining'
        else 'shopping_mixed'
      end,

      mapping_note = 'v1.10.2 actual-tree mapping';
  end if;
end $$;

-- ---------- 8. IMPORT LEGACY STAGING INTO TRANSACTIONS ----------
do $$
begin
  if to_regclass('public.legacy_transactions_import') is not null then
    insert into public.transactions (
      account_id,
      source_phone_id,
      amount,
      currency_code,
      category_id,
      subcategory_id,
      merchant,
      item_description,
      payment_method,
      occurred_on,
      original_message,
      input_mode,
      classification_source,
      classification_confidence,
      metadata,
      created_at
    )
    select
      ap.account_id,
      ap.id,
      s.amount,
      s.currency_code,
      main.id,
      sub.id,
      case
        when lower(s.item_description) like '%indomaret%' then 'Indomaret'
        when lower(s.item_description) like '%alfamart%' then 'Alfamart'
        when lower(trim(s.item_description)) = 'shopee' then 'Shopee'
        when lower(trim(s.item_description)) = 'grab' then 'Grab'
        else null
      end,
      nullif(trim(s.item_description), ''),
      nullif(trim(s.payment_method), ''),
      s.occurred_on,
      s.original_message,
      'whatsapp_text',
      'unknown',
      1,
      jsonb_build_object(
        'import_batch', 'legacy_v1102',
        'legacy_id', s.legacy_id,
        'legacy_category', s.legacy_category,
        'mapped_category_slug', s.mapped_category_slug,
        'mapped_subcategory_slug', s.mapped_subcategory_slug,
        'mapping_note', s.mapping_note
      ),
      s.created_at
    from public.legacy_transactions_import s
    join public.account_phones ap
      on ap.phone_e164 = s.phone_e164
    join public.categories main
      on main.account_id is null
     and main.parent_id is null
     and main.slug = s.mapped_category_slug
     and main.is_active = true
    left join public.categories sub
      on sub.account_id is null
     and sub.parent_id = main.id
     and sub.slug = s.mapped_subcategory_slug
     and sub.is_active = true
    where not exists (
      select 1
      from public.transactions t
      where t.metadata ->> 'legacy_id' = s.legacy_id
    );
  end if;
end $$;

-- ---------- 9. RECLASSIFY EXISTING NULL / OLD OTHER TRANSACTIONS ----------
with ranked as (
  select
    t.id as transaction_id,
    kr.category_id,
    kr.subcategory_id,
    row_number() over (
      partition by t.id
      order by kr.priority desc, length(kr.normalized_term) desc
    ) as rn
  from public.transactions t
  left join public.categories old_category
    on old_category.id = t.category_id
  join public.keyword_rules kr
    on kr.account_id is null
   and kr.is_active = true
   and lower(concat_ws(' ', t.merchant, t.item_description, t.original_message))
       like '%' || lower(kr.normalized_term) || '%'
  where t.deleted_at is null
    and (
      t.category_id is null
      or old_category.slug in ('other', 'other_uncategorized')
      or lower(coalesce(old_category.name, '')) in ('lainnya', 'other', 'belum dikategorikan')
    )
)
update public.transactions t
set category_id = r.category_id,
    subcategory_id = r.subcategory_id
from ranked r
where r.rn = 1
  and t.id = r.transaction_id;

-- Historical-only fallback for anything still NULL/Other.
-- It is marked in metadata so it can be audited later.
update public.transactions t
set category_id = main.id,
    subcategory_id = sub.id,
    metadata = coalesce(t.metadata, '{}'::jsonb)
      || jsonb_build_object(
        'taxonomy_fallback', true,
        'taxonomy_fallback_version', 'v1.10.2'
      )
from public.categories main
join public.categories sub
  on sub.parent_id = main.id
 and sub.slug = 'shopping_mixed'
where main.account_id is null
  and main.parent_id is null
  and main.slug = 'shopping'
  and t.deleted_at is null
  and (
    t.category_id is null
    or exists (
      select 1
      from public.categories old_category
      where old_category.id = t.category_id
        and (
          old_category.slug in ('other', 'other_uncategorized')
          or lower(coalesce(old_category.name, '')) in ('lainnya', 'other', 'belum dikategorikan')
        )
    )
  );

-- ---------- 10. DEACTIVATE CATCH-ALL "LAINNYA" ----------
-- Do not hard-delete: old revision/FK history may still reference these rows.
update public.categories
set is_active = false
where account_id is null
  and (
    slug in ('other', 'other_uncategorized')
    or lower(coalesce(name,'')) in ('lainnya', 'other', 'belum dikategorikan')
  );

-- ---------- 11. VERIFICATION ----------
-- No active transaction should be NULL or still use Other/Lainnya.
select
  count(*) filter (where t.deleted_at is null) as active_transactions,
  count(*) filter (
    where t.deleted_at is null
      and t.category_id is null
  ) as active_without_category,
  count(*) filter (
    where t.deleted_at is null
      and (
        c.slug in ('other','other_uncategorized')
        or lower(coalesce(c.name,'')) in ('lainnya','other','belum dikategorikan')
      )
  ) as active_other
from public.transactions t
left join public.categories c on c.id = t.category_id;

-- Confirm the formerly conflicting social hierarchy is preserved.
select
  child.name,
  child.slug,
  parent.name as parent_name,
  parent.slug as parent_slug,
  child.is_active
from public.categories child
left join public.categories parent on parent.id = child.parent_id
where child.account_id is null
  and child.slug = 'social_family';

-- Category tree now visible to the app.
select
  parent.name as category,
  parent.slug as category_slug,
  child.name as subcategory,
  child.slug as subcategory_slug,
  child.is_active
from public.categories parent
left join public.categories child
  on child.parent_id = parent.id
 and child.account_id is null
where parent.account_id is null
  and parent.parent_id is null
  and parent.is_active = true
order by parent.name, child.name nulls first;

-- Legacy staging/import verification.
do $$
begin
  if to_regclass('public.legacy_transactions_import') is null then
    raise notice 'legacy_transactions_import not present; staging verification skipped';
  end if;
end $$;

select
  count(*) as staging_total,
  count(*) filter (where mapped_category_slug is not null) as staging_mapped,
  count(*) filter (where ap.id is not null) as phone_mapped,
  count(*) filter (where ap.id is null) as phone_unmapped
from public.legacy_transactions_import s
left join public.account_phones ap
  on ap.phone_e164 = s.phone_e164;

select
  s.phone_e164,
  count(*) as skipped_rows
from public.legacy_transactions_import s
left join public.account_phones ap
  on ap.phone_e164 = s.phone_e164
where ap.id is null
group by s.phone_e164
order by skipped_rows desc;

select
  count(*) as imported_legacy_transactions
from public.transactions
where metadata ->> 'legacy_id' is not null;

commit;
