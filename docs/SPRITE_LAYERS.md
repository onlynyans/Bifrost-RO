# How a character's sprite layers are stacked

A player character is drawn from separate sprites: the body, the head, up to three headgear (upper, middle, lower), the garment, the weapon and the shield. This page says in which order Bifrost draws them, why, and where each rule comes from. The rules follow the original game client, which reads most of them from Lua tables inside its own `data.grf`. Bifrost reads the same tables when a host builds its English text tables, so each host follows its own client.

Researched on 2026-12-13 against the iRO (patch of 2026-12-01), kRO (2026-12-02) and jRO data.grf files, with two independent checks. Each fact below is marked **sure** (read from the client's own files and checked against the client's own functions) or **likely** (consistent with the client's data and with independent renderers, but not read from the client program itself).

## The order, back to front

1. The garment, when it is drawn under the body.
2. Headgear with a negative priority (behind the body), most negative first.
3. The body, then the head.
4. Headgear with a priority of 0 or more, smallest first, and the garment when it is drawn on top (priority 400). With no special entries this is middle (100), upper (200), lower (300), then the garment.
5. The weapon and the shield. The shield goes behind everything instead in facings 2 to 5.

The code is `layerOrder` in `client/render/actor.mjs`. The game world and the character-screen and equipment portraits (`client/render/portrait.mjs`) both use it.

## Headgear: the layer priority table

The client asks `GetLayerPriority(direction, layer, acc_id)` in `data/luafiles514/lua files/datainfo/tb_layer_priority.lub` for each worn piece. **sure**

- `acc_id` is the headgear's look (view) id, as the map server sends it. `layer` is the slot: 2 lower, 3 upper, 4 middle, 8 garment. `direction` is the sprite facing (0 facing the camera, 4 facing away).
- It returns the look's own number for that facing if the table has one (`Items_List[acc_id].Direction[direction]`), else the look's `Default`, else the slot's default (`Default_Bottom`, `Default_Top`, `Default_Mid`, `Default_Robe`), else -1.
- The slot defaults are middle 100, upper 200, lower 300 and garment 400 in all three current clients. Older copies of the table have no garment default.
- The tables differ by client: iRO lists 250 looks, kRO 500, jRO 505. The same look can have an entry in one client and none in another.

What the numbers mean: **a larger number is drawn further in front, and a negative number goes behind the body and head. likely.** The client program does the sorting, and it wasn't disassembled. But the table's own entries only make sense this way, and the open-source renderers that read the table do it this way:

- long wigs are 143 to 153 (under hats at 200), and ear wings and ribbons 171 (over long hair);
- pipes and cigars are 301 to 303 (just over lower headgear);
- a kotatsu, pools, tents and pets at the feet are 403 or 404, over the garment (they must cover sitting legs);
- C_God_Of_Sun_Poring has -100 in the facings toward the camera (a sun disc that has to be behind the head) and 304 otherwise;
- an open-source renderer that reads the table sorts by ascending priority and puts negative items behind the body, and open-source web clients draw head, middle, upper, lower, the same order the slot defaults give.

Where the body sits on that scale isn't written anywhere. The data puts it between -100 and 52 (C_Medjed_Cloth, a sheet over the whole body, is 53 and must cover the head), so Bifrost treats it as 0.

The garment always takes the slot default (400) in Bifrost. The table is keyed by headgear look ids, and garment ids would collide with them; the open-source renderer that reads the table makes the same choice. **likely**

Older references, community notes on the ACT format and early web clients, draw the headgear in another order: lower, middle, upper, with upper frontmost. They predate the priority table, so they describe older clients.

Bifrost reads the table with `server/locale/layer-priority.mjs` into `appearance.json` (`equipment.layerPriority`), and `layerPriority` in `client/render/actor.mjs` answers the same way the client's function does. `server/test/layer-priority.test.mjs` checks it against the client's own `GetLayerPriority` for every listed look, facing and slot when `BIFROST_GAME_ASSETS` points at an install.

## The garment: over or under the body

The client asks `_New_DrawOnTop(robeID, sex, jobID, actNum, motNum)` in `data/luafiles514/lua files/spreditinfo/_new_2dlayerdir_f.lub` for every frame (older clients: `DrawOnTop` in `2dlayerdir_f.lub`). **sure**

- `actNum` is the action times 8 plus the facing; `motNum` is the animation frame.
- The garment is drawn **on top** unless that frame is listed for the job and action in the size type's table (`_New_BigLayerDir_M/F`, `_New_SmallLayerDir_M/F`). A job with no list always has it on top.
- A garment's size type comes from `LayerSizeTypeList` (big unless listed), and a job can use another job's lists (`LAYER_ALL_TABLE_LIST`). Both are empty in the current iRO client.
- The tables list jobs by the sprite they draw. The High first classes, the transcendent third jobs and the Expanded Super Novice have no lists of their own and wear the sprites of Swordman, Rune Knight, Super Novice and so on, which do. Bifrost gives such a job the lists of the listed job with the same body sprite: taken literally, "no list" would put the garment over the body in every facing, which the game never shows. **likely**
- So the side depends on the job, sex, facing and frame, not on the garment, unless a client fills the size-type list. For example, a Novice has the garment over the back in facings 2 to 6, and a Knight in 3 to 5.

Bifrost reads these tables with `server/locale/garment-layers.mjs` into `appearance.json` (`equipment.garmentLayers`), checks the rule against the client's own `_New_DrawOnTop` while building, and `garmentOnTop` in `client/render/actor.mjs` answers per frame. `server/test/garment-layers.test.mjs` checks it against the client's function for many jobs, every action and facing, and the first frames.

Without either table (tables built before locale version 17, or a client without them), Bifrost keeps its old rules: the garment behind facing the camera (0 to 2, 6, 7) and over the back facing away (3 to 5), and headgear middle, upper, lower.

## What Bifrost doesn't do yet

- **Hat effects.** `data/luafiles514/lua files/hateffectinfo/` lists animated effects (`.str` files) that some headgear plays, each with one fixed flag, `isRenderBeforeCharacter`, for drawing it behind the character. Bifrost draws no hat effects. Some effects have no file in any current client: C_Consecrate_F_Aureola's `ConsecrateAureola.str` is missing in iRO, kRO and jRO alike.
- **Riding.** Headgear with an `isIgnoreRiding` entry, and the `_rd` sprite variants some headgear has for mounted characters, aren't used.
- **Garments that stay below the headgear.** An open-source renderer draws a garment that is on top between the body and the head, unless `IsTopLayer` (from `datainfo/spriterobename.lub`'s `RobeTopLayer`) says otherwise. Bifrost draws it over all headgear, as the priority defaults (garment 400) suggest. Not settled.
- **Head behind the body.** `data/imf/*.imf` files can put the head behind the body on some frames, and open-source renderers read them. Bifrost always draws the head after the body.

## A worked example

A Cardinal wearing C_2022Cosutama_Imp_JP (middle, look 2299, an imp on the head and a cat cloud at the feet) and C_Consecrate_F_Aureola (lower, look 2396, a large spiky halo):

- With the iRO table, neither look has an entry, so the imp is 100 and the halo 300, and the halo is drawn over the imp.
- With kRO's table, the imp is 301, so it is drawn in front of the halo. That matches what a player saw in the official iRO game, whose live table is likely newer than the install used here. The iRO game program names Lua functions (`IsIgnoredRidingState_Include_AttachedToHead`) that this install's table doesn't define.
- The halo looks as if it were behind the body even though it is drawn in front: its sprite has a hollow cut to a standing body's shape.

## Filling the gaps from other clients

<!-- Atelier: this section is Atelier's (the look patches). -->

A host with a look patch (addons/look-patches/README.md) takes layer entries from the patch's client for the looks its own table leaves out. This is Bifrost's own addition; a client reads only its own table.

- A patch records its client's entries by accessory name (`ACCESSORY_IDs` in `datainfo/accessoryid.lub`), because look ids differ between clients and the looks a patch brings get Bifrost's own ids.
- The locale build puts each entry on the install's look of the same name, or on the patch's own look for that sprite (`addons/look-patches/server/layers.mjs`).
- The install's own entries and its slot defaults always win. Patches are taken in the order the host lists them (the first patch made first), so a look two patches both list takes the first one's entry.
- With an iRO install and patches from jRO and kRO, 414 looks gain an entry and none of iRO's 250 changes. The imp above takes kRO's 301; the halo, which neither iRO nor kRO lists, takes jRO's 180. The imp is drawn in front of the halo either way.

## Sources

- The client files named above, in the iRO, kRO and jRO data.grf.
- Open-source renderers and web clients that read the same files, for the sorting direction, garments, `IsTopLayer`, `.imf` and the older fixed order.
- A decompiled `GetLayerPriority` posted on the rAthena forums (the forum refuses automated fetches; the same function was read from the client's bytecode).
