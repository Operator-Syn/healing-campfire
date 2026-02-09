// bundle-aura/config.js

export const CONFIG = {
  AURA_INTERVAL: 20,          // ticks (20 = 1s)
  AURA_LINGER: 80,            // ticks (80 = 4s)
  AURA_RADIUS: 6,
  TOGGLE_COOLDOWN_TICKS: 10,
};

/**
 * Effect metadata (single source of truth)
 */
export const EFFECTS = {
  resistance:       { amp: 0, fuel: 7 },
  regeneration:     { amp: 0, fuel: 7 },
  strength:         { amp: 0, fuel: 7 },
  speed:            { amp: 0, fuel: 7 },
  jump_boost:          { amp: 0, fuel: 7 },
  invisibility:     { amp: 0, fuel: 7 },
  water_breathing:  { amp: 0, fuel: 7 },
  fire_resistance:  { amp: 0, fuel: 7 },
  night_vision:     { amp: 0, fuel: 7 },
   slow_falling: {amp: 0, fuel: 7},
};

/**
 * Aliases for potion ids → EFFECTS keys
 * swiftness potion gives speed effect
 * leaping potion gives jump_boost effect
 */
export const EFFECT_ALIASES = {
  swiftness: "speed",
  speed: "speed",
  jumpboost: "jump_boost",
  leaping: "jump_boost",
  slowfalling: "slow_falling",
  nightvision: "night_vision",
  fireresistance: "fire_resistance",
  waterbreathing: "water_breathing",
};

/**
 * UX styling
 */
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
