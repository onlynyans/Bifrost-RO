# Look patches

A look patch adds headgear and garment costumes from another Ragnarok Online install, such as the Japanese client (jRO), an older Korean client (kRO) or an unencrypted custom server, to a Bifrost host. One command finds the looks your host's own install (usually the English iRO client) lacks, copies their pictures, names them and gives them item ids. After a restart they're costumes in the game. This is Bifrost's own addition; the original game has no such patches.

## What you need

- A host that already runs (`npm start`) at least once, so it knows its own game folder.
- The other install, with a readable, unencrypted GRF. It doesn't have to be complete or up to date.
- Disk space for the patch. A jRO patch is about 1 GB, mostly garments, which have a picture for every job.

## Step by step

1. **Stop the host.** Press Ctrl+C in the terminal where it runs. Everyone online is signed out, bots included.

2. **Make the patch.** Run it in the Bifrost folder, with the folder that holds the other install's GRF after `--from`:

   ```powershell
   npm run patch -- --from C:/Gravity/RagnarokJP --name jro
   ```

   `--name` is optional; without it the patch is named after the folder. It prints what it found, for example `Found 136 looks this host lacks (112 headgear, 24 garments) and copied 10261 files into .bifrost\patch\jro.` and the item ids of the new costumes.

3. **Start the host as usual:**

   ```powershell
   npm start
   ```

   (Add your usual options, such as `--bots 2000`.) The host loads the costumes into the game server, restarting it if it was already running, and rebuilds the English text tables, so you'll see "Building the English text tables" again.

4. **Check that it worked.** From an administrator account, use `@item <id>` with one of the ids the command printed, and wear it. The host's log also says how many costumes it loaded when the game server restarted for them.

`npm run patch -- --list` shows the patches you have.

## Renaming costumes

Each costume's name comes from, in order:

1. rAthena's item with the same id as one of the other install's items that wear the look (rAthena's database is in English);
2. rAthena's Renewal item that uses the same picture file;
3. the other install's own English item name, where it has English item tables (some kRO installs carry an English patch's tables);
4. the picture's file name, made readable: `c_rocking_short_om` is "Costume Rocking Short (Brown)";
5. for a file name in Korean, a numbered name such as "Costume Headgear #30111".

`looks.json` records where every look came from, under `looks`, as `origin`: its file name in the other install (`file`), its look number there (`view`), and that install's items that wear it (`items`, each an `id` and, where the install's tables are English, a `name`). Those are the ids to look up when you want to know which original item a costume copies.

To change any of them, write a `names.json` in the patch's folder (`.bifrost/patch/<name>/names.json`), keyed by the picture's file name:

```json
{
 "c_usa_pis": "Costume Rabbit Hairpin",
 "c_kanahei_fam": { "name": "Costume Kanahei Family", "slots": ["top"] }
}
```

`slots` (`top`, `mid` or `low`) moves a headgear to other slots. The file names are in the patch's `looks.json`, under `looks`. Restart the host to use your names; making the patch again keeps the file. rAthena keeps at most 49 characters of a name, so longer names lose their bracket, then their end.

## Clothes colours

A patch can also bring a job's clothes colours (dye palettes) your install lacks. Name the jobs, as the host shows them, with `--palettes`:

```powershell
npm run patch -- --from C:/Gravity/RagnarokJP --name jro --palettes "Royal Guard"
```

Several jobs go in one list, separated by commas. A name matches every job that contains it, so "Royal Guard" also takes the gryphon and lion Royal Guards. Only colours your install doesn't have are copied. Making the patch again without `--palettes` keeps the jobs you chose before. A colour shows in the game only if rAthena's dye settings let a player pick it; the item previewer shows them all.

The job names come from the host's job table, so start the host once before using `--palettes`.

A patch also fixes clothes colours your install has but that don't fit its own job sprites, without being asked. Some installs carry palettes made for an older drawing of a body (the iRO Dancer's recolour the wrong parts). When the other install's copy of such a palette fits your body sprite, the patch carries it and the host uses it in place of your install's. Only clear cases count: your palette must keep fewer than 32 of the sprite's 256 colours, and the other install's at least 128. The patch lists them in `looks.json` under `replaces`, and two patches never replace the same file. Browsers keep palettes for up to an hour, so reload the page with Ctrl+F5 after the restart if a colour still looks wrong.

## Where things live

| Where | What |
| --- | --- |
| `.bifrost/patch/<name>/` | One patch: the copied pictures, `looks.json` (its looks, ids and costume rows) and your `names.json`. |
| `.bifrost/patch-server/items.yml` | Every patch's costume rows, which the host writes for the game server at each start. |
| `server/patch/` | All of the code: `make.mjs` makes patches, `names.mjs` applies your names, `assets.mjs` reads them after the install, `locale.mjs` adds them to the text tables, `server.mjs` hands the costumes to the game server. |

None of these folders are committed; git ignores `.bifrost/`.

## FAQ

**Do my friends need the other install too?**
No. The host sends every game picture to the players' browsers, so only the host's computer needs the patch.

**Do I need to keep the other install after patching?**
No. The patch is a full copy of what Bifrost uses from it. Keep it only if you'll make the patch again.

**Do I need to run `docker compose build`?**
No. The costumes reach the game server through a file the host writes at each start, not through the image.

**Which item ids do patches use?**
Each patch gets its own block of 1,000 item ids from 100000 (the first patch 100000-100999, the next 101000-101999) and its own block of look ids from 30001. That keeps them away from Bifrost's own items and from the ids Gravity gives official items. Before using an id, the command checks rAthena's database, Bifrost's item table and the other patches.

**What if a Bifrost update later uses an id one of my costumes has?**
The host leaves that costume out at start and says which item took its id. Make the patch again: the costume gets a free id. A character who owned it under the old id loses it, which is why the host never moves ids by itself.

**I made the patch again. Do my costumes keep their ids?**
Yes. A look the patch had before keeps its look id and item id; only new looks get new ones.

**Some looks of my other install were left out. Why?**
A patch takes only looks it can draw: a picture file (`.spr`) with its motion file (`.act`) beside it. An install that never finished patching can hold a look's motion files alone, which would make a blank costume. A later patch from another install that has the whole look picks it up.

**Can I have several patches?**
Yes, one per install, each with its own name. A look one patch already has is left out of the next.

**What about current kRO, or a custom server's GRF?**
Current kRO data uses kRO's protected archive encryption (since 2025), and many custom servers encrypt or scramble their GRFs. Bifrost reads only unencrypted GRFs, so the command says it can't read those. An older kRO install, or an unencrypted custom GRF, works like jRO.

**Will bot players wear patch costumes?**
No. Bots wear costumes from a fixed list (`server/bots/builds.mjs`).

**Why do some slots look wrong?**
For costumes rAthena doesn't name, the slot is guessed from the file name (eyes are middle, hair and mouth items are lower, the rest upper). A wrong slot changes which other headgear it blocks, not how it looks. Fix it with `slots` in `names.json`.

**How do I remove a patch?**
Stop the host, delete its folder under `.bifrost/patch/`, and start the host again. Characters keep the items, but they're no longer drawn or named.
