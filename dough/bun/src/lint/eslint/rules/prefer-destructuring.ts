"use on demand";
"use among threads";
import { Buf, concat } from "../../../../rust/buf.ts";
import { numberFract, numberIsFinite } from "../../../../rust/formatting.ts";
import { pinned } from "../../../../rust/vec.ts";
import { bitOf, letters } from "dough";
import { type Expr, ExprKindTag } from "../../ast/expr.ts";
import { slice } from "../../ast/index.ts";
import type { Name } from "../../ast/name.ts";
import type { VarDecl } from "../../ast/stmt.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerReplace2 } from "../../fix.ts";
import { objectBoolOr, objectHas, objectObject, optionsGet, optionsObject } from "../../options.ts";
import { Fixable, Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { commentsIn, commentsIn_StmtVarDecl } from "../../tokens/index.ts";
import { getPrecedence } from "../../utils/ast-utils.ts";
import { isAssignmentTarget } from "../../utils/estree-compat.ts";
import { ExprTag, VarKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Require destructuring from arrays and/or objects. */
export class PreferDestructuring implements Value {
  constructor(
    readonly config: Config,
    /** An option of typescript-eslint's rule, which oxlint's port of this rule also has. */
    readonly enforceForDeclarationWithTypeAnnotation: boolean,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.eslint("prefer-destructuring", Kind.Suggestion).withFixable(Fixable.Code);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Assign]).varDecls();
  }

  static new(options: Lasting<Json[]>): PreferDestructuring {
    "use inline";
    return new PreferDestructuring(
      Config.new(options),
      objectBoolOr(optionsObject(options, 1), "enforceForDeclarationWithTypeAnnotation", false),
    );
  }

  narrow(file: File): On {
    let on: Pinned<On> = On.new();
    if (isEnabled(this.config.variableDeclarator)) on = on.varDecls();
    if (isEnabled(this.config.assignmentExpression) || file.language.isOxlint) on = on.withExprs([ExprTag.Assign]);
    return on.copy();
  }

  onExpr(e: Expr, cx: Pinned<Cx<PreferDestructuring>>): void {
    const right = e.right();
    if (right !== null && isMember(right)) this.config.checkAssignmentExpression(e, cx, PreferDestructuring);
  }

  onVarDecl(declaration: VarDecl, cx: Pinned<Cx<PreferDestructuring>>): void {
    const init = declaration.init();
    if (!(init !== null && isMember(init))) return;
    const hasTypeAnnotation = cx.base.file.language.isOxlint && declaration.ty() !== null;
    if (!hasTypeAnnotation || this.enforceForDeclarationWithTypeAnnotation) {
      this.config.checkVariableDeclarator(declaration, cx, !hasTypeAnnotation, PreferDestructuring);
    }
  }

  start(given: File): true | null {
    return true;
  }
}

export const PREFER_DESTRUCTURING: Message = Message.new("preferDestructuring", "Use {{type}} destructuring.");
const PRECEDENCE_OF_ASSIGNMENT_EXPR: i32 = 1;

/** Returns `kind` as the message prints it. oxlint capitalizes it. */
function typeInMessage<R>(kind: string, cx: Pinned<Cx<R>>): string {
  "use inline";
  if (!cx.base.file.language.isOxlint) return kind;
  if ((cx.base.file.language.isOxlint as boolean) && kind === "object") return "Object";
  return "Array";
}

/** The kinds of destructuring enforced for one kind of node. */
class Enabled implements Value {
  constructor(
    readonly array: boolean,
    readonly object: boolean,
  ) {}

  static new(object: Lasting<[Pinned<Buf>, Json][]>): Enabled {
    "use inline";
    return new Enabled(objectBoolOr(object, "array", false), objectBoolOr(object, "object", false));
  }
}

/** The options. typescript-eslint's rule of the same name runs this rule after its own checks. */
export class Config implements Value {
  constructor(
    readonly variableDeclarator: Enabled,
    readonly assignmentExpression: Enabled,
    readonly enforceForRenamedProperties: boolean,
  ) {}

  static new(options: Lasting<Json[]>): Config {
    const types = optionsObject(options, 0);
    let variableDeclarator: Enabled;
    let assignmentExpression: Enabled;
    if (optionsGet(options, 0) === null) {
      const all = new Enabled(true, true);
      variableDeclarator = all;
      assignmentExpression = all;
    } else if (objectHas(types, "array") || objectHas(types, "object")) {
      variableDeclarator = Enabled.new(types);
      assignmentExpression = Enabled.new(types);
    } else {
      variableDeclarator = Enabled.new(objectObject(types, "VariableDeclarator"));
      assignmentExpression = Enabled.new(objectObject(types, "AssignmentExpression"));
    }
    return new Config(
      variableDeclarator,
      assignmentExpression,
      objectBoolOr(optionsObject(options, 1), "enforceForRenamedProperties", false),
    );
  }

  /**
   * Returns the kind of destructuring to use instead of assigning `object.property`, or `null` if there's nothing to
   * report. `left` is the target's name, if the target is an identifier.
   */
  performCheck(enabled: Enabled, left: Name | null, property: Property, isPortOfOxlint: boolean): string | null {
    // oxlint's port treats every number as an index, and doesn't report a template.
    if (property.kind === PropertyKind.Computed) {
      const index = property.value;
      const n = index.asNumber();
      if (n !== null && (isPortOfOxlint || (numberIsFinite(+n) && numberFract(+n) === 0))) return enabled.array ? "array" : null;
    }
    const isTemplate = property.kind === PropertyKind.Computed && property.value.tag() === ExprTag.Template;
    if (!enabled.object || (isPortOfOxlint && isTemplate)) return null;
    const hasSameName = propertyIsNamed(property, left);
    return this.enforceForRenamedProperties || hasSameName ? "object" : null;
  }

  /** ESLint's listener for a `VariableDeclarator`. The fix is only offered if `canFix` is true. */
  checkVariableDeclarator<R, RClass extends { readonly META: Pinned<Meta> }>(
    declaration: VarDecl,
    cx: Pinned<Cx<R>>,
    canFix: boolean,
    classOfR: RClass,
  ): void {
    "use noinline";
    const declarationInit = declaration.init();
    const expr = declarationInit !== null ? memberExpression(declarationInit) : null;
    if (expr === null) return;
    const [object, property] = expr;
    const varKind = declaration.varKind();
    if (varKind === VarKind.Using || varKind === VarKind.AwaitUsing) return;
    const left = declaration.pat().asIdent();
    const isPortOfOxlint = cx.base.file.language.isOxlint && classOfR.META.plugin === Plugin.Eslint;
    const kind = this.performCheck(this.variableDeclarator, left, property, isPortOfOxlint);
    if (kind === null) return;
    const hasSameName = propertyIsNamed(property, left);
    // oxlint's port of ESLint's rule points at the initializer, without its parentheses if the names differ.
    const init = declaration.init();
    const location =
      init !== null && isPortOfOxlint && kind === "object" && !hasSameName
        ? init.span()
        : init !== null && isPortOfOxlint
          ? init.outerSpan()
          : declaration.span();
    const report = pinned(
      cx.report(location, PREFER_DESTRUCTURING).claimsVarDecl(declaration).unlessClaimedVarDecl(declaration).calledWith(declaration),
    );
    const report2 = pinned(report.data("type", typeInMessage(kind, cx)).data("kind", kind));
    let report2Lives = true;
    try {
      // oxlint's port also fixes `let x = a["x"]`, doesn't check for comments, and keeps most parentheses.
      if (isPortOfOxlint) {
        if (kind === "object" && hasSameName && declaration.ty() === null) {
          report2Lives = false;
          const gone = pinned(
            report2.fix((fixer: File): Pinned<Fix> => {
              const name = property.kind === PropertyKind.Name ? property.value.bytes() : slice(fixer, property.value.span().shrink(1, 1));
              let needsNoParentheses = !object.isChainRoot();
              if (needsNoParentheses) {
                switch (object.tag()) {
                  case ExprTag.Call:
                  case ExprTag.Ident:
                  case ExprTag.Dot:
                  case ExprTag.Index:
                  case ExprTag.This:
                    needsNoParentheses = true;
                    break;
                  default:
                    needsNoParentheses = false;
                }
              }
              const object2 = needsNoParentheses ? object.span() : object.outerSpan();
              return fixerReplace2<VarDecl, Pinned<Buf>>(
                fixer,
                declaration,
                concat(letters("{"), name, letters("} = "), slice(fixer, object2)),
              );
            }),
          );
          gone.drop();
        }
        return;
      }
      // Only fix `let x = a.x`. ESLint also rewrites `let x: T = a.x`, which drops the `T`.
      if (canFix && declaration.ty() === null && kind === "object" && property.kind === PropertyKind.Name) {
        const name = property.value;
        if (left !== null && left.eq2(name)) {
          report2Lives = false;
          const gone = pinned(
            report2.fix((fixer: File): Pinned<Fix> | null => {
              if (commentsIn_StmtVarDecl(fixer, declaration).sizeHint()[0] > commentsIn(fixer, object).sizeHint()[0]) return null;
              const x = getPrecedence(object) < PRECEDENCE_OF_ASSIGNMENT_EXPR;
              const text = x
                ? pinned(concat(letters("{"), name.bytes(), letters("} = ("), object.text(), letters(")")))
                : pinned(concat(letters("{"), name.bytes(), letters("} = "), object.text()));
              return fixerReplace2<VarDecl, Pinned<Buf>>(fixer, declaration, text);
            }),
          );
          gone.drop();
          return;
        }
      }
      return;
    } finally {
      if (report2Lives) report2.drop();
    }
  }

  /** ESLint's listener for an `AssignmentExpression`. */
  checkAssignmentExpression<R, RClass extends { readonly META: Pinned<Meta> }>(e: Expr, cx: Pinned<Cx<R>>, classOfR: RClass): void {
    "use noinline";
    const assign = e.asAssign();
    if (!(assign !== null && assign[0] === null)) return;
    const target = assign[1];
    const expression = memberExpression(assign[2]);
    if (expression === null) return;
    const property = expression[1];
    const left = target.asIdent();
    const enabled = this.assignmentExpression;
    // In oxlint's port, `enforceForRenamedProperties` only applies to `a = b[c]`, and `a = b["a"]` gets one more
    // report, whatever the options are.
    if (cx.base.file.language.isOxlint && classOfR.META.plugin === Plugin.Eslint) {
      let arrays: usize;
      let objects: usize;
      if (property.kind === PropertyKind.Name) {
        const name = property.value;
        arrays = 0;
        objects = bitOf(enabled.object && left !== null && left.eq2(name));
      } else {
        const index = property.value;
        const kind = index.kind();
        switch (kind.kind) {
          case ExprKindTag.Template:
            arrays = 0;
            objects = 0;
            break;
          case ExprKindTag.Number:
            arrays = bitOf(enabled.array);
            objects = 0;
            break;
          case ExprKindTag.String: {
            const name = kind.value;
            arrays = 0;
            objects = bitOf(this.enforceForRenamedProperties && enabled.object) + bitOf(left !== null && left.eq2(name));
            break;
          }
          default:
            arrays = 0;
            objects = bitOf(this.enforceForRenamedProperties && enabled.object);
        }
      }
      if (arrays + objects === 0 || isAssignmentTarget(e)) return;
      for (let i = 0; i < arrays; i++) {
        const capitalized = "Array" as string;
        const kind = "array" as string;
        cx.report(e, PREFER_DESTRUCTURING).unlessClaimed(e).data("type", capitalized).data("kind", kind).drop();
      }
      for (let i = 0; i < objects; i++) {
        const capitalized = "Object" as string;
        const kind = "object" as string;
        cx.report(e, PREFER_DESTRUCTURING).unlessClaimed(e).data("type", capitalized).data("kind", kind).drop();
      }
      return;
    }
    const kind = this.performCheck(enabled, left, property, false);
    if (kind !== null && !isAssignmentTarget(e)) {
      // A default value in a pattern isn't an assignment.
      cx.report(e, PREFER_DESTRUCTURING).claims(e).unlessClaimed(e).data("type", typeInMessage(kind, cx)).data("kind", kind).drop();
    }
  }
}

/** The `property` of a `MemberExpression`. */
const enum PropertyKind {
  /** `object.name` */
  Name,
  /** `object[index]` */
  Computed,
}
type Property = { readonly kind: PropertyKind.Name; readonly value: Name } | { readonly kind: PropertyKind.Computed; readonly value: Expr };

/** True if it's the name `left`, or a string with that text. */
function propertyIsNamed(self: Property, left: Name | null): boolean {
  if (self.kind === PropertyKind.Name) {
    const name = self.value;
    return left !== null && left.eq2(name);
  }
  const index = self.value;
  if (left === null) return false;
  const indexString = index.asString();
  return left === null || indexString === null ? left === null && indexString === null : left.eq2(indexString);
}

/**
 * Returns `e` as a `MemberExpression` that could be destructured: not an optional chain, not on `super`, and not a
 * private name.
 */
function memberExpression(e: Expr): [Expr, Property] | null {
  const dot = e.asDot();
  if (dot !== null && e.isPrivateMember()) return null;
  let object: Expr;
  let property: Property;
  if (dot !== null) {
    const [obj, name] = dot;
    object = obj;
    property = { kind: PropertyKind.Name, value: name.name };
  } else {
    const index2 = e.asIndex();
    if (index2 === null) return null;
    const [obj, index] = index2;
    object = obj;
    property = { kind: PropertyKind.Computed, value: index };
  }
  return !e.isInOptionalChain() && object.tag() !== ExprTag.Super ? [object, property] : null;
}

function isMember(e: Expr): boolean {
  "use inline";
  const tag = e.tag();
  if (tag === ExprTag.Dot || tag === ExprTag.Index) return true;
  return false;
}

function isEnabled(it: Enabled): boolean {
  return it.array || it.object;
}
