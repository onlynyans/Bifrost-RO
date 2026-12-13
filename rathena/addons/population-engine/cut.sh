#!/usr/bin/env bash
# Bifrost fork: cuts population-engine.patch, the Population Engine mod's changes to rAthena, from the mod's repository.
# Run it when the mod has a new commit worth taking, or when rathena/Dockerfile's RATHENA_REF moves:
#
#   bash rathena/addons/population-engine/cut.sh [mod-commit] [work-folder]
#
# The mod's repository is not a GitHub fork: it imported all of rAthena in one commit, so its history cannot be
# compared with rAthena's. The patch is the difference between the two trees, Bifrost's pinned rAthena and the mod's
# commit, which holds only the mod's work while the mod is based on the same rAthena (its last merge of rAthena master
# was d4b8e7b8f, RATHENA_REF's parent). Check `git diff --stat` of the result for files that are not the mod's.
#
# Left out, because they would break Bifrost or are not the mod's:
# - src/custom/defines_pre.hpp: it sets PACKETVER 20250716, which wins over Bifrost's --enable-packetver=20220406
#   (config/core.hpp includes it before packets.hpp); the browser client speaks 20220406. No mod code needs newer
#   than 20150507 (population_combat.cpp).
# - db/import, conf/import, conf/msg_conf/import: the mod's own server's import files, among them a Renewal
#   job_stats.yml that would override Pre-Renewal's stats. The mod's real overrides go in db/import-tmpl, kept.
# - src/map/*.vcxproj, tools, .github, .gitignore: Windows project files, the mod's test tools and its CI.
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
mod_repo="https://github.com/YlenXWalker/Population-Engine.git"
mod_ref="${1:-main}"
rathena_ref="$(sed -n 's/^ARG RATHENA_REF=//p' "$here/../../Dockerfile")"
work="${2:-$(mktemp -d)}"

mkdir -p "$work"
git -C "$work" init -q 2>/dev/null || true
git -C "$work" fetch -q --depth=1 https://github.com/rathena/rathena.git "$rathena_ref"
git -C "$work" fetch -q --depth=1 "$mod_repo" "$mod_ref"
mod_commit="$(git -C "$work" rev-parse FETCH_HEAD)"

{
    printf 'Population Engine (%s, GPL-3.0, by Louis T Steinhil), cut for Bifrost by cut.sh.\n' "${mod_repo%.git}"
    printf 'Mod commit: %s. Base: rAthena %s (RATHENA_REF).\n' "$mod_commit" "$rathena_ref"
    printf 'The mod'"'"'s own files, unedited; cut.sh says what it leaves out and why. Re-cut rather than edit by hand.\n\n'
    git -C "$work" diff --binary --full-index "$rathena_ref" "$mod_commit" -- \
        src npc sql-files doc conf/battle 'db/population_*' db/re db/import-tmpl db/population_presets \
        ':!src/custom/defines_pre.hpp' ':!src/map/*.vcxproj'
} > "$here/population-engine.patch"

echo "Cut population-engine.patch from $mod_commit on rAthena $rathena_ref:"
git -C "$work" diff --stat=100 "$rathena_ref" "$mod_commit" -- \
    src npc sql-files doc conf/battle 'db/population_*' db/re db/import-tmpl db/population_presets \
    ':!src/custom/defines_pre.hpp' ':!src/map/*.vcxproj' | tail -1
