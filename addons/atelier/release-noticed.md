# Being noticed

Marker: `Being noticed`

**Status:** on branch `claude/being-noticed-7a9ec7`, cut from `mine` at 69e45b64. Phase 2f of spec 02 (on `atelier-docs`, the note "Being noticed against v0.11.4 (2026-12-17)"). Not merged or released. The host approved the two voice sets on 2026-12-18 ("Both, approved"): those cards play wherever Being noticed is on. The first any-voice cards of 2f and 2g and the retired cards are still unreviewed, and play only where "Play answers that nobody has checked yet" is on.

Tried in the test world on 2026-12-17, at 60 and 1,000 bots, with a test character in Prontera: switched off, no bot carried a listener (0 of 1,000) and a level up reached nothing; switched on, 10 to 28 bots near the character carried one. A level up, Novice to Swordman and Swordman to Knight were each congratulated by one bot ("Oh, look at you, a Knight! Congratulations."), with at most one other bot's emote; mounting a Peco Peco sent no class change and nothing was said; Knight to Priest by a command was held as not an advancement. A Blessing was thanked once, and the same Blessing again within 10 minutes was held. Kyrie Eleison was thanked to the character ("Thanks for the Kyrie Eleison, Noticer."), though its effect names the bot as its caster. Five bots blessed within a minute gave no line (one had been said under 2 minutes before) and one thanks emote, the rest dropped as the character had walked out of hearing. A Heal on a bot that was casting was held. An emote facing away from a bot got nothing, and facing it, an emote back. The cost at 1,000 bots: 0.067% of one core with Town talk off and 0.049% with it on, measured by the meter's `noticed` lines over 3 minutes each; at 2,000 bots about 0.13%, inside the 0.2% budget. After the lead's review, again at 1,000 bots: a bot blessed and a question to the crowd straight after ("where is the kafra?") were thanked and answered by two different bots; two level ups 2 minutes apart at the fountain were congratulated by two different bots; Priest to Knight and back by a command were both held under one count; Kyrie Eleison was still thanked ("Thanks for the Kyrie Eleison."), and one on a bot casting something itself was held; on a field no bot listened; and switching off took the 11 listeners to 0 within a pass. With 24 emotes in a minute in the plaza, the listeners spent about 13 ms against 2 ms in a quiet minute (estimated from one call in 16), and emotes past the burst rule got nothing.

Bots in town notice what a player does beside them. A player who casts a buff or a heal on a bot hears it thank them, and it turns to face them. A player who levels up or advances to a new class beside bots hears one of them congratulate them, and sees up to two others show an emote. A player who shows an emote at a bot, standing close and facing it, gets an emote back, or a short line for the thanks and anger emotes. A player who sits down beside a bot finds it sitting with them for a while (phase 2g, sitting together), or, if it was sitting already, saying a word. Bots never give a buff back.

**Phase 2g (sitting together)** is on branch `claude/noticed-2g`, on top of phase 2f. Tried in the test world on 2026-12-17 at 1,000 bots: Ralor sat down beside the character, was still seated 15 seconds later, and stood up as soon as the character did; Taryn sat for the 3-minute cap, stood, and walked back into its routine; Ralis, seated with the character, stood when Being noticed was switched off; Ralyn and Damon, sitting already, each said a word ("Good, you should rest, Noticer. Have you eaten anything today?"); in a field nothing happened and no bot listened. A town Priest never sat. After the lead's review the buffer routine is left out entirely: 16 sits beside three town Priests over about 40 seconds each began nothing (11 held as a town Priest), and Ashar, sat down beside the character, stood as soon as the character did. A bot taken by an errand mid-sitting was not seen live (unit tests only).

**The voices** (2026-12-17): every reaction now has lines of its own in each of the 27 voices of the fe-dialogue skill, 413 of them in the five `*-voices.yaml` files, written with the skill and with Gemini Flash as a second writer for ideas. A bot says its own voice's line wherever it fits the chat, which with the longest names is everywhere: measured over every reaction, every voice and the longest slot fills, 100% of reactions come in the bot's own voice (39.5% before, when 3 to 12 voices had lines of their own on each card) and none is silent. One older line, hearty's "I feel like I could carry a whole cart now" for a heal, is retired in `thanks.yaml` with its reason: it claims the heal changed something. "a {job}" now says the article the class takes ("an Acolyte", "a Knight"): the answer unit's filling (`understand/answer.mjs`) fits an "a" or "an" written right before a slot by Town talk's own `articleOf`, which also mends Being understood's "a {place.name}"; a test in `notice-react.test.mjs` fills every job line with Acolyte, Archer, Assassin, Alchemist and Knight. The host read the two sets side by side and approved both on 2026-12-18: "Both, approved". Their playing cards are reviewed; the retired ones are not.

**Gemini's voices** (2026-12-18): Gemini Flash wrote a second set of every reaction in the 27 voices, 415 lines in the five `*-voices-gemini.yaml` files, kept exactly as it wrote them. It was given the fe-dialogue skill's rules, each voice's description and examples, spec 02's reactions and the slots, word for word; at the host's request it then trimmed its own lines to short chat lines, and fixed the lines that failed a check. The trimmed lines play (cards `notice.*.gemini.1`) and its first set stays beside them as retired cards (`notice.*.gemini.first.1`). A bot picks between the two writers' cards evenly: measured over every reaction, every voice and the longest fills, 44.1% of reactions come from Gemini's lines, 44.1% from Claude's and 11.8% from the older cards' own voiced lines, and none is silent. `notice-react.test.mjs` reads only the cards that play when it looks for game names written outside a slot, since a retired card keeps a writer's old words and is never said. The check of every Gemini line, with Claude's reading beside it, is `docs/atelier/notes/noticed-gemini-check.md` on `atelier-docs`. The host read the two sets side by side and approved both on 2026-12-18: "Both, approved". Their playing cards are reviewed; the retired ones are not.

## For hosts

- **Settings:** in the admin page's Town talk page, under "7. Being noticed": "Being noticed on" (`noticed.on` in the society's `settings.json`). Off by default. "Sit down beside a player who sits next to a bot, for up to three minutes" (`noticed.sitting`): on by default, and it does nothing while Being noticed is off; switched off, a bot sitting with a player stands up within 2 seconds. The two voice sets, which the host approved on 2026-12-18, play whenever Being noticed is on; the first any-voice cards play only while "Play answers that nobody has checked yet" (under "6. Being understood") is on, until the host has read and approved them. A change reaches the bots within about 5 seconds, without a restart.
- **Turn it off:** untick "Being noticed on". Within 2 seconds no bot listens for any of it, and the page shows 0 bots listening.
- **Remove it:** untick it, take back the marked lines listed under **Changed**, and delete every file under **Added**. Deleting `addons/` removes it with the rest of Atelier. It adds no line to the owner's files.

## How it works

- **Where:** only on town maps with a fact sheet, and only bots within 14 cells of a player listen. Every 2 seconds a pass puts one listener in the `waiters` of each such bot (the owner's own way to hear a bot's events) and takes it off every other bot. The listener keeps five kinds of event and returns at once for the rest.
- **Maps:** only on town maps with a fact sheet, never a castle, battleground or PvP map, checked when an event arrives and again when the reaction plays.
- **Thanks:** a buff or heal any player may cast on anyone (the owner's list in `server/bots/buffs.mjs`: Heal, Blessing, Increase AGI, Assumptio, Kyrie Eleison, Impositio Manus, Suffragium), cast by a player outside the bot's party, that the server says worked; a heal only when it gave HP. Casts within 6 seconds of each other are one. Kyrie Eleison's effect names the bot as its own caster in rAthena, so its caster is read from the cast before it. That record is used once, and goes when the cast is cancelled or when the bot casts Kyrie on itself, so a Kyrie is never credited to the wrong player.
- **Level ups and new classes:** the server's level-up effect for a player within 5 cells, base or job level (no number is said: the packet has none). A new class counts only when the allow-list `advances.yaml` has it (Novice to a first class, a first class to its second classes, rebirth and transcendence, the baby classes, Taekwon), so mounting a Peco Peco or putting on an outfit is never congratulated. Atelier keeps each player's last class itself.
- **Emotes:** every listening bot counts an emote (for the burst rule), but only a bot the player stands within 3 cells of and faces looks at who else is round the player. Answered only when the player stands within 3 cells, faces the bot (one step either side), and no one stands nearer in that direction. `emotes.yaml` says what each emote gets back; an emote not listed gets nothing.
- **When a reaction plays:** about a second or two after the event, and only if noticing is still on, the bot is still on the same town map, still free (not fighting, not speaking in Town talk, not answering a player), and the player is still within hearing. Switching Being noticed off ends every reaction still to come at once. Being understood leaves a bot that is reacting out of a crowd answer.
- **Hearing:** a bot reacts only while the player is still within hearing of it (9 cells on a server with rAthena's usual `area_size`), since a buff reaches 9 cells and either of them may walk on.
- **Party members:** a bot in a party never reacts (it is busy, and parties are On the road's), and a party member that sees an event first doesn't keep the other bots beside the player from reacting to it.
- **Limits:** one bot reacts to an event with a line, and up to two others with an emote. For a level up or a new class, the line comes from the nearest bot whose limits allow one; when none may (the player just heard one, or every bot near has its gap), the others still emote. Each player hears at most one such line every 2 minutes from all bots together. Per bot and player: thanks once in 10 minutes, a level up once in 30, an emote back once in 2, a new class always. More than three emotes from a player in 10 seconds get nothing until they stop. A bot that is busy, fighting, casting (a buff someone asked for included), speaking in Town talk or answering a question never reacts.
- **Sitting together (phase 2g):** a player who sits down within 2 cells of a settled bot (in its town routine on its home map), where that bot is the nearest bot to them and free (not busy, fighting, casting, speaking, answering or reacting). A town Priest (the owner's buffer routine) is left out entirely and keeps buffing (the lead's decision); a sitter is never sat down by Atelier, since between its walk and its own sitting it waits in a pause and then a seated loop that never checks the hold. A bot sitting already (a sitter on its spot, a bot resting) says a word. Any other standing bot turns to the player, sits down, and half the time says something as it does. It is held in place (the same hold Town talk uses, renewed every pass, never longer than 12 seconds at a time), and it sits while the player does, for 3 minutes at most. It ends when the player stands up, walks more than 3 cells off or out of sight, when the bot is taken by an errand, a fight or a party, when it leaves the town, after 3 minutes, or when the switch goes off; then Atelier stands up the bot it sat down, unless its rest goal keeps it seated (looked at on every end), and whether or not the server has yet said it sat. Errands can take the bot at any time (the owner's code stands a seated bot up before it walks). Town talk and Being understood leave a bot that sits with a player alone. The same bot sits with the same player once in 30 minutes.
- **Record:** the lines go into the talk record as kind `notice`, with the player's name taken out.
- **Faults:** its own count; 20 errors in 10 minutes switch Being noticed off, never Town talk or Being understood.
- **Cost:** measured by the meter's `noticed` lines (the pass, the reactions, and the listeners' time estimated from one call in 16). The budget is 0.2% of one core at 2,000 bots.

## Known gaps

- An emote is aimed at a bot only by where the player stands and faces. A bot named in chat just before the emote is not taken as its target (a later possibility, spec 02).
- A bot in a party with the player stays silent: that is On the road's (its spec).
- Remembered greetings (2h) are not built.

## Added

- `addons/atelier/server/society/notice/index.mjs`: the slice: the pass, the claims, the reactions, its fault counter and status.
- `addons/atelier/server/society/notice/react.mjs`: the rules: what is thanked, Kyrie's caster, advancements, an emote's aim, the table of emotes given back.
- `addons/atelier/server/society/notice/limits.mjs`: the claims and the limits.
- `addons/atelier/server/society/notice/content.mjs`: loads and checks the reaction cards and the two tables.
- `addons/atelier/server/society/notice/settings.mjs`: the `noticed` section of the settings.
- `addons/atelier/server/society/content/understand/notice/thanks.yaml`: the reaction cards.
- `addons/atelier/server/society/content/understand/notice/level.yaml`: the reaction cards.
- `addons/atelier/server/society/content/understand/notice/job.yaml`: the reaction cards.
- `addons/atelier/server/society/content/understand/notice/emote.yaml`: the reaction cards.
- `addons/atelier/server/society/content/understand/notice/sit.yaml`: the reaction cards for sitting together (phase 2g).
- `addons/atelier/server/society/content/understand/notice/thanks-voices.yaml`: the reaction cards of thanks.yaml in each of the 27 voices.
- `addons/atelier/server/society/content/understand/notice/level-voices.yaml`: the reaction cards of level.yaml in each of the 27 voices.
- `addons/atelier/server/society/content/understand/notice/job-voices.yaml`: the reaction cards of job.yaml in each of the 27 voices.
- `addons/atelier/server/society/content/understand/notice/emote-voices.yaml`: the reaction cards of emote.yaml in each of the 27 voices.
- `addons/atelier/server/society/content/understand/notice/sit-voices.yaml`: the reaction cards of sit.yaml in each of the 27 voices.
- `addons/atelier/server/society/content/understand/notice/thanks-voices-gemini.yaml`: the reaction cards of thanks.yaml in each of the 27 voices, written by Gemini Flash.
- `addons/atelier/server/society/content/understand/notice/level-voices-gemini.yaml`: the reaction cards of level.yaml in each of the 27 voices, written by Gemini Flash.
- `addons/atelier/server/society/content/understand/notice/job-voices-gemini.yaml`: the reaction cards of job.yaml in each of the 27 voices, written by Gemini Flash.
- `addons/atelier/server/society/content/understand/notice/emote-voices-gemini.yaml`: the reaction cards of emote.yaml in each of the 27 voices, written by Gemini Flash.
- `addons/atelier/server/society/content/understand/notice/sit-voices-gemini.yaml`: the reaction cards of sit.yaml in each of the 27 voices, written by Gemini Flash.
- `addons/atelier/server/society/content/understand/notice/advances.yaml`: the allow-list of advancements, from rAthena's job table.
- `addons/atelier/server/society/content/understand/notice/emotes.yaml`: the table of emotes given back, by rAthena's emotion numbers.
- `addons/atelier/test/notice-react.test.mjs`: its tests.
- `addons/atelier/test/notice-slice.test.mjs`: its tests.
- `addons/atelier/test/notice-observe.test.mjs`: its tests.
- `addons/atelier/release-noticed.md`: this file.

## Changed

- `addons/atelier/server/society/observe.mjs`: keeps the noticing listeners in the bots' `waiters` and turns their events into plain data; a bot's voice and name for a reaction; whether a bot near a cell is busy or casting.
- `addons/atelier/server/society/index.mjs`: starts the slice with its own performer, runs its pass every 2 seconds, loads its content with Being understood's, and counts its time in the meter; the director leaves a reacting bot alone.
- `addons/atelier/server/society/settings.mjs`: reads the `noticed` section.
- `addons/atelier/server/society/log.mjs`: the talk record's `notice` kind.
- `addons/atelier/server/society/understand/schema.mjs`: the moments phases 2f and 2g play and their facts.
- `addons/atelier/server/society/perform.mjs`: `sit`, which sits a bot down or stands it up through the owner's session (phase 2g).
- `addons/atelier/test/society-seams.test.mjs`: the owner's `session.sit`, his walk standing a seated bot first, and his posture handling (phase 2g).
- `addons/atelier/server/society/understand/index.mjs`: a bot that is reacting is left out of a crowd answer.
- `addons/atelier/test/understand-live.test.mjs`: a reacting bot is left out of a crowd answer.
- `addons/atelier/admin/talk-actions.mjs`: the `noticed.save` action.
- `addons/atelier/admin/talk-data.js`: the `noticed.save` action.
- `addons/atelier/admin/talk.html`: the "7. Being noticed" block on the Town talk page.
- `addons/atelier/admin/talk-draft.js`: the "7. Being noticed" block on the Town talk page.
- `addons/atelier/test/society-boundaries.test.mjs`: the new module folder, setting, page block and action.
- `addons/atelier/test/society-observe.test.mjs`: the new module folder, setting, page block and action.
- `addons/atelier/test/society-state.test.mjs`: the new module folder, setting, page block and action.
- `addons/atelier/test/talk-actions.test.mjs`: the new module folder, setting, page block and action.
- `addons/atelier/test/talk-page.test.mjs`: the new module folder, setting, page block and action.
