# Gear links

Marker: `gear links`

**Status:** on branch `claude/gear-links`, on `mine` at 915abff9 (the voiced answers are in `mine`). Not merged or released. Tried in the test world on 2026-12-16: a whispered answer, a public answer of three messages with several pieces and costumes, the item window from a link, a click beside a whisper's link, and rAthena's own `@iteminfo` links. Players' own links, the same day: Shift and a click on a worn Knife, and on a Cotton Shirt in the bag and in storage, sent in public chat and in whispers, and shown as links in the player's own lines. Sharing from the cart is covered by the tests only. After the lead's review: Shift and a click and Shift and a double-click on Red Potions (none drunk; a plain double-click drinks one) and on the worn Knife (it stays on), one label each; a whisper with a link at 182 characters arrived whole and linked at another player, and one with two links kept the second as words.

When a bot answers a question about its gear ("what weapon is that?"), the gear it names is a link: "It's a [+10 Zweihander] with two Abysmal Knight Cards in it." Clicking it opens the item window that card drops open, showing that exact piece with its refine and cards. It works in public chat, whispers and party chat. In a whisper, a click on the link opens the item, and a click anywhere else on the line still answers.

Players link their own items the way the original client does: hold Shift and click an item in the bag, the equipment window, storage or the cart, and its name goes into the chat box as "[+7 Buckler]". When the message is sent, that name becomes the item's link, so everyone sees the exact piece. A bot asked about a linked item understands it as the name it shows.

The link is the original client's item link, the code rAthena itself writes (`create_item_link` in its `src/map/itemdb.cpp`). So the items rAthena names in the answers of `@iteminfo`, `@mobinfo`, `@whodrops` and its other commands become links too; before this they showed as code.

## For hosts

- **Settings:** in the admin page's Town talk page, under "6. Being understood": "Make the gear a bot names in an answer a link that opens the item" (`understood.links` in the society's `settings.json`). On by default. It does nothing while Being understood is off. A change reaches the bots within about 5 seconds.
- **Turn it off:** untick that setting. The bots then answer in words alone, as before. Links that rAthena writes and links that players send still work.
- **Remove it:** untick it, delete the two lines marked "gear links" in `client/index.html`, take back the marked lines listed under **Changed**, and delete every file under **Added**. Deleting `addons/` removes it with the rest of Atelier.
- **Players' pages:** a page left open since before the update shows the code instead of the name until it is reloaded.

## How it works

- The bot's answer is chosen, filled and split into messages exactly as before. As each message is said, each piece of gear a gear slot named becomes its link, in the order they are said, while the message stays within what the chat takes (200 characters, less "name : " outside whispers). A piece with no room stays words, so a link never costs a bot its line or adds a message.
- Cards named after a piece stay words: the piece's window lists them. Asked about its cards, a bot links each card it names once. A card counted ("two Abysmal Knight Cards") stays words.
- A costume is linked by the words the bot says ("Bunny Band"), and opens the costume.
- In the browser, a message's codes are turned into the item's words before the game handles it, so the words over a head, a chat room and the saved chat read as words. Its line in the chat gets the links. A message naming an item whose name isn't loaded yet waits for it (3 seconds at most), and the chat that comes after it waits behind it. Server lines without a link don't wait (some are hidden lines the game reads and never shows). Before a map change, leaving a chat room or a sign-out, what waits is let through at once as words without links, so a line is never shown in the next character's session or over a head after its room is gone. A message that fails to be read is let through as it came, and the rest still come.
- **A player's link:** Shift and a click on an item in the bag, the equipment window, storage (a guild's too) or the cart puts its label in the chat box, at the cursor, if the box has room (150 characters). While Shift is held over an item, the game never sees the click or a double-click: Shift and a double-click on a potion doesn't drink it, on worn gear doesn't take it off, and puts the label in once. An item not identified can't be shared. On sending, each label put there this way becomes the item's link while the message has room (200 characters less "name : "). A label with no room, or one the player changed or typed by hand, is sent as words. The player's own line in the chat, a sent whisper included, shows the links.
- **No hooks for sharing:** a player's own links add no line to the owner's files. The page's script (loaded by the script tag that reading needs anyway) listens for Shift and a click and for the chat box's sending, before the game's own handlers.
- **Bots and players' links:** Being understood reads a player's links as the words they show before it understands a message ("is +7 Buckler good?").
- **The owner's own bot replies:** in public chat, party chat and whispers, a player's links reach his replies (his AI's among them) as the words they show. Being understood's three marked lines in his chat handlers hand Atelier the same message his code reads next, and Atelier turns the codes into words in it. No new hook does this. It happens while Being understood or his AI is switched on. With both off, the message isn't read at all, as before.
- A code naming an item the install doesn't know shows as "Unknown Item #id" and opens nothing. A code with an impossible refine (above +20) is left as it came.

## Known gaps

Every workaround that is there because Atelier adds no hook in that spot carries the comment `HOOK-LIMITED:` in the code, with what it does instead and the fix a hook would allow. `git grep HOOK-LIMITED` lists them, for a patch to the owner that could swap them for hooks.

- With a card in every piece, about 1 piece in 10 stays words in public chat (about 1 in 50 in a whisper). Without cards, about 1 in 50.
- A bot doesn't know an item's look number, so its links carry 0 there. The original client uses it for a picture of the item; this client doesn't.
- A trade window and shops don't share items.
- **Guild chat has no links from players.** A player's shared items are sent there as the words they show ("[Knife]"), in a line starting with `$` and in the Guild channel alike. The owner's guild handler hands a message straight to his AI, with no line of Atelier's before it, so a link would reach his AI as code. Bots' answers never go to guild chat, and links rAthena writes there are still read.

## Added

- `addons/atelier/web/item-link.mjs`: the item link's code: writing and reading it, as rAthena writes it for PACKETVER 20220406.
- `addons/atelier/web/chat-links.mjs`: the reader of links in the chat.
- `addons/atelier/web/share-links.mjs`: a player's own item in the chat box, and its link on sending.
- `addons/atelier/web/gear-links.mjs`: the page's file, which gives the reader and the sharing the game and the owner's chat words, and listens for Shift and a click on an item.
- `addons/atelier/server/society/understand/links.mjs`: a bot's gear in its answer as links, where there is room, and a player's links read as words.
- `addons/atelier/test/gear-links.test.mjs`: its tests.
- `addons/atelier/release-gear-links.md`: this file.

## Changed

- `client/index.html`: one script tag that loads the page's file.
- `client/main.mjs`: one line hands each map event to the reader before the game applies it; one line passes a link's piece to the item window.
- `client/ui/hud.mjs`: one line draws a whisper's links, keeping the click that answers it.
- `client/ui/card-window.mjs`: a link's click hands over the piece as well as its id, and the window shows its refine and cards (four marked lines; card drops call it with an id alone, as before).
- `addons/atelier/server/society/understand/truth.mjs`: `gearPieces` and `gearFilled`, the pieces a bot wears and the text its gear slots were filled with.
- `addons/atelier/server/society/understand/answer.mjs`: a gear answer carries them.
- `addons/atelier/server/society/understand/index.mjs`: an answer's gear becomes links as it is said, and a player's links are read as words before a message is understood.
- `addons/atelier/server/society/observe.mjs`, `addons/atelier/server/society/index.mjs`: a player's links read as words in the message the owner's code goes on with, while Being understood or his AI is on.
- `addons/atelier/server/society/understand/settings.mjs`: the `links` setting.
- `addons/atelier/admin/talk.html`, `addons/atelier/admin/talk-draft.js`: its switch on the Town talk page.
- `addons/atelier/test/addons.test.mjs`, `addons/atelier/test/society-state.test.mjs`, `addons/atelier/test/talk-actions.test.mjs`: Atelier has a web folder now, and the new setting.
- `addons/atelier/test/understand-live.test.mjs`: reads a bot's links back as words, and checks the link it sent.
- `addons/README.md`: Atelier's row names its gear links.
