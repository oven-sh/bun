"use dough";
// From a module to Dough. Nothing here has to be right for the result to be safe: it is checked like any other program.
import { int } from "dough";
import { DefType, Form, Kind, Mode, Module } from "./front.ts";
import { Calls } from "./source-calls.ts";
import { parameters, passed, resultName, SourceFunction, Surroundings, Unsupported } from "./source-function.ts";
import { Bounds, SLACK } from "./source-values.ts";

const FROM_DOUGH =
  "atLeast bitsOf bitsOf32 check clz64 ctz64 floatOf isFarTooDeep lane load16 load32 load64 numberOf popcount64 rawEquals rawOf rawOf32 rawSqrt rotl32 rotl64 " +
  "stackGuard store16 store32 store64 storeLatin1 u64 u64x2 windowOf wrapI64 wrapU64";
const NUMBERS =
  "asRaw copyBytes divS32 divS64 divU32 divU64 extended f32OfS64 f32OfU64 fillBytes low nearest quiet32 quiet64 remS32 remS64 remU32 remU64 saturateS32 saturateS64 " +
  "saturateU32 saturateU64 shiftRightSigned signed truncS32 truncS64 truncU32 truncU64 tryCopy tryFill";

export function importing(names: string, from: string): string {
  return `import { ${names.split(" ").join(", ")} } from "${from}";\n`;
}

export function heading(directory: string): string {
  const shared = importing(NUMBERS, directory + "/numbers.ts") + importing("badCall exhausted outOfBounds unreachable", directory + "/trap.ts");
  return '"use dough";\n' + importing(FROM_DOUGH, "dough") + shared + importing("loaded simd stored", directory + "/simd.ts");
}

function literal(bytes: Uint8Array): string {
  const parts: string[] = [];
  for (const b of bytes) parts.push(b >= 32 && b < 127 && b !== 34 && b !== 92 ? String.fromCharCode(b) : "\\x" + b.toString(16).padStart(2, "0"));
  return '"' + parts.join("") + '"';
}

/** For Dough to call. It has its memory, its table and its globals to itself. */
class Library extends Surroundings {
  private readonly calls: Calls;
  private readonly slots: [u32, u32][] = [];
  private readonly indirect = new Map<DefType, string>();

  constructor(
    private readonly m: Module,
    bounds: Bounds,
    maskBits: int,
  ) {
    super();
    this.calls = new Calls(m, m.bodies, true);
    this.bounds = bounds;
    this.mask = 2 ** maskBits - 1;
    this.guard = "if (isFarTooDeep()) exhausted();";
    this.view = bounds === Bounds.Compare ? "m.view" : "m.all";
    for (const e of m.elements) {
      if (e.mode !== Mode.Active || e.offset!.form !== Form.Bits || e.exprs.length > 0) throw new Unsupported("elements that are computed");
      e.funcs.forEach((f, i) => this.slots.push([int(e.offset!.low) + i, f]));
    }
  }

  nameOf(func: u32): string {
    return func < this.m.imported[Kind.Func] ? "host." + this.m.imports.filter(i => i.kind === Kind.Func)[func].name : this.calls.nameOf(func);
  }

  callOf(func: u32, given: string): string {
    return `${this.nameOf(func)}(m${given})`;
  }

  mayGrow(func: u32): boolean {
    return this.calls.mayGrow(func);
  }

  needsGuard(func: u32): boolean {
    return this.calls.needsGuard(func);
  }

  cellOf(global: u32): string {
    return this.m.globals[global].place === 0 ? "m.first" : "";
  }

  /** `cases` are the numbers to go by, and the functions. */
  private choice(on: string, type: DefType, cases: [u32, u32][]): string {
    const all = cases.map(([n, f]) => `case ${n}: return ${this.nameOf(f)}(m${passed(type)});\n`);
    return `"use table";\nswitch (${on}) {\n${all.join("")}default: return none${this.calls.numberOf(type)}(m${passed(type)});\n}\n`;
  }

  indirectCall(type: u32, table: u32, index: string, given: string): string {
    const t = this.m.types[type];
    const head = (name: string, last: string): string => `function ${name}${this.calls.numberOf(t)}(m: Library${parameters(t)}${last}): ${resultName(t)} {\n`;
    if (!this.indirect.has(t)) {
      const choice = this.choice("i", t, this.slots.filter(([slot, f]) => this.m.funcs[f] === t));
      this.indirect.set(t, `${head("none", "")}"use cold";\nbadCall();\n}\n${head("call", ", i: i32")}${choice}}\n`);
    }
    return `call${this.calls.numberOf(t)}(m${given}, ${index})`;
  }

  text(directory: string, host: string): string {
    const m = this.m;
    if (this.calls.changesTables || m.tables.length > 1 || m.imports.some(i => i.kind !== Kind.Func)) throw new Unsupported("state that is shared");
    const atOnce = this.bounds === Bounds.Compare ? 0 : (this.bounds === Bounds.Mask ? this.mask + 1 : 2 ** 32) + SLACK;
    const pages = m.memories[0].least;
    const most = Math.min(m.memories[0].most < 0 ? 65536 : m.memories[0].most, atOnce === 0 ? 65536 : (atOnce - SLACK) / 65536);
    const parts = [heading(directory), importing("grow pagesOf", directory + "/sandbox.ts")];
    parts.push(`import * as host from "${host}";\nimport { Self } from "${host}";\n`);
    for (const body of m.bodies) parts.push(new SourceFunction(m, this).text(body, this.nameOf(body.index), "Library"));
    parts.push(...this.indirect.values());
    parts.push("function initialize(m: Library): void {\n");
    for (const g of m.globals) if (g.isMutable) parts.push(`${g.place === 0 ? "m.first" : `m.words[${g.place}]`} = ${g.init!.low}n;\n`);
    for (const d of m.data) parts.push(`storeLatin1(m.view, ${d.offset!.low}, ${literal(m.bytes.subarray(d.start, d.start + d.length))});\n`);
    parts.push(m.start < 0 ? "}\n" : `${this.nameOf(m.start)}(m);\n}\n`);
    parts.push(`export class Library extends Self {\nreadonly all: Lasting<Uint8Array> = new Uint8Array(${atOnce});\n`);
    parts.push(`constructor() {\nsuper(${m.globalWords}, ${most});\nthis.begin(${pages}, this.all);\ninitialize(this);\n}\n`);
    for (const e of m.exports) {
      if (e.kind !== Kind.Func) continue;
      const type = m.funcs[e.index];
      parts.push(`${e.name}(${parameters(type).slice(2)}): ${resultName(type)} {\nreturn ${this.nameOf(e.index)}(this${passed(type)});\n}\n`);
    }
    return parts.join("") + "}\n";
  }
}

/** `directory` is this one. `host` is the module that has the imports, and the class `Self`, a `Sandbox`, to which `Library` adds the exports. */
export function librarySource(m: Module, directory: string, host: string, bounds: Bounds, maskBits: int): string {
  return new Library(m, bounds, maskBits).text(directory, host);
}
