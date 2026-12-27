import { isCI, tempDirWithFiles } from "harness";

/**
 * For the `env` of an install without a lockfile: it gets the registry as it was at one moment. A family of packages is
 * published over minutes, the dependents first, so both the newest versions and those of a fixed age are at times
 * incomplete. A test that needs a newer version needs a later moment. Call it right before the install, from whose start
 * the age counts.
 */
export function npmAtOneMoment() {
  // It takes the place of ~/.bunfig.toml, which can name a registry.
  if (!isCI) return {};
  const age = Math.floor((Date.now() - Date.parse("2026-11-25T03:30:00Z")) / 1000);
  const config = tempDirWithFiles("npm-at-one-moment", { ".bunfig.toml": `[install]\nminimumReleaseAge = ${age}\n` });
  return { XDG_CONFIG_HOME: config };
}
