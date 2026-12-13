# Crunch Rally roadmap

Crunch Rally is an original multiplayer kart racer for the browser and phones. Living snack mascots race low-poly karts around giant-food worlds. It plays like the classic arcade kart racers: drift to charge a boost, grab item crates, and use each racer's own special ability. All the names, characters, items and tracks are its own.

## Decisions so far

| Topic | Decision |
| --- | --- |
| Theme | Original snack mascots (hot sauce, pickle, donut, popcorn, cheese, soda, gummy bear, broccoli) |
| Look | Low-poly 3D in Three.js. Every model is built in code, with no model or image files |
| Platforms | Desktop (keyboard or gamepad) and phones (touch). The smallest supported screens are 640x360 and 360x640 |
| Online | Rooms with 4-letter codes, up to 8 racers, CPUs fill empty seats. No public matchmaking yet |
| Solo first | Most visitors arrive alone, so solo goals (cups, time trials, medals) come before more multiplayer features |
| Ghosts | Time-trial ghosts replay recorded positions, not inputs, so the physics doesn't have to be deterministic |
| Hosting | crunch.parbs.online: one container on the Debian VM behind Scrap Riot's Cloudflare Tunnel, like Permafrost |
| Netcode | Your own kart is simulated in your browser and reported to the server 20 times a second. The server owns CPUs, crates, items, abilities, hits, standings and the finish. Other karts are drawn 100 ms in the past and interpolated |

## v0.1: first playable (done)

- **Driving:** arcade physics with hills, off-road slowdown, walls you scrape along, and salsa you fall into (a respawn sets you back on the road).
- **Drift boosts:** hop and drift, steer into the turn to charge faster, and let go for a boost. There are three spark tiers (cyan, orange, magenta) with boosts of 0.6, 1.3 and 2.1 s.
- **Rocket start:** hold the gas at the right moment in the countdown.
- **Ramps:** a ramp launches you, and pressing drift in the air does a trick for a landing boost.
- **Boost pads.**
- **Eight racers,** each with stats and a signature ability. The ability meter fills from drift boosts, hits on rivals, and slowly by itself.

  | Racer | Ability | What it does |
  | --- | --- | --- |
  | Hotshot Hal (hot sauce) | Ghost Pepper | Speed burst, with a fire trail that spins people out |
  | Dill Pickleton (pickle) | Brine Wave | A big slippery puddle behind you |
  | Glaze (donut) | Sugar Rush | 3 s of invincible boost; ramming spins people out |
  | Kernel Pop (popcorn) | Pop Burst | Spins out everyone close by |
  | Big Brie (cheese) | Stink Bomb | A cloud down the road that slows and blinds |
  | Fizz (soda) | Cola Rocket | Homing rocket aimed at whoever is in first |
  | Gummo (gummy bear) | Gummy Grapple | Grab the kart ahead and slingshot past |
  | Professor Brock (broccoli) | Health Kick | Slows everyone just ahead |

- **Six crate items, weighted by position:** Jawbreaker, which bounces off walls; Homing Taffy; Butter Pat, a trap; Espresso Shot, which comes as three near the back; Bubble Gum, a shield; and Sugar Crash, a catch-up item that slows everyone ahead. Projectiles and traps cancel each other out.
- **Two tracks:**
  - **Picnic Park:** a wide beginner loop with a hill jump and grass shoulders.
  - **Nacho Volcano:** a figure-eight that crosses itself on a bridge, with salsa drop-offs.
- **CPU drivers:**
  - They take racing lines, drift through bends and get rocket starts some of the time.
  - They use items and abilities with simple tactics.
  - Mild catch-up keeps them in contention.
- **Rooms:** a host picks the track, laps (1-5) and whether CPUs fill empty seats. There are invite links (`?room=CODE`). A player who leaves mid-race is taken over by a CPU.
- **Solo races** run in the browser with no server.
- **HUD:**
  - Place, lap and timer.
  - Item roulette and the ability meter.
  - A minimap, countdown, "wrong way" and "final lap" warnings, and a results table.
- **Controls and effects:**
  - Emotes in online rooms.
  - Touch controls: drag to steer, plus gas, brake, drift, item and ability buttons (v0.1.1 replaced the automatic gas with a GAS button).
  - Gamepad support.
  - Sound effects and music, all synthesized in code.

## v0.1.1 (done)

- **Touch:** a GAS button replaces the automatic gas, so touch players can coast, brake and get rocket starts. DRIFT also counts as gas, and a thumb can slide between GAS, DRIFT and BRAKE without lifting. Portrait screens get a narrower two-column layout.
- **Boost pads and the ramp:** the chevrons used to point backwards. They now point the way you drive.
- **Balance:** the speed stat's spread is smaller and accel and handling count for more. Ghost Pepper no longer bundles an Espresso Shot; its fire speed-up is 12% instead of 8%. In 60 shuffled-grid CPU races per track, Hal's average place went from 2.4 to about 3.0-3.6, level with Glaze and Fizz.
- **Slipstream** (from v0.2): stay right behind another kart for 1.4 s to get a 1 s boost. Wind lines show while you're tucked in.
- **CPU difficulty** (from v0.2): Easy, Normal or Hard in the lobby.

## v0.2: feel, fairness and a third track (built, not released yet)

Built on 2026-11-09 and waiting for a playtest before it ships. docs/HANDOFF.md has the details and what was checked.

- **Freezer Aisle,** a third track with an ice sweeper, meltwater, climbing hairpins and a popsicle-stick bridge.
- **Road surfaces:** tracks can mark stretches as ice. Later tracks add conveyor belts and hot griddles the same way.
- **Hold items behind you:** hold the item button to trail a Butter Pat or Jawbreaker as a shield, and let go to drop or throw it.
- **Throw a Jawbreaker backward:** hold down or brake while letting go.
- **Reconnect:** a dropped connection or a page refresh keeps your seat for 25 s, and a CPU drives meanwhile.
- **Race again** on the results screen, and **track votes** drawn from a hat.
- **Snack Cup:** one race on every track with points 15/12/10/8/6/4/2/1 and a final podium (moved up from v0.3).
- **Podium** with the top three on cake tiers.
- **Game feel:** speed-scaled camera, speed lines, tyre smoke, bigger drift sparks, boost bursts, landing dust, squash and stretch, stars over spun karts.
- **Sound:** rival engines, a tune per track, faster music on the final lap, separate music and effects volumes.
- **Settings panel:** volumes, camera shake, speed effects, fullscreen.
- **Touch assists:** optional auto-drift, optional tilt steering, steering on either side, haptics.
- **Kernel Pop** reads properly from behind.
- **Abilities charge faster** by themselves, about one every 50 s instead of every 80 s.

Still open from the original v0.2 list:

- **Playtest pass:** tune drift charge times, turn rates, wall bounce, ice grip, the camera, the item odds table and the sound levels. No human has played yet. This is the first thing to do.
- **Server checks** on reported speed and laps moved to "Later", next to ranked play. They don't matter in friends' rooms.

## v0.3: reasons to come back alone (built on branch v0.3-solo, not released)

Most visitors will arrive alone, so solo play needs a goal before more multiplayer features do. Built on 2026-11-29 on top of v0.2; docs/HANDOFF.md has what was checked.

- **Time trial with ghosts:** a third solo mode, "Time trial" (3 laps, alone on the track, no CPUs). Your kart's position is recorded 20 times a second and the best run per track is saved in the browser. It replays as a see-through kart next time, which can be switched off. No deterministic replay and no protocol change.
- **Best times per track,** and best single lap, saved in the browser. The lobby's track list shows your best time and medal.
- **Medal times** per track (bronze, silver, gold), from CPU laps measured with `scripts/medals.ts`. Bronze is the slowest Easy CPU, silver the median Normal CPU and gold the median Hard CPU, all driving alone. The table and the reasoning are at the top of `src/game/medals.ts`.
- **Rear-view camera** on a held button: B or R on the keyboard, the stick clicks on a gamepad, and a REAR button at the steering thumb on phones.
- **First-race hints:** four prompts, each shown once and stored (rocket start, drift in a bend, let go to boost, use the item).
- **Invite link preview:** Open Graph and Twitter tags in `index.html` and a 1200x630 `public/og.png` made from the game by `scripts/og-image.mjs`.

Not done yet from this idea: server-side best times and a leaderboard (v0.6), a live gap-to-ghost readout, and medals for Snack Cup or online races.

## v0.4: more to race

- **New tracks** (2 per release), each built on a new surface:
  - **Conveyor Sushi Bar:** conveyor belts that push karts, and chopstick gates that open and close.
  - **Midnight Diner:** a night track with neon, a jukebox and a griddle section that's hot to touch.
  - **Vending Machine Tower:** a vertical climb through a giant vending machine, with coil spirals and a drop chute shortcut.
- **Shortcuts on existing tracks,** some of which need a boost to make.
- **Moving hazards:** rolling frozen peas on Freezer Aisle, a salsa geyser on Nacho Volcano.
- **Mirror mode** and a faster "Extra Crispy" speed class.
- **Snack Cup grows** to named cups of four tracks once there are eight tracks.

## v0.5: battle mode

- **Topping Battle** in small arenas: each racer has 3 toppings, a hit knocks one off, and the last kart with toppings wins.
- **Golden Pretzel:** hold the pretzel for 30 s total to win. A hit makes you drop it.
- **Two arena maps:** Lunchbox and Bakery Rooftop.

## v0.6: dailies and leaderboards (built on branch v0.5-daily; ships as v0.5.0)

- [x] **Daily challenge:** a fixed track, racer, speed class and mirror setting per UTC day, picked from the date (`src/game/daily.ts`), never the same track two days running. Played as a time trial against a ghost.
- [x] **Server-side best times per track and per daily** in SQLite (`node:sqlite`, `/data` volume), one row per player, ghosts kept for the top 20.
- [x] **Leaderboard screen** (title screen: Daily Challenge, Leaderboards): top 20 plus your rank, and a ghost button on every top-20 row to race against.
- [x] **Abuse limits:** body cap, per-IP rate limits, name cleaning, a time floor and a ghost plausibility check. See docs/HANDOFF.md.
- Not done: seasons or weekly resets, a "yesterday" tab, best-lap boards, cheat review tools (delete a row), medals for dailies.

## v0.7: make it yours

- **Kart cosmetics:** paint, wheels, horns, exhaust trails and decals, unlocked with Tokens earned by racing. There are no stat changes, so it stays fair.
- **Profile code** (like Permafrost) so unlocks follow you between devices, with no accounts or passwords.
- **Challenges:** "hit 3 rivals with Jawbreakers" and similar, which award Tokens.

## v0.8: Crunch pickups

- **Crunch pickups:** collectible sprinkles scattered along the racing line. Holding 10 makes your items Extra Crispy. Jawbreakers get bigger, Taffy turns faster and Butter becomes a slick.
- **Top speed bonus:** a small top-speed bonus per sprinkle held, all lost when you're hit.

The roadmap used to call three different things "crumbs": battle lives, the unlock currency and these pickups. They are now toppings, Tokens and sprinkles.

## Later

- **Four more racers:**
  - Mallow, a toasted marshmallow whose Campfire ability leaves a sticky goo trail.
  - Twist, a pretzel who can Tie the Knot and loop a kart back behind.
  - Spud, a potato chip bag who Pops the Bag to burst into chip shrapnel.
  - Nori, a sushi roll who Rolls Up into an armored ball.
- **Team races** (2v2 or 4v4) with team colors and team slipstreams.
- **Public quick match,** once there are enough players to fill it.
- **Spectating** a race in progress, plus a camera that follows the leader after you finish.
- **Ranked rating and seasons,** with server checks on reported speed and laps.
- **Rooms that survive a server restart,** so a deploy doesn't end races.
- **Adventure mode:** a hub world, boss races against giant mascots, and keys to unlock tracks.
- **Better art:** more crowd and track props, and weather (rain on Picnic Park).
- **Install as an app** on phones (home-screen icon, fullscreen by default).

## Known issues and limits

- **Trusted positions:** your own kart's position is trusted within limits, so a modified page could cheat. That's fine for friends' rooms. Ranked play would need server checks.
- **Lag:** on a laggy connection, hits land up to about 150 ms after you'd expect.
- **Low frame rates:** below 20 fps (very old phones) the game plays in slow motion.
- **Server restarts** end races in progress. Reconnect only covers dropped connections and page refreshes.
- **No ground collision:** there's no collision with a bridge from below. Nothing tall drives under one yet.
- **CPUs never fall off:** they don't fall into salsa or meltwater, so drop-offs only threaten players.

## Code review (2026-11-15)

A short, partial read of the code (mostly server and network paths), not a full audit.
Fixes are on the `v0.2` branch and were not yet committed or shipped when this was written, so v0.1.1 on the live site still has both.

- [x] A request for a malformed path (`/%E0` or `//`) threw inside the request handler and stopped the server. It now answers 400.
- [x] Player sockets had no `error` listener, so an oversized or malformed frame stopped the server. Listener added.
