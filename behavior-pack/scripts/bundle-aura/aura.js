// bundle-aura/aura.js

import { CONFIG, EFFECTS, UX, msg, BUFF_EFFECTS, DEBUFF_EFFECTS, DEBUG, DEBUG_PARTICLES } from "./config.js";
import { tell, isSurvival, getPlayerInvContainer, isEnemyPlayer } from "./util.js";
import { isAnyBundle, readBundleSingleEffect, consumeOnePotionFromBundle } from "./bundle.js";

export function safeEffect(entity, effectId, debugSourcePlayer = null) {
  const meta = EFFECTS[effectId];
  if (!meta) return;

  try {
    entity.addEffect(effectId, CONFIG.AURA_LINGER, {
      amplifier: meta.amp ?? 0,
      showParticles: DEBUG_PARTICLES ? true : false,
    });
  } catch (e) {
    if (DEBUG && debugSourcePlayer) {
      const t = String(entity?.typeId ?? "unknown");
      const err = String(e?.message ?? e ?? "unknown error");
      tell(debugSourcePlayer, msg("warn", `addEffect failed: ${UX.effect(effectId)} -> ${t} (${err}).`));
    }
  }
}

// ---------- Aura tags (players only; uses per-player state map) ----------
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

// ---------- Targeting (Option A) ----------
function shouldReceiveBuff(source, targetPlayer) {
  // Symmetric: do not buff PvP enemies.
  return !isEnemyPlayer(source, targetPlayer);
}

function shouldReceiveDebuffPlayer(source, targetPlayer) {
  // Players: only PvP enemies.
  return isEnemyPlayer(source, targetPlayer);
}

// ---------- Passive aura (dual channel) ----------
export function applyAuraFromCachedEffects(
  sourcePlayer,
  nowTick,
  sourceState,
  getStateForPlayer
) {
  const buff = sourceState.buffEffect;
  const debuff = sourceState.debuffEffect;
  if (!buff && !debuff) return;

  // 1) Handle players (buffs + PvP debuffs) using a general nearby query
  let nearbyPlayers = [];
  try {
    nearbyPlayers = sourcePlayer.dimension.getEntities({
      location: sourcePlayer.location,
      maxDistance: CONFIG.AURA_RADIUS,
      type: "minecraft:player",
    });
  } catch (e) {
    if (DEBUG) tell(sourcePlayer, msg("warn", `getEntities(players) failed: ${String(e?.message ?? e ?? "unknown")}`));
    return;
  }

  for (const e of nearbyPlayers) {
    if (!e || e.typeId !== "minecraft:player") continue;
    const p = e;
    if (!isSurvival(p)) continue;

    const targetState = getStateForPlayer ? getStateForPlayer(p) : sourceState;

    if (buff && BUFF_EFFECTS.has(buff) && shouldReceiveBuff(sourcePlayer, p)) {
      safeEffect(p, buff, sourcePlayer);
      setBundleTag(p, buff, nowTick, targetState);
    }

    if (debuff && DEBUFF_EFFECTS.has(debuff) && shouldReceiveDebuffPlayer(sourcePlayer, p)) {
      safeEffect(p, debuff, sourcePlayer);
      setBundleTag(p, debuff, nowTick, targetState);
    }

    cleanupExpiredTags(p, nowTick, targetState);
  }

  // 2) Handle hostile mobs by letting the ENGINE filter families:["monster"]
  if (debuff && DEBUFF_EFFECTS.has(debuff)) {
    let monsters = [];
    try {
      monsters = sourcePlayer.dimension.getEntities({
        location: sourcePlayer.location,
        maxDistance: CONFIG.AURA_RADIUS,
        families: ["monster"],
      });
    } catch (e) {
      if (DEBUG) tell(sourcePlayer, msg("warn", `getEntities(monsters) failed: ${String(e?.message ?? e ?? "unknown")}`));
      return;
    }

    if (DEBUG) {
      // light debug so you can confirm pillager/enderman appear here
      const sample = monsters.slice(0, 6).map(m => m?.typeId?.replace("minecraft:", "")).filter(Boolean);
      tell(sourcePlayer, msg("info", `Monsters in aura: ${monsters.length} [${sample.join(", ") || "none"}]`));
    }

    for (const m of monsters) {
      if (!m || m.typeId === "minecraft:player") continue;
      safeEffect(m, debuff, sourcePlayer);
    }
  }
}

// ---------- Inventory scan refill (dual channel) ----------
export function refillFromInventoryScanDual(player, playerState) {
  const inv = getPlayerInvContainer(player);
  if (!inv) return false;

  const needBuff = !playerState.buffEffect || playerState.buffFuelLeft <= 0;
  const needDebuff = !playerState.debuffEffect || playerState.debuffFuelLeft <= 0;

  if (!needBuff && !needDebuff) return false;

  // Hotbar first (0..8), then rest
  const scanOrder = [];
  for (let i = 0; i < Math.min(9, inv.size); i++) scanOrder.push(i);
  for (let i = 9; i < inv.size; i++) scanOrder.push(i);

  let did = false;

  for (const slot of scanOrder) {
    const item = inv.getItem(slot);
    if (!item || !isAnyBundle(item)) continue;

    const eff = readBundleSingleEffect(item);
    if (!eff) continue;

    const isBuff = BUFF_EFFECTS.has(eff);
    const isDebuff = DEBUFF_EFFECTS.has(eff);

    if (needBuff && isBuff) {
      if (!consumeOnePotionFromBundle(item, eff)) continue;
      inv.setItem(slot, item);

      playerState.buffEffect = eff;
      playerState.buffFuelLeft = EFFECTS[eff]?.fuel ?? 60;
      tell(player, msg("ok", `New BUFF: ${UX.effect(eff)} (${UX.secs(playerState.buffFuelLeft)}).`));
      did = true;
    } else if (needDebuff && isDebuff) {
      if (!consumeOnePotionFromBundle(item, eff)) continue;
      inv.setItem(slot, item);

      playerState.debuffEffect = eff;
      playerState.debuffFuelLeft = EFFECTS[eff]?.fuel ?? 60;
      tell(player, msg("ok", `New DEBUFF: ${UX.effect(eff)} (${UX.secs(playerState.debuffFuelLeft)}).`));
      did = true;
    }

    const buffOk = playerState.buffEffect && playerState.buffFuelLeft > 0;
    const debuffOk = playerState.debuffEffect && playerState.debuffFuelLeft > 0;

    if ((!needBuff || buffOk) && (!needDebuff || debuffOk)) break;
  }

  return did;
}
