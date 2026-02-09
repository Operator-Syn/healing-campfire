// bundle-aura/bundle.js

import { ItemComponentTypes } from "@minecraft/server";
import { EFFECTS, EFFECT_ALIASES } from "./config.js";
import { normalizeEffectId } from "./util.js";

/**
 * Accept normal + dyed bundles.
 * e.g. bundle, black_bundle, blue_bundle, etc.
 */
export function isAnyBundle(item) {
  const typeId = String(item?.typeId ?? "");
  if (!typeId) return false;

  const tail = typeId.includes(":") ? typeId.split(":").pop() : typeId;
  return tail === "bundle" || tail.endsWith("_bundle");
}

/**
 * Find a container on the bundle item.
 * Works for dyed bundles if they expose a container component.
 */
export function getBundleContainer(bundleStack) {
  if (!bundleStack) return null;

  // 1) Known fast paths
  try {
    const c1 = bundleStack.getComponent?.(ItemComponentTypes.Inventory)?.container;
    if (c1) return c1;
  } catch {}

  try {
    const c2 = bundleStack.getComponent?.("minecraft:inventory")?.container;
    if (c2) return c2;
  } catch {}

  // 2) Generic fallback: scan component ids for something with .container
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

  // 3) Last resort: scan getComponents() (this was the stability difference)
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

export function potionToEffect(stack) {
  if (!stack?.typeId || !String(stack.typeId).includes("potion")) return null;

  try {
    const raw = stack.getComponent?.("minecraft:potion")?.potionEffectType?.id;
    if (!raw) return null;

    const norm = normalizeEffectId(raw);

    if (EFFECTS[norm]) return norm;

    const aliased = EFFECT_ALIASES[norm];
    if (aliased && EFFECTS[aliased]) return aliased;

    return null;
  } catch {
    return null;
  }
}

/**
 * Bundles contain at most ONE potion
 */
export function readBundleSingleEffect(bundleStack) {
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

export function consumeOnePotionFromBundle(bundleStack, wantEffect) {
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
