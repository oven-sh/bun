/** Only a Bun whose WebKit has the static tier can compile a program, or load most of the compiler. */
export const hasTier = Bun.spawnSync([process.execPath, "--static-tier", "--describe"]).stdout.includes("INTERFACE");

/** Under fuzzers/sanitized.sh, only the programs have ASan. Their heap has 400 MB, and cannot grow. */
export const targetsASAN = !!process.env.BUN_STATIC_TARGET?.includes("bun-asan");
