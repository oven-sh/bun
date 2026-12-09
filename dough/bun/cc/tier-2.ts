// Made by tools/from-rust/cc.sh.
import { bitOf, i64, int, u64 } from "dough";
import { Ref, append, filled, truncate } from "../rust/core.ts";
import { allFrom, appendPart, drain, lastPositionFrom, positionFrom } from "../rust/lists.ts";
import { Backend } from "./own/host.ts";
import { ADD, ASM, ATOMIC, CALL, CALL_DIRECT, CMP, CMPXCHG, CODE, COPY } from "./constants.ts";
import {
  FENCE,
  FN_HOT,
  FN_INLINE,
  FN_INLINED,
  FN_LABELADDR,
  FN_NOINLINE,
  FN_NO_TIER,
  FN_STRICT,
  FN_TOO_DEEP,
  FN_TRY,
  FRAMEADDR,
  GADDR,
  G_DEFINED,
  G_FUNC,
  G_NAMED,
  G_OPTIMIZED,
  G_STRICT,
  HAS_CODE,
  I64,
  INSN,
  IR_COMMA,
  IR_OPAQUE,
} from "./constants-2.ts";
import {
  MOST_LOOPS_IN_LOOPS,
  MOST_NODES_OF_WORK,
  MOST_NODES_OPTIMIZED,
  MOST_NODES_THAT_WAIT,
  NOT_FOR_BACKEND,
  POSTSET,
  RMW,
  SELECT,
  SETVAR,
  SF_HOT,
  SF_INLINE,
  SF_NOINLINE,
  SLOTS,
  SPSAVE,
  STORE,
} from "./constants-3.ts";
import { S_BRF, S_BRT, S_EVAL, S_IJMP, S_JMP, S_LABEL, S_NOP, S_RET2, S_SCOPE, THROUGH_WORD, TRAP } from "./constants-4.ts";
import { Job, Node } from "./records-4.ts";
import { Stmt, TierFunction } from "./records-6.ts";
import { Tu } from "./records-7.ts";
import { BYTES_MEMCPY, BYTES_MEMSET } from "./literals.ts";
import { MOST_NODES_OF_CALLEES, TUNING_WHEN_IT_RUNS_ELSEWHERE, TUNING_WHEN_OPTIMIZING } from "./tables-3.ts";
import { beginBody, label } from "./stmt.ts";
import { functionBody } from "./stmt-3.ts";
import { beginLate, compileLate, endLate } from "./stmt-4.ts";
import { leadsToNeighbours } from "./object-sets.ts";
import { uVecAddU32 } from "./util.ts";
import { irResolve, nodeImm } from "./ir.ts";
import { globalGenerate, globalPlaceOf, tuningStartOfCounterFor } from "./program.ts";
import { objectStateMayDefineMore } from "./object.ts";
import { realign } from "./sroa-2.ts";
import { split } from "./sroa-3.ts";
import { gaddr, load } from "./expr.ts";
import { gsymOf } from "./decl-3.ts";
import { aimAddress, aimCall, enterAt, jobFunction, putAddressIntoSlot, tierStateHasWork } from "./tier.ts";
import { goOnWithCodeAt, linkGlobal } from "./link.ts";
import { aliased, bump, defines, linkPointer, publish, searchFor, want, wantForOptimizer } from "./link-2.ts";
import { checkLinking, compileWhatIsUsed, finishLinking } from "./link-3.ts";
import { turnInto } from "./unit.ts";

/** There the loops around it come by as well, so that it remains a loop of its own. */
export function labelAheadOfLoop(tu: Tu, at: u32): u32 {
  const head = tu.ir.stmts[at];
  const ahead = label(tu);
  const new_: Gc<Stmt[]> = [];
  const all: Gc<Stmt[]> = tu.ir.stmts.slice();
  let from: u32 = at;
  for (let i = 0; i < all.length; i++) {
    for (;;) {
      const x2 = all[i].op;
      if (!((x2 === S_JMP || x2 === S_BRT || x2 === S_BRF) && tu.ir.alias[all[i].b] !== 0)) break;
      all[i] = all[i].withB(tu.ir.alias[all[i].b]);
    }
  }
  if (head.b !== 0) {
    const first: usize | null = positionFrom(0, all.length, i => {
      const s = all[i];
      return s.op === S_LABEL && s.a === head.b;
    });
    const last: usize | null = lastPositionFrom(0, all.length, i => {
      const s = all[i];
      return (s.op === S_BRT || s.op === S_BRF) && s.b === head.a;
    });
    if (!(first !== null && last !== null)) return head.a;
    const jump = all[at - 1];
    const isPlain = (s: Stmt): boolean => {
      switch (s.op) {
        case S_NOP:
        case S_SCOPE:
        case S_LABEL:
        case S_JMP:
        case S_BRT:
        case S_BRF:
        case S_EVAL: {
          return true;
        }
        default: {
          return false;
        }
      }
    };
    let holds =
      !(jump.op === S_JMP && jump.b === head.b) || first > last || !allFrom(first, last, i => isPlain(all[i])) || !tu.g.tier.isOptimizing;
    if (!holds) {
      const from2 = last + 1;
      holds = allFrom(from2, all.length, i => all[i].op !== S_LABEL);
    }
    if (holds) return head.a;
    const copies: Gc<u32[]> = filled<u32>(tu.ir.alias.length, 0);
    copies[head.a] = ahead;
    const from2 = first + 1;
    for (let i = from2; i < last; i++) {
      const s = all[i];
      if (s.op === S_LABEL) {
        const next = label(tu);
        copies[s.a] = next;
      }
    }
    const from3 = first + 1;
    const to = last + 1;
    for (let i = from3; i < to; i++) {
      let s: Stmt = all[i];
      if (s.op === S_LABEL) {
        s = s.withA(copies[s.a]);
      } else if ((s.op === S_JMP || s.op === S_BRT || s.op === S_BRF) && copies[s.b] !== 0) {
        s = s.withB(copies[s.b]);
      }
      new_.push(s);
    }
    const from4 = last + 1;
    let found: Stmt | null = null;
    for (let i = from4; i < all.length; i++) {
      const item = all[i];
      if (!!(item.op === S_NOP || item.op === S_SCOPE)) continue;
      found = item;
      break;
    }
    if (found !== null && found.op === S_LABEL) {
      new_.push(new Stmt(jump.op, jump.x, jump.pad, jump.a, found.a, jump.c));
    } else {
      return head.a;
    }
    from--;
  }
  new_.push(new Stmt(head.op, 0, head.pad, ahead, 0, 0));
  truncate(tu.ir.stmts, from);
  append(tu.ir.stmts, new_);
  appendPart(tu.ir.stmts, all, at, all.length);
  return ahead;
}

export function isWithin(tu: Tu, scope: u32, other: u32, outermost: u32): boolean {
  while (scope !== other && scope !== outermost) {
    scope = tu.ir.scopes[scope].parent;
  }
  return scope === other;
}

export function loopsInLoops(tu: Tu): u32 {
  const ends: Gc<usize[]> = filled<usize>(tu.ir.alias.length, 0);
  const open: Gc<usize[]> = [];
  let most: usize = 0;
  for (let i = 0; i < tu.ir.stmts.length; i++) {
    const s = tu.ir.stmts[i];
    if (s.op === S_JMP || s.op === S_BRT || s.op === S_BRF) ends[irResolve(tu.ir.alias, s.b)] = i;
  }
  for (let i = 0; i < tu.ir.stmts.length; i++) {
    const s = tu.ir.stmts[i];
    if (s.op === S_LABEL && s.x === 1 && ends[s.a] > i) {
      while (open.length > 0 && open[open.length - 1] < i) {
        open.length > 0 ? open.pop()! : null;
      }
      open.push(ends[s.a]);
      most = Math.max(most, open.length);
    }
  }
  return most >>> 0;
}

/** Settles how the code gets at what has a name. */
export function aimReferences(tu: Tu, n: u32, caller: u32): void {
  const l = tu.g.link;
  const x = tu.ir.nodes[n].op;
  matched: {
    switch (x) {
      case GADDR: {
        if (leadsToNeighbours(l, tu.ir.nodes[n].a)) {
          hideAddress(tu, n);
          return;
        }
        if (tu.ir.nodes[n].a !== 0 && tu.ir.nodes[n].x !== THROUGH_WORD) {
          const lent = new Ref<Node>(tu.ir.nodes[n]);
          aimAddress(l, lent);
          tu.ir.nodes[n] = lent.value;
          break matched;
        }
        break;
      }
      case CALL: {
        if ((tu.ir.nodes[n].x & (CALL_DIRECT | THROUGH_WORD)) === CALL_DIRECT) {
          const lent = new Ref<Node>(tu.ir.nodes[n]);
          aimCall(l, lent, caller);
          tu.ir.nodes[n] = lent.value;
          break matched;
        }
        break;
      }
    }
  }
  const d = tu.ir.nodes[n];
  matched2: {
    switch (d.op) {
      case 0:
      case 1:
      case 2:
      case 3:
      case 4:
      case 5:
      case 6:
      case SPSAVE:
      case FRAMEADDR:
      case FENCE:
      case TRAP: {
        break matched2;
      }
      case SETVAR:
      case POSTSET: {
        const c = d.b;
        aimReferences(tu, c, caller);
        break matched2;
      }
      case CALL: {
        const from = bitOf((d.x & CALL_DIRECT) !== 0);
        const end = d.c + 1;
        for (let i = from; i < end; i++) {
          const c = i === 0 ? d.a : tu.ir.extra[d.b + 2 + i * 2];
          aimReferences(tu, c, caller);
        }
        break matched2;
      }
      case ASM: {
        if (d.x === HAS_CODE) {
          const end = d.c + 1;
          for (let i = 1; i < end; i++) {
            const c = tu.ir.extra[d.b + i];
            aimReferences(tu, c, caller);
          }
          break matched2;
        }
        break;
      }
      case INSN: {
        const end = d.c;
        for (let i = 0; i < end; i++) {
          const c = tu.ir.extra[d.b + i];
          aimReferences(tu, c, caller);
        }
        break matched2;
      }
      case SELECT:
      case CMPXCHG: {
        const all: u32[] = [d.a, d.b, d.c];
        for (const c of all) {
          aimReferences(tu, c, caller);
        }
        break matched2;
      }
      case STORE:
      case RMW:
      case 12:
      case 13:
      case 14:
      case 15:
      case 16:
      case 17:
      case 18:
      case 19:
      case 20:
      case 21:
      case 22:
      case 23:
      case 24:
      case 25:
      case 26:
      case 27:
      case 28:
      case CMP:
      case IR_COMMA:
      case COPY:
      case ATOMIC:
      case IR_OPAQUE: {
        const all: u32[] = [d.a, d.b];
        for (const c of all) {
          aimReferences(tu, c, caller);
        }
        break matched2;
      }
    }
    const c = d.a;
    aimReferences(tu, c, caller);
  }
}

/** So that the optimizer takes it for a pointer to anything. */
export function hideAddress(tu: Tu, n: u32): void {
  "use cold";
  const d = tu.ir.nodes[n];
  const l = tu.g.link;
  const word = bump(l, SLOTS, 8n, 8n);
  linkPointer(l, word, d.a, nodeImm(d));
  const at = gaddr(tu, 0, i64(word));
  const address = load(tu, I64, at, false);
  tu.ir.nodes[n] = tu.ir.nodes[address];
  aimReferences(tu, at, 0);
}

/**
 * Those of all tables go into `extra`, behind their number. A computed `goto` says where, and where those of its table begin.
 * Returns where each label is in that list.
 */
export function listLabelsOfTables(tu: Tu): Gc<u64[]> {
  const list = uVecAddU32(tu.ir.extra, 0);
  const tables: Gc<[u32, u32][]> = [];
  const end = tu.ir.stmts.length;
  for (let i = 0; i < end; i++) {
    const s = tu.ir.stmts[i];
    if (s.op !== S_IJMP) continue;
    const address = tu.ir.nodes[tu.ir.nodes[s.a].a];
    const table = address.op === ADD ? tu.ir.nodes[address.a] : address;
    if (table.op === GADDR && !tables.some(x => x[0] === table.a)) {
      const first = tu.ir.extra.length;
      const it = tu.g.link.syms[table.a].copy();
      tables.push([table.a, first - list - 1]);
      const end2 = 0 + Math.trunc(it.size / 8);
      for (let i2 = 0; i2 < end2; i2++) {
        tu.ir.extra.push(0);
      }
      for (const item of tu.g.link.labels) {
        const at = item[0];
        const label = item[1];
        const other = item[2];
        const far = (at - int((it.addr - tu.g.link.base) & 0xffffffffn)) >>> 0;
        if (0 + Math.trunc(far / 8) < 0 + Math.trunc(it.size / 8) && far % 8 === 0 && other === 0) {
          const at6 = first + (0 + Math.trunc(far / 8));
          tu.ir.extra[at6] = label;
        }
      }
    }
    let found: [u32, u32] | null = null;
    for (const item of tables) {
      if (table.op === GADDR && item[0] === table.a) {
        found = item;
        break;
      }
    }
    tu.ir.stmts[i] = tu.ir.stmts[i].withB(list);
    tu.ir.stmts[i] = tu.ir.stmts[i].withC(found !== null ? found[1] : 0xffffffff);
  }
  const end2 = tu.ir.extra.length;
  tu.ir.extra[list] = end2 - list - 1;
  const from = list + 1;
  const placeOf = (given: u32): u64 => u64(positionFrom(from, end2, i => tu.ir.extra[i] === given) ?? 0);
  const all: Gc<u64[]> = [];
  for (const item of tu.userLabels) {
    all.push(placeOf(item));
  }
  return all;
}

export function readBodyForBackend(tu: Tu, g: u32, body: u32, place: u32): Job | null {
  const b = tu.g.bodies[body].copy();
  beginBody(tu, b);
  const f = functionBody(tu, b.sym, b.ty, body);
  if ((f.flags & NOT_FOR_BACKEND) !== 0) return null;
  if ((f.flags & FN_STRICT) !== 0 || tu.g.hasTraps) {
    tu.g.link.syms[g].fl = (tu.g.link.syms[g].fl | G_STRICT) >>> 0;
    return null;
  }
  if (f.node1 > 4 * MOST_LOOPS_IN_LOOPS && loopsInLoops(tu) > MOST_LOOPS_IN_LOOPS) return null;
  f.func = g;
  if (tu.g.link.indirect && f.node1 + f.stmt1 > MOST_NODES_OPTIMIZED) return null;
  if (place !== 0 && !enterAt(tu, f, body, place)) return null;
  f.flags =
    (f.flags |
      ((bitOf((tu.syms[b.sym].fl & SF_NOINLINE) !== 0) * FN_NOINLINE) |
        (bitOf((tu.syms[b.sym].fl & SF_INLINE) !== 0) * FN_INLINE) |
        (bitOf((tu.syms[b.sym].fl & SF_HOT) !== 0) * FN_HOT))) >>>
    0;
  f.var1 = tu.ir.vars.length;
  f.label1 = tu.ir.alias.length;
  const end = tu.ir.stmts.length;
  for (let i = 0; i < end; i++) {
    const s = tu.ir.stmts[i];
    if (!(s.op === S_NOP || s.op === S_LABEL || s.op === S_JMP || s.op === S_SCOPE)) aimReferences(tu, s.a, f.func);
    if (s.op === S_RET2) aimReferences(tu, s.b, f.func);
  }
  const numbers: Gc<u64[]> = (f.flags & FN_LABELADDR) !== 0 ? listLabelsOfTables(tu) : [];
  const features = tu.f.features.or(tu.g.featuresOfMachine);
  const x3 = f.func;
  const x4 = tu.ir.clone();
  const x5 = f.copy();
  const x6: Gc<u32[]> = tu.userLabels.slice();
  const g2 = linkGlobal(tu.g.link, BYTES_MEMCPY, true);
  const x = aliased(tu.g.link, g2);
  const g3 = linkGlobal(tu.g.link, BYTES_MEMSET, true);
  const x2 = aliased(tu.g.link, g3);
  return new Job(x3, 0, x4, x5, x6, numbers, place, [x, x2], features, false);
}

export function readForBackend(tu: Tu, g: u32, place: u32): Job | null {
  const body = tu.g.link.syms[g].body;
  const b = tu.g.bodies[body].copy();
  if ((b.flags & NOT_FOR_BACKEND) !== 0) return null;
  turnInto(tu, b.tu);
  const old = tu.g.tuning;
  tu.g.tuning = TUNING_WHEN_OPTIMIZING;
  tu.g.tier.isOptimizing = true;
  const outer = beginLate(tu, b);
  const job: Job | null = readBodyForBackend(tu, g, body, place);
  tu.g.link.labels.length = 0;
  endLate(tu, outer);
  tu.g.tier.isOptimizing = false;
  tu.g.tuning = old;
  checkLinking(tu);
  return job;
}

/** For what is built ahead of time. */
export function optimizeWhatIsUsed(tu: Tu, goesOn: boolean): void {
  const jobs: Gc<Job[]> = [];
  let next: u32 = 0;
  let nodes: u32 = 0;
  let waits: boolean = false;
  tu.g.link.callsFar = true;
  for (;;) {
    const l = tu.g.link;
    if (next < l.wanted.length && nodes < MOST_NODES_THAT_WAIT) {
      const g = l.wanted[next];
      next++;
      let meant: u32 = aliased(l, g);
      while (!defines(l, meant) && objectStateMayDefineMore(l.objects) && searchFor(l, meant) === null && aliased(l, meant) !== meant) {
        meant = aliased(l, meant);
      }
      if (l.syms[g].body === 0 || (l.syms[g].fl & G_DEFINED) !== 0) continue;
      l.syms[g].fl = (l.syms[g].fl | G_DEFINED) >>> 0;
      const job: Job | null = readForBackend(tu, g, 0);
      if (job !== null) {
        nodes += job.header.node1;
        jobs.push(job);
      } else {
        compileLate(tu, g);
      }
    } else if (jobs.length !== 0) {
      const all: Gc<TierFunction[]> = [];
      for (const item of jobs) {
        all.push(jobFunction(item));
      }
      const backend = tu.g.backend!;
      const taken: Gc<boolean[]> = backend.take(all, tu.g.link);
      const all2 = drain(jobs, 0, jobs.length);
      const count = Math.min(all2.length, taken.length);
      for (let i = 0; i < count; i++) {
        const job = all2[i];
        const isTaken = taken[i];
        if (!isTaken) compileWithBaseline(tu, job.g);
      }
      nodes = 0;
      waits = true;
    } else {
      const old = waits;
      waits = false;
      if (old) {
        const backend = tu.g.backend!;
        const all = backend.finish(tu.g.link, goesOn);
        for (const g of all) {
          compileWithBaseline(tu, g);
          waits = true;
        }
        checkLinking(tu);
      } else {
        return;
      }
    }
  }
}

/** What the rest of the source, which is yet to come, can only call. */
export function optimizeWhatIsCalled(tu: Tu): void {
  const me = tu.index;
  const end = tu.g.bodies.length;
  for (let body = 1; body < end; body++) {
    const b = tu.g.bodies[body].copy();
    if (b.tu === me && (tu.syms[b.sym].fl & SF_NOINLINE) !== 0) {
      const g = gsymOf(tu, b.sym);
      wantForOptimizer(tu.g.link, g);
    }
  }
  const old = tu.g.mayDefineLabels;
  tu.g.mayDefineLabels = [];
  for (const f of old) {
    want(tu.g.link, f);
  }
  for (const name of tu.g.options.askedFor) {
    const g = linkGlobal(tu.g.link, name.bytes(), true);
    want(tu.g.link, g);
  }
  optimizeWhatIsUsed(tu, true);
  turnInto(tu, me);
}

export function compileWithBaseline(tu: Tu, g: u32): void {
  turnInto(tu, tu.g.bodies[tu.g.link.syms[g].body].tu);
  compileLate(tu, g);
}

/** What the back end refuses at least does not count any more. */
export function compileAgain(tu: Tu, number: usize): void {
  const x = tu.g.tier.entries[number];
  const g = x.func;
  const place = x.place;
  const body = tu.g.link.syms[g].body;
  const b = tu.g.bodies[body].copy();
  turnInto(tu, b.tu);
  const old = tu.g.tuning;
  tu.g.tuning = TUNING_WHEN_IT_RUNS_ELSEWHERE;
  const outer = beginLate(tu, b);
  beginBody(tu, b);
  const f = functionBody(tu, b.sym, b.ty, body);
  f.func = g;
  const labels = tu.g.tier.labels.length;
  const isFit = (f.flags & (FN_TOO_DEEP | FN_NO_TIER | FN_TRY)) === 0 && (place === 0 || enterAt(tu, f, body, place));
  if (isFit) {
    const all = (f.flags & FN_INLINED) !== 0;
    split(tu, f, all);
    realign(tu, f);
    checkLinking(tu);
    globalGenerate(tu.g, tu.ir, f);
    for (const l of tu.userLabels) {
      const address: u64 = tu.g.link.base + u64(globalPlaceOf(tu.g, tu.ir, l));
      tu.g.tier.labels.push(address);
    }
  }
  tu.g.link.labels.length = 0;
  endLate(tu, outer);
  tu.g.tuning = old;
  finishLinking(tu);
  const code: u64 = isFit ? tu.g.link.syms[f.func].addr : 0n;
  tu.g.tier.entries[number].labels = labels;
  noteCode(tu, number, code);
}

export function noteCode(tu: Tu, number: usize, code: u64): void {
  const entry = tu.g.tier.entries[number];
  const l = tu.g.link;
  entry.code = code;
  entry.isDone = true;
  if (code !== 0n && entry.place === 0) {
    l.syms[entry.func].fl = (l.syms[entry.func].fl | G_OPTIMIZED) >>> 0;
    l.syms[entry.func].addr = code;
    publish(l, entry.func, code);
    return;
  }
}

export function patienceWith(tu: Tu, g: u32): u64 {
  const size = tu.g.bodies[tu.g.link.syms[g].body].size;
  return (tuningStartOfCounterFor(tu.g.tuning, size, false) / 32n) * 16n;
}

/** Those that may be inlined. */
export function readCallees(tu: Tu): void {
  const all: u32[] = [MOST_NODES_OF_CALLEES[0], MOST_NODES_OF_CALLEES[1], MOST_NODES_OF_CALLEES[2], MOST_NODES_OF_CALLEES[3]];
  for (const most of all) {
    const old = tu.g.link.considered;
    tu.g.link.considered = [];
    for (const g of old) {
      const s = tu.g.link.syms[g].copy();
      if (
        (s.fl & (G_FUNC | G_DEFINED)) !== (G_FUNC | G_DEFINED) ||
        s.body === 0 ||
        tu.g.bodies[s.body].size > most ||
        tu.g.bodies[s.body].isRefused ||
        tu.g.tier.jobs.some(x => x.g === g)
      )
        continue;
      const job: Job | null = readForBackend(tu, g, 0);
      if (job !== null) {
        tu.g.tier.jobs.push(job);
      } else {
        tu.g.bodies[s.body].isRefused = true;
      }
    }
  }
  tu.g.link.considered.length = 0;
}

export function takeWork(tu: Tu): Gc<u32[]> {
  const nothing: Gc<u32[]> = [];
  let nodes: u32 = 0;
  tu.g.tier.readsAgain = true;
  while (tierStateHasWork(tu.g.tier) && nodes < MOST_NODES_OF_WORK) {
    const number = tu.g.tier.taken;
    const x = tu.g.tier.entries[number];
    const func = x.func;
    const place = x.place;
    const isDone = x.isDone;
    tu.g.tier.taken++;
    if (isDone) continue;
    const job: Job | null = readForBackend(tu, func, place);
    if (job !== null) {
      job.entry = (number >>> 0) + 1;
      tu.g.tier.entries[number].labels = tu.g.tier.labels.length;
      append(tu.g.tier.labels, job.numbers);
      nodes += job.header.node1;
      nothing.push(func, job.entry, 0);
      tu.g.tier.jobs.push(job);
    } else {
      compileAgain(tu, number);
    }
  }
  readCallees(tu);
  if (tu.g.tier.jobs.length > 0) {
    const job = tu.g.tier.jobs[0];
    const all: u32[] = [job.memcpyAndMemset[0], job.memcpyAndMemset[1]];
    for (const g of all) {
      if (!defines(tu.g.link, g) || tu.g.link.syms[g].stub === 0) putAddressIntoSlot(tu.g.link, g);
    }
  }
  finishLinking(tu);
  if (!tu.g.lazy) compileWhatIsUsed(tu);
  return nothing;
}

/** Of each function: the symbol, `Job::entry`, and the place of the code or zero. */
export function work(tu: Tu, backend: Backend, from: u32): Gc<u32[]> {
  const old = tu.g.tier.jobs;
  tu.g.tier.jobs = [];
  const l = tu.g.link;
  if (from !== 0) goOnWithCodeAt(l, from);
  const all: Gc<u64[]> = [];
  for (const item of old) {
    all.push(l.syms[item.g].addr);
  }
  for (const it of old) {
    l.syms[it.g].fl = ((l.syms[it.g].fl & ~G_NAMED) | (bitOf(it.entry !== 0) * G_NAMED)) >>> 0;
  }
  const all2: Gc<TierFunction[]> = [];
  for (const item of old) {
    all2.push(jobFunction(item));
  }
  backend.take(all2, l);
  backend.finish(l, false);
  finishLinking(tu);
  const outcome: Gc<u32[]> = [];
  const l2 = tu.g.link;
  const count = Math.min(old.length, all.length);
  for (let i = 0; i < count; i++) {
    const it = old[i];
    const former = all[i];
    const old2 = l2.syms[it.g].addr;
    l2.syms[it.g].addr = former;
    const place = old2 === former ? 0 : int((old2 - l2.base) & 0xffffffffn);
    outcome.push(it.g, it.entry, place);
  }
  outcome.push(l2.top[CODE]);
  return outcome;
}
