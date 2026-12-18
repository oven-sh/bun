/** Only a Bun whose WebKit has the static tier can compile a program, or load most of the compiler. */
export const hasTier = Bun.spawnSync([process.execPath, "--static-tier", "--describe"]).stdout.includes("INTERFACE");
