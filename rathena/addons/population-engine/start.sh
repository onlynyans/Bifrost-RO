# Bifrost fork: the Population Engine's part of the game server's start (rathena/start.sh sources this file from
# conf/population_engine/, where install.sh put it; a server built without the mod has no such file). Runs from the
# rAthena root after start.sh has written conf/import/battle_conf.txt.

# The mod's settings. rAthena reads an `import:` line where it stands, so what follows it wins: Bifrost's settings,
# then the shell count from BIFROST_POPULATION_COUNT (compose.yml), which needs only a restart, not a rebuild.
{
    echo 'import: conf/battle/population_engine.conf'
    cat conf/population_engine/bifrost.conf
} >> conf/import/battle_conf.txt
population_count="${BIFROST_POPULATION_COUNT:-}"
if [ -n "$population_count" ]; then
    # population_engine_max_count takes 1 to 30000 (src/custom/battle_config_init.inc).
    if ! [[ "$population_count" =~ ^[1-9][0-9]{0,4}$ ]] || ((population_count > 30000)); then
        echo "BIFROST_POPULATION_COUNT must be a number from 1 to 30000, not '$population_count'." >&2
        exit 1
    fi
    printf 'population_engine_max_count: %s\n' "$population_count" >> conf/import/battle_conf.txt
fi

# Spawn targets scaled to the shell count. The mod fills db/population_spawn.yml's profiles in file order and places
# vendors only after every profile is full (population_engine_autosummon_timer), so with fewer shells than the
# targets add up to (the Pre-Renewal preset's add up to 4,000) the first profiles take everything: later towns, such as
# Prontera, stay empty and no vendor ever opens a shop. So every profile's TownsPopulation, FieldsPopulation and
# DungeonsPopulation is multiplied by (count - vendors) / (the targets' total), keeping each profile's share, and
# written to db/import/population_spawn.yml, whose entries update only the fields they name. Made afresh from the
# installed file at every start, so a restart never scales twice. Bifrost's own spawn changes, if it ever has any,
# come after the scaled entries (install.sh keeps them in conf/population_engine/spawn_override.yml).
population_max="$(sed -n 's/^population_engine_max_count: *//p' conf/import/battle_conf.txt | tail -1)"
population_vendors="$(awk '/^ *MaxVendors:/ { sum += $2 } END { print sum + 0 }' db/import/population_vendors.yml 2>/dev/null || echo 0)"
{
    printf '# Made by conf/population_engine/start.sh at the game server start: spawn targets for %s shells.
' "$population_max"
    printf 'Header:\n  Type: POPULATION_SPAWN_DB\n  Version: 1\n\nBody:\n'
    awk -v budget="$((population_max > population_vendors ? population_max - population_vendors : 0))" '
        FNR == NR { if ($1 ~ /^(Towns|Fields|Dungeons)Population:$/) total += $2; next }
        /^  - Profile:/ { print; next }
        $1 ~ /^(Towns|Fields|Dungeons)Population:$/ {
            scaled = total > 0 ? int($2 * budget / total) : 0
            printf "    %s %d\n", $1, scaled
        }
    ' db/population_spawn.yml db/population_spawn.yml
    if [ -f conf/population_engine/spawn_override.yml ]; then
        sed -n '/^Body:/,$p' conf/population_engine/spawn_override.yml | sed '1d; /^Footer:/,$d'
    fi
} > db/import/population_spawn.yml

# The mod writes its live shell count to this table on every autosummon tick (it was made for FluxCP's front page).
MYSQL_PWD=ragnarok mariadb --host=db --user=ragnarok --skip-ssl ragnarok < conf/population_engine/cp_population_stats.sql
echo "Population Engine: on, at most $population_max shells, $population_vendors of them vendors."
