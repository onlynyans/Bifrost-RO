# The record of events ("On the road")

Marker: `spec 07`

**Status:** phase A1 (deaths, revives, levels and drops) is on `mine`. Phase A2 (kills) is on the `claude/road-a2-port` branch, waiting for the lead's review. Neither is released. Nothing reads the record yet: the lines that will use it come in later phases of spec 07.

Atelier's record of what bots see happen on hunting grounds, written to day files under `.bifrost/world/society/events/`. It records deaths and their ends, revives, level-ups, rare drops, and kills of bosses and contested monsters. For each kill it records who did the damage, by side (party, lone bot or lone player) and by person, who took the last hit, and whether a kill was taken from another side. Bots only listen to their own game events; the record never makes a bot do anything.

## For hosts

- **Settings:** `record` in `.bifrost/world/society/road.json`, off by default. The same file holds each folder's days and megabytes. A change is read within a few seconds; there's no restart.
- **Turn it off:** set `record` to `false`. No bot carries a listener after that, and nothing is written. Requests to forget a player still apply.
- **Remove it:**
  1. Turn it off.
  2. Delete every file under **Added**.
  3. Delete the line marked "spec 07" in each of the two files under **Changed**.
  4. Delete `.bifrost/world/society/events/`, `road.json` and `record-live.json` if you want its data gone too.
- **Status:** `.bifrost/world/society/record-live.json` holds:
  - what is open and the day's counts;
  - the listener's cost;
  - the kill counts (`kills`) and the last eight kill judgements (`kills.latest`, with `lastWhy`: the rule a last hit failed);
  - the event loop's stalls of 200 ms or more (`stalls`), which the kill judgement reads. In `kills`, `capped` counts kill records held back by the hourly cap of 2,000, not killing hits capped at the HP left.
- **Costs** (the listener, in the bot process):
  - A1: about 0.12% to 0.19% of one core at 1,000 bots.
  - With A2's kill counts: 0.216% at 1,000 bots on 2026-12-17, with the owner's v0.11 bots.
  - 2,000 bots come to about twice that, 0.43%, under the listener's 0.5% budget but not by much.
- **Known gaps:**
  - A player's hit on a monster before any bot is in the fight isn't counted. The fight is then marked `partial` and its last hit `unclear`; it is never `taken`.
  - A kill is judged a second after the monster's death. A last hit needs all of these:
    - no other side's hit landed in the 1.5 seconds before it, or between it and the death;
    - the person's side didn't change in the 5 seconds before the death;
    - the bot process's event loop didn't stall in the fight's last 2.5 seconds.

    So a kill counts as taken mostly when the side that did the work had stopped hitting. All damage by players outside the bots' sides counts together for the taker's share, since bots can't see a party with no bot in it.
  - A heal on a monster comes as a `skillEffect`, so the "healed" rule never fires yet (the review's item 6, to follow).

## Added

- `addons/atelier/server/society/record.mjs`: starts the record in the bot process and connects its parts.
- `addons/atelier/server/society/witness.mjs`: the listener on bots standing on hunting grounds; the only part that touches bots.
- `addons/atelier/server/society/registry.mjs`: what the record knows of units in sight: monsters, last hits on people, and sides.
- `addons/atelier/server/society/events.mjs`: deaths, revives, levels and drops, one record per happening.
- `addons/atelier/server/society/tally.mjs`: the kill judgement (phase A2): damage by side and person, `partial`, the last hit, `taken`, and MVPs matched to their banner.
- `addons/atelier/server/society/grounds.mjs`: which maps are hunting grounds.
- `addons/atelier/server/society/eventlog.mjs`: the day files, their folders, and how long and how big they are kept.
- `addons/atelier/admin/road-actions.mjs`: the admin actions `roadTalk.events` and `roadTalk.forget`.
- `addons/atelier/scripts/road-harness.mjs`: a synthetic stream of game events that measures the listener's cost.
- `addons/atelier/test/road-eventlog.test.mjs`: tests of the day files, the ground test and the admin actions.
- `addons/atelier/test/road-events.test.mjs`: tests of deaths, revives, levels and drops.
- `addons/atelier/test/road-harness.test.mjs`: the harness runs and the listener stays cheap.
- `addons/atelier/test/road-record.test.mjs`: tests of the record over stand-ins for the owner's bots.
- `addons/atelier/test/road-review.test.mjs`: tests of the fixes from A1's code review.
- `addons/atelier/test/road-tally.test.mjs`: tests of the kill judgement, one that fails for each rule.
- `addons/atelier/test/road-kills.test.mjs`: tests of kills through the whole record.
- `addons/atelier/test/road-a2-review.test.mjs`: tests of the fixes from the lead's review of A2, each failing on the code reviewed.
- `addons/atelier/release-road.md`: this file.

## Changed

- `addons/atelier/server/society/index.mjs`: one line marked "spec 07" that starts the record with Town talk.
- `addons/atelier/admin/talk-actions.mjs`: one line marked "spec 07" that adds the record's admin actions.

No file of the owner's is changed: the record is loaded through Town talk's own start-up.
