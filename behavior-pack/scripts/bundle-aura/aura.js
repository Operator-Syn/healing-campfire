// bundle-aura/aura.js

import { CONFIG, EFFECTS, UX, msg } from "./config.js";
import { tell, dist2, isSurvival, getPlayerInvContainer } from "./util.js";
import { isAnyBundle, readBundleSingleEffect, consumeOnePotionFromBundle } from "./bundle.js";

export function safeEffect(player, effectId) {
  const meta = EFFECTS[effectId];
  if (!meta) return;

  try {
    player.addEffect(effectId, CONFIG.AURA_LINGER, {
      amplifier: meta.amp ?? 0,
      showParticles: false,
    });
  } catch {}
}

// ---------- Aura tags ----------
export function setBundleTag(player, effect, nowTick, stateForPlayer) {
  if (!effect) return;
  try { player.addTag?.(`bundleAura:${effect}`); } catch {}
  stateForPlayer.tagExpireTick.set(effect, nowTick + CONFIG.AURA_LINGER);
}

export function cleanupExpiredTags(player, nowTick, stateForPlayer) {
  for (const [eff, exp] of stateForPlayer.tagExpireTick) {
    if (nowTick >= exp) {
      try { player.removeTag?.(`bundleAura:${eff}`); } catch {}
      stateForPlayer.tagExpireTick.delete(eff);
    }
  }
}

// ---------- Passive aura ----------
export function applyAuraFromCachedEffect(
  source,
  nowTick,
  sourceState,
  getAllPlayers,
  getStateForPlayer
) {
  if (!sourceState.activeEffect) return;

  const r2 = CONFIG.AURA_RADIUS * CONFIG.AURA_RADIUS;

  for (const p of getAllPlayers()) {
    if (!isSurvival(p)) continue;

    try {
      if (p.dimension.id !== source.dimension.id) continue;
      if (dist2(p.location, source.location) > r2) continue;
    } catch { continue; }

    safeEffect(p, sourceState.activeEffect);

    // IMPORTANT FIX:
    // Track tag expiry per target player state, not the source player's state.
    const targetState = getStateForPlayer ? getStateForPlayer(p) : sourceState;
    setBundleTag(p, sourceState.activeEffect, nowTick, targetState);
    cleanupExpiredTags(p, nowTick, targetState);
  }
}

// ---------- Inventory scan refill ----------
export function refillFromInventoryScan(player, playerState) {
  const inv = getPlayerInvContainer(player);
  if (!inv) return false;

  // Hotbar first (0..8), then rest (9..end)
  const scanOrder = [];
  for (let i = 0; i < Math.min(9, inv.size); i++) scanOrder.push(i);
  for (let i = 9; i < inv.size; i++) scanOrder.push(i);

  for (const slot of scanOrder) {
    const item = inv.getItem(slot);
    if (!item || !isAnyBundle(item)) continue;

    const eff = readBundleSingleEffect(item);
    if (!eff) continue;

    if (!consumeOnePotionFromBundle(item, eff)) continue;
    inv.setItem(slot, item);

    playerState.activeEffect = eff;
    playerState.fuelLeft = EFFECTS[eff]?.fuel ?? 60;

    tell(player, msg("ok", `New effect: ${UX.effect(eff)} (${UX.secs(playerState.fuelLeft)}).`));
    return true;
  }

  return false;
}
