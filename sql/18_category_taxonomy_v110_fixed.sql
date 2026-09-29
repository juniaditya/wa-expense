-- ============================================================
-- WA Expense v1.10.1 — detailed category taxonomy + legacy mapping (duplicate-slug safe)
-- Safe goals:
--   1) seed detailed global categories/subcategories
--   2) seed deterministic keyword + merchant rules
--   3) enrich legacy_transactions_import if it exists
--   4) import staged legacy rows idempotently into transactions
--   5) reclassify active NULL/Other transactions
--   6) deactivate old Other/Lainnya categories (not hard-delete)
-- ============================================================

-- ---------- PREFLIGHT: existing canonical / legacy categories ----------
select
  id,
  name,
  slug,
  is_active,
  account_id,
  parent_id
from public.categories
where parent_id is null
  and (
    slug in (
      'food_drink','transport','shopping','utilities','health','personal_care',
      'home_services','education','social_family','finance','work_business',
      'admin_documents','entertainment','other','other_uncategorized'
    )
    or lower(name) in (
      'makanan','makanan & minuman','makanan dan minuman',
      'transport','transportasi','belanja','shopping',
      'tagihan','utilitas','tagihan & utilitas',
      'sosial & keluarga','lainnya','other','belum dikategorikan'
    )
  )
order by coalesce(slug, ''), name;

-- ---------- MAIN CATEGORIES ----------
-- v1.10.1 hotfix:
-- Update canonical rows by exact slug only. Do not rename legacy rows to a
-- slug that may already be occupied by another system category.
with seed(slug, name, icon) as (
  values
    ('food_drink',       'Makanan & Minuman',       'utensils'),
    ('transport',        'Transportasi',             'car'),
    ('shopping',         'Belanja & Kebutuhan',      'shopping-bag'),
    ('utilities',        'Tagihan & Utilitas',       'receipt'),
    ('health',           'Kesehatan',                'heart-pulse'),
    ('personal_care',    'Perawatan Diri',           'sparkles'),
    ('home_services',    'Rumah & Jasa',             'house'),
    ('education',        'Pendidikan',               'graduation-cap'),
    ('social_family',    'Sosial & Keluarga',        'users'),
    ('finance',          'Keuangan & Cicilan',       'wallet-cards'),
    ('work_business',    'Kerja & Usaha',            'briefcase-business'),
    ('admin_documents',  'Dokumen & Administrasi',   'file-text'),
    ('entertainment',    'Hiburan & Rekreasi',       'gamepad-2')
)
update public.categories c
set name = s.name,
    icon = coalesce(c.icon, s.icon),
    source = 'system',
    is_active = true
from seed s
where c.account_id is null
  and c.parent_id is null
  and c.slug = s.slug;

with seed(slug, name, icon) as (
  values
    ('food_drink','Makanan & Minuman','utensils'),
    ('transport','Transportasi','car'),
    ('shopping','Belanja & Kebutuhan','shopping-bag'),
    ('utilities','Tagihan & Utilitas','receipt'),
    ('health','Kesehatan','heart-pulse'),
    ('personal_care','Perawatan Diri','sparkles'),
    ('home_services','Rumah & Jasa','house'),
    ('education','Pendidikan','graduation-cap'),
    ('social_family','Sosial & Keluarga','users'),
    ('finance','Keuangan & Cicilan','wallet-cards'),
    ('work_business','Kerja & Usaha','briefcase-business'),
    ('admin_documents','Dokumen & Administrasi','file-text'),
    ('entertainment','Hiburan & Rekreasi','gamepad-2')
)
insert into public.categories (account_id, parent_id, name, slug, icon, source, is_active)
select null, null, s.name, s.slug, s.icon, 'system', true
from seed s
where not exists (
  select 1 from public.categories c
  where c.account_id is null and c.parent_id is null and c.slug = s.slug
);

-- ---------- SUBCATEGORIES ----------
with seed(parent_slug, slug, name) as (
  values
    ('food_drink','food_dining','Makan di Luar'),
    ('food_drink','food_groceries','Bahan Makanan'),
    ('food_drink','food_snacks','Jajan & Camilan'),
    ('food_drink','food_beverages','Minuman'),
    ('food_drink','food_produce','Buah & Sayur'),
    ('food_drink','food_protein','Daging, Ikan & Telur'),
    ('food_drink','food_cooking','Bumbu & Bahan Masak'),

    ('transport','transport_fuel','Bensin & BBM'),
    ('transport','transport_ridehail','Ojol & Taksi'),
    ('transport','transport_parking_toll','Parkir & Tol'),
    ('transport','transport_vehicle_care','Cuci & Perawatan Kendaraan'),
    ('transport','transport_vehicle_parts','Aksesori & Suku Cadang'),
    ('transport','transport_public','Transportasi Umum'),

    ('shopping','shopping_minimarket','Minimarket & Supermarket'),
    ('shopping','shopping_marketplace','Marketplace & Belanja Online'),
    ('shopping','shopping_fashion','Pakaian & Fashion'),
    ('shopping','shopping_household','Kebutuhan Rumah Tangga'),
    ('shopping','shopping_electronics','Elektronik & Peralatan'),
    ('shopping','shopping_decor','Dekorasi & Aksesori Rumah'),
    ('shopping','shopping_mixed','Belanja Campuran'),

    ('utilities','utilities_electricity','Listrik & Token'),
    ('utilities','utilities_internet','Internet & WiFi'),
    ('utilities','utilities_mobile','Pulsa & Paket Data'),
    ('utilities','utilities_water','Air'),
    ('utilities','utilities_gas','Gas'),

    ('health','health_medicine','Obat'),
    ('health','health_vitamins','Vitamin & Suplemen'),
    ('health','health_clinic','Klinik & Pemeriksaan'),

    ('personal_care','personal_hair','Perawatan Rambut'),
    ('personal_care','personal_skin','Skincare'),
    ('personal_care','personal_body','Body Care & Spa'),
    ('personal_care','personal_fragrance','Parfum & Kosmetik'),

    ('home_services','home_laundry','Laundry'),
    ('home_services','home_ironing','Setrika'),
    ('home_services','home_tailoring','Jahit'),
    ('home_services','home_cleaning','Kebersihan Rumah'),
    ('home_services','home_waste','Sampah'),
    ('home_services','home_repair','Perbaikan & Instalasi Rumah'),
    ('home_services','home_linen','Seprai & Perlengkapan Kamar'),

    ('education','education_exam','Ujian & Pendaftaran'),
    ('education','education_course','Kursus & Pelatihan'),
    ('education','education_books','Buku & Alat Tulis'),

    ('social_family','social_donation','Sumbangan & Donasi'),
    ('social_family','social_religious','Kegiatan Keagamaan'),
    ('social_family','social_bereavement','Kedukaan'),
    ('social_family','social_family_support','Kebutuhan Keluarga'),

    ('finance','finance_installment','Cicilan'),
    ('finance','finance_admin','Biaya Administrasi'),
    ('finance','finance_transfer','Transfer & Pembayaran'),

    ('work_business','work_payroll','Gaji & Upah'),
    ('work_business','work_printing','Cetak, Spanduk & Promosi'),
    ('work_business','work_operations','Operasional Usaha'),

    ('admin_documents','admin_license','SIM, Izin & Dokumen'),
    ('admin_documents','admin_registration','Pendaftaran & Administrasi'),

    ('entertainment','entertainment_hobby','Hobi'),
    ('entertainment','entertainment_recreation','Rekreasi & Lifestyle')
)
insert into public.categories (account_id, parent_id, name, slug, source, is_active)
select null, parent.id, s.name, s.slug, 'system', true
from seed s
join public.categories parent
  on parent.account_id is null
 and parent.parent_id is null
 and parent.slug = s.parent_slug
where not exists (
  select 1 from public.categories c
  where c.account_id is null and c.slug = s.slug
);

-- ---------- DETERMINISTIC KEYWORD RULES ----------
with seed(term, parent_slug, sub_slug, priority) as (
  values
    ('sate','food_drink','food_dining',140), ('bakso','food_drink','food_dining',140),
    ('soto','food_drink','food_dining',140), ('pecel','food_drink','food_dining',140),
    ('makan siang','food_drink','food_dining',150), ('makan malam','food_drink','food_dining',150),
    ('makan pagi','food_drink','food_dining',150), ('nasi goreng','food_drink','food_dining',150),
    ('martabak','food_drink','food_snacks',140), ('pisang goreng','food_drink','food_snacks',140),
    ('pisang gapit','food_drink','food_snacks',140), ('kue','food_drink','food_snacks',120),
    ('keripik','food_drink','food_snacks',140), ('lupis','food_drink','food_snacks',140),
    ('ronde','food_drink','food_beverages',140), ('kopi','food_drink','food_beverages',140),
    ('beras','food_drink','food_groceries',150), ('minyak','food_drink','food_cooking',140),
    ('bumbu','food_drink','food_cooking',150), ('bawang','food_drink','food_cooking',150),
    ('sayur','food_drink','food_produce',150), ('buah','food_drink','food_produce',150),
    ('petai','food_drink','food_produce',140), ('ayam','food_drink','food_protein',150),
    ('ikan','food_drink','food_protein',150), ('iwak','food_drink','food_protein',150),
    ('telor','food_drink','food_protein',150), ('telur','food_drink','food_protein',150),
    ('susu','food_drink','food_groceries',120), ('roti','food_drink','food_groceries',120),

    ('bensin','transport','transport_fuel',180), ('pertalite','transport','transport_fuel',180),
    ('pertamax','transport','transport_fuel',180), ('solar','transport','transport_fuel',180),
    ('parkir','transport','transport_parking_toll',180), ('tol','transport','transport_parking_toll',180),
    ('cuci mobil','transport','transport_vehicle_care',190), ('cuci motor','transport','transport_vehicle_care',190),
    ('jok sepeda motor','transport','transport_vehicle_parts',190), ('jok sepeda listrik','transport','transport_vehicle_parts',190),

    ('indomaret','shopping','shopping_minimarket',120), ('alfamart','shopping','shopping_minimarket',120),
    ('shopee','shopping','shopping_marketplace',120), ('tokopedia','shopping','shopping_marketplace',120),
    ('baju','shopping','shopping_fashion',170), ('celana','shopping','shopping_fashion',170),
    ('tas','shopping','shopping_fashion',130), ('hiasan','shopping','shopping_decor',160),
    ('plastik','shopping','shopping_household',140), ('regulator','shopping','shopping_household',130),
    ('mcb','shopping','shopping_electronics',170),

    ('token listrik','utilities','utilities_electricity',200), ('listrik','utilities','utilities_electricity',170),
    ('wifi','utilities','utilities_internet',190), ('internet','utilities','utilities_internet',170),
    ('pulsa','utilities','utilities_mobile',190), ('paket data','utilities','utilities_mobile',190),
    ('beli gas','utilities','utilities_gas',170), ('tabung gas','utilities','utilities_gas',170),

    ('obat','health','health_medicine',190), ('pencahar','health','health_medicine',200),
    ('vitamin','health','health_vitamins',190), ('redoxon','health','health_vitamins',200),
    ('klinik','health','health_clinic',180), ('dokter','health','health_clinic',180),

    ('serum rambut','personal_care','personal_hair',200), ('cream rambut','personal_care','personal_hair',200),
    ('krim rambut','personal_care','personal_hair',200), ('skincare','personal_care','personal_skin',180),
    ('lulur','personal_care','personal_body',190), ('luluran','personal_care','personal_body',190),
    ('parfum','personal_care','personal_fragrance',150),

    ('laundry','home_services','home_laundry',190), ('loundry','home_services','home_laundry',190),
    ('setrika','home_services','home_ironing',190), ('setrikaan','home_services','home_ironing',190),
    ('jahit','home_services','home_tailoring',190), ('sampah','home_services','home_waste',200),
    ('seprai','home_services','home_linen',190),

    ('ujian','education','education_exam',190), ('kursus','education','education_course',180),
    ('buku','education','education_books',170), ('alat tulis','education','education_books',180),

    ('sumbangan','social_family','social_donation',190), ('donasi','social_family','social_donation',190),
    ('maulid','social_family','social_religious',190), ('melayat','social_family','social_bereavement',200),
    ('kubur','social_family','social_bereavement',180), ('jajan adit','social_family','social_family_support',180),
    ('jajan aji','social_family','social_family_support',180), ('jajan mama','social_family','social_family_support',180),

    ('cicilan','finance','finance_installment',200),

    ('gaji','work_business','work_payroll',190), ('upah','work_business','work_payroll',190),
    ('spanduk','work_business','work_printing',200), ('banner','work_business','work_printing',190),

    ('buat sim','admin_documents','admin_license',220), ('perpanjang sim','admin_documents','admin_license',220),
    ('daftar','admin_documents','admin_registration',80)
)
insert into public.keyword_rules (
  account_id, term, normalized_term, match_type, category_id, subcategory_id,
  source, priority, confidence, is_active
)
select
  null, s.term, lower(s.term), 'contains', main.id, sub.id,
  'system', s.priority, 0.98, true
from seed s
join public.categories main on main.account_id is null and main.slug = s.parent_slug
join public.categories sub on sub.account_id is null and sub.slug = s.sub_slug and sub.parent_id = main.id
where not exists (
  select 1 from public.keyword_rules kr
  where kr.account_id is null and kr.normalized_term = lower(s.term)
);

-- ---------- MERCHANT RULES ----------
with seed(term, canonical, parent_slug, sub_slug, priority) as (
  values
    ('indomaret','Indomaret','shopping','shopping_minimarket',120),
    ('alfamart','Alfamart','shopping','shopping_minimarket',120),
    ('shopee','Shopee','shopping','shopping_marketplace',120),
    ('tokopedia','Tokopedia','shopping','shopping_marketplace',120),
    ('grab','Grab','transport','transport_ridehail',100),
    ('gojek','Gojek','transport','transport_ridehail',100)
)
insert into public.merchant_rules (
  account_id, term, normalized_term, canonical_merchant, match_type,
  category_id, subcategory_id, source, priority, confidence, is_active
)
select
  null, s.term, lower(s.term), s.canonical, 'contains',
  main.id, sub.id, 'system', s.priority, 0.95, true
from seed s
join public.categories main on main.account_id is null and main.slug = s.parent_slug
join public.categories sub on sub.account_id is null and sub.slug = s.sub_slug and sub.parent_id = main.id
where not exists (
  select 1 from public.merchant_rules mr
  where mr.account_id is null and mr.normalized_term = lower(s.term)
);

-- ---------- ENRICH STAGING IMPORT, IF PRESENT ----------
do $$
begin
  if to_regclass('public.legacy_transactions_import') is not null then
    alter table public.legacy_transactions_import add column if not exists mapped_category_slug text;
    alter table public.legacy_transactions_import add column if not exists mapped_subcategory_slug text;
    alter table public.legacy_transactions_import add column if not exists mapping_note text;

    update public.legacy_transactions_import s
    set mapped_category_slug = case
      when lower(s.item_description || ' ' || s.original_message) ~ '(bensin|pertalite|pertamax|solar|parkir|cuci mobil|cuci motor|jok sepeda|grab|gojek)' then 'transport'
      when lower(s.item_description || ' ' || s.original_message) ~ '(obat|pencahar|vitamin|redoxon|klinik|dokter)' then 'health'
      when lower(s.item_description || ' ' || s.original_message) ~ '(token listrik|bayar listrik|wifi|internet|pulsa|kartu sim|beli gas|tabung gas)' then 'utilities'
      when lower(s.item_description || ' ' || s.original_message) ~ '(serum rambut|cream rambut|krim rambut|lulur|luluran)' then 'personal_care'
      when lower(s.item_description || ' ' || s.original_message) ~ '(laundry|loundry|setrika|setrikaan|jahit|sampah|seprai)' then 'home_services'
      when lower(s.item_description || ' ' || s.original_message) ~ '(sumbangan|donasi|maulid|melayat|kubur|jajan adit|jajan aji|jajan mama)' then 'social_family'
      when lower(s.item_description || ' ' || s.original_message) ~ '(ujian|kursus|buku|alat tulis)' then 'education'
      when lower(s.item_description || ' ' || s.original_message) ~ '(buat sim|perpanjang sim)' then 'admin_documents'
      when lower(s.item_description || ' ' || s.original_message) ~ '(cicilan)' then 'finance'
      when lower(s.item_description || ' ' || s.original_message) ~ '(gaji|upah|spanduk|banner)' then 'work_business'
      when lower(s.item_description || ' ' || s.original_message) ~ '(indomaret|alfamart|shopee|tokopedia|baju|celana|tas tumbler|hiasan|plastik|regulator|mcb)' then 'shopping'
      when s.legacy_category = 'Transportasi' then 'transport'
      when s.legacy_category = 'Listrik' then 'utilities'
      when s.legacy_category = 'Pakaian' then 'shopping'
      when s.legacy_category = 'Sampah' then 'home_services'
      when s.legacy_category = 'Makanan' then 'food_drink'
      else 'shopping'
    end,
    mapped_subcategory_slug = case
      when lower(s.item_description || ' ' || s.original_message) ~ '(bensin|pertalite|pertamax|solar)' then 'transport_fuel'
      when lower(s.item_description || ' ' || s.original_message) ~ '(parkir|tol)' then 'transport_parking_toll'
      when lower(s.item_description || ' ' || s.original_message) ~ '(cuci mobil|cuci motor)' then 'transport_vehicle_care'
      when lower(s.item_description || ' ' || s.original_message) ~ '(jok sepeda|suku cadang)' then 'transport_vehicle_parts'
      when lower(s.item_description || ' ' || s.original_message) ~ '(grab|gojek)' then 'transport_ridehail'

      when lower(s.item_description || ' ' || s.original_message) ~ '(pencahar|obat)' then 'health_medicine'
      when lower(s.item_description || ' ' || s.original_message) ~ '(vitamin|redoxon)' then 'health_vitamins'

      when lower(s.item_description || ' ' || s.original_message) ~ '(token listrik|bayar listrik)' then 'utilities_electricity'
      when lower(s.item_description || ' ' || s.original_message) ~ '(wifi|internet)' then 'utilities_internet'
      when lower(s.item_description || ' ' || s.original_message) ~ '(pulsa|paket data|kartu sim)' then 'utilities_mobile'
      when lower(s.item_description || ' ' || s.original_message) ~ '(beli gas|tabung gas)' then 'utilities_gas'

      when lower(s.item_description || ' ' || s.original_message) ~ '(serum rambut|cream rambut|krim rambut)' then 'personal_hair'
      when lower(s.item_description || ' ' || s.original_message) ~ '(lulur|luluran)' then 'personal_body'

      when lower(s.item_description || ' ' || s.original_message) ~ '(laundry|loundry|parfum loundry|parfum laundry)' then 'home_laundry'
      when lower(s.item_description || ' ' || s.original_message) ~ '(setrika|setrikaan)' then 'home_ironing'
      when lower(s.item_description || ' ' || s.original_message) ~ '(jahit)' then 'home_tailoring'
      when lower(s.item_description || ' ' || s.original_message) ~ '(sampah)' then 'home_waste'
      when lower(s.item_description || ' ' || s.original_message) ~ '(seprai)' then 'home_linen'

      when lower(s.item_description || ' ' || s.original_message) ~ '(sumbangan|donasi)' then 'social_donation'
      when lower(s.item_description || ' ' || s.original_message) ~ '(maulid)' then 'social_religious'
      when lower(s.item_description || ' ' || s.original_message) ~ '(melayat|kubur)' then 'social_bereavement'
      when lower(s.item_description || ' ' || s.original_message) ~ '(jajan adit|jajan aji|jajan mama)' then 'social_family_support'

      when lower(s.item_description || ' ' || s.original_message) ~ '(ujian)' then 'education_exam'
      when lower(s.item_description || ' ' || s.original_message) ~ '(buat sim|perpanjang sim)' then 'admin_license'
      when lower(s.item_description || ' ' || s.original_message) ~ '(cicilan)' then 'finance_installment'
      when lower(s.item_description || ' ' || s.original_message) ~ '(gaji|upah)' then 'work_payroll'
      when lower(s.item_description || ' ' || s.original_message) ~ '(spanduk|banner)' then 'work_printing'

      when lower(s.item_description || ' ' || s.original_message) ~ '(indomaret|alfamart)' then 'shopping_minimarket'
      when lower(s.item_description || ' ' || s.original_message) ~ '(shopee|tokopedia)' then 'shopping_marketplace'
      when lower(s.item_description || ' ' || s.original_message) ~ '(baju|celana|tas tumbler)' then 'shopping_fashion'
      when lower(s.item_description || ' ' || s.original_message) ~ '(hiasan)' then 'shopping_decor'
      when lower(s.item_description || ' ' || s.original_message) ~ '(mcb)' then 'shopping_electronics'
      when lower(s.item_description || ' ' || s.original_message) ~ '(plastik|regulator)' then 'shopping_household'

      when lower(s.item_description || ' ' || s.original_message) ~ '(ayam|ikan|iwak|telor|telur)' then 'food_protein'
      when lower(s.item_description || ' ' || s.original_message) ~ '(sayur|buah|petai)' then 'food_produce'
      when lower(s.item_description || ' ' || s.original_message) ~ '(bumbu|bawang|minyak)' then 'food_cooking'
      when lower(s.item_description || ' ' || s.original_message) ~ '(kopi|ronde)' then 'food_beverages'
      when lower(s.item_description || ' ' || s.original_message) ~ '(keripik|martabak|pisang goreng|pisang gapit|kue|lupis)' then 'food_snacks'
      when lower(s.item_description || ' ' || s.original_message) ~ '(makan|sate|bakso|soto|pecel)' then 'food_dining'
      when lower(s.item_description || ' ' || s.original_message) ~ '(beras|susu|roti)' then 'food_groceries'

      when s.legacy_category = 'Transportasi' then 'transport_ridehail'
      when s.legacy_category = 'Listrik' then 'utilities_electricity'
      when s.legacy_category = 'Pakaian' then 'shopping_fashion'
      when s.legacy_category = 'Sampah' then 'home_waste'
      when s.legacy_category = 'Makanan' then 'food_groceries'
      else 'shopping_mixed'
    end,
    mapping_note = 'v1.10 taxonomy mapping';
  end if;
end $$;

-- ---------- IMPORT STAGED LEGACY ROWS, IF PRESENT ----------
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
        'import_batch', 'legacy_v110',
        'legacy_id', s.legacy_id,
        'legacy_category', s.legacy_category,
        'mapped_category_slug', s.mapped_category_slug,
        'mapped_subcategory_slug', s.mapped_subcategory_slug
      ),
      s.created_at
    from public.legacy_transactions_import s
    join public.account_phones ap on ap.phone_e164 = s.phone_e164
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
      select 1 from public.transactions t
      where t.metadata ->> 'legacy_id' = s.legacy_id
    );
  end if;
end $$;

-- ---------- BACKFILL CURRENT NULL / OLD OTHER TRANSACTIONS ----------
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
  left join public.categories old_category on old_category.id = t.category_id
  join public.keyword_rules kr
    on kr.account_id is null
   and kr.is_active = true
   and lower(concat_ws(' ', t.merchant, t.item_description, t.original_message)) like '%' || lower(kr.normalized_term) || '%'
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

-- Remaining legacy Other/NULL records get a defined, visible business category
-- instead of a vague "Lainnya". Future bot input does NOT silently use this fallback;
-- the code asks for category clarification when classification is uncertain.
update public.transactions t
set category_id = main.id,
    subcategory_id = sub.id
from public.categories main
join public.categories sub on sub.parent_id = main.id and sub.slug = 'shopping_mixed'
where main.account_id is null
  and main.slug = 'shopping'
  and t.deleted_at is null
  and (
    t.category_id is null
    or exists (
      select 1 from public.categories old_category
      where old_category.id = t.category_id
        and (
          old_category.slug in ('other', 'other_uncategorized')
          or lower(coalesce(old_category.name, '')) in ('lainnya', 'other', 'belum dikategorikan')
        )
    )
  );

-- Keep old rows/FKs safe; only deactivate obsolete catch-all categories.
update public.categories
set is_active = false
where parent_id is null
  and (
    slug in ('other', 'other_uncategorized')
    or lower(coalesce(name, '')) in ('lainnya', 'other', 'belum dikategorikan')
  );

-- ---------- VERIFICATION ----------
select
  count(*) filter (where t.deleted_at is null) as active_transactions,
  count(*) filter (where t.deleted_at is null and t.category_id is null) as active_without_category,
  count(*) filter (where t.deleted_at is null and (c.slug in ('other','other_uncategorized') or lower(coalesce(c.name,'')) in ('lainnya','other','belum dikategorikan'))) as active_other
from public.transactions t
left join public.categories c on c.id = t.category_id;

select
  c.name as category,
  sc.name as subcategory,
  count(*) as transactions,
  sum(t.amount) as amount_sum
from public.transactions t
join public.categories c on c.id = t.category_id
left join public.categories sc on sc.id = t.subcategory_id
where t.deleted_at is null
  and t.currency_code = 'IDR'
group by c.name, sc.name
order by c.name, amount_sum desc;

select
  count(*) as staging_rows,
  count(*) filter (where mapped_category_slug is not null) as staging_mapped
from public.legacy_transactions_import;

-- Legacy import verification: rows that could/could not be matched to a linked WhatsApp number.
select
  count(*) as staging_total,
  count(*) filter (where ap.id is not null) as phone_mapped,
  count(*) filter (where ap.id is null) as phone_unmapped
from public.legacy_transactions_import s
left join public.account_phones ap on ap.phone_e164 = s.phone_e164;

select
  s.phone_e164,
  count(*) as skipped_rows
from public.legacy_transactions_import s
left join public.account_phones ap on ap.phone_e164 = s.phone_e164
where ap.id is null
group by s.phone_e164
order by skipped_rows desc;
