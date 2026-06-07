// bundle-aura/main-bundle-aura.js
// Trigger: Sneak + Double Swing (or Sneak + Double Use fallback)
// Dual-channel: at most ONE BUFF and ONE DEBUFF active at a time.

import { world, system } from "@minecraft/server";
import { CONFIG, EFFECTS, UX, msg, BUFF_EFFECTS, DEBUFF_EFFECTS, DEBUG } from "./config.js";
import { tell, isSurvival, getSelectedItem, setSelectedItem } from "./util.js";
import { isAnyBundle, readBundleSingleEffect, consumeOnePotionFromBundle } from "./bundle.js";
import { applyAuraFromCachedEffects, cleanupExpiredTags, refillFromInventoryScanDual } from "./aura.js";

const DOUBLE_WINDOW_TICKS = 10;

const state = new Map();

function getOrInitPlayerState(player) {
  let st = state.get(player.id);
  if (!st) {
    st = {
      on: false,
      cooldownUntil: 0,

      buffFuelLeft: 0,
      buffEffect: null,

      debuffFuelLeft: 0,
      debuffEffect: null,

      tagExpireTick: new Map(),

      lastInputTick: -999999,
      inputCount: 0,

      pendingToggle: false,
      pendingToggleTick: -1,
    };
    state.set(player.id, st);
  }
  return st;
}

function isLocked(st) {
  return (
    (st.buffEffect && st.buffFuelLeft > 0) ||
    (st.debuffEffect && st.debuffFuelLeft > 0)
  );
}

let tickCounter = 0;
system.runInterval(() => { tickCounter++; }, 1);

function queueToggleIfValid(player) {
  if (!player || player.typeId !== "minecraft:player") return;
  if (!isSurvival(player)) return;

  const st = getOrInitPlayerState(player);
  if (tickCounter < st.cooldownUntil) return;

  let sneaking = false;
  try { sneaking = player.isSneaking === true; } catch {}
  if (!sneaking) return;

  try { if (player.isSwimming) return; } catch {}

  const held = getSelectedItem(player);
  if (!held || !isAnyBundle(held)) return;

  const dt = tickCounter - st.lastInputTick;
  if (dt <= DOUBLE_WINDOW_TICKS) st.inputCount += 1;
  else st.inputCount = 1;

  st.lastInputTick = tickCounter;

  if (st.inputCount >= 2) {
    st.inputCount = 0;
    st.pendingToggle = true;
    st.pendingToggleTick = tickCounter;
  }
}

const hasPlayerSwingStart = !!world.afterEvents?.playerSwingStart;

if (DEBUG) {
  system.run(() => {
    try {
      world.sendMessage(
        msg("info", `BundleAura debug ON. Trigger: ${hasPlayerSwingStart ? "Sneak+DoubleSwing" : "Sneak+Hit"} + Sneak+DoubleUse fallback.`)
      );
    } catch {}
  });
}

// Primary: swing if supported
if (hasPlayerSwingStart) {
  world.afterEvents.playerSwingStart.subscribe((ev) => {
    try { queueToggleIfValid(ev.player); } catch {}
  });
} else {
  // Fallback (not preemptive): hit events
  world.afterEvents.entityHitEntity.subscribe((ev) => {
    try { queueToggleIfValid(ev.damagingEntity); } catch {}
  });
  world.afterEvents.entityHitBlock.subscribe((ev) => {
    try { queueToggleIfValid(ev.damagingEntity); } catch {}
  });
}

function executeToggleFromHeld(player, nowTick) {
  const st = getOrInitPlayerState(player);
  if (nowTick < st.cooldownUntil) return;

  const held = getSelectedItem(player);
  if (!held || !isAnyBundle(held)) return;

  const locked = isLocked(st);

  // If ON: pause
  if (st.on) {
    st.on = false;

    const parts = [];
    if (st.buffEffect && st.buffFuelLeft > 0) parts.push(`BUFF ${UX.effect(st.buffEffect)} (${UX.secs(st.buffFuelLeft)} left)`);
    if (st.debuffEffect && st.debuffFuelLeft > 0) parts.push(`DEBUFF ${UX.effect(st.debuffEffect)} (${UX.secs(st.debuffFuelLeft)} left)`);

    tell(player, msg("info", parts.length ? `Paused: ${parts.join(" • ")}.` : "Paused."));
    st.cooldownUntil = nowTick + CONFIG.TOGGLE_COOLDOWN_TICKS;
    return;
  }

  // If OFF but locked: resume without consuming
  if (locked) {
    st.on = true;
    tell(player, msg("ok", "Resumed."));
    st.cooldownUntil = nowTick + CONFIG.TOGGLE_COOLDOWN_TICKS;
    return;
  }

  // Not locked: prime from held bundle (consume one potion)
  const heldEff = readBundleSingleEffect(held);
  const isBuff = heldEff && BUFF_EFFECTS.has(heldEff);
  const isDebuff = heldEff && DEBUFF_EFFECTS.has(heldEff);

  if (!heldEff || (!isBuff && !isDebuff)) {
    tell(player, msg("bad", "That bundle has no valid potion."));
    st.cooldownUntil = nowTick + CONFIG.TOGGLE_COOLDOWN_TICKS;
    return;
  }

  if (!consumeOnePotionFromBundle(held, heldEff)) {
    tell(player, msg("bad", "That bundle has no valid potion."));
    st.cooldownUntil = nowTick + CONFIG.TOGGLE_COOLDOWN_TICKS;
    return;
  }

  setSelectedItem(player, held);

  if (isBuff) {
    st.buffEffect = heldEff;
    st.buffFuelLeft = EFFECTS[heldEff]?.fuel ?? 60;
    tell(player, msg("ok", `ON: BUFF ${UX.effect(heldEff)} (${UX.secs(st.buffFuelLeft)}).`));
  } else {
    st.debuffEffect = heldEff;
    st.debuffFuelLeft = EFFECTS[heldEff]?.fuel ?? 60;
    tell(player, msg("ok", `ON: DEBUFF ${UX.effect(heldEff)} (${UX.secs(st.debuffFuelLeft)}).`));
  }

  st.on = true;
  st.cooldownUntil = nowTick + CONFIG.TOGGLE_COOLDOWN_TICKS;
}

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

  const hasBuff = st.buffEffect && st.buffFuelLeft > 0;
  const hasDebuff = st.debuffEffect && st.debuffFuelLeft > 0;

  if (!hasBuff && !hasDebuff) {
    if (!refillFromInventoryScanDual(player, st)) {
      tell(player, msg("bad", "No bundles with valid potions found. Aura OFF."));
      st.on = false;
      st.buffEffect = null;
      st.debuffEffect = null;
    }
    return;
  }

  if (st.buffFuelLeft > 0) st.buffFuelLeft -= 1;
  if (st.debuffFuelLeft > 0) st.debuffFuelLeft -= 1;

  // Apply aura: buffs to players, debuffs to enemy players + monster mobs.
  applyAuraFromCachedEffects(player, nowTick, st, getOrInitPlayerState);

  const needs = (!st.buffEffect || st.buffFuelLeft <= 0) || (!st.debuffEffect || st.debuffFuelLeft <= 0);
  if (needs) refillFromInventoryScanDual(player, st);

  const stillHas =
    (st.buffEffect && st.buffFuelLeft > 0) ||
    (st.debuffEffect && st.debuffFuelLeft > 0);

  if (!stillHas) {
    tell(player, msg("bad", "Out of potions. Aura OFF."));
    st.on = false;
    st.buffEffect = null;
    st.debuffEffect = null;
  }
}

system.runInterval(() => {
  for (const p of world.getPlayers()) tickBundleAuraForPlayer(p, tickCounter);
}, CONFIG.AURA_INTERVAL);
