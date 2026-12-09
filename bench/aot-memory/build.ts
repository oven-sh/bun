// bun build.ts <work directory> <name of the build> <bun> [--only=a,b] [flags for bun compile]
// In a flag, %w is the name of the workload.
import { $ } from "bun";
import { cpSync, existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { workloads } from "./workloads.ts";

const [directory, name, bun, ...rest] = process.argv.slice(2);
const work = resolve(directory);
const only = rest[0]?.startsWith("--only=") ? rest.shift()!.slice("--only=".length).split(",") : Object.keys(workloads);
const fixtures = join(import.meta.dir, "../../test/aot");
$.env({ ...process.env, BUN_OPTIONS: undefined, NODE_ENV: "production", NEXT_TELEMETRY_DISABLED: "1" });

cpSync(join(import.meta.dir, "apps"), join(work, "apps"), { recursive: true });
cpSync(join(fixtures, "servers/app"), join(work, "apps/api"), {
  recursive: true,
  filter: path => !path.endsWith("node_modules"),
});
await $`${process.execPath} install --ignore-scripts`.cwd(join(work, "apps")).quiet();

const next = join(work, "next");
if (only.includes("next") && !existsSync(join(next, ".next/standalone/public"))) {
  cpSync(join(fixtures, "frameworks/apps/next"), next, { recursive: true });
  await $`${process.execPath} install --ignore-scripts && node node_modules/next/dist/bin/next build`.cwd(next).quiet();
  for (const part of [".next/static", "public"])
    cpSync(join(next, part), join(next, ".next/standalone", part), { recursive: true });
}

for (const workload of only) {
  const { directory, build } = workloads[workload];
  const flags = rest.map(flag => flag.replaceAll("%w", workload));
  await $`${resolve(bun)} compile ${build} ${flags} --outfile ${join(work, "out", name, workload)}`
    .cwd(join(work, directory))
    .quiet();
}
