// Proposes annotations from what runs have shown. That is no proof, so each needs a reader who knows what other runs may do.

import { readFileSync, writeFileSync } from "node:fs";
import { RUNTIME } from "../runtime";
import { children, isFunction, privateMembers, type Fn, type Node } from "../scope";
import {
  annotations,
  fileAt,
  isFieldName,
  MAX_FIELDS,
  stemOf,
  structIn,
  TYPES,
  type Annotations,
  type Struct,
} from "./annotations";
import { keysOfLiteral, mayDeclare, nameAround, Prologue, type Sighting } from "./declared";
import type { Flow } from "./flow";

type Candidate = { kind: "struct" | "class" | "let"; place: string; name: string; keys?: string[] };
/** See `Observation` in declared.h. */
const [WAS_BROKEN, WAS_WRITTEN, WAS_SHARED, HAD_OTHER_OBJECT] = [1, 2, 4, 8];
/** What dies young has little to gain. */
const MIN_SURVIVORS = 100;
/** Fewer values say little about a field, and are not worth the check of a variable. */
const MIN_SEEN = 100;

export function candidatesIn({ lowering, blocks }: Flow, totals?: ArrayLike<number>): Candidate[] {
  const [{ fn }, found] = [lowering, [] as Candidate[]];
  const placeOf = (n: Node, fn?: Fn) => `${fileAt(n.start).path || "*"} ${fn ? stemOf(nameAround(fn)) : ""}`.trim();
  const fit = (keys: string[]) =>
    keys.length && keys.length <= MAX_FIELDS && keys.every(isFieldName) && new Set(keys).size === keys.length;
  for (const { op, node } of blocks.flatMap(b => (!totals || totals[b.id] ? b.instrs : []))) {
    const keys = op === "object" && node.type === "ObjectExpression" && !lowering.runsOnce(fn) && keysOfLiteral(node);
    if (keys && fit(keys) && !keys.join().includes("#"))
      found.push({ kind: "struct", place: placeOf(node, fn), name: keys.slice(0, 2).join("_") + "_", keys });
  }
  if (!fn.parent) return found;
  const name = mayDeclare(fn) && (fn.classNode ? fn.name : fn.node.id.name);
  if (name && /^[A-Z_$][\w$]*$/.test(name)) {
    const { keys, obstacle } = new Prologue(fn);
    const isRepeated = fn.classNode && lowering.isRepeated(fn.classNode) && privateMembers(fn.classNode, false).length;
    if (!obstacle && !isRepeated && fit([...keys]))
      found.push({ kind: "class", place: placeOf(fn.node), name, keys: [...keys] });
  }
  for (const pending = children(fn.node); pending.length;) {
    const n = pending.pop()!;
    const { type, v, name } = n.object ?? (n.id?.type === "ObjectPattern" ? n.init : undefined) ?? {};
    if (type === "Identifier" && v && !n.computed && nameAround(v.fn))
      found.push({ kind: "let", place: placeOf(v.fn.node, v.fn), name: stemOf(name) });
    if (!isFunction(n)) for (const child of children(n)) pending.push(child);
  }
  return found;
}
const byPlace = (lines: [place: string, line: string][]) =>
  Array.from(
    Map.groupBy(lines, ([place]) => place),
    ([place, all]) => `in ${place}\n${[...new Set(all.map(([, line]) => `  ${line}\n`))].join("")}`,
  ).join("");

export function signaturesOf(candidates: Candidate[]) {
  const [names, counts] = [new Map<string, string>(), new Map<string, number>()];
  const distinct = new Map(candidates.map(c => [JSON.stringify(c), c]));
  const namesakes = Map.groupBy(candidates, c => c.kind === "class" && `${c.place} ${c.name}`);
  function lineOf({ kind, place, name, keys }: Candidate) {
    const identity = kind === "class" ? `${place} ${name}` : `${keys}`;
    if (namesakes.get(identity)?.[1]) return "";
    if (!keys || names.has(identity)) return `${kind} ${keys ? names.get(identity) : name}`;
    if (names.size + 1 === RUNTIME.MAX_DECLARED) return "";
    const count = counts.set(name, (counts.get(name) ?? 0) + 1).get(name)!;
    return `${kind} ${names.getOrInsert(identity, count > 1 ? name + "@" + count : name)} { ${keys.join(", ")} }`;
  }
  return "\n" + byPlace([...distinct.values()].map(c => [c.place, lineOf(c)]));
}
/** The rows, then what they stand for. The first row has their number. */
export function startObservations(path: string, sightings: Sighting[], source: string) {
  const { rows, structs, rules, files, starts } = annotations!;
  const words = new Uint32Array(4 * rows).fill(rows, 0, 1);
  for (const [row, type, isWritten] of sightings) {
    words[4 * row] |= type;
    words[4 * row + 3] |= (isWritten ? WAS_WRITTEN : 0) | (type & TYPES.object && HAD_OTHER_OBJECT);
  }
  // Code of the same file that has not run may use a field too. This only looks at names.
  for (const [n, { rules = [] }] of files.entries()) {
    const fields = Map.groupBy(
      rules.flatMap(r => (/^(class|struct)/.test(r.kind) ? structIn(r.type)!.fields : [])),
      f => f.name,
    );
    const uses = /(?<!\bthis)\.([\w$]+)( ?([-+*|&?]*=(?!=)|\+\+|--))?/g;
    for (const [, name, isWritten] of fields.size ? source.slice(starts[n], starts[n + 1]).matchAll(uses) : [])
      for (const { type } of fields.get(name) ?? []) words[4 * type + 3] |= WAS_SHARED | (isWritten ? WAS_WRITTEN : 0);
  }
  writeFileSync(path, Buffer.concat([Buffer.from(words.buffer), Buffer.from(JSON.stringify({ structs, rules }))]));
}

/** A test is "eager", and takes what would not pay too. */
export function propose(path: string, isEager = false) {
  const bytes = readFileSync(path);
  const { structs, rules }: Annotations = JSON.parse(bytes.toString("utf8", 16 * bytes.readUInt32LE()));
  const row = (n: number) => [0, 4, 8, 12].map(at => bytes.readUInt32LE(16 * n + at));
  const structOf = (type: number): Struct | undefined => structs[type >> RUNTIME.STRUCT_SHIFT];
  function objection({ id, isClass }: Struct) {
    const [survivors, count, listings, marks] = row(id);
    if (marks & WAS_BROKEN) return "is changed or derived from";
    if (isEager && count) return "";
    if (listings) return "is listed or copied";
    return !count ? "is never made" : survivors < (isClass ? 1 : MIN_SURVIVORS) ? "dies young" : "";
  }
  function typeAt(n: number) {
    let [type, count, , marks] = row(n);
    const struct = !(marks & HAD_OTHER_OBJECT) && structOf(type);
    let name = struct && !objection(struct) ? struct.name : "";
    if (type & TYPES.boolean) type |= TYPES.boolean;
    if (type & TYPES.number && (count < MIN_SEEN || (type & TYPES.number) !== TYPES.int)) type |= TYPES.number;
    // The first says nothing yet, and the second would save no room.
    if (type <= (TYPES.null | TYPES.undefined) || (type & TYPES.number && type >= TYPES.string))
      [type, name] = [TYPES.any, ""];
    const words = Object.keys(TYPES).filter(word => !(TYPES[word] & ~type) && ((type &= ~TYPES[word]), true));
    return {
      text: words.map(word => (word === "object" && name) || word).join(" | "),
      isWorth: name && count >= MIN_SEEN,
    };
  }
  const shown = new Set<Struct>();
  return byPlace(
    rules.flatMap(({ kind, type, name, place = "*" }): [string, string][] => {
      if (kind === "borrowed") return [];
      if (kind === "let") return typeAt(type).isWorth ? [[place, `let ${name}: ${typeAt(type).text}`]] : [];
      const struct = structOf(type)!;
      const [[survivors, count], why, isFirst] = [
        row(struct.id),
        objection(struct),
        !shown.has(struct) && shown.add(struct),
      ];
      const counts = `made ${count}, met by the collector ${survivors}`;
      if (why) return isFirst && survivors >= MIN_SURVIVORS ? [[place, `# ${struct.rule} ${why}: ${counts}`]] : [];
      const fields = struct.fields.map(({ name, type }) => {
        const [seen, , , marks] = row(type);
        const isPrivate = struct.isClass && name[0] !== "#" && !(marks & WAS_SHARED);
        const words = [
          isPrivate && "private",
          seen === TYPES.undefined && "rare",
          !(marks & WAS_WRITTEN) && "readonly",
        ];
        return `    ${[...words.filter(Boolean), name].join(" ")}: ${typeAt(type).text}\n`;
      });
      return [[place, struct.rule + (isFirst ? ` { # ${counts}\n${fields.join("")}  }` : "")]];
    }),
  );
}
