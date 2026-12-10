// Not in hardened.ts, which every test file imports: this reads the whole executable.

/** Whether it was built with `--malloc-domains=on`. */
export const hasMallocDomains =
  process.platform === "linux" &&
  Bun.spawnSync(["grep", "-q", "-a", "the address window of domain", process.execPath]).exitCode === 0;
