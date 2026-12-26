// What runtime/open/webassembly.js needs to know of a valid module. It only runs one that has nothing but what is listed here.

class NeedsEngine extends Error {}
function need(holds: unknown): asserts holds {
  if (!holds) throw new NeedsEngine();
}

/** i32, i64, f32, f64, v128, funcref and externref. */
const KINDS: Record<number, string> = { 0x7f: "i", 0x7e: "j", 0x7d: "f", 0x7c: "d", 0x7b: "v", 0x70: "a", 0x6f: "e" };
const EXTERNALS = ["function", "table", "memory", "global"] as const;
// prettier-ignore
enum Section { CUSTOM, TYPE, IMPORT, FUNCTION, TABLE, MEMORY, GLOBAL, EXPORT, START, ELEMENT, CODE, DATA, DATA_COUNT }

class Reader {
  constructor(
    private bytes: Buffer,
    public at: number,
  ) {}
  byte() {
    return this.bytes[this.at++];
  }
  number() {
    for (let sum = 0, unit = 1; ; unit *= 128) {
      const byte = this.byte();
      if (((sum += (byte & 127) * unit), !(byte & 128))) return sum;
    }
  }
  signed() {
    for (let sum = 0n, bits = 0; ;) {
      const byte = this.byte();
      sum |= BigInt(byte & 127) << BigInt(bits);
      if (((bits += 7), !(byte & 128))) return BigInt.asIntN(bits, sum);
    }
  }
  take(size: number) {
    return this.bytes.subarray(this.at, (this.at += size));
  }
  name() {
    return this.take(this.number()).toString();
  }
  list<T>(item: () => T) {
    return Array.from({ length: this.number() }, item);
  }
  kind(allowed = "ijfdvae") {
    const kind = KINDS[this.byte()];
    return (need(kind && allowed.includes(kind)), kind);
  }
  external() {
    const kind = EXTERNALS[this.byte()];
    return (need(kind), kind);
  }
  /** Neither shared nor of 64 bits. */
  limits() {
    const flags = this.byte();
    return (need(flags < 2), { initial: this.number(), maximum: flags ? this.number() : null });
  }
  table() {
    return { kind: this.kind("ae"), ...this.limits() };
  }
  global(isImported: boolean) {
    const [kind, isMutable] = [this.kind("ijfd"), !!this.byte()];
    return { kind, isMutable, isShared: isMutable && isImported, initial: isImported ? null : this.constant() };
  }
  /** The number of a global, or else the digits of the bits. */
  constant() {
    const op = this.byte();
    need(op === 0x23 || (op >= 0x41 && op <= 0x44));
    const bits = () =>
      op < 0x43 ? this.signed() : op === 0x43 ? this.take(4).readInt32LE() : this.take(8).readBigInt64LE();
    const value = op === 0x23 ? this.number() : `${BigInt.asUintN(op & 1 ? 32 : 64, BigInt(bits()))}`;
    return (need(this.byte() === 0x0b), value);
  }
  /** The number of a function, or null. */
  reference() {
    const op = this.byte();
    const value = op === 0xd2 ? this.number() : (need(op === 0xd0), this.kind("ae"), null);
    return (need(this.byte() === 0x0b), value);
  }
  elements() {
    const flags = this.number();
    const table = (flags & 3) === 2 ? this.number() : 0;
    const offset = flags & 1 ? null : this.constant();
    if (flags & 3) flags & 4 ? this.kind("ae") : this.byte();
    const items = this.list(() => (flags & 4 ? this.reference() : this.number()));
    // One that only declares its functions counts as dropped.
    return { table, offset, items: (flags & 3) === 3 ? [] : items };
  }
  data() {
    const flags = this.number();
    if (flags === 2) this.number();
    const [offset, size] = [flags === 1 ? null : this.constant(), this.number()];
    return { offset, size, start: (this.at += size) - size };
  }
  access() {
    (need(this.number() < 64), this.number());
  }
  blockType() {
    const first = this.bytes[this.at];
    first > 0x40 && first < 0x80 ? this.kind() : this.number();
  }
  // prettier-ignore
  instruction() {
    const op = this.byte();
    if (op >= 0x45 && op <= 0xc4) return;
    if (op >= 0x20 && op <= 0x26) return this.number();
    if (op >= 0x28 && op <= 0x3e) return this.access();
    switch (op) {
      case 0x00: case 0x01: case 0x05: case 0x0b: case 0x0f: case 0x1a: case 0x1b: case 0xd1: return;
      case 0x02: case 0x03: case 0x04: return this.blockType();
      case 0x0c: case 0x0d: case 0x10: case 0x12: case 0x3f: case 0x40: case 0x41: case 0x42: case 0xd2: return this.number();
      case 0x11: case 0x13: return (this.number(), this.number());
      case 0x0e: return (this.list(() => this.number()), this.number());
      case 0x1c: return this.list(() => this.kind());
      case 0x43: return (this.at += 4);
      case 0x44: return (this.at += 8);
      case 0xd0: return this.kind("ae");
      case 0xfc: return this.bulkInstruction(this.number());
      case 0xfd: return this.vectorInstruction(this.number());
      case 0xfe: return this.atomicInstruction(this.number());
      default: need(false);
    }
  }
  bulkInstruction(op: number) {
    need(op <= 17);
    if (op >= 8) this.number();
    if (op === 8 || op === 10 || op === 12 || op === 14) this.number();
  }
  vectorInstruction(op: number) {
    need(op <= 275);
    if (op <= 11 || (op >= 84 && op <= 93)) this.access();
    if (op === 12 || op === 13) this.at += 16;
    if ((op >= 21 && op <= 34) || (op >= 84 && op <= 91)) this.at++;
  }
  atomicInstruction(op: number) {
    need(op <= 3 || (op >= 0x10 && op <= 0x4e));
    op === 3 ? this.at++ : this.access();
  }
  body() {
    const end = this.number() + this.at;
    this.list(() => (this.number(), this.kind()));
    while (this.at < end) this.instruction();
    need(this.at === end);
  }
}

function* sectionsOf(bytes: Buffer) {
  for (const reader = new Reader(bytes, 8); reader.at < bytes.length;) {
    const [id, size] = [reader.byte() as Section, reader.number()];
    yield { id, start: reader.at, end: (reader.at += size) };
  }
}
/** As CodeInImage::digestOf, by which the executable lists its code. */
function digestOf(bytes: Buffer) {
  const hash = new Bun.CryptoHasher("sha1");
  let from = 0;
  for (const { id, start, end } of sectionsOf(bytes))
    if (id === Section.CUSTOM || id === Section.DATA) (hash.update(bytes.subarray(from, start)), (from = end));
  return hash.update(bytes.subarray(from)).digest("hex");
}

function read(bytes: Buffer) {
  const module = {
    digest: "",
    types: [] as string[],
    imports: [] as { kind: string; index: number }[],
    functions: [] as number[],
    tables: [] as object[],
    memories: [] as object[],
    globals: [] as ReturnType<Reader["global"]>[],
    exports: [] as { kind: string; index: number }[],
    start: null as number | null,
    elements: [] as object[],
    data: [] as object[],
  };
  const r = new Reader(bytes, 0);
  const add = {
    function: () => module.functions.push(r.number()),
    table: () => module.tables.push(r.table()),
    memory: () => module.memories.push(r.limits()),
    global: (isImported = false) => module.globals.push(r.global(isImported)),
  };
  const kinds = () => r.list(() => r.kind()).join("");
  const readers: Record<number, () => unknown> = {
    // Such a module shares its table with others that it loads, which the build may not have seen.
    [Section.CUSTOM]: () => need(!r.name().startsWith("dylink")),
    [Section.TYPE]: () => (module.types = r.list(() => (need(r.byte() === 0x60), `${kinds()}:${kinds()}`))),
    [Section.IMPORT]: () =>
      (module.imports = r.list(() => {
        const [module, name, kind] = [r.name(), r.name(), r.external()];
        return { module, name, kind, index: add[kind](true) - 1 };
      })),
    [Section.FUNCTION]: () => r.list(add.function),
    [Section.TABLE]: () => r.list(add.table),
    [Section.MEMORY]: () => r.list(add.memory),
    [Section.GLOBAL]: () => r.list(add.global),
    [Section.EXPORT]: () =>
      (module.exports = r.list(() => ({ name: r.name(), kind: r.external(), index: r.number() }))),
    [Section.START]: () => (module.start = r.number()),
    [Section.ELEMENT]: () => (module.elements = r.list(() => r.elements())),
    [Section.CODE]: () => r.list(() => r.body()).length && (module.digest = digestOf(bytes)),
    [Section.DATA]: () => (module.data = r.list(() => r.data())),
    [Section.DATA_COUNT]: () => r.number(),
  };
  for (const { id, start, end } of sectionsOf(bytes)) {
    r.at = start;
    (need(readers[id]), readers[id](), need(r.at === end || id === Section.CUSTOM));
  }
  need(module.memories.length <= 1 && module.tables.every((table: any) => table.initial <= 10_000_000));
  // A call to or from a module of the engine goes through JavaScript, which has no vectors.
  for (const { kind, index } of [...module.imports, ...module.exports])
    need(kind !== "function" || !module.types[module.functions[index]].includes("v"));
  for (const { kind, index } of module.exports)
    if (kind === "global") module.globals[index].isShared = module.globals[index].isMutable;
  return module;
}
export function describe(bytes: Buffer) {
  try {
    return read(bytes);
  } catch (error) {
    if (error instanceof NeedsEngine) return { types: null };
    throw error;
  }
}
