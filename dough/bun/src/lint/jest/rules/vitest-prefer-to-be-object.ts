"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, isText } from "../../../../rust/bytes.ts";
import { pinned } from "../../../../rust/vec.ts";
import { letters } from "dough";
import { ExprExpr as Expr, ExprKindTag } from "../../../ahead.ts";
import { slice } from "../../ast/index.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerReplace } from "../../fix.ts";
import {
  ParsedJestFnCallKind,
  type PossibleCall,
  PossibleJestNode,
  Runner,
  VITEST,
  isTest,
  noteTurns,
  parseJestFnCall,
  possibleJestNodes,
} from "../jest.ts";
import { Fixable, Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import { Span } from "../../span.ts";
import { OBJECT_BIT } from "../../tables.ts";
import { bitOfName } from "../../../model/lint/source.ts";
import { BinOp } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

const EXPECT_TYPE_OF_BIT: u32 = bitOfName("expectTypeOf");

/** This rule enforces using `toBeObject()` to check if a value is of type `Object`. */
export class PreferToBeObject implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Vitest, "prefer-to-be-object", Kind.Suggestion).withFixable(Fixable.Code);
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  static new(given: Lasting<Json[]>): PreferToBeObject {
    return new PreferToBeObject();
  }

  start(file: File): true | null {
    return (mentionsBit(file, EXPECT_TYPE_OF_BIT) && mentionsBit(file, OBJECT_BIT) && isTest(file, VITEST)) || null;
  }

  finish(cx: Pinned<Cx<PreferToBeObject>>): void {
    const it = possibleJestNodes(cx.base.file, Runner.Vitest);
    const bytess: [Lasting<Bytes[]>, Lasting<PossibleCall[]>] = it !== null ? [it.originals.all(), it.calls.all()] : [[], []];
    const [originals, calls] = bytess;
    for (const call of calls) {
      const node = PossibleJestNode.of(cx.base.file, Runner.Vitest, originals, call);
      run(node, cx);
    }
  }
}

const PREFER_TO_BE_OBJECT: Message = Message.new("", "Prefer `toBeObject()` for object assertions");

function isObject(e: Expr): boolean {
  "use inline";
  return e.isIdent("Object") && !e.isParenthesized();
}

function run(possibleVitestNode: Pinned<PossibleJestNode>, cx: Pinned<Cx<PreferToBeObject>>): void {
  const node = possibleVitestNode.node;
  const jestFnCall = parseJestFnCall(cx.base.file, possibleVitestNode);
  if (!(jestFnCall !== null && jestFnCall.kind === ParsedJestFnCallKind.ExpectTypeOf)) return;
  const parsedExpectCall = jestFnCall.value;
  const matcher = parsedExpectCall.matcher();
  if (matcher === null) return;
  const name = matcher.getName();
  if (name !== null && isText(name, "toBeInstanceOf") && parsedExpectCall.args.getLen(Expr) === 1) {
    const expr = parsedExpectCall.args.first(Expr);
    if (expr !== null && isObject(expr)) {
      noteTurns(cx.base.file, Runner.Vitest);
      const gone = pinned(
        cx
          .report(matcher.span, PREFER_TO_BE_OBJECT)
          .fix((fixer: File): Pinned<Fix> => pinned(fixerReplace(fixer, Span.new(matcher.span.start, node.span().end), "toBeObject()"))),
      );
      gone.drop();
      return;
    }
  }
  let isFalsy: boolean;
  if (name !== null && isText(name, "toBeTruthy")) isFalsy = false;
  else if (name !== null && isText(name, "toBeFalsy")) isFalsy = true;
  else return;
  const isFalsy22 = isFalsy;
  // `expectTypeOf(a instanceof Object).toBeTruthy()`. The argument can have one pair of parentheses.
  const parentCallExpr = parsedExpectCall.head.parent;
  if (parentCallExpr !== null) {
    const call = parentCallExpr.asCall();
    const binaryExpr = call !== null ? call.args().first(Expr) : null;
    if (binaryExpr !== null) {
      const kind = binaryExpr.kind();
      if (kind.kind === ExprKindTag.Binary && kind.op === BinOp.Instanceof) {
        const { left, right } = kind;
        const rest = binaryExpr.parens();
        if (rest.length <= 1 && isObject(right)) {
          noteTurns(cx.base.file, Runner.Vitest);
          const gone = pinned(
            cx.report(matcher.span, PREFER_TO_BE_OBJECT).fix((fixer: File): Pinned<Fix> => {
              const found = parsedExpectCall.modifierIndices.all().some(item => {
                if (item >= parsedExpectCall.members.length) return false;
                return parsedExpectCall.members.room[item].isNameEqual("not");
              });
              const code = slice(fixer, Span.new(node.span().start, left.outerSpan().end));
              const code2 = slice(fixer, Span.new(binaryExpr.span().end, parentCallExpr.span().end));
              const code3 = isFalsy22 !== found ? letters(".not") : NOTHING;
              const buf = pinned(new Buf());
              const bytess: Lasting<Bytes[]> = [code, code2, code3, letters(".toBeObject()")];
              for (const item of [code, code2, code3, letters(".toBeObject()")] as const) buf.add(item);
              return fixerReplace<Expr, Pinned<Buf>>(fixer, node, buf);
            }),
          );
          gone.drop();
        }
      }
    }
  }
}
