# Atelier: the Population Engine's part of the game server's start (rathena/start.sh sources this file from
# conf/population_engine/, where install.sh put it; a server built without the mod has no such file). Runs from the
# rAthena root after start.sh has written conf/import/battle_conf.txt. Everything it makes is made afresh from the
# installed files at every start, so a restart never applies a change twice.

# The host's tuner (the admin page's Population Engine page, addons/population-engine/server/population.mjs), as key=value lines in
# conf/import/bifrost_population.conf. A missing file or key keeps Bifrost's default, and a bad value is reported and
# replaced by the default, so a hand-edited file can never stop the game server. The tuner's count wins over
# BIFROST_POPULATION_COUNT (compose.yml), which wins over bifrost.conf.
population_setting() {
    local key="$1" fallback="$2" pattern="$3" value=""
    if [ -f conf/import/bifrost_population.conf ]; then
        value="$(tr -d '\r' < conf/import/bifrost_population.conf | sed -n "s/^${key}=//p" | tail -1)"
    fi
    if [ -z "$value" ]; then
        echo "$fallback"
    elif [[ "$value" =~ $pattern ]]; then
        echo "$value"
    else
        echo "Population Engine: '$value' is not a valid $key; using $fallback." >&2
        echo "$fallback"
    fi
}
population_count="$(population_setting count "${BIFROST_POPULATION_COUNT:-}" '^[1-9][0-9]{0,4}$')"
population_shops="$(population_setting shops on '^(on|off)$')"
population_shop_count="$(population_setting shop_count 18 '^[1-9][0-9]?$')"
# PriceMultiplier: the mod prices a dynamic vendor's item at the item's NPC sell price times this percent. 200 is
# the NPC shops' own buying price; the mod's 130 and 160 undercut the NPC shops.
population_price="$(population_setting price_percent 200 '^[1-9][0-9]{1,3}$')"
# Each item's stack in a shop is a random 1 to this many (MaxAmount). The mod's 30,000 was endless stock.
population_stock="$(population_setting stock_max 50 '^[1-9][0-9]{0,4}$')"
population_gear="$(population_setting dungeon_gear off '^(on|off)$')"
population_chatter="$(population_setting chatter on '^(on|off)$')"
if [ -n "$population_count" ] && ((population_count > 30000)); then population_count=30000; fi
if ((population_stock > 30000)); then population_stock=30000; fi

# The mod's settings. rAthena reads an `import:` line where it stands, so what follows it wins: Bifrost's settings,
# then the tuner's.
{
    echo 'import: conf/battle/population_engine.conf'
    cat conf/population_engine/bifrost.conf
    [ -n "$population_count" ] && printf 'population_engine_max_count: %s\n' "$population_count"
    printf 'population_engine_vending_enable: %s\n' "$population_shops"
    printf 'population_engine_chat_enable: %s\npopulation_engine_chat_reply_enable: %s\n' "$population_chatter" "$population_chatter"
} >> conf/import/battle_conf.txt
population_max="$(sed -n 's/^population_engine_max_count: *//p' conf/import/battle_conf.txt | tail -1)"

# The shops, from install.sh's untouched copy of the vendor file: the number of shops shared out over the vendor
# placements in their own proportions (at least one each), the price, the stock, and whether dungeon shops may sell
# equipment. With shops off the placements are left out: vendor shells spawn only where a placement names their
# vendor (population_engine_select_vendor_spawn), so none spawn, and no room is kept for them.
if [ -f conf/population_engine/vendors.yml ]; then
    awk -v shops="$population_shops" -v wanted="$population_shop_count" -v price="$population_price" \
        -v stock="$population_stock" -v gear="$population_gear" '
        FNR == NR { if ($1 == "MaxVendors:") total += $2; next }
        /^  - VendorKey:/ { key = $3; gsub(/"/, "", key); placement = 0; amount = 0 }
        placement && /^      / { next }
        { placement = 0 }
        amount && /^      - / { next }
        { amount = 0 }
        /^    VendorPlacement:/ && shops == "off" { placement = 1; next }
        /^    MaxAmount:/ { printf "    MaxAmount: [1, %d]\n", stock; amount = 1; next }
        /^    PriceMultiplier:/ { printf "    PriceMultiplier: %d\n", price; next }
        /^        Amount:/ { printf "        Amount: %d\n", ($2 < stock ? $2 : stock); next }
        /^      AllowEquipment:/ && key == "dungeon_drops" { printf "      AllowEquipment: %s\n", (gear == "on" ? "true" : "false"); next }
        /^      MaxVendors:/ {
            share = total > 0 ? int($2 * wanted / total + 0.5) : $2
            printf "      MaxVendors: %d\n", (share < 1 ? 1 : share); next
        }
        { print }
    ' conf/population_engine/vendors.yml conf/population_engine/vendors.yml > db/import/population_vendors.yml
fi

# Spawn targets scaled to the shell count. The mod fills db/population_spawn.yml's profiles in file order and places
# vendors only after every profile is full (population_engine_autosummon_timer), so with fewer shells than the
# targets add up to (the Pre-Renewal preset's add up to 4,000) the first profiles take everything: later towns, such as
# Prontera, stay empty and no vendor ever opens a shop. So every profile's TownsPopulation, FieldsPopulation and
# DungeonsPopulation is multiplied by (count - vendors) / (the targets' total), keeping each profile's share, and
# written to db/import/population_spawn.yml, whose entries update only the fields they name.
#
# Bifrost's town layout (conf/population_engine/spawn_override.yml, from pre-re/population_spawn.yml, made by
# towns.mjs) fixes every town's count. When it is installed, its shells are taken from the count first and towns are
# left out of the scaling: only fields and dungeons share what is left. Its entries come after the scaled ones, so
# they win. If the count is too small for the towns, fields and dungeons get none, and the log says so.
population_vendors="$(awk '/^ *MaxVendors:/ { sum += $2 } END { print sum + 0 }' db/import/population_vendors.yml 2>/dev/null || echo 0)"
population_override=conf/population_engine/spawn_override.yml
population_fixed=0
population_scaled='Towns|Fields|Dungeons'
if [ -f "$population_override" ]; then
    # Its counts are TownsPopulation lines and the town: count lines under each TownShells.
    population_fixed="$(awk '
        /^  - / || /^    [A-Za-z]/ { shells = 0 }
        /^    TownShells:/ { shells = 1; next }
        shells && /^      [^ ]+: *[0-9]+/ { sum += $2; next }
        $1 ~ /^(Towns|Fields|Dungeons)Population:$/ { sum += $2 }
        END { print sum + 0 }
    ' "$population_override")"
    population_scaled='Fields|Dungeons'
fi
population_budget=$((population_max - population_vendors - population_fixed))
if ((population_budget < 0)); then
    echo "Population Engine: the town layout wants $population_fixed shells and the shops $population_vendors, more than the $population_max allowed; fields and dungeons get none. Raise the shell count." >&2
    population_budget=0
fi
{
    printf '# Made by conf/population_engine/start.sh at the game server start: spawn targets for %s shells.\n' "$population_max"
    printf 'Header:\n  Type: POPULATION_SPAWN_DB\n  Version: 1\n\nBody:\n'
    awk -v budget="$population_budget" -v scaled="^(${population_scaled})Population:$" '
        FNR == NR { if ($1 ~ scaled) total += $2; next }
        /^  - Profile:/ { print; next }
        $1 ~ scaled {
            share = total > 0 ? int($2 * budget / total) : 0
            printf "    %s %d\n", $1, share
        }
    ' db/population_spawn.yml db/population_spawn.yml
    if [ -f "$population_override" ]; then
        sed -n '/^Body:/,$p' "$population_override" | sed '1d; /^Footer:/,$d'
    fi
} > db/import/population_spawn.yml

# The mod writes its live shell count to this table on every autosummon tick (it was made for FluxCP's front page).
MYSQL_PWD=ragnarok mariadb --host=db --user=ragnarok --skip-ssl ragnarok < conf/population_engine/cp_population_stats.sql
echo "Population Engine: on, at most $population_max shells, $population_vendors of them vendors; shops $population_shops at $population_price% of the sell price, stock up to $population_stock, dungeon gear $population_gear, chatter $population_chatter."
