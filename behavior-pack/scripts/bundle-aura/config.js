// bundle-aura/config.js

export const DEBUG = true;               // set false to silence debug
export const DEBUG_PARTICLES = true;     // show particles so you can SEE aura landing

export const CONFIG = {
  AURA_INTERVAL: 20,          // ticks (20 = 1s)
  AURA_LINGER: 300,            
  AURA_RADIUS: 7,
  TOGGLE_COOLDOWN_TICKS: 10,
};

/**
 * Effect metadata
 * fuel is in "aura steps" (each step = CONFIG.AURA_INTERVAL ticks).
 * With AURA_INTERVAL=20, fuel=7 ≈ 7 seconds of aura.
 */
export const EFFECTS = {
  // ---- Buffs ----
  resistance:       { amp: 1, fuel: 180 },
  regeneration:     { amp: 0, fuel: 180 },
  strength:         { amp: 1, fuel: 180 },
  speed:            { amp: 2, fuel: 180 },
  jump_boost:       { amp: 1, fuel: 180 },
  invisibility:     { amp: 0, fuel: 180 },
  water_breathing:  { amp: 0, fuel: 180 },
  fire_resistance:  { amp: 1, fuel: 180 },
  night_vision:     { amp: 0, fuel: 180 },
  slow_falling:     { amp: 0, fuel: 180 },

  // ---- Debuffs ----
  slowness:         { amp: 2, fuel: 180 },
  weakness:         { amp: 1, fuel: 180 },
  poison:           { amp: 2, fuel: 180 },
  blindness:        { amp: 2, fuel: 180 },
  mining_fatigue:   { amp: 0, fuel: 180 },
  wither:           { amp: 0, fuel: 180 },
};

export const BUFF_EFFECTS = new Set([
  "resistance",
  "regeneration",
  "strength",
  "speed",
  "jump_boost",
  "invisibility",
  "water_breathing",
  "fire_resistance",
  "night_vision",
  "slow_falling",
]);

export const DEBUFF_EFFECTS = new Set([
  "slowness",
  "weakness",
  "poison",
  "blindness",
  "mining_fatigue",
  "wither",
]);

/**
 * Aliases for potion ids → EFFECTS keys
 */
export const EFFECT_ALIASES = {
  swiftness: "speed",
  speed: "speed",
  leaping: "jump_boost",
  jumpboost: "jump_boost",
  nightvision: "night_vision",
  slowfalling: "slow_falling",
  fireresistance: "fire_resistance",
  waterbreathing: "water_breathing",
  miningfatigue: "mining_fatigue",
};

export const UX = {
  prefix: "§8[§bBundleAura§8]§r",
  ok:    "§a",
  warn:  "§e",
  bad:   "§c",
  info:  "§7",
  effect: (name) => `§b${name}§r`,
  secs:   (n) => `§f${n}s§r`,
};

export function msg(type, text) {
  return `${UX.prefix} ${(UX[type] ?? UX.info)}${text}§r`;
}
