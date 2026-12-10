// What the runtime in this build of Bun says about itself. See static_tier/layout.h.
const { stdout } = Bun.spawnSync([process.execPath, "--static-tier", "--describe"]);
const lines = `${stdout}`.split("\n").map(line => line.split(" "));
const rows = (kind: string) => lines.filter(words => words[0] === kind);

export const RUNTIME: Record<string, number> = Object.fromEntries(rows("constant").map(([, name, n]) => [name, +n]));
export const PROGRAM_FIELDS = rows("field").map(([, name]) => name);
export const FUNCTIONS = new Map(
  rows("function").map(([, name, [result, ...params], effects], index) => [name, { index, result, params, effects }]),
);
if (!FUNCTIONS.size)
  throw new Error(`${process.execPath} has no static tier. README.md says how to build a Bun that does.`);
