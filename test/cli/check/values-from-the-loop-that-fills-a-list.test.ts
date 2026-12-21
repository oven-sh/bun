import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { join } from "node:path";

const tsconfig = JSON.stringify({
  compilerOptions: { strict: true, noEmit: true, types: [], lib: ["ESNext"], skipLibCheck: true },
});

/** `true` only compiles if `actual` has the type `Expected`, no wider and no narrower one. */
const use = (expected: string) => `import { build } from "./build";
type IsSame<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
export const isSame: IsSame<ReturnType<typeof build>, ${expected}> = true;
`;

async function check(cwd: string, ...args: string[]) {
  await using proc = Bun.spawn({
    cmd: [bunExe(), "check", "--no-pretty", ...args],
    cwd,
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr] = await Promise.all([proc.stdout.text(), proc.stderr.text()]);
  return { errors: (stdout + stderr).match(/^.*error TS\d+.*$/gm) ?? [], exitCode: await proc.exited };
}

// Each loop adds a value to a list, and takes the next value from the list.
const bodies = {
  "push, then the length": [
    "const sizes = []; let size = null; for (const name of names) { sizes.push(size); size = sizes.length; } return sizes;",
    "(number | null)[]",
  ],
  "unshift, then an object": [
    "const stops = []; let stop; for (const name of names) { stops.unshift(stop); stop = { at: stops.length, name }; } return stops;",
    "({ at: number; name: string } | undefined)[]",
  ],
  "an assignment to an index, then a template": [
    "const titles = []; let title = null; for (const name of names) { titles[titles.length] = title; title = `${titles.length}. ${name}`; } return titles;",
    "(string | null)[]",
  ],
  "a spread element, then the length": [
    "const marks = []; let mark; for (const name of names) { marks.push(...[mark]); mark = marks.length; } return marks;",
    "(number | undefined)[]",
  ],
  "an object with the value, then the length": [
    "const rows = []; let before = null; for (const name of names) { rows.push({ name, before }); before = rows.length; } return rows;",
    "{ name: string; before: number | null }[]",
  ],
  "a choice, then the length": [
    "const marks = []; let mark = null; for (const name of names) { marks.push(mark ?? name); mark = marks.length; } return marks;",
    "(string | number)[]",
  ],
  "an object with the value and a call, then the length": [
    "const rows = []; let before = null; for (const name of names) { rows.push({ id: name.trim(), before }); before = rows.length; } return rows;",
    "{ id: string; before: number | null }[]",
  ],
  "an object with the value and a property, then the length": [
    "const rows = []; let before = null; for (const name of names) { rows.push({ size: name.length, before }); before = rows.length; } return rows;",
    "{ size: number; before: number | null }[]",
  ],
  "an object with the value and a function, then the length": [
    "const rows = []; let before = null; for (const name of names) { rows.push({ run: () => name, before }); before = rows.length; } return rows;",
    "{ run: () => string; before: number | null }[]",
  ],
  "a call and the value, then the length": [
    "const rows = []; let before = null; for (const name of names) { rows.push(name.trim(), before); before = rows.length; } return rows;",
    "(string | number | null)[]",
  ],
  "a key made of the length, then the length": [
    "const rows = []; let before = null; for (const name of names) { rows.push({ [rows.length]: before }); before = rows.length; } return rows;",
    "{ [x: number]: number | null }[]",
  ],
  "a key made of the length, the value and a call, then the length": [
    "const rows = []; let before = null; for (const name of names) { rows.push({ [rows.length]: 1, id: name.trim(), before }); before = rows.length; } return rows;",
    "{ [x: number]: number; id: string; before: number | null }[]",
  ],
  "two arguments, then a method of the list": [
    "const parts = []; let joined = null; for (const name of names) { parts.push(name, joined); joined = parts.join(); } return parts;",
    "(string | null)[]",
  ],
  "a do loop": [
    "const counts = []; let count = null; do { counts.push(count); count = counts.length; } while (count < names.length); return counts;",
    "(number | null)[]",
  ],
  "a loop in a loop": [
    "const rows = []; let row = null; for (const name of names) { for (const letter of name) { rows.push(row); row = letter + rows.length; } } return rows;",
    "(string | null)[]",
  ],
};

describe.concurrent("a list that gets values from the loop that fills it", () => {
  test.each(Object.entries(bodies))("%s", async (_, [body, type]) => {
    using dir = tempDir("check-values-from-a-loop", {
      "tsconfig.json": tsconfig,
      "build.ts": `export function build(names: string[]) { ${body} }\n`,
      "use.ts": use(type),
    });
    const passes = { errors: [], exitCode: 0 };
    expect(await check(String(dir))).toEqual(passes);
    expect(await check(String(dir), "--no-follow-imports", "use.ts")).toEqual(passes);
    // The second check reads the result of the first one for `build.ts`, and checks `use.ts`.
    expect(await check(String(dir), "--incremental")).toEqual(passes);
    await Bun.write(join(String(dir), "use.ts"), use(type) + "export {};\n");
    expect(await check(String(dir), "--incremental")).toEqual(passes);
  });
});
