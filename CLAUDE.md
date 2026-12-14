# Project: silent-auction (Aahan Foundation Annual Gala 2026, Dec 18)

A short-term silent auction website. Static pages in `docs/` (published by GitHub Pages from the `main` branch, `/docs` folder) talk to ONE Supabase project, which is the LIVE auction database. There is no TEST database.

- Bidder site: https://aahan-foundation.github.io/silent-auction/
- Stage screen: …/stage.html · Admin: …/admin.html · Table cards: …/print.html
- Database setup: `supabase/schema.sql` (run by the owner in the Supabase SQL Editor)
- Live bidder tests: `npm run test:live` (`tests/live-test.mjs`)

## Working rules for Claude (follow strictly)

1. **Keyword rule.** Don't build or change anything unless the owner's message says **BUILD** or **UPDATE**. Questions and discussion get answers only.
2. **Supabase is LIVE. Claude never touches it directly.** Never open or sign in to the Supabase dashboard, never run SQL against it, never install a Supabase plugin or CLI, and never ask for or accept a secret key (`sb_secret_…` or `service_role`). The only Supabase values Claude may see are the public Project URL and publishable key in `docs/config.js`. If a change needs the database changed, write the SQL into a new file in `supabase/` and give the owner click-by-click steps to run it.
3. **Live tests act only as bidders.** Only `npm run test:live`, which uses the public pages. It refuses to run unless the auction is in test mode and bidding is open (the owner opens it in the admin panel). Never weaken or bypass that check, and never sign in to the admin panel. After a test run, remind the owner to erase test data (admin → Settings & links → Erase all bids and bidders).
4. **Changes go through a branch.** After the first publish, never push to `main`. For each UPDATE: create a branch `change/<short-name>`, make the change, run `node --check` on every changed `.js` file, show the diff, then ask before pushing the branch. The owner opens a pull request on GitHub and merges it to publish.
5. **Code freeze** after the friends' practice run (Dec 12–14): only fixes the owner explicitly asks for with UPDATE.
6. **Before any push**, run `cc-check` (account check). If it ends with STOP or fails, stop and tell the owner. Never work around `cc-guard`.
7. **No personal data in the repository.** Bidder names, emails and phones live only in Supabase. `tests/results/` is git-ignored; keep it that way.
8. Keep libraries vendored in `docs/vendor/` (no new external scripts, trackers or analytics).

## Layout

- `docs/index.html` + `docs/js/bidder.js`: bidder app (mobile-first)
- `docs/stage.html`: stage dashboard for the monitor (dark theme; fixed-height cards with page flips: 3 per row on landscape screens, 2 on square or portrait; sizes follow the tighter side of the window via `--u`/`--hu`; NEW BID flash and SOLD stamp). Phones use the in-app Live board (`#/board` in the bidder app)
- `docs/admin.html` + `docs/js/admin.js`: admin panel (Supabase email/password login, only emails in `public.admins`)
- `docs/js/common.js`: data layer (polls every 3 s; stage/admin also use realtime)
- `docs/js/xlsx.js`: tiny .xlsx writer for the admin "Download winners (Excel)" button
- `docs/print.html`: printable QR table cards
- `docs/config.js`: public Supabase URL + publishable key, written by `scripts/set-config.sh`
- `supabase/schema.sql`: tables, row-level security, bidding functions (safe to re-run); `add-admin.sql`; `check.sql` (read-only); `updates/` numbered SQL updates the owner runs once
- Bidding always follows the open and close times; test mode is only a practice label (banner, tests allowed)
- Items have an `item_no` (order only, set by drag/arrows in admin via `admin_reorder`) and an automatic, never-changing `item_code` like `CD-234` (admin panel and winners Excel only). Phones and the stage show the optional `custom_line_1` under the title instead
- Bids go up in steps of `min_increment` counted from `starting_bid` (enforced in `place_bid` and in `A.live().minNext` / `A.offStep`); Buy Now is the exact Buy Now price; the current leader may raise their own bid (one step or more) or use Buy Now
