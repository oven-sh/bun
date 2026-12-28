// The compiler takes layouts and the numbers of errors and operations from this checkout, but the runtime from the Bun that runs it.

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { HOME, ownFile, TARGET } from "./home";
import { HASH_OF_SOURCES } from "./runtime";

/** As "staticTier" in scripts/glob-sources.ts. */
const HASHED = [
  "src/jsc/bindings/static_tier/**/*.{cpp,h}",
  "src/jsc/bindings/BunStatic*.{cpp,h}",
  "src/jsc/bindings/ErrorCode.ts",
  "src/jsc/webcore/*static_tier.rs",
  "src/runtime/**/*static_*.rs",
  "src/runtime/server/static_tier/*.rs",
];
const ROOT = ownFile("../../..");

/** By the hash of src/codegen/generate-static-tier-sources.ts. A copy of the compiler may come without those files. */
function isOfOtherCheckout() {
  if (!existsSync(join(ROOT, "src/jsc/bindings/static_tier"))) return false;
  const names = new Set(HASHED.flatMap(pattern => [...new Bun.Glob(pattern).scanSync(ROOT)]));
  const hash = new Bun.CryptoHasher("sha1");
  for (const name of [...names].sort()) hash.update(readFileSync(join(ROOT, name)));
  return hash.digest("hex") !== HASH_OF_SOURCES;
}

/** The executable could crash or give wrong results. */
export function refuseOtherBun() {
  if (!isOfOtherCheckout()) return;
  const otherwise = TARGET === HOME.bun ? `, or use an unchanged checkout of ${Bun.revision}` : "";
  console.error(`error: ${TARGET} was not built from this checkout. Build it again${otherwise}.`);
  process.exit(1);
}
