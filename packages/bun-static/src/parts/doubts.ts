// For BUN_STATIC_DOUBT=1. Nothing that has been proven of the whole program is used, and the program tests all of it as it runs.
//
// So it stays right where a proof is wrong. It then ends, or adds a line to the file that BUN_STATIC_REFUTED names. See doubts.h.

import type { Reg } from "../lower";
import { FUNCTIONS, SHORTCUTS } from "../runtime";
import type { RegInstr } from "../ssa";
import { FunctionFacts, KINDS, MAY, UNKNOWN, unreachedBlocksOf, type Known, type Target } from "./facts";
import { OBJECT, WORD, type Flow } from "./flow";
import { idOf } from "./lower";
import type { Plan } from "./owned";

/** A large program only has room to test the functions that its profile has seen. With 2, the solver takes its usual short way through the rest. */
export const DOUBTS = Number(process.env.BUN_STATIC_DOUBT ?? 0);
/** The "x" of a "doubt": a function of doubts.h, and what it gets behind the registers. */
export type Doubt = [name: string, ...rest: (number | (number | undefined)[])[]];

const [RESULT, SUBJECT, CALLEE, RETURNED, OPERAND, REACHED] = Array(6).keys();
const HOMES = ["frame", "region", "caller", "coroutine"];
const opsOf = (names: string) => new Set(names.split(" "));
/** Their results may come from memory. */
const FETCHES = opsOf("get call new load field lazy param argument next element catch runtime native cast");
const COMPUTES = opsOf("binary tonumber mov not is seq leq has instanceof test object array closure rest");
const MAKES = opsOf("object array closure rest packed construct target");
const HAS_SUBJECT = opsOf(
  "cast get set call has delete br is not seq nonnull binary lt le gt ge tostring tonumber typeof",
);
const MAY_CALL = opsOf(
  "get set call new has delete lazy next runtime native test instanceof binary lt le gt ge leq tostring tonumber fields nonnull throw cast construct",
);
/** The solver has rules for the helpers of the bundler, so what they get does not escape. */
const MODELED = /^__(export|to|accessProp|returnValue)/;
const idsOf = (targets: Target[]) => [
  ...targets.map(f => (typeof f === "number" ? f : (FUNCTIONS.get(`part_${SHORTCUTS.get(f)}`)?.index ?? -1) + 1)),
  undefined,
];

/** "plans" is by depth. This has to see the flow as the solver has. */
export function doubt(flow: Flow, plans: Plan[], isLikely: boolean) {
  const { fn, frame } = flow.lowering;
  const facts = new FunctionFacts(idOf(fn));
  const isTested = facts.isReached && isLikely;
  const isFollowed = !MODELED.test(fn.name);
  const sites = plans.flatMap((plan, depth) =>
    Array.from(
      // These may return what is there already.
      plan.sites.entries().filter(([, site]) => !/^(Object|RegExp|listed)$/.test(site.maker)),
      ([r, site]) => {
        // An iterator moves, and a function gets its name when that is read. Only its owner knows of all writes.
        const flags = +(!!site.isWritten || site.home === "caller" || site.kind === "other" || site.kind === "closure");
        return {
          ...site,
          r,
          bits: depth | (HOMES.indexOf(site.home) << 2) | ((site.result ?? 0) << 4) | (flags << 6) | (r << 8),
        };
      },
    ),
  );
  const [byRegister, byLoop] = [Map.groupBy(sites, ({ r }) => r), Map.groupBy(sites, ({ loop }) => loop)];
  const [isUsed, unreached] = [flow.uses.slice(), new Set(unreachedBlocksOf(idOf(fn)))];
  let index = 0;
  for (const b of flow.blocks) {
    const out: RegInstr[] = [];
    /** What has been tested since the register was set. */
    const tested = new Map<Reg, number>();
    let callees: string | undefined;
    let isReached = true;
    for (const i of b.instrs) {
      const [fact, where] = [facts.at(index++), i.node.start];
      function add(args: Reg[], ...x: Doubt) {
        for (const r of args) flow.uses[r]++;
        out.push({ op: "doubt", x, args, dst: -1, site: i.site, node: i.node });
      }
      function test(r: Reg, known: Known, role: number, mayBeDropped = false) {
        const may = known.may | (role === SUBJECT ? MAY.undefined | MAY.null : 0);
        const isValue = r !== undefined && !(flow.types[r] & WORD) && !(may & MAY.word);
        if (!isValue || (flow.constants[r] && role !== RETURNED)) return;
        const bits = may | (KINDS.indexOf(known.kind) << 16) | (+known.isPlain << 21);
        const saysMore = (bits | MAY.hole) !== UNKNOWN.may && (bits & tested.get(r)!) !== tested.get(r);
        if (saysMore || bits >> 16 > tested.get(r)! >> 16 || (mayBeDropped && flow.types[r] & OBJECT))
          (add([r], "doubt", bits | (role << 24), where), tested.set(r, bits));
        if (known.struct) add([r], "doubt_struct", known.struct, where);
        if (known.functions && may & MAY.function && role !== SUBJECT)
          add([r], "doubt_function", idsOf(known.functions), where);
      }

      if (i === b.instrs[0]) {
        // Otherwise a caller may have no facts.
        const flags = +(facts.hasKnownCallers && DOUBTS === 1) | (+facts.cannotRecurse << 1);
        const more = (+!isTested << 3) | (+flow.lowering.part.isSystem << 4);
        if (b === flow.resume) add([frame], "doubt_entry", idOf(fn), more, fn.node.start);
        else if (!b.id) add([], "doubt_entry", 0, idOf(fn), flags | more, fn.node.start);
        if (b.preds.some(p => p.handler === b)) add([], "doubt_made", 0, 0, 0);
        for (const { bits } of byLoop.get(b.id) ?? []) add([], "doubt_site", 0, bits, where, 1);
      }
      if (isReached && (!fact.isReached || unreached.has(b.id)))
        (add([], "doubt", 0, REACHED << 24, where), (isReached = false));
      const planned = byRegister.get(i.dst) ?? [];
      for (const { bits, maker, callee = 0 } of planned)
        if (callee && maker !== i.op) add([i.args[1]], "doubt_site", bits, where, callee);
        else add([], "doubt_site", 0, bits, where, callee);
      if (isReached && isTested) {
        // A register may outlive its object, as long as it is not used.
        if (sites.length && i.op !== "mov") for (const r of i.args) test(r, UNKNOWN, OPERAND, true);
        if (HAS_SUBJECT.has(i.op)) test(i.args[+(i.op === "call")], fact.subject, SUBJECT);
        if (i.op === "ret" && !flow.resume) test(i.args[0], facts.result, RETURNED);
        if ((fact.slot !== undefined || fact.isAbsent) && typeof flow.constants[i.args[1]]?.x === "string") {
          const claim = fact.isAbsent ? 0 : 4 * (fact.slot! + 1) + 2 * +(i.op === "set") + +fact.isInline;
          // The runtime has a hidden accessor for this.
          if (claim || flow.constants[i.args[1]]!.x !== "lastIndex") add(i.args.slice(0, 2), "doubt_key", claim, where);
        }
        if (fact.callees && (i.op === "call" || i.op === "new"))
          test(i.args[0], { ...UNKNOWN, functions: fact.callees }, CALLEE);
      }
      const expected = isReached && fact.callees;
      if (MAY_CALL.has(i.op) && isTested && callees !== (callees = `${expected}`))
        add([], "doubt_calls", expected ? idsOf(expected) : 0, where);
      if (i.op === "ret" || i.op === "suspend") add([], "doubt_exit", +(i.op === "suspend"));
      out.push(i);
      if (planned.length) {
        const from =
          i.op === "call"
            ? [i.args[1], i.args[0]]
            : i.op === "runtime" && !/^(cell|record|clone)$/.test(i.x)
              ? i.args.slice(0, 1)
              : [];
        if (from.some(r => flow.types[r] & WORD) || (i.op === "runtime" && flow.constants[from[0]])) from.length = 0;
        add([i.dst, ...from], "doubt_made", ...[0, 0].slice(from.length));
      }
      if (i.op === "frame" && sites.length) add([i.dst], "doubt_frame");
      tested.delete(i.dst);
      if (isReached && isTested && isUsed[i.dst] && (FETCHES.has(i.op) || COMPUTES.has(i.op)))
        test(i.dst, fact.result, RESULT, FETCHES.has(i.op));
      // The program never gets hold of these, so the runtime uses them over and over.
      const isShared =
        i.x === "shared_pattern" ||
        i.x === "next_pair" ||
        /^p(delegateStep|namesOf|firstNames)$/.test(flow.constants[i.args[0]]?.x?.name);
      const isValue = isUsed[i.dst] && flow.types[i.dst] & OBJECT && !(flow.types[i.dst] & WORD);
      if (
        isReached &&
        isTested &&
        isValue &&
        isFollowed &&
        !isShared &&
        fact.origins &&
        // What a built-in sends to the engine comes by the system library first, without having escaped.
        !(fact.origins & 1 && flow.lowering.part.isSystem) &&
        ~fact.origins &&
        (FETCHES.has(i.op) || MAKES.has(i.op))
      )
        add([i.dst], "doubt_origins", fact.origins >>> 0, where);
    }
    b.instrs = out;
  }
}
