# Decisions

Append-only. Context -> decision -> consequence. IDs never renumber.

## DEC-001 -- Extract a component library rather than sync the game as-is

**Context.** `/design-sync` was invoked on this repo. The repo held two files
(`README.md`, `index.html`) and no component package: no `package.json`, no
build, no exported components, no stories. The sync pipeline needs compiled
components to produce a bundle, prop contracts and preview cards; run against
this repo it would have produced an empty design system.

**Decision.** Build a real component library in this repo first, extracted from
the visual language already present in `index.html` (tokens, panels, buttons,
HUD readouts), then sync that package.

**Consequence.** The sync is deferred behind an implementation task. The repo
gains a `packages/ui` workspace and a build step it did not have.

## DEC-002 -- React + TypeScript + Vite for the library

**Context.** The converter needs an esbuild-bundlable package with a compiled
`dist/`. Claude Design renders React. Options weighed: React+TS, React+JS,
framework-free web components.

**Decision.** React 19 + TypeScript, Vite library build, emitting
`dist/index.js` plus `dist/index.css`. Package name `@politikart/ui`.

**Consequence.** TypeScript prop types become the `.d.ts` contracts the design
agent codes against -- the strongest fidelity signal available. Cost: the repo,
previously zero-dependency, acquires a toolchain. Web components were rejected
because Claude Design renders React, so the design agent would have had far less
to work with; plain JS was rejected because hand-written JSDoc yields weaker
generated contracts.

## DEC-003 -- Port the game UI layer to React

**Context.** The library could have been extracted *alongside* an untouched
`index.html` (zero risk, but the two drift apart), or the game UI could be
ported onto the library (single source of truth, much larger blast radius).
The risk of the larger path was raised explicitly with the human before
planning; they chose the port.

**Decision.** Port the DOM overlay layer (title, workshop, character select,
track select, HUD, pause, results) to React components consuming
`@politikart/ui`. The Three.js engine -- physics, scene building, AI, items,
audio -- is moved behind a seam, not rewritten.

**Consequence.** No drift: the game and the design system share one definition of
every button, panel and HUD readout. **Accepted loss:** `index.html` is no
longer playable by double-clicking it; the game acquires a build step, which the
current README advertises against ("No build step, no install: the whole game is
in that single file"). GitHub Pages therefore needs either a committed build
output or a CI workflow -- planned, not incidental. The 60fps HUD is the named
riskiest part of this port and is staged to keep imperative per-frame writes
rather than React state.

## DEC-004 -- Storybook in the package

**Context.** `design-sync` has two fidelity paths: with a Storybook it verifies
every generated preview against the repo own Storybook render (true screenshot
pairs); without one, previews are authored and graded on an absolute rubric.

**Decision.** Add Storybook with one story per component.

**Consequence.** Highest-fidelity preview verification, and the stories double as
the repo own component documentation. Cost: a large dev-dependency install and
a longer sync run.

## DEC-005 -- Full UI surface in scope (~30 components)

**Context.** Either the whole surface, or a ~12-component core menu kit skipping
the HUD and admin form.

**Decision.** Cover the whole surface: tokens, typography, Button, Panel,
Screen, Row, Tricolore, roster tiles, showcase, stat bars, power box, track
cards, all HUD readouts, results table, admin form fields, note banner.

**Consequence.** The HUD readouts -- the most distinctive part of the look -- are
included. The surface is small enough that cherry-picking would have saved
little.

## DEC-006 -- npm workspaces as the monorepo tool

**Context.** Only npm is installed on this machine (npm 11.13.0, Node v26.10.0);
pnpm, yarn and bun are all absent. The repo has no lockfile yet.

**Decision.** npm workspaces. A `package-lock.json` at the repo root becomes the
single lockfile, which also fixes the install command `design-sync` will detect
(`npm ci`).

**Consequence.** No new package manager to install. Node v26 is very new; if a
dev dependency rejects it, that is recorded as an assumption to revisit rather
than worked around silently.

## DEC-007 -- Pin three@0.128.0 rather than upgrade

**Context.** The game loads Three.js r128 from cdnjs as a global. Bundling the
engine means taking `three` as an npm dependency. Exploration found
`THREE.sRGBEncoding` at index.html L327, which was removed in three >= 0.152;
other r128-era APIs may be similarly affected.

**Decision.** Depend on `three@0.128.0` exactly, matching the CDN build.

**Consequence.** The port changes packaging only, not rendering behaviour. The
engine stays on a 2021 Three.js, which is a known debt. Upgrading is its own
task -- changelog review plus a full test pass -- and explicitly not a side
effect of this one.

## DEC-008 -- GitHub Pages deploys from a GitHub Actions workflow

**Context.** The React port requires a build step, so Pages can no longer serve
the repo root directly (DEC-003's accepted loss). Options: commit the build
output to `docs/`, or build in CI.

**Decision.** A GitHub Actions workflow builds on push to `main` and deploys to
Pages. Resolves assumption A-004.

**Consequence.** Build artifacts stay out of git and the published site can
never go stale from a forgotten local build. Requires the repository's Pages
source to be set to "GitHub Actions" once, by hand, in repo settings -- noted
here because the deploy will not work until that click happens.

## DEC-009 -- The game's element ids are a contract the port must keep

**Context.** Stage 7 builds the Playwright suite that is the regression net for
the whole port (stages 8-13). For that net to mean anything, it has to drive the
game the way a player does -- through the DOM and the keyboard -- rather than
through internal functions, which the port will move or delete. That makes it
depend on the game's element ids: `#s-title`, `#roster`, `#h-speed`,
`#adm-name-victor`, and the rest.

**Decision.** Treat the existing element ids as a public contract. The React
components written in stage 12 must render the same ids on the same elements.

**Consequence.** The suite keeps testing *the game* across the port instead of
testing the port's choice of markup, so a red test means a real regression. The
cost is that the React layer inherits id names it would not otherwise choose,
and ids must stay unique -- which is already why the library renamed `#hud` and
`#minimap` to classes (see `.design-sync/NOTES.md`): the components are reusable
and carry classes, while the game's instances of them carry the ids.

**One deliberate exception.** The results screen is unreachable without
white-box access: `G.resultsAt` starts at `Infinity` and the race ends only when
the player completes three laps, so reaching it by driving would take minutes of
reliable automated steering per run. That one spec calls the game's own
`showResults()` and is expected to break at stage 11 or 12, where it should be
re-pointed rather than treated as a regression. It is labelled as such in
`e2e/game.spec.ts`.

## DEC-010 -- The engine's event queue carries player-facing text only; sound stays a direct call

**Context.** Stage 10 moves physics, items, powers and AI out of `game.js`.
The plan said their inline `toast()` and `sfx()` calls would be replaced by
an event queue the engine emits. Roughly 45 call sites were involved: toasts
and hints that wrote straight into the HUD from inside the physics step, and
sound effects that call the WebAudio module.

**Decision.** `engine/events.js` is a FIFO of `{type, text}` events for
`toast` and `hint` only. The engine modules import `toast` and `setHint` from
it, so the moved bodies keep their original call shapes unchanged, and
`frame()` drains the queue once per frame straight after the physics step,
at the point where the text used to be written. `sfx()` keeps being called
directly from the engine. Player input reaches the engine through a second
small seam, `engine/input.js`, where the owner of the controls registers a
source once and physics reads through it.

**Consequence.** The engine makes zero HUD writes from inside the step, which
is the property stage 11 needs, and the drain point keeps the on-screen order
of toasts within a frame identical to before. Sound is not deferred because
`engine/audio.js` is already engine-side and DOM-free, and a one-frame delay
between a bump and its sound would be audible for no gain. Item and power use
triggered from the keyboard now shows its toast on the next frame rather than
synchronously, at most 16 ms later. The queue is unit-tested in isolation
(`events.test.js`, `input.test.js`), which gave `apps/game` its first vitest
setup.

## DEC-011 -- One state machine owns the game's flow; `G.state` is a read-only view of it

**Context.** The original game kept two parallel records of where it was:
`G.state`, a string assigned by hand at every transition, and the `hidden`
attribute on six screen sections toggled by `showScreen()`. Each transition
wrote both, in whichever order the call site chose, and nothing checked that
they agreed. The exploration map named this a desync bug class the port would
inherit unless the two collapsed into one source of truth.

**Decision.** `engine/machine.js` holds the current state and a transition
table of the game's real paths (title, select, tracks, admin, countdown, race,
paused, results). `transition()` throws on a move not in the table and
notifies listeners after an accepted one. The UI shows screens, the HUD and
the note banner from a single listener; nothing else toggles a section.
`G.state` stays readable for the engine code that branches on it, as a getter
over the machine, and assigning to it throws. The engine's own moves
(`startRace` into countdown, the countdown into race, `endRace` into results)
go through the same call. The engine returns one payload per frame
(`engine/payload.js`, pure and unit-tested) and the UI renders it;
`stepRace()` performs no DOM writes at all.

**Consequence.** A wrong screen is now impossible without a thrown error at
the call site, which the E2E net catches. The cost is strictness: a path the
table does not list (a double click on "start" while already counting down,
say) throws instead of silently restarting as the single file did. That is
the intended trade. The results-screen E2E spec, which DEC-009 said would
break here, now calls the engine's `endRace()` through `window.__kr`, the one
hook the game installs for the suite.

## DEC-012 -- Library components expose inner parts through explicit part props, never through ids they invent

**Context.** DEC-009 makes the game's element ids a contract: the E2E suite
drives `#r-body`, `#h-speed`, `#h-drift`, `#h-pname` and `#h-pkey`, and
several of those sit on an *inner* element of what is now one library
component -- the `<tbody>` of `ResultsTable`, the number `<span>` of
`SpeedReadout`, the fill `<i>` of `DriftGauge`, the name and key-hint lines
of `PowerGauge`. A component's own props spread onto its root, so a consumer
had no way to put an id on the part the contract names.

**Decision.** Where the contract needs an inner part addressed, the component
takes an explicit, optional props bag for that part (`bodyProps` on
`ResultsTable` in stage 12; `valueProps`, `fillProps`, `nameProps` and
`keyHintProps` on the HUD readouts in stage 13), spread onto that element.
The library never bakes in a game id, and the game never reaches into a
component's DOM to patch one in.

**Consequence.** The design system stays reusable (no ids, no game knowledge)
and the E2E suite keeps driving the game through the ids it always has, so
DEC-009 holds without a single spec selector changing. The cost is a few
extra optional props on five components, each documented as what it is for.

## DEC-013 -- The design-sync ships a `PreviewRoot` provider rather than relying on the page background

**Context.** Stage 15 synced `@politikart/ui` to Claude Design. The
system is dark-only: its stylesheet paints `body` and every component assumes
that canvas. The sync tool's preview cards paint their page white, and the
Storybook decorator that paints the canvas would not bundle (the preview
imports the source stylesheet, whose font files esbuild has no loader for).
Options: fork the converter's decorator bundling to add a loader, or supply
the context through the tool's provider knob.

**Decision.** A repo-owned component, `.design-sync/preview-root.jsx`, is
added to the bundle through `cfg.extraEntries` and set as `cfg.provider`. It
wraps each story in the system's background, foreground and body font, with
horizontal padding only so full-height stories fit the capture viewport. It
ships as `window.PolitikartUI.PreviewRoot` and the conventions header
tells the design agent when to use it (fragments on a page that does not
carry the system's `body` rule).

**Consequence.** Config-only, no converter fork; the fix persists across
re-syncs. The bundle carries one extra export that is not part of the
package's own API, documented as such. The target project is "Politicart
Design System" (`b7586fe5-3495-4448-ab55-58afb71f3c81`), pinned in
`.design-sync/config.json`; re-syncs run from `/design-sync` and skip
unchanged components through the uploaded anchor.

## DEC-014 -- Team multiplayer runs on an authoritative Node server that reuses the engine headless

**Context.** The human asked for players to race together in teams: a local
server first, deployable to a container host later, serving the game itself.
The engine keeps truth in plain objects but was written for one player: a
global input, `G.player` checks for every message and sound, variable dt and
unseeded randomness. Options: lockstep, host-in-browser, a framework such as
Colyseus 0.18.9, or an authoritative server on `ws`.

**Decision.** The server imports the existing engine modules and steps them
at a fixed 60 Hz inside one `worker_thread` per race (`G` and the machine are
module singletons). Browser-only calls get a headless guard. Player checks
become routing by kart (`say`, `tell`, `sfxFor`), resolved locally in solo
and per socket on the server. Clients send controls and render snapshots
interpolated ~100 ms behind. Transport is `ws@8.22.0` with JSON. Teams are a
`k.team` field and an `isFoe` filter; points 10/8/6/4/2/1.

**Consequence.** One rule set for solo and multiplayer, no reimplementation.
Solo keeps its variable dt and feel. Every new engine call must stay
DOM-free or guarded, or the server stops booting. The local kart lags by
about half a round trip plus 100 ms until prediction is added.

## DEC-015 -- The Pages build can name a remote game server; Render hosts it for free

**Context.** The human wanted team races playable from the web for free. Pages
is static and DEC-014's client only looked for the server at the page's own
origin, so the published page was single-player. A temporary tunnel
(Cloudflare quick tunnel) from a cloud session was tried: the session's
network allows only an HTTPS proxy and the session itself is reclaimed when
idle, so the link could not open and would not have lasted. Fly.io, already
configured, needs a payment card.

**Decision.** The game build reads `VITE_POLITIKART_SERVER`, a remote server origin;
`net.serverUrl` and `net.probeServer` take it as an optional base and fall
back to the page's origin. The Pages workflow passes the `POLITIKART_SERVER_URL`
repository variable. The server's `/api/kr` probe sends
`access-control-allow-origin: *` so the cross-origin probe can be read; the
WebSocket needs no CORS. `render.yaml` deploys the existing `Dockerfile` on
Render's free plan, one instance.

**Consequence.** One click on Render and one repository variable make the
published page multiplayer, with no code change; unset, nothing changes. The
free instance sleeps after 15 idle minutes: a cold probe takes about a minute
and a sleeping server drops a running race. The server accepts sockets from
any origin, as it already did.

## DEC-016 -- Kart contact is one impulse per contact; circuits scale with their sample count

**Context.** The human found kart-on-kart contact flat and too costly, spun
karts often drove off backwards, and asked for bigger circuits, more items
and five new candidates. Contact multiplied both speeds by 0.97 on every
frame of overlap (a ten-frame rub cost about 26 %) and replayed the bump
sound each frame; a stun spun the kart at 11 rad/s and left it at whatever
angle it stopped. Scaling the spline points alone would have stretched the
600 samples apart and changed every distance counted in samples (feature
lengths, the AI look-ahead, power offsets, lap detection), and moved the
road under the hand-placed decor.

**Decision.** Overlap is still pushed apart every frame, but the bump --
shove, speed loss, sound, hop, sparks, camera shake -- happens once per
contact (a 0.3 s `bumpCd`). The shove goes into a decaying knock-back
velocity (`kx`, `kz`) split by weight; speed loss runs from 2 % (side by
side) to 10 % (head-on). The last 0.4 s of a stun blends the heading to the
road's tangent, and `endStun` does the same when an item cuts a stun short.
Circuits carry a `scale` (1.5) applied to their points, `CFG.samples` grows
to 900 to keep the sample spacing, and the themed decor is laid out at scale
1 in a group: pieces 14 m and wider stretch with the circuit, smaller ones
only move. Bump and shield state travel in snapshots (`bu`, `bp`, `bs`,
`sh`) so team races draw them too.

**Consequence.** Races are about 1.5 times longer. Five items (Langue de
bois, Cumul des mandats, Fact-checking, Pantouflage, Référendum) and five
candidates (Gaspard Tableur, Jean-Mi Vérité, Martine Fichet, Aymeric de
Bruxelles, Thierry Volte-Face) join; `applyPower` lets Ralliement play
another candidate's power. Big decor is stretched horizontally, not taller.

## DEC-017 -- Touch play goes through the input seam; touch mode follows the player

**Context.** The human asked for the game to be playable on phones as well
as computers. The page had no viewport meta (a phone drew it as a zoomed-out
desktop page), the controls were keyboard only, pause was Escape, and the
note told phone users to come back on a computer. The human chose ◀ ▶
buttons over a joystick or tilt, automatic acceleration, and racing in both
orientations.

**Decision.** `src/touch.ts` keeps what the on-screen buttons hold and a
"touch mode" flag: on at load for a coarse pointer, on at the first touch,
off at a driving key. game.js's one input source merges the keyboard with
it, and in touch mode throttles unless the brake is held. The buttons
(`ui/TouchControls.tsx`) ride on the HUD layer and use pointer capture, so
multi-touch works and a thumb can roll across the steering pad; item and
power taps go through the same store actions as the keys (`useItem`,
`usePower`), which already route to the server in a team race. Their item
icon and power charge are written imperatively from the HUD writer. The
camera widens and pulls back as the aspect drops below 1. On small screens
the select screen hands the preview a frame (`setPreviewFrame`) and the kart
is drawn into that rectangle only. Layout fixes live in game.css; the one
library change is the controls grid filling its panel.

**Consequence.** One input path for keyboard, touch and both together; the
engine is unchanged except the portrait camera and the preview frame.
Phones start on low-poly graphics at a 1.5 pixel ratio. Full screen is
offered where `document.fullscreenEnabled` (not on iPhone). Screens centre
with auto margins, so a screen taller than the display scrolls from its
top.


## DEC-018 -- Race messages reach only the drivers they concern

**Context.** The human found the banners noisy in a race: every item and
power another kart used was announced to everyone ("LA BRAV-M INTERVIENT !"
when the BRAV-M was nowhere near). `tell(k, mine, others)` sent `others` to
every driver but k.

**Decision.** `tell(k, mine, others, to)` sends `others` only to the karts in
`to`, the ones the move actually hit (stunned, slowed, swapped, robbed,
boosted). Without `to`, only k is told. Moves that affect nobody else
(Pantouflage, Épandage, Grève générale, Rond-point, Fake news, Temps de
parole) now use `say`. The victims' texts were rewritten in the second
person.

**Consequence.** A driver sees what they did and what was done to them,
nothing else. BRAV-M also always sends two bikes, one on each side, both at
the single kart ahead when there is only one.

## DEC-019 -- Accounts live on the game server, in a JSON file or Postgres

**Context.** The human asked for accounts, levels that unlock candidates,
friends and invitations into team races, and chose (2026-10-19): storage in
a file by default and Postgres when configured; four starting candidates
and one more per level; request-and-accept friendships; guests limited to
the four starters, no level, a pseudo of their choice, and joining rooms
but never creating them. Render's free disk does not survive a restart.

**Decision.** `apps/server/src/store.js` is one async interface with two
backends: a JSON file rewritten atomically (POLITIKART_DATA, default
`apps/server/data/politikart-accounts.json`, `:memory:` for tests) and Postgres
through `pg` 8.23.1 when `DATABASE_URL` is set (tables `politikart_users`,
`politikart_sessions`, `politikart_friends`, created on start). `accounts.js` serves
`/api/register|login|logout|me|progress` open to every origin with bearer
tokens (no cookies), scrypt hashes, and a per-address limit on sign-ups
and failed logins. The WebSocket `hello` carries the token: an
authenticated connection is that account for presence, friends, invites,
room creation and team-race experience. Levels, unlocks and experience are
pure rules in `apps/game/src/engine/progress.js`, shared by both sides; the
lobby enforces each player's unlocked candidates. Solo races are reported
by the client (at most one reward a minute), team races are scored by the
server.

Rejected: OAuth providers (a dependency and a registered app for a
showcase game), cookies (would need credentialed CORS from GitHub Pages),
SQLite (a native module in the container, and no help on Render).

**Consequence.** Accounts need a game server; the Pages build without one
plays as a guest. A logged-in player keeps a socket open from the title
screen so friends see them online and invitations arrive in any menu.
Experience from a solo race is trusted, in line with "not serious for now".

## DEC-020 -- A team race's clock waits for every driver to load, 10 s at most

**Context.** A client builds the whole circuit before its first frame. On the
larger circuits (DEC-016) that took 4-8 s in the end-to-end browsers, longer
than the 3.6 s countdown, which the server ran on regardless: a slow client
came back to a race already started and never saw the countdown or the green
light. Players on phones or weak laptops would be left on the line the same
way. This made `e2e/multiplayer.spec.ts` fail on main.

**Decision.** The race worker does not step (and so sends no snapshot) until
every human slot has sent its first controls. A client sends controls only
from its second frame of the race (netrace.js): the first frame's draw is
where the shaders compile, and it comes after the step that would send, so
the first input means the scene is built and drawn. A driver who leaves
stops counting. The wait is capped (`hold`, 10 s by default) so a client that never
loads cannot stall the room. Fast mode (tests) and an all-AI grid start at
once. Until the first snapshot, a client holds the grid in place, showing "3".

Rejected: a separate "loaded" message (the first input already says it, with
no protocol change); a longer countdown (still a guess about the slowest
device, and a longer wait for everyone).

**Consequence.** On a slow machine every driver sees the full countdown; the
start can be up to 10 s later for the others while they wait. The spec keeps
its default graphics.
## DEC-021 -- The cast admin, the Garage and the pun names reach main by porting, stage by stage

**Context.** That work was built on `feat/multiplayer` (10 commits, tip
`4ee4673`) while `main` moved on by 11 commits. Those include player
accounts (Bearer tokens, CORS `*`, a JSON or Postgres store, DEC-019), five
new candidates, phone controls and a Render deploy. A test merge gave 20
conflicting files. The branch's cookie-based admin could not work from the
Pages origin. Its file-only roster would also be wiped by Render's free
disk.

**Decision.** The human chose to rework the work onto main. A fresh branch,
`feat/cast-admin-garage`, is cut from `origin/main` (`2b14388`), and each
feature is ported in its own tested stage (PLAN.md). The admin becomes a
role on main's accounts: `rida` is a reserved name, seeded at boot from
`POLITIKART_ADMIN_PASSWORD_HASH`, and logs in through the normal Compte screen. The
cast roster is stored in main's store. The Workshop works wherever the admin
is logged in, Pages included.

**Consequence.** `feat/multiplayer` stays as the reference implementation and
is not merged. Its cookie admin (that branch's DEC-017), the separate login
screen and PasswordInput are dropped. The other decisions from that branch
are re-recorded under new ids as their stages land. Its action-log lines
were ported verbatim, so their DEC numbers refer to that branch.

## DEC-022 -- The E2E suite runs after every stage without asking

**Context.** The working agreement (Tier 2) says to ask the human before
each E2E run. On 2026-10-20, approving the integration plan, the human said:
"Run the E2E suite after every stage without asking me each time".

**Decision.** For this task, every stage runs the full Playwright suite once
Tier 1 is green, with no question asked. A failing E2E still blocks the
stage, exactly as before.

**Consequence.** Stages close faster, and the regression net is never
skipped. The instruction is durable for this task; a later task asks again
unless the human extends it.


## DEC-023 -- The cast parodies real politicians through pun names

**Context.** VISION described the cast as "fictional, never real named
figures". The human asked for every candidate to be renamed with a pun on a
real French politician (Marine Le Pen -> "Marine Le Stylo", Jean-Luc
Mélenchon -> "Jean-Luc Mélèche"), which overrides that. The first eleven
were approved on 2026-10-19 (on `feat/multiplayer`, recorded there as
DEC-015). Main's five newer candidates were approved on 2026-10-20.

**Decision.** All sixteen display names are pun names, matched to the
politician whose archetype each candidate already plays: Emmanuel Macaron,
Philippe Martini, Jean Lassalle-des-Fêtes, Sandrine Ruisseau, Gérard
L'Archiduc, Jean-Luc Mélèche, Marine Le Stylo, Jordan Mortadella, Eva
Joly-Jumper, José Bovin, Nathalie Artichaut, Bruno Le Maigre, Éric
Zemmoule, Gérald Darmalin, Michel Bananier and Manuel Valse. Three titles
change to fit them: lulu, bernadette and martine. Ids never change. The
title screen and README now say "parody" instead of "fictional": the names
are one pun from real people, while powers, lines and scandals stay
invented.

**Consequence.** The parody notice must stay on the title screen. Ids no
longer resemble names (`victor` is Emmanuel Macaron), which is what keeps
saved data, the e2e selectors, the server's `CHAR_IDS` and the unlock order
intact. The packages/ui story fixtures keep the old names (A-019).

## DEC-024 -- Pick-one settings are a library component, ChoiceGroup

**Context.** The Garage needs several "pick one of a few named values"
settings: wheels, spoiler, side pods and sticker. Drawing the picked option
as a primary Button broke the library's own rule (one primary per Row), and
because the Button variants differ in size, the row reflowed on every pick.
The human chose to add the pattern to the design system (2026-10-19, on
`feat/multiplayer`).

**Decision.** `ChoiceGroup` belongs to `packages/ui` (Controls): a labelled
`role=group` of `.chip` buttons with `aria-pressed`. The picked chip fills
gold, and every state keeps the same size. It ships with a story, unit tests
and CSS in `controls.css`. The Garage, and the Workshop's kart defaults in
stage 6, are built from it.

**Consequence.** The next `/design-sync` re-sync uploads it to Claude Design;
that is not run automatically. That branch's other library change, safe
centring on `.screen`, is not ported: main's `game.css` already solves the
same overflow with auto margins.

## DEC-025 -- Run every remaining stage, then push and merge, without stopping between stages

**Context.** On 2026-10-20, during stage 3, the human said: "go with all
stages, only stop when finished" and then "Push it and merge it".

**Decision.** Stages 3-9 run back to back with no go-ahead between them.
When they are done, `feat/cast-admin-garage` is pushed and merged into
`main`, and the push to main triggers the GitHub Pages and Render deploys.
The working agreement still holds inside each stage: Tier 1 and E2E must
be green; two fix attempts are allowed, then roll back and stop to report.

**Consequence.** No per-stage checkpoints with the human. The human is
asked again only for something they alone can do (Render secrets), or if a
stage cannot be made green.

## DEC-026 -- The admin is a reserved account on main's accounts, seeded from the environment

**Context.** The human wants one admin, "rida", who alone edits the cast.
Main has player accounts (Bearer tokens, CORS `*`, a JSON or Postgres
store, DEC-019) and no notion of roles. The human chose a reserved,
env-seeded account over "whoever registers rida first" (2026-10-20). This
supersedes `feat/multiplayer`'s cookie admin.

**Decision.** `apps/server/src/admin.js`:
- **Configuration.** `POLITIKART_ADMIN_USER` (default `rida`) and
  `POLITIKART_ADMIN_PASSWORD_HASH` in main's own format
  (`scrypt$<32 hex>$<128 hex>`), produced by
  `npm run -s admin-hash -w @politikart/server` from a password read on
  stdin.
- **Reserved name.** The name is reserved from sign-up, whether or not a hash
  is set. The check is accent-, case- and width-blind.
- **Seeding.** At boot `ensureAdmin` creates the account, or resets its hash
  with `setHash` (both backends), which also closes its sessions. The
  environment is always the truth.
- **Who is admin.** A user is admin only if admin is enabled, the name key
  matches and the stored hash equals the configured one. The profile carries
  `admin: true` only then, through one helper used by HTTP and WebSocket.
- **Guard.** `requireAdmin(req)` guards admin routes.
- **Login limit.** Failed logins are also limited per account (10 per 15 min,
  checked before scrypt), because main's per-IP limiter keys on the
  client-controlled `X-Forwarded-For`.

**Consequence.**
- The admin logs in through the normal Compte screen, from the server page or
  the Pages build.
- Anyone who knows the name can lock that account for 15 minutes with 10 bad
  tries. This is accepted; a long random password keeps guessing out of
  reach.
- Without the hash the Workshop is simply off.
- Known gaps, reported and not changed:
  - main's per-IP limiter still trusts `X-Forwarded-For`;
  - guests on the WebSocket may still call themselves "rida", but never get a
    profile or the flag;
  - lookalike names from other alphabets are not refused.

## DEC-027 -- The cast roster is a document in main's store, served to every client

**Context.** The admin's cast edits must reach every player: on the game
server's own page, and on the Pages build, which calls the server across
origins. They must also survive restarts where a store exists. Main's store
(DEC-019) is a JSON file or Postgres. On Render's free plan the disk is wiped
when the service sleeps, so durable storage there means Postgres.

**Decision.**
- **Storage.** The store gains `getDoc`/`putDoc` for an allowlist of keys
  (`roster`).
  - Postgres keeps them in a `politikart_docs` table (jsonb).
  - The file backend writes each doc to its own file, `politikart-docs/<key>.json`
    next to `POLITIKART_DATA`, atomically. It does not sit inside the accounts file,
    because that file is rewritten after every race's XP and the roster can
    weigh megabytes.
- **Reading.** `GET /api/roster` is public, uncached and CORS `*`.
- **Writing.** `PUT /api/admin/roster` checks, in order:
  - the admin's Bearer session (401 for everyone else, so the route says
    nothing about who is admin);
  - a JSON content type;
  - a 10 MB body;
  - strict validation, ported from `feat/multiplayer` and covering 16 ids
    (400 names the field).

  Saves then run one at a time, the server's `CHARACTERS` take the new names,
  and race workers receive the cast.

**Consequence.**
- Edits persist wherever accounts persist, and on Render that means a
  `DATABASE_URL`.
- The body limit is 10 MB, not the planned 8: the image caps alone add up to
  8 MB with 16 candidates.
- No cookie means no CSRF surface. Any page may read the roster, which is
  public anyway.

## DEC-028 -- Three powers are retuned to the politician parodied

**Context.** The human asked that each candidate's catch phrase and power
be checked against the traits the parodied politician is known for, and
that a power which does not match be replaced. Three did not: Sandrine
Ruisseau's *Zone à faibles émissions* is any ecologist's policy, where
Rousseau is known for "déconstruire"; Marine Le Stylo's *Éléments de
langage* fits any politician, where Le Pen is known for her cats; José
Bovin's *Épandage* is a FNSEA protest, where Bové is the GMO "faucheur
volontaire". Two texts were wrong too: Darmalin's description said "elle"
(martine was a woman before the rename) and the megaphone still named
"LULU", the pre-rename name.

**Decision.** `deconstruction` (dispel: boost, immunity, shield, loophole,
helicopter and item of every foe within 40 m, plus a 2 s slow), `chatons` (a
soft hazard: three kittens behind her; a kart that reaches them brakes to
35 % and swerves 1.2 s, no stun, the kittens stay), `fauchage` (every hazard
in the 60 m swath ahead is removed and the foes in it spin out; a boost when
there is nothing to mow). Titles and quotes for capucine and patrick follow
("L'écoféministe à vélo-cargo", "Le faucheur volontaire"); lulu's quote
becomes his real line "La République, c'est moi !". Titles the human fixed in
the plan (martine, aymeric and the rest) are untouched; so are the character
ids and the unlock order. The other thirteen powers were judged to match.

**Consequence.** The hazard vocabulary gains `chatons` (snapshots carry it by
type, as every hazard). A power with nobody to hit now boosts through one
helper, `consolation`. The README's content list names the new powers.

## DEC-029 -- A driver reads and hears only what landed on them

**Context.** DEC-018 routed the banners, yet the human still found too much
on the screen. What was left: a projectile's target was warned when it was
thrown, not when it hit; finished drivers kept receiving field-wide
effects; every power, item and even every AI's mini-turbo played its sound
race-wide (`sfx`, not `sfxFor`), in solo play and, through the worker's
race-wide channel, in team races; and several toasts in one frame replaced
each other before anyone could read them.

**Decision.** The rule is "what landed on you, and what you did". `tell`
skips finished karts and every power builds its hit list from the karts it
actually affected; projectile launches tell only the thrower (the target
reads the hit); every sound in physics, items and powers goes through
`sfxFor`, the user's own and, for a hit, the victim's (`heard`), so the
only race-wide sounds left are the countdown and the green light. The HUD
writer feeds toasts to a banner queue (`engine/banner.js`): one at a time,
held 1.1 s before the next waiting one takes over, 2.2 s when nothing
follows, at most two waiting, oldest dropped first; a new race clears it.

**Consequence.** A busy race is quieter without losing anything that
concerns the player. A banner can show up to 1.1 s late. The worker's
`m.fx` carries almost nothing now.

## DEC-030 -- The admin has a dashboard and may race as a god

**Context.** The human asked for an admin dashboard (statistics, bans,
rooms) and for the admin to join players' games "as a god in creative
mode".

**Decision.**
- **Store.** Users gain `seen` and `banned` (`{ at, reason }` or null);
  `listUsers`, `setBanned`, `touchSeen`, `dropSessionsOf`; a banned
  account has no valid session (`sessionUser` answers null) and its login
  answers 403 with the reason. A `stats` document holds the race counters
  (team races, finished, solo, by circuit, the last twenty).
- **API** (`dashboard.js`, admin Bearer only, 401 otherwise): stats, users
  (search), live (sockets and rooms), ban, unban, logout (sessions only),
  close a room, kick a connection. The admin cannot ban itself.
- **God seat.** `godJoin {code}` over the socket: the lobby seats the
  admin as a seventh player (`god: true`), on no team, any candidate, in
  any phase (mid-race it waits for the next start). The grid still has six
  karts around the god. In the engine a god kart pays a 1 s cooldown,
  always has an item on the way (0.6 s), is never stunned, slowed, capped,
  confused or caught by a hazard or projectile, is everyone's foe, scores
  no points, earns no experience and does not hold the results back.
- **Client.** A `dashboard` state (title <-> dashboard -> lobby), a
  Tableau de bord screen that refreshes every 5 s, the lobby and the
  results tag the god, the HUD's power key reads "F · MODE DIEU".

**Consequence.** Postgres gets two `alter table ... add column if not
exists` on boot. The grid can now hold seven karts; every consumer already
iterated the roster. A god who enters mid-race cannot spectate: that is a
follow-up (A-022).

## DEC-031 -- The admin has absolute power over every game

**Context.** After DEC-030 the human asked that the admin be able to join
any game at any moment and change things at will: "the admin has the
absolute power over any games". DEC-030 had made a god wait for the next
start (A-022) and gave no way to change a race.

**Decision.**
- **Join at any moment.** `godJoin` mid-race seats the admin in the race
  at once: the race handle's `addGod` pushes a god entry to the grid, tells
  the other players to build it (`kartJoin`), sends the admin the grid and
  its slot as at a start, and the worker adds the kart (`joinField`, a
  little behind the last kart racing) and seats its controls. The god
  takes a candidate the race does not already drive.
- **Change at will.** `engine/godcmd.js` holds the race commands: stun
  (through immunity), slow, boost, give, fire, cast (any power, any kart),
  hazard (no owner: it catches everyone), front, back, swap, lap, laps (the
  race's own lap count, `G.laps`, carried in snapshots as `lp`), god (make
  any kart a god or a mortal, carried as `gd`), finish. One target or
  'all' (everyone racing but the gods and the actor). The same function
  runs in solo play on the admin's engine and in the race worker.
- **Lobby commands** run on the server: forced start, circuit, team,
  candidate (whatever was unlocked), exclude. The admin's own `start` and
  `track` messages are forced too, host or not.
- **Two ways in**, one server function (`godCommand`): the socket's `god
  {code?, cmd}` (the console divine on the HUD, the admin's lobby buttons)
  and `POST /api/admin/rooms/command` (the dashboard's Contrôler panel).
  Both answer only the admin.

**Consequence.** A grid can grow mid-race; every client already guarded
snapshots shorter than its field. Excluding a player mid-race returns
their client to the lobby (`room: null` aborts the net race). "Finish"
is refused during the countdown, which has no path to the results. A god
who leaves turns into an ordinary AI kart. A-022 is resolved: the god joins
the running race. The worker's safety cap (POLITIKART_MAX_RACE_S, 12 min by
default) is for three laps and scales with the laps the admin sets.

## DEC-032 -- One catalogue module is the shared truth for grades, prices, odds and the Politibox roll

**Context.** The human asked for a currency (politicoins), a lootbox (the
Politibox: 120 coins; 2 % candidate, 4 % part or trail, 94 % coins split
5/10/50/100/500), grades (common, rare, mythic, incredible) on candidates,
kart part options and trails, with prices by grade and refunds for
duplicates. The client renders the shop and the server charges, so both need
the same tables, and the server must never trust a client price or roll.

**Decision.** `apps/game/src/engine/catalog.js`, pure and DOM-free like
`progress.js`, holds every grade, price, refund, odds table, the part
options per category with their grade, the trails, `rollBox(rng, owned)`,
`ownedStyle`, `drivableIds`, `canBuyChar/canBuyPart` and `collection`. The
game and the server both import it. The box roll takes its random source as
an argument, so tests fix the sequence.

**Consequence.** One edit retunes the economy on both sides. The server
charges `priceOf()` whatever the body says; the body carries no amount. The
option names and grades are an assumption (A-026) the human may retune.

## DEC-033 -- The economy lives on `politikart_users`: coins, owned, stats; one conditional update, no transactions

**Context.** Coins and an inventory must be spent and granted safely on a
public server, on both store backends (JSON file, Postgres). The store has
never used a transaction; documents (`getDoc/putDoc`) are read-modify-write
and keyed by a fixed allowlist, so a per-user document would not do.

**Decision.** Three columns on `politikart_users`: `coins integer not null default
0`, `owned jsonb` (`{chars, parts, trails}` of item ids; null means the
account predates the economy), `stats jsonb not null default '{}'`. A
purchase is one statement: `coins = coins - price` and `owned` appended,
`where coins >= price and not already owned`; a box open is `spendCoins`
(conditional) then the roll then `grant` or a refund. The file store does
the same checks synchronously. Per-user stats are read-modify-write, one
race at a time per account (A-034).

**Consequence.** Postgres gets three `alter table ... add column if not
exists` on boot, as DEC-030 did. A crash between a spend and its grant
loses at most one box price (A-030). Commons are never stored: owning a
common option is implicit.

## DEC-034 -- `profile.unlocked` means drivable; `profile.reachable` is the level gate

**Context.** The human chose "level gate AND price": a candidate is bought
with coins once its level is reached, and a Politibox win bypasses the
level. Every consumer of `unlocked` (roster locks, the lobby's `allowed`,
the Compte counter) wants "what can I drive".

**Decision.** `profileOf` returns `unlocked = STARTERS ∪ owned.chars` and
`reachable = unlockedIds(level)`. The shop buys only what is reachable;
the Politibox grants into `owned.chars` regardless. An account from before
the economy (`owned` null) is seeded once with the candidates its level had
unlocked (A-029).

**Consequence.** Levels alone no longer unlock a candidate; they unlock the
right to buy it. Existing players keep what they had.

## DEC-035 -- Ownership is enforced wherever an economy exists

**Context.** A player's kart style is a partial object sent from the
browser (`politikart-kart`); anyone can send `wheels: 'gold'`.

**Decision.** The server filters every style a player sends on
`lobby.join`, `joinGod` and `set` through `ownedStyle(cleanStyle(style),
owned)`: an unowned field is dropped, so it falls back to the admin's
character default, which is exempt by construction. The client's
`myStyle()` filters the same way when the account is known. Without a game
server (the Pages build) there is no economy and the Garage offers every
option as before; a guest on a server owns commons only. The admin owns the
whole catalogue (A-031).

**Consequence.** No unowned part reaches a room or a race, on any client. A
stale `politikart-kart` from the static build is harmless on a server.

## DEC-036 -- The trail is a kart style field

**Context.** Five trails (lootbox-only) must show behind a kart in races and
be visible to everyone in the lobby.

**Decision.** `trail` joins `kartstyle.js FIELDS`, so it rides the style
through `view()`, the race grid, `netrace.js` and `kartJoin` with no wire
change, and is validated and ownership-filtered like any other field.
`engine/trail.js` draws it from `updateKartVisual`, in every mode.

**Consequence.** No protocol change. The admin may set a trail as a
character default. The lobby shows the trail as a named badge (A-032).

## DEC-037 -- Two machine states, `shop` and `lootbox`; the Politibox scene owns the canvas in `lootbox`

**Context.** The shop needs a screen; the Politibox opening is a 3D sequence
on the shared canvas like the turntable (`preview.js`).

**Decision.** `title → shop`, `select → shop`, `shop → title | select |
lootbox`, `lootbox → shop`. `game.js` draws the turntable in `shop` and
calls `renderLootbox` in `lootbox`. The opening is a timed phase machine
(`drop, spin, shake, burst, reveal, hold`), skippable by a tap.

**Consequence.** The frame loop stays a one-line switch per state; the E2E
never waits on an animation.

## DEC-038 -- Banner lines come from one LINES table

**Context.** Every item, power and hazard had one hard-coded line.

**Decision.** `engine/lines.js` holds 4-6 variants per line, `line(path,
vars)` picks one at use time with the engine's `pick`, and `items.js`,
`powers.js` and the cortège in `race.js` read it. A victim's text is chosen
once per call so every victim reads the same sentence.

**Consequence.** Tests that pinned a literal now check membership.

## DEC-039 -- Stages run in worker agents dispatched by the session, in parallel worktrees, merged in a fixed order

**Context.** The human asked that every stage run in a separate agent, with
the session as the dispatcher, Tier 1 and E2E after every stage, no stop
between stages. Playwright binds fixed ports (4173/4180), so two suites
cannot run at once on one machine (a lesson logged on 2026-10-20).

**Decision.** Stages with disjoint files run in parallel in git worktrees;
each worker runs Tier 1 (and E2E only when it is alone); the dispatcher
merges the worktree branches in the listed order and reruns Tier 1 and the
full E2E on the integrated tip after each merge. Money and auth stages run
on Opus agents.

**Consequence.** Every stage's green run is meaningful; the integrated tip
is verified after every merge.

## DEC-040 -- Render is the only host; the Fly.io configuration is gone

**Context.** `fly.toml` dated from before DEC-015, when the server was meant
to run on Fly.io in Paris. Fly needs a payment card, nothing was ever
deployed there, and the Render Blueprint has carried the live server since.
After the Politikart rename the human asked whether Fly still mattered.

**Decision.** Delete `fly.toml` and every Fly mention in the README, the
Dockerfile and the server comments; keep the generic Docker instructions, as
any container host still works. `render.yaml` alone describes the deployment.

**Consequence.** One host to keep in sync with the code. Running the server
in Paris again means writing a new host config, not reviving this one.

## DEC-041 -- Render is the only deployment; GitHub Pages is retired

**Context.** The repository's Deployments page listed three environments:
`github-pages`, `main - politikart` (the live Render service) and
`main - kart-republique` (the Render service from before the Politikart
rename, still redeploying on every push). The human wanted one. The Render
service already serves the built game and the team races on one port, so the
Pages build was a second, solo-only copy of the same game.

**Decision.** Keep the Render service `politikart` as the single deployment.
The Pages workflow becomes `.github/workflows/ci.yml`, which builds,
type-checks and unit-tests on every push to `main` and every pull request but
deploys nothing. The README points players at `politikart.onrender.com`.
By hand, outside the repository: turn Pages off, delete the old Render
service `kart-republique`, delete the `github-pages` and
`main - kart-republique` environments and the `POLITIKART_SERVER_URL`
repository variable. Supersedes DEC-008; DEC-015's remote-server option
(`VITE_POLITIKART_SERVER`) stays in the code for any static build.

**Consequence.** One host and one URL. The free plan sleeps after 15 minutes
idle, so the first visitor after that waits about a minute even to play solo;
Pages never slept. The CI run still gates nothing Render ships (Render deploys
on push regardless), but a red run on `main` flags a broken deploy at once.

## DEC-042 -- The live screens follow the design system's layout rules

**Context.** A check of the live game against the Design System page found
the tokens, fonts and every component rule in place, but six screens broke
the system's layout rules: two primary buttons in one row (title, lobby),
the lock pill on locked candidates cut off and greyed with the tile, the
fixed bottom note covering content on phones, the turntable kart drawn
through the showcase text on wide screens, the turntable showing behind the
circuits, the Boutique and (once it existed) every other menu, and the guest
lobby's "Se connecter" inline in a sentence above an empty gap.

**Decision.** One primary per button row: only "Jouer" on the title; in the
lobby the action the player can take (create when signed in, join as a
guest); the admin's force start is a ghost beside the ready toggle. The lock
pill keeps its gold and wraps inside the tile; the grey goes on the portrait
and the name. While the note shows, every screen but the Politibox stage
reserves its measured height at the bottom (`--note-room`, via `:has`, with
the old `noted` class kept for browsers without it). The turntable is framed
on every layout in the showcase's free band above the name, as phones
already were, and is drawn only on select and garage; every other menu
clears the canvas to `--bg`. The empty lobby status line is hidden.

**Consequence.** The menus read as the design system draws them. The 3D
character-select design on the Design System page (a hemicycle stage,
podium and richer pilots) is a separate, larger piece of work, planned on
its own.

## DEC-043 -- The 3D select stage is ported to three r128 and isolated on the shared renderer

**Context.** The Design System page's "Character select 3D" template (a
hemicycle backdrop, a lit podium, caricature pilots) targets three r184. The
game is pinned to r128 (DEC-007). Upgrading would restyle every circuit,
kart, trail and the Politibox and touch the server's headless engine, all
for one menu; a second canvas costs a second WebGL context. A throwaway port
ran the template unmodified on r128 through a small compat shim, within
8/255 mean pixel difference of r184. One real r128 constraint: a material's
tone mapping and light units are fixed at its first compile and never
re-checked, so a material shared by the race (legacy linear look) and the
stage (ACES, sRGB, physical lights) keeps whichever compiled first.

**Decision.** Port the design to r128 (DEC-007 stands). The stage never
renders a material the race renders: `buildKart` takes a `profile`
(`'race'` keeps `mat()` exactly as today, `'stage'` draws from
`stagelook.js`'s own cache); the stage pass runs inside `withLook()`, which
sets and restores the renderer's tone mapping, exposure, output encoding
and light mode; the stage has its own camera, fitted by the DEC-042
showcase-band framing. The race keeps its look for now.

**Consequence.** The same kart reads richer on the podium than on the
track, by design for this task. A later race restyle can adopt `withLook`
per scene, and is the moment to revisit a three upgrade.

## DEC-044 -- One pilot builder, four levels of detail, from a per-candidate look spec

**Context.** The template's pilots (fabrics, hair, faces, props, poses) are
far richer than the game's box-built `buildDriver`, at 113k to 145k
triangles and about 100 meshes each. The human wants the new pilots in
races too, where six karts share the screen, on phones, and the server
builds karts headless (DEC-014). The game keeps its pun names and identity
(DEC-023); only 5 of the template's 11 entries are game candidates, the
other 6 are donors.

**Decision.** `engine/looks.js` holds `LOOK3D` per candidate id (hair,
fabric, face, pose, props, tint), carrying no name or copy, validated by a
test that also scans the code for the template's real names.
`engine/pilot.js` builds one pilot at four levels: `stage` (select, garage,
portraits), `race-high`, `race-low` (merged by material into 1 to 3 draw
calls) and `headless` (an empty group with the same `userData`). Budgets
per level are in PLAN.md section 3.3 and are asserted by tests.

**Consequence.** What you pick is what you race, and races draw fewer calls
than today's unmerged drivers. Every new hair, fabric or prop goes through
one builder for all levels. On race-high the head sways a couple of degrees
and looks into the steering (pilot.js RACE_SWAY): one rotation on the head's
own node, no draw added; race-low and headless stay still.

## DEC-045 -- Roster portraits render progressively behind placeholders

**Context.** The stage's pilots compile 35 to 48 shader programs; in
software GL the first two portraits took 15 s. `makeThumbs()` renders all
16 portraits synchronously today, which would freeze the select screen.

**Decision.** `makeThumbs()` returns at once with placeholder tiles (the
candidate's kart colour and initials) so `#roster .tile img` stays 16 at
once (DEC-009), then renders the real portraits one per frame and patches
the UI every few; a tile gets `data-portrait="ready"` when final. The stage
warms its shaders up on the title screen. Portraits are not cached across
sessions.

**Consequence.** The select screen is usable at once and fills in. E2E
specs that need final portraits wait on `data-portrait`.

## DEC-046 -- The select stage stands still on a GPU that cannot keep up

**Context.** In software GL a stage frame costs 1 to 1.6 s. With software
compositing the browser reads the canvas back every frame, so every UI
action waited on the GPU: Garage clicks took 1 to 1.9 s to paint. The same
holds on real machines whose GPU is blocklisted (SwiftShader, llvmpipe,
Windows' Basic Render Driver) and on very weak GPUs.

**Decision.** The stage measures its own frame cost. At 100 ms or more per
frame (the usual threshold for a response to feel instant) it draws only
when its picture changes, one frame after the input, and behaves like
reduced motion. The renderer name is only a first guess until three frames
are measured. Shader programs stay alive while the stage exists and are
compiled ahead, the Garage parts included.

**Consequence.** The UI answers in 30 to 58 ms even on software GL.
Animations are skipped on such machines. Nothing changes on a GPU that
keeps up.

## DEC-047 -- "Légers" folds what never moves; the server's kart has no vertices

**Context.** A "légers" race drew 630 to 690 calls where about 365 were
planned: one per decor part and one per kart part, most of which never
move. The game server (DEC-014) built every vertex of every kart only to
read its transforms and userData.

**Decision.** On "légers", decor its builder marks with `still()`
(track.js, folded by `foldStill`) and the race-low kart (kart.js
`foldRaceLow`) are baked to vertex colours on shared materials of the same
finish, then merged by material. Anything that moves, or that a userData
entry points at, stays its own object. The headless race kart keeps every
object of race-high's tree, but each geometry is a stub holding only its
type and parameters.

**Consequence.** On the Élysée grid at 1440 px the countdown frame drops
from 686 to 271 calls and the live race from 631 to 254, at the same
~84k triangles; six server karts build in about 2 ms (race.test.js asserts
5 ms at most). "Détaillés" and the select stage are untouched. RACE_GOLDEN
pins the folded race-low kart and tests prove it paints the same look as
race-high, before and after its parts animate. A new decor builder must
call `still()` on what never moves to benefit.

## DEC-048 -- The note banner sits on night glass, closable, with nothing under it

**Context.** The library's note is bare muted text. Over the select stage
on a phone it read over the roster's tiles, and DEC-042's reserve (the
screen's bottom padding) only kept the scroll's end clear: at rest a tile
could sit, tappable, under the note.

**Decision.** `#note` gets the night glass of the HUD and the panels
(`--panel`, the hairline, a 6px blur, 12px corners) inside the screens'
16px gutter, and a close button `#note-close` ("Masquer la note",
`actions.hideNote()`) that hides it until the next load. While it shows,
every screen but the Politibox ends `--note-room` above the viewport's
bottom instead of padding it, so nothing tappable sits under the note, at
rest or scrolled. `--note-room` follows the note's measured height
(`--note-h`, set by a ResizeObserver). This amends DEC-042's note rule.

**Consequence.** On a phone the note reads as a card of its own and never
covers a control. The Politibox's full-bleed stage still clears the note
itself.

## DEC-049 -- Each race draws a layout variant from a seed every side shares

**Context.** The five circuits were static: the same chicanes, pads and
crossing on every race, and nothing but cosmetic randomness between two
races on the same map. Every random draw went through `Math.random`, so the
server worker, each client and solo play already built slightly different
scenes (a random number of cyclists, matched by index in snapshots). The
owner asked for races that vary on the same map.

**Decision.** A race has a 32-bit `seed` (`engine/seed.js`, mulberry32 with
salted sub-streams). Solo draws it in `startRace`; the server draws it in
`runRace`, sends it in every `{t:'race'}` message (the god's re-send
included) and in the worker's `workerData`. `buildTrack` derives
`G.layout` from the track's `variants` pool (`engine/layout.js`
`chooseLayout`): named variants that add chicanes, static obstacles, pads,
crossing timings, jumps and a climate to the track's fixed skeleton. Every
gameplay-relevant draw (layout, obstacle placement, crossing phase,
cyclist count and spawns) uses the seeded stream; cosmetic decor keeps
`Math.random`. Static obstacles carry entity ids so a client drops the ones
the server has mown.

**Consequence.** Solo, the worker and every client build identical
gameplay state from the same seed; two races on one map differ by their
variant, announced at the countdown. `data.test.js` pins the pool schema
and `headless.test.js` proves determinism. The protocol version is 2.

## DEC-050 -- Circuits have elevation and a width of their own

**Context.** The road was flat and 30 m wide everywhere (A-015, A-035:
Montmartre's climb was three ramps in series). The owner confirmed a real
relief model.

**Decision.** Each track carries an elevation `profile` sampled into
`G.samples[i].y` and `slope`, and a `roadHalfWidth` of its own; a `narrow`
feature pinches the width over a stretch and `bank` cambers it. Physics
reads the ground height from the sample (plus any ramp), launches a kart
off a crest at speed, and reads the half-width from the sample. Decor
builders place through `yAt(x, z)`.

**Consequence.** The five circuits differ in relief and width, not only in
decor; every reader of `CFG.roadHalfWidth` reads the track's or the
sample's width instead. The minimap shades height.

## DEC-051 -- Each circuit has a climate preset; the race keeps its legacy pipeline

**Context.** Lighting, fog distances and the sky were identical on every
circuit; the owner wanted maps that look different without restyling the
race onto the stage's ACES pipeline (DEC-043 stands).

**Decision.** `engine/climate.js` holds presets (dawn, noon, golden, dusk,
night, overcast): sky gradient, sun colour and angle, hemisphere, ambient,
fog, clouds, lamps lit at night. A layout variant picks one from the
track's allowed list. Textures are redrawn procedurally with normal maps
and size tiers (`textures.js`, on `fabric.js`'s noise), on the legacy
materials. No point light is added anywhere: the program count must not
change with the scene (PLAN A.4).

**Consequence.** The same circuit reads differently at dusk and at noon;
phones keep the legacy materials at the low tier without normal maps.

## DEC-052 -- The local kart is predicted and reconciled; the field stays interpolated

**Context.** A networked kart answered about half a round trip plus 100 ms
late (DEC-014's known limit), the render clock followed arrival jitter and
a late snapshot froze every kart. The owner chose prediction.

**Decision.** Inputs carry a sequence number; the worker echoes the acked
seq, how many ticks it has applied it (`n`) and an owner-only state block
(`me`) in the owner's snapshot. The client predicts its own kart at fixed
1/60 steps from `updateKart` under a `G.replaying` guard that silences
messages, sounds, laps and visuals, re-simulates from the acked state on
every snapshot and blends the correction out over about 100 ms (snapping
past 3 m or on a teleport flag). The other karts are interpolated behind an
adaptive delay sized from measured jitter, moved by at most one tick per
second. A ping measures the round trip for the HUD. Public kart floats are
quantised; HUD-only fields travel to their owner alone; the server handles
inputs and pings outside the per-connection queue, stringifies a snapshot
once and skips a backed-up socket.

**Consequence.** The player's kart moves on the frame of the input;
discrete state (items, stuns, laps, finish) stays the server's word.
`predict.test.js` proves the replay reproduces the server's kart.

## DEC-053 -- One pooled effects module, and an effects channel beside the sounds

**Context.** Two thirds of the items and powers had no visual of their own,
status effects were drawn nowhere and absent from snapshots, and the one
power effect (the Mégaphone ring) was built inside the server worker where
no client could see it.

**Decision.** `engine/vfx.js` is a pooled, headless-safe effects module
modelled on `trail.js`. Items, powers, pits, pads, bumps and pickups call
it at the points that already route sound; in the worker it only records
an event, carried in the snapshot message beside `fx`, that every client
replays. Status timers travel in the kart's snapshot so auras draw on every
screen. The HUD reads new payload fields (hit, boost, statuses, item used)
and animates through `fx.css`, off under reduced motion.

**Consequence.** Every move has a visible cause and effect on every
client; the worker builds no effect geometry.

## DEC-054 -- The Politibox opens on the hemicycle stage

**Context.** The Politibox played on the legacy race look with no sound,
no rarity build-up and one opening at a time; the select stage (DEC-043)
set a higher bar.

**Decision.** The opening runs on `buildStageScene` under `withLook`, with
a rarity tease phase, stage confetti, synthesized sounds, a five-opening
bundle at 550 politicoins (one atomic roll on the server, odds unchanged)
and a ring of the last ten drops in the account's stats. The library gains
the reveal parts (tease, multi, card, history, odds table); the frame
governor and reduced motion cut the sequence short as on the stage.

**Consequence.** DEC-037's phase machine, skip and E2E contract stay; the
timeline table in `lootbox.test.js` changes once. DEC-043's "the Politibox
never sees the stage's settings" is amended: it is now a stage scene.

## DEC-055 -- The game ships in chunks behind a splash; the server caches and compresses

**Context.** One monolithic bundle was parsed before React mounted, the
server sent no cache or compression headers, and the race scene was built
synchronously when the race started.

**Decision.** Vite splits three, React, the stage engine and the admin
screens into chunks loaded on demand; a CSS splash shows until the UI
mounts; hashed assets are served `immutable` and precompressed (brotli and
gzip), `index.html` with ETag. `engine/prebuild.js` builds the
seed-independent part of the chosen circuit in slices while the player is
on the circuits screen or in the lobby, and the countdown primes the
remaining programs; race kart and pilot geometry is cached across races.

**Consequence.** A repeat visit paints in under a second, the countdown
starts at once; the prebuilt scene is dropped on a key mismatch and the
synchronous build remains the fallback.

## DEC-056 -- Decor is instanced and folded on both tiers

**Context.** Denser decor at one draw per part would blow DEC-047's call
budget; "détaillés" was left unfolded.

**Decision.** Repeated props (trees, lamps, bollards, crowd bodies, bikes,
cones, pigeons) are `InstancedMesh` groups (`engine/decor/instanced.js`);
still decor is folded on "détaillés" too, keeping shadows; far landmarks
are merged. Budgets per circuit are tests.

**Consequence.** Three times the decor density on high within about 1,400
calls; `headless.test.js`'s mesh ceiling counts an instanced group once.

## DEC-057 -- A pre-build step is milliseconds, never a phase

**Context.** The wave-1 E2E caught the circuits screen opening 140-170 ms
after "Choisir le circuit" (R-25 asks for 100 ms). The pre-build (DEC-055)
had an 8 ms budget per frame but ran one whole phase per step: the road,
the strips and the decor each took 90-330 ms in one frame, mostly baking a
512 px procedural surface on its first use.

**Decision.** The textures phase bakes every surface the circuit uses ahead,
a few rows of pixels per step (`textures.js bakeSurface`, nothing computed
headless); each decor file lists its kinds (`SURFACES`) and
`prebuild.test.js` fails when a build uses one nobody listed. Every heavy
phase yields inside itself under its own name; the circuit builders are
generators that yield between their sections, and the instanced batches
flush one per step. The build's statements and their order are unchanged.
`prebuildStatus().step` reports the longest single step.

**Consequence.** The circuits screen opens in 16-18 ms under software GL;
the longest step fell from 300 ms to under 10 ms in the decor (the
"légers" fold remains one step of 20-120 ms). A decor worker keeps each
section under about 8 ms.

## DEC-058 -- The netcode's wire choices, as measured

**Context.** Stage 3 built DEC-052 and found three places where Annex B's
letter would have been wrong or costly.

**Decision.** (1) Each server tick stands for one client tick: a message
covers every client tick since the last one received, a queue more than 4
ticks ahead is caught up, and the server's kart is at client tick
`ack + n - 1` (latest-wins plus `n` miscounted by a tick whenever two
inputs landed in one tick). (2) A teleport is detected in the worker (a
kart moving more than 8 m in a tick increments `tp`) rather than flagged
by each item, power and god command. (3) `SNAP_EVERY = 2`: 30 snapshots a
second cost 2.80-2.95 ms of worker CPU per race-second against 2.64-2.87 at
20 Hz, 45 kB/s per player against the old 84, and the field's minimum delay
falls from 100 to 67 ms. `PROTOCOL` is 3; a new client facing an old
server only interpolates.

**Consequence.** Snapshots are 1.40-1.65 kB per player (were 4.1-4.5 kB);
the cyclists' 0.5 kB is the follow-up that would bring them under 1.5 kB.
An Amendement swap shorter than 8 m is not flagged; the smoother still
snaps beyond 3 m.

## DEC-059 -- Instanced decor is batched per cell, and the tests count it as such

**Context.** Stage 7 (DEC-056) drew the repeated props as InstancedMesh.
r128 culls an instanced mesh by its geometry's sphere around its origin and
turns culling off for it; it also keeps one program per material without
checking whether the next instanced mesh has per-copy colours.

**Decision.** `decor/instanced.js` groups copies in 200 m cells (800 m on
"légers" for the street life), each cell a geometry sharing the part's
buffers with a sphere over its own copies, culling on; tinted batches take
a material of their own. The fold test's "half the draws" ratio leaves
instanced meshes out (they never fold), and `headless.test.js` floors a
circuit's decor on triangles (which count every copy), not meshes. A flat
circuit's ground is one quad; "légers" ground uses 50 m cells.

**Consequence.** Against `main`, scene-wide at race start (headless, 6
karts, 3 seeds): meshes -33 to -48 % on both tiers; triangles on
"détaillés" from -35 % (Élysée) to +37 % (Versailles), on "légers" from
+7 % (Élysée) to +29 % (Marseille). Build time per race about unchanged.

## DEC-060 -- The chase camera follows a yaw of its own, held while the kart spins

**Context.** The owner: "when hit by a bonus the kart turns but not the
camera". A stunned kart spins its physical heading at 11 rad/s
(`physics.js`); `race.js updateCamera` placed the camera straight off that
heading and lerped its position towards a target racing round a 10 m
circle, so the camera cut through the kart while its aim whipped round.

**Decision.** `race.js` keeps `CAM.yaw`, eased towards the followed kart's
heading the short way round (`CAM_YAW_RATE` = 12/s) and held while that
kart is stunned; the camera's position and aim come from it. The spin stays
a physics heading (no change to snapshots or prediction): only the view
ignores it. `startField` resets the yaw to the start line's tangent.
`camera.test.js` pins the hold, the short way round and a smooth swing back.

## DEC-062 -- One long lap, cut into four themed sections

**Context.** The owner chose "1 long lap, circuits extended ~1.5x" (DEC-061
draws them larger) for short, varied runs of about 2.5 minutes.

**Decision.** `CFG.laps` = 1 (the admin can still set more, DEC-031).
`sections.js` names four sections per circuit (fractions of the lap); a
human entering the next one hears its name and the split, the lap counter
reads "TOUR UNIQUE · SECTEUR 2/4" (still "TOUR x/y" past one lap, for the
E2E checks on `#h-lap`).

## DEC-063 -- Hits are shorter, a spin ends on a boost, the back gets help

**Context.** "Fun, not frustrating": stuns ran 0.7-2.6 s, killed the boost
and the drift charge and could chain; Référendum's abstention slowed its
own user.

**Decision.** `stunKart` stuns for `softStun(d) = min(1.2, 0.35 + 0.45 d)`;
a spinning kart keeps more of its speed (`STUN_DRAG` 1.6/s, was 3); when a
spin runs out the kart gets `RECOVER_BOOST` and `HIT_GRACE` (1 s with no
new stun: no stun-lock). Humans get a little top speed by place
(`CATCH_UP`, up to +7 % in last). The vote blanc now gives a small boost.
A stunned kart drops 3 coins (DEC-064). Values are physics constants, the
snapshot carries the grace for the local prediction.

## DEC-064 -- The run pays: coins on the road, three goals, a podium streak

**Context.** "Runs have to be rewarding": a race paid only by place.

**Decision.** `coins.js` lays lines of politicoins from the race seed (one
instanced draw); a kart carries up to 10 (+0.8 % top speed each), every
coin picked counts (`k.pickups`). `goals.js` draws three goals from the
seed (never "podium" and "win" together) out of nine, counted from a
per-kart tally (super mini-turbos, tricks, pads, hits dealt, items, coins,
hits taken) or judged at the line. `settleRace` pays pickups (capped 60),
`GOAL_XP`/`GOAL_COINS` per goal (capped 3) and a podium streak
(`streakCoins`: +20 % of the place's coins per podium in a row after the
first, 5 steps max; `podiumStreak`, `bestStreak` in the stats). A solo
race reports pickups and goals (no anti-cheat, as before, but capped); a
team race's come from the server's own simulation. The HUD shows a
`CoinMeter` and a `GoalTracker`; the results a `RunSummary` and the gains
broken down.

## DEC-065 -- Glass ballot boxes, rarer upgrades, a rear guard

**Context.** "The boxes need a redesign, the bonuses an upgrade."

**Decision.** `ballotbox.js`: a glass urne in a Marianne-blue frame with a
tricolore band, a slotted lid and a "?" envelope turning inside, drawn by
four instanced meshes for every box of a circuit; `G.itemBoxes[i].mesh` is
an Object3D proxy the simulation and the effects move as before,
`syncBallotBoxes` copies the proxies into the instances each drawn frame.
The fake urne is the same box with its "?" upside down and a tilt. The
roll is 0.8 s (was 1.1). Items get tiers (`ITEM_TIERS`: the HUD tints the
slot and plays a jackpot for rare/mythic) and three new ones with several
uses (`turbo3`, `dossier3`, the mythic `reserve`: 5 golden boosts and 5
coins); odds rebalanced (rows sum to 100). A kart holding a barricade, a
fake urne or a gas canister (`REAR_GUARDS`) stops a dossier or a BRAV-M
bike coming from behind, losing the item.

## DEC-066 -- Three live events a race

**Context.** "A lot of variants and events" on the long lap.

**Decision.** `raceevents.js` draws three of five events from the seed and
fires each when the leader passes ~24 %, ~50 % and ~76 % of the race: Flash
info (everyone boosts, the back longer), Pluie d'urnes (every box back,
upgraded draws for 12 s), Pluie de pièces (every coin back, double for
12 s), Manif sauvage (four barricades across the road ahead, gaps to
thread), Sondage éclair (the three last get an item and a boost). The
server runs them; clients see their effects through what snapshots already
carry, plus the banner's id (`ev`) shown in the centre of the HUD.

## DEC-070 -- The title screen is a hero over the live stage

**Context.** The title was one glass panel of eight equal-weight buttons, the
key legend and the disclaimer, on a cleared canvas: nothing said "play me",
and the 3D stage, the game's best first impression, waited behind "Jouer".
The owner asked for a full redesign of the main page, fun and inviting.

**Decision.** The title draws the select stage as its backdrop
(`stagegate.js showsBackdrop` / `drawsStage`; game.js renders it on the
title instead of clearing): the player's candidate turns on the podium
(0.32 rad/s from the first frame where the stage moves by itself, still
under reduced motion or the governor), framed into the title's own
`ShowcaseStage` band (`#title-stage`) by the roster's frame function, which
already follows the visible screen's band, and draggable. The chunk loads on
the title's first frame; until the stage has compiled, the canvas is cleared
to the plain background (`renderPreview` clears while it compiles on a
screen that has not drawn it yet). `warmStage` still starts the portraits
behind an idle title. The layout is a new `menu` group in `packages/ui`:
`TitleLayout` (left column over a scrim, stage on the right; one column on
a phone), `TitleLogo` (animated entrance and sheen), `Tagline` (rotating
quips), `HeroButton` (the one « Jouer »), `MenuCard` (Multijoueur, Boutique
with the balance, Compte with pseudo, level and a friend-request badge),
`SettingsChip` (graphics, sound, « Commandes », the admin's two entries),
`Sheet` (the modal that now holds the controls legend, `#touch-legend`
inside it in touch mode) and `MenuGlyph`. Motion is fx.css only, off under
`prefers-reduced-motion`. `#b-poly` and `#b-mute` stay on the title as
chips with their exact labels. Enter on the title now opens the roster
only: game.js read the state again after "Jouer" and pressed "Choisir le
circuit" in the same keydown.

**Consequence.** The title costs a stage frame per frame, as the roster
does (on "légers" the low tier). The first visit to the roster is already
warm. `e2e/mobile.spec.ts` opens `#b-help` to see the touch legend.

## DEC-061 -- One long lap: circuits drawn 1.5x larger

**Context.** The owner chose one long lap of about 2.5 minutes over three
laps of about 90 s, the circuits extended about 1.5 times. The other half
of that change (laps = 1, items, physics, the HUD, rewards) is a separate
piece of work; this one is the circuits.

**Decision.** Every track is drawn at `scale: 4.5` (was 3): 4.7 to 5.5 km a
lap. The sample count grows with the scale (`track.js samplesOf`,
`CFG.samples` at `SAMPLES_SCALE` 3: 2,700 samples, still about 2 m apart),
so every distance counted in samples (feature `len`, ramps, pits, the AI's
look-ahead, power offsets, cyclist gaps) keeps its metres; what is a
fraction of the lap (`f`, `boxRows`, `profile`) stretches with it. A pit a
ramp jumps keeps its 15 (or 12) samples after the ramp. Each circuit has
13 item rows (the old spacing) and two or three more skeleton features
(pads, ramps, bumps; still one crossing; no bump on the flat Élysée, whose
ground would become a grid); cyclist ranges grow about 1.3 times, within
the 28 riders a snapshot carries. The builders' world-unit layouts, drawn
around a scale-3 road, move out by `K = DS / 3` (`decor/context.js`; `follow()`
keeps the butte and the place du Tertre their distance from the road), as do
the lengths of what runs along the road (the Seine and its quais, the
Faubourg, the sea sheets); buildings, props and people keep their size, and
counts set per lap (Wallace fountains, Morris columns, benches, passers-by,
péniches, joggers) grow by K so their density per metre holds. The interior
grids of blocks keep their count over the wider loop. The sky dome is 1,650 m
(`climate.js SKY_RADIUS`), the race camera's far plane 2,700 m, the clouds
spread 1.5 times wider, the ground plain is 4 km with the terrain out to
1,200 m (128 cells a side, 31 m on "détaillés"); fog distances are
unchanged. On "légers" the Paris batches' cells grow with K (750 m), so the
long lap draws its props in as many meshes. Groups placed in world units by
the road and merged (the cour pavée, the red carpet) are centred on their
contents: world-frame float32 vertices 900 m out warped thin faces.

**Consequence.** Scene totals at race start (headless, seed 7, no karts),
scale 3 -> 4.5: "détaillés" triangles +17 % (Versailles) to +35 % (Bourbon),
meshes +17 to +23 %; "légers" triangles +23 to +33 %, meshes +9 to +22 %,
at the same density per metre (what a frame draws stays bounded by the
cells' culling). The decor tests' triangle baselines take a `LONG_LAP`
factor of 1.15; their mesh baselines are unchanged. Themed decor written at
scale 1 (spread by `spreadDecor`) sits 1.5 times further from the road than
before, so Marseille's quai and Montmartre's ring of houses read sparser
from the road; a road-relative spread would bring them back. The Grand
Canal, already past the sky dome, now reaches further past it.


## DEC-071 -- The items look like what they are

**Context.** The owner asked for the items' moments to be redesigned: the
BRAV-M's bikes, the Mediapart dossier, every perk. The projectiles were a
handful of boxes spinning at 9 rad/s (a motorbike turned like a top), and
item activations reused the generic aura.

**Decision.** A new module, `engine/itemmeshes.js`, draws the props: the
BRAV-M bike with its two officers (the passenger's baton swinging), blue
fairing, POLICE panniers, headlight and alternating beacons, wheels spinning
and the bike leaning into its homing turns; the Mediapart dossier as a sealed
envelope tilted toward the chasing camera (MEDIAPART band, wax seal,
CONFIDENTIEL, the flap lifting) with leaked sheets orbiting it; the motion de
censure as a giant rubber stamp (CENSURE, 49.3) pumping on its way down; the
fact-check as a brass magnifying glass with a glint and FAUX inside. Every
projectile faces where it flies (`poseProjectile`, eased; a networked client
takes the step between two snapshots), so solo and team races show the same
thing. The strike's barricade gains tyres, a pallet, a GRÈVE ! placard and a
burning barrel; the tear gas a grenade and a churning cloud, both animated
through G.animated by `animate()`, which unhooks itself once the hazard is
gone. Five new effect kinds (`vfx.js`): `rocket` (turbos, réserve), `bubble`
(immunité, langue de bois, niche fiscale), `siren` (the BRAV-M called in and
landing), `pans` (casserolade), `beam` (hélico, pantouflage, motion).

**Consequence.** The props are built on the game server too (headless, blank
textures), as before; their materials are cached and primed during the
countdown (prebuild.js builds one of each). The events are new strings in
the effects vocabulary, carried like the others.

## DEC-072 -- The Garage is everywhere

**Context.** The Garage was a ghost button on the roster: players did not
find it, so parts won or bought were rarely fitted.

**Decision.** A Garage card on the title (everyone's, static build included)
whose badge counts the parts and trails owned since the last visit
(`garage.js garageSeen`, kept in this browser); a blue Garage button with its
wrench on the roster; « Personnaliser mon kart » on a solo race's results,
with a line naming a part the balance now buys; « Équiper maintenant » on a
part or trail revealed by the Politibox; « Équiper » on every owned card in
the Boutique. The machine gains title ↔ garage, results → garage and
garage ↔ shop; the Garage's « Retour » is named for and leads back to where
it was opened from (the results lead to the title). A Garage opened from the
Boutique and a Boutique opened from the Garage go back to each other rather
than stacking.

## DEC-073 -- The Boutique is a fitting room

**Context.** The shop was three tabs of flat cards over a cleared canvas.
The owner wants players to want to go there and unlock things.

**Decision.** The Boutique now stands on the live hemicycle stage
(`showsTurntable('shop')`): the shelves on the left, the player's kart on the
podium on the right. « Essayer » on any part or trail wears it on the podium
(`garage.js setTryOn`: on top of the owned edits, never stored, taken off the
moment the shop is left, so a race never sees it); the fitting room beside
it names it and offers to buy it, to equip it if owned, or the Politibox for
a trail. The Politibox has a hero banner (`ShopHero`: the golden urne on its
rays, odds and the bundle's saving as chips); under it, « À votre portée »
shows the four dearest things the balance buys now, or « Prochain objectif »
the cheapest one and how far the balance is from it. The header carries a
`CollectionMeter` (owned out of everything, by grade). Part cards draw their
option (`PartArt`: gold wheels in gold, a rainbow neon in a rainbow) and an
affordable one wears a gold « À votre portée » ribbon. The library gains
`ShopHero`, `CollectionMeter`, ShopCard's `onTry` / `trying` / `spotlight`
and a `garage` MenuGlyph. Prices and odds are unchanged; the server still
charges from the catalogue alone.

**Consequence.** The stage now draws behind the shop (the governor and the
still stage apply as on the roster). A guest may try on what they cannot
buy. The odds table moved into a « Toutes les chances » disclosure.

## DEC-074 -- A race starts when its circuit is playable; the decor streams in

**Context.** A race built its whole circuit before the countdown. Built ahead
on the circuits screen this was hidden, but a race launched early, and every
team race (its seed is only known at the start), built it in one blocking
step. Measured in Chromium on software GL: 750 ms for a circuit, of which the
procedural surfaces 466 ms, the themed decor 185 ms and everything the race
is played on about 95 ms. The owner asked for a chunk loader so the maps can
grow in detail without the wait growing with them.

**Decision.** `buildTrackPhases` yields `PLAYABLE` once the road, the urnes,
the coins, the features and the riders are in; nothing after it shapes the
race. In the browser (`STREAM.on`, game.js) `startField` stops there, shows
the start line's furniture (instanced batches now flush only the copies added
since their last flush) and hands the rest of the generator to
`prebuild.js streamFrame`: 8 ms a frame during the countdown, 4 ms in the
race, on the live `G`. The decor's own surfaces are baked with the decor. The
chunks are the pieces the builders already merge (instanced cells, fold
cells, merged landmarks), kept in one group (`scene.userData.world`); the
builders were not rewritten. Once the stream ends, `race.js cullDecor` hides
the pieces that lie wholly past the fog and rise less than 1.7 degrees over
the eye line (11 to 55 % of the decor's triangles in view, measured at four
points of each circuit). The game server builds no decor (`decor: false`).
Headless, `buildTrack` and `startField` build everything at once, as the
tests compare. One build runs at a time: starting a pre-build drops a stream.

**Consequence.** The blocking part of a cold start fell from about 750 ms to
about 290 ms on the same machine. DEC-020's "loaded" now means "the road is
drawn": the buildings rise during the countdown (about a second on a real
GPU, longer on software GL). On "légers" the still decor is folded only when
the stream ends, so the first seconds draw it unfolded. New pieces have
their programs compiled ahead (`compileSome`), not primed: a priming draw is
a whole render and slowed the countdown to a crawl. A new `G` field a build
writes still belongs in `FIELDS`; a new decor piece goes into the `world`
group the builder is handed, never into the scene. Not done, as measured not
worth it: freezing static matrices, and drawing the lobby's seed ahead (a
team race's cold start is now the 290 ms above).

## DEC-075 -- A day of solo races pays 1,500 politicoins at most

**Context.** A solo race's result is the client's word (accounts.js): a
forged report claims a win, sixty coins picked up and three goals, 255
politicoins a time. A first cap of 40 paid solo races a day, counted in
memory, still left about 10,000 politicoins a day per account, 83 Politibox,
and started again whenever the host woke. The owner found that far too much
and asked that the game stay pleasant for an honest player.

**Decision.** The coins are capped, not the races: `SOLO_DAILY_COINS` = 1,500
(catalog.js), twelve Politibox, about an hour of good racing. `settleRace`
holds what a solo race itself pays (place, pickups, goals, streak) to what is
left of the day's allowance, kept in the account's stats (`soloDay`,
`soloCoins`), so it survives a restart. The race that crosses the line is
paid up to it. The experience is never capped; the day's bonus and a new
level's coins come on top; a team race, which the server simulates, pays in
full. A capped race says so on the results screen (`bonus.capped`).

**Consequence.** An account mints 1,500 politicoins a day from solo play at
most, forged or not. A player who races solo for hours keeps levelling and is
pointed to team races for coins. Forged experience remains possible (one race
a minute); it buys levels, whose coins are paid once each.

## DEC-076 -- Every circuit has hills and a dressed roadside; phones keep their scene

**Context.** The owner asked for denser maps, more relief on the courses and
more detail on the maps and their buildings, without loading the phones that
play. Measured first: the Élysée was flat, Bourbon had two 6 m humps, and
three circuits ran through bare grass between their landmarks. Phones start
on "légers" (game.js); the owner chose to keep that tier's budget frozen.

**Decision.** Relief is gameplay and so on both tiers: every profile gains
pitches of up to 6 % (data.js; A-040's 25 m still holds), every tight curve a
`bank`, and a track may list buttes (`hills`). The ground is shaped on the
lattice it is drawn with (`shapeGround`, decor/context.js): vertices within a
cell and a half of the road are held under it, so the coarse grid cannot come
up through the asphalt, and `terrainY` reads that lattice. Density and
building detail are "détaillés" only: `decor/roadside.js` rasterises what a
build put down on a 3 m grid and fills the pavements and verges from a recipe
per circuit (posts, planters, hedges, trees, rocks, houses), all instanced in
400 m cells, the small ones casting no shadow; `building()`, `palace()` and
the Haussmann blocks take cornices, balconies, shopfronts, dormers and
pilasters, merged into the piece they belong to.

**Consequence.** Median of six builds, before -> after. "Détaillés"
triangles: Élysée 618k -> 781k, Bourbon 663k -> 800k, Versailles 779k ->
949k, Montmartre 651k -> 876k, Marseille 469k -> 830k; meshes +7 to +16 %.
"Légers": triangles and meshes unchanged but for the Élysée's ground (+4 %,
its plain is no longer one quad). A build on "détaillés" takes 110 to 230 ms
longer headless, spread over the stream's slices. The decor tests give the
dressing an allowance of its own on "détaillés" (`ROADSIDE`). A new decor
piece needs no entry anywhere: the grid finds it. A player on "légers" sees
the relief and not the dressing.

## DEC-077 -- The Workshop tunes the driving, the cooldowns and the game's rewards

**Context.** The owner asked for much more customisation in the admin's
Atelier. Until now the roster (DEC-027) held texts, colours, liveries, kart
defaults and posters: nothing that changes how a race is driven or paid.

**Decision.** The roster document gains three optional fields, each left out
when it holds a default, so a document stored before them stays valid and
reads the same:
- `chars[id].stats` `{ speed?, accel?, handling?, weight? }`, each 0.6..1.6
  to two decimals; unset is the built-in value, which `BASE` now keeps
  (data.js).
- `chars[id].cdMult`, 0.5..2: the power's cooldown multiplier. The cooldown
  is computed in one place, `powerCooldown(def, fallback)` (data.js), used by
  powers.js and the HUD's payload.
- `game` `{ announce?, xpMult?, coinMult? }`: a line of at most 140
  characters, cleaned like the other texts, and the multipliers of a race's
  experience and politicoins, 0.5..5.

The server refuses a value out of range (400 naming the field); the client
clamps what it is handed (custom.js `normaliseRoster`), as before for the
rest. Applying a roster replaces a character's `stats` object instead of
writing into it: a kart takes the object when it is built (race.js), so a
race under way keeps the figures it started with.

A team race is simulated with the same figures on both sides: `castOf`
carries `stats` and `cdMult` to the worker (`applyCast`), and the start
message carries them to every player (`tune`, roster.js `tuningOf`; custom.js
`applyTuning`), because a client predicts its own kart (predict.js) and may
hold a roster older than the server's.

`settleRace` takes the settings (`{ now, game }`): `xpMult` multiplies the
race's experience, `coinMult` what the race itself paid (place, pickups,
goals, streak). The daily bonus and a new level's are fixed amounts and are
not multiplied. The solo allowance (DEC-075) applies after the multiplier.
The title screen shows the announcement, followed by the multipliers that are
not 1, as text (`Announcement`, packages/ui).

The Workshop is three sections behind tabs (« Candidat·es », « Réglages du
jeu », « Affiches »), all mounted; the candidates' cards fold (`CardToggle`)
and are filtered by a search; the draft can be exported to a JSON file and
imported back through `normaliseRoster`.

**Consequence.** An admin can make a candidate plainly better than the
others; nothing balances it but the admin. A stat above 1.2 fills the select
screen's bar, whose span stays 0.6..1.2. Old clients ignore `tune` and
predict with the roster they loaded. The end-to-end specs unfold a card
before typing in it and open « Affiches » before the poster control.
