# release/

Each feature of this fork gets one file here that lists every file the feature adds or changes, and tells hosts how to turn it on, turn it off and remove it. It serves two readers:

- **When the feature is merged or released**, these files show exactly what goes in. They also show which upstream files it touches, which are the ones to watch when merging upstream's updates.
- **Hosts** can see what a feature puts on their machine, which setting controls it, and which files to delete to remove it.

## Keeping it current

**A commit that adds, changes or removes a feature's files updates that feature's file here in the same commit.** `server/fork/test/fork-release.test.mjs` (part of `npm test`) checks every file here:

- Every path listed under **Added** or **Changed** exists.
- Every file in the repository that contains the feature's **Marker** text is listed. So a new hook, marked as the fork marks its hooks, fails the test until it is listed.

## The format

Copy `population-engine.md` for a new feature. The test reads these parts:

- A line `Marker: \`<text>\``: text that every file the feature touches contains, usually in a comment such as "Bifrost fork: the Population Engine ...". Files outside the repository's text (generated or ignored) are not searched.
- A `## Added` section and a `## Changed` section, with one bullet per file: ``- `path`: what it is or what changed``.

Everything else is for people: a status line (branch, merged, released in which version), the settings, how to turn it off and remove it, and known costs and gaps. When a feature is released, add its `CHANGELOG.md` entry as usual and set its status line to the version. Keep the file afterwards, because hosts still use it to turn the feature off or remove it.
