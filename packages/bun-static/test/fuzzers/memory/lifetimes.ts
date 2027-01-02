// Programs of random operations that lose every other reference to their operands on the way. A run picks among those by its arguments.

import { join } from "node:path";
import {
  build,
  canStress,
  count,
  crashOf,
  directory,
  kindOf,
  linesOf,
  modes,
  randomOf,
  run,
  sectionsOf,
} from "./harness";

export function generate(seed: number, isDynamic: boolean) {
  const below = randomOf(seed);
  const allowed: Record<string, boolean> = { "!": isDynamic, "~": !below(3), "%": isDynamic && !below(4) };
  // With all of the forms, nothing could be proven about any class.
  const rarity = 1 + below(isDynamic ? 2 : 4);
  const sections: Record<string, string[][]> = {};
  for (const [name, lines] of Object.entries(sectionsOf("forms.txt", allowed)))
    sections[name] = lines.map((line, at) => line.split(" | ").filter((_, n) => !at || !n || !below(rarity)));
  const expand = (form: string, depth: number): string =>
    form.replace(/@([A-Z]+)/g, (_, name) => {
      const [leaves, ...rest] = sections[name];
      const forms = depth <= 0 || (name !== "X" && !below(4)) ? leaves : rest.flat();
      const text = expand(forms[below(forms.length)], depth - 1 - below(2));
      return name === "X" || /^[\w.]+(\(\d*\))?$/.test(text) ? text : `${name === "P" ? "heard" : ""}(${text})`;
    });
  const operations = Array.from({ length: isDynamic ? 160 : 20 + below(60) }, () => {
    const body = expand(below(3) ? "@X" : "@X @X", 3 + below(3));
    const locals = ["o = O", "o = node()", "s = S", "s = text()", "a = A", "a = list()"];
    const used = [0, 2, 4].map(n => locals[n + below(2)]).filter(local => RegExp(`\\b${local[0]}\\b`).test(body));
    return `() => { ${used.length ? `let ${used.join(", ")}; ` : ""}${body} }`;
  });
  const world = linesOf("world.txt").filter(line => allowed[/\/\/ (.)$/.exec(line)?.[1]!] ?? true);
  return { operations, source: `${world.join("\n")}\nmain([\n${operations.join(",\n")}\n]);\n` };
}

/** A small subset that still fails. */
async function reduce(items: number[], fails: (kept: number[]) => Promise<boolean>, patience = 120e3) {
  const end = Date.now() + patience;
  for (let size = items.length >> 1; size; size >>= 1)
    for (let at = 0; at < items.length && Date.now() < end;) {
      const rest = items.toSpliced(at, size);
      rest.length && (await fails(rest)) ? (items = rest) : (at += size);
    }
  return items;
}

export async function lifetimes(seed: number, cwd: string) {
  const choice = Bun.hash.xxHash32(`mode${seed}`) >>> 1;
  const [mode, checks] = [modes[(choice >> 4) % modes.length], !(choice & 3)];
  const { operations, source } = generate(seed, mode === "default" ? !(choice & 12) : !!(choice & 12));
  const [file, exe] = [join(cwd, "program.mjs"), join(cwd, "program")];
  await Bun.write(file, source);
  const report = async (finding: string, how: string, ...details: string[]) => {
    const name = join(directory, `${seed}`);
    await Promise.all([Bun.write(name + ".mjs", source), Bun.write(name + ".txt", details.join("\n"))]);
    console.log([finding, mode + (checks ? " --check" : ""), how, name + ".txt"].join("\t"));
    count("findings");
  };
  const built = await build(file, exe, mode, checks, ["steps", "9000", choice & 64 ? "40" : "1000"]);
  if (built.code) return report("no build: " + built.stderr.split("\n")[0].slice(0, 80), "", built.stderr);
  count(kindOf(built));
  const all = operations.map((_, n) => n);
  const listed = (kept: number[]) => kept.map(n => `${n}: ${operations[n]}`);

  async function compare(stress: number | "", ...args: (string | number)[]) {
    // At the brink, only the rounds in between have a result.
    const expected = await run([process.execPath, file, ...args.map(x => `${x === "brink" ? "steps" : x}`)], cwd);
    if (expected.code) return (count("failed in Bun"), undefined);
    const actual = await run(
      [exe, ...args.map(String)],
      cwd,
      { BUN_STATIC_STRESS: stress, BUN_STATIC_STATS: "1" },
      120e3,
    );
    // There was no room for the call that handles a rejection.
    if (
      args[0] === "brink" &&
      actual.code === 1 &&
      source.includes("heard") &&
      !source.includes("unhandled") &&
      !crashOf(actual)
    )
      return;
    const [lines, wanted] = [actual, expected].map(r => r.stdout.split("\n"));
    const at = wanted.findIndex((line, n) => line !== lines[n] && !lines[n]?.endsWith(" 0"));
    const finding = crashOf(actual) ?? (actual.timedOut ? "too slow" : at >= 0 && "another result");
    if (actual.stderr.includes("starting the engine")) count("runs with the engine");
    const context = [
      ...wanted.slice(Math.max(at - 3, 0), at + 2),
      "but got",
      ...lines.slice(at, at + 2),
      actual.stderr,
    ];
    return finding ? { finding, at, context } : undefined;
  }
  const stresses = canStress ? [choice, -choice, choice + 1] : [];
  const plans = [
    ["", "steps", canStress ? 200 : 1500],
    ...stresses.map(n => [n, "steps", 100]),
    [canStress ? 0 : "", "brink", 16],
  ];
  for (const [n, [stress, how, length]] of (plans as [number | "", string, number][]).entries()) {
    let [first, rounds] = [2000 * n, length];
    const found = await compare(stress, how, first, rounds);
    count("operations", 20 * rounds);
    if (!found) continue;
    if (found.finding === "too slow")
      return report(found.finding, [stress, how, first, rounds].join(" "), ...found.context);
    const fails = async (...args: (string | number)[]) =>
      (await compare(stress, how, ...args))?.finding === found.finding;
    if (found.at >= 0)
      (await fails(first + found.at, 1)) ? ((first += found.at), (rounds = 1)) : (rounds = found.at + 1);
    const kept = await reduce(all, some => fails(first, rounds, some.join()));
    const shown = (rounds === 1 && how === "steps" && (await compare(stress, "loud", first, 1, kept.join()))) || found;
    const command = [stress, how, first, rounds, kept.length < 9 ? kept : ""].join(" ");
    return report(found.finding, command, ...listed(kept.slice(0, 8)), ...shown.context);
  }
  if (checks || canStress) return;

  // Each round drops all that the last one has made.
  const sizesOf = async (kept: number[], rounds: number) =>
    (await run([exe, "growth", "0", `${rounds}`, kept.join()], cwd, {}, 120e3)).stdout
      .split("\n")
      .filter(Boolean)
      .map(Number);
  const grows = (sizes: number[]) =>
    sizes[7] > Math.max(...sizes.slice(0, 6)) + 0.5 + 0.7 * (sizes[3] - sizes[1]) &&
    sizes[5] > Math.max(...sizes.slice(0, 3)) + 0.5;
  const some = all.filter(n => !((n + seed) % 4));
  count("operations", 20 * 16000);
  for (const rounds of [16000, 64000, 256000]) if (!grows(await sizesOf(some, rounds))) return;
  const kept = await reduce(some, async rest => grows(await sizesOf(rest, 64000)), 600e3);
  return report(
    "growth",
    ` growth 0 16000 ${kept}`,
    ...listed(kept.slice(0, 8)),
    (await sizesOf(kept, 128000)).map(Math.round).join(" "),
  );
}
