"use on demand";
"use among threads";
import { Buf, concat } from "../../../../rust/buf.ts";
import { bytesNear, isText } from "../../../../rust/bytes.ts";
import { shownFloat64 } from "../../../../rust/formatting.ts";
import { pinned } from "../../../../rust/vec.ts";
import { letters } from "dough";
import { type Expr, ExprKindTag } from "../../ast/expr.ts";
import type { Name } from "../../ast/name.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerReplace } from "../../fix.ts";
import { mentionBits_4, mentionsAny } from "../jest.ts";
import { asMemberExpression, staticPropertyInfo } from "../../oxlint/ast-util.ts";
import { Fixable, Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Reference, referenceList } from "../../semantic/index.ts";
import { mentionsBit } from "../../source.ts";
import type { Span } from "../../span.ts";
import { bitOfName } from "../../../model/lint/source.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

const JASMINE_BIT: u32 = bitOfName("jasmine");
const SPY_ON_OR_SPY_ON_PROPERTY_ETC_BITS: [u32, u32, u32, u32] = mentionBits_4(["spyOn", "spyOnProperty", "fail", "pending"]);

const NARROW_TABLE_20: Lasting<u32[]> = [
  SPY_ON_OR_SPY_ON_PROPERTY_ETC_BITS[0],
  SPY_ON_OR_SPY_ON_PROPERTY_ETC_BITS[1],
  SPY_ON_OR_SPY_ON_PROPERTY_ETC_BITS[2],
  SPY_ON_OR_SPY_ON_PROPERTY_ETC_BITS[3],
];

/**
 * This rule reports on any usage of Jasmine globals, which are not ported to Jest, and suggests alternatives from Jest's own
 * API.
 */
export class NoJasmineGlobals implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Jest, "no-jasmine-globals", Kind.Suggestion).withFixable(Fixable.Code);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Assign, ExprTag.Call]).finish();
  }

  static new(given: Lasting<Json[]>): NoJasmineGlobals {
    return new NoJasmineGlobals();
  }

  narrow(file: File): On {
    let on: Pinned<On> = On.new();
    if (mentionsAny(file, NARROW_TABLE_20)) on = on.finish();
    if (!mentionsBit(file, JASMINE_BIT)) return on.copy();
    return on.withExprs([ExprTag.Assign]).withExprs([ExprTag.Call]);
  }

  onExpr(expr: Expr, cx: Pinned<Cx<NoJasmineGlobals>>): void {
    "use inline";
    const tag = expr.tag();
    if (tag === ExprTag.Assign) {
      this.assign(expr, cx);
      return;
    }
    if (tag === ExprTag.Call) this.withCall(expr, cx);
  }

  finish(cx: Pinned<Cx<NoJasmineGlobals>>): void {
    const all: Lasting<[string, string, string][]> = [
      NON_JASMINE_PROPERTY_NAMES[0],
      NON_JASMINE_PROPERTY_NAMES[1],
      NON_JASMINE_PROPERTY_NAMES[2],
      NON_JASMINE_PROPERTY_NAMES[3],
    ];
    for (const item of all) {
      if (!mentionsBit(cx.base.file, bitOfName(item[0]))) continue;
      const [name, what, help] = item;
      const unresolvedNamed = referenceList(cx.base.file).unresolvedNamed(cx.base.file.atoms.intern(bytesNear(name)));
      const list = referenceList(cx.base.file).all.all();
      for (const item of unresolvedNamed) {
        const reference = new Reference(cx.base.file, list[item]);
        cx.report(reference.span(), ILLEGAL_USAGE).data("what", what).helpString(help).drop();
      }
    }
  }

  assign(expr: Expr, cx: Pinned<Cx<NoJasmineGlobals>>): void {
    const kind = expr.kind();
    if (kind.kind === ExprKindTag.Assign) {
      const { target, value } = kind;
      const jasminePropertyName = getJasminePropertyName(target);
      if (jasminePropertyName !== null) {
        const [span, propertyName] = jasminePropertyName;
        if (!expr.isAssignmentTarget()) {
          const report = pinned(cx.report(span, ILLEGAL_USAGE).data("what", "jasmine global").helpString(COMMON_HELP_TEXT));
          let reportLives = true;
          try {
            // `jasmine.DEFAULT_TIMEOUT_INTERVAL = 5000` becomes `jest.setTimeout(5000)`.
            if (propertyName.is("DEFAULT_TIMEOUT_INTERVAL")) {
              const kind = value.kind();
              if (kind.kind === ExprKindTag.Number) {
                const number = kind.value;
                if (!value.isParenthesized()) {
                  reportLives = false;
                  report
                    .fix((fixer: File): Pinned<Fix> => fixerReplace(fixer, expr, `jest.setTimeout(${shownFloat64(number, null)})`))
                    .drop();
                  return;
                }
              }
            }
            return;
          } finally {
            if (reportLives) report.drop();
          }
        }
      }
    }
  }

  withCall(expr: Expr, cx: Pinned<Cx<NoJasmineGlobals>>): void {
    const callee = expr.callee();
    const memberExpr = callee !== null ? asMemberExpression(callee) : null;
    if (memberExpr !== null) {
      const jasminePropertyName = getJasminePropertyName(memberExpr);
      if (jasminePropertyName !== null) {
        const [span, propertyName] = jasminePropertyName;
        const object = memberExpr.object();
        if (object !== null) {
          const report = pinned(cx.report(span, ILLEGAL_USAGE));
          let reportLives = true;
          try {
            const bytes = propertyName.bytes();
            if (
              isText(bytes, "any") ||
              isText(bytes, "anything") ||
              isText(bytes, "arrayContaining") ||
              isText(bytes, "objectContaining") ||
              isText(bytes, "stringMatching")
            ) {
              // `expect` has the same methods.
              reportLives = false;
              const gone = pinned(
                report
                  .data<Pinned<Buf>>("what", concat(letters("`"), propertyName.bytes(), letters("`")))
                  .data<Pinned<Buf>>("api", concat(letters("expect."), propertyName.bytes()))
                  .fix(fixer => pinned(fixerReplace(fixer, object, "expect"))),
              );
              gone.drop();
            } else if (isText(bytes, "addMatchers") || isText(bytes, "createSpy")) {
              reportLives = false;
              report
                .data<Pinned<Buf>>("what", concat(letters("`"), propertyName.bytes(), letters("`")))
                .data("api", propertyName.is("createSpy") ? "jest.fn" : "expect.extend")
                .drop();
            } else {
              reportLives = false;
              report.data("what", "jasmine global").helpString(COMMON_HELP_TEXT).drop();
            }
            return;
          } finally {
            if (reportLives) report.drop();
          }
        }
      }
    }
  }

  start(given: File): true | null {
    return true;
  }
}

/** The quotes are part of oxlint's message. */
const ILLEGAL_USAGE: Message = Message.new("", '"Illegal usage of {{what}}"');

/** (name, `{{what}}` in the message, `help` text) */
const NON_JASMINE_PROPERTY_NAMES: [[string, string, string], [string, string, string], [string, string, string], [string, string, string]] =
  [
    ["spyOn", "global spyOn", '"prefer use Jest own API `jest.spyOn`"'],
    ["spyOnProperty", "global spyOnProperty", '"prefer use Jest own API `jest.spyOn`"'],
    ["fail", "`fail`", '"prefer throwing an error, or the `done.fail` callback"'],
    ["pending", "`pending`,", '"prefer explicitly skipping a test using `test.skip`"'],
  ];

const COMMON_HELP_TEXT: string = '"prefer using Jest\'s own API"';

/** For `jasmine.a` and `jasmine["a"]`, returns the span of `a` and its name. */
function getJasminePropertyName(memberExpr: Expr): [Span, Name] | null {
  "use inline";
  const it = memberExpr.object();
  if (!(it !== null && it.isIdent("jasmine") && !it.isParenthesized())) return null;
  return staticPropertyInfo(memberExpr);
}
