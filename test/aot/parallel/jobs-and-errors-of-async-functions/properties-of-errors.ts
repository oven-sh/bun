const lines: string[] = [];
const shown = (error: any) => {
  try {
    return described(error);
  } catch (refused) {
    return "refused: " + (refused as Error).name;
  }
};
const described = (error: any) =>
  JSON.stringify([
    Object.prototype.toString.call(error),
    error.name,
    error.message,
    Reflect.ownKeys(error)
      .map(String)
      .filter(k => k !== "stack"),
    { ...error },
    "cause" in error ? String(error.cause) : "none",
    error.code,
    error.status,
    error.detail,
  ]);
class Named extends Error {
  constructor(m?: string) {
    super(m);
    this.name = "Named";
  }
}
class Coded extends Error {
  code: string;
  status: number;
  constructor(m: string | undefined, code: string, status: number, options?: ErrorOptions) {
    super(m, options);
    this.code = code;
    this.status = status;
  }
}
class Field extends Error {
  override name = "Field";
  code = "E";
  detail: unknown = null;
  status = 1;
  more = [1];
}
class Below extends Coded {
  detail = "d";
  constructor(m?: string) {
    super(m, "B", 2);
    this.name = "Below";
  }
  get seen() {
    return this.code + this.status + this.detail + this.message;
  }
  add() {
    this.status++;
    this.detail += "!";
    return this.status;
  }
}
class Hidden extends Error {
  #secret = 5;
  #other = "o";
  tell() {
    return this.#secret + this.#other;
  }
  bump() {
    this.#secret++;
  }
}
class Typed extends TypeError {
  code = 7;
}
const makers: Record<string, (i: number) => any> = {
  plain: i => new Error("m" + i),
  none: () => new Error(),
  empty: () => new Error(""),
  cause: i => new Error("m", { cause: i }),
  causeOnly: i => new Error(undefined, { cause: i }),
  type: i => new TypeError("t" + i),
  range: () => new RangeError(),
  named: i => new Named("n" + i),
  namedNone: () => new Named(),
  coded: i => new Coded("c", "C" + i, i),
  codedNone: i => new Coded(undefined, "C", i),
  codedCause: i => new Coded("c", "C", i, { cause: "x" }),
  field: () => new Field("f"),
  fieldNone: () => new Field(),
  below: i => new Below("b" + i),
  belowNone: () => new Below(),
  typed: () => new Typed("t"),
  hidden: () => new Hidden("h"),
  aggregate: i => new AggregateError([new Error("inner"), i], "agg"),
  many: i => {
    const e: any = new Error("many");
    for (let k = 0; k < 40; k++) e["k" + k] = k + i;
    return e;
  },
  assigned: i => Object.assign(new Error("a"), { code: "A", i, errno: -2, syscall: "open" }),
  called: i => (Error as any)("called" + i),
  reflected: () => Reflect.construct(Error, ["r"], Named),
  clone: () => structuredClone(new RangeError("clone")),
  caught: () => {
    try {
      JSON.parse("{");
    } catch (e) {
      return e;
    }
  },
  nothing: () => {
    try {
      (null as any).x;
    } catch (e) {
      return e;
    }
  },
  dom: () => new DOMException("d", "AbortError"),
};
const kept: any[] = [];
for (let turn = 0; turn < 40; turn++)
  for (const [name, make] of Object.entries(makers)) {
    const error = make(turn);
    if (turn < 2 || turn === 39) lines.push(name, shown(error));
    kept.push(error);
    try {
      if (turn % 4 === 1) {
        error.extra = turn;
        error.message = "changed " + turn;
      }
      if (turn % 4 === 2) {
        delete error.message;
        error.late = { turn };
        delete error.name;
        error.message = "again";
      }
      if (turn % 4 === 3) {
        void error.stack;
        error.after = turn;
        Object.defineProperty(error, "getter", { get: () => turn, enumerable: true, configurable: true });
      }
      if (turn % 8 === 5) Object.freeze(error);
      if (turn % 8 === 6) {
        Object.setPrototypeOf(error, Named.prototype);
        error.code ??= "late";
      }
      if (turn % 8 === 7) {
        error[0] = "element";
        error[3] = turn;
      }
    } catch (e) {
      lines.push(name + " refuses " + (e as Error).name);
    }
    if (turn < 8) lines.push(name + " changed", shown(error), error instanceof Named ? "named" : "not");
  }
Bun.gc(true);
for (const error of kept) lines.push(shown(error));
let sum = 0;
const heirs = [new Below("one"), new Below(), new Below("two"), new Below()];
for (let i = 0; i < 4000; i++) {
  const heir = heirs[i & 3]!;
  sum += heir.add() + heir.seen.length;
}
lines.push(String(sum), shown(heirs[0]), shown(heirs[1]));
const coded = [new Coded("a", "A", 1), new Coded(undefined, "B", 2), new Coded("c", "C", 3, { cause: 1 })];
for (let i = 0; i < 3000; i++) {
  const e = coded[i % 3]!;
  e.status += i & 1;
  sum += e.status + e.code.length + (e.message?.length ?? 0);
}
lines.push(String(sum), ...coded.map(shown));
const hidden = [new Hidden("h"), new Hidden()];
for (let i = 0; i < 100; i++) hidden[i & 1]!.bump();
lines.push(...hidden.map(h => h.tell()));
let text = 0;
const mixed = [new Error("ab"), new TypeError("abc"), new Named("abcd"), new Error()];
for (let i = 0; i < 4000; i++) text += mixed[i & 3]!.message.length;
lines.push(
  String(text),
  JSON.stringify(Object.entries(kept[0])),
  Bun.inspect(kept[3])
    .split("\n")
    .filter(l => l.startsWith("error"))
    .join(),
);
for (const error of kept.slice(0, 60))
  lines.push(
    shown(structuredClone(new Error("x", { cause: error.message }))),
    String(Bun.deepEquals(error, error)),
    shown(Object.assign(Object.create(Object.getPrototypeOf(error)), error)),
  );
console.log(lines.join("\n"));
