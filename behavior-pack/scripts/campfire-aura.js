import { world, system, GameMode } from "@minecraft/server";

const CAMPFIRES = new Set(["minecraft:campfire", "minecraft:soul_campfire"]);
const AURA_ID = "campfire:campfire_aura";

const SCAN_INTERVAL = 40;        // 2s
const EFFECT_INTERVAL = 20;      // 1s
const EFFECT_DURATION = 600;     // 10s linger

const SEARCH_RADIUS = 16;        // true distance radius
const AURA_RADIUS = 16;
const VERTICAL_SENSITIVITY = 4;  // +/- 4 blocks vertically
const STALE_TICKS = 200;
const DEBUG = true;

// amplifier = level - 1
const REGEN_LEVEL = 1;     // Regen II
const STRENGTH_LEVEL = 0;  // Strength I

let tickCounter = 0;

// key -> { entity, lastSeenTick, extinguished, dimId }
const auras = new Map();

/**
 * Precompute offsets inside:
 *  - a true sphere radius SEARCH_RADIUS
 *  - with vertical clamp +/- VERTICAL_SENSITIVITY
 * Sorted by local distance so scans can early-exit correctly.
 */
const OFFSETS = (() => {
  const R = SEARCH_RADIUS;
  const R2 = R * R;
  const V = VERTICAL_SENSITIVITY;

  const out = [];
  for (let dy = -V; dy <= V; dy++) {
    for (let dx = -R; dx <= R; dx++) {
      const dxdy2 = dx * dx + dy * dy;
      if (dxdy2 > R2) continue;

      for (let dz = -R; dz <= R; dz++) {
        const d2 = dxdy2 + dz * dz;
        if (d2 > R2) continue;
        out.push({ dx, dy, dz, d2 });
      }
    }
  }

  // Nearest-first scan order enables real early exit.
  out.sort((a, b) => a.d2 - b.d2);
  return out;
})();

system.run(() => {
  if (DEBUG) world.sendMessage("§a[CampfireAuras] campfire-aura.js loaded.");
});

function isSurvival(p) {
  try { return p.getGameMode() === GameMode.Survival; } catch { return false; }
}

function blockKey(dimId, x, y, z) {
  return `${dimId}:${x},${y},${z}`;
}

function centerOfBlock(x, y, z) {
  return { x: x + 0.5, y: y + 0.1, z: z + 0.5 };
}

function dist2(ax, ay, az, bx, by, bz) {
  const dx = ax - bx, dy = ay - by, dz = az - bz;
  return dx * dx + dy * dy + dz * dz;
}

function safeAddEffect(player, effectId, amplifier = 0) {
  try {
    player.addEffect(effectId, EFFECT_DURATION, {
      amplifier,
      showParticles: false
    });
  } catch {}
}

function isExtinguished(block) {
  try { return block.permutation.getState("extinguished") === true; }
  catch { return false; }
}

function entitySeemsGone(ent) {
  try { void ent.id; void ent.location; return false; }
  catch { return true; }
}

function ensureAura(dim, dimId, x, y, z) {
  const key = blockKey(dimId, x, y, z);
  const rec = auras.get(key);

  if (rec?.entity && !entitySeemsGone(rec.entity)) {
    rec.lastSeenTick = tickCounter;
    return rec.entity;
  }

  let ent;
  try {
    ent = dim.spawnEntity(AURA_ID, centerOfBlock(x, y, z));
  } catch {
    if (DEBUG) system.run(() =>
      world.sendMessage(`§c[CampfireAuras] spawnEntity failed at ${key}`)
    );
    return null;
  }

  if (!ent) return null;

  auras.set(key, {
    entity: ent,
    lastSeenTick: tickCounter,
    extinguished: false,
    dimId
  });

  return ent;
}

function findNearestCampfires(p) {
  const dim = p.dimension;
  const dimId = dim.id;
  const loc = p.location;

  const px = Math.floor(loc.x);
  const py = Math.floor(loc.y);
  const pz = Math.floor(loc.z);

  const fx = loc.x, fy = loc.y, fz = loc.z;

  let bestExt = null;
  let bestLit = null;

  // OFFSETS are nearest-first, so first match per type is guaranteed nearest.
  for (const o of OFFSETS) {
    const x = px + o.dx;
    const y = py + o.dy;
    const z = pz + o.dz;

    let b;
    try { b = dim.getBlock({ x, y, z }); }
    catch { continue; }

    if (!b) continue;
    if (!CAMPFIRES.has(b.typeId)) continue;

    const extinguished = isExtinguished(b);

    if (extinguished) {
      if (!bestExt) {
        // Distance to player center (not strictly needed for ordering, but kept for consistency)
        const d2 = dist2(fx, fy, fz, x + 0.5, y + 0.5, z + 0.5);
        bestExt = { dimId, x, y, z, extinguished: true, d2 };
      }
    } else {
      if (!bestLit) {
        const d2 = dist2(fx, fy, fz, x + 0.5, y + 0.5, z + 0.5);
        bestLit = { dimId, x, y, z, extinguished: false, d2 };
      }
    }

    // Early exit: once we have both, we're done.
    if (bestExt && bestLit) break;
  }

  // Strip d2 if you want the original shape
  if (bestExt) delete bestExt.d2;
  if (bestLit) delete bestLit.d2;

  return { bestExt, bestLit };
}

function refreshSelectedAurasForPlayer(p) {
  const dim = p.dimension;
  const dimId = dim.id;

  const { bestExt, bestLit } = findNearestCampfires(p);

  for (const c of [bestExt, bestLit]) {
    if (!c) continue;

    const auraEnt = ensureAura(dim, dimId, c.x, c.y, c.z);
    if (!auraEnt) continue;

    try {
      auraEnt.teleport(centerOfBlock(c.x, c.y, c.z), { dimension: dim });
    } catch {}

    const key = blockKey(dimId, c.x, c.y, c.z);
    const rec = auras.get(key);
    if (rec) {
      rec.lastSeenTick = tickCounter;
      rec.extinguished = c.extinguished;
    }
  }
}

function scanNearestOnly() {
  for (const p of world.getPlayers()) {
    if (!isSurvival(p)) continue;
    refreshSelectedAurasForPlayer(p);
  }
}

function getPlayersNear(dim, location, maxDistance) {
  try {
    return dim.getPlayers({ location, maxDistance });
  } catch {
    const out = [];
    for (const p of world.getPlayers()) {
      try {
        if (p.dimension.id !== dim.id) continue;
        const l = p.location;
        if (dist2(l.x, l.y, l.z, location.x, location.y, location.z) <= maxDistance * maxDistance) {
          out.push(p);
        }
      } catch {}
    }
    return out;
  }
}

// Bundle aura “wins” via tags set by bundle-aura.js
function bundleBlocksEffect(player, effectId) {
  try { return player.hasTag?.(`bundleAura:${effectId}`) === true; }
  catch { return false; }
}

function applyAuras() {
  for (const [key, rec] of auras) {
    const ent = rec.entity;

    if (!ent || entitySeemsGone(ent)) {
      auras.delete(key);
      continue;
    }

    if (tickCounter - rec.lastSeenTick > STALE_TICKS) {
      try { ent.remove(); } catch {}
      auras.delete(key);
      continue;
    }

    let dim, src;
    try {
      dim = ent.dimension;
      src = ent.location;
    } catch {
      auras.delete(key);
      continue;
    }

    const players = getPlayersNear(dim, src, AURA_RADIUS);
    const giveStrength = rec.extinguished;
    const giveRegen = !rec.extinguished;

    for (const p of players) {
      if (!isSurvival(p)) continue;

      if (giveStrength && !bundleBlocksEffect(p, "strength")) {
        safeAddEffect(p, "strength", STRENGTH_LEVEL);
      }
      if (giveRegen && !bundleBlocksEffect(p, "regeneration")) {
        safeAddEffect(p, "regeneration", REGEN_LEVEL);
      }
    }
  }
}

system.runInterval(() => { tickCounter++; }, 1);
system.runInterval(() => { scanNearestOnly(); }, SCAN_INTERVAL);
system.runInterval(() => { applyAuras(); }, EFFECT_INTERVAL);
