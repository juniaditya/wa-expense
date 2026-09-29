# QA v1.10.0

## Database
- [ ] SQL 18 runs successfully.
- [ ] `active_without_category = 0`.
- [ ] `active_other = 0`.
- [ ] All expected staging rows are mapped/imported.
- [ ] Review any `phone_unmapped` rows.

## Chat intent
- [ ] `hapus catatan kemarin dan hari ini` asks for confirmation; does not produce a report.
- [ ] Reply `2` shows details.
- [ ] Reply `3` cancels safely.
- [ ] Reply `1` soft-deletes selected transactions.
- [ ] `kemarin habis berapa` still produces a report.

## Corrections
- [ ] `edit bensin 50k 29 September jadi 48k` edits the intended transaction.
- [ ] Multiple matches produce numbered choices.
- [ ] Analytics transaction detail shows `Koreksi lewat Chat`.
- [ ] Chat opens with exact selected transaction in correction mode.
- [ ] `jadi 48k` updates the selected transaction.

## Categories
- [ ] No active `Lainnya`/Other category appears in normal UI.
- [ ] New ambiguous transaction requests category clarification.
- [ ] Common merchants/items classify into detailed subcategories.

## Dashboard
- [ ] Desktop font sizes are comfortable.
- [ ] Mobile transaction rows are readable without zooming.
- [ ] Chat input uses 16px mobile font (avoids iOS auto-zoom).
- [ ] Analytics drawer remains usable on narrow phones.

## Build
- [ ] `npm.cmd run typecheck`
- [ ] `npm.cmd run lint`
- [ ] `npm.cmd run build`


## v1.10.2 taxonomy verification

After SQL 18 v1.10.2:
- `social_family` must remain under `social_gifts`
- `active_without_category` must be `0`
- `active_other` must be `0`
- inspect `phone_unmapped` before deleting the legacy staging table
