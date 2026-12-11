// @ts-check
// Bifrost fork, more bot classes (phase A): the builds of the four transcendent classes the owner's roster lacks,
// Whitesmith, Stalker, Clown and Gypsy, with rAthena's names and job ids. Each starts from its parent's build as the
// owner wrote it (his `jobs`, passed in, never copied), adds the transcendent skills and their prerequisites, and
// carries its own fight (fight.mjs). Nothing here runs at import; `classBuilds` is called by index.mjs at run time.
//
// Ids, levels, slots and who may wear what: rAthena's db/pre-re/item_db_equip.yml at the commit rathena/Dockerfile
// pins. Skill prerequisites: db/pre-re/skill_tree.yml there. Every piece is wearable at Level 70, the lowest
// transcendent level (builds.mjs levelBands), or has a stand-in that does not ask for the job's line, so the owner's
// `jobLines` and `equipLevels` need nothing for these four.
import { fightFor, whileHidden } from "./fight.mjs"

/** The owner's class each new class plays over in his roster (the fork is an add-on: his files hold only his classes). */
export const parentOf = Object.freeze({ Whitesmith: "Blacksmith", Stalker: "Rogue", Clown: "Bard", Gypsy: "Dancer" })

/** The new classes' job ids (rAthena src/common/mmo.hpp, enum e_job). */
export const classIds = Object.freeze({ Whitesmith: 4011, Stalker: 4018, Clown: 4020, Gypsy: 4021 })

// Skill ids the builds add (db/pre-re/skill_db.yml).
const id = Object.freeze({
  incCarry: 36, pushcart: 39, hiltBinding: 105, cartRevolution: 153, changeCart: 154, crazyUproar: 155,
  cartBoost: 387, cartTermination: 485, maxOverthrust: 486,
  doubleAttack: 48, improveDodge: 49, hiding: 51, stealCoin: 211, tunnelDrive: 213, raid: 214,
  stripWeapon: 215, stripShield: 216, stripArmor: 217, stripHelm: 218, rejectSword: 390, fullStrip: 476,
  arrowShower: 47, musicalStrike: 316, dissonance: 317, assassinCross: 320, throwArrow: 324, uglyDance: 325,
  concentration: 45, arrowVulcan: 394, tarot: 489,
  mammonite: 42, hammerFall: 110, adrenaline: 111, overthrust: 113,
})

/**
 * The four builds, from the owner's tables. `jobOf` finds his parent builds; `cards` and `wear` are his card ids
 * and equipment masks (bots/builds.mjs). A parent he no longer has leaves its class out.
 * @param {{ jobOf: (name: string) => any, cards: Record<string, number>, wear: Record<string, number> }} owner
 * @returns {any[]}
 */
export function classBuilds({ jobOf, cards, wear }) {
  const gear = (/** @type {number} */ itemId, refine = 0, /** @type {number[]} */ ...slotCards) => ({ id: itemId, refine, cards: slotCards })
  const weapon = (/** @type {number} */ itemId, refine = 10, /** @type {number[]} */ ...slotCards) => ({ id: itemId, equip: wear.rightHand, refine, cards: slotCards })
  const valkyrja = gear(2115, 9, cards.hodremlin) // +9 Valkyrja's Shield [Hodremlin] (level 65)
  const nydhorgg = gear(2554, 9, cards.raydric) // +9 Nydhorgg's Shadow Garb [Raydric] (90; stand-in Skin of Ventus for any job)
  const diabolusBootsStr = gear(2433, 9, cards.firelockSoldier) // +9 Diabolus Boots [Firelock Soldier] (transcendent)
  const performerGear = {
    shield: valkyrja,
    armor: gear(2374, 9, cards.marc), // +9 Diabolus Robe [Marc] (55; Bard and Dancer may wear it, transcendent only)
    garment: nydhorgg, shoes: gear(2423, 0), // +0 Variant Shoes (85; stand-in Diabolus Boots)
    accLeft: gear(2729, 0, cards.phen), // Diabolus Ring [Phen]: Arrow Vulcan's 3.8 s cast is not cut by hits
    accRight: gear(2671, 0, cards.zerom), // Bow Thimble [Zerom] (65)
    headTop: gear(5123, 9, cards.marduk), headMid: gear(5325, 0), headLow: gear(5574, 0), // Ulle's Cap [Marduk], Robo Eye, Well-Chewed Pencil
    stats: [20, 45, 55, 75, 99, 10], // DEX leads: instruments and whips take their ATK from DEX in rAthena
    lightArrows: true, // 800 Arrows: Arrow Vulcan and Musical Strike or Slinging Arrow each use one
  }
  /** @type {Record<string, (parent: any) => any>} */
  const make = {
    Whitesmith: parent => ({
      name: "Whitesmith", id: classIds.Whitesmith, jobLevel: 70, archetype: "melee", cart: true,
      // Cart Termination has IgnoreAtkCard, so Zipper Bear (+30 ATK to every hit, and a Merchant-line weapon that
      // Over Thrust cannot break: item_db_etc.yml 4281) serves the build better than Abysmal Knight.
      weapon: weapon(1311, 10, cards.zipperBear, cards.zipperBear), // +10 Vecer Axe (transcendent, level 50)
      shield: valkyrja, armor: gear(2375, 9, cards.porcellio), // +9 Diabolus Armor [Porcellio] (55)
      garment: nydhorgg, shoes: diabolusBootsStr,
      accLeft: gear(2729, 0, cards.mantis), accRight: gear(2789, 0, cards.mantis), // Diabolus Ring, Bradium Ring (60)
      headTop: gear(5208, 9, cards.vanberk), headMid: gear(5389, 0), headLow: gear(5361, 0), // Rideword Hat, Angel Spirit, Gangster Scarf
      stats: [95, 40, 60, 15, 90, 10], // DEX 90 turns on the Vecer Axe's +5 CRIT and +15% Mammonite
      skills: [
        ...parent.skills,
        [id.pushcart, 10], [id.cartRevolution, 1], [id.changeCart, 1], [id.cartBoost, 1], [id.cartTermination, 10],
        [id.maxOverthrust, 5], [id.crazyUproar, 1],
      ],
      // Not Full Adrenaline Rush (459): skill_db.yml marks it IsSpirit, a Soul Link skill no bot can have.
      requires: {
        ...parent.requires,
        [id.pushcart]: [[id.incCarry, 5]],
        [id.cartBoost]: [[id.pushcart, 5], [id.cartRevolution, 1], [id.changeCart, 1], [id.hiltBinding, 1]],
        [id.cartTermination]: [[id.mammonite, 10], [id.hammerFall, 5], [id.cartBoost, 1]],
        [id.maxOverthrust]: [[id.overthrust, 5]],
      },
    }),
    Stalker: parent => ({
      name: "Stalker", id: classIds.Stalker, jobLevel: 70, archetype: "melee",
      weapon: weapon(13038, 10, cards.abysmalKnight, cards.abysmalKnight, cards.skeletonWorker), // +10 Dagger of Hunter (Back Stab +20%)
      shield: valkyrja, armor: gear(2375, 9, cards.porcellio), garment: nydhorgg, shoes: diabolusBootsStr,
      accLeft: gear(2729, 0, cards.zerom), accRight: gear(2789, 0, cards.mantis),
      headTop: gear(5123, 9, cards.vanberk), headMid: gear(5325, 0), headLow: gear(5361, 0), // Ulle's Cap [Vanberk], Robo Eye, Gangster Scarf
      stats: [75, 90, 45, 10, 90, 15], // DEX raises Full Divestment's chance (skill.cpp skill_strip_equip)
      skills: [
        ...parent.skills,
        [id.doubleAttack, 10], [id.improveDodge, 10], [id.hiding, 10], [id.tunnelDrive, 5], [id.raid, 5],
        [id.stripWeapon, 5], [id.stripShield, 5], [id.stripArmor, 5], [id.stripHelm, 5], [id.fullStrip, 5], [id.rejectSword, 5],
      ],
      requires: {
        ...parent.requires,
        [id.stripWeapon]: [[id.stripArmor, 5]],
        [id.stripShield]: [[id.stripHelm, 5]],
        [id.stripArmor]: [[id.stripShield, 5]],
        [id.stripHelm]: [[id.stealCoin, 2]],
        [id.fullStrip]: [[id.stripWeapon, 5], [id.stripShield, 5], [id.stripArmor, 5], [id.stripHelm, 5]],
        [id.rejectSword]: [[id.stripWeapon, 1]],
      },
    }),
    Clown: parent => ({
      name: "Clown", id: classIds.Clown, jobLevel: 70, archetype: "utility", sex: "M", ...performerGear,
      weapon: weapon(1926, 10, cards.archerSkeleton, cards.abysmalKnight), // +10 Harp of Nepenthes (transcendent, 60)
      skills: [...parent.skills, [id.arrowShower, 5], [id.arrowVulcan, 10], [id.assassinCross, 10], [id.tarot, 5]],
      requires: {
        ...parent.requires,
        [id.arrowVulcan]: [[id.arrowShower, 5], [id.musicalStrike, 1]],
        [id.assassinCross]: [[id.dissonance, 3]],
        [id.tarot]: [[id.concentration, 10], [id.dissonance, 3]],
      },
    }),
    Gypsy: parent => ({
      name: "Gypsy", id: classIds.Gypsy, jobLevel: 70, archetype: "utility", sex: "F", ...performerGear,
      weapon: weapon(1979, 10, cards.archerSkeleton, cards.abysmalKnight), // +10 Stem of Nepenthes (transcendent, 60)
      skills: [...parent.skills, [id.arrowShower, 5], [id.arrowVulcan, 10], [id.tarot, 5]],
      requires: {
        ...parent.requires,
        [id.arrowVulcan]: [[id.arrowShower, 5], [id.throwArrow, 1]],
        [id.tarot]: [[id.concentration, 10], [id.uglyDance, 3]],
      },
    }),
  }
  const builds = []
  for (const [name, build] of Object.entries(make)) {
    const parent = jobOf(parentOf[/** @type {keyof typeof parentOf} */ (name)])
    if (!parent) continue
    builds.push({ ...build(parent), fight: fightFor(name), ...(name === "Stalker" ? { whileHidden } : {}) })
  }
  return builds
}
