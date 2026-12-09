"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, cut } from "../../../../rust/bytes.ts";
import { caught } from "../../../../rust/core.ts";
import { boxed } from "../../../../rust/pointers.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { ch, swap } from "dough";
import { indexOfCharUsize } from "../../../bun-core/string/immutable.ts";
import { type Call, Expr } from "../../ast/expr.ts";
import { slice } from "../../ast/index.ts";
import type { Cx } from "../../context.ts";
import { runOnRegexNode } from "../../oxlint/regex-pattern.ts";
import { AssertionKind, type Ast, type Node, NodeType, RegexAstKindKind } from "../../regex/ast.ts";
import { parsePattern } from "../../regex/parser.ts";
import { Mode, Options, ThrownValidatorSyntaxError } from "../../regex/validator.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { type Scope, fileScope } from "../../semantic/index.ts";
import { mentionsBit } from "../../source.ts";
import type { Span } from "../../span.ts";
import { REG_EXP_BIT } from "../../tables.ts";
import { getStringIfConstant } from "../../utils/eslint-utils/get-string-if-constant.ts";
import { ReferenceTracker, TRACE_MAP_EMPTY_Unit, TraceMap, TraceMapAsTrace } from "../../utils/eslint-utils/reference-tracker.ts";
import { type Cow, cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow useless backreferences in regular expressions. */
export class NoUselessBackreference implements Value {
  static get META(): Pinned<Meta> {
    return Meta.eslint("no-useless-backreference", Kind.Problem).recommended();
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Regex, ExprTag.New]).callsNamed(["RegExp"]).finish();
  }

  static new(given: Lasting<Json[]>): NoUselessBackreference {
    return new NoUselessBackreference();
  }

  narrow(file: File): On {
    const on = pinned(On.new().withExprs([ExprTag.Regex]));
    const bit = mentionsBit(file, REG_EXP_BIT);
    const isOxlint = file.language.isOxlint;
    if (!bit) return on.copy();
    if (bit && isOxlint) return on.withExprs([ExprTag.New]).callsNamed(["RegExp"]);
    // Finding the calls requires resolving every name in the file.
    return on.finish();
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoUselessBackreference>>): void {
    // oxlint only reads a pattern written directly in the `RegExp` call, and points at the backreference.
    if (cx.base.file.language.isOxlint) {
      const pattern = runOnRegexNode(e);
      if (pattern !== null) {
        const reportSpan = (it: Node): Span => pattern.withSpan(it.start(), it.end());
        checkPattern(pattern.getText(), pattern.mode, reportSpan, it => Buf.of(slice(cx.base.file, reportSpan(it))), cx);
      }
      return;
    }
    const literal = e.asRegex();
    if (literal !== null) checkRegex(e, literal.pattern(), literal.flags(), cx);
  }

  finish(cx: Pinned<Cx<NoUselessBackreference>>): void {
    const file = cx.base.file;
    const scope: Scope | null = fileScope(file);
    for (const item of ReferenceTracker.new(file)
      .iterateGlobalReferences(new TraceMapAsTrace(boxed(TRACE_MAP)))
      .all()) {
      const node: Expr | null = item.expr();
      const call: Call | null = item.getCall();
      if (!(node !== null && call !== null)) continue;
      const f = (i: usize): Cow<Bytes, Pinned<Buf>> | null => {
        const expr = call.args().get(i, Expr);
        if (expr === null) return null;
        return getStringIfConstant(expr, scope);
      };
      const pattern: Cow<Bytes, Pinned<Buf>> | null = f(0);
      if (pattern !== null) {
        const bytes = cowDeref_U8s(pattern);
        const f2 = (i: usize): Cow<Bytes, Pinned<Buf>> | null => {
          const expr = call.args().get(i, Expr);
          if (expr === null) return null;
          return getStringIfConstant(expr, scope);
        };
        const cow: Cow<Bytes, Pinned<Buf>> | null = f2(1);
        checkRegex(node, bytes, cow !== null ? cowDeref_U8s(cow) : NOTHING, cx);
      }
    }
  }

  start(given: File): true | null {
    return true;
  }
}

const NESTED: Message = Message.new(
  "nested",
  "Backreference '{{ bref }}' will be ignored. It references group '{{ group }}'{{ otherGroups }} from within that group.",
);

const FORWARD: Message = Message.new(
  "forward",
  "Backreference '{{ bref }}' will be ignored. It references group '{{ group }}'{{ otherGroups }} which appears later in the pattern.",
);

const BACKWARD: Message = Message.new(
  "backward",
  "Backreference '{{ bref }}' will be ignored. It references group '{{ group }}'{{ otherGroups }} which appears before in the same lookbehind.",
);

const DISJUNCTIVE: Message = Message.new(
  "disjunctive",
  "Backreference '{{ bref }}' will be ignored. It references group '{{ group }}'{{ otherGroups }} which is in another alternative.",
);

const INTO_NEGATIVE_LOOKAROUND: Message = Message.new(
  "intoNegativeLookaround",
  "Backreference '{{ bref }}' will be ignored. It references group '{{ group }}'{{ otherGroups }} which is in a negative lookaround.",
);

const TRACE_MAP: TraceMap = TraceMap.new([["RegExp", TRACE_MAP_EMPTY_Unit.withCall(true).withConstruct(true)]]);

class Lookaround implements Value {
  constructor(
    readonly isLookbehind: boolean,
    readonly isNegative: boolean,
  ) {}
}

function asLookaround(node: Node): Lookaround | null {
  const kind = node.kind();
  if (kind.kind === RegexAstKindKind.Assertion && kind.value.kind === AssertionKind.Lookahead) {
    return new Lookaround(false, kind.value.negate);
  }
  if (kind.kind === RegexAstKindKind.Assertion && kind.value.kind === AssertionKind.Lookbehind) {
    return new Lookaround(true, kind.value.negate);
  }
  return null;
}

/** Returns the reason why `group` can't have captured anything when `bref`, which refers to it, is matched. */
function problemOf(bref: Node, group: Node): Message | null {
  // Only `bref`'s ancestors span its whole range.
  if (group.start() <= bref.start() && bref.end() <= group.end() && !group.eq(bref)) return NESTED;
  // Walk up from the group to the lowest common ancestor. `belowCommon` is the last node before it.
  let belowCommon = group;
  let isInNegativeLookaround: boolean = false;
  const iterator = pinned(group.ancestors());
  let common: Node | null = null;
  for (let ancestor = iterator.iteratorNext(); ancestor !== null; ancestor = iterator.iteratorNext()) {
    if (ancestor.start() <= bref.start() && bref.end() <= ancestor.end() && !ancestor.eq(bref)) {
      common = ancestor;
      break;
    }
    const lookaround = asLookaround(ancestor);
    isInNegativeLookaround ||= lookaround !== null && lookaround.isNegative;
    belowCommon = ancestor;
  }
  if (common === null) return null;
  if (belowCommon.ty() === NodeType.Alternative) return DISJUNCTIVE;
  const ancestors = pinned(common.ancestors());
  let lookaround: Lookaround | null = null;
  outer: {
    for (const item of [common] as const) {
      const lookaround2 = asLookaround(item);
      if (lookaround2 !== null) {
        lookaround = lookaround2;
        break outer;
      }
    }
    for (let next = ancestors.iteratorNext(); next !== null; next = ancestors.iteratorNext()) {
      const nextLookaround = asLookaround(next);
      if (nextLookaround !== null) {
        lookaround = nextLookaround;
        break outer;
      }
    }
  }
  const isMatchingBackward = lookaround !== null && lookaround.isLookbehind;
  if (!isMatchingBackward && bref.end() <= group.start()) return FORWARD;
  if (isMatchingBackward && group.end() <= bref.start()) return BACKWARD;
  return isInNegativeLookaround ? INTO_NEGATIVE_LOOKAROUND : null;
}

/** Fast check: true if some `\` in `pattern` is followed by a character that can continue a backreference. */
function mayHaveBackreference(pattern: Bytes): boolean {
  let rest = pattern;
  for (;;) {
    const at = indexOfCharUsize(rest, ch("\\"));
    if (at === null) break;
    const at2 = at + 1;
    if (at2 < rest.length && ((rest[at2] >= 49 && rest[at2] <= 57) || rest[at2] === 107)) return true;
    const from = at + 1;
    rest = from <= rest.length ? cut(rest, from) : NOTHING;
  }
  return false;
}

/** `node` is the regular expression: a literal, or a call to `RegExp`. */
function checkRegex(node: Expr, pattern: Bytes, flags: Bytes, cx: Pinned<Cx<NoUselessBackreference>>): void {
  checkPattern(
    pattern,
    Mode.fromFlags(flags),
    given => node.span(),
    it => Buf.of(it.raw()),
    cx,
  );
}

/**
 * `reportSpan` returns the span to report for a backreference. `displayText` returns the text that the message shows
 * for a backreference or a group.
 */
function checkPattern(
  pattern: Bytes,
  mode: Mode,
  reportSpan: (a: Node) => Span,
  displayText: (a: Node) => Pinned<Buf>,
  cx: Pinned<Cx<NoUselessBackreference>>,
): void {
  if (!mayHaveBackreference(pattern)) return;
  const ast = caught((): Pinned<Ast> => parsePattern(pattern, mode, Options.default()), ThrownValidatorSyntaxError);
  if (!!(ast instanceof ThrownValidatorSyntaxError)) return;
  const iterator = pinned(ast.getRoot().descendants());
  for (;;) {
    const bref = iterator.next();
    if (bref === null) break;
    const kind = bref.kind();
    if (kind.kind !== RegexAstKindKind.Backreference) continue;
    const resolved = kind.resolved;
    const problems = pinned(new Vec<[Message, Node]>(72));
    const resolvedIterator = pinned(resolved.iter());
    for (let next = resolvedIterator.next(); next !== null; next = resolvedIterator.next()) {
      const f = (group: Node): [Message, Node] | null => {
        const problem = problemOf(bref, group);
        if (problem === null) return null;
        return [problem, group];
      };
      const message = f(next);
      if (message === null) break;
      problems.push(message);
    }
    if (problems.length !== resolved.len()) continue;
    // Groups in other alternatives don't matter if there's one in the same alternative.
    if (problems.all().some(x => x[0].id !== DISJUNCTIVE.id)) {
      let kept = 0;
      for (let i = 0; i < problems.length; i++) if (problems.room[i][0].id !== DISJUNCTIVE.id) swap(problems.room, kept++, i);
      problems.length = kept;
    }
    if (problems.length === 0) continue;
    const message = problems.room[0][0];
    const group = problems.room[0][1];
    const count = problems.length - 1;
    const otherGroups = count === 0 ? "" : count === 1 ? " and another group" : ` and other ${count} groups`;
    cx.report(reportSpan(bref), message)
      .data("bref", displayText(bref))
      .data("group", displayText(group))
      .data("otherGroups", otherGroups)
      .drop();
  }
}
