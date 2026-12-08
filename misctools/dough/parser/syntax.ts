// Reads a .dough file with `lexer` and `grammar` blocks.
export type Pos = { line: number; col: number };
type Tok = { kind: "id" | "num" | "chr" | "str" | "op" | "nl" | "eof"; text: string; value?: number; pos: Pos };

export class CompileError extends Error {
  constructor(
    public pos: Pos,
    message: string,
    public note?: string,
  ) {
    super(message);
  }
}

export function tokenize(src: string): Tok[] {
  const out: Tok[] = [];
  let i = 0,
    line = 1,
    lineStart = 0;
  const esc: Record<string, string> = { n: "\n", r: "\r", t: "\t", "\\": "\\", "'": "'", '"': '"', "0": "\0" };
  while (i < src.length) {
    const c = src[i],
      pos = { line, col: i - lineStart + 1 };
    if (c === "\n") {
      out.push({ kind: "nl", text: "\n", pos });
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
    let m;
    const rest = src.slice(i, i + 80);
    if ((m = /^[A-Za-z_$][\w$]*/.exec(rest))) {
      out.push({ kind: "id", text: m[0], pos });
      i += m[0].length;
      continue;
    }
    if ((m = /^(0x[0-9a-fA-F_]+|\d[\d_]*)/.exec(rest))) {
      out.push({ kind: "num", text: m[0], value: Number(m[0].replaceAll("_", "")), pos });
      i += m[0].length;
      continue;
    }
    if (c === "'" || c === '"') {
      let s = "",
        j = i + 1;
      while (src[j] !== c) {
        if (src[j] === "\\") {
          s += esc[src[j + 1]];
          j += 2;
        } else s += src[j++];
      }
      out.push(c === "'" ? { kind: "chr", text: s, value: s.charCodeAt(0), pos } : { kind: "str", text: s, pos });
      i = j + 1;
      continue;
    }
    m = /^(=>|->|-\||==|!=|<=|>=|&&|\|\||\+=|-=|<<|>>|\.\.|[-+*\/%&|^!<>=(){}\[\],;:.?@#])/.exec(rest);
    if (!m) throw new CompileError(pos, `Unexpected character ${JSON.stringify(c)}`);
    out.push({ kind: "op", text: m[0], pos });
    i += m[0].length;
  }
  out.push({ kind: "eof", text: "", pos: { line, col: 1 } });
  return out;
}

export class Reader {
  i = 0;
  constructor(public toks: Tok[]) {}
  get t() {
    return this.toks[this.i];
  }
  skipNl() {
    while (this.t.kind === "nl" || (this.t.kind === "op" && this.t.text === ";")) this.i++;
  }
  is(text: string) {
    return (this.t.kind === "op" || this.t.kind === "id") && this.t.text === text;
  }
  eat(text: string) {
    if (this.is(text)) {
      this.i++;
      return true;
    }
    return false;
  }
  expect(text: string) {
    if (!this.eat(text)) throw new CompileError(this.t.pos, `Expected "${text}" but found "${this.t.text}"`);
  }
  id() {
    if (this.t.kind !== "id") throw new CompileError(this.t.pos, `Expected a name but found "${this.t.text}"`);
    return this.toks[this.i++].text;
  }
  peekPastNl() {
    let j = this.i;
    while (this.toks[j].kind === "nl") j++;
    return this.toks[j];
  }
}

export type SetItem = { name: string; to?: string } | { lo: number; hi: number };
export type Expr = { pos: Pos } & (
  | { k: "num"; v: number }
  | { k: "name"; name: string }
  | { k: "byte"; off: number }
  | { k: "bin"; op: string; a: Expr; b: Expr }
  | { k: "not"; a: Expr }
  | { k: "in"; a: Expr; set: SetItem[] }
  | { k: "eat"; tok: string }
  | { k: "table"; name: string }
  | { k: "call"; name: string; args: Expr[] }
  | { k: "foreign"; name: string }
  | { k: "only"; kind: string; since: string }
);
export type Arm = { set: SetItem[] | null; body: Stmt[]; pos: Pos };
export type Stmt = { pos: Pos } & (
  | { k: "let" | "assign"; name: string; e: Expr }
  | { k: "if"; c: Expr; a: Stmt[]; b: Stmt[] }
  | { k: "loop"; c: Expr | null; body: Stmt[] }
  | { k: "break" | "continue" | "next" | "again" | "word" | "done" }
  | { k: "return"; e: Expr | null }
  | { k: "match"; on: Expr; arms: Arm[] }
  | { k: "expect" | "token" | "setflag" | "rescan" | "rewind"; name: string }
  | { k: "fail"; msg: string }
  | { k: "leaf"; kind: string; at: Expr | null }
  | { k: "node"; kind: string; op: Expr | null; from: string; at: Expr }
  | { k: "patch"; m: string; kind: string }
  | { k: "advance"; n: number }
  | { k: "skip" | "until"; set: SetItem[] }
  | { k: "number"; e: Expr }
  | { k: "expr"; e: Expr }
);
export type Fn = { name: string; params: string[]; body: Stmt[]; kind: "scan" | "rescan" | "rule"; pos: Pos };
export type Fixed = { text: string; then?: SetItem[]; tok?: string; unless?: SetItem[]; body?: Stmt[]; pos: Pos };
export type Module = {
  classes: Map<string, SetItem[]>;
  flags: string[];
  state: string[];
  tokens: string[];
  wordToken: string;
  words: [string, string][];
  trivia: { cls: string; sets?: string; counts?: [string, number] }[];
  fixed: Fixed[];
  on: Arm[];
  fns: Fn[];
  sets: Map<string, SetItem[]>;
  consts: Map<string, number>;
  tables: Map<string, [string, number][]>;
  nodes: string[];
  start: string;
  foreign: Map<string, { consumes?: SetItem[]; names: boolean }>;
};

const PREC: Record<string, number> = {
  "||": 1,
  "&&": 2,
  "==": 3,
  "!=": 3,
  "<": 3,
  ">": 3,
  "<=": 3,
  ">=": 3,
  in: 3,
  "|": 4,
  "&": 5,
  "<<": 6,
  ">>": 6,
  "+": 7,
  "-": 7,
  "*": 8,
};

export function parseModule(src: string): Module {
  const r = new Reader(tokenize(src));
  const m: Module = {
    classes: new Map(),
    flags: [],
    state: [],
    tokens: [],
    wordToken: "",
    words: [],
    trivia: [],
    fixed: [],
    on: [],
    fns: [],
    sets: new Map(),
    consts: new Map(),
    tables: new Map(),
    nodes: [],
    start: "",
    foreign: new Map(),
  };

  function setItems(): SetItem[] {
    const items: SetItem[] = [];
    for (;;) {
      if (r.t.kind === "chr" || r.t.kind === "num") {
        const lo = r.toks[r.i++].value!;
        items.push({ lo, hi: r.eat("-") ? r.toks[r.i++].value! : lo });
      } else if (r.t.kind === "id" && !["unless", "sets", "counts", "makes"].includes(r.t.text)) {
        const name = r.id();
        items.push(r.eat("..") ? { name, to: r.id() } : { name });
      } else return items;
      r.eat("|");
    }
  }
  function names(): string[] {
    const out: string[] = [];
    for (;;) {
      while (r.t.kind === "id") out.push(r.id());
      const after = r.toks[r.i + 1];
      if (r.t.kind === "nl" && after.kind === "id" && /^[A-Z]/.test(after.text)) r.i++;
      else return out;
    }
  }
  function primary(): Expr {
    const t = r.t,
      pos = t.pos;
    if (t.kind === "num" || t.kind === "chr") {
      r.i++;
      return { k: "num", v: t.value!, pos };
    }
    if (r.eat("(")) {
      const e = expr(0);
      r.expect(")");
      return e;
    }
    if (r.eat("!")) return { k: "not", a: primary(), pos };
    const name = r.id();
    if (name === "byte") {
      if (r.is("+") && r.toks[r.i + 1].kind === "num" && r.t.pos.col === pos.col + 4) {
        r.i += 2;
        return { k: "byte", off: r.toks[r.i - 1].value!, pos };
      }
      return { k: "byte", off: 0, pos };
    }
    if (name === "eat") return { k: "eat", tok: r.id(), pos };
    if (name === "foreign") {
      const f = r.id();
      r.expect("(");
      r.expect(")");
      return { k: "foreign", name: f, pos };
    }
    if (name === "only") {
      const kind = r.id();
      r.expect("since");
      return { k: "only", kind, since: r.id(), pos };
    }
    if (r.eat("[")) {
      r.expect("token");
      r.expect("]");
      return { k: "table", name, pos };
    }
    if (r.eat("(")) {
      const args: Expr[] = [];
      while (!r.eat(")")) {
        args.push(expr(0));
        r.eat(",");
      }
      return { k: "call", name, args, pos };
    }
    return { k: "name", name, pos };
  }
  function expr(level: number): Expr {
    let a = primary();
    for (;;) {
      const op = r.t.text,
        p = r.t.kind === "op" || op === "in" ? PREC[op] : undefined,
        pos = r.t.pos;
      if (!p || p <= level) return a;
      r.i++;
      a = op === "in" ? { k: "in", a, set: [{ name: r.id() }], pos } : { k: "bin", op, a, b: expr(p), pos };
    }
  }
  function block(): Stmt[] {
    r.expect("{");
    const out: Stmt[] = [];
    for (r.skipNl(); !r.eat("}"); r.skipNl()) out.push(stmt());
    return out;
  }
  function stmt(): Stmt {
    const pos = r.t.pos,
      next = r.toks[r.i + 1];
    if (r.t.kind === "id" && next.kind === "op" && (next.text === "=" || next.text === "+=")) {
      const name = r.id(),
        op = r.toks[r.i++].text,
        e = expr(0);
      return {
        k: "assign",
        name,
        e: op === "=" ? e : { k: "bin", op: "+", a: { k: "name", name, pos }, b: e, pos },
        pos,
      };
    }
    if (r.t.kind === "id" && next.kind === "op" && next.text === "(") return { k: "expr", e: expr(0), pos };
    const w = r.t.text;
    switch (w) {
      case "let": {
        r.i++;
        const name = r.id();
        r.expect("=");
        return { k: "let", name, e: expr(0), pos };
      }
      case "if": {
        r.i++;
        const c = expr(0),
          a = block();
        if (r.peekPastNl().text === "else" && r.toks[r.toks.indexOf(r.peekPastNl()) + 1].text !== "=>") {
          r.skipNl();
          r.i++;
          return { k: "if", c, a, b: r.is("if") ? [stmt()] : block(), pos };
        }
        return { k: "if", c, a, b: [], pos };
      }
      case "while": {
        r.i++;
        const c = expr(0);
        return { k: "loop", c, body: block(), pos };
      }
      case "loop":
        r.i++;
        return { k: "loop", c: null, body: block(), pos };
      case "break":
      case "continue":
      case "next":
      case "again":
      case "word":
      case "done":
        r.i++;
        return { k: w, pos };
      case "return":
        r.i++;
        return { k: "return", e: r.t.kind === "nl" || r.is("}") || r.is(";") ? null : expr(0), pos };
      case "match": {
        r.i++;
        const on = primary(),
          arms: Arm[] = [];
        r.expect("{");
        for (r.skipNl(); !r.eat("}"); r.skipNl()) {
          const apos = r.t.pos,
            set = r.eat("else") ? null : setItems();
          r.expect("=>");
          arms.push({ set, body: r.is("{") ? block() : [stmt()], pos: apos });
        }
        return { k: "match", on, arms, pos };
      }
      case "expect":
      case "token":
      case "rescan":
      case "rewind":
        r.i++;
        return { k: w, name: r.id(), pos };
      case "set":
        r.i++;
        return { k: "setflag", name: r.id(), pos };
      case "fail":
        r.i++;
        return { k: "fail", msg: r.toks[r.i++].text, pos };
      case "leaf": {
        r.i++;
        const kind = r.id();
        return { k: "leaf", kind, at: r.eat("at") ? expr(0) : null, pos };
      }
      case "node": {
        r.i++;
        const kind = r.id();
        let op: Expr | null = null;
        if (r.eat("(")) {
          op = expr(0);
          r.expect(")");
        }
        r.expect("from");
        const from = r.id();
        r.expect("at");
        return { k: "node", kind, op, from, at: expr(0), pos };
      }
      case "patch": {
        r.i++;
        const mk = r.id();
        r.expect("as");
        return { k: "patch", m: mk, kind: r.id(), pos };
      }
      case "advance":
        r.i++;
        return { k: "advance", n: r.t.kind === "num" ? r.toks[r.i++].value! : 1, pos };
      case "skip":
      case "until":
        r.i++;
        return { k: w, set: setItems(), pos };
      case "number":
        r.i++;
        return { k: "number", e: expr(0), pos };
    }
    return { k: "expr", e: expr(0), pos };
  }
  function fn(kind: Fn["kind"]): Fn {
    const pos = r.t.pos,
      name = r.id(),
      params: string[] = [];
    if (r.eat("("))
      while (!r.eat(")")) {
        params.push(r.id());
        r.eat(",");
      }
    return { name, params, body: block(), kind, pos };
  }
  for (r.skipNl(); r.t.kind !== "eof"; r.skipNl()) {
    const top = r.id();
    r.id();
    if (top === "grammar") {
      r.expect("over");
      r.id();
    }
    r.expect("{");
    for (r.skipNl(); !r.eat("}"); r.skipNl()) {
      const pos = r.t.pos,
        w = r.id();
      switch (w) {
        case "class": {
          const n = r.id();
          r.expect("=");
          m.classes.set(n, setItems());
          break;
        }
        case "set": {
          const n = r.id();
          r.expect("=");
          m.sets.set(n, setItems());
          break;
        }
        case "flags":
          m.flags.push(...names());
          break;
        case "state":
          m.state.push(...names());
          break;
        case "tokens":
          m.tokens.push(...names());
          break;
        case "nodes":
          m.nodes.push(...names());
          break;
        case "foreign": {
          const n = r.id(),
            consumes = r.eat("consumes") ? setItems() : undefined,
            makes = r.eat("makes");
          if (makes) r.id();
          m.foreign.set(n, { consumes, names: makes });
          break;
        }
        case "start":
          m.start = r.id();
          break;
        case "const": {
          const n = r.id();
          r.expect("=");
          m.consts.set(n, r.toks[r.i++].value!);
          break;
        }
        case "words": {
          m.wordToken = r.id();
          m.tokens.push(m.wordToken);
          r.expect("{");
          for (r.skipNl(); !r.eat("}"); r.skipNl()) {
            const text = r.id(),
              t = r.id();
            m.words.push([text, t]);
            m.tokens.push(t);
          }
          break;
        }
        case "table": {
          const n = r.id(),
            rows: [string, number][] = [];
          r.expect("{");
          for (r.skipNl(); !r.eat("}"); r.skipNl()) rows.push([r.id(), r.toks[r.i++].value!]);
          m.tables.set(n, rows);
          break;
        }
        case "trivia": {
          const t: Module["trivia"][0] = { cls: r.id() };
          if (r.eat("sets")) t.sets = r.id();
          if (r.eat("counts")) t.counts = [r.id(), r.toks[r.i++].value!];
          m.trivia.push(t);
          break;
        }
        case "fixed": {
          r.expect("{");
          for (r.skipNl(); !r.eat("}"); r.skipNl()) {
            const fpos = r.t.pos,
              text = r.toks[r.i++].text;
            if (r.eat("=>")) m.fixed.push({ text, body: block(), pos: fpos });
            else if (r.toks[r.i + 1].kind === "op" && r.toks[r.i + 1].text === "=>") {
              const then = [{ name: r.id() }];
              r.i++;
              m.fixed.push({ text, then, body: block(), pos: fpos });
            } else {
              const tok = r.id();
              m.fixed.push({ text, tok, unless: r.eat("unless") ? [{ name: r.id() }] : undefined, pos: fpos });
            }
          }
          break;
        }
        case "on": {
          const set = setItems();
          m.on.push({ set, body: block(), pos });
          break;
        }
        case "scan":
        case "rescan":
        case "rule":
          m.fns.push(fn(w));
          break;
        default:
          throw new CompileError(pos, `Unexpected "${w}"`);
      }
    }
  }
  return m;
}
