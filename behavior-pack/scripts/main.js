import { system } from "@minecraft/server";

if (globalThis.__auraTick == null) globalThis.__auraTick = 0;
system.runInterval(() => { globalThis.__auraTick++; }, 1);

import "./campfire-aura.js";
import "./bundle-aura/main-bundle-aura.js";
