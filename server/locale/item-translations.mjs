// English text for item description lines that the installed English table (ROenglishRE) never translated.
// They are Korean (CP949) or, for the 20th anniversary cakes, Japanese (Shift-JIS). Keys are item ids, then
// the 0-based line number inside the item's description; a null value removes a line that was folded into
// the one before it. The builder fails when a Korean or Japanese line has no entry here.
//
// Item 1864 and 13409 name skills and effects that exist only on this server; the wording follows the
// Korean names literally.

const fork = await import(new URL("../fork/upstream.mjs", import.meta.url).href).then(module => module.hooks, error => { if (error?.code !== "ERR_MODULE_NOT_FOUND" || error.url !== new URL("../fork/upstream.mjs", import.meta.url).href) console.warn(`Bifrost fork: off (${error?.message ?? error})`) }) // Bifrost fork: its own item text joins the table below (server/fork/upstream.mjs); without it, his own.
const mineral = "Take it to the Mysterious Person and you may receive something special."
const eggScroll = "They say various wondrous items come out when it is used."
const hours = count => `A box that yields a %s commemorative coin. Note that the coin lasts ${count} after the box is opened.`
const coinBox = (kind, count) => ({ 0: hours(count).replace("%s", kind) })
const summerBox = {
  0: "One day, out of the blue, a gift falls from the sky onto you, who are enjoying Ragnarok right now...! In small print there is something that reads like a typical movie trailer tagline.",
}
const mysteriousEgg = { 0: "A mysterious egg-shaped bundle. It is large and heavy.", 1: "It seems to contain various items." }
const cakeBox = (amount, size, weight) => ({
  0: `A ${size}box containing ${amount}`,
  1: "20th Anniversary Poring Cakes.",
  2: "Enjoy them before they expire.",
  4: "[20th Anniversary Cake BOX] disappears",
  5: "automatically 168 hours",
  6: "after you receive it.",
  8: "[20th Anniversary Poring Cake] disappears",
  9: "automatically 72 hours after",
  10: "you open the [20th Anniversary Cake BOX].",
  11: null,
  13: "[20th Anniversary Cake BOX] can only be sold to NPCs or moved to the warehouse.",
  15: `Weight : ${weight}`,
})

export const itemTranslations = new Map(Object.entries({
  1864: {
    0: "A knuckle said to have been used by an ancient hero.",
    1: "Its structure seems different from ordinary knuckles, but it is specialized in subduing enemies in a single blow.",
    5: "Increases Long Range Physical damage by 4%.",
    8: "Increases Explosive Buckshot damage by 10%.",
    11: "Decreases the Explosive Buckshot Cooldown by 1 sec.",
  },
  5566: { 0: "A mask of the Tiger-Taming Arhat." },
  6005: { 0: "Delicious white rice cake. It tastes even better made into rice cake soup." },
  6006: { 0: "A box containing neatly wrapped rice cakes." },
  6007: {
    0: "Faithfully recreates the home cooking of Scholar Hyul's mother.",
    1: "Relatives who remember that taste would surely love it.",
    2: "This item is deleted when the event ends.",
  },
  7484: { 0: "An orb that symbolizes a hero. Its glittering golden light is dazzling." },
  7637: { 0: "A Gift Box made for Father's Day 2010." },
  7757: { 0: "Ore refined from pure Mithril ore. They say any armor will be refined successfully if Mithril is used." },
  7758: { 0: "A legendary metal said to be found only in shooting stars that fall from the sky. They say any weapon will be refined successfully if this metal is used." },
  7759: { 0: "A geologist's report form with columns for coordinates, temperature and remarks." },
  7777: { 0: "A beautiful box decorated with carvings worked in gold. They say you may get a rare item when you open it, but it is locked tight." },
  7778: { 0: "A beautiful box decorated with carvings worked in silver. They say you may get a rare item when you open it, but it is locked tight." },
  7827: { 0: "An appraisal certificate that tells whether a mineral is genuine. It seems to expire, so use them as you collect them." },
  7859: { 0: mineral },
  7961: { 0: "Take it to the World Tour NPC to receive a weapon as a reward." },
  7970: { 1: "A single letter with these words written on it." },
  7971: { 1: "A single letter with these words written on it." },
  7972: { 3: "A letter bearing the oath of the young man who speaks these words." },
  9956: {
    0: "A commemorative cake modeled on a Poring,",
    1: "made to celebrate the 20th anniversary.",
    2: "Many layers of fluffy sponge cake",
    3: "with cream and jam sandwiched between,",
    4: "all coated in ruby chocolate.",
    5: null,
    6: null,
    7: "A luxurious cake.",
    9: "Refined and light with a soft texture,",
    10: "you can easily eat",
    11: "a whole cake by yourself.",
    12: "Enjoy it before it expires.",
    14: "Restores 3% of HP and SP.",
    16: "[20th Anniversary Poring Cake] can only be sold to NPCs or moved to the warehouse.",
    18: "Weight : 3",
  },
  9957: cakeBox(50, "", 150),
  9958: cakeBox(150, "large ", 450),
  12294: coinBox("rusty", "1 hour"),
  12295: coinBox("ordinary", "1 hour"),
  12296: coinBox("shiny", "1 hour"),
  12297: coinBox("shiny", "2 hours"),
  12313: {
    0: "A card imbued with an angel's protective power. Use it on someone you are grateful to and show your thanks.",
    1: "Cannot be used on yourself. It can only be used on others.",
  },
  12407: { 0: "A neatly wrapped Gift Box. There is no telling what is inside." },
  12799: { 0: "A neatly wrapped Gift Box. There is no telling what is inside." },
  12479: { 4: "Teleport and Heal can be used.", 5: "Casting cannot be interrupted.", 14: "Star Emperor and Soul Reaper classes" },
  12489: { 0: "A box with a gift inside. You will not know what it contains until you open it." },
  12587: summerBox,
  12588: summerBox,
  12589: summerBox,
  12740: { 0: "A scroll dropped by Thor, the god of thunder. When used, STR +20 lasts for 1 minute." },
  12741: { 0: "A scroll left behind by the goddess Freya. When used, INT +20 lasts for 1 minute." },
  12923: { 0: "A box containing 1 sleek-shaped Pet Egg Scroll." },
  12924: { 0: "A box containing 1 transparent Pet Egg Scroll." },
  12926: { 0: `A scroll shaped like a transparent pet egg. ${eggScroll}` },
  12931: { 1: "A box containing 1 strangely shaped Pet Egg Scroll." },
  12932: { 1: `A scroll shaped like a sturdy pet egg. ${eggScroll}` },
  12933: { 1: `A scroll shaped like an ordinary pet egg. ${eggScroll}` },
  12934: { 1: `A scroll shaped like a strange pet egg. ${eggScroll}` },
  13409: { 3: "8% chance to destroy 45% of the target's SP on hit." },
  13425: { 0: "A sword that travelers on the world tour long to own." },
  13709: { 0: "A splendid box that shines golden." },
  14393: { 0: "A box containing a Universal Amulet.", 1: "It can break any seal." },
  14449: mysteriousEgg,
  14450: mysteriousEgg,
  100210: { 4: "Shadowdecon x50" },
  101070: { 8: "(This item will be deleted at the regular maintenance on October 20.)" },
  1001625: { 0: "A grass that grows in Lunaforma." },
  // The client table lost this line to a missing font ("?? ??? 5% ??."); the card's script reduces variable cast time by 5%.
  300643: { 0: "Reduces variable cast time by 5%." },
  // The link markup around the Ninja entry is broken in the client table and leaves "[Ninja<INFO]>alberta.gat,168,138,0,100,0,0".
  25098: { 10: "[Ninja]" },
}).map(([id, lines]) => [Number(id), new Map(Object.entries(lines).map(([line, text]) => [Number(line), text]))]))
fork?.withForkItemTranslations(itemTranslations) // Bifrost fork: its translations for the iRO client's own item table, added in place (fork/locale/items.mjs).
