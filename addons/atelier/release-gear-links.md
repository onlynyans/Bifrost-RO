# Gear links

Marker: `gear links`

**Status:** on branch `claude/gear-links`, built on `claude/understood-voices`. Not merged or released. Tried in the test world on 2026-12-16: a whispered answer, a public answer of three messages with several pieces and costumes, the item window from a link, a click beside a whisper's link, and rAthena's own `@iteminfo` links.

When a bot answers a question about its gear ("what weapon is that?"), the gear it names is a link: "It's a [+10 Zweihander] with two Abysmal Knight Cards in it." Clicking it opens the item window that card drops open, showing that exact piece with its refine and cards. It works in public chat, whispers and party chat. In a whisper, a click on the link opens the item, and a click anywhere else on the line still answers.

The link is the original client's item link, the code rAthena itself writes (`create_item_link` in its `src/map/itemdb.cpp`). So the items rAthena names in the answers of `@iteminfo`, `@mobinfo`, `@whodrops` and its other commands become links too; before this they showed as code.

## For hosts

- **Settings:** in the admin page's Town talk page, under "6. Being understood": "Make the gear a bot names in an answer a link that opens the item" (`understood.links` in the society's `settings.json`). On by default. It does nothing while Being understood is off. A change reaches the bots within about 5 seconds.
- **Turn it off:** untick that setting. The bots then answer in words alone, as before. Links that rAthena writes are still read.
- **Remove it:** untick it, delete the two lines marked "gear links" in `client/index.html`, take back the marked lines listed under **Changed**, and delete every file under **Added**. Deleting `addons/` removes it with the rest of Atelier.
- **Players' pages:** a page left open since before the update shows the code instead of the name until it is reloaded.

## How it works

- The bot's answer is chosen, filled and split into messages exactly as before. As each message is said, each piece of gear a gear slot named becomes its link, in the order they are said, while the message stays within what the chat takes (200 characters, less "name : " outside whispers). A piece with no room stays words, so a link never costs a bot its line or adds a message.
- Cards named after a piece stay words: the piece's window lists them. Asked about its cards, a bot links each card it names once. A card counted ("two Abysmal Knight Cards") stays words.
- A costume is linked by the words the bot says ("Bunny Band"), and opens the costume.
- In the browser, a message's codes are turned into the item's words before the game handles it, so the words over a head, a chat room and the saved chat read as words. Its line in the chat gets the links. A message naming an item whose name isn't loaded yet waits for it (3 seconds at most), and the chat that comes after it waits behind it.
- A code naming an item the install doesn't know shows as "Unknown Item #id" and opens nothing. A code with an impossible refine (above +20) is left as it came.

## Known gaps

- With a card in every piece, about 1 piece in 10 stays words in public chat (about 1 in 50 in a whisper). Without cards, about 1 in 50.
- A bot doesn't know an item's look number, so its links carry 0 there. The original client uses it for a picture of the item; this client doesn't.
- Players can't send links of their own yet. The reading side is the same; sending needs a way to put an item in the chat box.

## Added

- `addons/atelier/web/item-link.mjs`: the item link's code: writing and reading it, as rAthena writes it for PACKETVER 20220406.
- `addons/atelier/web/chat-links.mjs`: the reader of links in the chat.
- `addons/atelier/web/gear-links.mjs`: the page's file, which gives the reader the game and the owner's chat words.
- `addons/atelier/server/society/understand/links.mjs`: a bot's gear in its answer as links, where there is room.
- `addons/atelier/test/gear-links.test.mjs`: its tests.
- `addons/atelier/release-gear-links.md`: this file.

## Changed

- `client/index.html`: one script tag that loads the page's file.
- `client/main.mjs`: one line hands each map event to the reader before the game applies it; one line passes a link's piece to the item window.
- `client/ui/hud.mjs`: one line draws a whisper's links, keeping the click that answers it.
- `client/ui/card-window.mjs`: a link's click hands over the piece as well as its id, and the window shows its refine and cards (four marked lines; card drops call it with an id alone, as before).
- `addons/atelier/server/society/understand/truth.mjs`: `gearPieces` and `gearFilled`, the pieces a bot wears and the text its gear slots were filled with.
- `addons/atelier/server/society/understand/answer.mjs`: a gear answer carries them.
- `addons/atelier/server/society/understand/index.mjs`: an answer's gear becomes links as it is said.
- `addons/atelier/server/society/understand/settings.mjs`: the `links` setting.
- `addons/atelier/admin/talk.html`, `addons/atelier/admin/talk-draft.js`: its switch on the Town talk page.
- `addons/atelier/test/addons.test.mjs`, `addons/atelier/test/society-state.test.mjs`, `addons/atelier/test/talk-actions.test.mjs`: Atelier has a web folder now, and the new setting.
- `addons/atelier/test/understand-live.test.mjs`: reads a bot's links back as words, and checks the link it sent.
- `addons/README.md`: Atelier's row names its gear links.
