# Look patches: more costumes and colours from other Ragnarok clients

Your Bifrost host draws everything from one Ragnarok Online install, usually the English client (iRO). Other clients, like the Japanese one (jRO) or the Korean one (kRO), have headgear, garments and clothes colours that iRO doesn't. A **look patch** copies those over, so they show up in your game and in the item previewer.

This is Bifrost's own addition; the original game has no such patches.

## What a patch gives you

- **New costumes.** Every headgear and garment look the other client has and yours doesn't becomes a costume item you can give to a character. A jRO patch adds about 116, a kRO patch about 250.
- **Real names.** Costumes are named in English automatically. You can rename any of them.
- **Clothes colours.** Dye colours for jobs your client has none for, such as the Royal Guard or Assassin Cross.
- **Hairstyles.** Any hairstyle the other client has and yours doesn't, with all its hair colours. A kRO patch adds hairstyles 43 to 45 for both sexes. This happens by itself.
- **Headgear drawn in the right order.** Each client keeps its own list of which headgear is drawn in front of which, and an older client's list can leave newer looks out, so they end up behind things the live game draws them in front of. A patch fills those gaps from its client's list. Your client's own entries always stay. This happens by itself.
- **Fixes for broken colours.** If your client's colours for a job don't fit that job's picture (iRO's Dancer, for example), the patch swaps in the other client's working ones. This happens by itself.

Your friends don't need anything: the host sends the pictures to everyone's browser.

## Before you start

You need:

1. **A Bifrost host that has started at least once** (`npm start`). It learns where your game folder is and builds its job list then.
2. **The other client's folder**, with its `data.grf` inside, for example `C:/Gravity/RagnarokJP` or `C:/Gravity/kro`. It doesn't need to be up to date or even fully installed. It must be readable: some servers lock their files, and the patch will tell you if so.
3. **Some disk space.** A patch takes up to about 1 GB.

You'll type commands in a terminal. In Windows: open the Bifrost folder in File Explorer, click the address bar, type `powershell` and press Enter. A window opens in the right place.

## Step 1: stop your host

If Bifrost is running, click its terminal window and press **Ctrl+C**. Everyone online is signed out, bots too, so do this when nobody is playing.

## Step 2: make the patch

Type this, with your other client's folder after `--from` and a short name of your choice after `--name`:

```powershell
npm run patch -- --from C:/Gravity/RagnarokJP --name jro
```

Wait for it to finish (a minute or two). It ends with something like:

```
Found 116 looks this host lacks (112 headgear, 4 garments) and copied 3426 files into .bifrost\patch\jro.
Their costumes are items 100000 to 100133. Restart the host to use them.
```

Write down the item ids; they're the costumes you can give out.

Have more than one client? Make one patch for each, with a different name each time. Each new patch skips what the earlier ones already have, so you never get the same costume twice:

```powershell
npm run patch -- --from C:/Gravity/kro --name kro
```

## Step 3 (optional): add clothes colours for a job

Add `--palettes` and the job's name, as Bifrost shows it, to the same command. Several jobs go in one list, separated by commas:

```powershell
npm run patch -- --from C:/Gravity/RagnarokJP --name jro --palettes "Royal Guard,Assassin Cross"
```

A name matches every job that contains it, so "Royal Guard" also covers the gryphon and lion Royal Guards. Only colours your client doesn't already have are copied. The patch remembers your choice, so you don't need to type it again next time.

## Step 4: start your host

```powershell
npm start
```

(Add your usual options, such as `--bots 2000`.) The host loads the new costumes and rebuilds its item names; you'll see "Building the English text tables" this time.

## Step 5: try it

- **In the item previewer** (`http://127.0.0.1:8099/addons/item-previewer/`, opened with the game's invite): the new costumes are in the headgear and garment lists, and the new colours in the colour pickers.
- **In the game:** from an administrator account, type `@item 100000` (or any id the patch printed) and wear it.

If a colour still looks old, press **Ctrl+F5** to reload the page; browsers keep pictures for up to an hour.

## Renaming a costume

Most names come out fine, but you might want to change one. Each patch has a file for your own names:

1. Open the patch's folder: `.bifrost\patch\jro\` (or whatever you named it) inside the Bifrost folder.
2. Create or open `names.json` in Notepad.
3. Add a line for each costume, using the costume's **file name** (see below for how to find it) and the name you want:

   ```json
   {
    "c_usa_pis": "Costume Rabbit Hairpin",
    "c_kanahei_fam": { "name": "Costume Kanahei Family", "slots": ["top"] }
   }
   ```

   The second form also moves a headgear to another slot: `top`, `mid` or `low`.
4. Save, then restart the host.

To find a costume's file name, open the patch's `looks.json` in Notepad and search (Ctrl+F) for the costume's current name; its `sprite` is the file name. Names are at most 49 characters; longer ones get shortened.

Making the patch again keeps your `names.json`.

## Choosing what a patch brings in

Don't want everything? Leave costumes or hairstyles out by their file names (how to find one is in the section above), or `hairstyle` and its number. Your host must be stopped, or restarted afterwards.

Leave some out:

```powershell
npm run patch -- --name kro --skip "c_ab_hair_pk,hairstyle 44"
```

Take them back:

```powershell
npm run patch -- --name kro --keep "c_ab_hair_pk,hairstyle 44"
```

Or keep only a few and leave out everything else:

```powershell
npm run patch -- --name kro --only "c_ab_hair_pk,c_doram_headband"
```

(`--only ""` turns that off again.) `npm run patch -- --list` then shows, for example, `kro: 253 of 254 costumes`.

A costume you leave out keeps its item id, so if you take it back later it comes back as the same item. Characters who own a left-out costume keep the item, but it shows nothing until you take it back. Your choices are saved in the patch's `choose.json`, and making the patch again keeps them.

## Updating or removing a patch

- **Got a newer version of the other client?** Run the same command as in step 2 again. Costumes you already had keep their item ids, so nobody loses what they own; only new looks get new ids.
- **Remove a patch:** stop the host, delete its folder from `.bifrost\patch\`, and start the host again. Characters keep the items; see the Uninstall section for more details.
- **Bring a removed patch back:** make it again with the same command. Every costume gets its old item id back; see the Uninstall section for more details.
- **See your patches:** `npm run patch -- --list`.

## Uninstall

### Removing patches

Stop the host, delete the patch folders from `.bifrost\patch\` (one, or all of them), and start the host again.

- **Nobody loses anything.** The costumes stay in every inventory, cart and storage. Your game server never deletes items it doesn't recognise (its `item_check` setting is off).
- **They show as "Unknown Item"** while their patch is gone: a weightless item with no picture. A costume someone was wearing shows nothing, and nobody can wear one until the patch is back.
- **Nothing breaks.** "Unknown Item" is the game server's own normal way of handling an item it doesn't know.
- **The item names rebuild once** at the next start, without the patch's costumes.
- **Browsers may keep a patched colour for up to an hour**, until their saved copy expires.

### Bringing patches back

Make them again with the same commands. Every costume gets its old item id back, in whatever order you make the patches, so characters see their own costumes again and nothing turns into something else.

That works because Bifrost keeps a record of every id it ever gave, in `.bifrost\patch-ids.json`. Deleting patch folders doesn't touch it. **Never delete that file**, and copy it along with `.bifrost\patch\` if you move your patches to another Bifrost folder. Without it, patches made again could hand the same ids to different costumes, so characters would see the wrong costumes.

To switch patches off for a while, you don't need to delete anything: move the patch folders somewhere else and move them back later, or leave costumes out with `--skip` or `--only` (see "Choosing what a patch brings in").

### Removing the look patch feature itself

The look patch tool only runs when you use it: the patch command copies files and stops, and the host keeps one fixed list of patch file paths, read only when a browser asks for a picture. Nothing runs in the background, and nothing grows over time, so removing the feature leaves no memory leaks or slowdowns behind.

- **The costumes behave as when you remove patches:** "Unknown Item", still in every inventory, nothing broken.
- **Leftover files only take disk space:** `.bifrost\patch\`, `.bifrost\patch-server\` and `.bifrost\patch-ids.json`. Delete them, or keep them in case you bring the feature back; with `patch-ids.json` kept, the costumes come back with the same ids.
- **Remove it all at once.** The feature touches a few game-server files together: the folder `compose.yml` hands to the game server, the copy step in `rathena/start.sh`, the empty file in `rathena/Dockerfile`, and the import line at the end of `rathena/db/bifrost_item_db.yml`. Taking it out as one change (reverting it whole) removes all of them together, which is safe. Removing only some could leave the item table asking for a file that isn't there, and the game server would complain when it starts.

## Questions

**Do I need to keep the other client installed after patching?**
No. The patch is a full copy of what Bifrost uses from it. Keep it only if you'll make the patch again.

**Do my friends need the other client?**
No. Only your computer, the host, needs the patch.

**Do I need to rebuild Docker or anything?**
No. Restarting the host is enough.

**Some looks from the other client were left out. Why?**
A patch only takes looks it can draw. An install that never finished updating can be missing pictures, which would make blank costumes. If another client has the whole look, a patch from that one picks it up.

**Why can't I dye a new colour in the game?**
A colour shows in the game only if the server's dye settings let a player pick it. The item previewer shows them all.

**Why can't anyone pick the new hairstyles in the game?**
The server only allows hairstyles up to its own limit, 42 in Pre-Renewal. The new ones show in the item previewer, which lists every hairstyle the host has, but players can only pick them in the game after that limit is raised.

**Will bot players wear the new costumes?**
No. Bots stick to their own list.

**Which clients work?**
Any whose files aren't locked: jRO, kRO installs like the one this was made with, older kRO, and unlocked custom servers. Current official kRO data and many custom servers lock their files; the patch says so if it can't read them.

## Advanced

### What's in a patch folder

| File | What it is |
| --- | --- |
| `data/` | The copied pictures, icons and palettes, in the game's own layout. |
| `looks.json` | Everything the patch worked out: its costumes and their ids, the colours it copied and replaced. Made by the patch; don't edit it, as making the patch again rewrites it. |
| `names.json` | Your own names. Never touched by the patch. |
| `layer-priority.json` | The patch's client's headgear layer order, by accessory name. Made by the patch. |
| `choose.json` | What you left out (`skip`) or kept only (`only`): costume file names or `hairstyle <number>`. Never touched by the patch. |

`.bifrost/patch-ids.json` is the lasting id record: the block each patch name holds and the item id and look id every look was ever given, by kind and file name. It lives outside the patch folders so deleting one doesn't lose it. A look made again, by any patch, gets its recorded ids back, and ids and blocks once given are never given to anything else.

The host also writes `.bifrost/patch-server/items.yml` at each start: every patch's costume items, for the game server. None of these are committed; git ignores `.bifrost/`.

### `looks.json` in detail

- `looks`: one entry per costume: `kind` (headgear or garment), `sprite` (its file name), `view` (its look id in Bifrost), `id` (its item id), `name`, `slots`, and `origin`: where it came from (`file`, its look number in the other client as `view`, and `items`, that client's own items that wear it, with their ids and, where the client has English item tables, their names).
- `items`: the costume rows the game server loads (rAthena's item format).
- `accessories`, `robes`, `icons`: which picture each look id and item id uses.
- `palettes`, `paletteFiles`: the jobs you asked colours for, and how many files that copied.
- `replaces`: your client's palette files the patch replaces, because they don't fit their job's picture.
- `hairstyles`, `hairFiles`: the hairstyle numbers the patch added for each sex, and how many files they took (each head's two sprite files and its hair colours). Two patches never add the same hairstyle.
- `block`, `source`: the patch's id block and the folder it was made from.
- `layerEntries`: how many of the client's headgear layer entries the patch recorded.

### `layer-priority.json`

The patch's client's headgear layer order (its `tb_layer_priority` table), one entry per look, by the client's accessory name: `d` is the look's own number, `dir` its number for particular facings, and `sprite` its file name, where known. The locale build gives these to looks your client's own table leaves out, by matching the accessory name to your client's look, or the sprite to the patch's own look. Your client's entries and slot defaults always win, and the first patch made comes first when two patches list the same look. Your choices in `choose.json` don't change it: it's about looks your client already has, and a left-out patch look has nothing for an entry to land on. See `docs/SPRITE_LAYERS.md` for how the order works.

### How names are chosen

In order: rAthena's item with the same id as one of the other client's items for that look; rAthena's Renewal item with the same file name; the other client's own English item name; the file name made readable (`c_rocking_short_om` is "Costume Rocking Short (Brown)"); and for Korean file names, a numbered name like "Costume Headgear #30111". Your `names.json` beats all of them. For headgear rAthena doesn't know, the slot is guessed from the name (eyes are middle, hair and mouth items lower, the rest upper).

### Item ids and look ids

Each patch gets its own block of 1,000 item ids from 100000 (the first patch 100000-100999, the next 101000-101999) and 1,000 look ids from 30001. That keeps them clear of Bifrost's own items and of the ids Gravity gives official items. Before using an id, the patch checks rAthena's database, Bifrost's item table and the other patches. If a Bifrost update ever takes an id one of your costumes uses, the host leaves that costume out at start and names the item that took it; make the patch again to give it a free id.

### How colours are fixed

A clothes colour fits a job when it keeps most of the job picture's own 256 colours (a dye only changes the clothes). Your palette is replaced only when it keeps fewer than 32 and the other client's copy at least 128, and two patches never replace the same file.

### Where the code lives

All of it is in `addons/look-patches/server/`: `make.mjs` makes patches, `names.mjs` applies your names, `assets.mjs` reads patches after your install, `locale.mjs` adds them to the item names and tables, and `server.mjs` hands the costumes to the game server. `addons/look-patches/scripts/patch.mjs` is the command.
