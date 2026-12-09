"use on demand";
"use among threads";
import { Buf } from "../../rust/buf.ts";
import { type Bytes, bytesNear, isAsciiDigit } from "../../rust/bytes.ts";
import { orderOf } from "../../rust/core.ts";
import { ThrownUsize, allFrom, anyFrom, positionFrom } from "../../rust/lists.ts";
import { type One, oneOf } from "../../rust/pointers.ts";
import { Records, chunkRecordsBy, searchRecords } from "../../rust/records.ts";
import { Vec, filled, isSameList, partitionPoint, pinned, roomy, sortPart, vecOf } from "../../rust/vec.ts";
import { Wide } from "../../rust/wide.ts";
import { bitOf, ch, copyOver, int, letters, subarray, u64, wrapU64 } from "dough";
import { split } from "../bun-core/string/immutable.ts";
import { sortSliceUnstableByKey, sortSliceUnstableByKey_OxlintOrderRuleU32Fn } from "../collections/index-sort.ts";
import { optionUsizeAndU8sCmpOrd2 } from "../common/answers.ts";
import { OfBytes4 } from "../common/manuals.ts";
import type { Packed } from "./ast/node.ts";
import type { Diagnostic } from "./context.ts";
import { copied3U64 } from "./members.ts";
import { KINDS, RULES } from "./oxlint-order/table.ts";
import { CalledNode, NodeFinder, called, depth as oxlintOrderVisitedDepth } from "./oxlint-order/visited.ts";
import { type Meta, Plugin, When, pluginInOxlint, pluginPrefix } from "./rule.ts";
import type { File } from "./runner.ts";
import { type Position, Span } from "./span.ts";
import { ChunkByMut } from "../model/core/slice/iter.ts";
import "../model/rustc-hash.ts";
import { HashMap } from "../model/std/collections/hash/map.ts";
import { LazyLock } from "../model/std/sync/lazy-lock.ts";
import { hashConst } from "../wyhash/index.ts";

export function kindsHas(self: Lasting<u64[]>, kind: u8): boolean {
  "use inline";
  const at = Math.trunc(kind / 64);
  const word = at < 3 ? self[at] : 0n;
  return ((word >> u64(kind % 64)) & 1n) !== 0n;
}

export function kindsInsert(self: Lasting<u64[]>, kind: u8): void {
  "use inline";
  const at = Math.trunc(kind / 64);
  if (at < 3) self[at] |= wrapU64(1n << u64(kind % 64));
}

export function kindsIsEmpty(self: Lasting<u64[]>): boolean {
  "use inline";
  return isSameList<u64>(self, filled(3, 0n), (x, y) => x === y);
}

export function kindsHasAnyOf(self: Lasting<u64[]>, others: Lasting<u64[]>): boolean {
  "use inline";
  return anyFrom(0, 3, i => (self[i] & others[i]) !== 0n);
}

/** True if this set is a subset of `others`. */
export function kindsIsSubsetOf(self: Lasting<u64[]>, others: Lasting<u64[]>): boolean {
  "use inline";
  return allFrom(0, 3, i => (self[i] & wrapU64(~others[i])) === 0n);
}

/**
 * The nodes oxlint calls a rule with: the oxc node kinds, plus masks derived from them for our own node tags, so that
 * for most nodes one bit test tells whether the rule is called with them.
 */
export class Called implements Value {
  constructor(
    readonly kinds: Inline<Lasting<u64[]>, 3>,
    /** One bit per `ExprTag` that maps to one of the kinds in every context. */
    readonly exprs: u64,
    /** The same for the tags that do so in a file without JSX. */
    readonly exprsWithoutJsx: u64,
    /** One bit per `StmtTag`. */
    readonly stmts: u64,
    /** One bit per `BinOp`, and one per `UnOp`. */
    readonly binaries: u32,
    readonly unaries: u32,
    /** True if the rule is called with something that's only part of one of our nodes, so a bit test isn't enough. */
    readonly needsPartLookup: boolean,
  ) {}

  clone(this: Pinned<Called>): Called {
    return new Called(this.kinds.slice(), this.exprs, this.exprsWithoutJsx, this.stmts, this.binaries, this.unaries, this.needsPartLookup);
  }

  static default(): Pinned<Called> {
    "use inline";
    return new Called(
      /* kinds */ [0n, 0n, 0n],
      /* exprs */ 0n,
      /* exprsWithoutJsx */ 0n,
      /* stmts */ 0n,
      /* binaries */ 0,
      /* unaries */ 0,
      /* needsPartLookup */ false,
    );
  }
}

/** How oxlint runs a rule. */
export class Ran implements Value {
  constructor(
    readonly when: When,
    /**
     * Its position among all rules, sorted by plugin and name. A rule that oxlint doesn't have sorts after all of
     * oxlint's.
     */
    readonly number: u16,
    /** For [`Entering`]: the node kinds it's called with. */
    readonly kinds: Pinned<Called>,
    /** `once` */
    readonly once: Once,
    /** `isPort` */
    readonly isPort: boolean,
  ) {}

  clone(): Ran {
    return new Ran(this.when, this.number, this.kinds.clone(), this.once, this.isPort);
  }

  /** A rule that isn't in the table is treated as one that's called with nodes. */
  static unknown(when: When, number: u16): Ran {
    "use inline";
    return new Ran(when, number, /* kinds */ Called.default(), Once.ByStart, /* isPort */ false);
  }
}

export function oxlintOrderOf(rule: Pinned<Meta>): Ran {
  const key = oxlintOrderKey(rule.plugin, bytesNear(rule.name));
  const found = searchRecords(TABLE.deref_2().rules.all(), x => orderOf(x.key, key));
  const result = found instanceof ThrownUsize ? null : found;
  let when: When;
  let number: u16;
  let kinds: Pinned<Called>;
  let rule2: Pinned<Rule> | null;
  if (result !== null) {
    const rules = TABLE.deref_2().rules;
    rule2 = result < rules.length ? rules.room[result] : null;
  } else {
    rule2 = null;
  }
  if (rule2 !== null) {
    when = rule2.when;
    number = rule2.number;
    kinds = called(rule2.kinds.slice());
  } else {
    when = When.Entering;
    number = 0xffff;
    kinds = Called.default();
  }
  return new Ran(when, number, kinds, once(rule), /* isPort */ rule.followsOxlint);
}

/** The index in `KINDS` of the oxc node kind `name`. `null` if no rule is called with it. */
export function kindNamed(name: string): u8 | null {
  const self = TABLE.deref_2().kinds;
  return self.get(bytesNear(name));
}

/** The order in which a `runOnce` rule reports. */
const enum Once {
  /** It reports in source order. */
  ByStart,
  /** It reports a function when it leaves the function. */
  ByEnd,
  /**
   * It iterates over one of oxc's hash tables, or reports one kind of problem after another. Our rule reports in the
   * same order.
   */
  AsReported,
}

function once(rule: Pinned<Meta>): Once {
  const oxlint = pluginInOxlint(rule.plugin);
  let asReported: boolean;
  switch (oxlint) {
    case Plugin.Eslint:
      if (rule.name === "max-statements") return Once.ByEnd;
      asReported = rule.name === "no-undef";
      break;
    case Plugin.Import: {
      const name = rule.name;
      if (name === "extensions" || name === "group-exports" || name === "no-duplicates" || name === "no-self-import") asReported = true;
      else asReported = false;
      break;
    }
    case Plugin.Jest:
      asReported = rule.name === "no-export";
      break;
    case Plugin.Node:
      asReported = rule.name === "exports-style";
      break;
    case Plugin.React:
      asReported = rule.name === "only-export-components";
      break;
    default:
      asReported = false;
  }
  if (asReported) return Once.AsReported;
  return Once.ByStart;
}

function oxlintOrderKey(plugin: Plugin, name: Bytes): u32 {
  "use inline";
  return int(hashConst(hashConst(0n, bytesNear(pluginPrefix(plugin))), name) & 0xffffffffn);
}

export class Rule implements Value {
  constructor(
    /** `key`. The rules are sorted by it. */
    public key: u32,
    public when: When,
    public number: u16,
    readonly kinds: Inline<Lasting<u64[]>, 3>,
  ) {}

  moved(): Rule {
    return new Rule(this.key, this.when, this.number, this.kinds.slice());
  }

  become(this: Pinned<Rule>, other: Rule): void {
    this.key = other.key;
    this.when = other.when;
    this.number = other.number;
    copyOver(this.kinds, 0, other.kinds);
  }
}

/** `RULES` and `KINDS`, parsed. */
class Table implements Value {
  constructor(
    readonly rules: Pinned<Records<Rule>>,
    /** Each name's index in `KINDS`. */
    readonly kinds: Pinned<HashMap<Bytes, u8, typeof OfBytes4, Buf>>,
  ) {}
}

const TABLE: Pinned<LazyLock<Table, Table | null, Table>> = new LazyLock<Table, Table | null, Table>(null, () => {
  const all = pinned(new Vec<[usize | null, Bytes, Plugin, When, Lasting<u64[]>]>());
  for (const [plugin, when, words] of RULES) {
    let kinds: Lasting<u64[]> = [0n, 0n, 0n];
    const iterator = split(bytesNear(words), letters(" "));
    for (;;) {
      const next = iterator.iteratorNext();
      if (next === null) break;
      if (!(next.length > 0 && isAsciiDigit(next[0]))) {
        all.push([positionFrom(0, RULES.length, i => RULES[i][0] === pluginInOxlint(plugin)), next, plugin, when, kinds.slice()]);
        continue;
      }
      kinds = [0n, 0n, 0n];
      const iterator2 = split(next, letters(","));
      for (;;) {
        const next2 = iterator2.iteratorNext();
        if (next2 === null) break;
        let sum: u8 = 0;
        for (const item3 of next2) sum = (((sum * 10) & 255) + ((item3 - ch("0")) & 255)) & 255;
        kindsInsert(kinds, sum);
      }
    }
  }
  sortSliceUnstableByKey<[usize | null, Bytes, Plugin, When, Lasting<u64[]>], [usize | null, Bytes]>(
    all.all(),
    it => [it[0], it[1]],
    optionUsizeAndU8sCmpOrd2,
  );
  const all2 = all.all();
  const count = all2.length;
  const all3 = pinned(new Records<Rule>());
  all3.reserve(0 + count);
  for (let i = 0; i < count; i++) {
    const it = all2[i];
    all3.push(new Rule(oxlintOrderKey(it[2], it[1]), /* when */ it[3], /* number */ i, /* kinds */ it[4].slice()));
  }
  sortSliceUnstableByKey_OxlintOrderRuleU32Fn(all3.all(), it => it.key);
  const iterator = split(bytesNear(KINDS), letters(" "));
  const map = pinned(HashMap.default2_3<Bytes, typeof OfBytes4>(OfBytes4));
  let count2 = 0;
  for (;;) {
    const next = iterator.iteratorNext();
    if (next === null) break;
    const i = count2++;
    map.insert(next, i);
  }
  return new Table(all3, map);
});

/** Finds the Jest call around each diagnostic. Diagnostics must be looked up in order of their start. */
class Turns implements Value {
  constructor(
    /** `File.jestCallsInOxlintOrder` */
    readonly calls: Lasting<[Span, u32][]>,
    /** How many of `calls` have been reached. */
    public seen: usize,
    /** The calls enclosing the current position, outermost first: each one's end and turn. */
    readonly open: Inline<Pinned<Vec<[u32, u32]>>>,
  ) {}

  popCallsEndingBy(this: Pinned<Turns>, offset: u32): void {
    "use inline";
    while (this.open.length > 0 && this.open.room[this.open.length - 1][0] <= offset) if (this.open.length > 0) this.open.pop();
  }

  /** The turn of the innermost call around `label`. If there's none, `u32::MAX`, which sorts after every call. */
  innermostTurn(this: Pinned<Turns>, label: Span): u32 {
    for (;;) {
      const at = this.seen;
      if (at >= this.calls.length) break;
      const call = this.calls[at][0];
      const turn = this.calls[at][1];
      if (call.start > label.start) break;
      this.popCallsEndingBy(call.start);
      this.open.push([call.end, turn]);
      this.seen++;
    }
    this.popCallsEndingBy(label.start);
    const enclosingCount = partitionPoint(this.open.room, 0, this.open.length, it => it[0] >= label.end);
    let innermost: [u32, u32] | null;
    if (enclosingCount >= 1) {
      const at = enclosingCount - 1;
      innermost = at < this.open.length ? this.open.room[at] : null;
    } else {
      innermost = null;
    }
    return innermost !== null ? innermost[1] : 0xffffffff;
  }
}

/** A key that sorts spans by start, longer first, which is pre-order. */
function preorderKey(span: Span): u64 {
  "use inline";
  return wrapU64(u64(span.start) << 32n) | u64(0xffffffff - span.end);
}

/** The tie-breaker among one rule's reports about one node. */
const WITHIN: u32 = 32;

/** The rule's index. Rules are in the order of oxlint's numbers, and there are fewer than `1 << 15`. */
const RULE: u32 = WITHIN + 32;

/** The node's depth among the nodes that share its span, counted from the outermost. */
const DEPTH: u32 = RULE + 15;

/** `u32::MAX` minus the node's end. */
const END: u32 = DEPTH + 15;

/** Deeper than any node. Used when the node wasn't found and the diagnostic's own span replaces it. */
const DEEPEST: Wide = new Wide(0x7fffn, 0n);

/** Merges two sorted lists. */
function merged(a: Lasting<u64[]>, b: Lasting<u64[]>): Vec<u64> {
  const all = pinned(roomy<u64>(a.length + b.length));
  let restOfA = a;
  let restOfB = b;
  while (restOfA.length >= 1 && restOfB.length >= 1) {
    const firstOfA = restOfA[0];
    const afterA = subarray(restOfA, 1);
    const firstOfB = restOfB[0];
    const afterB = subarray(restOfB, 1);
    if (firstOfA <= firstOfB) {
      all.push(firstOfA);
      restOfA = afterA;
    } else {
      all.push(firstOfB);
      restOfB = afterB;
    }
  }
  all.add(restOfA);
  all.add(restOfB);
  return all.moved();
}

/**
 * Sorts `nodes`, which is already sorted by node start, into pre-order, and within one node by rule. Each entry has
 * the node's start in its high half and the index into `diagnostics` and `found` in its low half. `found` has each
 * diagnostic's node and the tie-breaker among one rule's reports about that node.
 */
function sortPreorder(file: File, diagnostics: Lasting<Diagnostic[]>, found: Lasting<[CalledNode, u32][]>, nodes: Lasting<u64[]>): void {
  const sameStartKeys = pinned(new Vec<Wide>());
  const iterator: Pinned<ChunkByMut<u64>> = new ChunkByMut<u64>(nodes, (a, b) => a >> 32n === b >> 32n);
  for (let sameStart = iterator.next(); sameStart !== null; sameStart = iterator.next()) {
    if (sameStart.length < 2) continue;
    const level = (it: CalledNode): Wide => {
      const node = it.node;
      return node !== null ? new Wide(u64(node[1]), 0n) : DEEPEST;
    };
    sameStartKeys.length = 0;
    for (const item of sameStart) {
      const f = (at: u32, depthOf2: (a: CalledNode) => Wide): Wide | null => {
        if (at >= diagnostics.length) return null;
        if (at >= found.length) return null;
        const item = found[at];
        const it = diagnostics[at];
        const [target, within] = item;
        return new Wide(u64(0xffffffff - target.span.end), 0n)
          .shl(END)
          .or(depthOf2(target).shl(DEPTH))
          .or(new Wide(u64(it.rule), 0n).shl(RULE))
          .or(new Wide(u64(within), 0n).shl(WITHIN))
          .or(new Wide(u64(at), 0n));
      };
      const wide = f(int(item & 0xffffffffn), level);
      if (wide === null) continue;
      sameStartKeys.push(wide);
    }
    sortPart(sameStartKeys.room, 0, sameStartKeys.length, (x, y) => (x.isBelow(y) ? -1 : bitOf(y.isBelow(x))));
    const count = Math.max(sameStartKeys.length + 1 - 2, 0);
    let holds: boolean = false;
    for (let i = 0; i < count; i++) {
      const it: [Wide, Wide] = [sameStartKeys.room[i], sameStartKeys.room[i + 1]];
      const all: Lasting<Wide[]> = [it[0], it[1]];
      if (all.length === 2) {
        const a = all[0];
        const b = all[1];
        // Nested nodes with identical spans.
        if (a.shr(END).equals(b.shr(END))) {
          const at = int(a.low & 0xffffffffn);
          const packed = at < found.length ? found[at][0].node : null;
          const at2 = int(b.low & 0xffffffffn);
          const packed2 = at2 < found.length ? found[at2][0].node : null;
          const packed3 = packed !== null ? packed[0] : null;
          const packed4 = packed2 !== null ? packed2[0] : null;
          if (!(packed3 === null || packed4 === null ? packed3 === null && packed4 === null : packed3.equals(packed4))) {
            holds = true;
            break;
          }
        }
      }
    }
    if (holds) {
      const depth = (it: CalledNode): Wide => {
        const node = it.node;
        if (node !== null) {
          const wide = new Wide(u64(oxlintOrderVisitedDepth(file, node, it.span)), 0n);
          const wide2 = new Wide(32766n, 0n);
          return (wide2.isBelow(wide) ? -1 : bitOf(wide.isBelow(wide2))) < 0 ? wide2 : wide;
        }
        return DEEPEST;
      };
      sameStartKeys.length = 0;
      for (const item of sameStart) {
        const f = (at: u32, depthOf2: (a: CalledNode) => Wide): Wide | null => {
          if (at >= diagnostics.length) return null;
          if (at >= found.length) return null;
          const item = found[at];
          const it = diagnostics[at];
          const [target, within] = item;
          return new Wide(u64(0xffffffff - target.span.end), 0n)
            .shl(END)
            .or(depthOf2(target).shl(DEPTH))
            .or(new Wide(u64(it.rule), 0n).shl(RULE))
            .or(new Wide(u64(within), 0n).shl(WITHIN))
            .or(new Wide(u64(at), 0n));
        };
        const wide = f(int(item & 0xffffffffn), depth);
        if (wide === null) continue;
        sameStartKeys.push(wide);
      }
      sortPart(sameStartKeys.room, 0, sameStartKeys.length, (x, y) => (x.isBelow(y) ? -1 : bitOf(y.isBelow(x))));
    }
    const all = sameStartKeys.all();
    const count2 = Math.min(sameStart.length, all.length);
    for (let i = 0; i < count2; i++) {
      const sorted = all[i];
      sameStart[i] = u64(int(sorted.low & 0xffffffffn));
    }
  }
}

/**
 * Returns the indices into `diagnostics` in the order oxlint reports them, and with `withKeys` also each one's
 * `RunKey`. `ran` returns the `Ran` of the rule with the given index.
 */
export function inRunOrder(
  file: File,
  diagnostics: Lasting<Diagnostic[]>,
  ran: (a: u16) => Ran | null,
  withKeys: boolean,
): [Pinned<Vec<u32>>, Pinned<Vec<[u64, Wide]>>] {
  const unknown_ = Ran.unknown(When.Entering, 0xffff);
  const finder = pinned(NodeFinder.new(file));
  // The four phases of the run. Each entry has the index into `diagnostics` in its low 32 bits.
  const once = pinned(new Vec<Wide>());
  let nodes: Pinned<Vec<u64>> = roomy<u64>(diagnostics.length);
  const calls = pinned(new Vec<Wide>());
  const last = pinned(new Vec<Wide>());
  // For the second phase: each diagnostic's node, and the diagnostics whose node still has to be searched for.
  const notFound = new CalledNode(Span.new(0, 0xffffffff), null);
  const found = pinned(vecOf(filled<[CalledNode, u32]>(diagnostics.length, [notFound, 0])));
  const searched = pinned(new Vec<Wide>());
  // Each diagnostic's rule number, for the keys.
  const numbers = pinned(roomy<u16>(withKeys ? diagnostics.length : 0));
  // Each rule's diagnostics are contiguous.
  const all = found.all();
  const count = all.length;
  const vec = pinned(new Vec<[u32, One<[CalledNode, u32]>]>());
  vec.reserve(count);
  for (let item = 0; item < count; item++) vec.push([item, oneOf<[CalledNode, u32]>(all, item)]);
  let rest = vec.all();
  for (const ruleDiagnostics of chunkRecordsBy(diagnostics, (a, b) => a.rule === b.rule)) {
    const ruleDiagnosticsRan = ruleDiagnostics.length > 0 ? ran(ruleDiagnostics[0].rule) : null;
    const ran2 = ruleDiagnosticsRan ?? unknown_;
    if (withKeys) numbers.resize(numbers.length + ruleDiagnostics.length, ran2.number);
    for (const ruleDiagnostic of ruleDiagnostics) {
      const left = rest;
      if (left.length === 0) break;
      rest = subarray(left, 1);
      const [at, slot] = left[0];
      const details = ruleDiagnostic.details;
      // A diagnostic about the whole file, with no position, comes first in its phase.
      const start: Position | null = details !== null ? details.startPosition : null;
      const hasPosition = u64(bitOf(start === null || start.line !== 0));
      const byPosition: u64 = wrapU64(hasPosition << 32n) | u64(ruleDiagnostic.span.start);
      const when = ran2.when;
      switch (when) {
        case When.Once:
          if (!ruleDiagnostic.hasExplicitNode) {
            // If the diagnostic states its node, the rule also has a `run`, and that's what reports it.
            const once2 = ran2.once;
            let within: u64;
            switch (once2) {
              case Once.AsReported:
                within = u64(at);
                break;
              case Once.ByEnd:
                within = wrapU64(hasPosition << 32n) | u64(ruleDiagnostic.span.end);
                break;
              default:
                within = byPosition;
                break;
            }
            once.push(new Wide(wrapU64(u64(ruleDiagnostic.rule) << 33n) | within, 0n).shl(32).or(new Wide(u64(at), 0n)));
            continue;
          }
          break;
        case When.AtTheEnd: {
          // In a chain of calls, oxlint reaches the inner calls first.
          const label: u64 = wrapU64(u64(ruleDiagnostic.span.start) << 32n) | u64(ruleDiagnostic.span.end);
          calls.push(new Wide(label, 0n).shl(32).or(new Wide(u64(at), 0n)));
          continue;
        }
        case When.Last:
          last.push(new Wide(byPosition, 0n).shl(32).or(new Wide(u64(at), 0n)));
          continue;
      }
      // A rule that states its node walks the node the same way oxlint's rule does.
      const x = ruleDiagnostic.hasExplicitNode || ran2.isPort;
      slot[0] = [slot[0][0], x ? at : ruleDiagnostic.span.start];
      const called = ran2.kinds;
      const stated = details !== null ? details.listenedOn : null;
      const label = stated !== null && ruleDiagnostic.node === null ? stated : ruleDiagnostic.span;
      const node = ruleDiagnostic.node;
      let known: CalledNode | null;
      if (hasPosition === 0n) {
        known = notFound;
      } else if (node !== null) {
        known = finder.byBitTest(called, node, ruleDiagnostic) ?? finder.of(ruleDiagnostic.rule, called.kinds, label, ruleDiagnostic.node);
      } else if (node === null && ruleDiagnostic.hasExplicitNode && stated === null) {
        // `Report.calledWithName`: oxlint's node is the reported name, which isn't a node in our
        // tree.
        known = new CalledNode(label, null);
      } else {
        known = finder.of(ruleDiagnostic.rule, called.kinds, label, null);
      }
      if (known !== null) {
        slot[0] = [known, slot[0][1]];
        nodes.push(wrapU64(u64(known.span.start) << 32n) | u64(at));
      } else {
        searched.push(new Wide(preorderKey(label), 0n).shl(32).or(new Wide(u64(at), 0n)));
      }
    }
  }
  sortPart(nodes.room, 0, nodes.length, (x, y) => orderOf(x, y));
  if (searched.length !== 0) {
    sortPart(searched.room, 0, searched.length, (x, y) => (x.isBelow(y) ? -1 : bitOf(y.isBelow(x))));
    const searchedNodes = pinned(roomy<u64>(searched.length));
    // How many of `nodes` start at or before the span being searched for.
    let before: usize = 0;
    for (const item of searched.all()) {
      const label = item.shr(32).low;
      const at = int(item.low & 0xffffffffn);
      const label2 = Span.new(int(label >> 32n), 0xffffffff - int(label & 0xffffffffn));
      for (;;) {
        if (!(before < nodes.length && int((nodes.room[before] >> 32n) & 0xffffffffn) <= label2.start)) break;
        before++;
      }
      // The last of those is nearby, so the search can start there.
      let packed: [u32, Packed] | null;
      if (before >= 1) {
        const f = (it: usize): [u32, Packed] | null => {
          let x: [u32, u32] | null;
          if (it < nodes.length) {
            const node = nodes.room[it];
            x = [int((node >> 32n) & 0xffffffffn), int(node & 0xffffffffn)];
          } else {
            x = null;
          }
          if (x === null) return null;
          const [start, at] = x;
          if (at >= found.length) return null;
          const foundNode = found.room[at][0].node;
          const node: Packed | null = foundNode !== null ? foundNode[0] : null;
          if (at >= diagnostics.length) return null;
          const packed: Packed | null = node ?? diagnostics[at].node;
          if (packed === null) return null;
          return [start, packed];
        };
        packed = f(before - 1);
      } else {
        packed = null;
      }
      const near = packed;
      if (!(at < diagnostics.length && at < found.length)) continue;
      const it = diagnostics[at];
      const ran2 = ran(it.rule);
      const kinds: Lasting<u64[]> = ran2 !== null ? copied3U64(ran2.kinds.kinds) : [0n, 0n, 0n];
      const next = finder.search(it.rule, kinds, label2, near);
      found.room[at] = [next, found.room[at][1]];
      searchedNodes.push(wrapU64(u64(found.room[at][0].span.start) << 32n) | u64(at));
    }
    sortPart(searchedNodes.room, 0, searchedNodes.length, (x, y) => orderOf(x, y));
    nodes = merged(nodes.all(), searchedNodes.all());
  }
  sortPreorder(file, diagnostics, found.all(), nodes.all());
  sortPart(once.room, 0, once.length, (x, y) => (x.isBelow(y) ? -1 : bitOf(y.isBelow(x))));
  sortPart(last.room, 0, last.length, (x, y) => (x.isBelow(y) ? -1 : bitOf(y.isBelow(x))));
  // oxlint visits each Jest call with the rules in rule-number order.
  sortPart(calls.room, 0, calls.length, (x, y) => (x.isBelow(y) ? -1 : bitOf(y.isBelow(x))));
  const turnOf = pinned(new Vec<u32>());
  const inTurns = file.sink.jestCallsInOxlintOrder;
  if (inTurns !== null) {
    const turns = pinned(new Turns(inTurns, 0, new Vec<[u32, u32]>()));
    // Rebuild each key as: turn, rule, start, index into `diagnostics`.
    const wides = calls.all();
    for (let i = 0; i < wides.length; i++) {
      const label = wides[i].shr(32).low;
      const at = int(wides[i].low & 0xffffffffn);
      const span = Span.new(int(label >> 32n), int(label & 0xffffffffn));
      const rule = at < diagnostics.length ? diagnostics[at].rule : 0;
      const next = new Wide(u64(turns.innermostTurn(span)), 0n)
        .shl(80)
        .or(new Wide(u64(rule), 0n).shl(64))
        .or(new Wide(u64(span.start), 0n).shl(32))
        .or(new Wide(u64(at), 0n));
      wides[i] = next;
    }
    sortPart(calls.room, 0, calls.length, (x, y) => (x.isBelow(y) ? -1 : bitOf(y.isBelow(x))));
    for (const call of calls.all()) turnOf.push(int(call.shr(80).low & 0xffffffffn));
    const callsWides = calls.all();
    for (let i = 0; i < callsWides.length; i++) callsWides[i] = callsWides[i].and(new Wide(0xffffffffffffffffn, 0n));
  }
  const keys = pinned(new Vec<[u64, Wide]>());
  if (withKeys) {
    keys.reserve(diagnostics.length);
    for (const key of once.all()) {
      const within = key.shr(32).and(new Wide(0x1ffffffffn, 0n));
      const at = int(key.low & 0xffffffffn);
      keys.push([
        wrapU64(0n << 32n) | u64(int(new Wide(u64(at < numbers.length ? numbers.room[at] : 0xffff), 0n).low & 0xffffffffn)),
        within,
      ]);
    }
    for (const node of nodes.all()) {
      const at = int(node & 0xffffffffn);
      if (at >= found.length) continue;
      const target = found.room[at][0];
      const within = found.room[at][1];
      const targetNode = target.node;
      const depth = targetNode !== null ? new Wide(u64(targetNode[1]), 0n) : DEEPEST;
      const rest: Wide = new Wide(u64(0xffffffff - target.span.end), 0n)
        .shl(END)
        .or(depth.shl(DEPTH))
        .or(new Wide(u64(at < numbers.length ? numbers.room[at] : 0xffff), 0n).and(DEEPEST).shl(RULE))
        .or(new Wide(u64(within), 0n).shl(WITHIN));
      keys.push([wrapU64(1n << 32n) | u64(target.span.start), rest]);
    }
    const all = turnOf.all();
    const count = all.length;
    const wides = calls.all();
    const widesCount = wides.length;
    for (let i = 0; i < widesCount; i++) {
      const turn = i < count ? all[i] : 0;
      const call = wides[i];
      const at = int(call.low & 0xffffffffn);
      const rule: Wide = new Wide(u64(at < numbers.length ? numbers.room[at] : 0xffff), 0n).shl(64);
      keys.push([wrapU64(2n << 32n) | u64(turn), rule.or(call.shr(32))]);
    }
    for (const item of last.all()) keys.push([wrapU64(3n << 32n) | u64(0), item.shr(32)]);
  }
  const wides = once.all();
  const nodesAll = nodes.all();
  const callsWides = calls.all();
  const lastWides = last.all();
  const vec2 = pinned(new Vec<u32>());
  for (const wide of wides) vec2.push(int(wide.low & 0xffffffffn));
  for (const item of nodesAll) vec2.push(int(item & 0xffffffffn));
  for (const callsWide of callsWides) vec2.push(int(callsWide.low & 0xffffffffn));
  for (const lastWide of lastWides) vec2.push(int(lastWide.low & 0xffffffffn));
  return [vec2, keys];
}
