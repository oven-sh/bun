// What is proved before any code is generated, and why the generated code has no bounds checks:
//   1. the cursor never passes the end of the source (which has 64 zero bytes behind it),
//   2. every token but End has at least one byte, and every loop of the lexer advances,
//   3. `next` is never run at End, every loop of the grammar consumes a token, and no rule calls itself before it does,
//   4. every cycle of rules has a stack check (the compiler picks where),
//   5. the tape holds at most `perToken * bytes + extra` nodes (the compiler finds both numbers), so writing a node checks nothing,
//   6. a mark is one that `mark` made and that no `rewind` has passed, and a variable has a value where it is read.
// Trusted: the foreign functions keep what `foreign` declares about them.
import { CompileError, type Expr, type Fn, type Module, type Pos, type SetItem, type Stmt } from "./syntax.ts";

export const bit = (n: number) => 1n << BigInt(n);
export const range = (lo: number, hi: number) => (bit(hi + 1) - 1n) & ~(bit(lo) - 1n);
export const ALL_BYTES = range(0, 255);
export const members = (s: bigint) => {
  const out: number[] = [];
  for (let i = 0; s; i++, s >>= 1n) if (s & 1n) out.push(i);
  return out;
};

export class Names {
  tok = new Map<string, number>();
  allTokens: bigint;
  words: bigint;
  constructor(public m: Module) {
    m.tokens.forEach((t, i) => this.tok.set(t, i));
    this.allTokens = range(0, m.tokens.length - 1);
    this.words = range(this.tok.get(m.wordToken)!, m.tokens.length - 1);
  }
  bytes(items: SetItem[], pos: Pos): bigint {
    let s = 0n;
    for (const it of items) {
      if ("lo" in it) s |= range(it.lo, it.hi);
      else if (this.m.classes.has(it.name)) s |= this.bytes(this.m.classes.get(it.name)!, pos);
      else throw new CompileError(pos, `"${it.name}" is not a class of bytes`);
    }
    return s;
  }
  tokens(items: SetItem[], pos: Pos): bigint {
    let s = 0n;
    for (const it of items) {
      if ("lo" in it) throw new CompileError(pos, "Expected a token");
      if (it.to) s |= range(this.tok.get(it.name)!, this.tok.get(it.to)!);
      else if (this.m.sets.has(it.name)) s |= this.tokens(this.m.sets.get(it.name)!, pos);
      else if (this.tok.has(it.name)) s |= bit(this.tok.get(it.name)!);
      else throw new CompileError(pos, `"${it.name}" is not a token`);
    }
    return s;
  }
}

// `at[k]`: what the byte at the cursor + k can be. `inside`: it is in front of the end even if it is zero.
// `credit`: perToken * tokens - nodes since the rule was entered, at least. `marks`: those that can be used, oldest first.
type Fact = {
  moved: boolean;
  loopMoved: boolean;
  at: bigint[];
  inside: boolean;
  tok: bigint;
  env: Map<string, number>;
  credit: number;
  marks: string[];
  defined: Set<string>;
  named: boolean;
};
type State = Fact[];
const LOOKAHEAD = 5;
const key = (f: Fact) => `${f.moved}${f.loopMoved}`;
const inSameOrder = (a: string[], b: string[]) => {
  const n = a.findIndex((it, i) => it !== b[i]);
  return n < 0 ? a : a.slice(0, n);
};
function join(...states: State[]): State {
  const by = new Map<string, Fact>();
  for (const f of states.flat()) {
    const o = by.get(key(f));
    by.set(
      key(f),
      !o
        ? f
        : {
            moved: f.moved,
            loopMoved: f.loopMoved,
            at: f.at.map((s, i) => s | o.at[i]),
            tok: f.tok | o.tok,
            inside: (f.inside || !(f.at[0] & 1n)) && (o.inside || !(o.at[0] & 1n)),
            env: new Map([...f.env].filter(([k, v]) => o.env.get(k) === v)),
            credit: Math.min(f.credit, o.credit),
            named: f.named && o.named,
            defined: f.defined.intersection(o.defined),
            marks: inSameOrder(
              f.marks.filter(it => o.marks.includes(it)),
              o.marks.filter(it => f.marks.includes(it)),
            ),
          },
    );
  }
  return [...by.values()];
}
const show = (s: State) =>
  s
    .map(
      f =>
        `${key(f)}|${f.at.join()}|${f.inside}|${f.tok}|${[...f.env]}|${f.credit}|${f.marks}|${[...f.defined].sort()}|${f.named}`,
    )
    .sort()
    .join(";");
const unknownBytes = () => Array(LOOKAHEAD).fill(ALL_BYTES);

export type Proof = { stackChecks: Set<string>; obligations: number; perToken: number; extra: number };
class Unbounded extends CompileError {}
export const walk = (x: any, visit: (e: any) => void) => {
  if (x && typeof x === "object") {
    if (x.k) visit(x);
    for (const v of Object.values(x)) walk(v, visit);
  }
};
export function terminals(m: Module) {
  const found = new Set<string>();
  for (let size = -1; size < found.size;) {
    size = found.size;
    for (const f of m.fns)
      if (f.kind === "scan")
        walk(f.body, e => {
          if (/^(token|word|done|again)$/.test(e.k) || (e.k === "call" && found.has(e.name))) found.add(f.name);
        });
  }
  return found;
}

/** `errors`: collects what is wrong instead of stopping at it. Only the mutation test wants that. */
export function prove(m: Module, names: Names, errors?: CompileError[]): Proof {
  for (let perToken = 1; ; perToken++) {
    const before = errors?.length ?? 0;
    try {
      return proveWith(m, names, perToken, errors, perToken === 4);
    } catch (e) {
      if (!(e instanceof Unbounded) || perToken === 4) throw e;
      if (errors) errors.length = before;
    }
  }
}
function proveWith(
  m: Module,
  names: Names,
  perToken: number,
  errors: CompileError[] | undefined,
  last: boolean,
): Proof {
  const fns = new Map(m.fns.map(f => [f.name, f]));
  const END = bit(names.tok.get("End")!);
  const consumes = new Map(m.fns.map(f => [f.name, true]));
  const staysPut = new Set(
    m.fns.filter(f => !/"k":"(next|expect|eat|rescan|call)"/.test(JSON.stringify(f.body))).map(f => f.name),
  );
  const tokenParams = new Map<string, bigint>();
  const early = new Map<string, Set<string>>(),
    calls = new Map<string, Set<string>>();
  const produced = new Map<string, bigint>();
  let obligations = 0,
    current: Fn | null = null,
    reports = true;
  const need = (ok: boolean, pos: Pos, message: string, note?: string) => {
    if (!reports) return;
    obligations++;
    if (ok) return;
    if (!errors) throw new CompileError(pos, message, note);
    errors.push(new CompileError(pos, message, note));
  };
  const FLOOR = -40,
    net = new Map(m.fns.map(f => [f.name, 1000])),
    low = new Map(m.fns.map(f => [f.name, 0])),
    markParam = new Map<string, number>(),
    rewinds = new Set<string>(),
    terminal = terminals(m);
  const unbounded = (pos: Pos) => {
    const e = new Unbounded(pos, `This can write more than ${perToken} nodes for a token, again and again`);
    if (!errors || !last) throw e;
    if (!errors.some(it => it instanceof Unbounded)) errors.push(e);
  };
  const spend = (s: State, amount: number, depth: number, pos: Pos) =>
    s.map(f => {
      if (f.credit + depth < FLOOR) unbounded(pos);
      low.set(current!.name, Math.max(FLOOR, Math.min(low.get(current!.name)!, f.credit + depth)));
      return { ...f, credit: Math.max(FLOOR, Math.min(1000, f.credit + amount)) };
    });
  const emit = (s: State, pos: Pos) => {
    need(current?.kind === "rule" && scope === current.name, pos, "Only a rule writes nodes");
    return current ? spend(s, -1, -1, pos) : s;
  };
  let scope = "";
  const local = (n: string) => `${scope}.${n}`,
    useMark = (n: string, s: State, pos: Pos) =>
      need(
        s.every(f => f.marks.includes(n)),
        pos,
        `"${n}" is not a mark that can be used here`,
      );
  const rewound = (n: string, s: State) => {
    if (current!.params[markParam.get(current!.name)!] === n) rewinds.add(current!.name);
    return s.map(f => ({ ...f, marks: f.marks.slice(0, f.marks.indexOf(n) + 1) }));
  };
  const builtIn = new Set([
    "here",
    "end",
    "token",
    "length",
    "regex_here",
    "at_end",
    ...m.consts.keys(),
    ...m.tokens,
    ...m.state,
    ...m.flags,
  ]);
  const consumed = (f: Fact) => moved(f, { tok: names.allTokens, credit: Math.min(1000, f.credit + perToken) });
  type Flow = { breaks: State[]; continues: State[]; returns: State[] };

  const moved = (f: Fact, more: Partial<Fact>): Fact => ({ ...f, moved: true, loopMoved: true, ...more });
  const narrowByte = (s: State, off: number, set: bigint) =>
    s.flatMap(f => {
      const n = f.at[off] & set;
      return n ? [{ ...f, at: f.at.with(off, n) }] : [];
    });
  const narrowTok = (s: State, set: bigint) => s.flatMap(f => (f.tok & set ? [{ ...f, tok: f.tok & set }] : []));
  const tokensOf = (name: string) =>
    names.tok.has(name) ? bit(names.tok.get(name)!) : tokenParams.get(`${current!.name}.${name}`);

  function call(e: Extract<Expr, { k: "call" }>, s: State): State {
    const f = fns.get(e.name);
    if (!f) throw new CompileError(e.pos, `"${e.name}" is not defined`);
    if (f.params.length !== e.args.length)
      throw new CompileError(e.pos, `"${e.name}" takes ${f.params.length} arguments`);
    e.args.forEach((a, i) => {
      if (markParam.get(f.name) !== i) s = value(a, s);
      else if (a.k !== "name" || a.name !== "mark") useMark(a.k === "name" ? a.name : "", s, a.pos);
    });
    need(
      (f.kind === "rule") === (current?.kind === "rule") && f.kind !== "rescan",
      e.pos,
      `"${e.name}" cannot be called from here`,
    );
    if (f.kind !== "rule") {
      const outer = scope;
      scope = f.name;
      const after = whole(
        f,
        s.map(it => ({ ...it, env: new Map(), defined: it.defined.union(new Set(f.params.map(local))) })),
      );
      scope = outer;
      need(!terminal.has(f.name) || !after.length, f.pos, "This scan ends in a token on some paths only");
      return after.map(it => ({ ...it, env: new Map() }));
    }
    const passed = e.args[markParam.get(f.name)!];
    if (rewinds.has(f.name) && passed.k === "name" && passed.name !== "mark") s = rewound(passed.name, s);
    s = spend(s, net.get(f.name)!, low.get(f.name)!, e.pos);
    calls.get(current!.name)!.add(f.name);
    if (s.some(it => !it.moved)) early.get(current!.name)!.add(f.name);
    if (staysPut.has(f.name)) return s;
    return join(
      s.map(it => (consumes.get(f.name) ? moved(it, { tok: names.allTokens }) : { ...it, tok: names.allTokens })),
    );
  }
  function whole(f: Fn, s: State): State {
    const flow = noFlow(),
      end = block(f.body, s, flow),
      kinds = new Set<boolean>();
    walk(f.body, e => {
      if (e.k === "return") kinds.add(!!e.e);
    });
    need(!kinds.has(true) || (!kinds.has(false) && !end.length), f.pos, "This returns a value on some paths only");
    need(!flow.breaks.length && !flow.continues.length, f.pos, "break or continue outside of a loop");
    return join(end, ...flow.returns);
  }
  function foreign(e: Extract<Expr, { k: "foreign" }>, s: State): [State, State] {
    const it = m.foreign.get(e.name);
    need(!!it, e.pos, `"${e.name}" is not declared`);
    if (!it?.consumes) return [s, s];
    const from = names.bytes(it.consumes, e.pos),
      after = s.map(f => ({
        ...(f.at[0] & ~from ? f : moved(f, {})),
        at: unknownBytes(),
        inside: false,
        named: f.named || it.names,
      }));
    return [after, it.names ? after : s];
  }
  function value(e: Expr, s: State): State {
    switch (e.k) {
      case "name":
        need(
          builtIn.has(e.name) || s.every(f => f.defined.has(local(e.name)) && !f.marks.includes(e.name)),
          e.pos,
          `"${e.name}" has no value here`,
        );
        return s;
      case "only":
        useMark(e.since, s, e.pos);
        return s;
      case "call":
        return call(e, s);
      case "byte":
        need(e.off < LOOKAHEAD, e.pos, "Lookahead is too long");
        return s;
      case "foreign":
        return join(...foreign(e, s));
      case "bin":
        if (!/^(&&|\|\||==|!=)$/.test(e.op)) return value(e.b, value(e.a, s));
        break;
      case "num":
      case "table":
        return s;
    }
    return join(...cond(e, s));
  }
  function cond(e: Expr, s: State): [State, State] {
    if (e.k === "not") {
      const [a, b] = cond(e.a, s);
      return [b, a];
    }
    if (e.k === "bin" && e.op === "&&") {
      const [a, b] = cond(e.a, s),
        [c, d] = cond(e.b, a);
      return [c, join(b, d)];
    }
    if (e.k === "bin" && e.op === "||") {
      const [a, b] = cond(e.a, s),
        [c, d] = cond(e.b, b);
      return [join(a, c), d];
    }
    if (e.k === "eat") {
      const t = tokensOf(e.tok)!;
      need(!(t & END), e.pos, "End cannot be eaten");
      return [narrowTok(s, t).map(consumed), narrowTok(s, ~t)];
    }
    if (e.k === "in" && e.a.k === "byte") {
      const set = names.bytes(e.set, e.pos);
      return [narrowByte(s, e.a.off, set), narrowByte(s, e.a.off, ~set)];
    }
    if (e.k === "in") {
      const set = names.tokens(e.set, e.pos);
      return [narrowTok(s, set), narrowTok(s, ~set)];
    }
    if (e.k === "name" && e.name === "at_end") return [narrowByte(s, 0, 1n), s.map(f => ({ ...f, inside: true }))];
    if (e.k === "foreign") return foreign(e, s);
    if (e.k === "bin" && (e.op === "==" || e.op === "!=")) {
      s = value(e.b, value(e.a, s));
      let yes = s,
        no = s;
      if (e.a.k === "byte" && e.b.k === "num") {
        yes = narrowByte(s, e.a.off, bit(e.b.v));
        no = narrowByte(s, e.a.off, ~bit(e.b.v));
      } else if (e.a.k === "name" && e.a.name === "token" && e.b.k === "name") {
        const t = tokensOf(e.b.name)!;
        yes = narrowTok(s, t);
        no = members(t).length === 1 ? narrowTok(s, ~t) : s;
      } else if (e.a.k === "name" && e.b.k === "num") {
        const { name } = e.a,
          { v } = e.b;
        yes = s.filter(f => (f.env.get(name) ?? v) === v);
        no = s.filter(f => f.env.get(name) !== v);
      }
      return e.op === "==" ? [yes, no] : [no, yes];
    }
    s = value(e, s);
    return [s, s];
  }
  function block(body: Stmt[], s: State, flow: Flow): State {
    for (const it of body) s = stmt(it, s, flow);
    return s;
  }
  function stmt(n: Stmt, s: State, flow: Flow): State {
    if (!s.length) return s;
    switch (n.k) {
      case "let":
      case "assign": {
        const marks = n.e.k === "name" && n.e.name === "mark";
        if (!marks) s = value(n.e, s);
        if (m.state.includes(n.name)) {
          need(!marks, n.pos, "A mark cannot be kept in state");
          return s;
        }
        need(
          !builtIn.has(n.name) &&
            !(
              current?.params.includes(n.name) &&
              (marks ||
                standsForToken.has(`${current.name}.${n.name}`) ||
                current.params[markParam.get(current.name)!] === n.name)
            ),
          n.pos,
          `"${n.name}" cannot be assigned`,
        );
        return s.map(f => {
          const env = new Map(f.env),
            defined = new Set(f.defined);
          n.e.k === "num" ? env.set(n.name, n.e.v) : env.delete(n.name);
          marks ? defined.delete(local(n.name)) : defined.add(local(n.name));
          return { ...f, env, defined, marks: [...f.marks.filter(it => it !== n.name), ...(marks ? [n.name] : [])] };
        });
      }
      case "expr":
        return value(n.e, s);
      case "number":
        return value(n.e, s);
      case "if": {
        const [a, b] = cond(n.c, s);
        return join(block(n.a, a, flow), block(n.b, b, flow));
      }
      case "loop": {
        const outer = s.every(f => f.loopMoved),
          reported = reports;
        let head = s,
          exits: State = [];
        for (let final = false; ;) {
          reports = final && reported;
          const inner: Flow = { breaks: [], continues: [], returns: final ? flow.returns : [] };
          const entered = join(head.map(f => ({ ...f, loopMoved: false })));
          const [go, stop] = n.c ? cond(n.c, entered) : [entered, []];
          const back = join(block(n.body, go, inner), ...inner.continues);
          need(
            back.every(f => f.loopMoved),
            n.pos,
            "This loop can repeat without consuming anything",
          );
          exits = join(stop, ...inner.breaks);
          if (final) break;
          const again = join(
            entered,
            back.map(f => ({ ...f, loopMoved: false })),
          );
          final = show(again) === show(entered);
          head = again;
        }
        reports = reported;
        // What moved in an earlier turn of this loop is forgotten, unless it shows as the first move.
        const startedUnmoved = s.every(f => !f.moved);
        return join(exits.map(f => ({ ...f, loopMoved: outer || f.loopMoved || (startedUnmoved && f.moved) })));
      }
      case "break":
        flow.breaks.push(s);
        return [];
      case "continue":
        flow.continues.push(s);
        return [];
      case "return":
        flow.returns.push(n.e ? value(n.e, s) : s);
        return [];
      case "fail":
        return [];
      case "match": {
        const on = n.on,
          out: State[] = [];
        let rest = on.k === "byte" ? ALL_BYTES : names.allTokens;
        for (const arm of n.arms) {
          const set = arm.set
            ? (on.k === "byte" ? names.bytes(arm.set, arm.pos) : names.tokens(arm.set, arm.pos)) & rest
            : rest;
          rest &= ~set;
          out.push(block(arm.body, on.k === "byte" ? narrowByte(s, on.off, set) : narrowTok(s, set), flow));
        }
        const missing = on.k === "byte" ? narrowByte(s, on.off, rest) : narrowTok(s, rest);
        need(!missing.length, n.pos, "This match does not cover every case");
        return join(...out);
      }
      case "advance":
        for (const f of s)
          for (let k = 0; k < n.n; k++)
            need(
              !(f.at[k] & 1n) || (k === 0 && f.inside),
              n.pos,
              `The byte at +${k} may be behind the end of the source`,
              "match it against a class without 0, or test at_end first",
            );
        return join(
          s.map(f => moved(f, { at: [...f.at.slice(n.n), ...unknownBytes()].slice(0, LOOKAHEAD), inside: false })),
        );
      case "skip": {
        const set = names.bytes(n.set, n.pos);
        need(!(set & 1n), n.pos, "A class with 0 would be skipped past the end of the source");
        return join(
          s.map(f => {
            const after = { at: unknownBytes().with(0, ALL_BYTES & ~set), inside: false };
            return f.at[0] & ~set ? { ...f, ...after } : moved(f, after);
          }),
        );
      }
      case "until":
        return join(s.map(f => ({ ...f, at: unknownBytes().with(0, names.bytes(n.set, n.pos) | 1n), inside: false })));
      case "token":
        need(
          s.every(f => f.moved),
          n.pos,
          "This token can be empty",
        );
        need(
          current?.kind !== "rule" && n.name !== "End" && names.tok.has(n.name),
          n.pos,
          "Not a token that can be made here",
        );
        if (current) produced.set(current.name, (produced.get(current.name) ?? 0n) | bit(names.tok.get(n.name)!));
        return [];
      case "word":
        need(s.every(f => f.moved) && !current, n.pos, "This token can be empty");
        return [];
      case "again":
        need(s.every(f => f.moved) && !current, n.pos, "The lexer can start over without having advanced");
        return [];
      case "done":
        need(s.every(f => f.moved && f.named) && !current, n.pos, "No foreign function has made a token here");
        return [];
      case "leaf":
        return emit(n.at ? value(n.at, s) : s, n.pos);
      case "node":
        useMark(n.from, s, n.pos);
        return emit(value(n.at, n.op ? value(n.op, s) : s), n.pos);
      case "patch":
        useMark(n.m, s, n.pos);
        return s;
      case "rewind":
        useMark(n.name, s, n.pos);
        return rewound(n.name, s);
      case "next":
        need(
          s.every(f => !(f.tok & END)),
          n.pos,
          "The token may be End, where next does not advance",
          "match the token first",
        );
        need(current?.kind === "rule", n.pos, "Only a rule consumes tokens");
        return join(s.map(consumed));
      case "expect": {
        const t = tokensOf(n.name);
        need(t !== undefined && !(t & END), n.pos, "End cannot be expected");
        return join(narrowTok(s, t!).map(consumed));
      }
      case "rescan":
        need(
          s.every(f => !(f.tok & END)),
          n.pos,
          "The token may be End, which has no first byte to scan behind",
        );
        return s.map(f => ({ ...f, tok: produced.get(n.name) ?? 0n })).filter(f => f.tok);
      default:
        return s;
    }
  }
  const start = (at: bigint[], didMove: boolean): State => [
    {
      moved: didMove,
      loopMoved: false,
      at,
      inside: false,
      tok: names.allTokens,
      env: new Map(),
      credit: 0,
      marks: [],
      defined: new Set(),
      named: false,
    },
  ];
  const noFlow = (): Flow => ({ breaks: [], continues: [], returns: [] });

  for (const t of m.trivia)
    need(
      !(names.bytes([{ name: t.cls }], { line: 0, col: 0 }) & 1n),
      { line: 0, col: 0 },
      `The trivia "${t.cls}" would be skipped past the end of the source`,
    );
  for (const arm of m.on)
    need(
      !block(arm.body, start(unknownBytes().with(0, names.bytes(arm.set!, arm.pos)), false), noFlow()).length,
      arm.pos,
      "This handler can end without a token",
    );
  for (const f of m.fixed)
    if (f.body) {
      const at = unknownBytes();
      [...f.text].forEach((c, i) => (at[i] = bit(c.charCodeAt(0))));
      if (f.then) at[f.text.length] = names.bytes(f.then, f.pos);
      need(!block(f.body, start(at, false), noFlow()).length, f.pos, "This handler can end without a token");
    }
  for (const f of m.fns)
    if (f.kind === "rescan") {
      current = f;
      scope = f.name;
      need(!whole(f, start(unknownBytes(), true)).length, f.pos, "This scan can end without a token");
    }

  walk(m.fns, e => {
    if (e.k === "call")
      e.args.forEach((a: Expr, i: number) => {
        const k = `${e.name}.${fns.get(e.name)?.params[i]}`;
        tokenParams.set(
          k,
          (tokenParams.get(k) ?? 0n) |
            (a.k === "name" && names.tok.has(a.name) ? bit(names.tok.get(a.name)!) : names.allTokens),
        );
      });
  });

  const rules = m.fns.filter(f => f.kind === "rule"),
    standsForToken = new Set<string>();
  for (const f of rules)
    walk(f.body, e => {
      if (e.k === "expect") standsForToken.add(`${f.name}.${e.name}`);
      if (e.k === "bin" && e.a.name === "token" && e.b.k === "name") standsForToken.add(`${f.name}.${e.b.name}`);
    });
  // A rule takes one mark at most: the parameter that it uses as one, or hands to a rule that does.
  for (let size = -1; size < markParam.size;) {
    size = markParam.size;
    for (const f of rules)
      walk(f.body, e => {
        const i = f.params.indexOf(
          e.k === "node"
            ? e.from
            : e.k === "patch"
              ? e.m
              : e.k === "rewind"
                ? e.name
                : e.k === "only"
                  ? e.since
                  : e.k === "call"
                    ? e.args[markParam.get(e.name)!]?.name
                    : "",
        );
        if (i >= 0 && !markParam.has(f.name)) markParam.set(f.name, i);
      });
  }
  for (let changed = true, final = false; changed || !final;) {
    final = !changed;
    changed = false;
    reports = final;
    for (const f of rules) {
      current = f;
      scope = f.name;
      early.set(f.name, new Set());
      calls.set(f.name, new Set());
      const mark = f.params[markParam.get(f.name)!],
        before = [low.get(f.name), rewinds.size].join();
      const after = whole(
        f,
        start(unknownBytes(), false).map(it => ({
          ...it,
          marks: mark ? [mark] : [],
          defined: new Set(f.params.filter(p => p !== mark).map(local)),
        })),
      );
      const always = after.every(it => it.moved),
        left = Math.min(net.get(f.name)!, ...after.map(it => it.credit));
      if (
        always !== consumes.get(f.name) ||
        left !== net.get(f.name) ||
        before !== [low.get(f.name), rewinds.size].join()
      ) {
        consumes.set(f.name, always);
        net.set(f.name, left);
        changed = true;
      }
    }
    if (final) break;
  }
  const cycle = (edges: Map<string, Set<string>>, cut: Set<string>): string[] | null => {
    const state = new Map<string, number>(),
      path: string[] = [];
    const visit = (n: string): string[] | null => {
      if (cut.has(n) || state.get(n) === 2) return null;
      if (state.get(n) === 1) return path.slice(path.indexOf(n));
      state.set(n, 1);
      path.push(n);
      for (const to of edges.get(n) ?? []) {
        const c = visit(to);
        if (c) return c;
      }
      path.pop();
      state.set(n, 2);
      return null;
    };
    for (const n of edges.keys()) {
      const c = visit(n);
      if (c) return c;
    }
    return null;
  };
  const left = cycle(early, new Set());
  need(
    !left,
    left ? fns.get(left[0])!.pos : { line: 0, col: 0 },
    `${left?.join(" -> ")} can recurse without consuming a token`,
  );
  const stackChecks = new Set<string>();
  const callers = (n: string) => [...calls.values()].filter(s => s.has(n)).length;
  for (let c; (c = cycle(calls, stackChecks));)
    stackChecks.add(c.toSorted((a, b) => callers(b) * calls.get(b)!.size - callers(a) * calls.get(a)!.size)[0]);
  // One more for a patch at the end of the tape.
  return { stackChecks, obligations, perToken, extra: 1 - Math.min(...low.values()) };
}
