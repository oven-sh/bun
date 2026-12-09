"use on demand";
"use among threads";
import { Buf, concat } from "../../../../rust/buf.ts";
import { bytesNear } from "../../../../rust/bytes.ts";
import { pinned } from "../../../../rust/vec.ts";
import { letters } from "dough";
import type { Expr } from "../../ast/expr.ts";
import { slice } from "../../ast/index.ts";
import type { Name } from "../../ast/name.ts";
import { nodeAsExpr } from "../../ast/node.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerInsertAfter, fixerInsertBefore, fixerReplace } from "../../fix.ts";
import { objectBoolOr, optionsObject } from "../../options.ts";
import { asMemberExpression, isGlobalReference, staticPropertyName } from "../../oxlint/ast-util.ts";
import { Fixable, Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Reference, referenceList } from "../../semantic/index.ts";
import { fileNameOf, findName } from "../../source.ts";
import { Span } from "../../span.ts";
import { TIMER_NAME_TABLE } from "./tables.ts";
import { GLOBAL_OBJECT_NAMES, isUnaryExpression } from "../unicorn.ts";
import { AncestorMemo } from "../../utils/ancestor-memo.ts";
import { ExprTag, PropKind, UnOp } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

const FUNCTIONS: [string, string, string, string] = ["isNaN", "isFinite", "parseFloat", "parseInt"];
const ON_TABLE_20: Lasting<string[]> = [FUNCTIONS[0], FUNCTIONS[1], FUNCTIONS[2], FUNCTIONS[3]];

/**
 * Disallows use of `parseInt()`, `parseFloat()`, `isNaN()`, `isFinite()`, `NaN`, `Infinity` and `-Infinity` as global
 * variables.
 */
export class PreferNumberProperties implements Value {
  constructor(
    readonly checkInfinity: boolean,
    readonly checkNan: boolean,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Unicorn, "prefer-number-properties", Kind.Suggestion).withFixable(Fixable.Code);
  }

  static get ON(): Pinned<On> {
    return On.new().membersNamed(["NaN", "Infinity"]).withExprs([ExprTag.Index]).callsNamed(ON_TABLE_20).finish();
  }

  static new(options: Lasting<Json[]>): PreferNumberProperties {
    "use inline";
    const options2 = optionsObject(options, 0);
    return new PreferNumberProperties(objectBoolOr(options2, "checkInfinity", false), objectBoolOr(options2, "checkNaN", true));
  }

  narrow(file: File): On {
    const hasConstants = (this.checkNan && findName(file, "NaN") !== null) || (this.checkInfinity && findName(file, "Infinity") !== null);
    const all: Lasting<string[]> = [FUNCTIONS[0], FUNCTIONS[1], FUNCTIONS[2], FUNCTIONS[3]];
    const hasFunctions = all.some(x => findName(file, x) !== null);
    let on: Pinned<On> = On.new();
    if (hasConstants) {
      const all: Lasting<string[]> = [GLOBAL_OBJECT_NAMES[0], GLOBAL_OBJECT_NAMES[1], GLOBAL_OBJECT_NAMES[2], GLOBAL_OBJECT_NAMES[3]];
      if (all.some(x => findName(file, x) !== null)) on = on.withExprs([ExprTag.Dot, ExprTag.Index]);
    }
    if (hasFunctions) on = on.withExprs([ExprTag.Call]);
    if (hasConstants || hasFunctions) on = on.finish();
    return on.copy();
  }

  start(file: File): Pinned<State> | null {
    return new State(AncestorMemo.default(), [
      fileNameOf(file, FUNCTIONS[0]),
      fileNameOf(file, FUNCTIONS[1]),
      fileNameOf(file, FUNCTIONS[2]),
      fileNameOf(file, FUNCTIONS[3]),
    ]);
  }

  onExpr(e: Expr, cx: Pinned<Cx<PreferNumberProperties, Pinned<State>>>): void {
    "use inline";
    const tag = e.tag();
    if (tag === ExprTag.Dot || tag === ExprTag.Index) {
      this.checkMember(e, cx);
      return;
    }
    if (tag === ExprTag.Call) this.checkCall(e, cx);
  }

  /** `NaN`, `Infinity`, `{ parseInt }`, `{ a: parseInt }` */
  finish(cx: Pinned<Cx<PreferNumberProperties, Pinned<State>>>): void {
    const file = cx.base.file;
    const constants: [[string, boolean], [string, boolean]] = [
      ["NaN", this.checkNan],
      ["Infinity", this.checkInfinity],
    ];
    const all: Lasting<[string, boolean][]> = [constants[0], constants[1]];
    for (const item of all) {
      if (!(item[1] && findName(file, item[0]) !== null)) continue;
      const name = item[0];
      const unresolvedNamed = referenceList(file).unresolvedNamed(file.atoms.intern(bytesNear(name)));
      const list = referenceList(file).all.all();
      for (const item of unresolvedNamed) {
        const reference = new Reference(file, list[item]);
        if (reference.isJsxPragma()) continue;
        const span = reference.span();
        const expr = reference.expr();
        const isShorthand = (expr !== null ? isShorthandOfObjectProperty(expr) : null) === true;
        const report = pinned(cx.report(span, PREFER_NUMBER_PROPERTIES).data("method_name", name));
        const nearestUnary = cx.state.nearestUnary;
        const gone = pinned(
          report.fix((fixer: File): Pinned<Fix> => {
            if (name === "NaN") return pinned(fixerInsertBefore(fixer, span, isShorthand ? "NaN: Number." : "Number."));
            const isUnary = (given: Node, parent: Node): Expr | null => {
              const expr = nodeAsExpr(parent);
              return expr !== null && isUnaryExpression(expr) ? expr : null;
            };
            const unary = nearestUnary.find(reference.node(), isUnary);
            const negation = unary !== null && unary.unaryOp() === UnOp.Minus ? unary : null;
            if (negation !== null && isShorthand) return pinned(fixerInsertAfter(fixer, span, ": Number.NEGATIVE_INFINITY"));
            if (negation === null && isShorthand) return pinned(fixerInsertAfter(fixer, span, ": Number.POSITIVE_INFINITY"));
            if (negation !== null && !isShorthand) return pinned(fixerReplace(fixer, negation, "Number.NEGATIVE_INFINITY"));
            return pinned(fixerReplace(fixer, span, "Number.POSITIVE_INFINITY"));
          }),
        );
        gone.drop();
      }
    }
    const all2: Lasting<string[]> = [FUNCTIONS[0], FUNCTIONS[1], FUNCTIONS[2], FUNCTIONS[3]];
    for (const name of all2) {
      if (findName(file, name) === null) continue;
      const unresolvedNamed = referenceList(file).unresolvedNamed(file.atoms.intern(bytesNear(name)));
      const list = referenceList(file).all.all();
      for (const item of unresolvedNamed) {
        const reference = new Reference(file, list[item]);
        const expr = reference.expr();
        const isShorthand = expr !== null ? isShorthandOfObjectProperty(expr) : null;
        if (isShorthand === null) continue;
        const span = reference.span();
        const report = pinned(cx.report(span, PREFER_NUMBER_PROPERTIES).data("method_name", name));
        let reportLives = true;
        try {
          const fix = (fixer: File): Pinned<Fix> => {
            if (isShorthand) return pinned(fixerInsertBefore(fixer, span, [name, ": Number."].join("")));
            return pinned(fixerInsertBefore(fixer, span, "Number."));
          };
          if (name === "isNaN" || name === "isFinite") {
            reportLives = false;
            report.fixDangerously(fix).drop();
          } else {
            reportLives = false;
            report.fix(fix).drop();
          }
        } finally {
          if (reportLives) report.drop();
        }
      }
    }
  }

  /** `window.NaN` */
  checkMember(member: Expr, cx: Pinned<Cx<PreferNumberProperties, Pinned<State>>>): void {
    const memberObject = member.object();
    if (memberObject !== null && isGlobalObject(memberObject)) {
      const name = staticPropertyName(member);
      if (
        name !== null &&
        ((this.checkNan && name.is("NaN")) || (this.checkInfinity && name.is("Infinity"))) &&
        !member.isJsxTagName() &&
        !member.isInTypeQuery()
      ) {
        const gone = pinned(
          cx
            .report(member, PREFER_NUMBER_PROPERTIES)
            .calledWith(member)
            .data("method_name", name)
            .fix(fixer => pinned(fixerReplace(fixer, memberObject, "Number"))),
        );
        gone.drop();
      }
    }
  }

  /** `parseInt(a)`, `window.parseInt(a)` */
  checkCall(e: Expr, cx: Pinned<Cx<PreferNumberProperties, Pinned<State>>>): void {
    const callee = e.callee();
    if (callee === null) return;
    const ident = callee.asIdent();
    let name2: Name | null;
    if (ident !== null) {
      name2 = ident;
    } else {
      const memberName = callee.memberName();
      name2 = memberName !== null ? memberName.name : null;
    }
    if (
      (name2 !== null &&
        !(
          name2.eq2(cx.state.functions[0]) ||
          name2.eq2(cx.state.functions[1]) ||
          name2.eq2(cx.state.functions[2]) ||
          name2.eq2(cx.state.functions[3])
        )) ||
      callee.isParenthesized()
    )
      return;
    const calleeName = callee.asIdent();
    let name: Name | null;
    if (calleeName !== null) {
      name = calleeName;
    } else {
      const memberExpression = asMemberExpression(callee);
      let member: Expr | null;
      if (memberExpression !== null) {
        const memberExpressionObject = memberExpression.object();
        member = memberExpressionObject !== null && isGlobalObject(memberExpressionObject) ? memberExpression : null;
      } else {
        member = null;
      }
      name = member !== null ? staticPropertyName(member) : null;
    }
    if (!(name !== null && name.isAny(ON_TABLE_20))) return;
    const name3 = name;
    if (callee.tag() === ExprTag.Ident && !isGlobalReference(callee)) return;
    const report = pinned(cx.report(callee, PREFER_NUMBER_PROPERTIES).calledWith(e).data("method_name", name3));
    let reportLives = true;
    try {
      // Replaces the whole call, so that this fix and `prefer-numeric-literals`' fix overlap and aren't both applied.
      const fix = (fixer: File): Pinned<Fix> => {
        const arguments_ = slice(fixer, Span.after(callee.span(), e.span().end));
        return fixerReplace<Expr, Pinned<Buf>>(fixer, e, concat(letters("Number."), name3.bytes(), arguments_));
      };
      if (name3.isAny(["isNaN", "isFinite"])) {
        reportLives = false;
        report.fixDangerously(fix).drop();
      } else {
        reportLives = false;
        report.fix(fix).drop();
      }
      return;
    } finally {
      if (reportLives) report.drop();
    }
  }
}

const PREFER_NUMBER_PROPERTIES: Message = Message.new("", "Use `Number.{{method_name}}` instead of the global `{{method_name}}`");

export class State implements Value {
  constructor(
    /** Maps a node to the nearest unary expression around it. */
    readonly nearestUnary: Inline<Pinned<AncestorMemo<Expr>>>,
    readonly functions: [Name, Name, Name, Name],
  ) {}

  moved(): State {
    return new State(this.nearestUnary.moved(), this.functions);
  }
}

function isGlobalObject(e: Expr): boolean {
  return e.asIdent()?.isAny(TIMER_NAME_TABLE) === true && !e.isParenthesized();
}

/** If `e` is directly the value or the computed key of an object literal's property, returns whether that's `{ e }`. */
function isShorthandOfObjectProperty(e: Expr): boolean | null {
  const parent = e.parent();
  if (parent.kind !== NodeKind.Prop) return null;
  const prop = parent.value;
  let isObjectProperty: boolean = !e.isParenthesized() && prop.kind() !== PropKind.Spread && !prop.isJsxAttribute();
  if (isObjectProperty) {
    const parent = prop.parent();
    isObjectProperty = parent.kind === NodeKind.Expr && !parent.value.isAssignmentTarget();
  }
  return isObjectProperty ? prop.kind() === PropKind.Shorthand : null;
}
