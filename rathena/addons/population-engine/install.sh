#!/usr/bin/env bash
# Bifrost fork: puts the Population Engine mod into the rAthena source tree, before it compiles (rathena/Dockerfile,
# only when BIFROST_POPULATION=on). Run from the rAthena root:
#
#   bash install.sh <pre-re|re>
#
# 1. The mod's code and data (population-engine.patch, unedited; cut.sh says what it leaves out).
# 2. The ruleset's data layer. The mod's own databases are Renewal's, with third jobs (db/population_*.yml, plus
#    db/re/ entries its Footers import only in Renewal mode); they are never edited here. For Pre-Renewal the mod
#    ships a preset whose three files replace engine, spawn and pvp (db/population_presets/prerenewal_4000/README.md:
#    "intentional replacements", because an import cannot remove the Renewal profiles). Renewal uses the mod as is.
# 3. Bifrost's own changes for the ruleset, from this folder's pre-re/ or re/, as db/import/population_*.yml, which
#    the mod's Footers load last. rAthena's `make import` copies db/import-tmpl only where db/import has no file yet.
# 4. What the game server needs when it starts (start.sh here, run by rathena/start.sh), its settings and the mod's
#    stats table, in conf/population_engine/, which the game image copies with conf/.
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
ruleset="${1:-}"
case "$ruleset" in
    pre-re | re) ;;
    *) echo "install.sh needs the ruleset, pre-re or re, not '$ruleset'." >&2; exit 1 ;;
esac

# Windows checkouts can give these files CRLF line endings; the Dockerfile strips them from its own patches too.
sed 's/\r$//' "$here/population-engine.patch" | git apply -
# Bifrost's own changes to the mod, on top of it: TownShells, which gives each of a spawn profile's towns its own count
# (bifrost-population.patch says why).
sed 's/\r$//' "$here/bifrost-population.patch" | git apply -

if [ "$ruleset" = pre-re ]; then
    for file in population_engine.yml population_spawn.yml population_pvp.yml; do
        cp "db/population_presets/prerenewal_4000/$file" "db/$file"
    done
fi

# The mod's gear sets that Bifrost's override replaces come out of the installed copy of the mod's file. The override
# would replace them anyway (an import's GearSetName replaces the set whole), but the server reads the mod's file
# first and logs an error for every item in them it lacks, about 200 lines at every start on Pre-Renewal, which would
# hide real errors. The patch keeps the mod's file whole; only this build's copy changes.
if [ -f "$here/$ruleset/population_gear_sets.yml" ]; then
    replaced="$(sed -n 's/^  - GearSetName: *\([^ #]*\).*/\1/p' "$here/$ruleset/population_gear_sets.yml" | tr -d '\r' | tr '\n' ' ')"
    awk -v names="$replaced" '
        BEGIN { count = split(names, list, " "); for (i = 1; i <= count; i++) drop[list[i]] = 1 }
        /^  - / { skip = ($2 == "GearSetName:" && ($3 in drop)) }
        /^[A-Za-z]/ { skip = 0 }
        !skip
    ' db/population_gear_sets.yml > db/population_gear_sets.yml.new
    mv db/population_gear_sets.yml.new db/population_gear_sets.yml
fi

mkdir -p db/import
for file in "$here/$ruleset"/population_*.yml; do
    [ -e "$file" ] || continue
    # Spawn targets are scaled at every start (start.sh), which writes db/import/population_spawn.yml itself and adds
    # Bifrost's own spawn changes after its scaled entries.
    if [ "$(basename "$file")" = population_spawn.yml ]; then
        mkdir -p conf/population_engine
        sed 's/\r$//' "$file" > conf/population_engine/spawn_override.yml
        continue
    fi
    # The vendor file too: start.sh applies the host's shop settings to this copy at every start.
    if [ "$(basename "$file")" = population_vendors.yml ]; then
        mkdir -p conf/population_engine
        sed 's/\r$//' "$file" > conf/population_engine/vendors.yml
        continue
    fi
    sed 's/\r$//' "$file" > "db/import/$(basename "$file")"
done

# The mod's Arena (npc/custom/population/arena.txt, shells fighting players on a PvP map) and Companion Recruiter
# (companions.txt, shells joining a real player's party) are not loaded: they are the mod's riskiest paths (the
# host's decision, 2026-12-13; docs/population-engine-qa.md R11). Shells still answer a whisper about parties with a
# pointer to the recruiter, which is the mod's C++ text.
sed -i '/^npc: npc\/custom\/population\//d' npc/scripts_custom.conf

mkdir -p conf/population_engine
sed 's/\r$//' "$here/start.sh" > conf/population_engine/start.sh
sed 's/\r$//' "$here/bifrost.conf" > conf/population_engine/bifrost.conf
cp sql-files/population_engine/cp_population_stats.sql conf/population_engine/
echo "Population Engine installed for $ruleset."
