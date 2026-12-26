# Changelog

What changed for players and hosts in each Bifrost release. `./start.sh --check` (or `npm start -- --check`) says when a newer release is out; update with `git pull`, then start again.

## v0.11.12 — 2026-12-26

Thank you, @onlynyans, for the guild name fix in this release and for reporting the item links.

- **Item Links in Chat.** The answers of `@ii`, `@mi`, `@whodrops` and other commands showed rAthena's item links as raw `<ITEML>…` code. The chat and chat rooms now show the item's name, with its refine and slots, as a link that opens the same window as a card drop's link. Speech bubbles and the saved chat (`/savechat`) show the name too.
- **Guild Names Stay.** A player's guild no longer disappears from under their name when they leave the view and come back, or after a Fly Wing or another warp within the same map.

## v0.11.11 — 2026-12-21

Thank you, @onlynyans, for the damage numbers in this release, measured frame by frame in the original client.

- **Damage Numbers as in the Original Client.** Hits, healing and misses are drawn with the digits and words from the host's own install instead of plain text. A hit pops in large, shrinks, is thrown up and falls as it fades, drifting to one side by the way the target faces. Dealt damage is white, damage taken is red, a critical is yellow on its red star, healing is green and SP is blue. Miss appears over the one who swung, and a lucky dodge plays LUCKY!!. If the install lacks these pictures, the plain text stays.
- **Running Totals for Several Hits.** Double Attack, Cold Bolt, Sonic Blow and other blows of several hits count up a yellow total over the target with each hit, at the original client's pace, instead of showing one total at the end.
- **Crisp or Smooth Numbers.** The numbers follow **Options → Display → Crisp sprites**: sharp by default, or smoothed like the original when it is off.
- **README Brought up to Date.** It now covers the desktop app's sidebar pages and server styles, the window themes, the phone's Next button, the ground-skill preview, the bots' optional AI chat, and where each setting is in the admin panel.

## v0.11.10 — 2026-12-20

- **Desktop Control Center & Better Onboarding.** Expanded the desktop launcher into a full sidebar control center (`1160 × 760`) using Bifrost's navy-slate and warm gold dark palette with color-coded icons. Replaced the single-column start card with a visual 4-step stepper, a 2-column setup screen with real server style presets (`Official 1x`, `5x with friends`, `10x`, `Sandbox`), quick bot population controls, and live summary before launch.
- **Stop or Open Another Running Bifrost Directly.** When Step 1 detects a Bifrost game server already running from another folder, the checklist now offers **Play running game** (when its local invite link answers), **Stop current Bifrost** (graceful `docker compose stop --timeout 30` with confirmation), and **Admin page**.
- **Built-In Server & Player Management.** Added native **Server & Rates** (presets, EXP/drop multipliers, gameplay rules, start point, warper mode, MOTD, safe save vs. save & restart), **NPCs & Bots** (all 21 helper NPCs grouped with individual icons and live toggles plus bot population & battleground settings), **Accounts** (create, search, Kafra Points, GM level, password reset, ban/unban, delete), **Characters** (search, online state, unstuck, confirmed delete), **Guilds & Parties** (confirmed disband), **Admin & Backup** (one-click SQL database backup + full admin window), and full-page **Logs**.
- **Fixed `prompt() is not supported.` in the Admin Window.** Replaced all four `window.prompt()` calls in the admin dashboard (`Kafra Pts`, `GM Level`, `Password`, `Wipe accounts`) with an in-page modal dialog so they work in both Electron and browsers.
- **Fixed Windows Taskbar Icon & Launcher Polish.** Generated a multi-size Windows `build/icon.ico` (16–256 px), applied it to the main, game, and admin windows, scoped `setAppUserModelId` to packaged builds so dev mode stops falling back to the Electron atom icon, fixed scroll bottom padding (`min-h-full`), preserved unsaved rate drafts on save errors, aligned `CardHeader` layouts with `CardAction`, destroyed the admin window on quit, and paired badge colors for light and dark contrast.

## v0.11.9 — 2026-12-20

- **Fixed Multi-Zone Water Overdraw and Load Stalls (GND 1.9).** Across 28 newer maps with split water grids (up to 100 zones), `WaterSurface.load` previously scanned the entire map for every zone, stacking dozens of overlapping full-map water sheets (`bl_depth1` rendered 1,056,575 cubes in 96 draw calls; `jor_raise2` 800,850 in 100 draw calls). Each zone is now clipped to its `splitWidth × splitHeight` cell (row-major, south-to-north) and zones with identical water settings merge into one draw call (`bl_depth1`: 4 draw calls, 12,653 cubes, 255 → 7 ms load; `jor_raise2`: 11 draw calls, 4,472 cubes, 205 → 1.6 ms load).
- **Faster Map Loading and Lower RSM Animation CPU.** Map loading now splits static and animated RSM parts lazily only for models selected to animate (instead of every animated-capable prop on the map), skips baking excluded nodes in `buildModelMesh`, and reuses a precomputed allocation-free node cache in `animatedNodeDelta` (`1@bamn`: 0.40 → 0.07 ms/frame; `izlude`: 0.31 → 0.05 ms/frame; `1@cor`: 0.25 → 0.03 ms/frame). Also fixed `scaleKeyframes.length === 1` handling for static nodes.
- **Reduced Overhead Name-Tag Layer Usage.** Removed `will-change: transform` from `.name-tag` to avoid creating dozens of compositor layers on crowded fields and towns.

## v0.11.8 — 2026-12-20

- **Fixed Severe Lag on Fields and Tree-Heavy Maps.** In `v0.11.7`, animated RSM props recomputed their node hierarchy and rest-pose inverse every frame and created a separate draw call for every animated node of every repeated tree (`cmd_fild01` jumped to 3,957 draw calls and 513 ms/frame CPU; `pay_fild08` to 592 draw calls and 52 ms/frame). Rest poses and current-frame deltas are now cached per model, redundant `uModelMatrix` uploads are skipped for static batches, and only low-instance hero props (up to 8 copies, capped at 48 animated draw calls per map) animate while repeated trees and plants stay merged in static batches.

## v0.11.7 — 2026-12-19

- **Animated 3D Map Props.** Models with rotation or scale keyframes (RSM 1.x and 2.2/2.3) now animate smoothly on the GPU while keeping static parts merged in the main map batch.
- **Multi-Zone Water.** Newer maps with multiple water zones in their GND file now render every valid water level and type, sharing frame textures per water type.
- **Weather Atmosphere.** Added drifting desert sand and dust wisps for Morocc, Veins, and nearby fields (`moc_fild*`, `ve_fild*`, `ra_fild*`), plus ground-splash ripples on rain maps.
- **Priority Audio Voices & Bounded Cache.** Ambient sounds yield voice slots under load so player and combat sounds are never dropped, and decoded sound buffers now use an LRU cap of 128 entries to keep memory flat across long sessions.
- **Smoother Name Tags & Speech Bubbles.** Overhead name tags and hovered item labels now move with GPU-composited `translate3d`, and speech bubble elements are cached instead of queried every frame.
- **Smarter Ground-Skill Preview.** Aiming a ground skill now checks walkability, cast range, and line of sight, tinting the cursor cell and AoE preview red when blocked or out of range and gold when ready to cast.
- **Party Window Buff Pills.** Visible party members now show live compact pills for key Pre-Renewal support buffs (`BLS`, `AGI`, `ASM`, `KYR`, `GLO`, `MAG`, `IMP`, `ANG`) alongside ailments and Devotion.
- **Target Cycling & Touch Bar.** Added `cycleTarget()` to cycle the target ring across visible hostiles without attacking immediately, and added a **Next** button to the mobile touch bar.

## v0.11.6 — 2026-12-19

- **Faster Pathfinding and Smoother Rendering.** Long walks and bot routes now run roughly twice as fast with lower memory churn by using a typed-array binary heap and reading the map's walkability grid directly (`npm run benchmark:bots` drops 1,000-bot CPU from 3,812 ms to 2,047 ms and p95 path time from 2.41 ms to 1.31 ms on the test machine). The WebGL renderer cuts per-frame allocations in sprite, effect, and scene drawing and skips redundant texture binds.
- **Faster Web Serving and Bridge Relay.** The host caches static client files and map walkability grids (`/cells/`) in memory with gzip reuse and `ETag` (`304`) revalidation, and fixes a cache-size accounting drift when overwriting keys. The Go bridge reuses 32 KiB relay buffers across sessions and reserves a session slot only after dialing and the WebSocket handshake succeed. **Hosts without Go need this release's bridge.**
- **More Resilient Desktop App.** The desktop launcher now guards against unexpected main-process, worker, and renderer errors with a recovery card and inline game-window reload page instead of blank screens. It saves settings atomically, deduplicates Docker checks and restarts, adds navigation guards, aborts in-flight starts cleanly when closed, checks for updates every 6 hours on Windows and Linux too, keeps log scroll position when reading earlier lines, and avoids redundant tray rebuilds and log joins.
- **Admin Backups Don't Freeze the Admin Page.** Database backup and restore now stream asynchronously through Docker instead of blocking the admin server in memory with a 64 MB buffer cap.
- **Fixes and Maintenance.** Fixed a missing-semicolon bug in `server/bots.mjs` that threw when applying World Studio warps to bot navigation. Split the battleground tick and companion handlers out of `server/bots.mjs` into `server/bots/battle-tick.mjs` and `server/bots/companion.mjs`, expanded `// @ts-check` coverage from 7 to 16 modules, shared the bridge startup helper across integration tests, and added a contract check ensuring every client test file stays wired into `package.json`. Updated `engines.node` to `>=22.12.0` to match the README.

## v0.11.5 — 2026-12-18

Thank you, @onlynyans, for the level-up, arrival and ailment changes in this release. Each one was checked against footage of the original client and sent as its own small pull request, which made them a pleasure to review.

- **Level Ups as in the Original Client.** A base level-up plays the install's own angel animation instead of Bifrost's columns of light. No words float over a level-up any more: the job level-up animation has its own lettering, and the original writes nothing over the angel.
- **Arrivals and Departures Show.** A player who arrives by a warp, a teleport or signing in lands in a ring of blue light with the portal sound. Someone who walks out of sight fades out instead of vanishing in one frame. Travellers who use the Warper now leave in the teleport light, so others see them go; that one is Bifrost's own, since the game server's warp shows nothing.
- **Ailments Show the Original Client's Pictures.** Words such as "Stunned!" and "Cursed!" no longer appear over the head. While stun, sleep, curse or silence lasts, its picture stays over the head: a ring of stars, a "zZ", a pale reaper or a "..." bubble. Each plays its sound as it begins, and poison and blindness now have theirs too. The tags beside the name stay, as Bifrost's own.
- **Freeze and Stone Curse as in the Original Client.** Someone frozen stands in the install's ice over a deep blue body, and the ice breaks with its sound when the freeze ends. Stone Curse flashes once as it lands, turns the body mid grey while it sets, when the character can still walk, and nearly black once it hardens, with a sound as it lands and as it breaks. A cursed body turns a deep red. Stoned and frozen characters keep the pose they were in, held still, instead of crouching.
- **Bots Stop Dying and Warping Back in a Loop.** Bots that died on maps above their level came back to life beside the Prontera Warper and warped straight back to die again. Now a bot that dies twice on a map within ten minutes stays away from it for half an hour, hunts a few levels lower after a death, and goes exploring only with at least 10 potions. A bot that keeps trying to walk somewhere it cannot reach picks another goal, then flies out with a Butterfly Wing or a Fly Wing.
- **Bots Stop Shop Trips That Buy Nothing.** A bot goes shopping only when it has the zeny and the room to carry potions. Professors carry 100 Yellow Gemstones instead of 500, which left them no room for anything else, and bots store spare gems and Yggdrasil Leaves with the Kafra. Lighthalzen's Tool Dealer is off the bots' list, since they cannot reach it on foot from the town's Kafra. Resting bots sit on a free cell instead of on top of each other.
- **The Bifrost Mark Everywhere.** The mark from the login screen is now the desktop app's icon and tray icon, and the icon of the game's and the admin page's browser tabs and of a phone's home-screen shortcut.
- **Contributing.** Pull requests open with a checklist, the Discussions have a Q&A form, and CONTRIBUTING points to the forms.

## v0.11.4 — 2026-12-16

- **The Companion Window's Buff Button Works Again.** In v0.11.3, pressing **Buff** on a hired companion answered with an error and cast nothing; asking in chat worked. The button now asks for the common buffs on the whole party, as typing "buff" does. Every button in that window is now tested to mean the same as typing its word, so a change to how chat is read cannot break them again.

## v0.11.3 — 2026-12-16

- **Bots Cast the Buffs You Ask For.** "Buffs please" in party chat used to have the Priest cast Blessing on herself over and over while nobody else got anything. Now each buff goes round the party once, starting with whoever asked, and counts only once the server takes it. Name the buff you want (`agi?`, `kyrie pls`, `bragi`, `agi for all`), and anyone in the party may ask, not only the leader. Two casters share the work. A free bot nearby also answers players outside its party, in public chat or a whisper. A Bard or Dancer walks up and plays the song you name for a minute, and a bot that cannot cast something just now says so instead of promising.
- **`sit` and `stand` for Party Bots.** Bots told to sit take a seat and stay in it until told to stand or follow.
- **Sitting and Turning as in the Original Client.** A sitting character no longer stands up on screen under Kyrie Eleison, Magnificat, Angelus or Gloria, which left it unable to walk with nothing to say why. Click the ground while sitting, or Shift-click while standing, to turn on the spot: the head first, then the body.
- **Teleports Show.** Someone who teleports or signs out fades in the teleport light instead of vanishing.
- **The Party Window Sees Other Maps.** A party member's death, return and level-up show wherever they are.
- **Game Messages in English With Any Install.** Everyday messages such as "You cannot carry any more items because you are overweight" have Bifrost's own English, so a Renewal client's data no longer leaves 11 of them without text.
- **Bot Fixes.** A merchant setting up its shop stays until the shop is open, at most a dozen bots hunt for Myu's quest at a time, battleground Rogues and Stalkers use Back Stab only from behind, and a High Priest in a castle shields with Kyrie Eleison, since castles allow no Assumptio. Curly quotes, dashes and ellipses typed in chat arrive as plain ones instead of "?".
- **macOS Desktop App Says When to Update.** It cannot update itself until it is signed, and it never told you about a new release. Now a **Download** button at the top opens the release page when a newer Bifrost is out.

## v0.11.2 — 2026-12-16

- **A Failed Share Link No Longer Stops Bifrost (Desktop App).** When Cloudflare could not make a link, for example after too many links in a short time, the whole of Bifrost stopped and everyone in the game was signed out. Now only sharing turns off: the **Share with friends** switch goes off and says why, and the Play link keeps working. `npm start --share` still stops and says to start again, since its link is what friends were sent.
- **Plain Warnings at Step 4.** Warnings about text your install has not translated are now one line that ends in "Nothing to do." The item ids and the files a developer would change go only into `.bifrost/error.log`, so nothing tells a player to edit Bifrost's files.
- **`--check` Tries Step 4.** `./start.sh --check` (or `npm start -- --check`) now opens the game files and tries building the English text from them, so it no longer passes while every start stops at step 4.
- **Bug Reports With error.log.** The GitHub bug report form asks for `.bifrost/error.log` first. In the desktop app, **Report on GitHub** opens that form with the log already filled in, and a log too long for that is copied for you to paste. When a start fails, `npm start` names the form and the file.
- **Desktop App Installers in Every Release.** v0.11.1's installers were added a little after its release, because the step that uploads them failed. That step is fixed, and every change to Bifrost now builds the installers on Windows, Linux and macOS before a release, so a broken one shows early.
- **README.** It covers the desktop app, with a short walkthrough of its setup, the source zip, `error.log`, and how each kind of install updates.

## v0.11.1 — 2026-12-15

- **Bifrost Desktop App for Windows.** A one-click installer (`Bifrost-Setup-<version>.exe`) sets Bifrost up without Git, Node.js or a terminal. It checks Docker Desktop, WSL and virtualization and explains each problem with a button that fixes it, then waits for Docker. It finds your Ragnarok Online folder and downloads the game server with a progress bar. It shows the **Play** and **Friends** links with copy buttons and a **Share with friends** switch (a Cloudflare link through a bundled `cloudflared`, or the same Wi-Fi with a QR code), and it turns bot players, helper NPCs and battleground bots on or off. **Restart** and **Stop** sit beside Play, and Stop also ends a start halfway. It keeps running in the tray, stops the game server cleanly when you quit, and updates itself from GitHub Releases. macOS (dmg) and Linux (AppImage) builds come from the same release job. The installers are not code-signed yet, so Windows SmartScreen warns on the first run.
- **Starts No Longer Stop at Step 4 Over Missing English.** An install whose English item or quest table still holds untranslated lines stopped at **[4/5]**. Those items now get descriptions made from the game server's data, and those quests use its quest data. A server message without English text, or a stray piece of text that is not English, is also only reported now. Only a real setup problem, such as missing client files, still stops the start.
- **Error Log for Bug Reports.** Every start writes `.bifrost/error.log`. It lists Bifrost's version, your system, the steps reached, every warning and problem with the lines before it, and the error a start failed with. Invite links and tokens in it are hidden. When a start fails, `npm start` names the file, and the desktop app shows it with buttons to copy it, open its folder or report it on GitHub.
- **iRO Installs Build Their English Text.** The text tables now build from an iRO install. An item no longer shows the description of a different item that iRO gave the same number (Bronze Coin read as a "UGC Token"); it gets the one made from the game server's data.
- **The Invite Link, Plainly.** The terminal shows the Play and Friends links in a framed box, and `npm run invite` shows them again later. A start that gives no link says why: ports taken, the game server stopped, or still starting. `docker compose up` alone starts only the game server, and its log now says how to start Bifrost. The README has a step-by-step Quick start and a Troubleshooting section.
- **Hosts Without Go Need This Release.** The bridge can now route a game port to another local port, which lets a second Bifrost run beside another one. Hosts without Go take the bridge from the release that matches their `host/` source, so they need this release's bridge to start.
- **Same-Wi-Fi Links Skip Virtual Network Cards.** `--share lan` puts virtual machines' network cards (VirtualBox, Hyper-V, VMware) after the computer's real one, so the Friends link and QR code use the address phones can reach.

## v0.11.0 — 2026-12-14

- **Custom costumes and Wardrobe.** Hosts can publish layered PNG outfits in **Admin → Costumes**. Players can preview eight directions and wear or remove a look in **Field Journal → Wardrobe**. A full outfit replaces job clothing while keeping the character’s hair, equipment, stats and combat actions. The editor previews movement, attacks and casting.
- **MVP health bars.** A wider gold frame, MVP badge and pointer identify a boss in a crowd, even before the first hit. The top boss bar and regular monster bars keep their familiar appearance.
- **Bifrost Hall.** Visit Prontera at **161,185** for guild storage, recruitment notices, crafting commissions and regional treasure hunts. Level 90+ parties can practice against Thanatos or Satan Morocc in private encounters with no drops.
- **Bot parties and progression.** Independent bot players can form leveling parties, share EXP and choose dungeon runs with a tank and healer. Additional Knights and Assassins beyond the initial roster start as Novices, change jobs and work toward rebirth. Existing characters keep their progress.
- **Markets and Zeny.** Automatic startup refills are now **off by default**. Hosts keep their saved settings. When the market is enabled, bot players compare prices, buy upgrades and materials, sell loot and use the workshop.
- **Guild campaigns.** Guild size, past captures and rivalries influence alliances and castle choices. Bot guilds can rally together or split their forces during scheduled and practice wars. Follow their decisions in the Chronicle.
- **Host tools.** Run `npm run benchmark:bots --silent` to measure 100, 500 and 1,000 bot players. The new `npm run test:world` integration suite includes an autonomous castle siege.

## v0.10.3 — 2026-12-14

- **Garments and Headgear Stack as in the Original Client.** A garment now sits over or under the body frame by frame, by the job, sex, facing and step the original client's own tables list: a Novice wears it over the back in more facings than a Knight, and a walking Knight's wings switch sides partway through a step. Headgear stacks by the client's per-item layer priority instead of a fixed middle, upper, lower order, so long wigs sit under hats, pipes and ear pieces over lower headgear, pets and props at the feet in front of the garment, and backdrops behind the character. The game world, the character screen and equipment portraits all follow it. Hosts rebuild their text tables once on the next start; an install without these tables keeps the old order.

## v0.10.2 — 2026-12-13

- **Bot Zeny Refill.** Bot players spend Zeny on potions, wings, arrows and gemstones and earn little back, so their purses only shrank. Each time the bots start, a signed-out bot with less than the 5,000,000 Zeny it was set up with gets it back; a bot with more keeps it, and bots already signed in are left alone. This is Bifrost's own addition, on by default: hosts can turn it off with the new **Bot zeny** card in the Admin page, which applies at the bots' next start without restarting the game server.

## v0.10.1 — 2026-12-12

- **Skill Hit Sounds.** Physical skills such as Bash, Mammonite, Back Stab, Sonic Blow, Double Strafe and Holy Cross now land with your weapon's hit sound on top of their own sound, as in the original client. Multi-hit attacks, including Sonic Blow and Double Attack, play it once for each hit. Spells keep only their own sound. Hosts rebuild their text tables on the next start.
- **Bot Guild Emblems.** Each of Bifrost's four bot guilds now has its own emblem: an owl for Amber Owls, a snowflake for Frost Hounds, a sun for Sunlit Vale and a crown for Winter Court. Its bot leader sets it once, and its members show it beside their guild name. A guild that already has an emblem keeps it.
- **Guilds in the Field Journal and Admin Page.** Companion cards show each bot's guild, in gold for a bot guild and in blue for a player's guild it joined. Filter companions by guild, or find them by guild name. The admin page's Guilds table tags the guilds that bots lead.

## v0.10.0 — 2026-12-12

- **Bot Guilds and Guild Wars.** With at least 24 world bots, Bifrost nominates three bot founders, and a fourth at 48. They found guilds, earn Official Guild Approval and recruit up to ten bots each, leaving at least half the roster free and player guilds, parties and companions alone. Bot guilds form alliances and rivalries, and during scheduled or practice wars their leaders send members to defend their own or allied castles, challenge rivals or take an empty castle, then call them back when the war ends. Follow their decisions in the Chronicle. Bot guilds never start or extend a war.
- **Moscovia, Brasilis and Abyss Lake Adventures.** World bots now choose among nine adventures, favoring unfinished quests, nearby places and ones they visited less. In Moscovia they sail both crossings, fight off monsters on deck and finish the Gusli quest. They also solve the Brasilis museum mystery and collect dragon parts for the Abyss Lake column. The game server now loads the Pre-Renewal Brasilis scripts; hosts get the new game server on their next start.
- **Bots Earn Their Gear.** New world bots start with +3 body armor and an empty card slot (town buffers excepted). Independent bots hunt where their upgrades, cards and Elunium actually drop, identify and equip new gear, socket cards and pay Hollgrehenn for guaranteed refines up to +4. A recruited bot's gear stays under your control, and moving a bot to a new home keeps its equipment and Zeny.
- **Smarter Supplies, Recovery and Elements.** Bots check their class supplies before heading out and buy arrows, gemstones and ingredients at shop prices, keeping under 45% weight. After a defeat they heal nearby allies first; Priests rescue other healers first, split resurrections and take turns with Tokens of Siegfried in instances. Archers and casters pick arrows and spells from the host's monster elements, and Sages and Professors split interrupts on boss casts.
- **Whitesmith, Stalker, Clown and Gypsy Bots.** World and battleground bots now cover 26 jobs. Whitesmiths use Meltdown, Stalkers use Reject Sword and Full Strip, and Clowns and Gypsies shoot Arrow Vulcan between songs. A saved roster of 26 or more rotates missing jobs in once, keeping companions and saving the characters it sets aside.
- **Original Artwork in More Windows.** The Field Journal, death recap, party, guild, equipment and quest windows use the host's job figures, skill, item and menu art.
- **Faster Bot Travel.** Bots skip destinations they cannot reach instead of searching for them again, plan long walks faster, and resting companions heal and revive their party before sitting down.
- **Fixes.** War of Emperium and blue announcements no longer show rAthena's "ssss" and "blue" markers in chat, and blue announcements stay blue. Rogue and Stalker bots step behind their target before Back Stab, which rAthena only accepts from behind. Bot merchants keep their Pushcart and open their shops with Vending instead of Discount. Thanks to onlynyans for these three fixes.

## v0.9.9 — 2026-12-11

- **Sign-in and registration.** Bifrost's account screens have a new illustrated backdrop, larger fields and a Show button for each password. Remember username saves the account name on this device. The Original skin still uses the host's title art and windows when available.
- **Character selection.** Select a character to play. Open **Manage characters** to request, cancel or confirm a deletion. These controls now sit outside the play buttons.
- **Night interface.** The character panel shows base and job levels alongside experience percentages. Chat tabs and controls stay readable over bright terrain. On small screens, the menu starts closed unless you saved a preference, and the hotbar leaves more room for chat and the minimap.

## v0.9.8 — 2026-12-10

- **Card Drop Announcements With Card Links.** When a player or bot gets a card from a monster (picked up, looted automatically, or given as an MVP prize), everyone online sees "Name got [Card] from Monster" in the All and System chat tabs. The card's name is a link that opens a small window with its art, name and description; it closes with Esc, a click outside or its close button, and works on phones. rAthena's `DropAnnounce` flag is turned on for every card when the game image is built, and the finder is named in full. This is Bifrost's addition: the original game announced no card drops.
- **Bloody Branches From Old Purple Boxes.** rAthena's Pre-Renewal data gives players no regular way to earn a Bloody Branch, so the Old Purple Box, which MVPs drop 20 to 55% of the time, now holds one 1 time in 20 (the odds of Gio's purple box in the Veins quest). The box keeps all of its other items.
- **Mail Button.** The menu has a Mail button for the mailbox, which before opened only with `/mail`.
- **Companions Come Back Before Resting.** A player's companion bot rests only on its owner's map. After a death it used to rest to 90% at its save point before heading back, which kept a High Priest sitting in Alberta for minutes while its party fought on Comodo's field.

## v0.9.7 — 2026-12-10

- **Players Can Sign In Beside 1,000 Bots.** rAthena was built to take at most 1,024 connections per server (its `MAXCONN`, which `--enable-epoll` does not raise), so a thousand bot players filled the map server: every later sign-in, a player's or a bot's, ended in "Timed out connecting to the map server." while the server spun at full CPU on the refused connections. rAthena is now built with `--with-maxconn=16384`, and `compose.yml` gives the game container a matching open-file limit. Hosts get the new game server on their next start.
- **Companion Bots Work Again.** A player's companion bot failed with "this.keepIds is not iterable" each time it looked for an errand, so it never went to town to sell, store or restock; it now reads its kept items only after they are set.
- **A Failed Start Shows Its Reason.** When the host failed to start after opening the game archives (an untranslated item table, a busy `--port`), Node 26 printed a FileHandle crash over the real error. The launcher now closes the archives itself first.

## v0.9.6 — 2026-12-09

- **Classic Hocus Pocus Kit & Tank Bait Luring.** Equipped world Professors with Mistress Card (`4132`, cuts `SA_ABRACADABRA` cost from 2 → 1 Yellow Gemstone), Gym Pass Enlarge Weight Limit (`ALL_INCCARRY` Lv 10), and 500 Yellow Gemstones (<50% weight) with fast ~1.2s Bragi casting (`maxCasts: 400`). Tanks in Hocus Pocus parties now scout, Provoke, and lure live normal mobs back to the Professor while holding them alive (with DPS holding fire and Bards/Dancers sustaining Bragi/Service For You) until `SA_CLASSCHANGE` or `SA_SUMMONMONSTER` spawns an MVP.

## v0.9.5 — 2026-12-09

- **Hocus Pocus & Bloody/Dead Branch Execution Fix.** Fixed `ZC_AUTORUN_SKILL` (`0x0147`) handling so `SA_ABRACADABRA` now executes rolled Enemy (`SA_CLASSCHANGE` morphing field mobs into MVPs) and Ground (`SA_SUMMONMONSTER`, AoE) skills instead of dropping them, fixed the passive-mob engagement deadlock that stalled Hocus Pocus and Branch squads when passive mobs lingered 13–18 cells away, and increased world Professor Yellow Gemstones to 60 for longer sessions.
- **Healer & Buffer in Every Town.** Added walkable, collision-free `Healer & Buffer` duplicates beside every town's Warper across all 23 Pre-Renewal cities, controlled live by the Admin UI's `Healer & Buffer` switch (`bifrost_npc_control.txt`).

## v0.9.4 — 2026-12-09

- **Up to 1,000 Live Bots & Epoll Scaling.** Raised the world bot limit from 500 to 1,000 (`npm start -- --bots 1000` / `npm run bots -- --count 1000`) with 1,050 unique player names disjoint from battleground rosters, shared per-map walkability grids, human-presence adaptive tick scaling (1.0× speed around players and active events, calmer cadence on empty background maps), staggered login waves, periodic timed-map pruning, offscreen-culled/dirty-checked client actor tags, and `--enable-epoll` in `rathena/Dockerfile` so `map-server` scales smoothly past `select()`'s 1,024 file-descriptor ceiling.
- **Full Native Pre-Renewal Quests & Bot Story Runs.** Audited and fixed all repeatable hunting quests and native story/dungeon-access quests (including routing Lighthalzen Uptown → Slums through `Guard#lhz01`, Teddy Bear Rusty Screw farming in `ein_dun02`, official dungeon transit NPCs, and NPC text/numeric input prompts). Bots now autonomously complete 7 full native quests: Bio Lab / Regenschirm Cube Room (maze + 17-step keypad puzzle), Prontera Culvert, Turtle Island, Ayothaya Ancient Shrine, Amatsu Dungeon Permit, Moscovia Moving Island, and Mr. Smile.
- **Pro-Grade Bio Lab 3 (`lhz_dun03`) Expeditions.** Added autonomous Bio Lab 3 party squads (`lhz_dun5-1` level-gated) with strict non-overlapping Safety Wall vs Pneuma ground tracking, Spell Breaker, Spider Web, Dispell, Assumptio, Devotion, Defender, Bragi, element-matched Sniper arrows (Immaterial vs Kathryne, Fire vs Howard), Ghost-3 Kathryne hold-fire for High Wizard and Champion, and clean camp rotation/retreat discipline.
- **Distributed City Exploration & Authentic Hunting.** Replaced central-fountain clumping with verified walkable, connected multi-district exploration across all 22 cities (12 districts across Prontera, 3–6 per other city), anti-clumping cell repulsion for wanderers/sitters/buffers/vending stalls, inter-city sightseeing, Fly Wing farming when a sector runs dry, and card-priority looting.
- **Organized Hocus Pocus & Bloody/Dead Branch Parties.** Bots now organize full Hocus Pocus (`SA_ABRACADABRA`) parties (Professor/Sage + Bard + Dancer + High Priest + Tank + DPS) and disciplined one-at-a-time Bloody Branch / Dead Branch parties on 10 verified open non-`nobranch` fields, pausing rolls during summoned boss fights and reporting events to the Field Journal Chronicle.
- **Zero-Build Typecheck, Contract Tests & Fail-Loud Crash Logs.** Added `npm run typecheck` (`tsc --noEmit` with `// @ts-check` + `server/bots/types.d.ts`), real decoded packet + `skill_db.yml` contract tests (`server/test/contracts.test.mjs`), crash logging to `.bifrost/bots-error.log`, and a live `map-server` FD-limit preflight check.

## v0.9.3 — 2026-12-09

- **Costume Equipment Tab (`Alt+Q`).** Added a **Gear / Costume** tab switcher to the Equipment window with all four Pre-Renewal Costume slots (Costume Upper, Middle, Lower, Garment), live worn-costume count badge, reliable `wearLocation()` fallback for freshly withdrawn/traded/bought gear, and costume display when inspecting other players.
- **Field Journal, Atlas & Chronicle Polish.** Added tab icons across Companions, Atlas, and Chronicle; upgraded Atlas rows and Details with color-coded category badges (real RO item icons, NPC, Monster, Map), compass navigation buttons, and drop/spawn chips; upgraded Chronicle cards with event-type badges, map pins, and timestamps.
- **Guild Creation & Quest Log Polish.** Added an Emperium (ID 714) bag-status card with real item icon, golden guild crest hero, and tab icons in the Guild window; upgraded Quest Log cards with timed/hunt/story crests, status pills, sword-badged kill progress bars, and action button icons.
- **Soul Exhale & Energy Coat Visuals.** Replaced Soul Exhale's mismatched effect with a dedicated cyan-white SP spirit transfer stream and rising halo (`soul_change`), and added Energy Coat's classic dark character tint while `EFST_ENERGYCOAT` is active alongside its `energycoat.str` cast burst.

## v0.9.2 — 2026-12-09

- **Death Recap Window Redesign.** Replaced the plain monochrome text table with a full RPG Death Recap: crimson Fatal Blow banner with the real RO skill icon, skull crest and MVP/CRIT tags, a 2×2 combat summary card grid (Fight duration, Damage Taken + DPS, Damage Dealt + % HP, Best Hit with its real RO skill icon), a full-width incoming-hit timeline with real skill icons and proportional damage heat-bars, and Token of Siegfried / Butterfly Wing icons on the action buttons.
- **Party Window Overhaul.** Replaced the three stacked option boxes with a compact 3-chip toggle bar (EXP, Loot, Split with icons and active gold highlight), added framed role-colored `20×20` Class Crests, same-map presence highlights, live HP% / skull `DEAD` badges, thicker glossy HP/SP bars, and a side-by-side Party Booking + Leave footer.

## v0.9.1 — 2026-12-09

- **Night (Dark) UI Redesign.** Refreshed the Night theme with an Obsidian & Warm Brass/Gold palette: frosted translucent panels with active-window focus glow, taller unclipped `12px` HP/SP gauges, recessed item sockets with top-left `+refine` badges and violet slotted-card pips, a vertical Inventory category rail, a dark Equipment paper-doll pedestal, a compact Status card, a translucent `184×184` minimap, `32×32` dark-glass buff tiles, auto-fading bottom-left chat, and compact Party rows with role-colored SVG class emblems.
- **Classic (Pre-Renewal) Theme Option.** Added a dedicated **Classic (Pre-Renewal)** theme alongside Night and Original (Renewal UI): preserves Basic Information (`basewin_bg3.bmp` + collapsible icon dock) while styling every other window 1:1 to classic Pre-Renewal layouts — `280×29` `shortcut_bg.bmp` hotkey bar, `280px` 7-column `itemwin_mid.bmp` Inventory/Storage/Cart, `280px` scrollable Skill Tree list, `280×130` `equipwin_bg.bmp` Equipment, `280×103` `statwin_bg.bmp` Status, borderless translucent `128×128` minimap, `32×32` icon-only buff tiles, bottom-left `600px` chat over `dialog_bg.bmp`, and compact `280px` Party/Options/Chat Room windows with RO scrollbars.
- **Pixel-Exact Original GRF Alignment & Cursors.** Fixed `cursors.act` action/frame mapping (`talk` bubble, open-hand `pickup`, aspect-scaled `aim` reticle), aligned `statwin_bg.bmp` (with `arw_right.bmp` raise arrows), `equipwin_bg2.bmp`, `shortcut_bg.bmp`, and full `600×24` `dialog_bg.bmp` chat input boxes to their exact bitmap coordinates.
- **Classic Status Effect Icons (Assumptio, Weight Over 50/90, EDP & more).** Mapped classic Pre-Renewal status icons whose `.tga` filenames differ from the skill table (`EFST_ASSUMPTIO`, `EFST_WEIGHTOVER50`/`90`, `EFST_EDP`, `EFST_OVERTHRUSTMAX`, `EFST_DOUBLECASTING`, `EFST_PRESERVE`, ASPD potions, stat foods, Soul Linker / Star Gladiator / Ninja / Gunslinger buffs, and more). Hosts rebuild their locale tables automatically on next start.
- **Character Deletion Confirmation & Card Cleanup.** Positioned the character deletion button cleanly inside character cards on the Night select screen and added a confirmation prompt before reserving deletion.
- **Host Port Collision Fix.** Prevented a second Bifrost host started alongside an existing one from assigning the same fallback port to both the game bridge and the admin page.

## v0.9.0 — 2026-12-08

- **Buying Stores & Universal Catalog.** Open a Buying Store from your bag with a Zeny budget and overhead sign, sell into other players' Buying Stores, and search Vending and Buying Stores across the map with Universal Catalog Silver/Gold (with minimap pin marking).
- **Cash Shops, NPC Market Shops & Auction House.** Added support for NPC Cash Shops, the tabbed Main Cash Shop (`/cashshop`), stock-limited NPC Market Shops, and the Auction House (browse, bid, buy now, list item, and manage active listings when enabled on the host).
- **Character Deletion.** Reserve, confirm (with birthdate), or cancel character deletion right from the character select screen, with live deletion countdown badges.
- **Party Options, Leader Transfer & Duels.** Party leaders can toggle EXP Even Share, Item Pickup, and Item Split directly in the Party window and pass leadership via right-click. Added `/duel`, `/duelinvite`, `/accept`, `/reject`, and `/duelleave` (with duel commands granted to players when player commands are enabled).
- **Storage ↔ Cart Transfer & Guild Storage Log.** Drag items directly between your pushcart and Kafra/Guild Storage, and view the Guild Storage transaction history inside the Storage window.
- **Map Weather Effects.** Classic ambient weather in WebGL 2 — snow in Lutie and Ice Dungeon, sakura petals in Amatsu and Gonryun, autumn leaves in Payon and Louyang, rain in Niflheim, Umbala and Comodo, and drifting clouds in Yuno, Einbroch, Lighthalzen and Hugel — toggleable in Options or with `/weather`.
- **Original GRF Cursors & Loading Screens.** In the Original look, Bifrost now extracts `data/sprite/cursors.act` + `.spr` for world pointers and displays the install's `loading00.jpg`–`loading08.jpg` artwork during map transitions.
- **Polish & Windows test fix.** Players show left/right head turns while standing or sitting, adoption prompts remind about Wedding Rings, window-capture screenshots fall back cleanly to the game view, and `quest-markers.test.mjs` runs cleanly on Windows.

## v0.8.0 — 2026-12-07

- **World Map.** `Alt+N` or the Map button in the dock opens the world map from your install, with every town, field and dungeon marked, their monster levels, and the map you are on highlighted.
- **Monk combos.** While a combo window is open, the skills that may follow glow on the skill bar. A follower pressed a little early is sent when the window opens, so Chain Combo, Combo Finish and the rest of the chain land as they do in the original client.
- **Battle mode.** `/bm` (or `/battlemode`) lets Q to O use skill bar row 3 and A to L row 4. Keys you bound to something else keep their meaning.
- **Inventory favorites.** Move an item to the Favorites tab from its menu, and back again. The server keeps the choice.
- **Screenshots.** Print Screen saves a picture of the game. Shift+Print Screen saves one with the windows; the browser asks first which tab to capture.
- **Emotes and notices.** `/bangbang`, `/bingbing` and `/doridori` work. The game tells you when a map refuses a teleport, when your equipment is damaged, when an MVP gives no item, and when you are divorced. Gospel messages are shown.
- **Fights and ceremonies.** Blade Stop holds both fighters in place, weddings show their effect, job and look changes show at once, and a PvP map shows your place at the top of the screen.
- Hosts rebuild their text tables on the next start.

## v0.7.1 — 2026-12-06

- **Merchant carts are drawn.** A merchant's cart follows one cell behind the character, its wheels turn as it walks, and it shows the cart picked with Change Cart, including the Baby and Super Novice carts.
- **Rankings.** `/blacksmith`, `/alchemist`, `/taekwon` and `/pk` open a Ranking window with each character's name and points, and fame you gain is told in chat. rAthena keeps no PK ranking, so that list stays empty.
- **Script sounds.** NPC scripts that play a sound effect are heard.
- **Mutes.** A muted player is told who muted them and for how long, and cannot chat or use @commands until it ends. Other players see a muted mark on their name.
- **Adoption.** A married player of level 70 or more can adopt a party member from the player menu; the other player is asked to accept or decline.
- **Pet accessories.** Pets wear the accessory they were given. Hosts rebuild their text tables on the next start.

## v0.7.0 — 2026-12-06

- **Pets.** Tame monsters, pick an egg from the Pet Incubator, and look after your pet in the pet window (`Alt+J`): feed it, watch it perform, give it an accessory, or return it to its egg.
- **Mercenaries.** Hire one with a Mercenary Scroll and manage it in the mercenary window (`Alt+Y`). The window shows contract time, loyalty and skills, and lets you set how it behaves, which skills it casts on its own, and whether it follows, attacks or is dismissed.
- **Fog.** Maps show the fog from your install's fog table, fading in between its near and far distances. `/fog` shows or hides it.
- **Skills that ask you to choose.** Sage's Auto Spell, Weapon Refine (with its result message), Weapon Repair, Change Cart, and the Star Gladiator's Feeling and Hatred now open their lists and messages.
- **Smoother ground.** Terrain tiles blend their corner colours as the original client does.
- **Fix.** Mercenary skill names show spaces instead of underscores. Hosts rebuild their text tables on the next start.

## v0.6.0 — 2026-12-06

- **Bots hunt MVPs on their own.** About ten minutes after the host starts, and then every 45 to 90 minutes, a free bot of level 90 or more gathers four to seven bots of level 85 or more around it (one of them a healer) and leads them after an MVP not far off that nobody hunted in the last two hours. The squad only picks an MVP it can take, judged by each member's level, gear and job: five level 85 bots go for Eddga or Dracula, six level 90 Transcendent ones can take Baphomet, and no squad of eight goes for Kiel D-01, Gloom Under Night or Valkyrie Randgris. Turn them off with **Bot MVP hunts** in the admin panel (applies at once, without a restart).
- **MVP squads find and fight their MVP.** A squad travels by portals, Kafras and ships, gathers on the MVP's map, sweeps it stop by stop (room by room through a map's own warps, such as the Prontera maze and the Geffen Tower) and closes in on where the MVP was last seen. A member stuck maps behind no longer holds up the sweep.
- **Bots cast and move as rAthena allows.** Bots no longer walk while casting or sitting, which the server refuses silently: High Wizards stopped losing walks mid-spell, and a bot that sat down to rest stands up before it follows its party. They wait out each skill's after-cast delay, hold still in their own Gravitation Field, cast only from within range and line of sight, and take no action while stone cursed, frozen, stunned or asleep. Long walks across the biggest fields (Geffen and Payon fields) plan correctly.
- **MVP hunt test runs for hosts.** `node scripts/mvp-hunt.mjs` sends a ten-bot squad after Pre-Renewal MVPs and records each run to `recordings/telemetry/`; `node scripts/mvp-report.mjs` writes a report of each hunt with its phases, damage shares and any defects found.

## v0.5.1 — 2026-12-05

- **Companions roster overhaul & filters.** Redesigned Field Journal companion cards with framed bust portraits (head, headgear and shoulders), SVG class emblems, live HP/SP bars and equipped gear strips with refine badges; added job dropdown, min/max level range, level/name sorting, role chips, match counter and one-click Clear.
- **Full Warper dungeon & hub following.** Expanded bot Warper routing to cover all Pre-Renewal dungeons, guild dungeons, fields and town Warper hubs (including Amatsu Dungeon, Bio Labs, Cursed Abbey, Thor Volcano, Rachel Sanctuary, Kiel, Juperos, Odin Temple, Thanatos Tower and Glast Heim), letting followers walk or Butterfly Wing to a town Warper when enabled while respecting Towns-Only mode.
- **Dungeon & MVP-hunt bot stall fixes.** Added same-map leader catch-up priority so followers do not stall on corridor trash mobs, fixed Bard/Dancer song lock via Adaptation to Circumstances (`BD_ADAPTATION`), used exact rAthena corner walk timing with hitlock extension and automatic desync recovery when a move is silently refused, added line-of-sight wall checks to ranged/caster/support combat AI, and removed the 45-cell cap on resurrecting a dead party leader on the same map.
- **HUD & Admin polish.** Fixed Session EXP/hr text overlapping Weight on the Night Basic Information HUD (and kept the Original skin bitmap uncluttered with hover tooltips), and added an in-panel GitHub update check (`/api/update`) in the Admin dashboard.

## v0.5.0 — 2026-12-04

- **Mobile playability & PWA support.** Added a collapsible chat bar with unread badges (freeing ~140px of vertical play area on phones), a coarse-pointer Touch Quick-Action Pad (`Atk` nearest/cycle, `Loot` nearest with drop badge, `Sit/Stand`, `Cam` reset, and `Full` screen toggle), double-tap quick-cast on skills, finger-friendly touch hitboxes (+14px on monsters, drops and traps), single-tap inventory action menus on touch, safe-area inset padding, suppressed stuck touch hover tooltips, and a standalone `manifest.webmanifest`.
- **Click Party member to cast & Hotbar skill-level menu.** Clicking or tapping a teammate's row in the Party window (`Alt+Z`) now targets them for aimed skills (Heal, Blessing, Resurrection, Devotion, Soul Change, etc.), and right-clicking/long-pressing a multi-level skill slot on the hotbar opens a cast-level picker (`Max`, `Lv.N-1..1`, `Clear slot`) so lower-level casting works without a mouse wheel.
- **Equipment Swap Sets.** Save up to three worn gear loadouts per character directly in the Equipment window footer and swap between them with one click.
- **Session EXP/hr & classic slash toggles.** Added live Base/Job EXP/hr and next-level ETA tracking on the Basic Information EXP bars (`/exp`, `/exp reset`), plus classic `/bgm`, `/sound`, `/effect`, and `/ns` (`/noshift`) chat commands.
- **Live Convex Mirror tracking & Minimap hover labels.** Fixed `0x0293` (`ZC_BOSS_INFO`) packet status codes so Convex Mirror tracks MVP movement and teleports live with minimap coordinates, clears stale marks when the boss dies or the effect ends, shows warp/party/guild/companion/MVP hover labels on the minimap, and pins active Field Journal companions on the same map.
- **Phone Invite QR in Admin.** Added a **Phone QR** button in the admin panel (`/api/invite`) displaying a scannable SVG QR code and copyable link so friends can join on mobile in seconds.

## v0.4.0 — 2026-12-03

- **Homunculus window (`Alt+R`) with built-in AI.** View HP, SP, EXP, Hunger, Intimacy, stats and skill icons, feed, follow, rename, release, right-click monsters to attack, and configure Aggressive/Defensive/Passive behavior, automatic feeding at ≤25% hunger, and per-skill auto-casting without editing Lua files.
- **Crafting, View Equipment and Monster Sense.** Rich crafting modal for Arrow Crafting, Blacksmith forging and Alchemist pharmacy with item icons, bag counts and batch Craft ×5; right-click players to inspect worn gear (`/eq` toggle supported); color-coded 9-element Monster Info window for Wizard Sense.
- **Battleground visuals and PvP clarity.** Added missing Pre-Renewal skill and special-effect visuals (Meteor Storm, EDP, True Sight, Body Relocation, Spiral Pierce, Sharp Shooting, Shield Chain, Pneuma, Cloaking, ailment effects and cleaner Grand Cross), added an Effects Clarity setting (`Full`, `Clean PvP`, `Minimal`) with ally/enemy AoE cast tinting, and added live ailment pills on the Party window and Battleground team strip.
- **Smarter battleground bot players.** Bots unstack instead of clumping on one cell, escape enemy AoEs before retreating, kite instead of freezing while injured, flank around ground hazards, and use expanded class playbooks (Pneuma, Lex Divina, Wall of Fog, Frost Diver, Magic Crasher, Bash, Shield Charge, Palm Push Strike).
- **Host admin and optional LLM bot chat.** Added live-applied optional Ollama / OpenAI-compatible LLM chat for bots (with test button and automatic scripted fallback), a player `@` commands switch, and one-click database backup restore in the admin page.
- **Fixes.** Restored Field Journal titles, tabs, buttons and icons (fixing the duplicate `world` string table, missing `bt_navigation.bmp` dock icon and double-prefixed Atlas item icons), and added 2D sprite fallbacks for `.gr2` entities so Flavius Camp Guardians, Castle Guardians, Thor Volcano Guardians, Emperiums and Treasure Chests are visible and targetable.

## v0.3.0 — 2026-12-03

- Add the Field Journal: character-owned companions, favorites, off-duty/call-back controls, skill selection, combat duties, resting/healing thresholds, and real inventory trades.
- Add server-derived atlas search, monster drops, item details, portal navigation and a chronicle of observed bot quest activity.
- Add World Studio in the local admin page: original terrain/map generation, NPC dialogue and native collection quests, shops, monsters, warps, and portable validated content packs.
- Add optional bot vending and customer activity using actual inventory and Zeny, plus native hiring fees with recoverable receipts.
- Give bots persistent temperaments, aspirations, relationships and memories, slower idle town planning, and leader-only command authorization.

## v0.2.3 — 2026-12-02

- Back up UI preferences per game account on the host and restore them across temporary Cloudflare hostnames, including keys, sound, display, macros and layouts.
- Wait for every unique queued player to accept battleground entry, cancel group applications together, prevent repeated Join requests, and distinguish a full team from admission already in progress.

## v0.2.2 — 2026-12-02

- **Faster guest loading.** Compress map and sprite downloads, retry temporary tunnel failures, and allow failed graphics to load again.
- **Reliable NPC conversations.** Preserve hidden menu slots so a destination does not select Goodbye, finish approaching an NPC before talking, and prevent duplicate cancellation and repeated-key answers.
- **Walking and quests.** Keep walking stride consistent across skipped frames. Display native, character-specific quest indicators, with offers and turn-ins added to 21 hunting and story NPCs.
- **Party battleground queues and spectating.** Queue a party together, let idle bot fillers make room before a match, and avoid resetting existing entrants' timers. Keep spectator cameras alive until the viewer disconnects and leave Watch available at every level.
- **Travel and bot activity.** Add return Warpers throughout the 23 supported towns in towns-only mode, correct Pre-Renewal Izlude placement, and let followers use the Warper to reach Abyss Lake 3. Field bots keep hunting away from home, solo priests can fight, and loot waits for server confirmation.
- **More independent battleground bots.** Vary targeting and patience, and let bots advance when a melee teammate stays still.
- **Native story chapters for world bots.** Add Fishbone's Jellopy favor and Moscovia's introduction and ship repairs using real dialogue, drops and saved progress. The laboratory puzzle and ship minigame are not automated.

## v0.2.1 — 2026-12-01

- **Guild orders for bot players.** Send `siege`, `defend`, `rally`, `retreat` or `cancel` in guild chat, optionally addressed to one bot. Bots navigate the castle's room warps and retain their orders after respawning.
- **Reliable guild joining.** Bots request confirmed guild information after accepting an invitation, so they can fight for a new guild immediately.
- **Live siege regression.** `npm run test:siege` tests invitations, castle entry, interior navigation, rival combat, castle capture and guild orders with isolated accounts and cleanup after failures.

## v0.2.0 — 2026-12-01

- **Play on a phone.** Held upright or sideways, the windows and hotbar fit the screen; a held finger is a right click, a drag turns the camera and a pinch zooms.
- **More of the original look.** In **Original**, the login, character select and Make Character screens are the game's own windows over the install's title art, the Skill Tree is framed like the game's list with its Lv UP buttons, and an interface skin from the install's `skin` folder can be picked in Options.
- **Any Ragnarok install.** Bifrost reads every GRF the original client does (versions 0x101 to 0x103, 0x200 and 0x300, archives signed by GRF Editor, DES-encrypted and stored entries, UTF-8 file names) and takes the archives in `DATA.INI` order, with commented-out lines, subfolders and `.gpf` patches. Without a readable `DATA.INI` it reads every GRF in the folder, smallest first.
- **Bots that look their own.** Every bot wears its own mix of costume headgear over its build's real gear, so a crowd in Prontera or the battleground lobby never repeats a look.
- **Help for new players.** Rested EXP and a Where to Level guide, both off until the host turns them on in the admin page.
- **More skill effects.** Taekwon, Soul Linker, Gunslinger and Ninja skills show their own effects, and thrown items fly to their target.
- **A welcome.** Players are greeted with Bifrost's welcome and where to report bugs, unless the host wrote a message of the day.
- **Fixes.** A computer with no prebuilt bridge is never handed another platform's binary, and text typed into the Original look's login boxes stays inside the drawn field.

## v0.1.0 — 2026-11-30

The first tagged release.

- **Play in the browser.** Bifrost's own WebGL 2 client draws Pre-Renewal Ragnarok Online from the host's own `data.grf`, with English text throughout. Players need only the invite link.
- **Two looks.** Dark windows by default, or **Original**, which draws the windows, Basic Information and hotkey bar from the game's own interface pictures, laid out like the original client.
- **Play together.** Parties, guilds with emblems and guild chat, a friends list, trading, a Quest Log that counts hunts as they happen, and server-wide chat channels.
- **Battlegrounds.** KVM, Tierra Gorge and Flavius, queued from anywhere in the Battlegrounds window.
- **Bot players.** Up to 500 scripted players across the towns, fields and dungeons; invite them to a party and they follow, fight, heal and answer party chat. A roster of 48 battleground bots fills the queues so a single player can start a match.
- **Hosting.** `./start.sh` (or `start.cmd`) checks the computer, downloads the prebuilt game server and, new in this release, the prebuilt bridge, so a host no longer needs Go. `--share` opens a link for friends, and the admin page sets rates, helper NPCs and accounts.
