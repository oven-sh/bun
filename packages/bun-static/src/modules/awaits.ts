// In a bundle, a module awaits the promises of its imports. Bun runs all that are ready in one go, in the order in which it has found them.
// So the wrappers that await become bodies for runtime/loader.js. The outline of parts has no use for those anyway.

import { awaits, isFunction, type Node } from "../scope";
import type { Edit } from "../sloppy";
import { reach } from "./graph";
import { Output, STATES } from "./output";

/** The statements and declarators of a top level, also within the bundler's wrappers of modules, and what each gives a value to. */
export function* unitsOf(statements: Iterable<Node>): Generator<{ unit: Node; id?: Node; value?: Node }> {
  for (const s of statements)
    for (const unit of s.declarations ?? s.expression?.expressions ?? [s.expression?.type ? s.expression : s])
      if (unit.init?.callee?.name === "__esm" && unit.init.arguments[0]?.body?.type === "BlockStatement")
        yield* unitsOf(unit.init.arguments[0].body.body);
      else if (unit.operator === "=" && !unit.left.object) yield { unit, id: unit.left, value: unit.right };
      else yield { unit, id: unit.id, value: unit.type === "VariableDeclarator" ? unit.init : unit };
}

export interface Code {
  text: string;
  body: Iterable<Node>;
  /** Each word that stands for another. */
  aliases?: string[][];
}
/**
 * In Bun, an import() does not wait for a module that awaits its promise. That one has to lead to it, which this tells by words.
 * The first file is that module, and the others are those that it loads.
 */
export function unitsReached(files: Code[]) {
  type Unit = { file?: Code; start?: number; end?: number; text: string };
  const named = new Map<string, Unit[]>();
  for (const file of files) {
    for (const [name, text] of file.aliases ?? []) named.getOrInsert(name, []).push({ text });
    for (const { unit, id, value } of unitsOf(file.body)) {
      const name = unit.callee?.name === "__export" ? unit.arguments[0].name : id?.name;
      const isRoot = !name || (file === files[0] && !!id && !!value && !isFunction(value));
      const { start, end } = unit;
      named.getOrInsert(isRoot ? "" : name, []).push({ file, start, end, text: file.text.slice(start, end) });
    }
  }
  const words = reach([""], word => named.get(word)?.flatMap(({ text }) => text.match(/[\w$]+/g) ?? []) ?? []);
  const reached = Map.groupBy(
    words.values().flatMap(word => named.get(word) ?? []),
    ({ file }) => file,
  );
  return (file: Code, at: number) => !!reached.get(file)?.some(({ start, end }) => start! <= at && at < end!);
}

export class AwaitingModules {
  #wrappers: Set<string>;
  /** Also of the other wrappers that those import. */
  #numbers = new Map<string, number>();
  #records = new Map<string, string>();
  #stem = "__awaited";
  /** Those that have an await of their own. */
  awaiting = new Set<string>();
  edits: Edit[] = [];

  constructor(source: string, wrappers: string[]) {
    this.#wrappers = new Set(wrappers);
    while (wrappers.length && source.includes(this.#stem)) this.#stem += "_";
  }
  has = (wrapper = "") => this.#wrappers.has(wrapper);
  #numberOf = (name: string) => this.#numbers.getOrInsert(name, this.#numbers.size);
  #record(name: string, imports: string[], hasAwait: boolean, run: string) {
    this.#numberOf(name);
    this.#records.set(name, `[${[...new Set(imports)].map(this.#numberOf)}], ${hasAwait}, void 0, void 0, ${run}`);
  }
  /** The wrappers that a statement runs for import statements. */
  #importedBy({ expression: n }: Node, stated: string[]): string[] {
    const call = n?.type === "AwaitExpression" ? n.argument : n;
    const name = call?.callee?.name;
    if (name === "__promiseAll") return call.arguments[0].elements.map((item: Node) => (item.callee ?? item).name);
    return name?.startsWith("init_") && stated.includes(name) && this.has(name) === (call !== n) ? [name] : [];
  }
  /** "stated" has the wrappers of its imports, whose order the bundler does not keep. */
  addWrapped({ declarations: [{ id, init }] }: Node, stated: string[]) {
    const [[{ start, body }], imports] = [init.arguments, [...stated]];
    for (const s of body.body) {
      const names = this.#importedBy(s, stated);
      if (names.length) (imports.push(...names), this.edits.push([s.start, s.end, ""]));
      else if (awaits(s)) this.awaiting.add(id.name);
    }
    const [hasAwait, run] = [this.awaiting.has(id.name), `() => ${id.name}()`];
    // The outline would take an arrow for a module without imports.
    if (!hasAwait) this.edits.push([start, body.start, "function () "]);
    this.#record(
      id.name,
      imports,
      hasAwait,
      hasAwait ? `${this.#stem}__awaiting(${this.#numberOf(id.name)}, ${run})` : run,
    );
  }
  addFlat(statements: Iterator<Node>, stated: string[]) {
    const found = [...Iterator.from(statements).filter(s => this.#importedBy(s, stated).length)];
    const names = found.flatMap(s => this.#importedBy(s, stated));
    if (!names.some(this.has)) return;
    const key = `${found[0].start}`;
    this.#record(key, [...stated.filter(name => names.includes(name)), ...names], false, "void 0");
    for (const [n, { start, end }] of found.entries())
      this.edits.push([start, end, n ? "" : `await ${this.#stem}(${this.#numberOf(key)}, []);`]);
  }
  /** For an import(). "scripts" runs its CommonJS files. */
  request(wrapper: string, gated: string[], scripts?: string) {
    return `${this.#stem}Later(${this.#numberOf(wrapper)}, [${gated.map(this.#numberOf)}]${scripts ? `, () => ${scripts}` : ""})`;
  }
  get declarations() {
    if (!this.#wrappers.size) return "";
    const { text } = new Output()
      .add(
        `function __(n, gated) { __modules.length || __addModules(); __evaluate(n, gated); return __completion(n); }\n`,
      )
      .add(`// __addModule __awaiting`)
      .finish({ ...STATES, AWAITS: true, NESTS: false, DEFERS: false });
    const stem = this.#stem;
    const records = Array.from(
      this.#numbers.keys(),
      name => this.#records.get(name) ?? `[], false, void 0, void 0, () => void ${name}()`,
    );
    return `${text.replace(/\/\/.*$/, "").replace(/\b__(\w*)/g, (all, rest) => stem + (rest && all))}
async function ${stem}Later(n, gated, scripts) { await 0; scripts?.(); await ${stem}(n, gated); }
function ${stem}__addModules() {\n${records.map(record => `  ${stem}__addModule("", ${record});\n`).join("")}}\n`;
  }
}
