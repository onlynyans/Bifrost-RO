# The overlay

Marker: `Bifrost fork: the overlay`

**Status:** phases 1 and 2 of the overlay plan, on `mine`. It makes and proves the overlay and forecasts the next rebase. There is no installer for other hosts yet, and nothing here runs in the game.

The overlay is this fork's work written without the owner's code: the fork's own files, and for each of his files that the fork changes, a list of places and what goes there. `mine` stays the source. `scripts/fork/overlay-export.mjs` makes the overlay from it, for the one release of his that `mine` sits on.

## For hosts

Nothing to turn on, and nothing changes in the game. A host who only plays never runs any of this.

## For the lead

- **Make it:** `node scripts/fork/overlay-export.mjs <a folder outside the repository>`. It writes `files/` (the fork's own files), `changes/` (one readable file per changed file of his), `release/` (his release's files with their fingerprints, and the fingerprint each changed file must have afterwards), `notices/` (the fork's README notice, workflows and its line in the message of the day, kept apart) and `features/` (these release pages). Then it proves what it wrote. The overlay is never committed.
- **The proof**, also in `npm test` (`server/fork/test/fork-overlay.test.mjs`): his release with the overlay applied is the commit, file for file, and taking it out gives his release, with Unix and with Windows line endings in his files. It reads git's objects for his tag and for `HEAD`, so his tag must be in the repository; without it the test fails and says `git fetch origin --tags`.
- **At each rebase** onto a release of his: set `"release"` in `scripts/fork/overlay-base.json` to the new tag, in the rebase's own commits. The test fails while it names another release.
- **Forecast the next rebase:** `node scripts/fork/overlay-export.mjs --forecast <his newer tag or branch>` tries each change on his newer file and prints how many were found, how many git's own merge confirms, how many would be wrong, and which are left for a person and why. The nightly upstream report prints it too. It is a preview: the rebase decides, and a change that fits may still be unwanted because he ships the feature now.

### The rule a forecast accepts a change by

A change is accepted only when all three hold; otherwise it is left for a person.

1. His lines that find the place occur exactly once in his new file.
2. His two neighbouring lines, the one just before the place and the one just after, still adjoin it.
3. None of the change's own new lines is already somewhere in his new file (a line counts when it is more than brackets and his old file did not have it).

### The fit record

Each row is the overlay of `mine` as it stood on one release, tried on a later one. "For a person" is not found plus stopped by the rule. Fill the last column at the real rebase.

| `mine` on | Tried on | Changes | Found | Confirmed by git's merge | Wrong | Accepted (confirmed / wrong / not checkable) | For a person | Git's merge: conflicts | What the rebase needed |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| v0.10.1 (a59dac1) | v0.10.2 | 164 | 164 | 163 | 0 | 163 (163 / 0 / 0) | 1 | 1 | |
| v0.10.1 (a59dac1) | v0.10.3 | 164 | 155 | 148 | 6 | 148 (148 / 0 / 0) | 16 | 3 | |
| v0.10.1 (a59dac1) | v0.11.0 | 164 | 152 | 142 | 6 | 143 (142 / 0 / 1) | 21 | 11 | |

The six wrong ones on v0.10.3 and v0.11.0 are layering lines he merged himself; the rule stopped all six.

## Added

- `scripts/fork/overlay-lib.mjs`: cutting his file's difference into changes, finding and placing them, taking them out, the written form, fingerprints, line endings, and the rule above. No git.
- `scripts/fork/overlay-export.mjs`: makes the overlay from git, writes and reads it, proves it, and forecasts.
- `scripts/fork/overlay-base.json`: the release of his that `mine` sits on.
- `server/fork/test/fork-overlay.test.mjs`: the rules on a small made-up file, and the proof on his release and the commit.
- `release/overlay.md`: this file.

## Changed

- `.github/workflows/upstream-watch.yml`: the fork's own nightly report fetches his tags, runs the forecast before its trial rebase, and prints it in the issue. No file of the owner's is changed.

## Turning it off and removing it

There is nothing to turn off. To remove it: delete the four files under Added (not this one last), take the forecast step, its Node step and the "overlay's forecast" lines out of `upstream-watch.yml`, and delete this file. Nothing else reads them.

## Costs and gaps

- About 5 seconds more in `npm test`.
- The proof covers the commit, not edits that are not committed yet.
- The proof covers the one release `mine` sits on. The forecast is the only word on other releases, and it is a preview.
- A CI checkout has no tags, so there the test fetches his one tag from his repository first. Offline, it fails and says so.
- The fork must not delete, rename or change a binary file of his: the overlay cannot say those, and the export stops by name.
- The names check (a change that uses a name of his which his new file lost) only sees a name that is gone from the whole file.
