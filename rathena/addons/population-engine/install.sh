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

if [ "$ruleset" = pre-re ]; then
    for file in population_engine.yml population_spawn.yml population_pvp.yml; do
        cp "db/population_presets/prerenewal_4000/$file" "db/$file"
    done
fi

mkdir -p db/import
for file in "$here/$ruleset"/population_*.yml; do
    [ -e "$file" ] || continue
    sed 's/\r$//' "$file" > "db/import/$(basename "$file")"
done

mkdir -p conf/population_engine
sed 's/\r$//' "$here/start.sh" > conf/population_engine/start.sh
sed 's/\r$//' "$here/bifrost.conf" > conf/population_engine/bifrost.conf
cp sql-files/population_engine/cp_population_stats.sql conf/population_engine/
echo "Population Engine installed for $ruleset."
