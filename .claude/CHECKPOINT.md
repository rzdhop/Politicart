# Checkpoint

Current state only. History lives in git.

## Where to pick up (written at the end of the second session, 2026-12-25)

Everything is committed and pushed on `feature/optimistic-cerf-h8o0ju`
(tip: "D14, the rest: shops on the Paris blocks, ..."), not merged, no PR.
D14 (maps) is done but for the small items listed under point 3 below.
**Next, in the order the owner agreed:** D12 d (live Workshop push), then
the server-side reward quests ready for ads, then the server and interface
leftovers (points 4 and 5 below), then the migration behind Cloudflare.
The owner keeps the street walls as they stand (no stretch opened).

To look at a race in a browser: `npm run build -w @politikart/game`, then
`npx vite preview` in `apps/game` (port 4173); `?weathercapture=1` with
`window.__weather = { keys: [{ t, climate }], t }` set before the race holds
a chosen sky. Nothing of mine is left running outside the repository.

## Latest task -- 2026-12-25 (second session): owner's decisions, Three.js 0.188, shared-server work

Branch `feature/optimistic-cerf-h8o0ju`, pushed, **not merged, no PR** (the
owner did not ask for one). Read `docs/PLAN.md` section 1.2 bis for the
owner's answers to D7..D15 and PT-2; the sixteen review reports are kept in
`docs/reviews/R01.md` .. `R16.md`.

- **Checks at the tip:** typecheck clean; game 1,385 unit tests (70 files);
  server 233; `packages/ui` 557 (not re-run since the CSS commits); build
  about 443 kB brotli. E2E in headless Chromium (software WebGL): 66 of 84
  passed on the full run; the 17 that fail are race specs that need more
  than the 4 to 5 frames a second this machine draws (same frame rate on
  0.128, measured on the same fixed race; the plan's TST-1 « test clock »
  would fix them); the stale dashboard spec was fixed. Multiplayer spec: 5/5.
- **Done and pushed in this session:**
  - Phone layout (PT-4/5/6), hidden screens sit out store changes, request
    timeouts, one collection count, offline title.
  - Server hardening: login gate (scrypt queue, per-address budget, IPv6
    /64 keys, `TRUST_PROXY=cloudflare`), connection caps, drain on SIGTERM
    (`POLITIKART_DRAIN_S`), no source maps served, DB indexes and timeouts,
    stats document kept in memory, roster with ETag and compression.
  - Race fixes: results 40 s after the first human finisher (D12 b), parked
    karts, reversing into walls and obstacles, megaphone NaN, idle detection
    on input *changes*, away drivers not paid, a one-human room paid as solo.
  - **Three.js 0.128 -> 0.188** in one hop, colour management off
    (`engine/three.js` is the one import door). Portraits go through the
    canvas (no render target). The race is visually the same on a fixed
    seed (captures compared); the stage's velvet was retuned; other sheen
    materials (hair, cloth) now render as the template's values say, a
    little lighter than on 0.128: left as is, the owner may judge.
    `renderer.info.render.calls` now includes the shadow pass (three's own
    accounting change), so counts read about 300 higher than before.
  - Race CPU: `util.js doubles()` and one wake-up per snapshot: 70.8 ->
    45.1 ms of CPU per second of race (measured side by side).
  - Bandwidth: thinned snapshots (protocol 4): 53.0 -> 28.0 kB/s per
    player; a hidden tab gets 2 snapshots a second; a page from before a
    deploy is told to reload.
  - Reconnection (D12 c): seat held 20 s (`POLITIKART_HOLD_S`), client
    retries and resumes the race.
  - Deployment: `docker-compose.yml` (Cloudflare Tunnel, limits),
    Dockerfile with jemalloc and HEALTHCHECK, `docs/SELF-HOSTING.md`
    rewritten. **The image was never built** (no Docker daemon here).
  - Gameplay (owner's D7, D8, D9): soft drift (`state.js DRIFT`), penalty
    caps (`caps.test.js`), slipstream, rocket start, three levels with the
    player starting mid-grid (`data.js DIFFICULTY`, `levels.test.js`).
  - D12 a: Escape or the touch ✕ asks before leaving a team race
    (`store.ts quitAsk`, `PauseScreen.tsx QuitPrompt`).
  - D13: a solo race is paid only against the ticket of its start
    (`POST /api/race/start`, `accounts.js`); `POLITIKART_TEST_SOLO_MIN_S`
    is for the browser tests' server only.
  - D11: Politibox floor (30) and guarantee (`catalog.js PITY_AT` 12, the
    counter is `stats.pity`), trails sold (`TRAIL_PRICE`), first box free
    (`boxPrice`), level bonus flat at 150.
  - D10: the guest's pot (`catalog.js GUEST_CARRY`, localStorage
    `politikart-guest`), « Créer un compte pour tout garder » on results,
    select and shop, handed over at registration (`carry`). Not done: a
    locked candidate's stats shown in place.
- **Checks after those:** game 1,433 unit tests (73 files), server 241,
  typecheck clean, build about 446 kB brotli; browser specs run: shop 5/5,
  levels 2/2, multiplayer quit test passes (races on the test server last
  15 s: a browser test in a race has about ten seconds to act).
- **Not done yet, in the order planned:**
  1. D12 d (live Workshop push); seed the last `Math.random`; tie-break
     interpolation.
  2. A server-side reward quest system ready for ads (no ad network
     integrated: the owner's).
  3. Maps (D14, PT-2, the owner's top priority), design in
     `docs/reviews/R16.md` (11 steps). **Done:** weather drawn from the
     race seed and changing during the race (`engine/weather.js`, pure;
     `climate.js updateWeather` writes the same lights, fog, sky shader,
     clouds, glows, rain and wet road, nothing built mid-race); street
     walls from a painted façade atlas on Marseille, Montmartre and
     Versailles, both tiers (`decor/facade-atlas.js`, `decor/streetwall.js`),
     with windows that light at night; skyline rings and landmark cards on
     the five circuits (`decor/skyline.js`); awnings and hanging signs in
     relief on the street walls' shops (4 triangles a shop, same atlas);
     the Paris blocks' ground floors are a painted street of shops
     (`facade-atlas.js shopStrip`, `elysee-props.js kit().shops`), their
     stone tile slid by whole bays per block and its windows varied
     (`textures.js` facade); a brighter Versailles hedge; fireflies and
     petals follow a day/night change (`climate.js nightVisible`); hills on
     empty ground at Montmartre, Versailles and Marseille (`data.js hills`:
     they stay behind the walls from the road, seen from the heights only).
     **Left (smaller):** terrace and scooter cards against the walls on
     « détaillés » (R16 § 3.4), the upper floors of the Paris blocks do not
     light their windows with the weather (only the build-time batch does),
     the particles' tint keeps the starting climate, `streetwall.open`
     stretches (none set, the owner keeps the walls as they stand).
     **Owner's answers (2026-12-25):**
     the walls stay where they stand (no stretch forced open for now); rain
     takes a little grip, not much: at its wettest a kart turns 6 % less
     and a drift slides 18 % wider (`weather.js WET_TURN, WET_SLIDE`;
     `G.wet` set by `race.js simStep` from the layout's weather, read by
     `physics.js updateKart`, the same on the server and the clients).
     PROTOCOL is 5 for it (client `engine/net.js`, server `server.js`).
     Capture switch for visual checks: `?weathercapture=1` with
     `window.__weather = { keys, t }`.
  4. Server leftovers: binary snapshots, inputs on change, WebSocket Origin
     check, friend presence cache, parallel team payout, gifts by account,
     stale-chunk handling after a deploy, Docker build in CI, SRV-6.
  5. Interface: PT-8, PT-9, PT-13, sticky foot on select/tracks, dashboard
     confirmations, InviteBanner in garage/shop/lootbox.
- **Checks after the maps work:** game 1,469 unit tests (77 files), server
  241, typecheck clean, build about 457 kB brotli. The browser race tests
  (`e2e/game.spec.ts`) time out on the countdown in this container (22.5 s
  against a 20 s limit); the sources from before the maps work take 21.6 to
  24.6 s on the same machine, so it is the software rendering here.
  A new engine module that only a race needs must be listed in
  `apps/game/scripts/chunks.mjs` RACE_MODULES, or the core and race chunks
  import each other and the page stops at « Chargement… ».
- **Traps met:** a `//` comment in the middle of a long engine line eats
  the rest of the line (use `/* */`); the e2e game server listens on 4180
  and the preview on 4173, both reused if already running, so a stale
  `apps/game/dist` or another process on those ports gives false results
  (rebuild before a run); Playwright needs nothing special here now.

## Previous task -- 2026-12-25: fifteen-agent review, plan, five workstreams, playtests (on main)

Read this before starting anything: it says what exists, so it is not redone.

- **State:** merged to `main` by PR #23 (merge commit `2d83c90`), CI green.
  Tip checks: typecheck clean, game suite 1,375 tests (68 files), server suite
  224 tests, build about 425 kB brotli in total. Render redeploys `main` by
  itself (`autoDeploy`); the deploy itself was not observed, and the
  Dockerfile change below was never built (no Docker in the session).
- **The plan is `docs/PLAN.md`** (French, about 1,140 lines): research on
  engines and hosting, 15 owner decisions (D1 to D15), roadmap, glossary,
  a backlog of 149 rows with statuses, section 1.4 (measured results of the
  five workstreams) and section 1.5 (what seven playtesters found: fixes done
  and PT-1 to PT-15 left). The fifteen review reports themselves were scratch
  files and are gone; the plan is their digest.
- **Owner's decisions (2026-12-25):**
  - D1 Three.js: yes, upgrade r128 to r188 in place. **Not started.** Recipe
    in the plan, section 3.4: its own branch, two hops (r151 then r188),
    keep `WebGLRenderer` and a colour-compatibility mode, retune light per
    circuit against before/after captures, new features only afterwards.
    Measured by the study: 6 of 132 `THREE.*` names are gone, 1,089 of 1,155
    engine tests pass on r188 untouched. Start it after the owner's phone
    test, so its effects are not mixed with what they judge.
  - Hosting: the owner moves to their own server (CPU only, 24 GB) and does
    it themself. The `docker-compose.yml` plus `Caddyfile` recipe is in
    `docs/SELF-HOSTING.md`, untested. Keep the Neon `DATABASE_URL` to keep
    the accounts; a new domain signs players out.
  - Service worker: off. The Dockerfile builds with `ARG POLITIKART_SW=off`
    (the kill switch, which also removes an installed worker);
    `--build-arg POLITIKART_SW=on` turns it back on.
  - Balance: the owner uses the Workshop sliders (DEC-077) themself. Hint
    from the review: top speed within 0.97..1.04; two candidates (`zemmoule`,
    `lulu`) win 52 to 55 % of AI races.
- **Done in this task (all on main):**
  - *Gift:* `apps/server/src/gifts.js`: the account named « Sacha » receives
    the candidate `lulu` (Jean-Luc Mélèche) with a message, once.
  - *Dashboard* (`dashboard.js`, `DashboardScreen.tsx`, `ui/store.ts`):
    activity per day, user and race detail, filters and sorts, join a running
    room, ban, credit or take politicoins and XP, give or revoke a character,
    part or trail.
  - *Workshop* (DEC-077; `roster.js`, `AdminScreen.tsx`): per-candidate
    `stats` and `cdMult`, `game` settings (`announce`, `xpMult`, `coinMult`),
    search, export/import.
  - *Loading:* fonts out of the stylesheet and subset; engine split into
    core, race and one decor chunk per circuit. `apps/game/scripts/chunks.mjs`
    lists `RACE_MODULES` and `DECOR_CHUNKS`; the client reaches the race only
    through `engine/racegate.js`; `src/chunks.test.js` fails if anything the
    title loads imports a race or decor module statically. `PROTOCOL = 3`
    (`engine/net.js`). Service worker: `scripts/service-worker.mjs`, `sw.js`.
  - *Rendering:* road ribbons in culled chunks (`RIBBON_CHUNK` 192), `fold`
    with three states (`true`, `'merge'`, `false`), `aimSun`, shadow map
    1664², `restStage()`, GPU buffers freed between races.
  - *GPU particles:* `engine/gpuparticles.js` (stateless instanced quads),
    `engine/ambient.js` (per-circuit systems, rain, finish celebration),
    `decor/anchors.js`. `climate.js` must not import `ambient.js`: the rain
    is injected with `setRainMaker`. Near-camera size is capped (`near`,
    `maxScreen`).
  - *Gameplay:* AI no longer wedges; solo runs a fixed 60 Hz step with
    interpolation (`STEP`, `takeSteps`); walls slide, and riding one caps
    speed at 70 % (`WALL_CAP`); stuck recovery (« REMIS EN PISTE »); reverse
    on slopes; online, the AI drives an idle player (`afk`), who is not paid.
  - *Economy and server:* `SOLO_DAILY_XP = 3000` beside `SOLO_DAILY_COINS`;
    `GET //` no longer crashes the server; `ws` 8.23.4; six newcomers fit a
    room; `POLITIKART_MAX_RACES` is 2 on Render.
  - *Marseille west shore:* `coast` on the track (`data.js`), `setTerrain`'s
    third argument, `SEA_LEVEL`, `coastline()`, `atSea()` in
    `decor/context.js`, `marseille:cliff`; the other circuits are identical
    to the vertex.
  - *Playtest fixes:* toast and event title placement on every screen,
    `track.dim` (Versailles at noon), finish, grandstand and protest banners
    turned to the road, `twistLift` for the bike lane in banked corners,
    race timer face, dashboard fields.
- **Not verified, anywhere:** a real GPU or a phone (software WebGL only, so
  no frame rate); a full lap driven in one go; the Playwright end-to-end
  suite (the pinned Chromium was missing); the Docker build; several playtest
  fixes were not looked at again on screen (grandstand banner, particle size,
  banners over the finish celebration, dashboard fields, walls).
- **Open, in order:** the owner's phone test (frame rate on both tiers, and
  whether the decor is there during the 3-2-1 countdown: PT-1); the Three.js
  upgrade; PT-2 (« légers » has no roadside dressing, by DEC-076: owner's
  call); the goal « 2 super mini-turbos » cannot be reached until corners are
  redrawn (D7); D2 to D15 except those answered above; PT-3 to PT-15.
- **Traps met:** a `//` comment added in the middle of one of `track.js`'s
  long lines swallows the rest of the line (it removed the finish gantry from
  the scene once): put the comment at the end or use `/* */`. Build
  `@politikart/ui` before the game's typecheck, tests or build. Agent
  worktrees under `.claude/worktrees/` start from `main`, not from the
  working branch.

## Previous task -- 2026-11-19: relief, roadside density, building detail

- **Branch:** `feature/sleepy-mendel-nstrqs`, cut from `main` at `b8a63d8`
  (PR #21). Owner's answers: relief both played (profiles, banks) and seen
  (terrain), "légers" frozen so the gain goes to "détaillés", the five
  circuits at once, the ponytail and ECC skills installed from their
  repositories at the start of the session (their skill files only, not
  their hooks).
- **Done:** DEC-076 (new profiles and banks on the five circuits, `hills` on
  Marseille, `shapeGround` and the carved lattice, `decor/roadside.js` with
  its occupancy grid and recipes, relief on `building()`, `palace()` and
  `haussmann()`).
- **Tier 1 on the tip:** see the commit; screenshots of every circuit were
  taken through a throwaway viewer page under software GL, not in a race.
- **Follow-ups:** not driven on a GPU or a phone: the grades, the new banks
  and the frame rate on "détaillés" want a real race. The AI's lines do not
  read the camber. `thumbs.js` keeps its own terrain blend (no carve, no
  buttes). The stretched quay blocks of Marseille skew their new relief when
  turned. Versailles is the heaviest scene on "détaillés" (949k triangles).

## Previous task -- 2026-11-16: decor streaming, placeholders, server hardening

- **Branch:** `feature/funny-gates-xg5eys`, cut from `main` at `40d6db3`
  (PR #20). Owner's answers: stream the decor in chunks (no unloading), fix
  the critical and high security findings, apply the ponytail and ECC review
  procedures by hand.
- **Done:** DEC-074 (playable cut, `streamFrame`, incremental instanced
  flush, sliced fold, `cullDecor`, serverside `decor: false`); leaks freed
  between races (the sun's shadow map, trails, pilots' materials, four
  textures); `Skeleton` in the library and placeholders on the title's server
  cards, the stage bands, the race start, friend stats, the dashboard and the
  lazy screens; the server bounds an input's `seq` (one message froze a
  race), caps sockets, races and message rates, keeps one room per account,
  sends a CSP and its companions, locks failed logins per address before per
  account, holds solo reports to what a race can be and a day of them to
  1,500 politicoins (DEC-075), reads
  X-Forwarded-For only as `TRUST_PROXY` says.
- **Tier 1 on the tip:** typecheck clean; ui 542 + 8 skipped, game 1247,
  server 196; game build OK.
- **Also done, on the owner's "finish all":** sessions are stored under a
  hash of their token (both stores rekey the old ones when they open; tested
  on Postgres 16), `POST /api/password` and its form on the account screen,
  one alphabet per account name, a gradient id per `PartArt` drawing; the
  decor budgets are held to a median of seven builds and the spin-out test
  reads the heading on the step the spin ends (both failed now and then on
  `main` too). `@neon/config` and `@neon/env` are Neon's own
  (neondatabase/neon-pkgs, neon.tech maintainers).
- **Follow-ups:** `TRUST_PROXY` on Render is still `first` (forgeable) until
  the proxy chain is counted from `/api/admin/live`'s `forwarded`: it needs
  the live host. The race specs of the end-to-end suite were not run to the
  end here (no GPU: 3 frames a second, the countdown alone outlasts their 20 s
  wait, on `main` as well). The minimum password length is still 6 (the
  suites' accounts use 7). Every store `set()` still re-renders every
  screen. `preview.js` has its own `primeJob`/`primeSome`, which differ from
  prebuild.js's (visible objects only, the stage's look, its governor).

## Previous task -- 2026-11-02: items, Garage and Boutique redesign

- **Branch:** `feature/awesome-hamilton-ogmw8l`, cut from `main` at
  `6adcef2` (PR #18). Owner's answers: every race item redrawn, the Garage
  pushed from the title card, the results, the Politibox and the roster,
  the Boutique front end only (no economy change), a try-on on the stage.
- **Done:** DEC-071 (`engine/itemmeshes.js`: BRAV-M bikes with officers,
  Mediapart envelope, censure stamp, fact-check glass, strike barricade,
  tear gas; projectiles face their way; five new effect kinds), DEC-072
  (Garage card with a news badge, blue roster button, results and
  Politibox « Équiper », machine edges title/results/shop <-> garage),
  DEC-073 (Boutique over the live stage: fitting room with « Essayer »,
  `ShopHero`, `CollectionMeter`, « À votre portée » / « Prochain objectif »,
  `PartArt`, ShopCard `onTry`/`trying`/`spotlight`, `garage` MenuGlyph).
- **Tier 1 on the tip:** typecheck clean; ui 535 + 8 skipped, game 1236,
  server 185; game build OK. Browser (software GL, local server): title,
  Boutique, try-on, equip into the Garage and the roster render with no
  console error, desktop and phone; item props checked in a throwaway
  viewer. E2E (pre-installed Chromium 1243 via a scratch config):
  shop.spec and garage.spec 10/11 -- R-17 "races with a fully styled kart"
  times out on the countdown under software GL, and fails the same way on
  the untouched baseline.
- **Phone pass (after PR #19):** the Boutique keeps two columns on a phone
  held sideways (shelves scrolling past the fitting room pinned beside them,
  tighter header, hero and cards); « Essayer » scrolls the podium back only
  when it is out of view; the Politibox reveal fits a sideways phone (wider
  card, buttons on one line, history hidden, name never cut at the top);
  « Équiper maintenant » leads the result's buttons; an upright phone keeps
  its two-by-two shop grid; the results nudge reads right whatever the
  part's gender. Screenshots at 390x844 and 844x390: title, Boutique,
  try-on, reveal, Garage, roster, results; no console error.
- **Follow-ups:** the new effect kinds and the props not yet seen in a real
  race on a GPU; the Garage glyph could read more like a wrench; the Bourbon
  « légers » triangle budget sits at the top of its build-to-build spread
  (re-measure BEFORE at scale 4.5, or seed the decor's cosmetic draws).

## Previous task -- 2026-11-02: fun pass (one long lap, rewards, events, boxes, items, title screen, camera)

- **Branch:** `feature/sleepy-edison-ce5m9q`, cut from `main` at `f0161a4`
  (PR #17), pushed. Owner's answers: race format "1 long lap, circuits
  ~1.5x", less frustration yes, all rewards, full title redesign.
- **Done:** DEC-060 (camera yaw held during a spin), DEC-061 (circuits at
  scale 4.5, 2,700 samples, 13 box rows, sky 1,650 m), DEC-062 (one lap,
  four named sections), DEC-063 (soft stuns, comeback boost, hit grace,
  catch-up), DEC-064 (coins on the road, three seeded goals, podium streak,
  the server pays them), DEC-065 (instanced glass urnes, item tiers and
  jackpot, turbo3/dossier3/reserve, rear guard), DEC-066 (three seeded live
  events), DEC-070 (title hero over the live stage, `menu` component group).
- **Tier 1 on the tip:** typecheck clean; ui 524 + 8 skipped, game 1228,
  server 185; game build OK. Browser (software GL, dev server): a solo race
  runs with no console error; urnes, coins, CoinMeter, GoalTracker and the
  section counter render.
- **Not run:** the E2E suite (Chromium 1248 wanted, 1243 installed);
  `mobile.spec.ts` was edited for the help sheet; R-04/R-05/R-07b touch the
  title. Nothing measured on a real GPU or phone.
- **Follow-ups:** decor spread by scale reads sparser beside the road on
  Marseille and Montmartre (a road-relative spread would fix it); relief
  profiles stretched 1.5x so crests launch less; the Grand Canal reaches
  ~1.9 km; draw calls per frame not re-measured; solo pickups/goals are
  client-reported (capped 60 / 3, no anti-cheat); item rolls and the
  manif's lateral jitter still on `Math.random`.

## Previous task -- closed 2026-10-29: the maps, races, Politibox, multiplayer and loading overhaul

- **Branch:** `claude/racing-game-improvements-2f59ui`, cut from `main` at
  `61ebddb` (PR #16), pushed. Plan in `.claude/PLAN.md` (approved by the
  owner, Q1-Q6; all stages done, measured targets in its table),
  DEC-049..059, A-039..046. Workers in parallel worktrees (DEC-039), merged
  in order: wave 1 (stages 0, 1, 2, 5, 6), then `797d582` (the pre-build
  fix) and `decor/instanced.js`, wave 2 (`wt/net`, `wt/vfx` -> `865aba6`),
  stage 8 (`wt/ui8` -> `ebb652a`), wave 3 (`wt/d7c`, `wt/d7b`, `wt/d7a`),
  stage 9 (integration, budgets, records).
- **Found and fixed by the dispatcher:** the pre-build ran whole phases per
  step (R-25: circuits screen 140-170 ms; now 16-18 ms, DEC-057); tinted
  instanced batches drew white (r128's program cache; own materials,
  DEC-059); the fold ratio and the decor floor punished instancing (tests
  now leave instanced meshes out of the ratio and floor on triangles); the
  flat Élysée's ground was a 33k-triangle grid; "légers" ribbons now take
  every other sample; three load- or randomness-sensitive tests made robust
  (effects test waits for what it asserts, thumbnail steps best of three,
  pre-build key test timeout).
- **Tier 1 on the tip:** typecheck clean; ui 465 + 8 skipped, game 1183,
  server 183. Build: three 528 kB, engine-race 463 kB, react 219 kB, index
  102 kB, engine-stage 33 kB, screens-admin 20 kB, engine-box 16 kB; `.br`
  and `.gz` siblings.
- **E2E:** full runs after wave 2 (63/80), after 7c + stage 8 (64/83) and on
  the complete tip (64/83): every failure is in the software-WebGL
  race-start set (the 17 race specs; R-28 joins it, stalling at the green
  light after its new checks pass; R-05 now and then), except **R-20**
  ("the admin enters a race already running"): it fails in both full runs
  after stage 7a and passes alone (1.1 min, 50 s). The race is capped at
  45 s (nine laps of the E2E server's 15 s cap); a god joining mid-race
  builds the circuit synchronously and cold (no pre-build: the seed comes
  with the join), and the denser Élysée under a loaded software-GL run
  no longer fits: the race ends on its own and the console unmounts under
  the click on `#god-finish`. Follow-up below.
- **Measured** (PLAN.md "Targets", countdown frame at 1440 under software
  GL, WebGL call hook, `main` re-measured by the same probe):
  - détaillés: 706-944 calls / 270-401k tris (`main` 1,062-1,462 /
    185-277k): draws -30 to -39 %, within 1,400 / 450k.
  - légers: 125-182 calls / 64-79k tris, **Bourbon 96k, over the 90k
    target by 7 %** (`main` 115-234 / 54-62k).
  - snapshots 1.40-1.65 kB per player at 30 Hz (were 4.1-4.5 kB at 20 Hz).
- **The owner has not seen any of it on a real GPU or phone:** the new
  circuits and climates, the effects, the stage Politibox, the thumbnails,
  a team race over the internet with prediction.
- **Owner's to-do:** a race on each circuit x 3 layouts on desktop and a
  phone (A-046: "légers" triangles are up 18-68 % on `main`, draws are
  not); a two-browser team race on Render (A-041, A-044: 30 Hz snapshots on
  the free instance); the Politibox x5 on a phone; judge the thumbnails
  (A-045).
- **Follow-ups:**
  - Bourbon "légers" at 96k triangles at the start line (dozens of light
    batches in 800 m cells; finer cells cost draws);
  - AI lane/skill and item rolls still on `Math.random` (`G.rng` ready);
  - the cyclists' 0.5 kB of each snapshot (spline distance + offset would
    bring it under 1.5 kB);
  - track.js: the banked turn's inner half sinks under the ground plane;
    the crossing's car moves along its own length axis sideways; Bourbon's
    6 m humps blend into the terrain so no arch shows; `godcmd.placeAt`
    sets `k.y = 0` on relief;
  - new obstacle kinds (sardine stalls, pétanque, tour groups, 2CV, café
    chairs) need `OBSTACLE_KINDS` in track.js; fountain spray that slows
    karts needs physics; the funicular as Montmartre's crossing;
  - the Grand Canal plane reaches 1,275 m, past the 1,100 m sky dome;
  - catch-up boost zones (stage 4) skipped: they would change the seeded
    layouts; R-31 (`#h-net` in a team race) and a 120 ms
    `POLITIKART_TEST_DELAY_MS` multiplayer spec need a real GPU to run;
  - a test seed hook would let R-28 prove two seeds give two names;
  - the god's mid-race join (and any late joiner) builds the circuit cold:
    sending a running room's seed to the dashboard and pre-building it
    there would shorten a real admin's wait and give R-20 its window back.
- **Container notes:** worktrees need `cp -al node_modules` plus the three
  package `node_modules` and a `packages/ui` build; `.worktrees/`,
  `playwright.local.config.ts` (Chromium 1243 at
  `/opt/pw-browsers/chromium-1243/chrome-linux64/chrome`) and
  `apps/game/src/zz/` (scratch measurements) are in `.git/info/exclude`.
  Never `pkill -f` a pattern that the same command line contains.

## Previous task -- closed 2026-10-28: polish after the 3D select
- **Branch:** `feature/polish-after-3d-select`, cut from `main` at `12a745c`
  (PR #13, the 3D character-select stage). Workers in parallel worktrees
  (DEC-039), merged in order: `wt/kart` (`da1ff93`), `wt/ui` (`42e57c7`),
  `wt/pilot` (`4ed2da3`), then the race sway hook-up (`5883c6b`).
  DEC-047, DEC-048; DEC-044's consequence amended.
- **PR:** #14 (`feature/polish-after-3d-select` into `main`), CI green,
  merged as `2324b02`.
- **Live check after the merge (politikart.onrender.com):** the deploy
  serves `index-DBnMCFOm.js` and `index-z4kFYSxv.css`, the names a local
  build of `main` at `2324b02` produces. `/favicon.ico`, `/favicon.svg`,
  `/favicon-32.png` and `/apple-touch-icon.png` answer 200 with their
  types. Select screen upright (390x844) and sideways (844x390): all 16
  portraits, the note on glass, the screen ending 6px above it.
  **Found there:** the live `favicon.svg` did not parse as XML (its
  comment held `--bg, --gold`; XML forbids `--` in a comment), so browsers
  dropped the SVG icon and used the PNG. Fixed on
  `fix/favicon-svg-xml` (PR #15), with a test in `ui/App.test.tsx` that
  parses the SVG; Tier 1 there: ui 369 + 8 skipped, game 879, server 169.
- **The seven tasks:**
  1. Design System: the template's eleven old `screenshots/*.jpg` (real
     names in their pixels) removed from the artifact in one publish
     (version 18; 249 files listed by the read-back, 260 before), recorded
     in `.design-sync/NOTES.md` (`793e418`).
  2. Favicon: a gold P on the night panel over the tricolore, in
     `apps/game/public` (SVG, 32 px PNG, 180 px Apple touch icon, ICO
     16/32/48), linked from `index.html` by relative hrefs; the server
     serves them, the bare `/favicon.ico` included.
  3. The note banner (DEC-048): `#note` on night glass with a close button
     `#note-close` ("Masquer la note", `actions.hideNote()`); while it
     shows every screen but the Politibox ends `--note-room` above the
     viewport's bottom, `--note-h` measured by a ResizeObserver. New
     specs "R-10d the note banner on a phone".
  4. The server's kart (DEC-047): the headless race kart keeps every object
     but each geometry is a stub (type and parameters); 6 karts in about
     2 ms (was 7 ms); `race.test.js` asserts 5 ms at most.
  5. "Légers" folds (DEC-047): still decor (`track.js` `still()`,
     `foldStill`) and the race-low kart (`kart.js` `foldRaceLow`) baked and
     merged by finish. Élysée grid at 1440: 686 -> 271 calls on the
     countdown frame, 631 -> 254 live, triangles about 84k unchanged.
     RACE_GOLDEN's 16 hashes changed deliberately (the race-low half only;
     the race-high fingerprints are byte-identical).
  6. The portrait spec (R-26): `e2e/stage.spec.ts` renamed R-23 -> R-25 in
     the file; it now bounds each portrait's cost against its own render
     (`portraits.ms`, under 2.5x; 1.4-1.7 measured from idle to load 12)
     instead of the wall clock.
  7. Race-high head sway (DEC-044): `pilot.js` `RACE_SWAY`, `raceSway`: a
     couple of degrees of drift and a look into the steering, one rotation
     on the head's own node, no draw added; race-low and headless still.
     The race pilot is built with its idle anim again
     (`buildPilot(def, lod)`); PILOT_GOLDEN's 16 hashes moved only for
     the driver's one extra anim entry (mesh/triangle prefixes unchanged),
     RACE_GOLDEN unchanged. The kart merge's race-profile test compared the
     whole anim length of race-low and race-high; it now compares the
     kart's own anim and requires race-high to hold exactly one more entry.
- **Tier 1 on `5883c6b`:** typecheck clean; ui 369 + 8 skipped, game 878,
  server 169; no flakes.
- **E2E:** full run 60 passed, 17 failed of 77 in 24.0 min on an idle
  machine. All 17 are in the 19-title baseline (the race-start timeouts
  under software WebGL); R-20 "the admin enters a race already running"
  and R-05 "still races after switching to light graphics" passed;
  nothing failed outside the baseline, so no solo re-run. The new R-10d
  specs and the renamed R-25 stage specs passed.
- **Scans:** `namescan.mjs` finds nothing in `packages/` or `e2e/`, and in
  `apps/` only the allowed list in `looks.test.js`; no token or key in
  `origin/main...HEAD`.
- **Closed follow-ups:** the server's 7 ms kart build (now about 2 ms), the
  529-call "légers" race (now 254-271), the R-23 portrait spec's load
  sensitivity (now per-portrait cost), the frozen heads in races (race-high
  sways).
- **Fixed after the task (branch `fix/enter-on-focused-button`):** `game.js`'s
  window Enter shortcuts ("Jouer" on the title, "Rejouer" on the results,
  "Choisir le circuit →" on the roster) no longer fire when another button
  has the focus: the browser presses that button alone. A focused roster
  tile still goes on to the circuits (its own click is cancelled). The
  roster's footer holds Retour and Garage inside `#roster`, so the check is
  on `#roster .tile`, not `#roster`. Specs "R-07b Enter on a focused
  button" (3, no race). Item use on Enter in a race is unchanged.
  `#note-close` keeps its own guard (it also stops Space).
- **Follow-ups:**
  - "légers" races still draw about 84k triangles against the plan's 66k;
  - the portrait ratio test does not catch a pure render-cost regression
    (it bounds the cost per portrait against the render's own measure);
  - the favicon's PNG and ICO were generated by a script outside the repo:
    commit a small one under `apps/game/scripts`, or regenerate by hand;
  - the Politibox reveal's own 56px bottom padding does not clear a
    3-line note under about 340px wide;
  - the 5 new headless fold tests add about 50 s to Tier 1.

## Previous task -- 2026-10-28: the 3D character-select stage

- **Branch:** `feature/amazing-davinci-af7iw1`, cut from `main` at `b18667a`
  (PR #12, DEC-042: the live screens follow the design system's layout rules).
- **Plan:** `.claude/PLAN.md`, approved 2026-10-28 (owner answers Q1-Q11 at
  its top). DEC-043 (r128 port, stage look isolation), DEC-044 (one pilot,
  four levels, `LOOK3D`), DEC-045 (progressive portraits); A-036..A-038.
- **Stage 0 done:** plan, decisions, baseline. Baseline counts in PLAN.md
  (select 164/78 draws, race about 1,400/330, high/low). E2E in this
  container: 41 of 59 on `main`; the 18 race-start specs time out under
  software WebGL on `main` too (same set), so stages are judged against it.
  Playwright here needs `executablePath` pointed at the installed
  `/opt/pw-browsers/chromium-1243` (the repo's 1.64.1 wants build 1248).
- **Wave 1 done:** stage 1 (stage look, fabrics, geometry helpers; merged
  as `4eb65ca`), stage 2 (3D look specs for the 16 candidates; `2199f54`),
  stage 3 (design-system parts for the 3D select; `7485372`). Tier 1 on the
  tip: ui 369 + 8 skipped, game 600, server 166, typecheck clean. E2E: 40
  passed, 19 failed of 59: the baseline's 18 plus R-05 "still races after
  switching to light graphics", a countdown-timing flake that passes 1 in 5
  alone both on the tip and on stage 0 (`5ad0d14`), so not a regression.
- **Wave 2 done:** stage 4 (hemicycle stage scene; merged as `ec4c7c4`),
  stage 5 (pilot builder at four levels of detail, props; `22d3710`),
  stage 6 (kart stage profile, `kartstage.js`, race profile pinned
  hash-identical; `76dd0ae`). Tier 1 on the tip: ui 369 + 8 skipped, game
  786, server 166, typecheck clean, no flakes. E2E: 41 passed, 18 failed of
  59, exactly the baseline's 18 race-start specs (R-05 passed this run).
  Measured budgets:
  - stage 4 scene: high 14 draws / 18.7k triangles, low 12 / 7.6k.
  - stage 5 pilots: stage <= 22.3k triangles / 18-25 draws, race-high
    <= 5.5k / <= 3, race-low <= 2.1k / <= 2.
  - stage 6 stage kart: 27-40 draws.
- **Stage 7 done:** the 3D stage on the select and Garage screens, with the
  owner's pilot refinements (`5ba52ce`); merged as `da1ea50`, DEC-046.
  Tier 1 on the merge: ui 369 + 8 skipped, game 807, server 166, typecheck
  clean, no flakes. E2E: 49 passed, 21 failed of 70 in 40.5 min under load
  from parallel agents (load average 11-15 on 4 cores). The 21 failures are
  the baseline's 18 race-start specs (R-05 passed this run) plus 3 flakes
  that pass alone: R-10 "shows the touch controls in a race and accelerates
  by itself", Multijoueur "each player's Garage edits reach the other
  player's screen", and R-23 "hands every tile a placeholder at once, then
  every portrait within a minute". R-23 failed alone at load 15 (8 of 16
  portraits in 60 s) and passed twice alone at load 4 (36.7 s, 35.7 s).
  Measured budgets:
  - high 106 draws, 81.2k triangles, 19 -> 29 programs; the Garage with the
    laser trail 157 draws.
  - phone 87 draws / 63k triangles.
  - low 60 draws / 17.7k triangles / 16 -> 22 programs; the 6 extra are
    Garage parts compiled ahead, accepted.
  - portraits: all 16 in 10-32 s.
  - frame governor (DEC-046): a stage costing at least 100 ms per frame
    stands still and draws only when its picture changes. It is for really
    slow GPUs; nothing changes on a GPU that keeps up.
- **Stages 8 and 9 done:** stage 8 (the caricature pilots race; `kart.js`,
  `physics.js`, `lootbox.js`) merged as `591b541`, stage 9 (the go launch
  down the aisle; `preview.js`, `game.js`, `store.ts`, confetti in
  `hemicycle.js`) merged as `cde5d9f`; both merges clean. Tier 1 on
  `cde5d9f`: ui 369 + 8 skipped, game 849, server 168 (stage 8 added 2
  server tests), typecheck clean, no flakes. E2E: 55 passed, 17 failed of
  72 in 24.0 min on an idle machine. All 17 are in the baseline's 18
  race-start specs; R-20 "the admin enters a race already running" and
  R-05 passed this run; nothing failed outside the baseline. Measured:
  - race frames before -> after, Élysée with 6 karts: high grid 1,703 /
    502k -> 1,259 / 319k draws / triangles; low (1440) grid 663 / 77k ->
    529 / 72k; phone "légers" race 250-290 / 53-56k -> 160-210 / 49-53k.
  - race pilots: race-high 2-3 meshes / 4.3-5.5k triangles; race-low 1-2 /
    1.6-2.1k.
  - the server builds 6 karts in about 7 ms (was 25-35 ms). The plan's 5 ms
    target is not met, because the kart body must stay hash-identical;
    accepted, and the test asserts under 20 ms.
  - the launch: 1.4 s down the aisle, fading to `--bg` from 1.0 s;
    `#s-tracks` shows at once. No launch under reduced motion or on a still
    stage.
  - the tractor driver's bob is fixed.
- **Stage 10 done (task closed):** `f840fcc` keeps the phone-landscape
  showcase pinned and whole at every scroll position: held sideways the
  heading, the roster or the Garage's form and the button row share the
  left column (`.select-side`), so the sticky showcase's container is the
  whole scroll (the heading above and the buttons below had pushed it out
  of the top at the end, and its power box under the note at rest); the
  pin inset counts both 8px paddings. `52aa0e2` widens the real-name scan
  to the people behind all 16 candidates plus the template's donors, over
  `apps/`, `packages/` and now `e2e/`, and cleans the two comments it
  caught in `data.test.js`. README (the select screen, the code map),
  VISION, PLAN (all done), A-036..A-038 confirmed. Tier 1: ui 369 + 8
  skipped, game 850, server 168, typecheck clean. E2E: full run 56 passed, 18 failed of 74 in 26.4 min, all 18 in the 19-title baseline (the race-start timeouts under software WebGL); R-05 passed; nothing outside the baseline, so no solo re-run; the two new sideways specs passed. Secret
  scan of `origin/main...HEAD`: nothing found.
- **Final state:** all stages of `.claude/PLAN.md` done on
  `feature/amazing-davinci-af7iw1`, pushed; the PR is the dispatcher's
  next step. The Design System page is re-synced (`3d46ba4`, artifact
  version 16: `ShowcaseStage`, `Showcase` stage, `CharacterTile pending`,
  `Roster footer`, `SelectLayout`; the template on the pun names), and its
  generator scripts now live in `.design-sync/tools/` (recipe in
  `.design-sync/NOTES.md`). Open there: the template's eleven
  `screenshots/*.jpg` still show the real names in their pixels (owner's
  call).
- **Owner's to-do:** play the select screen on a real phone and a real GPU;
  judge the launch at full frame rate (here the stage stands still under
  software GL, DEC-046); judge the race pilots in a real race.
- **Follow-ups:**
  - the server's 6-kart headless build takes about 7 ms against the plan's
    5 ms target (the kart body stays hash-identical; the test asserts
    under 20 ms);
  - the low-poly desktop race (Élysée, 6 karts, 1440) draws 529 calls
    against the plan's 365;
  - the R-23 portrait budget (all 16 within a minute) is sensitive to CPU
    load: it failed alone at load 15 and passed at load 4;
  - the pilot's head is frozen in races (`idle: false`): no head sway on
    the track yet.

## Previous task -- 2026-10-27: politicoins, the Politibox, grades, parts, trails, two circuits, stats

- **Branch:** `feature/epic-turing-clj1rj`, cut from `main` at `1bbcd2e`, pushed.
- **Plan:** `.claude/PLAN.md`, all stages **done** (DEC-032..039, A-026..A-035).
  Every stage ran in its own worker agent dispatched by the session
  (DEC-039): wave 1 (catalogue, store, maps, lines, mobile), wave 2 (kart
  parts and trails, server economy, library components), then the shop and
  the Politibox, Garage locks and stats, the Garage in play.
- **Shipped:** politicoins paid per race, level-up and first race of the day;
  the Boutique (candidates by level AND price, parts by grade); the Politibox
  (120 coins, 2 % candidate, 4 % part or trail, coins otherwise, duplicates
  refunded) opened in a 3D sequence on the shared canvas; grades
  common/rare/mythic/incredible with CSS motion in `packages/ui`; six new
  kart style fields (exhaust, underglow, mast, nose, skin, trail) rendered
  with more detail and animated; five trails (lootbox-only) seen by every
  player; Montmartre and Marseille plus denser decor on the three Paris
  circuits; per-account stats and friends' stats on Compte; the admin grants
  coins from the dashboard; one LINES table with 4-6 variants per banner;
  the chase camera closer; kart cards on pause and results; no long-press
  selection on phones. Ownership is enforced on the server (DEC-035).
- **Tests:** Tier 1 green on the tip `733498e`: typecheck clean, ui 286 + 8
  skipped, game 455, server 164, audit 0. E2E: see the action log's last
  line (the container's software WebGL times out every desktop race-start
  spec, on main too; the economy, garage, dashboard, admin, mobile and
  multiplayer specs run).
- **Known flakes (pre-existing, pass alone):** `apps/server/src/race.test.js`
  "drives their kart from their input" (wall-clock, fails under load) and
  headless "knocks over a cyclist".
- **Owed by the human:** play a race on each new circuit and open a few
  Politibox on a phone; judge the grades of the parts and candidates
  (A-026, A-027) and the camera (A-033); say whether trails should also be
  sold; the first Render boot against Neon adds the three `politikart_users`
  columns (A-029: existing accounts keep what their level had unlocked).
- **Follow-ups:** the long straights of the circuits still read a little
  thin (a densification pass); per-user stats are read-modify-write
  (A-034); the two flaky timing tests deserve a looser budget; the
  `/design-sync` re-sync for the economy components and ChoiceGroup.

## Earlier task -- 2026-10-27: cast review, quieter HUD, admin dashboard and god seat

- **Branch:** `feature/relaxed-pascal-rlbpu6`, cut from `main` at `fd118b5`.
- **Shipped on the branch:** DEC-028 (three powers retuned: Déconstruction,
  Lâcher de chatons, Fauchage volontaire; Darmalin's "elle", the megaphone's
  "LULU" and Mélèche's quote fixed), DEC-029 (what a driver reads and hears
  is what landed on them; local sounds; the banner queue), DEC-030 (the
  admin's dashboard: stats, users with bans, live rooms and sockets; the god
  seat over `godJoin`, creative mode in the engine).
- **Tests:** Tier 1 green (game 254, server 118). E2E: admin, dashboard
  (R-19, R-20), garage form and mobile specs green. In this container the
  desktop solo-race specs and the multiplayer green-light check fail on the
  previous commit too (software WebGL, a slowed CPU), so they were judged
  against it, not against green.
- **Follow-up the same day (DEC-031):** the admin's absolute power. A god
  joins a running race at once; the console divine (G, or the dashboard's
  Contrôler) changes any race; lobby commands force start, circuit, teams,
  candidates and exclusions.
- **Owed by the human:** play a race and judge the banner cadence (A-021);
  say whether other powers should be retuned (A-020); try the console in a
  real team race (A-024, A-025).
- **Follow-ups:** the dashboard's user list is computed in memory from
  `listUsers` (fine for hundreds of accounts, not for hundreds of thousands);
  no e2e for a banned account's live socket beyond the lobby error line.

## Previous task -- closed 2026-10-20: cast admin, Garage and pun names, on main

- **Shipped:** `feat/cast-admin-garage` (pushed) is merged into `main` as
  `8922810`, whose tree is identical to the tested branch tip. Pages
  redeployed (bundle `index-A31GWlYp.js` carries the pun names), and Render
  (`politikart.onrender.com`) serves the new server.
- **Live checks 2026-10-20:**
  - `/api/kr` answers, with `accounts: file`, so there is no database yet.
  - `/api/roster` returns the default cast.
  - Registering `RIDA` gets 409.
  - The preflight allows PUT.
  - A roster PUT without a token gets 401.
- **Final test state:** Tier 1 green (ui 241 + 8 skipped, game 217, server
  100); `npm audit --omit=dev` 0; e2e 47/47 (the last full run was 46/47; its
  one failure was a spec-name collision, fixed and rerun 4/4).
- **Decisions:** DEC-021..027 (port onto main; E2E after every stage; pun
  names; ChoiceGroup; run every stage then push and merge; seeded admin;
  roster in the store).
- **Owed by the human:**
  - In Render > Environment, set `POLITIKART_ADMIN_PASSWORD_HASH` (made with
    `npm run -s admin-hash -w @politikart/server`). Until then nobody is
    admin and the Workshop is off.
  - Set `DATABASE_URL` (a free Neon Postgres) so accounts and the cast
    survive the free plan's sleeps.
- **Follow-ups:**
  - a `/design-sync` re-sync to upload ChoiceGroup;
  - main's per-IP login limiter trusts `X-Forwarded-For` (per-account
    limit added; see DEC-026);
  - the packages/ui story fixtures keep the old names (A-019);
  - rare flake: headless "knocks over a cyclist".
- **Local leftovers:**
  - branches `feat/multiplayer` (the reference implementation) and
    `Feature/vigilant-mendel-913389` (a redundant netrace de-flake), neither
    merged;
  - kept, not deleted.

## Previous task (on main's history)

- **Task:** online team multiplayer (plan in `.claude/PLAN.md`, DEC-014).
  Branch `feat/multiplayer`, cut from `main` at `e819070`. Not pushed.
- **Current phase:** DOCUMENT, done. **All 10 stages committed**:
  8449249 (plan), e8134bc (headless engine), be8de1c (routing by kart),
  7c850d9 (teams and points), e3c8944 (snapshot codec), 7229652 (server
  lobby), 1b32d6c (race worker), ce4486b (client lobby), 053eb9c
  (networked race), 61163cd (two-browser e2e), 06bc141 (container).
- **Next action:** the human decides whether to push and merge
  `feat/multiplayer`, and owes the manual checks below.
- **Owed by hand:** R-10..R-12 in a real solo race (stage 2 rewired every
  toast and sound; the e2e suite and unit tests pass, but a full three-lap
  race with items was not played by a person). A team race on two real
  machines on the LAN.
- **Known limits:** no local-kart prediction, so your own kart answers about
  half a round trip plus 100 ms late (fine on a LAN, felt over the
  internet). Below 20 fps the chase camera trails a networked kart, because
  its easing uses frame time capped at 50 ms. Remote players' workshop edits
  are not shown (A-011). Rooms live in one process's memory.
- **Open questions:** A-008..A-011 are the defaults chosen; none blocks.
- **Known working-tree noise:** 46 files show as modified after a
  line-ending restore (empty `git diff`; see `.design-sync/NOTES.md`).

## Checkpoint commit

- **Hash:** `e819070` (the pre-task checkpoint; main and feat/design-system point here)
- **Branch tip:** `06bc141` on `feat/multiplayer`, Tier 1 green, e2e 29/29
- **Subject:** Record the line-ending trap found on the design-sync re-sync
- **Branch:** `feat/multiplayer`
- **Tree at checkpoint:** clean in content (`git diff` empty)
- **Pages:** run 38709974819 green for this commit.

## Tier-1 baseline

Measured 2026-10-15 at `e819070`, before any multiplayer change:

    npm run typecheck   # clean
    npm run test        # ui: 13 files, 235 passed + 8 skipped; game: 6 files, 52 passed
    npm audit --omit=dev  # 0 vulnerabilities

Historic, from the design-system task:

**Tier 1 as of stage 1 (green):**

    npm install            # clean, 95 packages, 0 vulnerabilities
    npm run build          # vite lib build + tsc declarations -> dist/
    npm run typecheck      # tsc --noEmit, clean
    npm run test           # vitest, 14 files / 341 tests passing
    npm run build-storybook -w @politikart/ui   # 115 stories, 46 components
    npm audit              # 0 vulnerabilities (with and without dev deps)

All four run from the repo root across workspaces. The game's regression
contract stays UNVERIFIED until stage 7 lands the Playwright suite -- that is
the stage that gives Part C its net.

## Regression contract

The game at `index.html` must keep working. No item here may break.

| # | Functionality | Covering test | Status |
|---|---|---|---|
| R-01 | Title -> character select -> track select -> race -> results flow | `e2e/game.spec.ts` R-01 (6 specs) + R-01b | COVERED |
| R-02 | Live HUD: position, lap, timer, speed, drift gauge, item slot, power gauge, toasts, wrong-way, countdown | `e2e/game.spec.ts` R-02 (4 specs) | COVERED |
| R-03 | Pause / resume / quit to menu | `e2e/game.spec.ts` R-03 (3 specs) | COVERED |
| R-04 | Mute toggle (button and `M` key) | `e2e/game.spec.ts` R-04 (2 specs) | COVERED |
| R-05 | Graphics toggle: detailed with shadows vs light low-poly | `e2e/game.spec.ts` R-05 (2 specs) | COVERED |
| R-06 | Workshop (admin only): rename, colours, kart defaults, livery, posters; saved on the server for every player; reset | `e2e/admin.spec.ts` R-06 workshop (3 specs) | COVERED (redefined 2026-10-20) |
| R-07 | Keyboard controls as documented in the README controls table; Enter is a screen shortcut only where no other button has the focus (a roster tile still goes on) | `e2e/game.spec.ts` R-07 (3 specs) + R-07b (3 specs) | COVERED (R-07b 2026-10-28) |
| R-08 | Minimap canvas rendering | `e2e/game.spec.ts` R-08 (1 spec) | COVERED |
| R-09 | Window resize without layout or renderer breakage | `e2e/game.spec.ts` R-09 (2 specs) | COVERED |
| R-10 | Three laps, five AI opponents, rubber-banding | none | UNVERIFIED (manual) |
| R-11 | 16 characters (pun names) with their stats and signature powers | none | UNVERIFIED (manual) |
| R-12 | 14 items with rank-weighted odds from golden ballot boxes | none | UNVERIFIED (manual) |
| R-13 | 5 circuits (Élysée, Palais Bourbon, Versailles, Montmartre, Marseille) with ramps, tricks, pits, dash panels, chicanes, crossings | `e2e/game.spec.ts` "offers the five circuits" + `engine/headless.test.js` (every circuit built and raced headless, road and mesh budget) | COVERED (redefined 2026-10-27: five cards) |
| R-14 | Synthesized WebAudio sound and music | none | UNVERIFIED (manual) |
| R-16 | Team race: an account hosts, players join by code or invitation, race on opposite teams, see team points and each other's Garage styles; the static (Pages) build without a server offers no Multijoueur | `e2e/multiplayer.spec.ts` (4 specs) + `apps/server/src/*.test.js` | COVERED 2026-10-20 |
| R-17 | Garage: style your own kart (colours, wheels, spoiler, pods, number, sticker); kept in the browser; reset; races with it | `e2e/garage.spec.ts` (4 specs) + `engine/garage.test.js`, `engine/kart.test.js` | COVERED 2026-10-20 |
| R-18 | Admin access: only the env-seeded admin account sees the Workshop; visitors, normal accounts and the static build never do; logout hides it; admin kart defaults reach players' Garage | `e2e/admin.spec.ts` access specs + `apps/server/src/admin.test.js`, `roster.test.js` | COVERED 2026-10-20 |
| R-15 | Playable from GitHub Pages at the documented URL | Pages workflow run 38699287498 + HTTP check of the published index and bundle | VERIFIED 2026-10-15 |
| R-21 | Economy: politicoins per race, the Boutique (candidates by level and price, parts by grade), the Politibox (odds, refunds) and its opening; guests see a disabled shop, the static build none | `e2e/shop.spec.ts` (5 specs) + `apps/server/src/economy.test.js`, `engine/catalog.test.js`, `engine/lootbox.test.js` | COVERED 2026-10-27 |
| R-22 | Ownership: the server drops any kart part or trail the account does not own before a room sees it; the Garage greys unowned options behind their grade badge and leads to the Boutique; the static build offers every part | `e2e/garage.spec.ts` R-22 + `e2e/multiplayer.spec.ts` (the host buys her gold wheels first) + `apps/server/src/lobby.test.js`, `engine/garage.test.js` | COVERED 2026-10-27 |
| R-23 | Six new kart part categories and five trails rendered and animated; trails and candidate grades shown in the lobby; kart cards on pause and results | `e2e/multiplayer.spec.ts` (lobby badges), `e2e/game.spec.ts` R-03 and `e2e/mobile.spec.ts` (`#pause-kart`) + `engine/kart.test.js`, `engine/trail.test.js`, `engine/headless.test.js` | COVERED 2026-10-27 |
| R-24 | Per-account stats and friends' stats on Compte; the admin credits politicoins from the dashboard; a long press on a phone selects nothing | `e2e/dashboard.spec.ts` R-24 + `e2e/mobile.spec.ts` "a long press selects nothing" + `apps/server/src/economy.test.js`, `touch.test.ts` | COVERED 2026-10-27 |
| R-25 | The 3D select stage: the hemicycle and podium with the candidate's kart and pilot inside the showcase band at 4 viewports, drag and keys, the go launch (tracks within 100 ms, none under reduced motion), the Garage on the podium, the budgets on both tiers, the phone-landscape showcase pinned at every scroll position | `e2e/stage.spec.ts` + `engine/preview.test.js`, `preview-launch.test.js`, `hemicycle.test.js`, `pilot.test.js`, `ui/App.test.tsx` | COVERED 2026-10-28 |
| R-26 | Progressive portraits: 16 tiles at once on placeholders, each `data-portrait="ready"` as it lands, in at least 3 patches; from the stage's first frame each portrait costs under 2.5× its own render (`portraits.ms`), whatever the CPU load (1.4-1.7 measured, idle to load 12) | `e2e/stage.spec.ts` "hands every tile a placeholder at once, then every portrait one after another, each at about its own render cost" + `ui/App.test.tsx` | COVERED 2026-10-28 |
| R-27 | The note banner on phones: glass backing, nothing tappable under it at rest or scrolled, closable; the favicon served | `e2e/mobile.spec.ts` "R-10d the note banner on a phone" (sits on night glass at each phone size, closes from its × button) + `ui/App.test.tsx` (the × button, the page icons) + `apps/server/src/server.test.js` (serves the icons) | COVERED 2026-10-28 |

**Stage 7 maps the contract to specs** in `e2e/game.spec.ts`, whose describe
blocks are named for the items above (R-01 .. R-09, plus R-01b for the results
screen). Once that suite is green, those rows stop being UNVERIFIED. R-10..R-14
stay manual: lap counts, item odds, circuit features, procedural models and
synthesised audio are not things a DOM-level suite can assert, and R-15 is a
deployment check for stage 14.

**DEC-009 records the consequence**: the game's element ids are now a contract
the React port must preserve, because the suite drives the game through them.

R-01..R-09 are COVERED as of stage 7: `npm run test:e2e` runs 27 specs against
the real game in Chromium in about 2.8 minutes, and must be green after every
stage from 8 to 13.

R-10..R-14 stay UNVERIFIED by choice, not oversight: lap counts over a full
three-lap race, rank-weighted item odds, circuit features, procedural models
and synthesised WebAudio are not things a DOM-level suite can assert without
either minutes of automated driving per run or white-box hooks that the port
will delete. They are manual checks, to be done by hand before close-out.
R-15 is a deployment check for stage 14.
