/**
 * All vendored dependencies. Import this to get the full list.
 *
 * Order matters for two reasons:
 *   1. `fetchDeps` relationships — a dep with fetchDeps must come AFTER the
 *      deps it references, so the referenced .ref stamp node exists
 *      when we add order-only edges to it. (lsqpack before lsquic.)
 *   2. Link order — when these libs hit the final link line, static linking
 *      resolves left-to-right. Deps that PROVIDE symbols should come after
 *      deps that USE them. This list becomes the link order.
 */

import type { Dependency } from "../source.ts";
import { boringssl } from "./boringssl.ts";
import { highway } from "./highway.ts";
import { icuSources, zstdSources } from "./icu.ts";
import { lolhtml } from "./lolhtml.ts";
import { lsqpack } from "./lsqpack.ts";
import { lsquic } from "./lsquic.ts";
import { nodejsHeaders } from "./nodejs-headers.ts";
import { rustArgon2 } from "./rust-argon2.ts";
import { sqlite } from "./sqlite.ts";
import { tinycc } from "./tinycc.ts";
import { webkit } from "./webkit.ts";

/**
 * All deps in dependency-resolution + link order.
 *
 * boringssl near the end — many things depend on crypto/ssl symbols.
 */
export const allDeps: readonly Dependency[] = [
  // Header-only first — no link order concerns.
  nodejsHeaders,

  highway,
  lolhtml,
  rustArgon2,
  lsqpack,
  sqlite,
  tinycc,
  boringssl,
  // lsquic after boringssl: needs ssl.h at compile time (fetchDeps), and as
  // a DirectBuild dep its .o files go straight on the link line so static
  // link order doesn't apply.
  lsquic,
  icuSources,
  zstdSources,
  // WebKit LAST in link order — WTF/JSC provide symbols that everything
  // above might reference (via JavaScriptCore types in headers).
  webkit,
];

/** The deps whose edges an engine archive stands for (../engine-cache.ts). */
export const engineDeps: readonly Dependency[] = [icuSources, zstdSources, webkit];

// Re-export individuals for direct import when needed.
export { boringssl, highway, lolhtml, lsqpack, lsquic, nodejsHeaders, rustArgon2, sqlite, tinycc, webkit };
