/**
 * rust-argon2 — argon2 for `Bun.password`. A cargo path dep like `lolhtml`
 * (see that file), vendored so the patches below can lift the `m >= 8 * lanes`
 * floor (older Bun versions produced hashes with `m < 8` that must still verify),
 * return an error instead of aborting when the allocation fails, and clear the
 * blocks before they are freed.
 */

import type { Dependency } from "../source.ts";

const RUST_ARGON2_COMMIT = "ed81866f163f0c7026aa6fd8388adf37242eb32a"; // 3.0.0
const RUST_ARGON2_SHA256 = "cae4bcd68e598b3e258afe480bbfa13fa80391d48bcdc978f3e406e16b58efab";

export const rustArgon2: Dependency = {
  name: "rust-argon2",
  versionMacro: "RUST_ARGON2",

  source: () => ({
    kind: "github-archive",
    repo: "sru-systems/rust-argon2",
    commit: RUST_ARGON2_COMMIT,
    sha256: RUST_ARGON2_SHA256,
  }),

  patches: [
    "patches/rust-argon2/legacy-low-memory.patch",
    "patches/rust-argon2/fallible-memory.patch",
    "patches/rust-argon2/clear-memory.patch",
  ],

  build: () => ({ kind: "none" }),

  provides: () => ({
    libs: [],
    includes: [],
  }),
};
