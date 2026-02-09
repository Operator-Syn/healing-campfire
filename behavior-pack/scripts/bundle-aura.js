import { world, system, GameMode, ItemComponentTypes } from "@minecraft/server";

/**
 * ===== Configuration =====
 */
const CONFIG = {
  AURA_INTERVAL: 20,  // ticks (20 = 1s)
  AURA_LINGER: 80,    // ticks (80 = 4s)
  AURA_RADIUS: 6,
  TOGGLE_COOLDOWN_TICKS: 10,

  // Debug: prints held item typeId + bundle/container info when you sneak (edge)
  DEBUG_HELD_ITEM: true,
  DEBUG_HELD_COOLDOWN_TICKS: 20, // rate-limit per player (20 ticks = 1s)
};

/**
 * Effect metadata (single source of truth)
 */
const EFFECTS = {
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
 */
const EFFECT_ALIASES = {
  swiftness: "speed",
  leaping: "jump_boost",
  jumpboost: "jump_boost",
  slowfalling: "slow_falling",

  nightvision: "night_vision",
  fireresistance: "fire_resistance",
  waterbreathing: "water_breathing",
};

// playerId → state
const state = new Map();

/**
 * ===== UX styling =====
 */
const UX = {
  prefix: "§8[§bBundleAura§8]§r",
  ok:    "§a",
  warn:  "§e",
  bad:   "§c",
  info:  "§7",
  dbg:   "§8",
  effect: (name) => `§b${name}§r`,
  secs:   (n) => `§f${n}s§r`,
};

function msg(type, text) {
  return `${UX.prefix} ${(UX[type] ?? UX.info)}${text}§r`;
}

function tell(player, message) {
  try { player.sendMessage?.(message); return; } catch {}
  system.run(() => { try { world.sendMessage(message); } catch {} });
}

function isSurvival(p) {
  try { return p.getGameMode() === GameMode.Survival; } catch { return false; }
}

function dist2(a, b) {
  const dx = a.x - b.x, dy = a.y - b.y, dz = a.z - b.z;
  return dx*dx + dy*dy + dz*dz;
}

function safeEffect(p, id) {
  const meta = EFFECTS[id];
  if (!meta) return;

  try {
    p.addEffect(id, CONFIG.AURA_LINGER, {
      amplifier: meta.amp ?? 0,
      showParticles: false,
    });
  } catch {}
}

function getSelectedItem(player) {
  try {
    const inv = player.getComponent("minecraft:inventory")?.container;
    return inv?.getItem(player.selectedSlotIndex) ?? null;
  } catch { return null; }
}

function setSelectedItem(player, item) {
  try {
    const inv = player.getComponent("minecraft:inventory")?.container;
    if (!inv) return false;
    inv.setItem(player.selectedSlotIndex, item);
    return true;
  } catch { return false; }
}

function getPlayerInvContainer(player) {
  try {
    return player.getComponent("minecraft:inventory")?.container ?? null;
  } catch { return null; }
}

function getOrInitPlayerState(p) {
  let st = state.get(p.id);
  if (!st) {
    st = {
      on: false,
      lastSneak: false,
      cooldownUntil: 0,
      fuelLeft: 0,
      activeEffect: null,
      tagExpireTick: new Map(),

      // debug rate-limit
      lastHeldDebugTick: -999999,
    };
    state.set(p.id, st);
  }
  return st;
}

/**
 * Accept normal + dyed bundles.
 * From your list: bundle, black_bundle, blue_bundle, etc.
 */
function isAnyBundle(item) {
  const typeId = String(item?.typeId ?? "");
  if (!typeId) return false;

  const tail = typeId.includes(":") ? typeId.split(":").pop() : typeId;
  return tail === "bundle" || tail.endsWith("_bundle");
}

/**
 * Robust “find a container” for bundles (works even if Mojang uses a different component id
 * for dyed bundles).
 */
function getBundleContainer(bundleStack) {
  if (!bundleStack) return null;

  // 1) Known paths (fast path)
  try {
    const c1 = bundleStack.getComponent?.(ItemComponentTypes.Inventory)?.container;
    if (c1) return c1;
  } catch {}
  try {
    const c2 = bundleStack.getComponent?.("minecraft:inventory")?.container;
    if (c2) return c2;
  } catch {}

  // 2) Generic fallback: scan all component ids and return the first that exposes .container
  try {
    const ids = bundleStack.getComponentIds?.();
    if (Array.isArray(ids)) {
      for (const id of ids) {
        try {
          const comp = bundleStack.getComponent?.(id);
          const cont = comp?.container;
          if (cont) return cont;
        } catch {}
      }
    }
  } catch {}

  // 3) Last resort: some builds expose getComponents()
  try {
    const comps = bundleStack.getComponents?.();
    if (Array.isArray(comps)) {
      for (const comp of comps) {
        const cont = comp?.container;
        if (cont) return cont;
      }
    }
  } catch {}

  return null;
}

/**
 * Debug: print held item info (typeId, bundle? container?)
 * Fires only on sneak edge, rate-limited per player.
 */
function debugHeldItem(player, held, nowTick) {
  if (!CONFIG.DEBUG_HELD_ITEM) return;

  const st = getOrInitPlayerState(player);
  if (nowTick - st.lastHeldDebugTick < CONFIG.DEBUG_HELD_COOLDOWN_TICKS) return;
  st.lastHeldDebugTick = nowTick;

  const heldId = held?.typeId ? String(held.typeId) : "(none)";
  const bundle = held ? isAnyBundle(held) : false;

  let contInfo = "n/a";
  let compIdsInfo = "n/a";
  if (held) {
    try {
      const ids = held.getComponentIds?.();
      if (Array.isArray(ids) && ids.length) compIdsInfo = ids.join(", ");
    } catch {}

    if (bundle) {
      try {
        const cont = getBundleContainer(held);
        contInfo = cont ? `yes(size=${cont.size})` : "no(container=null)";
      } catch {
        contInfo = "error";
      }
    }
  }

  tell(
    player,
    msg(
      "dbg",
      `DBG held=${heldId} | isBundle=${bundle ? "yes" : "no"} | container=${contInfo} | comps=${compIdsInfo}`
    )
  );
}

// ---------- Aura tags ----------
function setBundleTag(p, effect, nowTick) {
  if (!effect) return;
  try { p.addTag?.(`bundleAura:${effect}`); } catch {}
  getOrInitPlayerState(p).tagExpireTick.set(effect, nowTick + CONFIG.AURA_LINGER);
}

function cleanupExpiredTags(p, nowTick) {
  const st = getOrInitPlayerState(p);
  for (const [eff, exp] of st.tagExpireTick) {
    if (nowTick >= exp) {
      try { p.removeTag?.(`bundleAura:${eff}`); } catch {}
      st.tagExpireTick.delete(eff);
    }
  }
}

// ---------- Potion parsing ----------
function normalizeEffectId(rawId) {
  let s = String(rawId ?? "");
  s = s.includes(":") ? s.split(":").pop() : s;
  s = s.replace(/([a-z0-9])([A-Z])/g, "$1_$2"); // camelCase → snake_case
  return s.toLowerCase().replace(/[\s-]+/g, "_");
}

export function potionToEffect(stack) {
  const typeId = String(stack?.typeId ?? "");
  if (!typeId || !typeId.includes("potion")) return null;

  try {
    const raw = stack.getComponent?.("minecraft:potion")?.potionEffectType?.id;
    if (!raw) return null;

    const norm = normalizeEffectId(raw);

    // 1) Candidate generator: strip “modifier” tokens in many positions
    const candidates = generateEffectIdCandidates(norm);

    for (const c of candidates) {
      // direct hit
      if (EFFECTS[c]) return c;

      // alias hit
      const aliased = EFFECT_ALIASES[c];
      if (aliased && EFFECTS[aliased]) return aliased;
    }

    return null;
  } catch {
    return null;
  }
}

/**
 * Generate plausible base effect ids from a normalized potion effect id.
 * Handles prefix/suffix and token-permutation weirdness.
 */
function generateEffectIdCandidates(norm) {
  const out = [];
  const seen = new Set();
  const push = (s) => {
    if (!s) return;
    if (seen.has(s)) return;
    seen.add(s);
    out.push(s);
  };

  // Always try the raw normalized id first
  push(norm);

  // Common modifier tokens seen in potion identifiers (across editions/versions)
  // Keep these conservative: only tokens that are *never* base effect names in vanilla.
  const MOD_TOKENS = new Set([
    "long",
    "strong",
    "extended",
    "enhanced",
    "splash",
    "lingering",
    "potion",
    "effect",
  ]);

  // Level tokens
  const LEVEL_TOKENS = new Set([
    "i", "ii", "iii", "iv", "v",
    "1", "2", "3", "4", "5",
    "level", "lvl", "tier",
  ]);

  // Quick prefix/suffix removals for fastest wins
  push(norm.replace(/^long_/, ""));
  push(norm.replace(/^strong_/, ""));
  push(norm.replace(/^extended_/, ""));
  push(norm.replace(/^enhanced_/, ""));
  push(norm.replace(/_long$/, ""));
  push(norm.replace(/_strong$/, ""));
  push(norm.replace(/_extended$/, ""));
  push(norm.replace(/_enhanced$/, ""));

  // More aggressive: strip tokens anywhere when underscore-separated
  const parts0 = norm.split("_").filter(Boolean);

  // Helper: remove any tokens matching a predicate
  const stripBy = (parts, pred) => parts.filter((t) => !pred(t));

  // Helper: normalize parts like "level_2" or "tier_ii" etc.
  // We'll remove "level/lvl/tier" and the immediate next numeric/roman token.
  function stripLevelPatterns(parts) {
    const res = [];
    for (let i = 0; i < parts.length; i++) {
      const t = parts[i];
      if (t === "level" || t === "lvl" || t === "tier") {
        // skip this and (if present) the next token if it looks like a level marker
        const next = parts[i + 1];
        if (next && (LEVEL_TOKENS.has(next))) i += 1;
        continue;
      }
      res.push(t);
    }
    return res;
  }

  // Base strip: remove modifier tokens only
  const partsNoMod = stripBy(parts0, (t) => MOD_TOKENS.has(t));
  push(partsNoMod.join("_"));

  // Strip level-patterns (level_2, tier_ii, etc.)
  const partsNoModNoLvlPatterns = stripLevelPatterns(partsNoMod);
  push(partsNoModNoLvlPatterns.join("_"));

  // Strip standalone level tokens (…_ii, …_2)
  const partsNoModNoLvl = stripBy(partsNoModNoLvlPatterns, (t) => LEVEL_TOKENS.has(t));
  push(partsNoModNoLvl.join("_"));

  // Also handle suffix like "..._amplifier_2" or "..._amp_2" (seen in some APIs/mods)
  const partsNoAmp = stripBy(partsNoModNoLvl, (t) => t === "amplifier" || t === "amp");
  push(partsNoAmp.join("_"));

  // Sometimes the engine returns “invisibility_long” or “long_invisibility” (already handled)
  // but it might do odd combos; generate by removing any of the common modifiers as a prefix/suffix chain.
  // Do a small bounded search by repeatedly stripping mod tokens from either end.
  function stripEndsRec(parts, depth) {
    if (depth <= 0) return;
    if (parts.length === 0) return;

    // Strip left if mod/level-ish
    const left = parts[0];
    if (MOD_TOKENS.has(left) || LEVEL_TOKENS.has(left) || left === "amplifier" || left === "amp") {
      const p = parts.slice(1);
      push(p.join("_"));
      stripEndsRec(p, depth - 1);
    }

    // Strip right if mod/level-ish
    const right = parts[parts.length - 1];
    if (MOD_TOKENS.has(right) || LEVEL_TOKENS.has(right) || right === "amplifier" || right === "amp") {
      const p = parts.slice(0, -1);
      push(p.join("_"));
      stripEndsRec(p, depth - 1);
    }
  }

  stripEndsRec(parts0, 4); // bounded; prevents combinatorial explosion
  stripEndsRec(partsNoMod, 4);

  // Final cleanup: if we ever produced something like "", or "_" noise
  for (let i = 0; i < out.length; i++) {
    out[i] = out[i].replace(/^_+|_+$/g, "").replace(/__+/g, "_");
  }

  // Re-deduplicate after cleanup
  const final = [];
  const seen2 = new Set();
  for (const s of out) {
    if (!s) continue;
    if (seen2.has(s)) continue;
    seen2.add(s);
    final.push(s);
  }
  return final;
}


// Bundles contain at most ONE potion
function readBundleSingleEffect(bundleStack) {
  const cont = getBundleContainer(bundleStack);
  if (!cont) return null;

  for (let i = 0; i < cont.size; i++) {
    const it = cont.getItem(i);
    if (!it) continue;

    const eff = potionToEffect(it);
    if (eff) return eff;
  }
  return null;
}

function consumeOnePotionFromBundle(bundleStack, wantEffect) {
  const cont = getBundleContainer(bundleStack);
  if (!cont) return false;

  for (let i = 0; i < cont.size; i++) {
    const it = cont.getItem(i);
    if (!it) continue;

    const eff = potionToEffect(it);
    if (eff !== wantEffect) continue;

    if (it.amount > 1) {
      it.amount -= 1;
      cont.setItem(i, it);
    } else {
      cont.setItem(i, undefined);
    }
    return true;
  }
  return false;
}

// ---------- Passive aura ----------
function applyAuraFromCachedEffect(source, nowTick) {
  const st = getOrInitPlayerState(source);
  if (!st.activeEffect) return;

  const r2 = CONFIG.AURA_RADIUS * CONFIG.AURA_RADIUS;

  for (const p of world.getPlayers()) {
    if (!isSurvival(p)) continue;

    try {
      if (p.dimension.id !== source.dimension.id) continue;
      if (dist2(p.location, source.location) > r2) continue;
    } catch { continue; }

    safeEffect(p, st.activeEffect);
    setBundleTag(p, st.activeEffect, nowTick);
    cleanupExpiredTags(p, nowTick);
  }
}

// ---------- Inventory scan refill ----------
function refillFromInventoryScan(player) {
  const inv = getPlayerInvContainer(player);
  if (!inv) return false;

  for (let slot = 0; slot < inv.size; slot++) {
    const item = inv.getItem(slot);
    if (!item || !isAnyBundle(item)) continue;

    const eff = readBundleSingleEffect(item);
    if (!eff) continue;

    if (!consumeOnePotionFromBundle(item, eff)) continue;
    inv.setItem(slot, item);

    const st = getOrInitPlayerState(player);
    st.activeEffect = eff;
    st.fuelLeft = EFFECTS[eff]?.fuel ?? 60;

    tell(player, msg("ok", `New effect: ${UX.effect(eff)} (${UX.secs(st.fuelLeft)}).`));
    return true;
  }

  return false;
}

// ---------- Main tick ----------
function tickBundleAuraForPlayer(player, nowTick) {
  if (!isSurvival(player)) return;

  const st = getOrInitPlayerState(player);

  let sneaking = false;
  try { sneaking = player.isSneaking === true; } catch {}

  if (sneaking && !st.lastSneak && nowTick >= st.cooldownUntil) {
    const held = getSelectedItem(player);

    // DEBUG line requested: show what item is being held (and container/component hints)
    debugHeldItem(player, held, nowTick);

    if (held && isAnyBundle(held)) {
      const heldEff = readBundleSingleEffect(held);
      const locked = !!st.activeEffect && st.fuelLeft > 0;

      if (locked && heldEff && heldEff !== st.activeEffect) {
        st.on = true;
        tell(player, msg("warn", `Locked to ${UX.effect(st.activeEffect)} (${UX.secs(st.fuelLeft)} left).`));
      } else if (!st.on) {
        if (locked) {
          st.on = true;
          tell(player, msg("ok", `Resumed: ${UX.effect(st.activeEffect)} (${UX.secs(st.fuelLeft)} left).`));
        } else if (heldEff && consumeOnePotionFromBundle(held, heldEff)) {
          setSelectedItem(player, held);
          st.activeEffect = heldEff;
          st.fuelLeft = EFFECTS[heldEff]?.fuel ?? 60;
          st.on = true;
          tell(player, msg("ok", `ON: ${UX.effect(heldEff)} (${UX.secs(st.fuelLeft)}).`));
        } else {
          tell(player, msg("bad", "That bundle has no valid potion."));
        }
      } else {
        st.on = false;
        tell(player, msg("info", `Paused: ${UX.effect(st.activeEffect)} (${UX.secs(st.fuelLeft)} left).`));
      }

      st.cooldownUntil = nowTick + CONFIG.TOGGLE_COOLDOWN_TICKS;
    }
  }

  st.lastSneak = sneaking;

  cleanupExpiredTags(player, nowTick);

  if (!st.on) return;

  if (!st.activeEffect) {
    if (!refillFromInventoryScan(player)) {
      tell(player, msg("bad", "No bundles with valid potions found. Aura OFF."));
      st.on = false;
    }
    return;
  }

  if (st.fuelLeft > 0) {
    st.fuelLeft -= 1;
    applyAuraFromCachedEffect(player, nowTick);
    return;
  }

  if (!refillFromInventoryScan(player)) {
    tell(player, msg("bad", "Out of potions. Aura OFF."));
    st.on = false;
    st.activeEffect = null;
  }
}

// ---------- Scheduler ----------
let tickCounter = 0;
system.runInterval(() => { tickCounter++; }, 1);

system.runInterval(() => {
  for (const p of world.getPlayers()) {
    cleanupExpiredTags(p, tickCounter);
    tickBundleAuraForPlayer(p, tickCounter);
  }
}, CONFIG.AURA_INTERVAL);
