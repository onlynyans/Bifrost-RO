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

# The mod writes its live shell count to this table on every autosummon tick (it was made for FluxCP's front page).
MYSQL_PWD=ragnarok mariadb --host=db --user=ragnarok --skip-ssl ragnarok < conf/population_engine/cp_population_stats.sql
echo "Population Engine: on, at most $(sed -n 's/^population_engine_max_count: *//p' conf/import/battle_conf.txt | tail -1) shells."
