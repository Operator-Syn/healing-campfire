// bundle-aura/util.js

import { world, system, GameMode } from "@minecraft/server";

export function tell(player, message) {
  try { player.sendMessage?.(message); return; } catch {}
  system.run(() => { try { world.sendMessage(message); } catch {} });
}

export function isSurvival(p) {
  try { return p.getGameMode() === GameMode.Survival; } catch { return false; }
}

export function normalizeEffectId(rawId) {
  let s = String(rawId ?? "");
  s = s.includes(":") ? s.split(":").pop() : s;
  s = s.replace(/([a-z0-9])([A-Z])/g, "$1_$2"); // camelCase → snake_case
  return s.toLowerCase().replace(/[\s-]+/g, "_");
}

export function getSelectedItem(player) {
  try {
    const inv = player.getComponent("minecraft:inventory")?.container;
    return inv?.getItem(player.selectedSlotIndex) ?? null;
  } catch { return null; }
}

export function setSelectedItem(player, item) {
  try {
    const inv = player.getComponent("minecraft:inventory")?.container;
    if (!inv) return false;
    inv.setItem(player.selectedSlotIndex, item);
    return true;
  } catch { return false; }
}

export function getPlayerInvContainer(player) {
  try {
    return player.getComponent("minecraft:inventory")?.container ?? null;
  } catch { return null; }
}

/**
 * Option A: hostile mobs are "monster" type_family.
 */
export function isMonster(entity) {
  try {
    const fam = entity.getComponent("minecraft:type_family")?.families;
    return Array.isArray(fam) && fam.includes("monster");
  } catch {
    return false;
  }
}

/**
 * Symmetric PvP enemy rule:
 * - Two players are enemies only if BOTH have tag "pvp".
 */
export function isEnemyPlayer(source, target) {
  try {
    if (!source || !target) return false;
    if (source.typeId !== "minecraft:player") return false;
    if (target.typeId !== "minecraft:player") return false;
    if (source.id === target.id) return false;

    const a = source.hasTag?.("pvp") === true;
    const b = target.hasTag?.("pvp") === true;
    return a && b;
  } catch {
    return false;
  }
}
