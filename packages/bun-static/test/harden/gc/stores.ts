// Programs that keep many holders of each kind in subjects.txt for long, and change one at a time.
// Each subject has code and values of its own, so that the compiler can prove as much about it as it ever does.

import { readFileSync } from "node:fs";
import { join } from "node:path";

const linesOf = (name: string) => readFileSync(join(import.meta.dir, name), "utf8").split("\n");

export interface Choices {
  isDynamic: boolean;
  isInParts: boolean;
  hasEngine: boolean;
  subjects: number;
  /** The name of one that is to be frequent. */
  favorite?: string;
}

export function generate(below: (limit: number) => number, choices: Choices) {
  const { isDynamic, isInParts, hasEngine, subjects, favorite } = choices;
  const pick = <T>(list: T[]) => list[below(list.length)];
  const allowed: Record<string, boolean> = { "!": isDynamic, "?": isDynamic && isInParts && !below(3), "%": hasEngine };
  const kinds: { name: string; weight: number; forms: Record<string, string[]> }[] = [];
  for (const line of linesOf("subjects.txt")) {
    const [, name, weight] = /^\[(\w+) ?(\d*)\]$/.exec(line) ?? [];
    if (name) kinds.push({ name, weight: name === favorite ? 30 : +weight, forms: {} });
    else if (line && line[0] !== "#" && (allowed[line[0]] ?? true)) {
      const [, role = "value", forms] = /^(?:[!?%] )?(with|make|do|seldom|after|read|late)? ?(.*)/.exec(line)!;
      (kinds.at(-1)!.forms[role] ??= []).push(...forms.split(" | "));
    }
  }
  const only = process.env.SUBJECTS?.split(",");
  const deck = kinds.flatMap(k =>
    Array<typeof k>(k.forms.make && (only?.includes(k.name) ?? true) ? k.weight : 0).fill(k),
  );
  let undealt: typeof deck = [];
  const [early, late]: string[][] = [[], []];

  function subject(id: number) {
    if (!undealt.length) undealt = [...deck];
    const [{ name, forms }] = undealt.splice(below(undealt.length), 1);
    const [value, shown] = pick(kinds[0].forms.value).split(" >> ");
    const fields = below(4) ? 1 + below(6) : pick(name === "record" ? [9, 17, 33, 66, 130] : [9, 17, 33]) - below(3);
    const expand = (form: string) =>
      form
        .replace(/<<(\S.*?);;(.*?)>>/g, (_, item, separator) =>
          Array.from({ length: fields }, (_, n) => item.replace(/#(?![a-z])/g, n)).join(separator),
        )
        .replaceAll("@H", () => pick(["g", "@F"]))
        .replaceAll("@F", "make$(size())")
        .replaceAll("@V", () => (below(fields > 8 ? 16 : 3) ? "value$()" : `(${value})`))
        .replaceAll("@S", "show$")
        .replaceAll("@N", `${fields}`)
        .replaceAll("@J", () => `${pick([fields - 1, below(fields)])}`)
        .replace(/(?<=\w)\$/g, "_" + id)
        .replace("@I", JSON.stringify(join(import.meta.dir, "../../../index.ts")));
    // With all of the forms, little could be proven.
    const some = (all: string[], rarity: number) => [pick(all), ...all.filter(() => !below(rarity))];
    const makers = some(forms.make, pick([1, 3, 99]));
    const changes = [
      ...some(forms.do, pick([1, 1, 2, 5])),
      ...(forms.seldom && below(2) ? some(forms.seldom, pick([1, 6])) : []),
    ];
    const isInline = changes.length < 20 && below(2);
    const isLate = forms.late || !below(3);
    const source = expand(`// ${name}
const value$ = () => ${value};
const show$ = x => (x === undefined || x === null ? "" : ${shown});
${forms.with ? pick(forms.with) + ";" : ""}
function build$(count) {
  switch (r(${makers.length})) {
${makers.map((form, n) => `    ${n ? "case " + n : "default"}: return ${form};`).join("\n")}
  }
}
function make$(count) { my.isMaking++; const h = build$(count); my.isMaking--; return h; }
function read$(h) { ${pick(forms.read)}; }
${isInline ? "" : changes.map((form, n) => `function change${n}$(h, g) { ${form}; return h; }`).join("\n")}
const pool$ = ${isLate ? "[]" : `apart(${1 + below(999)}, () => some(${pick([2, 12, 40])}, () => make$(size() % ${pick([300, 1100, 5000])})))`};
function step$(reads) {
  if (pool$.length < width) pool$.push(make$(size()));
  const place = at(pool$), g = any(pool$), which = r(${changes.length});
  let h = pool$[place];
  if (my.isLoud) console.log("${name} ${id}", which);
  if (reads || !r(12)) return read$(h);
  if (!r(24)) return void (pool$[place] = make$(size()));
  if ((which * 5 + ${id}) % 8 < skipped) return;
  ${forms.late ? "" : "if (!r(12)) my.fuse = 1 + size();"}
  switch (which) {
${changes.map((form, n) => `    case ${n}: ${isInline ? form : `h = change${n}$(h, g)`}; break;`).join("\n")}
  }
  ${forms.after ?? ""};
  pool$[place] = h;
}`);
    (isLate ? late : early).push(source);
  }
  const ids = Array.from({ length: subjects }, (_, n) => n);
  const world = linesOf("world.txt").filter(line => allowed[/\/\/ (.)$/.exec(line)?.[1]!] ?? true);
  ids.forEach(subject);
  world.splice(world.indexOf("// The subjects of the build."), 1, ...early);
  return [...world, ...late, `main([${ids.map(id => "step_" + id).join(", ")}]);\n`].join("\n");
}
