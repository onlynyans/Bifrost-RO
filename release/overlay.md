# The overlay

Marker: `Bifrost fork: the overlay`

**Status:** phases 1 and 2 of the overlay plan, on `mine`. It makes and proves the overlay and forecasts the next rebase. There is no installer for other hosts yet, and nothing here runs in the game.

The overlay is this fork's work written without the owner's code: the fork's own files, and for each of his files that the fork changes, a list of places and what goes there. `mine` stays the source. `scripts/fork/overlay-export.mjs` makes the overlay from it, for the one release of his that `mine` sits on.

## For hosts

Nothing to turn on, and nothing changes in the game. A host who only plays never runs any of this.

## For the lead

- **Make it:** `node scripts/fork/overlay-export.mjs <a folder outside the repository>`. It writes `files/` (the fork's own files), `changes/` (one readable file per changed file of his), `release/` (his release's files with their fingerprints, and the fingerprint each changed file must have afterwards), `notices/` (kept apart: everything the fork changes in his `README.md`, `AGENTS.md`, `CHANGELOG.md`, issue template and workflows, the fork's own two workflows, and its line in the message of the day) and `features/` (these release pages). Then it proves what it wrote. The overlay is never committed. Writing it again into the same folder replaces only those parts, so the folder may be a repository of its own.
- **The proof**, also in `npm test` (`server/fork/test/fork-overlay.test.mjs`): his release with the overlay applied is the commit, file for file, and taking it out gives his release, with Unix and with Windows line endings in his files. It reads git's objects for his tag and for `HEAD`, so his tag must be in the repository; without it the test fails and says how to fetch it from his repository. File modes are checked as well, since the overlay cannot say them.
- **At each rebase** onto a release of his: set `"release"` in `scripts/fork/overlay-base.json` to the new tag, in the rebase's own commits. The test fails while it names another release: it compares the name with `package.json`'s version, which his releases bump and the fork never does, and, where the checkout has history, checks that the tag is an ancestor of the commit.
- **Forecast the next rebase:** `node scripts/fork/overlay-export.mjs --forecast <his newer tag or branch>` tries each change on his newer file and prints how many were found, how many git's own merge confirms, how many would be wrong, and which are left for a person and why. The nightly upstream report prints it for his newest release and for his `main`. It is a preview: the rebase decides, and a change that fits may still be unwanted because he ships the feature now.

### The rule a forecast accepts a change by

A change is accepted only when all three hold; otherwise it is left for a person.

1. His lines that find the place occur exactly once in his new file.
2. His lines right beside the place are as they were: on each side, back or on to the first line that says something, so a blank line or a bracket is never the only witness.
3. None of the change's own new lines is already somewhere in his new file (a line counts when it is more than brackets and his old file did not have it).

### The fit record

Each row is the overlay of `mine` as it stood on one release, tried on a later one. "For a person" is not found plus stopped by the rule. Fill the last column at the real rebase.

| `mine` on | Tried on | Changes | Found | Confirmed by git's merge | Wrong | Accepted (confirmed / wrong / not checkable) | For a person | Git's merge: conflicts | What the rebase needed |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| v0.10.1 (a59dac1) | v0.10.2 | 164 | 164 | 163 | 0 | 163 (163 / 0 / 0) | 1 | 1 | |
| v0.10.1 (a59dac1) | v0.10.3 | 164 | 155 | 148 | 6 | 147 (147 / 0 / 0) | 17 | 3 | |
| v0.10.1 (a59dac1) | v0.11.0 | 164 | 152 | 142 | 6 | 140 (140 / 0 / 0) | 24 | 11 | |

The six wrong ones on v0.10.3 and v0.11.0 are layering lines he merged himself; the rule stopped all six.

## Added

- `scripts/fork/overlay-lib.mjs`: cutting his file's difference into changes, finding and placing them, taking them out, the written form, fingerprints, line endings, and the rule above. No git.
- `scripts/fork/overlay-export.mjs`: makes the overlay from git, writes and reads it, applies and takes it out, and proves it.
- `scripts/fork/overlay-forecast.mjs`: the forecast, and how it is printed.
- `scripts/fork/overlay-base.json`: the release of his that `mine` sits on.
- `server/fork/test/fork-overlay.test.mjs`: the rules on a small made-up file, and the proof on his release and the commit.
- `release/overlay.md`: this file.

## Changed

- `.github/workflows/upstream-watch.yml`: the fork's own nightly report fetches his tags, runs the forecast before its trial rebase and prints it in the issue, and tests the trial with `BIFROST_OVERLAY_BASE=upstream/main`, so the proof there is "his `main` with the overlay applied is the rebased `mine`". No file of the owner's is changed.

## Turning it off and removing it

There is nothing to turn off. To remove it: delete the files under Added, this one last, and take the forecast step, the `BIFROST_OVERLAY_BASE` lines and the "overlay's forecast" lines out of `upstream-watch.yml`. Nothing else reads them.

## Costs and gaps

- About 5 seconds more in `npm test`.
- The proof covers the commit, not edits that are not committed yet.
- The proof covers the one release `mine` sits on. The forecast is the only word on other releases, and it is a preview.
- A CI checkout has no tags and no history. There the test fetches his one tag from his repository first (offline, it fails and says so), and compares the release's name with `package.json`'s version only; whether the tag is an ancestor of the commit is checked on a full checkout and by the pre-push check.
- With `BIFROST_OVERLAY_BASE` set (the nightly's trial rebase), the release's name is not compared at all.
- The fork must not delete or rename a file of his, change a binary file of his, change a file's mode, add a file that is not an ordinary file, or add or drop a file's final line end: the overlay cannot say those, and the export or the proof stops by name.
- In a forecast, a change at the end of a file always counts as found, and "confirmed" means the lines it would write stand in the merge's result outside any conflict.
- The names check (a change that uses a name of his which his new file lost) only sees a name that is gone from the whole file.
