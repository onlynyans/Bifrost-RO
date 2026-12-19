# Greetings

Marker: `Atelier's greetings`

**Status:** on branch `claude/greetings`, cut from `mine` at 479bf308. Not merged or released. The host asked for it on 2026-12-18 ("I'm hesitant to bother saying hi to a bot if it doesn't respond. Kills immersion.") and chose to build it in Atelier first. The lines were written under the host's line-writing process (`docs/atelier/guides/writing-lines.md` on `atelier-docs`): Claude and Gemini Flash each wrote all 27 voices and reviewed each other's; the host marked the table and approved, a Claude auditor checked the wiring, and the host approved again on 2026-12-19. Everything from the prompts to the in-game test is archived under `archive/talk/greetings/` on the docs branch.

Tried in game on 2026-12-19, on a stack of its own beside the test worlds (150 bots, the host's settings, only reviewed cards): at Prontera's fountain the bot a greeting named answered 19 of 20 times in its own voice and no bot ever answered for another; a greeting naming nobody was answered by a bot near 14 of 18 times; a bot in a player's party answered another player's named greeting in public and a greeting in party chat; a player the bot remembered heard the memory line once, as a greeting, and ordinary answers after. After the lead's review the named and partied cases and a remembered player's flood whisper were tried again (see the archive).

A player's greeting now gets an answer. "hi", "hii", "heyyy", "hiya", "howdy", "how are you", "good morning", "o/" and the like, alone or with a bot's name, are answered by the bot they name, or, naming nobody, by the nearest bot that can answer, in its own voice. A bot in a player's party answers greetings in public and in party chat too. A bot that remembers a player (his world life: a party, a rescue, a trade) greets them with that memory once, at most every four hours, and answers their other whispers as it would a stranger's.

This is Atelier's change to Bifrost's behaviour. In his code a bot answers a greeting only when his 35% roll and his map's chatter slot allow, any bot near may answer a greeting meant for another, a bot in a party with a player never speaks in public, his greeting words are six, and a remembered player gets the same memory line to every whisper.

## For hosts

- **Settings:** on the Town talk page, under Being understood: "Answer greetings" (`understood.greetings` in the society's `settings.json`). **On by default**, the host's choice of 2026-12-18. It applies only while Being understood is on. A change reaches the bots within about 5 seconds, without a restart.
- **Greetings ignore "Answer a question put to everyone near"** (`understood.crowd`): greetings have their own switch (the lead's decision, 2026-12-19).
- **With the owner's chat AI on,** greetings are left to his AI.
- **Turn it off:** untick "Answer greetings". Greetings go back to his code at once.
- **Remove it:** untick it, take back the lines listed under **Changed** (the two lines marked "changes Bifrost's behaviour" in `server/bots.mjs` put his `#withParty()` check back on his buff line), and delete every file under **Added**. Deleting `addons/` removes it with the rest of Atelier.

## How it works

- **What a greeting is** (`understand/greet.mjs`): a message that is only greeting words and phrases, with at most bot names, filler ("there", "all", "everyone", "guys", "friend", "again") and smileys. A filler word never names a bot, whatever the roster holds. Anything else in it ("hi, where is the Kafra?", "hi, buff pls") leaves it to the matcher and his code, as before.
- **Who answers, in public:** the bot it names, if that bot is within hearing (7 cells); naming a bot out of hearing, nobody answers (the host, 2026-12-18). Naming nobody: the nearest bot that isn't fighting, in a script, reacting or answering someone else, a bot in a player's party included; a bot that gave his own greeting ("Hi, Name!") to the player within a minute goes first. If a bot can't take the answer, the next one does, and a bot taking over when the first loses the player uses its "again" lines where they apply and is the one recorded as having answered.
- **His own greeting** (`#greet`, "Hi, Name!" once per player per run): held when the same bot answered that player's greeting within the last minute, so one bot never greets one player twice in a minute (the say wrapper, `society/index.mjs`).
- **Party chat:** the bot of the party it names, else the one that heard it first. A bot that is fighting or busy gives its busy line.
- **Whispers:** a busy or fighting bot gives its busy line. A player the bot remembers, outside its party, hears the memory line (his `memoryGreeting`) once, at most every 4 hours per bot; anyone else, and everyone in between, a greeting. While greetings are on, a remembered player's whisper never reaches his fallback (which says the memory line to anything): when no answer of ours is taken, the bot says what his code would say to a stranger (his `socialReply`), or nothing.
- **Limits:** one answer per bot and player in 30 seconds (a second "hi" sooner gets nothing); within 10 minutes of a bot's last answer, its "again" lines. Being understood's per-player budget and per-map cap apply.
- **The lines:** `greeting-voices.yaml` (Claude's) and `greeting-voices-gemini.yaml` (Gemini's), 270 lines, two moments (`answer.greeting`, `answer.greeting.again`) in the 27 voices, reviewed. `greetings.yaml` holds the any-voice first draft (unreviewed, so it plays only where unchecked cards may) and `answer.his`, through which a bot says one of his own lines.
- **A line that names an install word outside a slot** is left out on its own and logged; the rest of its card plays.

## Known gaps

- When a bot is restarted, the 4-hour memory limit starts again (it is kept in memory only): the memory line may play once more sooner. In the inbox.
- A second "hi" within 30 seconds gets nothing; a wave was planned and isn't built. In the inbox.
- Some approved lines say what the bot can't know, count greetings ("twice"), or ask a question the bot can't follow up; the audit (`archive/talk/greetings/audit/` on the docs branch) lists them for the host, who kept them.

## Added

- `addons/atelier/release-greetings.md`: this page.
- `addons/atelier/server/society/understand/greet.mjs`: what counts as a greeting, and the bot it names.
- `addons/atelier/server/society/content/understand/answers/greetings.yaml`: the any-voice greeting cards (first draft, unreviewed) and `answer.his`.
- `addons/atelier/server/society/content/understand/answers/greeting-voices.yaml`: Claude's lines in the 27 voices.
- `addons/atelier/server/society/content/understand/answers/greeting-voices-gemini.yaml`: Gemini's lines in the 27 voices.

## Changed

- `server/bots.mjs`: in `#onPublicChat`, his `#withParty()` check moved from his buff line to just below Being understood's hook, two marked lines, so a bot in a party with a player can answer a greeting in public.
- `addons/atelier/server/society/understand/index.mjs`: greetings in public, party chat and whispers; the memory line once; a remembered player's whisper never left to his fallback; his greeting held; the hand-over; only the lines naming an install word left out.
- `addons/atelier/server/society/understand/schema.mjs`: the greeting moments, the `his` slot, and the line-by-line install-name check.
- `addons/atelier/server/society/understand/settings.mjs`: `understood.greetings`, on by default.
- `addons/atelier/server/society/observe.mjs`: a whisper's memory line, his reply and whether the sender is in the bot's party; `around` with the bots in a player's party.
- `addons/atelier/server/society/index.mjs`: the say wrapper holds his greeting after ours.
- `addons/atelier/admin/talk.html`: the "Answer greetings" switch.
- `addons/atelier/admin/talk-draft.js`: the "Answer greetings" switch.
- `addons/atelier/test/understand-live.test.mjs`: the greeting tests, and those of the lead's review.
- `addons/atelier/test/understand-hooks.test.mjs`: the hook placement, with his party check below the hook.
- `addons/atelier/test/understand-content.test.mjs`: the unreviewed draft cards, and a line left out of its card.
- `addons/atelier/test/society-state.test.mjs`: the new setting's default.
- `addons/atelier/test/talk-actions.test.mjs`: the new setting's default.
