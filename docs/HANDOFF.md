# Handoff

## 2026-12-13: branch `v0.5-daily` (ships as v0.5.0): dailies and leaderboards

Cut from main (v0.4.1). Not merged, not shipped. `package.json` is still 0.4.1.

### What was built

| Area | What | Where |
| --- | --- | --- |
| Daily challenge | One track, racer, speed class (mild/crispy/extra) and mirror setting per UTC day, chosen from a hash of the date, the same for everyone. Never the same track two days running (walked from a fixed start date so every day has one answer). Played as a time trial in a local room (no room messages), with the racer forced. Your best daily run and ghost are kept in the browser (`crunch.dailyghost`) | `src/game/daily.ts`, `startBoardRun()` in `src/main.ts` |
| Boards | `t:<track>` (standard conditions: Crispy, no mirror, 3 laps, any racer) and `d:<date>` (the daily's conditions and racer). One row per player id, best time kept | `server/boards.ts` |
| Storage | SQLite via `node:sqlite` (Node 22.5+; the Dockerfile is Node 24, local is 26). File `$DATA_DIR/crunch.db` (default `./data`, `/data` in Docker). The server makes the folder and file on first start. WAL mode. Only the top 20 per board keep their ghost, a board holds at most 1000 rows, daily boards older than 60 days are deleted. A backup copy is written daily to `$DATA_DIR/backups` (7 kept) | `server/boards.ts`, `backupIfDue()` in `server/index.ts` |
| API | `GET /api/board`, `GET /api/ghost?rank=1..20`, `POST /api/run` | `server/api.ts` |
| Screen | Title: **Daily Challenge** and **Leaderboards**. One screen with tabs (Daily + five tracks), top 20, your rank (a "you" row below the list if you are outside the top 20), a ghost button on each top-20 row, Start. Time trial results post the run and show "Online: rank N of M". A lobby switch "Share times" turns posting off. A best time from before this version is posted once when its track's board is opened | `showBoards()`, `postRun()`, `showTrialResults()` in `src/main.ts`, `src/game/online.ts` |
| Player id | A random 24-hex id in `crunch.pid` is how the server knows which row is yours. No accounts. Clearing browser data means a new row | `src/game/online.ts` |

`PROTOCOL_VERSION` is unchanged (3): the WebSocket room messages did not change, and the new API is separate and additive. Old pages simply don't have the new buttons.

### Abuse limits (what and why)

The page simulates its own kart, so the server cannot replay a run. Instead of trusting a bare time, every submission must include the ghost (position 20 times a second), and the server checks that the ghost is something the physics could produce (`src/game/verify.ts`):

- **Time floor:** at least 20 s, at most 300 s, and not below the larger of the physics floor (track length over top speed times 2.4) and 80% of that track's gold medal time (scaled for the speed class). The gold share is what really bites; the physics floor is loose.
- **Ghost shape:** right version, track, racer (the daily's racer is fixed) and time, finite numbers, frame count equal to time x 20 (plus or minus 1).
- **Starts on pole** (within 4 m of grid slot 0), **stays on or beside the road** (road half-width plus the edge's shoulder plus 3 m), **never moves faster than 2.4x the racer's top speed** per frame, and **no 20 s stretch averages above 1.75x top speed**. These ratios were measured on CPU laps on every track at Crispy and Extra Crispy (peak about 2.0x and 20 s average about 1.55x, both on the Sushi Bar's belts), so real runs pass with room to spare.
- **Real progress:** the ghost has to cover 3 laps of road distance in order and cross the finish within 0.4 s of the claimed time. A jump (a respawn after a fall) is allowed up to 12 times, 80 m each, gaining at most 45 m in total (where a respawn lands can read a few metres ahead on a bend). Frames below the road level (falling past a drop-off) are not held to the road width. Both of those came from a flaky test: Nacho Volcano falls at Extra Crispy were rejected until fixed; 30 repeat runs of the verify tests now pass.
- **Copies:** the same movements under a different player id are refused (hash of the frames).
- **Request limits:** body at most 256 KB (checked by Content-Length and while streaming, 10 s to finish), JSON only, Origin must be in `ALLOWED_ORIGINS` for writes, board and daily ids are validated (the daily must be today or yesterday, UTC), writes per IP are a token bucket of 8 refilling one per 20 s, reads 60 then 2 a second. Names go through NFKC, `cleanName` (letters, digits, space and `_ . ' -`, 14 characters) and are escaped when drawn. Ghost bytes are only ever returned as JSON and re-parsed by the page.

**This is an envelope, not anti-cheat.** Someone who reads the code can draw a ghost that fits it (a smooth, in-bounds path at believable speeds that finishes just above the floor), and tools that drive the real game with perfect inputs are indistinguishable from good players. What it stops: typing a time into the API, teleports, shortcuts across the map, wrong racer or conditions, replaying another player's ghost, and floods. If cheating shows up, the next steps are a row-delete script and tightening the gold share. There is no admin tool yet: to remove a row use `DELETE FROM runs WHERE board=? AND pid=?` in the DB file.

### What the VM needs before shipping

1. **A volume for `/data`.** `docker-compose.yml` now declares the named volume `crunch-data` mounted at `/data` and sets `DATA_DIR=/data`; `docker compose up -d --build` creates it, and the image creates `/data` owned by `node` so the read-only container can write there. Nothing to create by hand. Check after the first deploy: `docker compose exec crunch ls -la /data` shows `crunch.db` and a `backups` folder, and `curl https://crunch.parbs.online/api/board?b=t:picnic` returns `{"board":"t:picnic","total":0,...}`.
2. **A nightly copy of the DB off the container.** The server already writes a daily consistent copy to `/data/backups/` (7 kept), but that is on the same volume. Add a cron job on the VM (like Slay Ride's 05:30 backup) that copies `/data/backups` out, e.g. `docker cp $(docker compose -f ~/crunch-rally/docker-compose.yml ps -q crunch):/data/backups ~/backups/crunch-rally/`. See docs/hosting.md.
3. **Nothing else:** no new env vars are required (`ALLOWED_ORIGINS` and `CLIENT_IP_HEADER` are already set; the per-IP limits depend on `CLIENT_IP_HEADER` being the Cloudflare header, as today). First start with no DB file is fine (tested).
4. The deploy script and ship flow need no changes. The first request after deploy to an old open page: old pages keep working (same protocol), they just lack the buttons until refreshed.

### How it was checked

| Check | Result |
| --- | --- |
| `npm run typecheck`, `npm test` (93), `npm run build` | Pass. New: `tests/verify.test.ts` (CPU runs on all 5 tracks, mirrored and not, mild/crispy/extra, plus the three fastest racers on Extra Crispy on every track all accepted; faked times, teleports, a squeezed-in-time ghost, off-road, never-finishes, wrong track/racer/mirror and junk all rejected; daily determinism, no repeated track over 60 days, window) and `tests/boards.test.ts` (no DB file and missing folder, ranking, personal best only, copies, the daily's conditions and closing, top-20 ghost trimming, backup file reopens, name cleaning, token buckets, the HTTP API with a real server: bad origin, non-JSON, oversize, bad JSON, rate limit) |
| Real server | `npm run build:server`, started with an empty `DATA_DIR`: created `crunch.db` and a backup, `/health` and `/api/board` answer. 72 seeded CPU runs (`scripts/seed-boards.ts`) across the daily and every track were all accepted |
| Headless Chrome (`scripts/daily-shots.mjs`, shots in `shots/v05/`) | At 1280x720, 640x360 and 360x640: title with the new buttons, the daily board, a real tap/click on a ghost button starting a Nacho Volcano race with "DAILY · Crispy · GHOST" in the HUD. I read each shot. No console errors |
| Real end to end (`scripts/autopilot-daily.mjs`) | A keyboard autopilot drove a full daily in the page (real keys, real recorder, real POST to the server): accepted, "NEW BEST! ... Online: rank 5 of 13" |

### Not checked

- **Nobody has driven it.** Whether human runs (better lines, chained boosts) stay under the plausibility limits is untested; the limits were set from CPU laps plus margin. If real players get "not accepted" messages, loosen `PEAK`/`SUSTAINED`/`GOLD_SHARE` in `src/game/verify.ts` and look at the message (it names the failed check).
- **Docker build and the volume** were not run (no Docker used here); the Dockerfile and compose edits are small but unproven. `node:sqlite` itself was exercised on Node 26 locally; the image is Node 24, which has it (it prints an experimental warning at start on some versions).
- **Real phones**, the ghost button on touch, sound, and races beyond Nacho Volcano in the UI (the verifier was run on all tracks in tests).
- **Mirror and Extra Crispy dailies in the UI:** the daily for 2026-12-13 is Nacho Volcano, Glaze, Crispy, no mirror. Other conditions were covered by tests and seeding, not by the screen.
- The UTC midnight rollover while the screen is open (the countdown text is computed when the screen opens).
- Ghost viewing of a run recorded with different conditions on the same track (a leaderboard ghost always matches its board's conditions).
- Cloudflare in front: the rate limiter keys on `CF-Connecting-IP`.

## 2026-12-11: branch `wip-track-geometry` (v0.4.1 candidate)

- **Live:** v0.4.0 at https://crunch.parbs.online (12 racers, 5 tracks, battle mode). main = v0.4.0.
- **Branch `wip-track-geometry`** (pushed, not merged) holds a geometry and collision fix pass that sat uncommitted on this PC from 2026-12-03 until it was saved on 2026-12-11:
  - Road, curb and wall meshes no longer fold over themselves on tight bends; bridge crossings are separated (`src/render/trackMesh.ts`, control points in `src/sim/tracks.ts`).
  - Wall collision now sits at the visible wall: `SHOULDER.wall` is 0.15 m (was 1.2 m, so karts stopped short of it or seemed to clip). The bounce off a wall is a little softer and turns the kart along the wall more when it hits head-on (`src/sim/kart.ts`).
  - Nearest-segment lookup penalises height differences more, so a kart under a bridge isn't snapped onto it (`src/sim/track.ts`).
  - Night headlight cones point forward (they pointed backwards) (`src/render/models.ts`).
  - Props, world and a big sfx rework (`src/render/props.ts`, `world.ts`, `src/audio/sfx.ts`). **The sfx have not been heard by anyone.**
  - Medal times re-measured for the changed tracks (Freezer Aisle is now much longer: gold 108 s, was 92).
  - New `tests/geometry.test.ts` (11): every track, mirrored too, stays above the ground, has no wall folds and no bad crossings, and karts stay inside the walls.
- Checked 2026-12-11: `npm run typecheck`, `npm test` (74) and `npm run build` pass. Headless race shots of all five tracks (overhead + chase cam behind a CPU) look right: no folds, bridges read correctly, diner headlights forward. Not driven by hand, sound not heard.
- **To release:** merge the branch, then `npm run ship` (patch). No message changes, so `PROTOCOL_VERSION` stays.

## Older: end of the v0.3 session

This is the state as of **2026-11-29, end of the v0.3 work session**. It is written for whoever picks the project up next. README.md covers running it, ROADMAP.md the plan and decisions, and docs/hosting.md the server.

## Where it stands

- **Live:** v0.1.1 at https://crunch.parbs.online. Nothing from v0.2 or v0.3 is deployed.
- **main** has v0.2 (committed and pushed, unreleased). **Branch `v0.3-solo`** (cut from main, pushed) adds v0.3 on top. It is not merged. `package.json` still says 0.1.1.
- `npm run typecheck`, `npm test` (50 tests) and `npm run build` pass on the branch.
- **To release:** merge `v0.3-solo`, then `npm run ship -- minor` from the home network. `PROTOCOL_VERSION` is still 2 (v0.3 changed no messages), and v0.2 already bumped it, so open v0.1.1 pages are told to refresh.
- **The big gap is unchanged: no human has played any of it.** Everything below was checked with tests, CPU sims and headless Chrome screenshots only.

## What v0.3 added (branch v0.3-solo)

| Area | What | Where |
| --- | --- | --- |
| Time trial | A third solo mode next to Single race and Snack Cup. It is the same local room with CPUs off (`fill: false`, 3 laps), so there is no new message. `main.ts` treats a local room with `fill === false` as a trial. The choice is remembered in `crunch.trial` | `showLobby()`, `TRIAL_SETTINGS`, `showTrialResults()` in `src/main.ts` |
| Ghosts | `GhostRecorder` samples the kart each frame onto a 20 Hz grid (blending across slow frames) and `ghostAt()` interpolates it. The best run per track is saved as JSON (about 40 KB for 3 laps) under `crunch.ghost.<track>`, and only when the total is a new best. The ghost is a see-through copy of the saved racer. A lobby switch turns it off (`crunch.ghost`) | `src/game/ghost.ts`, `World.setGhost()`/`ghostAt()` |
| Best times | Best 3-lap time and best single lap per track under `crunch.tt.<track>`. The lobby track list shows time and medal. The finish screen shows time, medal, NEW BEST, lap splits and medal targets | `src/game/records.ts` |
| Medals | Bronze, silver, gold per track from CPU laps. See "Medal times" below | `src/game/medals.ts`, `scripts/medals.ts` |
| Rear view | Hold B or R, a stick click on a gamepad, or the REAR button on touch (bottom corner on the steering side, so it sits under the steering thumb). The camera swings round to the front of the kart, eased | `World.lookBack`, `updateCamera()`; `touch.back` in `input.ts` |
| Hints | Four, shown once each and stored in `crunch.hints`: rocket start (countdown), drift (after 0.6 s of hard steering at speed without drifting), let go to boost (first spark tier), use your item. Doing the thing silently marks its hint as seen. Top centre on landscape, bottom left on portrait phones | `src/game/hints.ts`, `updateHints()` in `main.ts` |
| Link preview | Open Graph and Twitter tags in `index.html` plus `public/og.png` (1200x630, a screenshot of a Picnic Park race with the logo). Remake it with `node scripts/og-image.mjs` against a dev server. It is a static page, so every `?room=CODE` link shows the same preview | `index.html`, `scripts/og-image.mjs` |
| Bug fix | Quitting a solo race from the pause menu left `paused` true, so the next solo lobby never updated (clicks did nothing). `leave()` now clears it. This bug is in v0.2 on main | `leave()` in `main.ts` |

### Medal times (3 laps, seconds)

| Track | Bronze | Silver | Gold |
| --- | --- | --- | --- |
| Picnic Park | 1:39 | 1:28 | 1:25 |
| Nacho Volcano | 1:41 | 1:31 | 1:28 |
| Freezer Aisle | 1:47 | 1:37 | 1:34 |

How they were picked: `scripts/medals.ts` runs one CPU alone on the track (no rivals, so no hits or slipstream) for all 8 racers, 3 runs each, at Easy, Normal and Hard. Bronze is the slowest Easy run rounded up, silver the Normal median and gold the Hard median, rounded to whole seconds. Measured Easy max / Normal median / Hard median: Picnic 98.3 / 87.8 / 84.5, Nacho 100.5 / 90.6 / 87.5, Freezer 107.0 / 97.2 / 93.6. Silver to gold is only 3 s, because the CPUs are close to each other. **Untested against people**, so expect to move them after a real playtest. Re-run `npx esbuild scripts/medals.ts --bundle --platform=node --format=esm --outfile=$TEMP/medals.mjs && node $TEMP/medals.mjs` after any physics change, and update the table and the comment in `medals.ts`.

### How v0.3 was checked

| Check | Result |
| --- | --- |
| `npm test` (50 tests) | Passes. New in `tests/trial.test.ts` (19): ghost frame rate at several frame rates, playback and interpolation, a slow frame, heading wrap, JSON round trip and damaged data, ghost size; medal ordering, boundaries, next target, and a Normal CPU alone on each track earning a medal; best-time storage (first run, slower run, faster run, bad numbers, damaged storage, ghost of another track); hints shown once and persisted; a solo room with CPUs off starting a 1-entrant race and `PROTOCOL_VERSION` still 2 |
| Screenshots (`scripts/trial-shots.mjs`, headless Chrome, files in `shots/v03/`) | At 1280x720, 640x360 and 360x640: the start hint, the drift hint (phone and portrait only), rear view, the empty and filled time trial lobby, the finish screen with a gold medal, and the ghost on the track. I read each one |
| Layout fixes from the screenshots | Landscape phone hint moved down so it clears the place number; the time trial track list drops the blurbs on short screens so the Start button fits without scrolling |

**Not checked:**

- **Nobody has driven it.** Ghost feel, whether the medal times are fair, whether the REAR button is where a thumb wants it, and rear-view comfort are all unknown.
- **A real full time trial.** The finish-screen shots came from a faked run: the lap splits were made by teleporting over the line locally and the room's race was finished by hand with a time of 1:24.30. Lap lines on those screens are nonsense. The real path (client finish time against the room's) was only run in tests. The server ignores teleports, so the headless check cannot do a full real lap in sensible time.
- **The ghost was planted** along the centreline in the screenshots, not recorded from a drive. Recording and playback are covered by unit tests only. Ghost timing vs the room's clock may differ by about 0.1 s at the finish.
- **The drift hint on desktop** was never captured (the headless clock is too slow); the same code showed on both phone sizes.
- **Link preview in a real chat app.** Only the tags and the PNG exist. The `og:image` URL points at `https://crunch.parbs.online/og.png`, which works only after a deploy. Not tested in Discord, WhatsApp or similar, and some apps cache previews.
- **Gamepad rear view** (stick click) and the REAR button with the left-handed steering layout were not tried.
- **localStorage full or blocked:** covered by tests with a fake store, not in a real private window.
- The old Freezer Aisle oddities and the other unchecked items below still stand.

## What v0.2 added

| Area | What | Where |
| --- | --- | --- |
| Track | **Freezer Aisle**, the third track: a long ice sweeper, meltwater drop-offs, three climbing hairpins, a popsicle-stick bridge and a ramp jump onto the start straight. 876 m | `src/sim/tracks.ts`, `props.ts`, `trackMesh.ts` |
| Surfaces | Tracks can mark stretches of road with a surface. Ice is the first: the nose leads the direction of travel (`kart.slip`), with weaker gas and brakes and faster drift charge | `zones` in `TrackDef`, `SURFACES` in `kart.ts`, `Track.surface` |
| Items | **Hold the item button** to trail a Butter Pat or Jawbreaker behind the kart. It blocks one hit from behind. Let go to drop or throw it. Hold brake (or down) while letting go to **throw a Jawbreaker backward** | `holdItem()`, `useItem(id, back)` in `race.ts`; `itemDown()`/`itemUp()` in `raceClient.ts` |
| Rooms | **Reconnect:** a dropped connection keeps your seat for 25 s while a CPU drives. The page retries by itself and takes the kart back. A page refresh does the same | `detach()`/`rejoin()` in `room.ts`, `WsLink` in `link.ts`, `giveBack()` in `race.ts` |
| Rooms | **Race again** on the results screen, and **track votes**: the host's pick and everyone else's votes go in a hat and one is drawn | `pickTrack()` in `room.ts` |
| Mode | **Snack Cup:** one race on every track, points 15/12/10/8/6/4/2/1, standings between races, podium at the end | `scoreCup()` in `room.ts`, `showTable()` in `main.ts` |
| Podium | Top three on cake tiers with confetti, after a single race or at the end of a cup | `World.showPodium()` |
| Feel | FOV and camera pull-back that scale with speed and boost strength, speed lines, camera roll in drifts, tyre smoke, bigger sparks per tier, exhaust burst on boost, landing dust, squash and stretch, stars over spinning karts | `world.ts` |
| Models | Kernel Pop's striped bucket is visible from behind. All karts got a lower engine cover so the driver reads from the chase camera | `models.ts` |
| Sound | Nearby rivals' engines (3 voices, panned), a tune per track plus a podium tune, the music speeds up on the final lap, separate music and effects volumes, new blips for gaining and losing a place | `sfx.ts` |
| Settings | A settings panel (title screen and pause menu): three volumes, camera shake, speed effects, fullscreen | `src/ui/settings.ts`, `src/game/prefs.ts` |
| Touch | Optional **auto-drift**, optional **tilt steering** with calibration, and steering on the left or right. Haptic buzz on hits. Still no auto-gas | `input.ts` |
| Small things | Countdown lines up with the room's clock on slow connections. "X got you!" in the feed. The place number bumps when it changes. A CPU that takes over a kart uses the room's CPU level. Abilities charge faster by themselves (`METER_PASSIVE` 0.012 to 0.02), because CPUs were using them only about once per 90 s |  |

## How each part was checked

| Check | Result |
| --- | --- |
| `npm test` (31 tests) | Passes. New: zone lookup and ice physics (10), prefs and auto-drift through real `stepKart` (3), a trailing item that follows, blocks and throws backward, seat kept and kart handed back on rejoin (including a stale close from the old socket), the vote hat, a whole Snack Cup, and 8-CPU races on all three tracks |
| CPU sims (`scripts/simrace.ts`) | All 8 finish on every track with no falls. Laps about 30 s on Picnic, 32 s on Nacho, 35 s on Freezer. 35-65 hits and 12-15 ability uses per 3-lap race |
| Headless solo flow | Settings panel, lobby, a held Butter Pat that trails and drops, podium, results, Race again, a full three-race Snack Cup on a 640x360 phone, pause-menu settings at 360x640. No console errors |
| Headless online flow | `scripts/mp.mjs` passes against a local server. Closing the socket mid-race shows the banner, and the page was back in the same seat within 3.5 s with all 7 rivals moving. A page refresh mid-race lands back in the race |
| Screenshots | Freezer Aisle, podium at three sizes, all 8 racers from behind |

**Not checked:**

- **No human has played it.** That now covers ice feel, the new camera, held items, auto-drift, tilt steering and every sound.
- **Nobody has listened to the sound.** The compressor settings, the rival engine level, the Nacho tune's sawtooth bass and the key change on the final lap are the least certain.
- **Nothing was tried on a real phone:** tilt axes and signs, the iOS motion permission prompt, haptics, fullscreen with landscape lock, and scrolling the settings panel with a finger.
- **Camera comfort.** Headless Chrome runs at a few frames a second, so the FOV, pull-back and roll amounts were never seen in motion. They are constants in `updateCamera()` in `world.ts`. "Speed effects: Off" in settings falls back to the old camera.
- **The podium at 640x360** was only seen before a last framing tweak.
- **Two things I saw in a Freezer Aisle screenshot and did not chase:** a tall dark slab at the right edge of the view near the start line, and a grey blob at the top centre. They are probably scenery (a freezer wall and a cloud of mist) but look odd. Check `shots/` after `npm run shots freezer`.
- **A dev server may still be running** on port 5174 (and maybe others between 5173 and 5191) from this session's helpers. Close them with `Get-Process node` if they are in the way.

## How it fits together

```
src/sim     rules, no Three.js and no DOM; the server bundles it
  track.ts    centerline sampled every ~2 m; locate() gives distance along the lap, sideways offset and surface
  tracks.ts   the three layouts: control points [x, z, height, width, edge, bridge], item rows, pads, zones, theme
  kart.ts     physics, drift, surfaces, hits, buffs, laps; stepKart() runs one 1/60 s step
  race.ts     authoritative race: CPUs, crates, items (held and thrown), abilities, hits, standings, finish, snapshots
  bot.ts      CPU driving and item tactics
src/net
  protocol.ts message types and PROTOCOL_VERSION (now 2)
  room.ts     lobby, host, settings, votes, cups, seats held for dropped connections; ticks the Race at 60 Hz
  link.ts     WsLink (online, reconnects by itself) or LocalLink (a Room running inside the page for solo play)
src/game
  raceClient.ts  the page's view of a race: my kart predicted locally, others interpolated
  input.ts       keyboard, gamepad, touch, auto-drift, tilt
  prefs.ts       saved settings (one JSON blob under crunch.prefs)
src/render   world.ts (scene, camera, effects, podium), trackMesh.ts, models.ts, props.ts
src/ui       style.css, settings.ts + settings.css
src/main.ts  screens, HUD, minimap, results and cup tables, sound triggers, main loop
server/index.ts  HTTP + WebSocket, rooms by code, limits; 60 Hz tick for all rooms
```

**Netcode in one paragraph:** each page runs its own kart's physics and reports position 20 times a second (`st` messages). The server trusts the report except for teleports. The server's `Race` owns everything else: CPU karts, crates, projectiles, hazards, abilities, hit decisions, lap counting from reported positions, places, and the finish. It sends snapshots at 20 Hz. Pages draw other karts 100 ms in the past and interpolate between snapshots. When the server decides you were hit, it sends a `hit` event and your page applies it to your kart. Solo play uses exactly the same path, with the `Room` running in the page.

**Reconnect in one paragraph:** every `room` message carries the player's secret `key`. `WsLink` keeps `{code, id, key}` in memory and in `sessionStorage`. When the socket drops, the server calls `room.detach()`: the seat is marked away, a CPU takes the kart, and the host role passes on. The page opens a new socket and sends `rejoin`; the server gives the new socket the old player id, and `room.rejoin()` sends a `race` message with a `resume` block (the kart as the CPU left it, the race clock, the item). The page rebuilds the race from that. Seats are freed after `AWAY_GRACE` (25 s). A server restart still ends everything, because rooms live in memory.

## Things that will bite you

- **Conventions:**
  - Forward is `(cos h, sin h)` in x,z.
  - Steering +1 turns right, which makes `h` grow.
  - Sideways offset `lat` is positive to the right; the right-hand normal is `(-tz, tx)`.
  - Models face +Z, so `rotation.y = PI/2 - h`.
- **Hit loops.** A kart sitting in a hazard used to be hit every tick. `applyHit()` returns `'hit' | 'blocked' | 'immune'`, a spinning kart can't be spun again, and a spin gives 1.7 s of invulnerability. If you add a hazard that stays in the world, check the hit counts with the sim script.
- **Held items are objects.** A trailing item is a normal `Obj` with `held: true`, moved behind its owner every tick. Snapshots add the owner's id as a sixth element, and the page draws it behind the kart as shown on that page, not at the room's delayed position. If you add an item that can be held, add it to `HOLDABLE` and give `useItem()` a release rule.
- **A race needs a human to finish, or all CPUs.** The race closes when every player has finished, or 45 s after the first player finishes. A test with a player who never reports never ends.
- **Bridge crossing.** `locate()` with a hint only searches ±30 samples around the last position and penalizes height differences over 4 m. A search without a hint (`-1`) can pick the wrong level, so pass a height.
- **Lowest road height is 0.3 on Freezer Aisle.** The spline undershoots between control points, and a road at 0 dips under the ground plane.
- **`kart.slip` and `kart.surface` are local only.** They are not in snapshots, so they mean nothing for other players' karts.
- **Crate positions** come only from `crateSpots()` in `race.ts`. The renderer uses it too, so the indices match the snapshot's crate bitmask.
- **Other karts' lap progress.** Snapshots carry position, lap and place, but not the distance along the lap. Use `place` for ordering, not `s`.
- **The podium is not the preview.** `world.hasPreview` is false while the podium shows; `world.hasPodium` is true. `main.ts` keeps its own `podiumOn` flag and renders with `rc = null` while it's up.
- **Salsa height.** `props.ts` builds the salsa plane at y = -0.6, and `world.ts` lifts anything named `'salsa'` by 0.6.
- **Headless Chrome is slow.** The game caps a frame at 0.05 s, so the game clock runs slow in screenshots. Real phones below 20 fps play in slow motion too. Screenshots against `npm run dev` break if files change mid-run; use `vite build` and `vite preview` when others are editing.
- **Randomness.** CPUs use `Math.random()`, so races aren't reproducible. Tests check outcomes across a whole race.
- **Protocol version.** Bump `PROTOCOL_VERSION` whenever old pages can't understand new messages, or when a track is added (an old page would load the wrong track).
- **Bash here-documents** containing apostrophes failed in this environment. Write patch scripts to a file first.

## Tuning knobs

| What | Where |
| --- | --- |
| Drift charge thresholds and boost lengths | `DRIFT_TIERS`, `DRIFT_BOOST` in `src/sim/kart.ts` |
| How stats become speed, acceleration, turning, weight | `statsFor()` in `src/sim/kart.ts` |
| Ice: grip, slip angle, gas, brakes, drift charge | `SURFACES.ice` in `src/sim/kart.ts` |
| Off-road slowdown, wall bounce, hop height, ramp launch | inside `stepKart()` |
| Item odds by position | the `odds` arrays in `src/sim/items.ts` |
| Item and ability effects, backward throw speed (30 m/s) | `useItem()`, `throwJawbreaker()` and `useAbility()` in `src/sim/race.ts` |
| Ability charge rates | `METER_PASSIVE`, `METER_DRIFT`, `METER_HIT` in `src/sim/race.ts` |
| How often CPUs trail items | `HOLD_CHANCE` in `src/sim/race.ts` |
| CPU skill per difficulty, and catch-up | `newBrain()` in `src/sim/bot.ts`, `catchUp()` in `src/sim/race.ts` |
| Slipstream time, range and boost | `DRAFT_TIME` and `slipstream()` in `src/sim/kart.ts` |
| Camera FOV, pull-back, roll, speed lines | `updateCamera()` in `src/render/world.ts` |
| Auto-drift thresholds | `AUTO_DRIFT` in `src/game/input.ts` |
| Rival engine loudness, compressor, tunes | `src/audio/sfx.ts` (`TUNES` table) |
| Which tune plays on which track | `TUNE` in `src/main.ts` |
| Seat hold time after a dropped connection | `AWAY_GRACE` in `src/net/room.ts`, `RETRY` in `src/net/link.ts` |
| Cup points | `CUP_POINTS` in `src/net/protocol.ts` |
| Touch layout | `.tbtns` grid areas in `src/ui/style.css`; mirroring in `src/ui/settings.css` |
| Track layouts | `src/sim/tracks.ts` (run `npm test` after) |

To see the effect of a balance change without a browser:

```sh
npx esbuild scripts/simrace.ts --bundle --platform=node --format=esm --outfile=$TEMP/simrace.mjs && node $TEMP/simrace.mjs
```

It runs every track by default and takes track ids and `--cpu=easy|normal|hard`. `scripts/balance.ts` (same build command, e.g. `node $TEMP/balance.mjs 40 freezer`) shuffles the grid and gives every CPU the same skill.

A healthy result is all 8 karts finishing, laps of about 29-36 s, 35-65 hits and 10 or more ability uses per 3-lap race, and no falls.

## Shipping

- `npm run ship` checks git, runs the typecheck, tests and builds, pushes `main`, deploys over the locked SSH key, and waits for `/health` to show the new version. `npm run ship -- minor` bumps the version first.
- It only works from the home network. The VM address and key path are in `.deploy.local.json`, which git ignores.
- Only ship when the user asks, because it ends races in progress.
- After shipping, `URL=https://crunch.parbs.online/ node scripts/mp.mjs` is a quick end-to-end check of rooms through Cloudflare.

## Suggested next steps

1. **Play it** on desktop and on a phone before releasing. Ten minutes will say more than everything above. Look at: drift feel, ice, the new camera (turn "Speed effects" off to compare), holding items, the sound levels, and auto-drift on touch.
2. **Tune from that** using the knobs above, then commit and `npm run ship -- minor`.
3. **Time trial follow-ups:** a live gap to the ghost, medals for other modes, and server-side best times with a leaderboard (ROADMAP v0.6). Playtest the medal times first.
4. **Use the surface system:** Conveyor Sushi Bar needs a `belt` surface (the `power` field on a zone is reserved for belt speed), and Midnight Diner a `griddle`.
5. **Small leftovers:** an ice skid sound and spray (`rc.me.surface === 'ice'`, `rc.me.slip`), and frozen-pea hazards on Freezer Aisle.
