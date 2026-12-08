// Syntax tree -> control flow graph. %cur %start %tok %flags %out are the machine state of a parser.
import { CompileError, type Expr, type Fn, type Module, type Stmt } from "./syntax.ts";
import { ALL_BYTES, bit, members, Names, type Proof, terminals } from "./prove.ts";

export type Val = string | number; // a variable, %state, %here / %end (offsets), @k (the byte at cur + k), or a constant
export type Instr =
  | { op: "mov"; d: string; a: Val }
  | { op: "add" | "sub" | "and" | "or" | "shl" | "shr" | "mul"; d: string; a: Val; b: Val }
  | { op: "lds"; d: string; name: string }
  | { op: "sts"; name: string; a: Val }
  | { op: "adds"; name: string; a: Val }
  | { op: "tbl"; d: string; name: string }
  | { op: "adv"; n: number }
  | { op: "scan"; set: bigint; until: boolean }
  | { op: "ws" | "sp1" | "word" | "stackcheck" | "resync" }
  | { op: "gap"; d: string }
  | { op: "reload"; d: string; slot: number }
  | { op: "spill"; a: string; slot: number }
  | { op: "emit"; kind: number; operator: Val | null; loc: Val; arg: Val }
  | { op: "patch"; m: string; kind: number }
  | { op: "ldk"; d: string; m: string }
  | { op: "oracle"; d: string }
  | { op: "call"; fn: string; args: Val[]; d: string | null; site: string }
  | { op: "lex"; entry: string; site: string }
  | { op: "foreign"; name: string; d: string | null }
  | { op: "number"; a: Val }
  | { op: "hist"; site: number; after: boolean };
export type CC = "eq" | "ne" | "lt" | "le" | "gt" | "ge" | "test";
export type Term =
  | { t: "jmp"; to: Block }
  | { t: "br"; cc: CC; a: Val; b: Val; yes: Block; no: Block }
  | { t: "brset"; v: Val; set: bigint; yes: Block; no: Block }
  | { t: "atend"; yes: Block; no: Block }
  | { t: "wordbr"; yes: Block; no: Block }
  | { t: "switch"; v: Val; targets: Block[] }
  | { t: "ret"; v: Val | null }
  | { t: "tail"; fn: string; args: Val[] }
  | { t: "fail"; msg: string };
export type Block = { id: number; ins: Instr[]; term: Term; group?: string; count?: number; edge?: Map<Block, number> };
export type Func = {
  name: string;
  kind: "lexer" | "scan" | "rescan" | "rule";
  params: string[];
  entry: Block;
  returns: boolean;
  terminal?: boolean;
  frame?: number;
};
export type Program = {
  m: Module;
  names: Names;
  proof: Proof;
  fns: Map<string, Func>;
  start: string;
  index: boolean;
  part: bigint;
  trivia: { all: bigint; eol: bigint; flag: number; counts: string; counted: number; blank: bigint };
};
export type LexerStyle = { ws: "byte" | "run" | "simd" | "index"; space: "none" | "branch" | "branchless" };

let nextId = 0;
export const resetIds = () => {
  nextId = 0;
};
export const newBlock = (term?: Term): Block => ({
  id: nextId++,
  ins: [],
  term: term ?? { t: "fail", msg: "unreachable" },
});
export function succs(b: Block): Block[] {
  const t = b.term;
  return t.t === "jmp"
    ? [t.to]
    : t.t === "switch"
      ? [...new Set(t.targets)]
      : "yes" in t
        ? t.yes === t.no
          ? [t.yes]
          : [t.yes, t.no]
        : [];
}
export function blocksOf(f: Func): Block[] {
  const seen = new Set<Block>(),
    stack = [f.entry];
  for (let b; (b = stack.pop());)
    if (!seen.has(b)) {
      seen.add(b);
      stack.push(...succs(b).reverse());
    }
  return [...seen];
}

export function lower(m: Module, names: Names, proof: Proof, style: LexerStyle, start: string): Program {
  const fns = new Map<string, Func>(),
    source = new Map(m.fns.map(f => [f.name, f]));
  const returnsValue = (body: any): boolean =>
    JSON.stringify(body, (_, v) => (typeof v === "bigint" ? "" : v)).includes('"k":"return","e":{');
  const terminal = terminals(m),
    isTerminal = (f: Fn) => terminal.has(f.name);
  const tok = (n: string) => names.tok.get(n)!;
  // With an index of the places where tokens can start, %flags is the end of the previous token, and a line break is looked for when somebody asks.
  const index = style.ws === "index",
    [, counted] = m.trivia;

  function body(name: string, again: Block | null) {
    let cur: Block | null = null,
      temps = 0,
      sites = 0;
    const loops: { head: Block; exit: Block }[] = [];
    const tmp = () => `${name}.t${temps++}`,
      local = (n: string) => `${name}.${n}`;
    const emit = (i: Instr) => cur!.ins.push(i);
    const end = (t: Term) => {
      cur!.term = t;
      cur = null;
    };
    const fail = (msg: string) => newBlock({ t: "fail", msg });

    function value(e: Expr, into?: string): Val {
      switch (e.k) {
        case "num":
          return e.v;
        case "byte": {
          const d = into ?? tmp();
          emit({ op: "mov", d, a: `@${e.off}` });
          return d;
        }
        case "table": {
          const d = into ?? tmp();
          emit({ op: "tbl", d, name: e.name });
          return d;
        }
        case "foreign": {
          const d = into ?? tmp();
          emit({ op: "foreign", name: e.name, d });
          return d;
        }
        case "name": {
          const n = e.name;
          if (m.consts.has(n)) return m.consts.get(n)!;
          if (names.tok.has(n)) return tok(n);
          const pinned = ({ mark: "%out", here: "%here", end: "%end", token: "%tok" } as Record<string, string>)[n];
          if (pinned) {
            const d = into ?? tmp();
            emit({ op: "mov", d, a: pinned });
            return d;
          }
          if (n === "length") {
            const d = into ?? tmp();
            emit({ op: "sub", d, a: "%end", b: "%here" });
            return d;
          }
          if (n === "regex_here") {
            const d = into ?? tmp();
            emit({ op: "oracle", d });
            return d;
          }
          if (m.state.includes(n)) {
            const d = into ?? tmp();
            emit({ op: "lds", d, name: n });
            return d;
          }
          if (index && n === counted.sets) {
            const d = into ?? tmp();
            emit({ op: "gap", d });
            return d;
          }
          if (m.flags.includes(n)) {
            const d = into ?? tmp();
            emit({ op: "and", d, a: "%flags", b: 1 << m.flags.indexOf(n) });
            return d;
          }
          return local(n);
        }
        case "call": {
          const f = source.get(e.name)!,
            args = e.args.map(a => value(a));
          if (isTerminal(f)) {
            end({ t: "tail", fn: f.name, args });
            return 0;
          }
          const d = returnsValue(f.body) ? (into ?? tmp()) : null;
          emit({ op: "call", fn: f.name, args, d, site: `${name}>${f.name}#${sites++}` });
          return d ?? 0;
        }
        case "bin": {
          const op = ({ "+": "add", "-": "sub", "&": "and", "|": "or", "<<": "shl", ">>": "shr", "*": "mul" } as const)[
            e.op as "+"
          ];
          if (!op) break;
          const a = value(e.a),
            b = value(e.b);
          if (typeof a === "number" && typeof b === "number")
            return op === "add" ? a + b : op === "sub" ? a - b : op === "or" ? a | b : a * b;
          const d = into !== undefined && into !== b ? into : tmp();
          emit({ op, d, a, b });
          return d;
        }
      }
      const join = newBlock();
      cond(e, join, join);
      cur = join;
      return 0;
    }
    function cond(e: Expr, yes: Block, no: Block) {
      if (e.k === "not") return cond(e.a, no, yes);
      if (e.k === "bin" && (e.op === "&&" || e.op === "||")) {
        const mid = newBlock();
        e.op === "&&" ? cond(e.a, mid, no) : cond(e.a, yes, mid);
        cur = mid;
        return cond(e.b, yes, no);
      }
      if (e.k === "eat") {
        const go = newBlock();
        end({ t: "br", cc: "eq", a: "%tok", b: tok(e.tok), yes: go, no });
        cur = go;
        next();
        return end({ t: "jmp", to: yes });
      }
      if (e.k === "in")
        return end(
          e.a.k === "byte"
            ? { t: "brset", v: `@${e.a.off}`, set: names.bytes(e.set, e.pos), yes, no }
            : { t: "brset", v: "%tok", set: names.tokens(e.set, e.pos), yes, no },
        );
      if (e.k === "name" && e.name === "at_end") return end({ t: "atend", yes, no });
      if (e.k === "name" && m.flags.includes(e.name) && !index)
        return end({ t: "br", cc: "test", a: "%flags", b: 1 << m.flags.indexOf(e.name), yes, no });
      if (e.k === "only") {
        const after = tmp(),
          kind = tmp(),
          mid = newBlock();
        emit({ op: "add", d: after, a: local(e.since), b: 12 });
        end({ t: "br", cc: "eq", a: after, b: "%out", yes: mid, no });
        cur = mid;
        emit({ op: "ldk", d: kind, m: local(e.since) });
        return end({ t: "br", cc: "eq", a: kind, b: m.nodes.indexOf(e.kind), yes, no });
      }
      if (e.k === "bin") {
        const cc = ({ "==": "eq", "!=": "ne", "<": "lt", "<=": "le", ">": "gt", ">=": "ge", "&": "test" } as const)[
          e.op as "=="
        ];
        const operand = (x: Expr): Val =>
          x.k === "byte" ? `@${x.off}` : x.k === "name" && x.name === "token" ? "%tok" : value(x);
        if (cc) {
          const a = operand(e.a),
            b = operand(e.b);
          return end({ t: "br", cc, a, b, yes, no });
        }
      }
      end({ t: "br", cc: "ne", a: value(e), b: 0, yes, no });
    }
    const resync = () => {
      if (index) emit({ op: "resync" });
    };
    const next = () => emit({ op: "lex", entry: "lex", site: `${name}#${sites++}` });
    function block(list: Stmt[]) {
      for (const s of list) if (cur) stmt(s);
    }
    function stmt(s: Stmt) {
      switch (s.k) {
        case "let":
        case "assign": {
          if (m.state.includes(s.name)) {
            if (s.k === "let") throw new CompileError(s.pos, `"${s.name}" is already state`);
            const e = s.e;
            if (index && s.name === counted.counts![0]) return;
            if (e.k === "bin" && e.op === "+" && e.a.k === "name" && e.a.name === s.name)
              return emit({ op: "adds", name: s.name, a: value(e.b) });
            return emit({ op: "sts", name: s.name, a: value(e) });
          }
          const d = local(s.name),
            v = value(s.e, d);
          if (v !== d) emit({ op: "mov", d, a: v });
          return;
        }
        case "expr":
          if (s.e.k === "foreign") emit({ op: "foreign", name: s.e.name, d: null });
          else value(s.e);
          return;
        case "if": {
          const a = newBlock(),
            b = newBlock(),
            join = newBlock();
          cond(s.c, a, b);
          for (const [at, list] of [
            [a, s.a],
            [b, s.b],
          ] as const) {
            cur = at;
            block(list);
            if (cur) end({ t: "jmp", to: join });
          }
          cur = join;
          return;
        }
        case "loop": {
          const head = newBlock(),
            exit = newBlock();
          end({ t: "jmp", to: head });
          cur = head;
          if (s.c) {
            const go = newBlock();
            cond(s.c, go, exit);
            cur = go;
          }
          loops.push({ head, exit });
          block(s.body);
          loops.pop();
          if (cur) end({ t: "jmp", to: head });
          cur = exit;
          return;
        }
        case "break":
          return end({ t: "jmp", to: loops.at(-1)!.exit });
        case "continue":
          return end({ t: "jmp", to: loops.at(-1)!.head });
        case "return": {
          const v = s.e ? value(s.e) : null;
          return end({ t: "ret", v });
        }
        case "fail":
          return end({ t: "fail", msg: s.msg });
        case "match": {
          const on = s.on,
            isByte = on.k === "byte",
            join = newBlock(),
            from = cur!;
          let rest = isByte ? ALL_BYTES : names.allTokens;
          const targets: Block[] = Array(isByte ? 256 : m.tokens.length).fill(fail("unreachable"));
          for (const arm of s.arms) {
            const set = arm.set
              ? (isByte ? names.bytes(arm.set, arm.pos) : names.tokens(arm.set, arm.pos)) & rest
              : rest;
            rest &= ~set;
            cur = newBlock();
            for (const v of members(set)) targets[v] = cur;
            block(arm.body);
            if (cur) end({ t: "jmp", to: join });
          }
          from.term = { t: "switch", v: isByte ? `@${on.off}` : "%tok", targets };
          cur = join;
          return;
        }
        case "next":
          return next();
        case "expect": {
          const go = newBlock();
          end({
            t: "br",
            cc: "eq",
            a: "%tok",
            b: names.tok.get(s.name) ?? local(s.name),
            yes: go,
            no: fail(`Expected ${s.name}`),
          });
          cur = go;
          return next();
        }
        case "rescan":
          return emit({ op: "lex", entry: s.name, site: `${name}#${sites++}` });
        case "rewind":
          return emit({ op: "mov", d: "%out", a: local(s.name) });
        case "patch":
          return emit({ op: "patch", m: local(s.m), kind: m.nodes.indexOf(s.kind) });
        case "leaf":
        case "node": {
          const kind = m.nodes.indexOf(s.kind);
          if (kind < 0) throw new CompileError(s.pos, `"${s.kind}" is not a node`);
          if (s.k === "leaf")
            return emit({ op: "emit", kind, operator: null, loc: s.at ? value(s.at) : "%here", arg: "%end" });
          return emit({ op: "emit", kind, operator: s.op && value(s.op), loc: value(s.at), arg: local(s.from) });
        }
        case "advance":
          return emit({ op: "adv", n: s.n });
        case "skip":
          return emit({ op: "scan", set: names.bytes(s.set, s.pos), until: false });
        case "until":
          return emit({ op: "scan", set: names.bytes(s.set, s.pos) | 1n, until: true });
        case "setflag":
          if (index) {
            if (s.name !== counted.sets) emit({ op: "sts", name: s.name, a: "%start" });
            return;
          }
          return emit({ op: "or", d: "%flags", a: "%flags", b: 1 << m.flags.indexOf(s.name) });
        case "number":
          return emit({ op: "number", a: value(s.e) });
        case "token":
          resync();
          emit({ op: "mov", d: "%tok", a: tok(s.name) });
          return end({ t: "ret", v: null });
        case "word":
          emit({ op: "word" });
          return end({ t: "ret", v: null });
        case "done":
          resync();
          return end({ t: "ret", v: null });
        case "again":
          resync();
          return end({ t: "jmp", to: again! });
      }
    }
    return (list: Stmt[], at = newBlock()) => {
      cur = at;
      block(list);
      if (cur) end({ t: "ret", v: null });
      return at;
    };
  }

  for (const f of m.fns) {
    const entry = newBlock();
    if (proof.stackChecks.has(f.name)) entry.ins.push({ op: "stackcheck" });
    if (f.kind === "rescan") entry.ins.push({ op: "add", d: "%cur", a: "%start", b: 1 });
    body(f.name, null)(f.body, entry);
    fns.set(f.name, {
      name: f.name,
      kind: f.kind,
      params: f.params.map(p => `${f.name}.${p}`),
      entry,
      returns: returnsValue(f.body),
      terminal: isTerminal(f),
    });
  }

  const [blank, eol] = m.trivia,
    at0 = { line: 0, col: 0 };
  const trivia = {
    blank: names.bytes([{ name: blank.cls }], at0),
    eol: names.bytes([{ name: eol.cls }], at0),
    all: 0n,
    flag: 1 << m.flags.indexOf(eol.sets!),
    counts: eol.counts![0],
    counted: eol.counts![1],
  };
  trivia.all = trivia.blank | trivia.eol;
  const entry = newBlock(),
    again = newBlock(),
    handler = body("lex", again);
  const targets: Block[] = Array(256).fill(
    Object.assign(newBlock({ t: "fail", msg: "Unexpected character" }), { group: "invalid" }),
  );
  const on = (set: bigint, b: Block, group: string) => {
    b.group = group;
    for (const v of members(set)) targets[v] = b;
  };
  const dispatch = newBlock({ t: "switch", v: "@0", targets });
  dispatch.ins.push({ op: "mov", d: "%start", a: "%cur" });
  again.term = { t: "jmp", to: dispatch };
  if (style.ws === "simd" || index) again.ins.push({ op: "ws" });
  lexPrologue(entry, style, newBlock({ t: "tail", fn: "lex_dispatch", args: [] }));

  const atEnd = newBlock({ t: "ret", v: null });
  atEnd.ins.push({ op: "mov", d: "%tok", a: tok("End") });
  on(1n, newBlock({ t: "atend", yes: atEnd, no: targets[1] }), "end");
  const onBlank = newBlock({ t: "jmp", to: again });
  onBlank.ins.push({ op: "adv", n: 1 });
  on(trivia.blank, onBlank, "blank");
  for (const c of members(trivia.eol)) {
    const b = newBlock({ t: "jmp", to: again });
    b.ins.push({ op: "or", d: "%flags", a: "%flags", b: trivia.flag }, { op: "adv", n: 1 });
    if (c === trivia.counted) b.ins.push({ op: "adds", name: trivia.counts, a: 1 });
    if (style.ws !== "byte") b.ins.push({ op: "scan", set: trivia.blank, until: false });
    on(bit(c), b, `eol${c}`);
  }
  m.on.forEach((arm, i) => on(names.bytes(arm.set!, arm.pos), handler(arm.body), `on${i}`));

  // The longest match. `fallback` accepts the longest text that matched on the way here.
  function trie(prefix: string, fallback: () => Block): Block {
    const here = m.fixed.filter(f => f.text === prefix),
      plain = here.find(f => !f.then);
    const accept = (): Block => {
      if (!plain) return fallback();
      if (plain.body) return handler(plain.body);
      const b = newBlock({ t: "ret", v: null });
      b.ins.push({ op: "adv", n: prefix.length }, { op: "mov", d: "%tok", a: tok(plain.tok!) });
      if (index && prefix.length > 1) b.ins.push({ op: "resync" });
      return plain.unless
        ? newBlock({
            t: "brset",
            v: `@${prefix.length}`,
            set: names.bytes(plain.unless, plain.pos),
            yes: fallback(),
            no: b,
          })
        : b;
    };
    const longer = [
      ...new Set(
        m.fixed.filter(f => f.text.length > prefix.length && f.text.startsWith(prefix)).map(f => f.text[prefix.length]),
      ),
    ];
    const then = here.filter(f => f.then);
    if (!longer.length && !then.length) return accept();
    const t: Block[] = Array(256).fill(accept());
    for (const c of longer) t[c.charCodeAt(0)] = trie(prefix + c, accept);
    for (const f of then) {
      const b = handler(f.body!);
      for (const v of members(names.bytes(f.then!, f.pos))) t[v] = b;
    }
    return newBlock({ t: "switch", v: `@${prefix.length}`, targets: t });
  }
  for (const c of new Set(m.fixed.map(f => f.text[0])))
    on(
      bit(c.charCodeAt(0)),
      trie(c, () => targets[1]),
      `fixed${c.charCodeAt(0)}`,
    );
  fns.set("lex", { name: "lex", kind: "lexer", params: [], entry, returns: false });
  fns.set("lex_dispatch", { name: "lex_dispatch", kind: "lexer", params: [], entry: dispatch, returns: false });
  if (index) m.state.push(...m.flags);
  return { m, names, proof, fns, start, trivia, index, part: names.bytes([{ name: "part" }], at0) };
}

export function lexPrologue(entry: Block, style: LexerStyle, then: Block) {
  entry.ins.push({ op: "mov", d: "%flags", a: style.ws === "index" ? "%cur" : 0 });
  if (style.ws === "simd" || style.ws === "index") then.ins.unshift({ op: "ws" });
  if (style.space === "branchless") entry.ins.push({ op: "sp1" });
  entry.term = { t: "jmp", to: then };
  if (style.space === "branch") {
    const skip = newBlock({ t: "jmp", to: then });
    skip.ins.push({ op: "adv", n: 1 });
    entry.term = { t: "br", cc: "eq", a: "@0", b: 32, yes: skip, no: then };
  }
}
