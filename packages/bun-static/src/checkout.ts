// The compiler takes layouts and the numbers of errors from this checkout, but the runtime from the Bun that runs it.

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { ownFile } from "./home";
import { HASH_OF_SOURCES } from "./runtime";

/** By the hash of src/codegen/generate-static-tier-sources.ts. A copy of the compiler may come without those files. */
export function isOfOtherCheckout() {
  const bindings = ownFile("../../../src/jsc/bindings");
  if (!existsSync(join(bindings, "static_tier"))) return false;
  const names = [
    ...readdirSync(bindings).filter(name => /^BunStatic.*\.(cpp|h)$/.test(name)),
    ...new Bun.Glob("static_tier/**/*.{cpp,h}").scanSync(bindings),
    "ErrorCode.ts",
  ];
  const hash = new Bun.CryptoHasher("sha1");
  for (const name of names.sort()) hash.update(readFileSync(join(bindings, name)));
  return hash.digest("hex") !== HASH_OF_SOURCES;
}
