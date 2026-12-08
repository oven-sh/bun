// Text to syntax tree.
export type Pos = { file: string; line: number; col: number; via?: Pos };
export class CompileError extends Error {
  constructor(
    public pos: Pos,
    message: string,
    public rule = "",
  ) {
    super(message);
  }
}
export const show = (p: Pos) => `${p.file}:${p.line}:${p.col}`;
export const sources = new Map<string, string[]>();
export const lineOf = (p: Pos) => sources.get(p.file)?.[p.line - 1];
/** A name for a place in a function that outlasts changes to other lines. */
export function siteOf(base: string, ...from: Pos[]) {
  let k = base;
  for (const pos of from) for (let p: Pos | undefined = pos; p; p = p.via) k += ` ${p.file} ${lineOf(p)} ${p.col}`;
  return `${base} ${Bun.hash(k).toString(36)}`;
}

type Tok = { kind: "id" | "num" | "chr" | "str" | "op" | "nl" | "eof"; text: string; value?: bigint; pos: Pos };

function tokenize(src: string, file: string): Tok[] {
  const out: Tok[] = [],
    esc: Record<string, string> = { n: "\n", r: "\r", t: "\t", "\\": "\\", "'": "'", '"': '"', "0": "\0" };
  let i = 0,
    line = 1,
    lineStart = 0,
    depth = 0;
  sources.set(file, src.split("\n"));
  while (i < src.length) {
    const c = src[i],
      pos = { file, line, col: i - lineStart + 1 };
    if (c === "\n") {
      if (!depth) out.push({ kind: "nl", text: "\n", pos });
      i++;
      line++;
      lineStart = i;
      continue;
    }
    if (c === " " || c === "\t" || c === "\r") {
      i++;
      continue;
    }
    if (src.startsWith("//", i)) {
      while (i < src.length && src[i] !== "\n") i++;
      continue;
    }
    const rest = src.slice(i, i + 120);
    let m;
    if ((m = /^[A-Za-z_][\w]*/.exec(rest))) {
      if (
        m[0][0] === "_" ||
        (m[0] in {} &&
          !(
            m[0] === "constructor" &&
            /^(nl|trusted)?$/.test(out.at(-1)?.kind === "nl" ? "nl" : (out.at(-1)?.text ?? ""))
          ))
      )
        throw new CompileError(pos, `Nothing can be called "${m[0]}"`, "name");
      out.push({ kind: "id", text: m[0], pos });
      i += m[0].length;
      continue;
    }
    if ((m = /^(0x[0-9a-fA-F_]+|\d[\d_]*)/.exec(rest))) {
      const value = BigInt(m[0].replaceAll("_", ""));
      if (value >> 64n) throw new CompileError(pos, "This number is too large");
      out.push({ kind: "num", text: m[0], value, pos });
      i += m[0].length;
      continue;
    }
    if (c === "`") {
      const j = src.indexOf("`", i + 1);
      if (j < 0 || /[^ -~]/.test(src.slice(i, j))) throw new CompileError(pos, "The text does not end on this line");
      out.push({ kind: "str", text: src.slice(i + 1, j), pos });
      i = j + 1;
      continue;
    }
    if (c === "'" || c === '"') {
      let s = "",
        j = i + 1;
      while (src[j] !== c) {
        if (j >= src.length || src[j] === "\n") throw new CompileError(pos, "The text does not end on this line");
        if (
          src[j] > "~" ||
          (src[j] === "\\" && !(src[j + 1] in esc) && !/^x[0-9a-f]{2}/i.test(src.slice(j + 1, j + 4)))
        )
          throw new CompileError(pos, "This is not how a byte is written");
        if (src[j] !== "\\") s += src[j++];
        else if (src[j + 1] === "x") {
          s += String.fromCharCode(parseInt(src.slice(j + 2, j + 4), 16));
          j += 4;
        } else {
          s += esc[src[j + 1]];
          j += 2;
        }
      }
      if (c === "'" && s.length !== 1) throw new CompileError(pos, "This is not how a byte is written");
      out.push(
        c === "'" ? { kind: "chr", text: s, value: BigInt(s.charCodeAt(0)), pos } : { kind: "str", text: s, pos },
      );
      i = j + 1;
      continue;
    }
    m = /^(\.\.\.|=>|->|==|!=|<=|>=|&&|\|\||\+=|-=|\|=|&=|\+%|-%|\*%|<<|>>|\.\.|[-+*\/%&|^!~<>=(){}\[\],;:.?])/.exec(
      rest,
    );
    if (!m) throw new CompileError(pos, `Unexpected character ${JSON.stringify(c)}`);
    if ("([".includes(m[0])) depth++;
    else if (")]".includes(m[0])) depth--;
    out.push({ kind: "op", text: m[0], pos });
    i += m[0].length;
  }
  out.push({ kind: "eof", text: "the end of the file", pos: { file, line, col: 1 } });
  return out;
}

export type Type = {
  any?: boolean;
  pos: Pos;
  name: string;
  state?: string;
  optional?: boolean;
  mut?: boolean;
  slack?: number;
  spill?: number;
  lead?: number;
  layout?: string;
  count?: Expr;
  of?: string;
  to?: boolean;
  min?: Expr;
  max?: Expr;
  lasting?: boolean;
  lent?: boolean;
};
export type Pattern = { pos: Pos; path: string[]; bind?: string };
export type Init = { name: string; e: Expr; pos: Pos; each?: string };
export type Expr = { pos: Pos } & (
  | { k: "num"; v: bigint }
  | { k: "str"; v: string }
  | { k: "name"; name: string }
  | { k: "c"; text: string; lang: "c" | "rust" }
  | { k: "bin"; op: string; a: Expr; b: Expr }
  | { k: "un"; op: string; a: Expr }
  | { k: "member"; a: Expr; name: string }
  | { k: "index"; a: Expr; i: Expr }
  | { k: "slice"; a: Expr; lo?: Expr; hi?: Expr }
  | { k: "call"; f: Expr; args: Expr[] }
  | { k: "is"; a: Expr; pat: Pattern }
  | { k: "as"; a: Expr; pat: Pattern }
  | { k: "in"; a: Expr; set: Expr; hi?: Expr }
  | { k: "record"; name: string; fields: Init[] }
  | { k: "new"; layout: string; state?: string; fields: Init[] }
  | { k: "become"; who: Expr; state: string; fields: Init[] }
  | { k: "jscall"; f: Expr; self: Expr; args: Expr[] }
  | { k: "sys"; name: string; args: Expr[]; raw: boolean }
  | { k: "take" | "skip" | "next"; what: Expr }
  | { k: "eat"; what: Expr }
  | { k: "since"; a: Expr }
  | { k: "put"; items: PutItem[] }
  | { k: "match"; on: Expr | null; caseless: boolean; arms: Arm[] }
  | { k: "if"; c: Expr; a: Stmt[]; b: Stmt[] }
  | { k: "legacy"; call?: Expr }
  | { k: "try"; a: Expr; bind?: string; otherwise: Stmt[] }
  | { k: "set"; set: Uint8Array }
);
export type PutItem = { how?: string; e: Expr };
export type Arm = { pos: Pos; values?: Expr[]; pat?: Pattern; body: Stmt[] };
export type Stmt = { pos: Pos } & (
  | { k: "let"; name: string; mutable: boolean; ty?: Type; e: Expr }
  | { k: "assign"; to: Expr; op: string; e: Expr }
  | { k: "expr"; e: Expr }
  | { k: "loop"; c: Expr | null; body: Stmt[]; label?: string }
  | { k: "for"; name: string; lo: Expr; hi: Expr; body: Stmt[]; label?: string }
  | { k: "break" | "continue"; label?: string }
  | { k: "return" | "fail"; e: Expr | null }
  | { k: "cold" | "trap" }
  | { k: "reclaim"; e: Expr }
  | { k: "with"; place: Expr; op: string; e: Expr; body: Stmt[]; keeping?: Expr }
  | { k: "own"; name: string; layout: string; body: Stmt[] }
  | { k: "frame"; name: string; layout: string; fields: Init[] }
  | { k: "read" | "write" | "fill"; e: Expr; settles?: Expr; body: Stmt[] }
  | { k: "trust" | "prove"; e: Expr }
  | { k: "block"; body: Stmt[]; label?: string }
  | { k: "caching"; body: Stmt[] }
  | { k: "stack"; name: string; ty: Type }
  | { k: "scratch"; name: string; ty: Type; zeroed: boolean; small: Expr; body: Stmt[] }
);

export type Param = { name: string; ty: Type; pos: Pos };
export type Effect = "pure" | "reads" | "quiet" | "gc" | "js";
/** What the compiler itself calls so. Nothing else is. */
export const BUILT_IN = new Set(
  "ctz clz popcnt first bswap low min max pick bits int sext32 slack spill known highs differ eat_caseless size_of spare_stack lasting let_go resting stack_pointer assumed either outside inside ahead advance room from_mark rewind within_page with_lead behind none_in more whole less padded give_pile furnish give_furniture withdraw add rows_at bytes_at splat alike both look_up scrambled first_word in_lanes lanes_alike bytes_alike unlike smaller each_lane halves_swapped middle_swapped smaller_pairs pairs_packed twice pairs_shifted push pop object changing tagged address region slots blank_slots region_of ended_by_zero owing owning settle fresh crc boolean folded enter_js by_cpu none COUNTING FAULTS PADDING WINDOWS ARM true false".split(
    " ",
  ),
);
export type Fn = {
  k: "fn";
  pos: Pos;
  name: string;
  params: Param[];
  ret?: Type;
  fallible: boolean;
  body: Stmt[];
  trusted: boolean;
  pattern: boolean;
  reads: boolean;
  writes: boolean;
  bound?: { path: string; makes?: string; counted?: string; gives?: string[]; troubled?: string };
  releases?: boolean;
  offered?: boolean;
  named?: boolean;
  requires?: Expr;
  ensures?: Expr;
  entry?: {
    kind: "export" | "host" | "getter";
    symbol: string;
    legacy?: string;
    args?: string[];
    ends?: [string, string, string];
  };
};
export type Foreign = {
  throws?: boolean;
  prompt?: boolean;
  offered?: boolean;
  asks?: boolean;
  k: "foreign";
  pos: Pos;
  name: string;
  params: Param[];
  ret?: Type;
  effect: Effect;
  writes: string[];
  requires?: Expr;
  ensures?: Expr;
  symbol: string;
  cold: boolean;
  hushed?: boolean;
  gives?: Param;
  lang?: "cpp" | "rust";
  text?: string;
  file?: string;
};
export type Sys = {
  offered?: boolean;
  asks?: boolean;
  k: "sys";
  pos: Pos;
  name: string;
  params: Param[];
  ensures?: Expr;
  number: Expr;
  args: Expr[];
};
export type Field = {
  pile?: boolean;
  outside?: boolean;
  room?: number;
  pos: Pos;
  name: string;
  ty: Type;
  fixed: boolean;
  inline: boolean;
  cache: boolean;
  weak?: boolean;
  holds: false | string;
  until?: string;
  path?: string;
  at?: Expr;
  init?: Expr;
  state?: string;
  unset?: boolean;
  list?: boolean;
  borrowed?: boolean;
  hidden?: boolean;
  align?: number;
  under?: boolean;
  shared?: boolean;
  once?: boolean;
  counts?: boolean;
};
export type State = {
  pos: Pos;
  name: string;
  as?: string;
  when: Expr;
  gives?: string;
  needs?: string;
  unless?: string;
  includes?: string;
  forGood?: boolean;
  stays?: boolean;
  rest?: boolean;
  hidden?: boolean;
  backing: string[];
  endsOn: string[];
};
export type Layout = {
  k: "layout";
  pos: Pos;
  name: string;
  native?: string;
  lang: "c" | "rust";
  base?: string;
  lives: string;
  fields: Field[];
  states: State[];
  cells?: Expr;
  size?: Expr;
  parts?: [string, string][];
  rust?: string;
  blob?: string;
  pages?: boolean;
  always?: Expr[];
  ends?: string;
  open?: boolean;
  shows?: string;
  swept?: string;
  ours?: boolean;
  settled?: boolean;
  trusted?: boolean;
};
export type Tagged = {
  k: "tagged";
  pos: Pos;
  name: string;
  cases: { pos: Pos; name: string; hidden?: boolean; ty?: Type; when: Expr; decode?: Expr }[];
};
export type Decl =
  | Fn
  | Foreign
  | Sys
  | Layout
  | Tagged
  | { k: "const"; pos: Pos; name: string; rust?: string; e: Expr; word: boolean }
  | { k: "enum"; pos: Pos; name: string; items: [string, Expr][] }
  | { k: "chars"; pos: Pos; name: string; set: Uint8Array }
  | { k: "record"; pos: Pos; name: string; fields: Param[]; sealed: boolean }
  | { k: "linear"; pos: Pos; name: string }
  | { k: "flags"; pos: Pos; name: string; items: [string, Expr][] }
  | { k: "bundle"; pos: Pos; name: string; fields: Param[] }
  | { k: "service"; pos: Pos; name: string; of: string; methods: { name: string; params: Param[]; gives: boolean }[] }
  | { k: "owned"; pos: Pos; name: string; ends?: string; cpp?: string; rust?: string }
  | { k: "strings"; pos: Pos; name: string; items: [Expr, string][] }
  | { k: "table"; pos: Pos; name: string; ty: string; items: Expr[] | string }
  | { k: "global"; pos: Pos; name: string; ty: Type; symbol: string; own: boolean }
  | { k: "include"; pos: Pos; text: string };

const PREC: Record<string, number> = {
  "||": 1,
  "&&": 2,
  "==": 3,
  "!=": 3,
  "<": 3,
  ">": 3,
  "<=": 3,
  ">=": 3,
  is: 3,
  in: 3,
  "|": 4,
  "^": 4,
  "&": 5,
  "<<": 6,
  ">>": 6,
  "+": 7,
  "-": 7,
  "+%": 7,
  "-%": 7,
  "*": 8,
  "*%": 8,
  "/": 8,
  "%": 8,
  as: 9,
};
const INPUT = new Set(["take", "skip", "eat", "next"]);

const charSets = new Map<string, Uint8Array>();
export function parse(src: string, file: string): Decl[] {
  const toks = tokenize(src, file);
  let i = 0,
    noStruct = 0;
  const t = () => toks[i],
    is = (s: string, k = 0) => (toks[i + k].kind === "op" || toks[i + k].kind === "id") && toks[i + k].text === s;
  const eat = (s: string) => is(s) && (i++, true),
    fail = (m: string): never => {
      throw new CompileError(t().pos, m);
    };
  const expect = (s: string) => eat(s) || fail(`Expected "${s}" but found "${t().text}"`);
  const id = () => (t().kind === "id" ? toks[i++].text : fail(`Expected a name but found "${t().text}"`));
  const str = () => (t().kind === "str" ? toks[i++].text : fail(`Expected a text but found "${t().text}"`));
  const nl = () => {
    while (t().kind === "nl" || is(";")) i++;
  };
  const ends = () => t().kind === "nl" || t().kind === "eof" || is("}") || is(";") || is(",") || is(")");
  const list = <T,>(close: string, item: () => T) => {
    const out: T[] = [];
    for (nl(); !eat(close); nl()) {
      out.push(item());
      eat(",");
    }
    return out;
  };
  const inside = <T,>(f: () => T) => {
    const old = noStruct;
    noStruct = 0;
    const v = f();
    noStruct = old;
    return v;
  };
  const head = () => {
    noStruct++;
    const e = expr();
    noStruct--;
    return e;
  };

  const small = () => {
    const n = Number(t().value);
    if (t().kind !== "num" || !(n <= 1 << 20)) throw new CompileError(t().pos, "Expected a small number");
    i++;
    return n;
  };
  function type(): Type {
    const pos = t().pos,
      mut = eat("mut"),
      lasting = eat("lasting"),
      lent = eat("lent"),
      any = eat("any"),
      ty: Type = { pos, name: id(), mut, lasting, lent, any };
    if (eat(".")) ty.state = id();
    if (eat("[")) {
      ty.count = expr();
      expect("]");
    }
    if (/^(rows|room)$/.test(ty.name)) {
      expect("(");
      ty.layout = id();
      expect(")");
    }
    if (/^(bytes|text|values|rows)$/.test(ty.name)) {
      if (eat("of")) ty.of = id();
      else if (eat("to")) {
        ty.of = id();
        ty.to = true;
      }
      if (eat("+")) ty.slack = small();
      if (eat("spill")) ty.spill = small();
      if (eat("lead")) ty.lead = small();
    }
    if (eat("?")) ty.optional = true;
    if (eat("in")) {
      ty.min = expr(6);
      expect("...");
      ty.max = expr(6);
    }
    return ty;
  }
  const param = (): Param => {
    const pos = t().pos,
      name = id();
    expect(":");
    return { pos, name, ty: type() };
  };
  function pattern(): Pattern {
    const pos = t().pos,
      path = [id()];
    while (eat(".")) path.push(id());
    return { pos, path, bind: t().kind === "id" && !PREC[t().text] && !is("else") ? id() : undefined };
  }
  const inits = () =>
    inside(() =>
      list("}", () => {
        const pos = t().pos,
          name = id();
        if (!eat(":")) return { pos, name, e: { k: "name" as const, name, pos } };
        const each = is("each") && is("=>", 2) ? ((i += 3), toks[i - 2].text) : undefined;
        return { pos, name, each, e: expr() };
      }),
    );
  function charSet(): Uint8Array {
    const set = new Uint8Array(256);
    for (let on = 1; !ends();) {
      const a = toks[i++];
      if (a.text === "except" && a.kind === "id") on = 0;
      else if (a.kind === "str") for (const c of a.text) set[c.charCodeAt(0)] = on;
      else if (a.kind === "id")
        (charSets.get(a.text) ?? fail(`No characters are called "${a.text}"`)).forEach((v, k) => {
          if (v) set[k] = on;
        });
      else {
        const hi = eat("-") ? toks[i++].value! : a.value!;
        for (let c = Number(a.value); c <= hi; c++) set[c] = on;
      }
    }
    return set;
  }
  function arms(): Arm[] {
    expect("{");
    return inside(() =>
      list("}", () => {
        const pos = t().pos,
          arm: Arm = { pos, body: [] };
        if (eat("else")) {
          /* the rest */
        } else if ((t().kind === "id" && toks[i + 1].kind === "id") || isPatternArm()) arm.pat = pattern();
        else {
          arm.values = [expr(4)];
          while (eat("|")) {
            nl();
            arm.values.push(expr(4));
          }
        }
        expect("=>");
        arm.body = is("{") ? block() : [stmt()];
        return arm;
      }),
    );
  }
  // `Type.State name =>`
  function isPatternArm() {
    let k = 0;
    while (toks[i + k].kind === "id" && is(".", k + 1)) k += 2;
    return k > 0 && toks[i + k].kind === "id" && toks[i + k + 1].kind === "id";
  }

  function primary(): Expr {
    const a = t(),
      pos = a.pos;
    if (a.kind === "num" || a.kind === "chr") {
      i++;
      return { k: "num", v: a.value!, pos };
    }
    if (a.kind === "str") {
      i++;
      return { k: "str", v: a.text, pos };
    }
    if (eat("(")) {
      const e = inside(() => tried());
      expect(")");
      return e;
    }
    if (is("!") || is("~") || is("-")) {
      i++;
      return { k: "un", op: a.text, a: postfix(), pos };
    }
    const name = id();
    if ((name === "c" || name === "rust") && t().kind === "str") return { k: "c", lang: name, text: str(), pos };
    if (INPUT.has(name) && !is("(") && !is(".") && !is("=") && !ends())
      return { k: name as "take", what: postfix(), pos };
    if (name === "since") return { k: "since", a: postfix(), pos };
    if (name === "put") {
      const items: PutItem[] = [];
      while (!ends() && !is("else"))
        items.push({
          how:
            t().kind === "id" && /^(byte|decimal|ascii|date|hex|field|padded|loose|tidy|value)$/.test(t().text)
              ? id()
              : undefined,
          e: postfix(),
        });
      return { k: "put", items, pos };
    }
    if (name === "match") {
      const input = eat("input"),
        on = input ? null : head(),
        caseless = eat("caseless");
      return { k: "match", on, caseless, arms: arms(), pos };
    }
    if (name === "if") {
      const c = head(),
        yes = block();
      return { k: "if", c, a: yes, b: eat("else") ? (is("if") ? [stmt()] : block()) : [], pos };
    }
    if (name === "new") {
      const layout = id(),
        state = eat(".") ? id() : undefined;
      expect("{");
      return { k: "new", layout, state, fields: inits(), pos };
    }
    if (name === "become") {
      const who = postfix(),
        state = id();
      return { k: "become", who, state, fields: eat("{") ? inits() : [], pos };
    }
    if (name === "call") {
      const f = postfix(true);
      expect("(");
      expect("this");
      expect(":");
      const [self, ...args] = inside(() => list(")", expr));
      return { k: "jscall", f, self, args, pos };
    }
    if (name === "sys") {
      const raw = eat("raw"),
        n = id();
      expect("(");
      return { k: "sys", raw, name: n, args: inside(() => list(")", expr)), pos };
    }
    if (name === "legacy") return { k: "legacy", call: ends() || is("else") ? undefined : postfix(), pos };
    if (!noStruct && /^[A-Z][a-z]/.test(name) && is("{")) {
      i++;
      return { k: "record", name, fields: inits(), pos };
    }
    return { k: "name", name, pos };
  }
  function postfix(noCall = false): Expr {
    for (let a = primary(); ;) {
      const pos = t().pos;
      if (eat(".")) a = { k: "member", a, name: id(), pos };
      else if (!noCall && is("(") && (a.k === "name" || a.k === "member")) {
        i++;
        a = { k: "call", f: a, args: inside(() => list(")", expr)), pos: a.pos };
      } else if (eat("[")) {
        const lo = is("..") ? undefined : inside(() => expr());
        if (eat("..")) a = { k: "slice", a, lo, hi: is("]") ? undefined : inside(() => expr()), pos };
        else a = { k: "index", a, i: lo!, pos };
        expect("]");
      } else return a;
    }
  }
  function expr(level = 0): Expr {
    for (let a = postfix(); ;) {
      if (t().kind === "nl" && (is("&&", 1) || is("||", 1) || is("|", 1))) i++;
      const o = t(),
        p = o.kind === "op" || o.kind === "id" ? PREC[o.text] : 0;
      if (!p || p <= level) return a;
      i++;
      if (o.text === "is" || o.text === "as")
        a = { k: o.text, a, pat: o.text === "as" ? { ...patternWithoutBind() } : pattern(), pos: o.pos };
      else if (o.text === "in") a = { k: "in", a, set: expr(6), hi: eat("...") ? expr(6) : undefined, pos: o.pos };
      else {
        if (o.kind === "op") while (t().kind === "nl") i++;
        a = { k: "bin", op: o.text, a, b: expr(p), pos: o.pos };
      }
    }
  }
  function patternWithoutBind(): Pattern {
    const pos = t().pos,
      path = [id()];
    while (eat(".")) path.push(id());
    return { pos, path };
  }
  // An expression that can fail says here what happens then.
  function tried(): Expr {
    const a = expr(),
      pos = t().pos;
    if (a.k === "if" || !eat("else")) return a;
    const bind = eat("|") ? id() : undefined;
    if (bind) expect("|");
    return { k: "try", a, bind, otherwise: is("{") ? block() : [stmt()], pos };
  }
  function block(): Stmt[] {
    expect("{");
    return inside(() => {
      const out: Stmt[] = [];
      for (nl(); !eat("}"); nl()) out.push(stmt());
      return out;
    });
  }
  function stmt(): Stmt {
    const pos = t().pos;
    if (is("let") || is("var")) {
      const mutable = id() === "var",
        name = id(),
        ty = eat(":") ? type() : undefined;
      expect("=");
      return { k: "let", name, mutable, ty, e: tried(), pos };
    }
    const label =
      t().kind === "id" && is(":", 1) && (is("loop", 2) || is("while", 2) || is("for", 2) || is("{", 2))
        ? ((i += 2), toks[i - 2].text)
        : undefined;
    if (eat("while")) return { k: "loop", c: head(), body: block(), label, pos };
    if (eat("until")) {
      const c = head();
      return { k: "loop", c: { k: "un", op: "!", a: c, pos }, body: block(), label, pos };
    }
    if (is("{", 1) && eat("loop")) return { k: "loop", c: null, body: block(), label, pos };
    if (eat("for")) {
      const name = id();
      expect("in");
      noStruct++;
      const lo = expr();
      expect("..");
      const hi = expr();
      noStruct--;
      return { k: "for", name, lo, hi, body: block(), label, pos };
    }
    if (is("break") || is("continue")) return { k: id() as "break", label: ends() ? undefined : id(), pos };
    if (is("return") || is("fail")) return { k: id() as "return", e: ends() ? null : tried(), pos };
    if (eat("cold")) return { k: "cold", pos };
    if (eat("caching")) return { k: "caching", body: block(), pos };
    if (eat("trap")) return { k: "trap", pos };
    if (eat("reclaim")) return { k: "reclaim", e: expr(), pos };
    if (is("trust") || is("prove")) return { k: id() as "trust", e: expr(), pos };
    if (eat("with")) {
      const parts: { place: Expr; op: string; e: Expr; pos: Pos }[] = [];
      do {
        nl();
        const at = t().pos;
        noStruct++;
        const place = postfix(),
          op = toks[i++].text,
          e = expr();
        noStruct--;
        parts.push({ place, op, e, pos: at });
      } while (eat(","));
      return parts.reduceRight((body, p) => [{ k: "with" as const, ...p, body }], block())[0];
    }
    if (eat("lending")) {
      noStruct++;
      const place = postfix();
      expect("=");
      const e = expr(),
        keeping = eat("keeping") ? postfix() : undefined;
      noStruct--;
      return { k: "with", place, op: "lend", e, keeping, body: block(), pos };
    }
    if (is("own") && is(":", 2)) {
      i++;
      const name = id();
      expect(":");
      return { k: "own", name, layout: id(), body: block(), pos };
    }
    if (eat("frame")) {
      const name = id();
      expect("=");
      const layout = id();
      expect("{");
      return { k: "frame", name, layout, fields: inits(), pos };
    }
    if (is("scratch") && is(":", 2)) {
      i++;
      const name = id();
      expect(":");
      const zeroed = eat("zeroed"),
        ty = type();
      expect("frame");
      return { k: "scratch", name, ty, zeroed, small: head(), body: block(), pos };
    }
    if (is("stack") && is(":", 2)) {
      i++;
      const p = param();
      return { k: "stack", name: p.name, ty: p.ty, pos };
    }
    if ((is("read") || is("write") || is("fill")) && !is("(", 1) && !is(".", 1))
      return { k: id() as "read", e: head(), settles: eat("settles") ? head() : undefined, body: block(), pos };
    if (is("{")) return { k: "block", body: block(), label, pos };
    const e = tried();
    if (t().kind === "op" && /^(=|\+=|-=|\|=|&=)$/.test(t().text))
      return { k: "assign", to: e, op: toks[i++].text, e: tried(), pos };
    return { k: "expr", e, pos };
  }

  function signature(f: Fn) {
    if (eat("reads")) f.reads = true;
    if (eat("writes")) f.writes = true;
    if (eat("->")) f.ret = type();
    if (eat("or")) {
      expect("fail");
      f.fallible = true;
    }
    if (t().kind === "nl" && is("requires", 1)) i++;
    if (eat("requires")) f.requires = head();
    if (eat("ensures")) f.ensures = head();
  }
  function ending(): [string, string, string] | undefined {
    if (!eat("ends")) return;
    const layout = id();
    expect(".");
    const state = id();
    expect("on");
    return [layout, state, id()];
  }
  function fn(pos: Pos, more: Partial<Fn>): Fn {
    const f: Fn = {
      k: "fn",
      pos,
      name: id(),
      params: [],
      fallible: false,
      body: [],
      trusted: false,
      pattern: false,
      reads: false,
      writes: false,
      ...more,
    };
    expect("(");
    f.params = list(")", param);
    signature(f);
    if (f.pattern) f.fallible = true;
    if (f.entry) {
      f.entry.ends = ending();
      f.named &&= is("=");
      f.entry.symbol = eat("=") ? str() : `Dough_p_${f.name}`;
      if (f.named === false && f.entry.symbol !== `Dough_p_${f.name}` && eat("else")) f.entry.legacy = str();
      if (t().kind === "nl" && is("as", 1)) i++;
      if (eat("as"))
        f.bound = {
          path: str(),
          makes: eat("makes") ? id() : undefined,
          counted: eat("counted") ? (expect("by"), id()) : undefined,
          gives: eat("gives") ? [id(), ...(eat(".") ? [id()] : [])] : undefined,
          troubled: eat("reports") ? id() : undefined,
        };
    }
    f.body = block();
    return f;
  }
  // `constructor Response(body, init)`, `method Headers.get(name)`, `getter Request.url`: what JavaScript calls.
  function host(pos: Pos, kind: string, vouched: boolean): Fn {
    const cls = id(),
      member = eat(".") ? id() : "",
      ty = (name: string): Type => ({ pos, name });
    const args = kind === "getter" ? [] : (expect("("), list(")", id));
    const ends = ending();
    // The generated classes call these by names that say how.
    const called = kind === "constructor" ? `construct${cls}` : `js${cls}PrototypeFunction_${member}`;
    if (!vouched && (is("=") || !/^(constructor|method)$/.test(kind)))
      throw new CompileError(pos, "Who calls this is taken on trust: say so", "trusted");
    const symbol = vouched ? (expect("="), str()) : `_Z${called.length}${called}PN3JSC14JSGlobalObjectEPNS_9CallFrameE`,
      legacy = vouched && eat("else") ? str() : undefined;
    const params =
      kind === "direct"
        ? [{ name: "global", ty: ty("Global"), pos }, ...args.map(name => ({ name, ty: ty("js"), pos }))]
        : kind === "getter"
          ? [
              { name: "global", ty: ty("Global"), pos },
              { name: "this", ty: ty("js"), pos },
              { name: "%name", ty: ty("word"), pos },
            ]
          : [
              { name: "global", ty: ty("Global"), pos },
              { name: "caller", ty: ty(kind === "constructor" ? "Construction" : "CallFrame"), pos },
            ];
    return {
      k: "fn",
      pos,
      name: `${kind} ${cls}${member && "." + member}`,
      params,
      ret: ty(kind === "constructor" && !vouched ? "made" : "slot"),
      fallible: false,
      body: block(),
      trusted: false,
      pattern: false,
      reads: false,
      writes: false,
      vouched,
      entry: { kind: kind === "getter" || kind === "direct" ? "getter" : "host", symbol, legacy, args, ends },
    };
  }
  function field(state?: string): Field {
    const pos = t().pos,
      name = id();
    expect(":");
    const f: Field = { pos, name, ty: null!, fixed: false, inline: false, cache: false, holds: false, state };
    for (;;) {
      if (eat("fixed")) f.fixed = true;
      else if (eat("inline")) f.inline = true;
      else if (eat("cache")) f.cache = true;
      else if (eat("weak")) f.weak = f.cache = true;
      else if (eat("list")) f.list = true;
      else if (eat("counting")) f.counts = true;
      else if (eat("borrowed")) f.borrowed = true;
      else if (eat("hidden")) f.hidden = true;
      else if (eat("under")) f.under = true;
      else if (eat("shared")) f.shared = true;
      else if (eat("once")) f.shared = f.once = true;
      else if (eat("pile")) f.pile = true;
      else if (f.pile && eat("outside")) f.outside = true;
      else break;
    }
    f.ty = type();
    if (eat("room")) f.room = small() | 1;
    if (eat("holds")) f.holds = id();
    if (eat("until")) f.until = id();
    if (eat("=")) f.path = str();
    else if (eat("at")) f.at = expr();
    if (eat("align")) f.align = small();
    if (eat("init")) f.init = expr();
    else if (eat("unset")) f.unset = true;
    return f;
  }
  function layout(pos: Pos, cell: boolean): Layout {
    const l: Layout = { k: "layout", pos, name: id(), lang: "c", lives: cell ? "gc" : "js", fields: [], states: [] };
    if (eat("=")) {
      if (eat("(")) {
        l.parts = list(")", () => {
          const n = id();
          expect(":");
          return [n, str()] as [string, string];
        });
        l.native = `Dough_${l.name}`;
      } else {
        if (eat("rust")) l.lang = "rust";
        l.native = str();
      }
    }
    if (eat("rust")) l.rust = str();
    if (eat("extends")) l.base = id();
    if (cell && eat("is")) l.is = eat("value") ? "value" : (expect("object"), "object");
    if (eat("in")) l.blob = str();
    if (eat("lives")) l.lives = id();
    if (eat("size")) l.size = head();
    if (eat("ends")) l.ends = id();
    if (eat("shows")) l.shows = id();
    if (eat("swept")) l.swept = str();
    if (eat("ours")) l.ours = true;
    if (eat("settled")) l.settled = true;
    if (eat("open")) l.open = true;
    if (eat("from")) {
      if (eat("pages")) l.pages = true;
      else l.cells = head();
    }
    expect("{");
    for (nl(); !eat("}"); nl()) {
      if (is("always") && toks[i + 1].text !== ":") {
        i++;
        (l.always ??= []).push(expr());
        continue;
      }
      if (!(is("state") && toks[i + 1].kind === "id")) {
        l.fields.push(field());
        continue;
      }
      i++;
      const s: State = { pos: t().pos, name: id(), when: null!, backing: [], endsOn: [] };
      if (eat(":")) s.as = id();
      expect("when");
      s.when = head();
      if (eat("for")) {
        expect("good");
        s.forGood = true;
      }
      if (eat("stays")) s.stays = true;
      if (eat("hidden")) s.hidden = true;
      if (eat("at")) {
        expect("rest");
        s.rest = true;
      }
      if (eat("backed")) {
        expect("by");
        do s.backing.push(id());
        while (eat(","));
      }
      if (eat("includes")) s.includes = id();
      if (eat("owes")) s.gives = s.needs = id();
      if (eat("gives")) s.gives = id();
      if (eat("needs")) s.needs = id();
      if (eat("unless")) s.unless = id();
      if (eat("ends")) {
        expect("on");
        do s.endsOn.push(id());
        while (eat(","));
      }
      if (eat("{")) for (nl(); !eat("}"); nl()) l.fields.push(field(s.name));
      l.states.push(s);
    }
    return l;
  }

  const out: Decl[] = [];
  let within: string | undefined;
  for (nl(); t().kind !== "eof"; nl()) {
    // What is not checked is for primitives only, unless it says that it is open to all.
    const pos = t().pos,
      offered = eat("open"),
      trusted = eat("trusted"),
      k = id();
    if (
      (offered && !/^(primitive|foreign|sys)$/.test(k)) ||
      (trusted && !/^(layout|constructor|method|static|getter|direct)$/.test(k))
    )
      throw new CompileError(pos, `A ${k} cannot say that`);
    if (k === "fn") out.push(fn(pos, {}));
    else if (k === "primitive" && eat("proc"))
      out.push(fn(pos, { trusted: true, entry: { kind: "export", symbol: "" } }));
    else if (k === "primitive") {
      const pattern = eat("pattern");
      out.push(fn(pos, { trusted: true, pattern }));
    } else if (k === "pattern") out.push(fn(pos, { pattern: true }));
    else if (k === "within") within = eat("anything") ? undefined : str();
    else if (k === "owned" && is("ends", 1)) {
      const name = id();
      expect("ends");
      out.push({ k, pos, name, ends: id() });
    } else if (k === "flags") {
      const name = id();
      expect("{");
      out.push({
        k,
        pos,
        name,
        items: list("}", () => {
          const n = id();
          expect("=");
          return [n, expr()] as [string, Expr];
        }),
      });
    } else if (k === "bundle") {
      const name = id();
      expect("{");
      out.push({ k, pos, name, fields: list("}", param) });
    } else if (k === "service") {
      const name = id();
      expect("of");
      const of = id();
      expect("{");
      out.push({
        k,
        pos,
        name,
        of,
        methods: list("}", () => {
          const n = id();
          expect("(");
          const params = list(")", param);
          return { name: n, params, gives: eat("->") && expect("handle") };
        }),
      });
    } else if (k === "owned") {
      const name = id();
      expect("=");
      out.push({ k, pos, name, cpp: eat("cpp") ? str() : undefined, rust: eat("rust") ? str() : undefined });
    } else if (k === "event" || k === "proc")
      out.push(fn(pos, { named: k === "proc", entry: { kind: "export", symbol: "" } }));
    else if (k === "constructor" || k === "method" || k === "static" || k === "getter" || k === "direct")
      out.push(host(pos, k, trusted));
    else if (k === "layout" || k === "cell") {
      const l = layout(pos, k === "cell");
      l.trusted = trusted || k === "cell";
      if (l.native && !l.trusted)
        throw new CompileError(pos, "What is laid out elsewhere is taken on trust: say so", "trusted");
      out.push(l);
    } else if (k === "include") out.push({ k, pos, text: str() });
    else if (k === "linear") out.push({ k, pos, name: id() });
    else if (k === "const") {
      const name = id(),
        word = eat(":") && id() === "word";
      expect("=");
      out.push({ k, pos, name, e: expr(), word, rust: eat("like") ? str() : undefined });
    } else if (k === "global") {
      const p = param();
      expect("=");
      const own = eat("own");
      out.push({ k, pos, name: p.name, ty: p.ty, symbol: str(), own });
    } else if (k === "enum") {
      const name = id();
      expect("{");
      out.push({
        k,
        pos,
        name,
        items: list("}", () => {
          const n = id();
          expect("=");
          return [n, expr()] as [string, Expr];
        }),
      });
    } else if (k === "chars") {
      const name = id();
      expect("=");
      const set = charSet();
      charSets.set(name, set);
      out.push({ k, pos, name, set });
    } else if (k === "record" || k === "sealed") {
      const sealed = k === "sealed" && expect("record"),
        name = id();
      expect("{");
      out.push({ k: "record", pos, name, sealed, fields: list("}", param) });
    } else if (k === "strings") {
      // The members of an enumeration of the engine are called like the texts without their dashes.
      const name = id(),
        of = eat("of") ? str() : undefined;
      expect("{");
      out.push({
        k,
        pos,
        name,
        items: list("}", () => {
          if (of) {
            const s = str();
            return [{ k: "c", lang: "c", text: `${of}::${s.replaceAll("-", "")}`, pos }, s] as [Expr, string];
          }
          const n = primary();
          expect(":");
          return [n, str()] as [Expr, string];
        }),
      });
    } else if (k === "table") {
      const name = id();
      expect(":");
      const ty = id();
      expect("=");
      out.push({ k, pos, name, ty, items: t().kind === "str" ? str() : (expect("["), list("]", expr)) });
    } else if (k === "tagged") {
      const name = id();
      expect("{");
      out.push({
        k,
        pos,
        name,
        cases: list("}", () => {
          const p = t().pos,
            hidden = !!eat("hidden"),
            n = id(),
            ty = eat(":") ? type() : undefined;
          expect("when");
          return { pos: p, name: n, hidden, ty, when: expr(), decode: eat("=") ? expr() : undefined };
        }),
      });
    } else if (k === "foreign") {
      const f: Foreign = {
        k: "foreign",
        pos,
        name: id(),
        params: [],
        effect: "js",
        writes: [],
        symbol: "",
        cold: false,
      };
      expect("(");
      f.params = list(")", param);
      if (eat("->")) f.ret = type();
      if (eat("gives")) f.gives = param();
      if (/^(pure|reads|quiet|gc|js)$/.test(t().text)) f.effect = id() as Effect;
      else if (eat("hushed")) f.hushed = true;
      if (eat("throws")) f.throws = true;
      if (eat("prompt")) f.prompt = true;
      if (eat("asks")) f.asks = true;
      if (eat("writes"))
        do {
          const l = id();
          expect(".");
          f.writes.push(`${l}.${id()}`);
        } while (eat(","));
      if (eat("requires")) f.requires = expr();
      if (eat("ensures")) f.ensures = expr();
      expect("=");
      if (is("cpp") || is("rust")) {
        f.lang = id() as "cpp";
        f.text = str();
        f.symbol = `Dough_x_${f.name}`;
        f.file = within;
      } else f.symbol = str();
      out.push(f);
    } else if (k === "sys") {
      const name = id();
      expect("(");
      const params = list(")", param),
        asks = eat("asks"),
        ensures = eat("ensures") ? expr() : undefined;
      expect("=");
      const number = primary();
      expect("(");
      out.push({ k, pos, name, params, asks, ensures, number, args: list(")", expr) });
    } else throw new CompileError(pos, `Expected a declaration but found "${k}"`);
    if (offered) (out.at(-1) as Fn).offered = true;
  }
  return out;
}
