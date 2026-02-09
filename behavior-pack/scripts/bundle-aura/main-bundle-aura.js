// bundle-aura/main-bundle-aura.js
// Trigger: Sneak + Double Swing (air included if playerSwingStart exists)
// Prime requires a potion in held bundle, but Pause/Resume do NOT.

import { world, system } from "@minecraft/server";
import { CONFIG, EFFECTS, UX, msg } from "./config.js";
import { tell, isSurvival, getSelectedItem, setSelectedItem } from "./util.js";
import { isAnyBundle, readBundleSingleEffect, consumeOnePotionFromBundle } from "./bundle.js";
import { applyAuraFromCachedEffect, cleanupExpiredTags, refillFromInventoryScan } from "./aura.js";

const DOUBLE_SWING_WINDOW_TICKS = 10;

const state = new Map();

function getOrInitPlayerState(player) {
  let st = state.get(player.id);
  if (!st) {
    st = {
      on: false,
      cooldownUntil: 0,
      fuelLeft: 0,
      activeEffect: null,
      tagExpireTick: new Map(),

      lastSwingTick: -999999,
      swingCount: 0,

      pendingToggle: false,
      pendingToggleTick: -1,
    };
    state.set(player.id, st);
  }
  return st;
}

// ---------- Tick counter ----------
let tickCounter = 0;
system.runInterval(() => { tickCounter++; }, 1);

// ---------- Swing gate ----------
function handleAttackSwing(player) {
  if (!player || player.typeId !== "minecraft:player") return;
  if (!isSurvival(player)) return;

  const st = getOrInitPlayerState(player);
  if (tickCounter < st.cooldownUntil) return;

  // Must be sneaking
  let sneaking = false;
  try { sneaking = player.isSneaking === true; } catch {}
  if (!sneaking) return;

  // Optional: prevent swim-down accidental toggles
  try { if (player.isSwimming) return; } catch {}

  // Must be holding a bundle (potion not required for pause/resume)
  const held = getSelectedItem(player);
  if (!held || !isAnyBundle(held)) return;

  // Double-swing count
  const dt = tickCounter - st.lastSwingTick;
  if (dt <= DOUBLE_SWING_WINDOW_TICKS) st.swingCount += 1;
  else st.swingCount = 1;

  st.lastSwingTick = tickCounter;

  if (st.swingCount >= 2) {
    st.swingCount = 0;
    st.pendingToggle = true;
    st.pendingToggleTick = tickCounter;
  }
}

const hasPlayerSwingStart = !!world.afterEvents?.playerSwingStart;

if (hasPlayerSwingStart) {
  world.afterEvents.playerSwingStart.subscribe((ev) => {
    try { handleAttackSwing(ev.player); } catch {}
  });
} else {
  // Fallback (no air): only counts actual hits
  world.afterEvents.entityHitEntity.subscribe((ev) => {
    try { handleAttackSwing(ev.damagingEntity); } catch {}
  });
  world.afterEvents.entityHitBlock.subscribe((ev) => {
    try { handleAttackSwing(ev.damagingEntity); } catch {}
  });
}

// ---------- Toggle / prime ----------
function executeToggleFromHeld(player, nowTick) {
  const st = getOrInitPlayerState(player);
  if (nowTick < st.cooldownUntil) return;

  const held = getSelectedItem(player);
  if (!held || !isAnyBundle(held)) return;

  const locked = !!st.activeEffect && st.fuelLeft > 0;

  // If aura is ON, always allow pause (no potion needed)
  if (st.on) {
    st.on = false;
    tell(player, msg("info", `Paused: ${UX.effect(st.activeEffect)} (${UX.secs(st.fuelLeft)} left).`));
    st.cooldownUntil = nowTick + CONFIG.TOGGLE_COOLDOWN_TICKS;
    return;
  }

  // Aura is OFF:
  // If locked, resume without consuming (no potion needed)
  if (locked) {
    // If holding a bundle with a different effect, inform locked state
    const heldEff = readBundleSingleEffect(held);
    if (heldEff && heldEff !== st.activeEffect) {
      st.on = true;
      tell(player, msg("warn", `Locked to ${UX.effect(st.activeEffect)} (${UX.secs(st.fuelLeft)} left).`));
    } else {
      st.on = true;
      tell(player, msg("ok", `Resumed: ${UX.effect(st.activeEffect)} (${UX.secs(st.fuelLeft)} left).`));
    }
    st.cooldownUntil = nowTick + CONFIG.TOGGLE_COOLDOWN_TICKS;
    return;
  }

  // Not locked: we must PRIME from held bundle (potion required)
  const heldEff = readBundleSingleEffect(held);
  if (heldEff && consumeOnePotionFromBundle(held, heldEff)) {
    setSelectedItem(player, held);
    st.activeEffect = heldEff;
    st.fuelLeft = EFFECTS[heldEff]?.fuel ?? 60;
    st.on = true;
    tell(player, msg("ok", `ON: ${UX.effect(heldEff)} (${UX.secs(st.fuelLeft)}).`));
  } else {
    tell(player, msg("bad", "That bundle has no valid potion."));
  }

  st.cooldownUntil = nowTick + CONFIG.TOGGLE_COOLDOWN_TICKS;
}

// ---------- Main tick ----------
function tickBundleAuraForPlayer(player, nowTick) {
  if (!isSurvival(player)) return;

  const st = getOrInitPlayerState(player);

  if (st.pendingToggle && nowTick >= st.pendingToggleTick) {
    st.pendingToggle = false;
    st.pendingToggleTick = -1;
    executeToggleFromHeld(player, nowTick);
  }

  cleanupExpiredTags(player, nowTick, st);
  if (!st.on) return;

  if (!st.activeEffect) {
    if (!refillFromInventoryScan(player, st)) {
      tell(player, msg("bad", "No bundles with valid potions found. Aura OFF."));
      st.on = false;
    }
    return;
  }

  if (st.fuelLeft > 0) {
    st.fuelLeft -= 1;
    applyAuraFromCachedEffect(player, nowTick, st, () => world.getPlayers(), getOrInitPlayerState);
    return;
  }

  if (!refillFromInventoryScan(player, st)) {
    tell(player, msg("bad", "Out of potions. Aura OFF."));
    st.on = false;
    st.activeEffect = null;
  }
}

system.runInterval(() => {
  for (const p of world.getPlayers()) tickBundleAuraForPlayer(p, tickCounter);
}, CONFIG.AURA_INTERVAL);
