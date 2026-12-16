FROM alpine:3.23 AS source
RUN apk add --no-cache ca-certificates git
WORKDIR /rathena
ARG RATHENA_REF=1ca3e7700939ea40120cb51a777f8681ba5e84ae
RUN git init && git remote add origin https://github.com/rathena/rathena.git \
    && git fetch --depth=1 origin "$RATHENA_REF" && git checkout --detach FETCH_HEAD

FROM mariadb:11.4 AS database
COPY --from=source /rathena/sql-files/main.sql /docker-entrypoint-initdb.d/01-main.sql
COPY --from=source /rathena/sql-files/logs.sql /docker-entrypoint-initdb.d/02-logs.sql
# Which rathena/ source the image was built from (server/images.mjs), and the repository it belongs to. Last in
# the stage, so a new value does not throw away the cached build above it.
ARG BIFROST_SOURCE=
LABEL io.bifrost.source="$BIFROST_SOURCE" org.opencontainers.image.source="https://github.com/LemonMantis5571/Bifrost-RO"

FROM source AS build
RUN apk add --no-cache bash cmake gcc g++ make mariadb-dev zlib-dev linux-headers python3
COPY quest-markers.py quest-markers.json /tmp/
COPY patches/battleground-requeue.patch patches/battleground-support-balance.patch patches/battleground-party.patch patches/battleground-admission.patch /tmp/
RUN sed -i 's/\r$//' /tmp/battleground-requeue.patch /tmp/battleground-support-balance.patch /tmp/battleground-party.patch /tmp/battleground-admission.patch \
    && git apply /tmp/battleground-requeue.patch && git apply /tmp/battleground-support-balance.patch && git apply /tmp/battleground-party.patch && git apply /tmp/battleground-admission.patch \
    && python3 /tmp/quest-markers.py /rathena /tmp/quest-markers.json
# Atelier: the ruleset, and the Population Engine mod (server-side shell players), only when
# BIFROST_POPULATION=on (rathena/addons/population-engine/README.md). Off, nothing of the mod reaches the source and
# the server is built as before. Bifrost itself is Pre-Renewal only; BIFROST_RULESET=re is refused until it supports
# Renewal, and the mod's data layer already follows the ruleset when it does.
ARG BIFROST_RULESET=pre-re
ARG BIFROST_POPULATION=off
COPY addons/population-engine /tmp/population-engine/
RUN if [ "$BIFROST_RULESET" != pre-re ]; then echo "Bifrost builds Pre-Renewal only (BIFROST_RULESET=pre-re), not '$BIFROST_RULESET'." >&2; exit 1; fi \
    && case "$BIFROST_POPULATION" in \
        on) sed -i 's/\r$//' /tmp/population-engine/install.sh && bash /tmp/population-engine/install.sh "$BIFROST_RULESET" ;; \
        off) ;; \
        *) echo "BIFROST_POPULATION must be on or off, not '$BIFROST_POPULATION'." >&2; exit 1 ;; \
    esac
# OFFICIAL_GUILD_STORAGE (config/packets.hpp, on for PACKETVER >= 20131223) makes a guild's storage need the guild
# skill GD_GUILD_STORAGE, which only Renewal's skill_db has, so on Pre-Renewal no guild could ever open its storage.
# The guild storage is Bifrost's addition here (the original Pre-Renewal game had none; npc/bifrost_storage.txt
# opens it): without the define every guild gets the fixed MAX_GUILD_STORAGE (600 slots, inter_guild_storagemax in
# char/int_guild.cpp). config/core.hpp includes defines_post.hpp after packets.hpp, so these #undefs win.
# --with-maxconn: rAthena handles at most MAXCONN connections per server, FD_SETSIZE (1024 on Alpine) unless set,
# and socket_init (src/common/socket.cpp) also lowers the open-file limit to it. A thousand bot players fill the
# map server's 1024, after which it refuses every new sign-in ("accept failed ... error 24") and spins on the
# refused accepts. 16384 leaves room; compose.yml gives the game container an open-file limit that matches.
# Atelier: the ruleset (the change is in the instruction below).
RUN printf '\n#undef PACKET_OBFUSCATION\n#undef PACKET_OBFUSCATION_WARN\n#undef OFFICIAL_GUILD_STORAGE\n' >> src/custom/defines_post.hpp \
    && ./configure --enable-prere="$([ "$BIFROST_RULESET" = re ] && echo no || echo yes)" --enable-packetver=20220406 --enable-epoll --with-maxconn=16384 \
    && make -j"$(nproc)" server
# Bifrost's card-drop announcement: every card gets DropAnnounce in an item_db import of its own, which
# db/bifrost_item_db.yml loads from its Footer. After the compile, so changing the script does not rebuild rAthena.
COPY card-announce.py /tmp/
RUN python3 /tmp/card-announce.py /rathena db/import/bifrost_card_announce.yml

FROM alpine:3.23 AS game
# mariadb-client: start.sh makes the tables of the extra storages when they are not there yet.
RUN apk add --no-cache bash libstdc++ mariadb-client mariadb-connector-c zlib
WORKDIR /rathena
COPY --from=build /rathena/login-server /rathena/char-server /rathena/map-server ./
COPY --from=build /rathena/conf ./conf
COPY --from=build /rathena/db ./db
COPY --from=build /rathena/npc ./npc
# The iRO repeatable hunting quests (npc/pre-re/quests/collection: Langry and the Fabres, Gregor and the Peco
# Pecos and fifteen more NPCs on the fields, each asking for 50 to 150 of one monster for EXP, again and again).
# rAthena ships them commented out in npc/pre-re/scripts_athena.conf because they are iRO's own; Bifrost loads
# them so players and its world bots have repeatable quests between levels 2 and 98.
RUN sed -i 's#^//\(npc: npc/pre-re/quests/collection/\)#\1#' npc/pre-re/scripts_athena.conf \
    && grep -c '^npc: npc/pre-re/quests/collection/' npc/pre-re/scripts_athena.conf | grep -qx 18
# rAthena documents the bRO/jRO Pre-Renewal Brasilis set at the end of scripts_athena.conf.
# Enable its crossing, museum, dungeon spawns and summon entries together.
RUN sed -i '/^\/\/ -------------------- Pre-Renewal Brasilis/,$ s#^//npc: #npc: #' npc/pre-re/scripts_athena.conf \
    && grep -q '^npc: npc/pre-re/cities/brasilis.txt' npc/pre-re/scripts_athena.conf \
    && sed -i '/^#Body:/s/^#//; /^#  - Group: BLOODY_DEAD_BRANCH/,$ s/^#//' db/import-tmpl/mob_summon.yml
COPY start.sh /usr/local/bin/start-rathena
COPY npc/bifrost_storage.txt /usr/local/share/bifrost/storage.txt
COPY npc/bifrost_helper.txt /usr/local/share/bifrost/helper.txt
COPY npc/bifrost_supplies.txt /usr/local/share/bifrost/supplies.txt
COPY npc/bifrost_skills.txt /usr/local/share/bifrost/skills.txt
COPY npc/bifrost_party.txt /usr/local/share/bifrost/party.txt
COPY npc/bifrost_adventure.txt /usr/local/share/bifrost/adventure.txt
COPY db/bifrost_instances.yml /rathena/db/import/instance_db.yml
COPY npc/bifrost_hall.txt /usr/local/share/bifrost/hall.txt
COPY npc/bifrost_world.txt /usr/local/share/bifrost/world.txt
COPY npc/bifrost_preferences.txt /usr/local/share/bifrost/preferences.txt
COPY npc/bifrost_cards.txt /usr/local/share/bifrost/cards.txt
COPY npc/bifrost_gear.txt /usr/local/share/bifrost/gear.txt
COPY npc/bifrost_services.txt /usr/local/share/bifrost/services.txt
COPY npc/bifrost_progression.txt /usr/local/share/bifrost/progression.txt
COPY npc/bifrost_cashshop.txt /usr/local/share/bifrost/cashshop.txt
COPY npc/bifrost_warper_towns.txt /usr/local/share/bifrost/warper_towns.txt
COPY npc/bifrost_tower.txt /usr/local/share/bifrost/tower.txt
COPY npc/bifrost_spectate.txt /usr/local/share/bifrost/spectate.txt
COPY npc/bifrost_bg_supplies.txt /usr/local/share/bifrost/bg_supplies.txt
COPY npc/bifrost_battleground.txt /usr/local/share/bifrost/battleground.txt
COPY npc/bifrost_npc_control.txt /usr/local/share/bifrost/npc_control.txt
COPY npc/bifrost_leveling.txt /usr/local/share/bifrost/leveling.txt
COPY db/bifrost_item_db.yml /rathena/db/import/item_db.yml
COPY db/bifrost_battleground_db.yml /rathena/db/import/battleground_db.yml
COPY db/bifrost_item_group_db.yml /rathena/db/import/item_group_db.yml
# Atelier: The look patches' costumes (addons/look-patches/server/server.mjs): empty until the host mounts its own (rathena/start.sh).
RUN printf 'Header:\n  Type: ITEM_DB\n  Version: 3\n' > /rathena/db/import/bifrost_patch_items.yml
RUN addgroup -S rathena && adduser -S -G rathena rathena \
    && sed -i 's/\r$//' /usr/local/bin/start-rathena /usr/local/share/bifrost/storage.txt /usr/local/share/bifrost/helper.txt \
        /usr/local/share/bifrost/supplies.txt /usr/local/share/bifrost/skills.txt /usr/local/share/bifrost/party.txt /usr/local/share/bifrost/hall.txt /usr/local/share/bifrost/adventure.txt /usr/local/share/bifrost/preferences.txt /usr/local/share/bifrost/world.txt \
        /usr/local/share/bifrost/cards.txt /usr/local/share/bifrost/gear.txt /usr/local/share/bifrost/services.txt \
        /usr/local/share/bifrost/progression.txt /usr/local/share/bifrost/cashshop.txt /usr/local/share/bifrost/warper_towns.txt /usr/local/share/bifrost/tower.txt /usr/local/share/bifrost/spectate.txt /usr/local/share/bifrost/bg_supplies.txt /usr/local/share/bifrost/battleground.txt /usr/local/share/bifrost/npc_control.txt /usr/local/share/bifrost/leveling.txt \
        /rathena/db/import/item_db.yml /rathena/db/import/battleground_db.yml /rathena/db/import/item_group_db.yml \
    && chown -R rathena:rathena /rathena
USER rathena
CMD ["bash", "/usr/local/bin/start-rathena"]
# Which rathena/ source the image was built from (server/images.mjs), and the repository it belongs to. Last in
# the stage, so a new value does not throw away the cached build above it.
ARG BIFROST_SOURCE=
LABEL io.bifrost.source="$BIFROST_SOURCE" org.opencontainers.image.source="https://github.com/LemonMantis5571/Bifrost-RO"
