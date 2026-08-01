// SLOP QUEST game data: cards, tiles, floors, monsters, flavor.

// Cards. Each turn every player gets a hand of 3 (slot 1 always a move card).
// `w` = draw weight, `target: true` = player must pick a victim.
const CARDS = [
  { id: "m1", kind: "move", value: 1, name: "TRUDGE", emoji: "🐌", desc: "Move 1 tile", w: 2 },
  { id: "m2", kind: "move", value: 2, name: "WALK", emoji: "🚶", desc: "Move 2 tiles", w: 3 },
  { id: "m3", kind: "move", value: 3, name: "JOG", emoji: "🏃", desc: "Move 3 tiles", w: 3 },
  { id: "m4", kind: "move", value: 4, name: "SCURRY", emoji: "🐀", desc: "Move 4 tiles", w: 2 },
  { id: "m5", kind: "move", value: 5, name: "GALLOP", emoji: "🐎", desc: "Move 5 tiles", w: 2 },
  { id: "m6", kind: "move", value: 6, name: "YEET", emoji: "💨", desc: "Move 6 tiles", w: 1 },
  { id: "swap", kind: "swap", name: "BODY SWAP", emoji: "🔁", desc: "Trade board positions with a player", w: 1, target: true },
  { id: "yoink", kind: "yoink", name: "YOINK", emoji: "🫳", desc: "Steal gold from a player", w: 2, target: true },
  { id: "shove", kind: "shove", name: "SHOVE", emoji: "🥾", desc: "Knock a player back 3 tiles", w: 2, target: true },
];
const MOVE_CARDS = CARDS.filter((c) => c.kind === "move");

const TILE_INFO = {
  start:    { emoji: "🚪", name: "the door" },
  stairs:   { emoji: "🪜", name: "the stairs down" },
  throne:   { emoji: "👑", name: "THE SLOP THRONE" },
  empty:    { emoji: "▫️", name: "nothing much" },
  treasure: { emoji: "💰", name: "treasure" },
  monster:  { emoji: "👹", name: "a monster" },
  chest:    { emoji: "🎁", name: "a dusty chest" },
  trap:     { emoji: "💀", name: "a trap" },
  portal:   { emoji: "🌀", name: "a portal" },
  lucky:    { emoji: "🍀", name: "a lucky shrine" },
  duel:     { emoji: "⚔️", name: "a duel circle" },
};

// Weighted tile draw for board generation.
const TILE_WEIGHTS = [
  ["empty", 8], ["treasure", 7], ["monster", 6], ["chest", 4],
  ["trap", 4], ["portal", 3], ["lucky", 3], ["duel", 3],
];

const FLOORS = [
  { name: "THE DAMP LARDER", emoji: "🧀", mult: 1,
    desc: "Baby's first dungeon. Grab gold, dodge the wildlife.", finishBonus: 75 },
  { name: "THE GILDED SEWER", emoji: "💰", mult: 2,
    desc: "Everything is worth double down here. Including the smell.", finishBonus: 150 },
  { name: "THE THRONE OF SLOP", emoji: "👑", mult: 3,
    desc: "Triple gold. First slob on the throne gets +450. Betray freely.", finishBonus: 450 },
];

const MONSTERS = [
  ["a Damp Rat", "a Moldy Bat", "an Angry Mop", "a Cellar Gremlin"],
  ["a Gilded Goblin", "a Sewer Serpent", "a Coin Mimic", "the Tax Ooze"],
  ["a Slop Wraith", "the Throne Gargoyle", "a Royal Slime", "THE LANDLORD"],
];

const FLAVOR_EMPTY = [
  "It's moss. It's just moss.",
  "A suspiciously normal tile.",
  "Someone carved “wash me” here.",
  "Nothing happens. Riveting.",
  "You hear distant slurping.",
  "An old sock. You leave it.",
  "The floor is floor here.",
];

const FLAVOR_DOWNED = [
  "dragged back to the door by the ankles",
  "carried out on a stretcher made of regret",
  "respawns at the door, lighter in the pockets",
];
