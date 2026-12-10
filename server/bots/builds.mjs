// Bot builds, roster planning, and SQL provisioning for Pre-Renewal Ragnarok Online.
//
// Each job carries full, job-valid Pre-Renewal BIS equipment (+9/+10 carded weapons, shields, armors,
// garments, footgear, accessories, and headgears), a balanced stat spread, authentic class skills
// (including Basic Skill Lv.9 so bots can sit, emote, join parties, and trade), and a weight-safe
// supply kit (<50% weight even for low-STR casters so natural HP/SP regeneration stays active).
import { randomBytes } from "node:crypto"
import { battlegroundNames, botNameFor, botNames, fittingName, fitsLevel, homeLayout, homeLoad, huntZones, nameSex, placeHome, townZones, worldZoneFor } from "./world.mjs"

export { battlegroundNames, botNames, fitsLevel, homeLayout, homeLoad, huntZones, placeHome, townZones, worldZoneFor }

// 10: world bots have levels of their own (levelFor) with the stats and gear of that level.
// 11: battleground bots carry the stock that rathena/npc/bifrost_bg_supplies.txt refills between matches. A new version
// provisions every bot again when it is next signed out.
// 12: adds Bio Lab 3 / Hocus Pocus / Bloody Branch skills (Abracadabra, Spider Web, Ganbantein) & lightweight catalysts.
export const buildVersion = 13

// Equipment locations (rAthena's EQP_*): which bits of `inventory.equip` an item fills when worn.
export const wear = {
  headLow: 1,
  rightHand: 2,
  garment: 4,
  accLeft: 8,
  armor: 16,
  leftHand: 32,
  bothHands: 34,
  shoes: 64,
  accRight: 128,
  headTop: 256,
  headMid: 512,
  costumeTop: 1024,
  costumeMid: 2048,
  costumeLow: 4096,
  arrow: 32768,
}

// Verified Pre-Renewal skill IDs (db/pre-re/skill_db.yml).
export const skills = {
  // Basic
  basic: 1,
  // Swordsman / Knight / Lord Knight / Crusader / Paladin
  bash: 5,
  provoke: 6,
  magnumBreak: 7,
  endure: 8,
  pierce: 56,
  twoHandQuicken: 60,
  bowlingBash: 62,
  autoGuard: 249,
  shieldCharge: 250,
  shieldBoomerang: 251,
  holyCross: 253,
  grandCross: 254,
  devotion: 255,
  defender: 257,
  auraBlade: 355,
  parrying: 356,
  lkConcentration: 357,
  pressure: 367,
  spiralPierce: 397,
  headCrush: 398,
  shieldChain: 480,
  // Acolyte / Priest / High Priest
  safetyWall: 12,
  pneuma: 25,
  teleport: 26,         // AL_TELEPORT; level 1 lands somewhere random on the same map
  heal: 28,
  agility: 29,
  angelus: 33,
  blessing: 34,
  cure: 35,
  resurrection: 54,
  impositio: 66,
  suffragium: 67,
  aspersio: 68,
  sanctuary: 70,
  statusRecovery: 72,
  kyrie: 73,
  magnificat: 74,
  gloria: 75,
  lexDivina: 76,
  lexAeterna: 78,
  assumptio: 361,
  meditatio: 363,
  // Mage / Wizard / High Wizard / Sage / Professor
  coldBolt: 14,
  frostDiver: 15,
  fireWall: 18,
  fireBolt: 19,
  lightningBolt: 20,
  meteorStorm: 83,
  jupitelThunder: 84,
  lordOfVermilion: 85,
  stormGust: 89,
  earthSpike: 90,
  heavensDrive: 91,
  quagmire: 92,
  energyCoat: 157,
  spellBreaker: 277,
  freeCast: 278,
  landProtector: 288,
  dispell: 289,
  abracadabra: 290,     // SA_ABRACADABRA (Hocus-pocus; 2 Yellow Gemstones)
  soulDrain: 364,
  magicCrasher: 365,
  magicPower: 366,
  hpConversion: 373,
  soulChange: 374,
  soulBurn: 375,
  napalmVulcan: 400,
  memorize: 403,
  fogWall: 404,
  spiderWeb: 405,       // PF_SPIDERWEB (Fiber Lock; 1 Cobweb)
  doubleCasting: 482,
  ganbantein: 483,      // HW_GANBANTEIN (1 Blue Gem + 1 Yellow Gem)
  gravitationField: 484,
  enlargeWeight: 681,   // ALL_INCCARRY (Gym Pass quest skill, +2000 MaxWeight at Lv 10)
  // Archer / Hunter / Sniper / Bard / Dancer
  concentration: 45,
  doubleStrafe: 46,
  arrowShower: 47,
  adaptation: 304,
  musicalStrike: 316,
  frostJoke: 318,
  poemOfBragi: 321,
  appleOfIdun: 322,
  throwArrow: 324,
  scream: 326,
  fortuneKiss: 329,
  serviceForYou: 330,
  arrowVulcan: 394,
  trueSight: 380,
  sharpShooting: 382,
  windWalk: 383,
  // Thief / Assassin / Assassin Cross / Rogue
  cloaking: 135,
  sonicBlow: 136,
  backStab: 212,
  intimidate: 219,
  rejectSword: 390,
  fullStrip: 476,
  edp: 378,
  soulBreaker: 379,
  meteorAssault: 406,
  // Merchant / Blacksmith / Alchemist / Creator
  vending: 41,
  mammonite: 42,
  hammerFall: 110,
  adrenalineRush: 111,
  weaponPerfection: 112,
  overthrust: 113,
  maximizePower: 114,
  meltdown: 384,
  axeMastery: 226,
  learningPotion: 227,
  pharmacy: 228,
  demonstration: 229,
  acidTerror: 230,
  potionPitcher: 231,
  cpWeapon: 234,
  cpShield: 235,
  cpArmor: 236,
  cpHelm: 237,
  bioethics: 238,
  callHomun: 243,
  vaporize: 244,
  resurrectHomun: 247,
  slimPitcher: 478,
  fullProtection: 479,
  acidDemo: 490,
  // Homunculus skills
  hlifHeal: 8001,
  hlifAvoid: 8002,
  hlifBrain: 8003,
  hlifChange: 8004,
  hamiCastle: 8005,
  hamiDefence: 8006,
  hamiSkin: 8007,
  hamiBloodlust: 8008,
  hfliMoon: 8009,
  hfliFleet: 8010,
  hfliSpeed: 8011,
  hfliSbr44: 8012,
  hvanCaprice: 8013,
  hvanChaotic: 8014,
  hvanInstruct: 8015,
  hvanExplosion: 8016,
  // Monk / Champion
  callSpirits: 261,
  absorbSpirits: 262,
  bodyRelocation: 264,
  investigate: 266,
  fingerOffensive: 267,
  steelBody: 268,
  explosionSpirits: 270,
  asuraStrike: 271,
  palmStrike: 370,
  zen: 401,
}

// What each skill needs learned first (db/pre-re/skill_tree.yml, the highest level any bot job asks for).
// rAthena drops a saved skill at sign-in when these are missing (pc_calc_skilltree), so a build that lists
// Storm Gust without Jupitel Thunder 3 and Frost Diver 1 signs in without Storm Gust.
export const skillRequirements = {
  3: [[2, 1]], // SM_TWOHAND
  7: [[5, 5]], // SM_MAGNUM
  8: [[6, 5]], // SM_ENDURE
  12: [[11, 7], [13, 5]], // MG_SAFETYWALL (the Mage tree; Priests use priestRequirements)
  13: [[11, 4]], // MG_SOULSTRIKE
  15: [[14, 5]], // MG_FROSTDIVER
  21: [[20, 4]], // MG_THUNDERSTORM
  23: [[22, 3]], // AL_DEMONBANE
  25: [[27, 4]], // AL_PNEUMA
  26: [[24, 1]], // AL_TELEPORT
  27: [[26, 2]], // AL_WARP
  29: [[28, 3]], // AL_INCAGI
  33: [[22, 3]], // AL_ANGELUS
  34: [[22, 5]], // AL_BLESSING
  35: [[28, 2]], // AL_CURE
  44: [[43, 3]], // AC_VULTURE
  45: [[44, 1]], // AC_CONCENTRATION
  47: [[46, 5]], // AC_SHOWER
  51: [[50, 5]], // TF_HIDING
  53: [[52, 3]], // TF_DETOXIFY
  54: [[72, 1], [9, 4]], // ALL_RESURRECTION
  56: [[55, 1]], // KN_PIERCE
  58: [[56, 5]], // KN_SPEARSTAB
  60: [[3, 1]], // KN_TWOHANDQUICKEN
  61: [[3, 1]], // KN_AUTOCOUNTER
  62: [[5, 10], [7, 3], [3, 5], [60, 10], [61, 5]], // KN_BOWLINGBASH
  63: [[8, 1]], // KN_RIDING
  67: [[66, 2]], // PR_SUFFRAGIUM
  68: [[31, 1], [66, 3]], // PR_ASPERSIO
  70: [[28, 1]], // PR_SANCTUARY
  73: [[33, 2]], // PR_KYRIE
  75: [[73, 4], [74, 3]], // PR_GLORIA
  76: [[24, 1]], // PR_LEXDIVINA
  78: [[76, 5]], // PR_LEXAETERNA
  81: [[20, 1], [10, 1]], // WZ_SIGHTRASHER
  83: [[81, 2], [21, 1]], // WZ_METEOR
  84: [[11, 1], [20, 1]], // WZ_JUPITEL
  85: [[21, 1], [84, 5]], // WZ_VERMILION
  87: [[16, 1], [15, 1]], // WZ_ICEWALL
  89: [[15, 1], [84, 3]], // WZ_STORMGUST
  90: [[16, 1]], // WZ_EARTHSPIKE
  91: [[90, 3]], // WZ_HEAVENDRIVE
  92: [[91, 1]], // WZ_QUAGMIRE
  107: [[105, 1]], // BS_WEAPONRESEARCH
  111: [[110, 2]], // BS_ADRENALINE
  112: [[107, 2], [111, 2]], // BS_WEAPONPERFECT
  113: [[111, 3]], // BS_OVERTHRUST
  114: [[112, 3], [113, 2]], // BS_MAXIMIZE
  127: [[126, 1]], // HT_FALCON
  135: [[51, 2]], // AS_CLOAKING
  136: [[134, 4]], // AS_SONICBLOW
  138: [[52, 1]], // AS_ENCHANTPOISON
  210: [[50, 1]], // RG_SNATCHER
  211: [[210, 4]], // RG_STEALCOIN
  212: [[211, 4]], // RG_BACKSTAP
  213: [[51, 1]], // RG_TUNNELDRIVE
  214: [[212, 2], [213, 2]], // RG_RAID
  215: [[217, 5]], // RG_STRIPWEAPON
  216: [[218, 5]], // RG_STRIPSHIELD
  217: [[216, 5]], // RG_STRIPARMOR
  218: [[211, 2]], // RG_STRIPHELM
  219: [[212, 4], [214, 5]], // RG_INTIMIDATE
  228: [[227, 5]], // AM_PHARMACY
  229: [[228, 4]], // AM_DEMONSTRATION
  230: [[228, 5]], // AM_ACIDTERROR
  231: [[228, 3]], // AM_POTIONPITCHER
  234: [[236, 3]], // AM_CP_WEAPON
  235: [[237, 3]], // AM_CP_SHIELD
  236: [[235, 3]], // AM_CP_ARMOR
  237: [[228, 2]], // AM_CP_HELM
  243: [[244, 1]], // AM_CALLHOMUN
  244: [[238, 1]], // AM_REST (Vaporize)
  247: [[243, 1]], // AM_RESURRECTHOMUN
  250: [[249, 5]], // CR_SHIELDCHARGE
  251: [[250, 3]], // CR_SHIELDBOOMERANG
  252: [[251, 3]], // CR_REFLECTSHIELD
  253: [[248, 7]], // CR_HOLYCROSS
  254: [[253, 6], [248, 10]], // CR_GRANDCROSS
  255: [[252, 5], [254, 4]], // CR_DEVOTION
  257: [[251, 1]], // CR_DEFENDER
  259: [[23, 10], [22, 10]], // MO_IRONHAND
  260: [[269, 2]], // MO_SPIRITSRECOVERY
  261: [[259, 2]], // MO_CALLSPIRITS
  262: [[261, 5]], // MO_ABSORBSPIRITS
  263: [[265, 5]], // MO_TRIPLEATTACK
  264: [[271, 3], [260, 2], [268, 3]], // MO_BODYRELOCATION
  265: [[259, 5], [261, 5]], // MO_DODGE
  266: [[261, 5]], // MO_INVESTIGATE
  267: [[266, 3]], // MO_FINGEROFFENSIVE
  268: [[273, 3]], // MO_STEELBODY
  269: [[265, 5]], // MO_BLADESTOP
  270: [[262, 1]], // MO_EXPLOSIONSPIRITS
  271: [[270, 3], [267, 3]], // MO_EXTREMITYFIST
  272: [[263, 5]], // MO_CHAINCOMBO
  273: [[272, 3]], // MO_COMBOFINISH
  275: [[274, 2]], // SA_CASTCANCEL
  276: [[274, 4]], // SA_MAGICROD
  277: [[276, 1]], // SA_SPELLBREAKER
  278: [[275, 1]], // SA_FREECAST
  279: [[278, 4]], // SA_AUTOSPELL
  280: [[19, 1], [274, 5]], // SA_FLAMELAUNCHER
  281: [[14, 1], [274, 5]], // SA_FROSTWEAPON
  282: [[20, 1], [274, 5]], // SA_LIGHTNINGLOADER
  284: [[274, 9]], // SA_DRAGONOLOGY
  285: [[280, 2]], // SA_VOLCANO
  286: [[281, 2]], // SA_DELUGE
  287: [[282, 2]], // SA_VIOLENTGALE
  288: [[285, 3], [286, 3], [287, 3]], // SA_LANDPROTECTOR
  289: [[277, 3]], // SA_DISPELL
  290: [[279, 5], [289, 1], [288, 1]], // SA_ABRACADABRA
  316: [[315, 3]], // BA_MUSICALSTRIKE
  317: [[315, 1], [304, 1]], // BA_DISSONANCE
  318: [[305, 1]], // BA_FROSTJOKER
  321: [[317, 3]], // BA_POEMBRAGI
  322: [[317, 3]], // BA_APPLEIDUN
  324: [[323, 3]], // DC_THROWARROW
  325: [[323, 1], [304, 1]], // DC_UGLYDANCE
  326: [[305, 1]], // DC_SCREAM
  329: [[325, 3]], // DC_FORTUNEKISS
  330: [[325, 3]], // DC_SERVICEFORYOU
  355: [[5, 5], [7, 5], [3, 5]], // LK_AURABLADE
  356: [[3, 10], [6, 5], [60, 3]], // LK_PARRYING
  357: [[4, 5], [55, 5], [63, 1]], // LK_CONCENTRATION
  361: [[33, 1], [9, 3], [66, 3]], // HP_ASSUMPTIO
  363: [[68, 3], [9, 5], [76, 5]], // HP_MEDITATIO
  364: [[9, 5], [13, 7]], // HW_SOULDRAIN
  365: [[9, 1]], // HW_MAGICCRASHER
  367: [[8, 5], [248, 5], [250, 2]], // PA_PRESSURE
  370: [[259, 7], [261, 5]], // CH_PALMSTRIKE
  373: [[9, 1], [276, 1]], // PF_HPCONVERSION
  374: [[276, 3], [277, 2]], // PF_SOULCHANGE
  375: [[275, 5], [276, 3], [289, 3]], // PF_SOULBURN
  378: [[407, 1]], // ASC_EDP
  379: [[48, 5], [135, 3], [138, 6], [52, 5]], // ASC_BREAKER
  380: [[43, 10], [44, 10], [45, 10], [127, 1]], // SN_SIGHT
  382: [[45, 10], [46, 5]], // SN_SHARPSHOOTING
  383: [[45, 9]], // SN_WINDWALK
  384: [[109, 3], [105, 1], [107, 5], [113, 3]], // WS_MELTDOWN
  390: [[215, 1]], // ST_REJECTSWORD
  397: [[55, 10], [56, 5], [58, 5], [63, 1]], // LK_SPIRALPIERCE
  398: [[55, 9], [63, 1]], // LK_HEADCRUSH
  400: [[11, 5]], // HW_NAPALMVULCAN
  401: [[261, 5], [262, 1], [270, 5]], // CH_SOULCOLLECT
  403: [[274, 5], [278, 5], [279, 1]], // PF_MEMORIZE
  404: [[286, 2], [287, 2]], // PF_FOGWALL
  405: [[284, 4]], // PF_SPIDERWEB
  406: [[132, 3], [134, 5], [136, 5], [379, 1]], // ASC_METEORASSAULT
  407: [[52, 10], [53, 1], [138, 5]], // ASC_CDP
  476: [[215, 5], [216, 5], [217, 5], [218, 5]], // ST_FULLSTRIP
  478: [[231, 5]], // CR_SLIMPITCHER
  479: [[234, 5], [235, 5], [236, 5], [237, 5]], // CR_FULLPROTECTION
  480: [[251, 5]], // PA_SHIELDCHAIN
  482: [[279, 1]], // PF_DOUBLECASTING
  483: [[93, 1], [87, 1]], // HW_GANBANTEIN
  484: [[365, 1], [366, 10], [92, 1]], // HW_GRAVITATION
  490: [[229, 5], [230, 5]], // CR_ACIDDEMONSTRATION
}

// Legacy export kept for callers & tests: core Acolyte buffs.
export const buffs = { heal: skills.heal, agility: skills.agility, blessing: skills.blessing }

// Verified EFST status icon IDs (from .bifrost/locale/en/status.json).
export const efst = {
  provoke: 0,
  endure: 1,
  twoHandQuicken: 2,
  concentration: 3,
  angelus: 9,
  blessing: 10,
  incAgi: 12,
  impositio: 15,
  suffragium: 16,
  kyrie: 19,
  magnificat: 20,
  gloria: 21,
  lexAeterna: 22,
  adrenaline: 23,
  weaponPerfect: 24,
  overthrust: 25,
  energyCoat: 31,
  cpWeapon: 54,
  cpShield: 55,
  cpArmor: 56,
  cpHelm: 57,
  autoGuard: 58,
  devotion: 60,
  defender: 62,
  performing: 69,
  explosionSpirits: 86,
  steelBody: 87,
  auraBlade: 103,
  parrying: 104,
  lkConcentration: 105,
  assumptio: 110,
  magicPower: 113,
  edp: 114,
  trueSight: 115,
  windWalk: 116,
  meltdown: 117,
  rejectSword: 120,
  doubleCasting: 186,
  sleep: 878,
  poison: 883,
  curse: 884,
  silence: 885,
  heavyPoison: 890,
}

// Verified Pre-Renewal consumables & catalysts (db/pre-re/item_db_*.yml).
export const consumables = {
  regWhitePot: 504,     // White Potion (Alchemist Potion Pitcher Lv.5)
  redSlimPot: 545,      // Condensed Red Potion (Lif Healing Touch)
  whitePot: 547,        // Condensed White Potion (2 weight; also Creator Slim Potion Pitcher Lv.10)
  bluePot: 505,         // Blue Potion (15 weight)
  greenPot: 506,        // Green Potion (7 weight)
  mastela: 522,         // Mastela Fruit (3 weight)
  panacea: 525,         // Panacea (10 weight)
  petFood: 537,         // Pet Food (Lif homunculus food)
  flyWing: 601,         // Fly Wing
  butterflyWing: 602,   // Butterfly Wing
  deadBranch: 604,      // Dead Branch (summons a random monster on non-nobranch maps)
  yggBerry: 607,        // Yggdrasil Berry
  yggSeed: 608,         // Yggdrasil Seed
  yggLeaf: 610,         // Yggdrasil Leaf (backup Resurrection)
  poisonBottle: 678,    // Poison Bottle (Assassin Cross EDP)
  yellowGem: 715,       // Yellow Gemstone (Professor Land Protector / Dispell / Abracadabra)
  blueGem: 717,         // Blue Gemstone
  garlet: 910,          // Garlet (Filir homunculus food)
  scell: 911,           // Scell (Vanilmirth homunculus food)
  zargon: 912,          // Zargon (Amistr homunculus food)
  cobweb: 1025,         // Cobweb (Professor Fiber Lock / Spider Web)
  arrow: 1750,          // Neutral Arrow
  silverArrow: 1751,    // Holy Arrow (Undead/Shadow/Ghost MVPs)
  fireArrow: 1752,      // Fire Arrow
  immaterialArrow: 1757,// Ghost Arrow (200% vs Ghost-3 Kathryne Keyron!)
  fireBottle: 7135,     // Bottle Grenade
  acidBottle: 7136,     // Acid Bottle
  coatingBottle: 7139,  // Glistening Coat (Chemical Protection / Full Protection)
  embryo: 7142,         // Embryo (Homunculus summoning backup)
  token: 7621,          // Token of Siegfried
  bloodyBranch: 12103,  // Bloody Branch (summons a random MVP on non-nobranch maps)
}

// Overhead emote IDs (rAthena enum emotion_type for CZ_REQ_EMOTION 0x00bf).
export const emotes = {
  surprise: 0,
  question: 1,
  music: 2,
  heart: 3,
  sweat: 4,
  aha: 5,
  anger: 7,
  money: 8,
  think: 9,
  thanks: 15,
  sorry: 17,
  smile: 18,
  ok: 21,
  help: 26,
  go: 27,
  cry: 28,
  gg: 29,
  nod: 33,
}

// Shared skill blocks for each job family.
const priestSkills = [
  [skills.heal, 10], [skills.agility, 10], [skills.blessing, 10], [skills.cure, 1],
  [skills.pneuma, 1], [skills.angelus, 10], [skills.resurrection, 4], [skills.statusRecovery, 1],
  [skills.kyrie, 10], [skills.magnificat, 5], [skills.gloria, 5], [skills.sanctuary, 7],
  [skills.impositio, 5], [skills.suffragium, 3], [skills.lexDivina, 5], [skills.lexAeterna, 1],
  [skills.safetyWall, 10],
]
// The Priest tree reaches Safety Wall through Aspersio and Sanctuary instead of Napalm Beat and Soul Strike.
const priestRequirements = { [skills.safetyWall]: [[68, 4], [skills.sanctuary, 3]] }
const highPriestSkills = [...priestSkills, [skills.assumptio, 5], [skills.meditatio, 10]]
const knightSkills = [
  [skills.bash, 10], [skills.provoke, 10], [skills.magnumBreak, 10], [skills.endure, 10],
  [skills.twoHandQuicken, 10], [skills.bowlingBash, 10],
]
const lordKnightSkills = [
  ...knightSkills, [skills.auraBlade, 5], [skills.parrying, 10], [skills.lkConcentration, 5], [skills.headCrush, 5],
]
const crusaderSkills = [
  [skills.bash, 10], [skills.provoke, 10], [skills.endure, 10], [skills.autoGuard, 10],
  [skills.shieldCharge, 5], [skills.shieldBoomerang, 5], [skills.holyCross, 10], [skills.devotion, 5],
  [skills.defender, 5], [skills.grandCross, 10],
]
const paladinSkills = [...crusaderSkills, [skills.pressure, 5], [skills.shieldChain, 5]]
const wizardSkills = [
  [skills.safetyWall, 10], [skills.coldBolt, 10], [skills.fireBolt, 10], [skills.lightningBolt, 10],
  [skills.energyCoat, 1], [skills.stormGust, 10], [skills.lordOfVermilion, 10], [skills.meteorStorm, 10],
  [skills.jupitelThunder, 10], [skills.heavensDrive, 5], [skills.quagmire, 5],
]
const highWizardSkills = [
  ...wizardSkills, [skills.soulDrain, 10], [skills.magicCrasher, 1], [skills.magicPower, 10],
  [skills.napalmVulcan, 5], [skills.ganbantein, 1], [skills.gravitationField, 5],
]
const hunterSkills = [[skills.concentration, 10], [skills.doubleStrafe, 10], [skills.arrowShower, 10]]
const sniperSkills = [...hunterSkills, [skills.trueSight, 10], [skills.sharpShooting, 5], [skills.windWalk, 10]]
const sageSkills = [
  [skills.safetyWall, 10], [skills.coldBolt, 10], [skills.fireBolt, 10], [skills.lightningBolt, 10],
  [skills.earthSpike, 5], [skills.heavensDrive, 5],
  [skills.energyCoat, 1], [skills.spellBreaker, 5], [skills.freeCast, 10], [skills.landProtector, 5],
  [skills.dispell, 5], [skills.abracadabra, 10],
]
// Sages reach Earth Spike through Seismic Weapon (Stone Curse 1, Advanced Book 5), not through the Wizard tree.
const sageRequirements = {
  [skills.earthSpike]: [[283, 1]],
  [skills.heavensDrive]: [[skills.earthSpike, 1]],
  283: [[16, 1], [274, 5]], // SA_SEISMICWEAPON
}
const professorSkills = [
  ...sageSkills, [skills.hpConversion, 5], [skills.soulChange, 1], [skills.soulBurn, 5],
  [skills.memorize, 1], [skills.fogWall, 1], [skills.spiderWeb, 1], [skills.doubleCasting, 5],
]
const monkSkills = [
  [skills.heal, 10], [skills.agility, 10], [skills.blessing, 10], [skills.pneuma, 1],
  [skills.callSpirits, 5], [skills.absorbSpirits, 1], [skills.bodyRelocation, 1], [skills.investigate, 5],
  [skills.fingerOffensive, 5], [skills.steelBody, 5], [skills.explosionSpirits, 5], [skills.asuraStrike, 5],
]
const championSkills = [...monkSkills, [skills.palmStrike, 5], [skills.zen, 1]]
const assassinSkills = [[134, 10], [skills.cloaking, 10], [skills.sonicBlow, 10]]
const sinxSkills = [...assassinSkills, [skills.edp, 5], [skills.soulBreaker, 10], [skills.meteorAssault, 10]]
const blacksmithSkills = [
  [94, 5], [98, 3], // BS_IRON and BS_DAGGER in db/pre-re/skill_tree.yml.
  [107, 10], [skills.mammonite, 10], [skills.hammerFall, 5],
  [skills.adrenalineRush, 5], [skills.weaponPerfection, 5], [skills.overthrust, 5], [skills.maximizePower, 5],
]
const rogueSkills = [[skills.backStab, 10], [skills.intimidate, 5]]
const alchemistSkills = [
  [skills.axeMastery, 10], [skills.learningPotion, 10], [skills.pharmacy, 10], [skills.mammonite, 10],
  [skills.demonstration, 5], [skills.acidTerror, 5], [skills.potionPitcher, 5],
  [skills.cpWeapon, 5], [skills.cpShield, 5], [skills.cpArmor, 5], [skills.cpHelm, 5],
  [skills.bioethics, 1], [skills.vaporize, 1], [skills.callHomun, 1], [skills.resurrectHomun, 5],
]
const creatorSkills = [
  ...alchemistSkills, [skills.acidDemo, 10], [skills.slimPitcher, 10], [skills.fullProtection, 5],
]

// Evolved Lv.99 Pre-Renewal Homunculus specs assigned to Alchemist and Creator bots.
export const homunculusTemplates = [
  {
    species: "vanilmirth", classId: 6012, prevClass: 6004, food: consumables.scell,
    names: ["Flan", "Mochi", "Pudding", "Bloop"],
    stats: [90, 85, 95, 120, 95, 90], hp: 11500, sp: 950,
    skills: [[skills.hvanCaprice, 5], [skills.hvanChaotic, 5], [skills.hvanInstruct, 5]],
  },
  {
    species: "filir", classId: 6011, prevClass: 6003, food: consumables.garlet,
    names: ["Pip", "Kestrel", "Zeph", "Talon"],
    stats: [105, 120, 65, 75, 105, 70], hp: 7800, sp: 650,
    skills: [[skills.hfliMoon, 5], [skills.hfliFleet, 5], [skills.hfliSpeed, 5]],
  },
  {
    species: "amistr", classId: 6010, prevClass: 6002, food: consumables.zargon,
    names: ["Wooly", "Bramble", "Tuff", "Aries"],
    stats: [115, 75, 120, 45, 90, 70], hp: 14500, sp: 420,
    skills: [[skills.hamiCastle, 5], [skills.hamiDefence, 5], [skills.hamiSkin, 5], [skills.hamiBloodlust, 3]],
  },
  {
    species: "lif", classId: 6009, prevClass: 6001, food: consumables.petFood,
    names: ["Lumi", "Sylph", "Fern", "Clover"],
    stats: [75, 95, 75, 115, 95, 65], hp: 9200, sp: 1100,
    skills: [[skills.hlifHeal, 5], [skills.hlifAvoid, 5], [skills.hlifBrain, 5], [skills.hlifChange, 3]],
  },
]

/** Deterministically picks an evolved Lv.99 Homunculus template + pet name for an Alchemist/Creator bot. */
export function homunculusSpecFor(bot) {
  const key = String(bot?.name || bot?.username || "alch")
  let hash = 0
  for (let i = 0; i < key.length; i++) hash = Math.imul(hash ^ key.charCodeAt(i), 16777619)
  const idx = (hash >>> 0) % homunculusTemplates.length
  const tpl = homunculusTemplates[idx]
  const petName = tpl.names[((hash >>> 8) >>> 0) % tpl.names.length]
  return { ...tpl, name: petName }
}
const bardSkills = [
  [skills.concentration, 10], [skills.musicalStrike, 5], [skills.frostJoke, 5],
  [skills.poemOfBragi, 10], [skills.appleOfIdun, 10],
]
const dancerSkills = [
  [skills.concentration, 10], [skills.throwArrow, 5], [skills.scream, 5],
  [skills.fortuneKiss, 10], [skills.serviceForYou, 10],
]

// Verified Pre-Renewal BIS card IDs (db/pre-re/item_db_etc.yml).
export const cards = {
  // Weapons
  abysmalKnight: 4140,   // +25% dmg vs Boss/MVP
  archerSkeleton: 4094,  // +10% Ranged attack dmg
  skeletonWorker: 4092,  // +15% vs Medium, +5 ATK
  zipperBear: 4281,      // +30 ATK, unbreakable weapon for Merchant class
  necromancer: 4440,     // Staff only: +1 INT, ignore 2% MDEF (Normal & Boss)
  centipedeLarva: 4452,  // +1 INT, +3 MATK (works in Books & Staves)
  // Shields
  hodremlin: 4413,       // -15% dmg from all sizes + 30 Perfect Dodge proc
  // Armors
  marc: 4105,            // 100% Freeze immunity, +5% Water resist
  porcellio: 4337,       // +25 ATK, -5 DEF
  agav: 4409,            // +5% MATK, +100 MaxSP for Mage class
  // Garments
  raydric: 4133,         // -20% Neutral dmg
  // Shoes
  firelockSoldier: 4160, // +2 STR; at +9: +10% MaxHP & +10% MaxSP
  greenFerus: 4381,      // +1 VIT, +10% MaxHP
  verit: 4107,           // +8% MaxHP, +8% MaxSP
  matyr: 4097,           // +10% MaxHP, +1 AGI
  // Headgears
  marduk: 4112,          // 100% Silence immunity
  mistress: 4132,        // Nullifies 1 Gemstone cost (cuts Hocus Pocus 2 -> 1 Yellow Gem, free LP/Dispell)
  isilla: 4412,          // +2 INT, proc -50% Cast Time & +30 Flee on magic
  kathryneKeyron: 4366,  // -1% Cast Time per refine; at +9: -9% Cast, +2% MATK
  carat: 4288,           // +2 INT; at +9: +150 MaxSP
  incubus: 4269,         // +150 MaxSP (Champion / Monk Asura SP stack)
  vanberk: 4411,         // +2 STR, proc +100 CRIT for 5s on physical attacks
  stalacticGolem: 4223,  // +1 DEF, +20% Stun resist
  // Accessories
  mantis: 4079,          // +3 STR
  zerom: 4064,           // +3 DEX
  phen: 4077,            // Uninterruptible casting
}

const gear = (id, refine = 0, ...slotCards) => ({ id, refine, cards: slotCards })
const weapon = (id, equip, refine = 9, ...slotCards) => ({ id, equip, refine, cards: slotCards })

// Reusable Pre-Renewal BIS gear pieces (every item & card verified against db/pre-re/item_db_*.yml).
const valkyrjaShield = gear(2115, 9, cards.hodremlin)     // +9 Valkyrja's Shield [Hodremlin] (Cls: All)
const orleansServer = gear(2123, 9, cards.hodremlin)      // +9 Orleans's Server [Hodremlin] (Upper, -10% cast combo)

// The look (View in db/pre-re/item_db_equip.yml) of each shield a build wears. rAthena takes a character's
// shield from the `shield` column of `char` when it signs in, and only sets it again when a shield is equipped
// in play; a bot whose shield was put on in the database counted as shieldless, so Auto Guard, Shield
// Boomerang and Shield Chain (State: Shield in skill_db) always failed and no shield was drawn on it.
// Each shield's look (View in db/pre-re/item_db_equip.yml): Guard, Buckler, Valkyrja's Shield, Orleans's Server.
const shieldLooks = new Map([[2102, 1], [2104, 2], [2115, 4], [2123, 4]])
const shieldLook = job => shieldLooks.get(job.shield?.id) ?? 0
const nydhorggGarb = gear(2554, 9, cards.raydric)         // +9 Nydhorgg's Shadow Garb [Raydric] (Upper)
const skinOfVentus = gear(2536, 9, cards.raydric)         // +9 Skin of Ventus [Raydric] (Cls: All)
const variantShoes = gear(2423, 0)                        // +0 Variant Shoes (+20% MaxHP/MaxSP; +0 keeps full bonus)
const diabolusBootsStr = gear(2433, 9, cards.firelockSoldier) // +9 Diabolus Boots [Firelock Soldier] (Upper)
const diabolusBootsVit = gear(2433, 9, cards.greenFerus)  // +9 Diabolus Boots [Green Ferus] (Upper)
const ridewordVanberk = gear(5208, 9, cards.vanberk)      // +9 Rideword Hat [Vanberk] (HP/SP leech + CRIT proc)
const ulleVanberk = gear(5123, 9, cards.vanberk)          // +9 Ulle's Cap [Vanberk] (+2 DEX, +1 AGI)
const ulleKathryne = gear(5123, 9, cards.kathryneKeyron)  // +9 Ulle's Cap [Kathryne Keyron] (-9% cast, +2% MATK)
const ulleMarduk = gear(5123, 9, cards.marduk)            // +9 Ulle's Cap [Marduk] (Silence immune)
const skullCapKathryne = gear(18539, 9, cards.kathryneKeyron) // +9 Skull Cap [Kathryne Keyron] (+10% MATK, -9% cast)
const featherBandKathryne = gear(5256, 9, cards.kathryneKeyron) // +9 Valkyrie Feather Band [Kathryne Keyron]
const evilWingCarat = gear(5376, 9, cards.carat)          // +9 Flying Evil Wing [Carat] (+270 MaxSP, +2 INT)
const sunglassesMarduk = gear(2202, 0, cards.marduk)      // Sunglasses[1] [Marduk] (Silence immune)
const sunglassesIsilla = gear(2202, 0, cards.isilla)      // Sunglasses[1] [Isilla] (+2 INT, -50% cast proc)
const sunglassesIncubus = gear(2202, 0, cards.incubus)    // Sunglasses[1] [Incubus] (+150 MaxSP)
const sunglassesStalactic = gear(2202, 0, cards.stalacticGolem) // Sunglasses[1] [Stalactic Golem] (+20% Stun resist)
const roboEye = gear(5325, 0)                             // Robo Eye (+2% ATK/MATK, +1 DEX)
const angelSpirit = gear(5389, 0)                         // Angel Spirit (+2 STR, +15 HIT)
const gangsterScarf = gear(5361, 0)                       // Gangster Scarf (+5 ATK)
const rainbowScarf = gear(5463, 0)                        // Rainbow Scarf (+1 INT, +1% MATK, +2 MDEF)
const chewedPencil = gear(5574, 0)                        // Well-Chewed Pencil (+2 DEX, +3% HIT)

// Preserve the established order so small rosters still get the same mix of jobs.
const originalJobs = [
  {
    name: "Knight", id: 7, jobLevel: 50, archetype: "tank",
    weapon: weapon(1171, wear.bothHands, 10, cards.abysmalKnight, cards.abysmalKnight), // +10 Zweihander [2x AK]
    armor: gear(2376, 9, cards.marc), garment: skinOfVentus, shoes: gear(2435, 9, cards.firelockSoldier),
    accLeft: gear(2720, 0), accRight: gear(2621, 0, cards.mantis),
    headTop: ridewordVanberk, headMid: angelSpirit, headLow: gangsterScarf,
    stats: [90, 60, 80, 10, 50, 10], skills: knightSkills,
  },
  {
    name: "Priest", id: 8, jobLevel: 50, archetype: "support", buffer: true, gems: 80, yggLeaves: 6, extraPots: true,
    weapon: weapon(1631, wear.rightHand, 9, cards.necromancer), shield: valkyrjaShield,
    armor: gear(2373, 9, cards.marc), garment: skinOfVentus, shoes: gear(2436, 9, cards.greenFerus),
    accLeft: gear(2722, 0), accRight: gear(2624, 0, cards.phen),
    headTop: featherBandKathryne, headMid: sunglassesMarduk, headLow: rainbowScarf,
    stats: [20, 20, 75, 95, 65, 10], skills: priestSkills, requires: priestRequirements,
  },
  {
    name: "Wizard", id: 9, jobLevel: 50, archetype: "caster", gems: 25,
    weapon: weapon(1620, wear.rightHand, 10, cards.necromancer), shield: valkyrjaShield,
    armor: gear(2379, 9, cards.agav), garment: skinOfVentus, shoes: gear(2436, 9, cards.verit),
    accLeft: gear(2723, 0), accRight: gear(2624, 0, cards.phen),
    headTop: skullCapKathryne, headMid: sunglassesIsilla, headLow: rainbowScarf,
    stats: [10, 15, 50, 99, 85, 10], skills: wizardSkills,
  },
  {
    name: "Hunter", id: 11, jobLevel: 50, archetype: "ranged", arrows: true,
    weapon: weapon(1716, wear.bothHands, 10, cards.abysmalKnight, cards.archerSkeleton), // +10 Gakkung Bow [AK/AS]
    armor: gear(2331, 9, cards.porcellio), garment: skinOfVentus, shoes: gear(2436, 9, cards.matyr),
    accLeft: gear(2724, 0), accRight: gear(2671, 0, cards.zerom),
    headTop: ulleVanberk, headMid: roboEye, headLow: chewedPencil,
    stats: [20, 85, 35, 15, 99, 20], skills: hunterSkills,
  },
  {
    name: "Assassin", id: 12, jobLevel: 50, archetype: "melee",
    weapon: weapon(1251, wear.bothHands, 10, cards.abysmalKnight, cards.abysmalKnight, cards.skeletonWorker), // +10 Jur [2x AK/SW]
    armor: gear(2378, 9, cards.porcellio), garment: skinOfVentus, shoes: gear(2435, 9, cards.firelockSoldier),
    accLeft: gear(2721, 0), accRight: gear(2621, 0, cards.mantis),
    headTop: ridewordVanberk, headMid: angelSpirit, headLow: gangsterScarf,
    stats: [80, 95, 45, 10, 55, 20], skills: assassinSkills,
  },
  {
    name: "Blacksmith", id: 10, jobLevel: 50, archetype: "melee",
    weapon: weapon(1309, wear.rightHand, 10, cards.abysmalKnight, cards.abysmalKnight, cards.abysmalKnight, cards.zipperBear), // +10 Orcish Axe [3x AK/ZB]
    shield: valkyrjaShield,
    armor: gear(2377, 9, cards.porcellio), garment: skinOfVentus, shoes: gear(2435, 9, cards.firelockSoldier),
    accLeft: gear(2725, 0), accRight: gear(2621, 0, cards.mantis),
    headTop: ridewordVanberk, headMid: angelSpirit, headLow: gangsterScarf,
    stats: [90, 60, 65, 15, 60, 15], skills: blacksmithSkills,
  },
  {
    name: "High Priest", id: 4009, jobLevel: 70, archetype: "support", buffer: true, gems: 90, yggLeaves: 8, extraPots: true,
    weapon: weapon(1647, wear.rightHand, 9, cards.necromancer), shield: valkyrjaShield, // +9 Croce Staff [Necromancer]
    armor: gear(2374, 9, cards.marc), garment: nydhorggGarb, shoes: variantShoes,
    accLeft: gear(2729, 0, cards.zerom), accRight: gear(2729, 0, cards.phen),
    headTop: featherBandKathryne, headMid: sunglassesMarduk, headLow: rainbowScarf,
    stats: [25, 20, 80, 99, 75, 10], skills: highPriestSkills, requires: priestRequirements,
  },
  {
    name: "Lord Knight", id: 4008, jobLevel: 70, archetype: "tank",
    weapon: weapon(1181, wear.bothHands, 9, cards.abysmalKnight, cards.abysmalKnight), // +9 Tae Goo Lyeon [2x AK]
    armor: gear(2375, 9, cards.marc), garment: nydhorggGarb, shoes: diabolusBootsStr,
    accLeft: gear(2729, 0, cards.mantis), accRight: gear(2789, 0, cards.mantis),
    headTop: ridewordVanberk, headMid: angelSpirit, headLow: gangsterScarf,
    stats: [95, 65, 85, 15, 60, 10], skills: lordKnightSkills,
  },
  {
    name: "Monk", id: 15, jobLevel: 50, archetype: "melee",
    weapon: weapon(1520, wear.rightHand, 10, cards.abysmalKnight, cards.abysmalKnight, cards.abysmalKnight), // +10 Chain [3x AK]
    shield: valkyrjaShield,
    armor: gear(2373, 9, cards.porcellio), garment: skinOfVentus, shoes: gear(2436, 9, cards.firelockSoldier),
    accLeft: gear(2722, 0), accRight: gear(2621, 0, cards.mantis),
    headTop: evilWingCarat, headMid: sunglassesIncubus, headLow: gangsterScarf,
    stats: [90, 40, 50, 60, 70, 10], skills: monkSkills,
  },
  {
    name: "Sage", id: 16, jobLevel: 50, archetype: "utility", gems: 25, yellowGems: 15,
    weapon: weapon(1572, wear.rightHand, 10, cards.centipedeLarva, cards.centipedeLarva), // +10 Principles of Magic [2x CL]
    shield: valkyrjaShield,
    armor: gear(2379, 9, cards.marc), garment: skinOfVentus, shoes: gear(2436, 9, cards.verit),
    accLeft: gear(2723, 0), accRight: gear(2624, 0, cards.phen),
    headTop: ulleKathryne, headMid: sunglassesMarduk, headLow: rainbowScarf,
    stats: [15, 20, 65, 90, 80, 10], skills: sageSkills, requires: sageRequirements,
  },
  {
    name: "Crusader", id: 14, jobLevel: 50, archetype: "tank",
    weapon: weapon(1418, wear.rightHand, 10, cards.abysmalKnight, cards.abysmalKnight), // +10 Gungnir [2x AK]
    shield: valkyrjaShield,
    armor: gear(2376, 9, cards.marc), garment: skinOfVentus, shoes: gear(2435, 9, cards.greenFerus),
    accLeft: gear(2720, 0), accRight: gear(2624, 0, cards.zerom),
    headTop: ulleMarduk, headMid: sunglassesStalactic, headLow: chewedPencil,
    stats: [70, 30, 95, 30, 60, 10], skills: crusaderSkills,
  },
  {
    name: "Sniper", id: 4012, jobLevel: 70, archetype: "ranged", arrows: true,
    weapon: weapon(1745, wear.bothHands, 10, cards.abysmalKnight, cards.archerSkeleton), // +10 Falken Blitz [AK/AS]
    armor: gear(2367, 9, cards.porcellio), garment: nydhorggGarb, shoes: variantShoes,
    accLeft: gear(2671, 0, cards.zerom), accRight: gear(2671, 0, cards.zerom),
    headTop: ulleVanberk, headMid: roboEye, headLow: chewedPencil,
    stats: [30, 90, 40, 20, 99, 20], skills: sniperSkills,
  },
  {
    name: "Rogue", id: 17, jobLevel: 50, archetype: "melee",
    weapon: weapon(13017, wear.rightHand, 9, cards.abysmalKnight), shield: valkyrjaShield, // +9 Ice Pick [AK]
    armor: gear(2378, 9, cards.porcellio), garment: skinOfVentus, shoes: gear(2435, 9, cards.firelockSoldier),
    accLeft: gear(2721, 0), accRight: gear(2621, 0, cards.mantis),
    headTop: ridewordVanberk, headMid: angelSpirit, headLow: gangsterScarf,
    stats: [75, 90, 50, 15, 60, 15], skills: rogueSkills,
  },
  {
    name: "Alchemist", id: 18, jobLevel: 50, archetype: "melee", bottles: true, coats: true, homunculus: true,
    weapon: weapon(1127, wear.rightHand, 10, cards.abysmalKnight, cards.abysmalKnight, cards.zipperBear), // +10 Saber [2x AK/ZB]
    shield: valkyrjaShield,
    armor: gear(2377, 9, cards.porcellio), garment: skinOfVentus, shoes: gear(2435, 9, cards.firelockSoldier),
    accLeft: gear(2725, 0), accRight: gear(2621, 0, cards.mantis),
    headTop: ulleVanberk, headMid: roboEye, headLow: gangsterScarf,
    stats: [70, 35, 65, 70, 65, 10], skills: alchemistSkills,
  },
  {
    name: "Bard", id: 19, jobLevel: 50, archetype: "utility", sex: "M", song: skills.poemOfBragi, lightArrows: true,
    weapon: weapon(1922, wear.rightHand, 10, cards.archerSkeleton, cards.abysmalKnight), // +10 Oriental Lute [AS/AK]
    shield: valkyrjaShield,
    armor: gear(2331, 9, cards.marc), garment: skinOfVentus, shoes: gear(2436, 9, cards.verit),
    accLeft: gear(2724, 0), accRight: gear(2671, 0, cards.zerom),
    headTop: ulleMarduk, headMid: roboEye, headLow: chewedPencil,
    stats: [15, 40, 60, 75, 90, 10], skills: bardSkills,
  },
  {
    name: "Dancer", id: 20, jobLevel: 50, archetype: "utility", sex: "F", song: skills.serviceForYou, lightArrows: true,
    weapon: weapon(1976, wear.rightHand, 10, cards.archerSkeleton, cards.abysmalKnight), // +10 Queen's Whip [AS/AK]
    shield: valkyrjaShield,
    armor: gear(2331, 9, cards.marc), garment: skinOfVentus, shoes: gear(2436, 9, cards.verit),
    accLeft: gear(2724, 0), accRight: gear(2671, 0, cards.zerom),
    headTop: ulleMarduk, headMid: roboEye, headLow: chewedPencil,
    stats: [15, 40, 60, 75, 90, 10], skills: dancerSkills,
  },
  {
    name: "Assassin Cross", id: 4013, jobLevel: 70, archetype: "melee", poison: true,
    weapon: weapon(1285, wear.bothHands, 10, cards.abysmalKnight, cards.abysmalKnight), // +10 Chakram [2x AK]
    armor: gear(2375, 9, cards.porcellio), garment: nydhorggGarb, shoes: diabolusBootsStr,
    accLeft: gear(2729, 0, cards.mantis), accRight: gear(2789, 0, cards.mantis),
    headTop: ridewordVanberk, headMid: angelSpirit, headLow: gangsterScarf,
    stats: [90, 95, 50, 15, 60, 20], skills: sinxSkills,
  },
  {
    name: "High Wizard", id: 4010, jobLevel: 70, archetype: "caster", gems: 30,
    weapon: weapon(1624, wear.rightHand, 9, cards.necromancer, cards.necromancer), // +9 Lich's Bone Wand [2x Necro]
    shield: orleansServer,
    armor: gear(2374, 9, cards.agav), garment: nydhorggGarb, shoes: variantShoes,
    accLeft: gear(2701, 0, cards.zerom), accRight: gear(2729, 0, cards.phen),
    headTop: skullCapKathryne, headMid: sunglassesIsilla, headLow: rainbowScarf,
    stats: [20, 15, 55, 99, 95, 10], skills: highWizardSkills,
  },
  {
    name: "Paladin", id: 4015, jobLevel: 70, archetype: "tank",
    weapon: weapon(1420, wear.rightHand, 9, cards.abysmalKnight), shield: valkyrjaShield, // +9 Long Horn [AK]
    armor: gear(2375, 9, cards.marc), garment: nydhorggGarb, shoes: diabolusBootsVit,
    accLeft: gear(2729, 0, cards.zerom), accRight: gear(2720, 0),
    headTop: gear(5171, 9, cards.marduk), headMid: sunglassesStalactic, headLow: chewedPencil,
    stats: [65, 25, 99, 45, 70, 10], skills: paladinSkills,
  },
  {
    name: "Professor", id: 4017, jobLevel: 70, archetype: "utility", gems: 30, yellowGems: 20,
    weapon: weapon(1572, wear.rightHand, 10, cards.centipedeLarva, cards.centipedeLarva), // +10 Principles of Magic [2x CL]
    shield: valkyrjaShield,
    armor: gear(2374, 9, cards.marc), garment: nydhorggGarb, shoes: variantShoes,
    accLeft: gear(2729, 0, cards.zerom), accRight: gear(2729, 0, cards.phen),
    headTop: ulleKathryne, headMid: sunglassesMarduk, headLow: rainbowScarf,
    stats: [15, 20, 75, 99, 80, 10], skills: professorSkills, requires: sageRequirements,
  },
  {
    name: "Champion", id: 4016, jobLevel: 70, archetype: "melee",
    weapon: weapon(1544, wear.rightHand, 10, cards.abysmalKnight, cards.abysmalKnight, cards.abysmalKnight), // +10 Lunakaligo [3x AK]
    shield: valkyrjaShield,
    armor: gear(2374, 9, cards.porcellio), garment: nydhorggGarb, shoes: variantShoes,
    accLeft: gear(2729, 0, cards.mantis), accRight: gear(2729, 0, cards.mantis),
    headTop: evilWingCarat, headMid: sunglassesIncubus, headLow: gangsterScarf,
    stats: [95, 30, 55, 75, 80, 10], skills: championSkills,
  },
  {
    name: "Creator", id: 4019, jobLevel: 70, archetype: "melee", bottles: true, coats: true, homunculus: true,
    weapon: weapon(13413, wear.rightHand, 9, cards.abysmalKnight, cards.abysmalKnight, cards.zipperBear), // +9 Twin Edge of Naght Sieger [2x AK/ZB]
    shield: valkyrjaShield,
    armor: gear(2375, 9, cards.porcellio), garment: nydhorggGarb, shoes: variantShoes,
    accLeft: gear(2729, 0, cards.mantis), accRight: gear(2789, 0, cards.mantis),
    headTop: ulleVanberk, headMid: roboEye, headLow: gangsterScarf,
    stats: [80, 30, 75, 90, 75, 10], skills: creatorSkills,
  },
]

// These transcendent jobs inherit the weapon, ammunition and skills of their second job.
// In rAthena db/pre-re/skill_tree.yml Arrow Vulcan requires the strike for that performer's weapon.
function advancedJob(base, name, id, stats, extraSkills) {
  const job = originalJobs.find(entry => entry.name === base)
  if (!job) throw new Error(`Missing base job for ${name}`)
  const ring = gear(2729, 0, job.song ? cards.zerom : cards.mantis)
  const strike = base === "Bard" ? skills.musicalStrike : skills.throwArrow
  return {
    ...job, name, id, jobLevel: 70, stats, skills: [...job.skills, ...extraSkills],
    armor: job.song ? gear(2374, 9, cards.marc) : gear(2375, 9, cards.porcellio),
    garment: nydhorggGarb, shoes: variantShoes, accLeft: ring, accRight: ring,
    ...(job.song && { requires: { [skills.arrowVulcan]: [[skills.arrowShower, 5], [strike, 1]] } }),
  }
}

export const jobs = [
  ...originalJobs,
  advancedJob("Blacksmith", "Whitesmith", 4011, [90, 55, 60, 15, 60, 1], [[skills.meltdown, 10]]),
  advancedJob("Rogue", "Stalker", 4018, [65, 65, 50, 20, 85, 1], [[skills.rejectSword, 5], [skills.fullStrip, 5]]),
  advancedJob("Bard", "Clown", 4020, [10, 30, 60, 68, 99, 1], [[skills.arrowVulcan, 10]]),
  advancedJob("Dancer", "Gypsy", 4021, [10, 30, 60, 68, 99, 1], [[skills.arrowVulcan, 10]]),
]

const headgear = [
  [2214, wear.headTop], [2220, wear.headTop], [2208, wear.headTop], [2211, wear.headTop],
  [5010, wear.headTop], [2254, wear.headTop], [2213, wear.headTop], [5016, wear.headTop],
  [2244, wear.headTop], [2206, wear.headTop], [2255, wear.headTop], [5137, wear.headTop],
]
const glasses = [[2201, wear.headMid], [2203, wear.headMid], [2205, wear.headMid]]
const lowerHead = [[2269, wear.headLow], [2270, wear.headLow], [2268, wear.headLow]]

// Bifrost's own costume headgear (rathena/db/bifrost_item_db.yml): look-only copies of Pre-Renewal headgear in
// rAthena's costume slots, which change what others see and nothing else, so every bot keeps its build's own
// headgear and still looks like no other. Pre-Renewal garments have no look, so there are no costume garments.
export const costumes = Object.freeze({
  top: [
    32101, // Bunny Band (look of item 2214)
    32102, // Kitty Band (look of item 2213)
    32103, // Ribbon (look of item 2208)
    32104, // Hair Band (look of item 2210)
    32105, // Bandana (look of item 2211)
    32106, // Biretta (look of item 2216)
    32107, // Hat (look of item 2220)
    32108, // Turban (look of item 2222)
    32109, // Cap (look of item 2226)
    32110, // Helm (look of item 2228)
    32111, // Circlet (look of item 2232)
    32112, // Tiara (look of item 2234)
    32113, // Crown (look of item 2235)
    32114, // Santa Hat (look of item 2236)
    32115, // Big Ribbon (look of item 2244)
    32116, // Sweet Gent (look of item 2245)
    32117, // Golden Gear (look of item 2246)
    32118, // Romantic Gent (look of item 2247)
    32119, // Western Grace (look of item 2248)
    32120, // Coronet (look of item 2249)
    32121, // Monk Hat (look of item 2251)
    32122, // Wizard Hat (look of item 2252)
    32123, // Angel Wing (look of item 2254)
    32124, // Evil Wing (look of item 2255)
    32125, // Majestic Goat (look of item 2256)
    32126, // Unicorn Horn (look of item 2257)
    32127, // Spiky Band (look of item 2258)
    32128, // Army Cap (look of item 2261)
    32129, // Ghost Bandana (look of item 2274)
    32130, // Sakkat (look of item 2280)
    32131, // Halo (look of item 2282)
    32132, // Antlers (look of item 2284)
    32133, // Apple of Archer (look of item 2285)
    32134, // Pirate Bandana (look of item 2287)
    32135, // Orc Helm (look of item 2299)
    32136, // Jewel Crown (look of item 5002)
    32137, // Joker Jester (look of item 5003)
    32138, // Grand Circlet (look of item 5007)
    32139, // Lord Kaho's Horn (look of item 5013)
    32140, // Bone Helm (look of item 5017)
    32141, // Feather Bonnet (look of item 5018)
    32142, // Corsair (look of item 5019)
    32143, // Helm of Angel (look of item 5025)
    32144, // Chef Hat (look of item 5026)
    32145, // Poring Hat (look of item 5035)
    32146, // Deviruchi Hat (look of item 5038)
    32147, // Magician Hat (look of item 5045)
    32148, // Black Cat Ears (look of item 5057)
    32149, // Drooping Cat (look of item 5058)
    32150, // Straw Hat (look of item 5062)
    32151, // Succubus Horn (look of item 5066)
    32152, // Sombrero (look of item 5067)
    32153, // Kitsune Mask (look of item 5069)
    32154, // Incubus Horn (look of item 5072)
    32155, // Cowboy Hat (look of item 5075)
    32156, // Beanie (look of item 5076)
    32157, // Crown of Ancient Queen (look of item 5080)
    32158, // Pumpkin-Head (look of item 5134)
    32159, // Feather Beret (look of item 5170)
    32160, // Valkyrie Helm (look of item 5171)
    32161, // Beret (look of item 5172)
    32162, // Magistrate Hat (look of item 5173)
    32163, // Captain's Hat (look of item 5184)
    32164, // Laurel Wreath (look of item 5185)
    32165, // Wandering Minstrel Hat (look of item 5188)
    32166, // Drooping Bunny (look of item 5198)
    32167, // Flapping Angel Wing (look of item 5210)
    32168, // Angelic Helm (look of item 5246)
    32169, // Satanic Helm (look of item 5247)
    32170, // Drooping Ninetail (look of item 5252)
    32171, // Valkyrie Feather Band (look of item 5256)
  ],
  mid: [
    32172, // Sunglasses (look of item 2201)
    32173, // Glasses (look of item 2203)
    32174, // Diver Goggles (look of item 2205)
    32175, // Eye Patch (look of item 2212)
    32176, // Monocle (look of item 2239)
    32177, // Zorro Masque (look of item 2263)
    32178, // Elven Ears (look of item 2286)
    32179, // Masquerade (look of item 2291)
    32180, // Blinker (look of item 2295)
    32181, // Machoman's Glasses (look of item 5006)
    32182, // Blush (look of item 5040)
    32183, // Opera Phantom Mask (look of item 5043)
    32184, // Evil Wing Ears (look of item 5068)
    32185, // Angel Wing Ears (look of item 5074)
    32186, // Dark Blinder (look of item 5104)
    32187, // Elven Sunglasses (look of item 5245)
    32188, // Robo Eye (look of item 5325)
    32189, // Peco Ears (look of item 5358)
    32190, // Angel Spirit (look of item 5389)
  ],
  low: [
    32191, // Flu Mask (look of item 2218)
    32192, // Bandit Beard (look of item 2237)
    32193, // Grampa Beard (look of item 2241)
    32194, // Gangster Mask (look of item 2265)
    32195, // Iron Cain (look of item 2266)
    32196, // Cigarette (look of item 2267)
    32197, // Pipe (look of item 2268)
    32198, // Romantic Flower (look of item 2269)
    32199, // Romantic Leaf (look of item 2270)
    32200, // Oxygen Mask (look of item 5004)
    32201, // Pussy Cat Bell (look of item 5051)
    32202, // Assassin Mask (look of item 5054)
    32203, // Romantic White Flower (look of item 5206)
    32204, // Pirate Dagger (look of item 5305)
    32205, // Gangster Scarf (look of item 5361)
    32206, // Ninja Scroll (look of item 5362)
    32207, // Gentleman's Pipe (look of item 5377)
    32208, // Fish In Mouth (look of item 5403)
    32209, // Sweet Candy (look of item 5412)
    32210, // Rainbow Scarf (look of item 5463)
    32211, // Well-Chewed Pencil (look of item 5574)
    32212, // Bubble Gum In Mouth (look of item 5597)
  ],
})

/** A bot's costume, the same every time for the same name: most wear an upper one, many a middle or lower one. */
export function costumeFor(name) {
  const random = seeded(nameSeed(`costume:${name}`))
  const chance = (odds, list) => (random() < odds ? pick(list, random) : 0)
  return { top: chance(0.9, costumes.top), mid: chance(0.45, costumes.mid), low: chance(0.55, costumes.low) }
}

// ---- world bots' levels ----

/**
 * The status points a character has had by `level` (rAthena db/pre-re/statpoint.yml): 48 at level 1, then
 * (level + 15) / 5 at every level up, 1273 by 99. A transcendent character starts with 52 more
 * (conf/battle/player.conf, transcendent_status_points).
 */
export function statusPoints(level, transcendent = false) {
  let points = 48
  for (let at = 1; at < level; at++) points += Math.floor((at + 15) / 5)
  return points + (transcendent ? 52 : 0)
}

/** What a spread of stats cost from 1 each: a point above x costs (x - 1) / 10 + 2 (rAthena PC_STATUS_POINT_COST). */
export function statCost(stats) {
  let total = 0
  for (const value of stats) for (let at = 1; at < value; at++) total += Math.floor((at - 1) / 10) + 2
  return total
}

export const isTranscendent = job => job.id >= 4001

/**
 * A job's stats at `level`: its level-99 spread, every stat brought down alike towards 1 until the spread costs
 * the same share of the level's status points as the full spread costs of 99's.
 */
export function statsForLevel(job, level) {
  if (level >= 99) return [...job.stats]
  const transcendent = isTranscendent(job)
  const allowed = (statCost(job.stats) * statusPoints(level, transcendent)) / statusPoints(99, transcendent)
  const scaled = share => job.stats.map(value => Math.max(1, Math.round(1 + (value - 1) * share)))
  let low = 0
  let high = 1
  for (let step = 0; step < 24; step++) {
    const middle = (low + high) / 2
    if (statCost(scaled(middle)) <= allowed) low = middle
    else high = middle
  }
  return scaled(low)
}

// How world bots' levels spread (Bifrost's own): a live server has characters at every stage, so most are on
// the way up and some are at the top. A second job comes at Job Level 40 to 50 of a first, near Base Level 50;
// a transcendent one after a rebirth at 99, near Base Level 70. [lowest, highest, share of bots].
const levelBands = Object.freeze({
  second: [[50, 64, 0.3], [65, 79, 0.3], [80, 98, 0.25], [99, 99, 0.15]],
  transcendent: [[70, 84, 0.35], [85, 98, 0.4], [99, 99, 0.25]],
})

/** The lowest Base Level a world bot of `job` has. */
export const lowestLevel = job => levelBands[isTranscendent(job) ? "transcendent" : "second"][0][0]

/** A world bot's Base Level, the same every time for the same name and job. */
export function levelFor(name, jobName) {
  const job = jobOf(jobName)
  const random = seeded(nameSeed(`level:${name}`))
  let roll = random()
  for (const [low, high, share] of levelBands[job && isTranscendent(job) ? "transcendent" : "second"]) {
    if (roll < share) return low + Math.floor(random() * (high - low + 1))
    roll -= share
  }
  return 99
}

// The Base Level the builds' gear needs, where it is above 45 (EquipLevelMin in db/pre-re/item_db_equip.yml at
// the pinned commit). rAthena takes off at sign-in what a character is too low to wear (pc_checkitem).
export const equipLevels = Object.freeze({
  1171: 48, 1181: 90, 1285: 50, 1420: 65, 1544: 50, 1572: 60, 1624: 70, 1631: 70, 1647: 50, 1745: 50, 1922: 65,
  1976: 65, 2115: 65, 2123: 55, 2367: 50, 2373: 60, 2374: 55, 2375: 55, 2376: 80, 2377: 80, 2378: 80, 2379: 80,
  2423: 85, 2435: 80, 2436: 80, 2536: 60, 2554: 90, 2621: 90, 2624: 90, 2671: 65, 2701: 90, 2720: 70, 2721: 70,
  2722: 70, 2723: 70, 2724: 70, 2725: 70, 2789: 60, 5123: 65, 5361: 60, 5463: 90, 13413: 75,
})

// Which first job each bot job grew from, for the gear its line may wear (Jobs in item_db_equip.yml).
const jobLines = Object.freeze({
  Knight: "swordman", Crusader: "swordman", "Lord Knight": "swordman", Paladin: "swordman",
  Blacksmith: "merchant", Whitesmith: "merchant", Alchemist: "merchant", Creator: "merchant",
  Assassin: "thief", Rogue: "thief", Stalker: "thief", "Assassin Cross": "thief",
  Priest: "acolyte", Monk: "acolyte", "High Priest": "acolyte", Champion: "acolyte",
  Wizard: "mage", Sage: "mage", "High Wizard": "mage", Professor: "mage",
  Hunter: "archer", Bard: "archer", Dancer: "archer", Clown: "archer", Gypsy: "archer", Sniper: "archer",
})
const lineIs = (...lines) => job => lines.includes(jobLines[job.name])

// What a bot too low for a piece of its build wears in its place, the first that fits: shop gear of the same slot
// that its job may wear (Jobs and Classes in item_db_equip.yml), with the piece's refine and as many of its cards
// as there are slots. A weapon stays the kind its skills need: a Bard's instrument, a Dancer's whip.
const standIn = (id, slots, fits = () => true) => ({ id, slots, fits })
const levelStandIns = Object.freeze({
  weapon: [
    standIn(1611, 2, job => job.name === "Priest" || job.name === "Sage"), // Arc Wand [2] (Level 24)
    standIn(1912, 2, job => job.song === skills.poemOfBragi), // Guh Moon Goh [2] (27)
    standIn(1961, 2, job => job.song === skills.serviceForYou), // Whip [2] (30)
    standIn(1171, 2, job => job.name === "Lord Knight"), // Zweihander [2] (48)
    standIn(1127, 3, job => job.name === "Creator"), // Saber [3] (27)
  ],
  shield: [standIn(2104, 1, job => jobLines[job.name] !== "mage"), standIn(2102, 1)], // Buckler [1], Guard [1]
  armor: [
    standIn(2317, 1, lineIs("swordman")), // Plate Armor [1] (40)
    standIn(2315, 1, lineIs("merchant")), // Chain Mail [1]
    standIn(2336, 1, lineIs("thief")), // Thief Clothes [1]
    standIn(2326, 1, lineIs("acolyte")), // Saint's Robe [1]
    standIn(2333, 1, lineIs("mage")), // Silver Robe [1]
    standIn(2331, 1, lineIs("archer")), // Tights [1] (45)
  ],
  garment: [standIn(2536, 1), standIn(2506, 1, lineIs("swordman", "merchant", "thief")), standIn(2504, 1)], // Skin of Ventus (60), Manteau [1], Muffler [1]
  shoes: [standIn(2433, 1, isTranscendent), standIn(2406, 1, lineIs("swordman", "merchant", "thief", "archer")), standIn(2404, 1)], // Diabolus Boots, Boots [1], Shoes [1]
  accessory: [standIn(2729, 1, isTranscendent), standIn(2607, 1)], // Diabolus Ring, Clip
})
const standInSlot = { weapon: "weapon", shield: "shield", armor: "armor", garment: "garment", shoes: "shoes", accLeft: "accessory", accRight: "accessory", acc: "accessory" }

/**
 * `job`'s build as a character of `level` may wear it: each piece above its level swapped for the first stand-in
 * that fits, or left off where there is none (headgear: the bot's own look-only headgear shows instead).
 */
export function gearForLevel(job, level = 99) {
  if (!job) return job
  const out = { ...job }
  for (const key of [...Object.keys(standInSlot), "headTop", "headMid", "headLow"]) {
    const piece = job[key]
    if (!piece) continue
    const id = typeof piece === "number" ? piece : piece.id
    if ((equipLevels[id] ?? 0) <= level) continue
    const entry = (levelStandIns[standInSlot[key]] ?? []).find(option => (equipLevels[option.id] ?? 0) <= level && option.fits(job))
    out[key] = entry
      ? { ...(typeof piece === "number" ? { refine: 0, cards: [] } : piece), id: entry.id, cards: (piece.cards ?? []).slice(0, entry.slots) }
      : undefined
  }
  return out
}

/**
 * How well a bot is geared, as one number: 1 for a level 99 build's full kit (+9 and +10 pieces with their cards),
 * less for lower refines, missing cards and pieces its level cannot wear yet (gearForLevel), and the gear tier of
 * battleground bots (gearForTier). Each piece counts 1, plus a tenth per refine and a half per card. Bifrost's own
 * measure, for choosing an MVP a bot squad can take (bots/mvps.mjs).
 */
export function gearScore(bot, inventory) {
  if (inventory?.size) {
    let score = 0
    for (const item of inventory.values()) {
      if (!item.equipped || item.equipped >= wear.costumeTop) continue
      score += 1 + (item.refine ?? 0) / 10 + (item.cards ?? []).filter(Boolean).length / 2
    }
    return Math.min(1.25, score / 17)
  }
  const job = gearForLevel(gearForTier(jobOf(bot?.job), bot?.gearTier), levelOf(bot))
  if (!job) return 0
  let score = 0
  for (const key of ["weapon", "shield", "armor", "garment", "shoes", "accLeft", "accRight", "headTop", "headMid", "headLow"]) {
    const piece = job[key]
    if (!piece) continue
    if (typeof piece === "number") { score += 1; continue }
    score += 1 + (piece.refine ?? 0) / 10 + (piece.cards ?? []).filter(Boolean).length / 2
  }
  // 17 is a two-handed melee build's full kit: +10 weapon with two cards, four +9 pieces with a card each, two
  // accessories (one with a card), two plain lower headgears.
  return Math.min(1.25, score / 17)
}

/** A bot's Base Level: its plan's, or 99 for bots without one (battleground bots fight at the top, KVM is 80 and up). */
export const levelOf = bot => (Number.isInteger(bot?.level) ? Math.max(1, Math.min(99, bot.level)) : 99)

// What each solo role does, and the places they anchor to.
export const roles = ["wanderer", "buffer", "sitter", "hunter"]
export const places = {
  town: { map: "prontera", home: { x: 156, y: 185 }, radius: 16 },
  field: { map: "prt_fild08", home: { x: 200, y: 200 }, radius: 30 },
  towerLobby: { map: "e_tower", home: { x: 76, y: 109 }, stone: { x: 81, y: 105 } },
}

// Prontera landmarks bots visit during natural town routines.
export const townSpots = [
  { name: "fountain", x: 156, y: 185, radius: 9 },
  { name: "healer", x: 146, y: 190, radius: 3 },
  { name: "warper", x: 159, y: 189, radius: 3 },
  { name: "westSquare", x: 144, y: 178, radius: 6 },
  { name: "eastSquare", x: 168, y: 178, radius: 6 },
  { name: "southGate", x: 156, y: 165, radius: 7 },
]

/** A random number generator with a seed, so tests and a bot's look are the same every time. */
export function seeded(seed) {
  let value = seed >>> 0 || 1
  return () => {
    value ^= value << 13
    value ^= value >>> 17
    value ^= value << 5
    return (value >>> 0) / 4294967296
  }
}

const pick = (list, random) => list[Math.floor(random() * list.length)]

/**
 * The plan for `count` bots: who they are, where they live, and what they do. Bots already saved keep their
 * account, character and job; new ones are added after them and spread across all 80 Pre-Renewal world maps.
 * Passing the host's companion registry allows benching unclaimed duplicates to fill missing jobs.
 * Homes are dealt by job (world.mjs `placeHome`), so every town and hunting ground has a mix of jobs. A saved
 * bot whose home was dealt by an older layout gets a new one, marked `relocate` when it moves to another map, so
 * that the host puts its character there before it signs in (bots.mjs). Every bot has a Base Level (`levelFor`;
 * a saved bot keeps the one it has grown to), and a hunter whose ground is too strong for it is moved as well.
 */
export function planRoster(count, saved = [], companions) {
  const load = homeLoad()
  // Deduplicate saved bots by username so upgrading an older or partially duplicated roster never creates collisions.
  const seenSavedUsers = new Set()
  const uniqueSaved = []
  for (const bot of saved) {
    if (!bot?.username) continue
    const key = bot.username.toLowerCase()
    if (seenSavedUsers.has(key)) continue
    seenSavedUsers.add(key)
    uniqueSaved.push(bot)
  }
  // A full legacy roster otherwise never sees a new job. Give missing jobs the free slots first,
  // then bench only unclaimed duplicates. runBots retains every benched account and its inventory.
  const active = uniqueSaved.slice(0, count)
  const additions = []
  if (companions && count >= jobs.length && active.length) {
    const totals = new Map()
    for (const bot of active) totals.set(bot.job, (totals.get(bot.job) ?? 0) + 1)
    for (const job of jobs) {
      if (totals.has(job.name)) continue
      if (active.length + additions.length >= count) {
        const i = active.findLastIndex(bot => totals.get(bot.job) > 1 && !companions[bot.username])
        if (i < 0) break
        const [retired] = active.splice(i, 1)
        totals.set(retired.job, totals.get(retired.job) - 1)
      }
      const reserve = uniqueSaved.find(bot => bot.job === job.name)
      if (reserve) active.push(reserve)
      else additions.push(job)
    }
  }
  // Names already spoken for: every saved bot's name, and the name inside every saved account (a bot renamed to fit
  // its job keeps its old account), so a new bot's `bot<name>` account never collides with one already made, benched
  // bots' included.
  const taken = new Set(uniqueSaved.flatMap(bot => [bot.name.toLowerCase(), bot.username.toLowerCase().replace(/^bot/, "")]))
  const kept = active.map((bot, index) => fitIdentity({
    ...bot,
    level: Number.isInteger(bot.level) ? bot.level : levelFor(bot.name, bot.job),
    // A bot from an older layout takes the role this layout deals it, and so a new home below.
    role: bot.layout === homeLayout || bot.role === "battleground" ? bot.role : roleFor(index, jobOf(bot.job)),
  }, { taken, rename: sex => fittingName(sex, taken) ?? botNameFor(index, { sex, taken }) }))
  const stays = bot => bot.career && bot.home || bot.layout === homeLayout && bot.home && (bot.role !== "hunter" || fitsLevel(bot.home.map, bot.level))
  // Bots already on this layout, on ground they can hold, stay where they are; the others are placed around them.
  for (const bot of kept) if (stays(bot)) load.add(bot.home, bot.job)
  const roster = kept.map((bot, index) => {
    const entry = { ...bot, costume: bot.costume ?? costumeFor(bot.name) }
    if (stays(bot)) return entry
    const zone = placeHome(index, bot.role, bot.job, load, bot.level)
    entry.home = { map: zone.map, x: zone.x, y: zone.y, radius: zone.radius }
    entry.layout = homeLayout
    if (bot.home?.map !== zone.map || bot.relocate) entry.relocate = true
    return entry
  })
  for (let index = roster.length; index < count; index++) {
    const job = additions.shift() ?? jobs[index % jobs.length]
    const name = botNameFor(index, { sex: job.sex, taken })
    taken.add(name.toLowerCase())
    const username = `bot${name.toLowerCase()}`
    const random = seeded(index * 7919 + 17)
    const role = roleFor(index, job)
    const level = levelFor(name, job.name)
    const zone = placeHome(index, role, job.name, load, level)
    roster.push({
      name,
      username,
      password: randomBytes(10).toString("hex"),
      job: job.name,
      level,
      role,
      home: { map: zone.map, x: zone.x, y: zone.y, radius: zone.radius },
      layout: homeLayout,
      sex: sexFor(job, name, random),
      hair: 1 + Math.floor(random() * 17),
      hairColor: Math.floor(random() * 9),
      clothesColor: Math.floor(random() * 4),
      headTop: random() < 0.75 ? pick(headgear, random)[0] : 0,
      headMid: random() < 0.35 ? pick(glasses, random)[0] : 0,
      headLow: random() < 0.25 ? pick(lowerHead, random)[0] : 0,
      costume: costumeFor(name),
      ready: false,
      version: buildVersion,
    })
  }
  return roster
}

export const jobOf = name => jobs.find(job => job.name === name)

/**
 * The role of the world bot at `index` (Bifrost's own split). Priests and High Priests buff in town. The first 12
 * keep the classic town-heavy balance. After them, seven in ten bots live in a town, where players meet them, and
 * three hunt in the fields and dungeons; of the town bots two in five mostly sit. The roll is a hash of the index,
 * not its place in the round of jobs, so every job has hunters and town bots alike. Bots past the first 1,000 lean
 * the other way, two in three hunting, so a world of 1,500 has about 900 in town and 600 out in the world.
 */
export function roleFor(index, job) {
  if (job?.buffer) return "buffer"
  if (index < 12) return index % 4 === 3 ? "hunter" : index % 3 === 0 ? "sitter" : "wanderer"
  const roll = (Math.imul(index + 1, 2654435761) >>> 0) % 1000
  // Buffers already make about one in eleven bots, so hunters take a third of the rest for three in ten overall.
  if (roll < (index < 1000 ? 330 : 660)) return "hunter"
  return roll % 5 < 2 ? "sitter" : "wanderer"
}

// A bot's sex: what its job requires (Bard, Dancer), else what its name reads as, else a coin toss. The toss is
// still drawn for every bot whose job leaves it free, so the looks drawn after it from the same seed stay as before.
function sexFor(job, name, random) {
  if (job?.sex) return job.sex
  const toss = random() < 0.5 ? "M" : "F"
  return nameSex(name) ?? toss
}

/**
 * Takes a name out of `names` for a bot of `sex`: the first that reads as that sex, else the first that suits
 * either, else the first. Without a sex it is simply the first, as before.
 */
function takeName(names, sex) {
  const tests = sex ? [name => nameSex(name) === sex, name => !nameSex(name), () => true] : [() => true]
  for (const fits of tests) {
    const at = names.findIndex(fits)
    if (at >= 0) return names.splice(at, 1)[0]
  }
  return undefined
}

/**
 * Makes a saved bot's sex fit its name. Its sex follows the name; a Bard or Dancer, whose sex the job fixes, gets
 * a new name that fits instead (`rename`). Either change is marked `identity` with what the character had, so that
 * the host writes it to the account and character while the bot is offline (bots.mjs, identityStatements); the
 * account (`username`), and the bot's memories kept under it, stay.
 */
function fitIdentity(bot, { taken, rename }) {
  if (bot.identity) return bot
  const fixed = jobOf(bot.job)?.sex
  const reads = nameSex(bot.name)
  if (fixed && reads && reads !== fixed) {
    const name = rename(fixed)
    taken.add(name.toLowerCase())
    return { ...bot, name, sex: fixed, identity: { name: bot.name, sex: bot.sex } }
  }
  if (!fixed && reads && bot.sex !== reads) return { ...bot, sex: reads, identity: { name: bot.name, sex: bot.sex } }
  return bot
}

/**
 * SQL that gives a saved bot's account and character the sex and name its plan now has (fitIdentity). The
 * character is found by the account, so it works whatever name the character still has.
 */
export function identityStatements(bot) {
  const account = `(SELECT account_id FROM login WHERE userid=${quote(bot.username)})`
  return [
    `UPDATE login SET sex=${quote(bot.sex)} WHERE userid=${quote(bot.username)};`,
    `UPDATE \`char\` SET name=${quote(bot.name)}, sex=${quote(bot.sex)} WHERE account_id=${account} AND char_num=0;`,
  ].join("\n")
}

// ---- battleground bots (Bifrost's own) ----

// How well battleground bots are geared. Every tier is PvP gear: the monster builds' boss cards (Abysmal Knight,
// Skeleton Worker, Archer Skeleton) become Hydra (+20% against Demi-Human, which players are) and shields carry
// Thara Frog (-30% from Demi-Human). Cards only go where the build already has one, so no item gets a slot it lacks.
//   budget:   +4 gear, no cards
//   standard: +7 gear, Hydra weapons, Thara Frog shield, Marc armor, Raydric garment, Verit shoes; plain headgear
//   bis:      +10 weapons and +9 gear with the build's own armor, garment, shoe and headgear cards
export const gearTiers = Object.freeze(["budget", "standard", "bis"])
const pvpCards = Object.freeze({ hydra: 4035, tharaFrog: 4058 })
const monsterOnlyCards = new Set([cards.abysmalKnight, cards.skeletonWorker, cards.archerSkeleton])

export function gearForTier(job, tier) {
  if (!job || !gearTiers.includes(tier)) return job
  const piece = (entry, { refine, cardFor }) => {
    if (!entry) return entry
    const base = typeof entry === "number" ? { id: entry, refine: 0, cards: [] } : entry
    const cardsNow = (base.cards ?? []).filter(Boolean).map(card => cardFor(card))
    return { ...base, refine: refine ?? base.refine, cards: cardsNow.filter(Boolean) }
  }
  const none = () => 0
  const keep = card => card
  const weaponCard = card => (monsterOnlyCards.has(card) ? pvpCards.hydra : card)
  const budget = tier === "budget"
  const standard = tier === "standard"
  const same = (card, plain) => (budget ? none : standard ? () => plain : keep)
  return {
    ...job,
    weapon: piece(job.weapon, { refine: budget ? 4 : standard ? 7 : 10, cardFor: budget ? none : weaponCard }),
    shield: piece(job.shield, { refine: budget ? 4 : standard ? 7 : 9, cardFor: budget ? none : () => pvpCards.tharaFrog }),
    armor: piece(job.armor, { refine: budget ? 4 : standard ? 7 : 9, cardFor: same(0, cards.marc) }),
    garment: piece(job.garment, { refine: budget ? 4 : standard ? 7 : 9, cardFor: same(0, cards.raydric) }),
    shoes: piece(job.shoes, { refine: budget ? 4 : standard ? 7 : undefined, cardFor: same(0, cards.verit) }),
    accLeft: piece(job.accLeft, { cardFor: budget ? none : keep }),
    accRight: piece(job.accRight, { cardFor: budget ? none : keep }),
    acc: piece(job.acc, { cardFor: budget ? none : keep }),
    headTop: piece(job.headTop, { refine: budget || standard ? 4 : undefined, cardFor: budget || standard ? none : keep }),
    headMid: piece(job.headMid, { cardFor: budget || standard ? none : keep }),
    headLow: piece(job.headLow, { cardFor: budget || standard ? none : keep }),
  }
}

// The jobs battleground bots play, by their part in a team (battle.mjs teamParts). Every job a bot can play is
// here, healers and front lines more than once: the roster is larger than any queue wants and bots take turns
// (battle.mjs chooseForQueue), so each match brings a different crowd.
export const battlegroundGroups = Object.freeze({
  healer: ["High Priest", "Priest", "High Priest", "Priest", "High Priest", "Priest", "High Priest", "Priest", "High Priest", "Priest"],
  front: ["Lord Knight", "Paladin", "Knight", "Crusader", "Lord Knight", "Paladin", "Knight", "Crusader", "Lord Knight", "Paladin"],
  magic: ["High Wizard", "Professor", "Wizard", "Sage", "High Wizard", "Professor", "Wizard", "Sage", "High Wizard", "Wizard"],
  range: ["Sniper", "Hunter", "Bard", "Dancer", "Sniper", "Hunter", "Sniper", "Gypsy", "Clown", "Hunter"],
  damage: ["Assassin Cross", "Champion", "Rogue", "Creator", "Assassin", "Monk", "Blacksmith", "Alchemist", "Whitesmith", "Stalker"],
})

// Enough for every queue at once: 9 waiting for KVM and two full 10 against 10 matches with a player in each.
export const battlegroundRosterSize = 48

const groupOfJob = new Map(Object.entries(battlegroundGroups).flatMap(([group, names]) => names.map(name => [name, group])))

/** The job of the `index`th battleground bot: the five parts in turn, each part's list in order. */
function battlegroundJob(index) {
  // The last partial round needs a tenth damage slot to cover all ten jobs in the 48-player pool.
  if (index === battlegroundRosterSize - 1) return battlegroundGroups.damage.at(-1)
  const parts = Object.keys(battlegroundGroups)
  const list = battlegroundGroups[parts[index % parts.length]]
  return list[Math.floor(index / parts.length) % list.length]
}

// Battleground bots wait in the battleground lobby (bat_room), where every battleground sends its players back.
export const battlegroundLobby = Object.freeze({ map: "bat_room", x: 154, y: 150, radius: 6 })

const nameSeed = name => [...name].reduce((hash, letter) => Math.imul(hash ^ letter.charCodeAt(0), 16777619), 2166136261) >>> 0

/**
 * Plans `count` battleground bots with `tier` gear. A saved bot of a job the roster still wants keeps its account
 * and character; new ones get names of their own (world.mjs battlegroundNames), never a world bot's.
 */
export function planBattlegroundRoster(count, saved = [], tier = "standard") {
  const unused = [...saved]
  const used = new Set(saved.map(bot => bot.name.toLowerCase()))
  const names = battlegroundNames(count + saved.length + 64).filter(name => !used.has(name.toLowerCase()))
  const roster = []
  for (let index = 0; index < count; index++) {
    const job = battlegroundJob(index)
    const at = unused.findIndex(old => old.job === job)
    if (at >= 0) {
      const [saved] = unused.splice(at, 1)
      const old = fitIdentity(saved, { taken: used, rename: sex => takeName(names, sex) })
      // A new tier means new gear: provision again.
      roster.push({ ...old, group: groupOfJob.get(job), home: { ...battlegroundLobby }, ready: old.ready && old.gearTier === tier, gearTier: tier, costume: old.costume ?? costumeFor(old.name) })
      continue
    }
    const plan = jobOf(job)
    const name = takeName(names, plan.sex)
    const random = seeded(nameSeed(name))
    roster.push({
      name,
      username: `botbg${name.toLowerCase()}`.slice(0, 23),
      password: randomBytes(10).toString("hex"),
      job,
      group: groupOfJob.get(job),
      role: "battleground",
      gearTier: tier,
      home: { ...battlegroundLobby },
      sex: sexFor(plan, name, random),
      hair: 1 + Math.floor(random() * 17),
      hairColor: Math.floor(random() * 9),
      clothesColor: Math.floor(random() * 4),
      headTop: 0,
      headMid: 0,
      headLow: 0,
      costume: costumeFor(name),
      ready: false,
      version: buildVersion,
    })
  }
  return roster
}

export const quote = value => `'${String(value).replaceAll("\\", "\\\\").replaceAll("'", "''")}'`

/**
 * The SQL that makes (or repairs) a bot's account: rAthena's login table has no unique key on the name, so the
 * row is changed when it is there and added when it is not.
 */
export function accountStatements(bot) {
  return [
    `UPDATE login SET user_pass=${quote(bot.password)}, sex=${quote(bot.sex)} WHERE userid=${quote(bot.username)};`,
    `INSERT INTO login (userid, user_pass, sex, group_id) SELECT ${quote(bot.username)}, ${quote(bot.password)}, ${quote(bot.sex)}, 0`
      + ` FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM login WHERE userid=${quote(bot.username)});`,
  ].join("\n")
}

/**
 * Equipment and consumable inventory rows for a bot build:
 * `[itemId, amount, equipMask, refine, card0, card1, card2, card3]`.
 */
export function buildInventory(bot, job = jobOf(bot.job)) {
  job = gearForLevel(gearForTier(job, bot.gearTier), levelOf(bot))
  const items = []
  const addGear = (entry, equipMask, defaultRefine = 0) => {
    if (!entry) return
    if (typeof entry === "number") {
      items.push([entry, 1, equipMask, defaultRefine, 0, 0, 0, 0])
      return
    }
    const [c0 = 0, c1 = 0, c2 = 0, c3 = 0] = entry.cards ?? []
    items.push([entry.id, 1, entry.equip ?? equipMask, entry.refine ?? defaultRefine, c0, c1, c2, c3])
  }

  addGear(job.weapon, job.weapon?.equip ?? wear.rightHand, 9)
  addGear(job.shield, wear.leftHand, 9)
  addGear(job.armor, wear.armor, 9)
  addGear(job.garment, wear.garment, 9)
  addGear(job.shoes, wear.shoes, 9)
  if (job.accLeft || job.accRight) {
    addGear(job.accLeft, wear.accLeft, 0)
    addGear(job.accRight, wear.accRight, 0)
  } else if (job.acc) {
    addGear(job.acc, wear.accLeft, 0)
    addGear(job.acc, wear.accRight, 0)
  }
  const isWorldProf = Boolean(bot.role && bot.role !== "battleground" && !bot.gearTier && job.name === "Professor")
  addGear(job.headTop ?? bot.headTop, wear.headTop, 7)
  // World Professors wear Mistress Card in Mid headgear for authentic Hocus Pocus gemstone economy.
  const headMid = isWorldProf && levelOf(bot) >= 85 ? gear(2202, 0, cards.mistress) : (job.headMid ?? bot.headMid)
  addGear(headMid, wear.headMid, 0)
  addGear(job.headLow ?? bot.headLow, wear.headLow, 0)
  addGear(bot.costume?.top, wear.costumeTop, 0)
  addGear(bot.costume?.mid, wear.costumeMid, 0)
  addGear(bot.costume?.low, wear.costumeLow, 0)
  return [...items, ...buildSupplies(bot, job)]
}

/**
 * The consumables a bot carries, as inventory rows like buildInventory's: potions, wings, arrows (the Neutral
 * Arrows worn in the ammunition slot), gemstones, bottles and its homunculus's food.
 */
export function buildSupplies(bot, job = jobOf(bot.job)) {
  const items = []
  const addItem = (id, amount, equipMask = 0) => items.push([id, amount, equipMask, 0, 0, 0, 0, 0])

  // Weight-safe battle supplies (<48% weight across all jobs so natural HP/SP regeneration stays active).
  addItem(consumables.whitePot, job.extraPots || job.bottles ? 50 : 35)
  addItem(consumables.mastela, 6)
  addItem(consumables.bluePot, job.extraPots ? 14 : 10)
  addItem(consumables.greenPot, 8)
  addItem(consumables.yggBerry, job.extraPots ? 5 : 4)
  if (bot.role && bot.role !== "battleground" && !bot.gearTier) addItem(consumables.flyWing, 8)
  addItem(consumables.butterflyWing, 5)
  addItem(consumables.token, 5)
  if (job.arrows) {
    addItem(consumables.arrow, 2000, wear.arrow)
    addItem(consumables.silverArrow, 300)
    addItem(consumables.fireArrow, 200)
    addItem(consumables.immaterialArrow, 150)
  } else if (job.lightArrows) {
    addItem(consumables.arrow, 800, wear.arrow)
  }
  if (job.gems) addItem(consumables.blueGem, job.gems)
  if (job.yggLeaves) addItem(consumables.yggLeaf, job.yggLeaves)
  if (job.yellowGems) {
    // World Professors carry 500 Yellow Gemstones (paired with Mistress Card + Gym Pass ALL_INCCARRY = 500 Hocus rolls!).
    const extraHocusGems = (bot.role && bot.role !== "battleground" && !bot.gearTier && job.name === "Professor") ? 480 : 0
    addItem(consumables.yellowGem, job.yellowGems + extraHocusGems)
  }
  if (job.name === "Professor") addItem(consumables.cobweb, 12)
  if (bot.role && bot.role !== "battleground" && !bot.gearTier) {
    const level = levelOf(bot)
    if (level >= 88 && (job.archetype === "tank" || job.archetype === "melee" || job.archetype === "ranged")) {
      addItem(consumables.bloodyBranch, 2)
    } else if (level >= 65 && job.archetype !== "support") {
      addItem(consumables.deadBranch, 3)
    }
  }
  if (job.poison) addItem(consumables.poisonBottle, 10)
  if (job.bottles) {
    addItem(consumables.fireBottle, 60)
    addItem(consumables.acidBottle, 60)
    addItem(consumables.regWhitePot, 25)
  }
  if (job.coats) addItem(consumables.coatingBottle, 20)
  if (job.homunculus) {
    const spec = homunculusSpecFor(bot)
    addItem(spec.food, 30)
    if (spec.species === "lif") addItem(consumables.redSlimPot, 25)
    addItem(consumables.embryo, 2)
  }
  return items
}

/**
 * Full skill list for a bot: Basic Skill Lv.9, all job skills, and every skill those need learned first, at the
 * level they need, so the server keeps them all at sign-in.
 */
export function buildSkills(job) {
  const levels = new Map([[skills.basic, 9]])
  const queue = []
  const want = (id, level) => {
    if ((levels.get(id) ?? 0) >= level) return
    levels.set(id, level)
    queue.push(id)
  }
  for (const [id, level] of job.skills ?? []) want(id, level)
  while (queue.length) {
    const id = queue.shift()
    for (const [need, level] of job.requires?.[id] ?? skillRequirements[id] ?? []) want(need, level)
  }
  return [...levels]
}

const inventoryValue = (charId, [id, amount, equip, refine, c0 = 0, c1 = 0, c2 = 0, c3 = 0]) =>
  `(${charId}, ${id}, ${amount}, ${equip}, 1, ${refine}, ${c0}, ${c1}, ${c2}, ${c3})`

/** SQL statements to provision evolved Lv.99 Homunculi (plus skill_homunculus and char.homun_id) for Alchemist/Creator bots. */
export function homunculusStatements(entries) {
  const alch = entries.filter(({ bot }) => jobOf(bot.job)?.homunculus)
  if (!alch.length) return ""
  const ids = alch.map(e => e.charId).join(", ")
  const statements = [
    `DELETE FROM skill_homunculus WHERE homun_id IN (SELECT homun_id FROM homunculus WHERE char_id IN (${ids}));`,
    `DELETE FROM homunculus WHERE char_id IN (${ids});`,
  ]
  const homRows = []
  for (const { bot, charId } of alch) {
    const spec = homunculusSpecFor(bot)
    const [str, agi, vit, intStat, dex, luk] = spec.stats
    homRows.push(
      `(${charId}, ${spec.classId}, ${spec.prevClass}, ${quote(spec.name)}, 99, 0, 91100, 90,`
      + ` ${str}, ${agi}, ${vit}, ${intStat}, ${dex}, ${luk}, ${spec.hp}, ${spec.hp}, ${spec.sp}, ${spec.sp}, 0, 1, 1, 0, 1)`,
    )
  }
  statements.push(
    `INSERT INTO homunculus (char_id, class, prev_class, name, level, exp, intimacy, hunger,`
      + ` str, agi, vit, \`int\`, dex, luk, hp, max_hp, sp, max_sp, skill_point, alive, rename_flag, vaporize, autofeed)`
      + ` VALUES ${homRows.join(", ")};`,
  )
  statements.push(
    `UPDATE \`char\` c JOIN homunculus h ON h.char_id = c.char_id SET c.homun_id = h.homun_id WHERE c.char_id IN (${ids});`,
  )
  for (const { bot, charId } of alch) {
    const spec = homunculusSpecFor(bot)
    for (const [skillId, lv] of spec.skills) {
      statements.push(
        `INSERT INTO skill_homunculus (homun_id, id, lv) SELECT homun_id, ${skillId}, ${lv} FROM homunculus WHERE char_id=${charId};`,
      )
    }
  }
  return statements.join("\n")
}

/** The zeny a bot is set up with, and what the refill at each start gives back (zenyRefillStatement). */
export const startingZeny = 5000000

/**
 * The SQL that gives the bots of `bots` (roster plans) their starting zeny back when they hold less, or "" for none.
 * Bots buy potions, wings, arrows and gemstones on their town trips and earn little back from the loot they sell,
 * so without it every hunter's purse only shrinks. rAthena keeps a signed-in character's zeny in memory and writes
 * it back when it saves, so only signed-out characters are changed; one the server still holds from a stop seconds
 * ago is refilled at the next start. A bot with more keeps it.
 */
export function zenyRefillStatement(bots) {
  if (!bots.length) return ""
  return `UPDATE \`char\` c JOIN login l ON l.account_id = c.account_id SET c.zeny = ${startingZeny}`
    + ` WHERE c.online = 0 AND c.zeny < ${startingZeny} AND l.userid IN (${bots.map(bot => quote(bot.username)).join(", ")});`
}

/**
 * The SQL that turns a freshly made Novice into (or upgrades an offline bot to) its full Pre-Renewal build.
 * The character must be offline when this runs.
 */
export function setupStatements(bot, charId, spawn, { preserveMap = false } = {}) {
  const job = jobOf(bot.job)
  const level = levelOf(bot)
  const [str, agi, vit, int, dex, luk] = statsForLevel(job, level)
  const clothesColor = Number.isInteger(bot.clothesColor) ? bot.clothesColor : 0
  const items = buildInventory(bot, job)
  const skillRows = buildSkills(job)
  const mapClause = preserveMap
    ? ""
    : `, last_map=${quote(spawn.map)}, last_x=${spawn.x}, last_y=${spawn.y}, save_map='prontera', save_x=156, save_y=185`

  const statements = [
    `UPDATE \`char\` SET class=${job.id}, base_level=${level}, base_exp=0, job_level=${job.jobLevel}, str=${str}, agi=${agi}, vit=${vit}, \`int\`=${int}, dex=${dex}, luk=${luk},`
      + ` status_point=0, skill_point=0, hair=${bot.hair}, hair_color=${bot.hairColor}, clothes_color=${clothesColor}, shield=${shieldLook(gearForLevel(job, level))},`
      + ` zeny=${startingZeny}, hp=99999, sp=99999${mapClause} WHERE char_id=${charId};`,
    `DELETE FROM inventory WHERE char_id=${charId};`,
    `INSERT INTO inventory (char_id, nameid, amount, equip, identify, refine, card0, card1, card2, card3) VALUES ${items.map(row => inventoryValue(charId, row)).join(", ")};`,
    `DELETE FROM skill WHERE char_id=${charId};`,
    `INSERT INTO skill (char_id, id, lv, flag) VALUES ${skillRows.map(([id, lv]) => `(${charId}, ${id}, ${lv}, 0)`).join(", ")};`,
  ]
  const homSql = homunculusStatements([{ bot, charId }])
  if (homSql) statements.push(homSql)
  return statements.join("\n")
}

/** Batched SQL to create or refresh many bot accounts in one database round-trip. */
export function batchAccountStatements(bots) {
  return bots.map(bot => accountStatements(bot)).join("\n")
}

/**
 * Batched SQL to directly insert brand-new bot characters into `char` (with full stats, look, and world spawn)
 * and update any outdated offline characters — provisions 500 bots in under a second.
 */
export function batchCharacterStatements(creates, updates) {
  const statements = []
  const chunkSize = 100
  for (let i = 0; i < creates.length; i += chunkSize) {
    const chunk = creates.slice(i, i + chunkSize)
    const values = chunk.map(({ bot, accountId, spawn }) => {
      const job = bot.career ? { id: 0, jobLevel: 1 } : jobOf(bot.job)
      const level = bot.career ? 1 : levelOf(bot)
      const [str, agi, vit, int, dex, luk] = bot.career ? [9, 9, 1, 1, 9, 1] : statsForLevel(job, level)
      const clothesColor = Number.isInteger(bot.clothesColor) ? bot.clothesColor : 0
      return `(${accountId}, 0, ${quote(bot.name)}, ${quote(bot.sex)}, ${job.id}, ${level}, ${job.jobLevel},`
        + ` ${str}, ${agi}, ${vit}, ${int}, ${dex}, ${luk}, 0, 0, ${bot.hair}, ${bot.hairColor}, ${clothesColor}, ${shieldLook(job)},`
        + ` ${startingZeny}, 99999, 99999, 99999, 99999, ${quote(spawn.map)}, ${spawn.x}, ${spawn.y}, 'prontera', 156, 185)`
    })
    statements.push(
      `INSERT INTO \`char\` (account_id, char_num, name, sex, class, base_level, job_level, str, agi, vit, \`int\`, dex, luk,`
        + ` status_point, skill_point, hair, hair_color, clothes_color, shield, zeny, hp, max_hp, sp, max_sp,`
        + ` last_map, last_x, last_y, save_map, save_x, save_y) VALUES ${values.join(", ")};`,
    )
  }
  for (const { bot, charId, spawn, moveOnly } of updates) {
    if (moveOnly || bot.career) {
      if (!spawn) continue
      statements.push("UPDATE `char` SET last_map=" + quote(spawn.map) + ", last_x=" + spawn.x + ", last_y=" + spawn.y + " WHERE char_id=" + charId + ";")
      continue
    }
    const job = jobOf(bot.job)
    const level = levelOf(bot)
    const [str, agi, vit, int, dex, luk] = statsForLevel(job, level)
    const clothesColor = Number.isInteger(bot.clothesColor) ? bot.clothesColor : 0
    // A bot given a new home (planRoster `relocate`) starts there; its save point stays Prontera's.
    const moved = spawn ? `, last_map=${quote(spawn.map)}, last_x=${spawn.x}, last_y=${spawn.y}` : ""
    statements.push(
      `UPDATE \`char\` SET class=${job.id}, base_level=${level}, base_exp=0, job_level=${job.jobLevel}, str=${str}, agi=${agi}, vit=${vit}, \`int\`=${int}, dex=${dex}, luk=${luk},`
        + ` status_point=0, skill_point=0, hair=${bot.hair}, hair_color=${bot.hairColor}, clothes_color=${clothesColor}, shield=${shieldLook(gearForLevel(job, level))},`
      + ` zeny=${startingZeny}, hp=99999, sp=99999${moved} WHERE char_id=${charId};`,
    )
  }
  return statements.join("\n")
}

/** Batched SQL to replace inventories and skills for many offline bots in one database round-trip. */
export function batchLoadoutStatements(entries) {
  if (!entries.length) return ""
  const statements = []
  const chunkSize = 60
  for (let i = 0; i < entries.length; i += chunkSize) {
    const chunk = entries.slice(i, i + chunkSize)
    const ids = chunk.map(e => e.charId).join(", ")
    const invRows = []
    const skillRows = []
    for (const { bot, charId, starter } of chunk) {
      const job = jobOf(bot.job)
      if (bot.career) {
        for (const row of [[1201, 1, wear.rightHand, 0], [2301, 1, wear.armor, 0], [501, 40, 0, 0], [602, 2, 0, 0]]) {
          invRows.push(inventoryValue(charId, row))
        }
        statements.push("INSERT INTO char_reg_num (char_id, `key`, `index`, value) VALUES (" + charId + ",'BFApprentice',0," + (bot.job === "Knight" ? 1 : 2) + ");")
        continue
      }
      for (const row of buildInventory(bot, job)) {
        // Only newly created independent world bots grow into their planned armour.
        if (starter && row[2] === wear.armor) {
          row[3] = Math.min(3, row[3])
          row.fill(0, 4)
        }
        invRows.push(inventoryValue(charId, row))
      }
      for (const [id, lv] of buildSkills(job)) {
        skillRows.push(`(${charId}, ${id}, ${lv}, 0)`)
      }
      // World Professors receive Gym Pass Enlarge Weight Limit (ALL_INCCARRY 681 Lv 10, IsQuest=true) so 500 Yellow Gems stay <50% weight.
      if (bot.role && bot.role !== "battleground" && !bot.gearTier && job.name === "Professor") {
        skillRows.push(`(${charId}, ${skills.enlargeWeight}, 10, 0)`)
      }
    }
    statements.push(`DELETE FROM inventory WHERE char_id IN (${ids});`)
    if (invRows.length) statements.push(`INSERT INTO inventory (char_id, nameid, amount, equip, identify, refine, card0, card1, card2, card3) VALUES ${invRows.join(", ")};`)
    statements.push(`DELETE FROM skill WHERE char_id IN (${ids});`)
    if (skillRows.length) statements.push(`INSERT INTO skill (char_id, id, lv, flag) VALUES ${skillRows.join(", ")};`)
    const homSql = homunculusStatements(chunk)
    if (homSql) statements.push(homSql)
    const stockSql = battlegroundStockStatements(chunk)
    if (stockSql) statements.push(stockSql)
  }
  return statements.join("\n")
}

/**
 * SQL that writes each battleground bot's supplies (buildSupplies) into its character variables BIFROST_BG_STOCK
 * (item ids) and BIFROST_BG_STOCK_AMOUNT (amounts), from which rathena/npc/bifrost_bg_supplies.txt fills its
 * stock back up between matches, a Bifrost rule. The bot must be signed out, so that it cannot change them.
 */
export function battlegroundStockStatements(entries) {
  const bots = entries.filter(({ bot }) => bot.role === "battleground")
  if (!bots.length) return ""
  const rows = bots.flatMap(({ bot, charId }) => buildSupplies(bot).flatMap(([id, amount], index) => [
    `(${charId}, 'BIFROST_BG_STOCK', ${index}, ${id})`,
    `(${charId}, 'BIFROST_BG_STOCK_AMOUNT', ${index}, ${amount})`,
  ]))
  return [
    "DELETE FROM char_reg_num WHERE char_id IN (" + bots.map(({ charId }) => charId).join(", ") + ") AND `key` IN ('BIFROST_BG_STOCK', 'BIFROST_BG_STOCK_AMOUNT');",
    "INSERT INTO char_reg_num (char_id, `key`, `index`, value) VALUES " + rows.join(", ") + ";",
  ].join("\n")
}
