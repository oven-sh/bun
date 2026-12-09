"use on demand";
"use among threads";
import { Buf, charIn, stripSuffix, textOf } from "../../../../rust/buf.ts";
import { type Bytes, bytesOf, isAsciiAlphanumeric, isAsciiUpper, isSame, startsWithText } from "../../../../rust/bytes.ts";
import { holdsFor } from "../../../../rust/core.ts";
import { eqIgnoreAsciiCase } from "../../../../rust/formatting.ts";
import { toUppercaseChar } from "../../../../rust/texts.ts";
import { Pulled, Vec, pinned } from "../../../../rust/vec.ts";
import { isUtf8 } from "../../../../simd/utf8.ts";
import { latin1 } from "dough";
import { type Class, type Func, KeyKindTag, Member } from "../../ast/decl.ts";
import { type Expr, ExprKindTag } from "../../ast/expr.ts";
import type { List } from "../../ast/index.ts";
import type { Ident, Name } from "../../ast/name.ts";
import { nodeAncestors } from "../../ast/node.ts";
import { Stmt, StmtKindTag } from "../../ast/stmt.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { getInnerExpression, staticPropertyName } from "../../oxlint/ast-util.ts";
import { Kind, Message, Meta, NODE_TAGS_CLASS, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import type { Span } from "../../span.ts";
import { splitAtChecked } from "../../../model/core/str.ts";
import { ExprTag, FLAGS_ACCESSOR, FLAGS_STATIC, MemberKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Enforce correct `Error` subclassing. */
export class CustomErrorDefinition implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Unicorn, "custom-error-definition", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return CUSTOM_ERROR_DEFINITION_ON;
  }

  static new(given: Lasting<Json[]>): CustomErrorDefinition {
    return new CustomErrorDefinition();
  }

  narrow(file: File): On {
    if (file.hasClasses()) return CUSTOM_ERROR_DEFINITION_ON.copy();
    return On.new();
  }

  enter(node: Node, cx: Pinned<Cx<CustomErrorDefinition>>): void {
    if (node.kind !== NodeKind.Class) return;
    const class_ = node.value;
    if (!hasValidSuperClass(class_)) return;
    const id = class_.getName();
    if (id === null) return;
    const name = id.name;
    const exported = getExportAssignmentInfo(class_);
    if (exported !== null && !exported.name.eq2(name)) cx.report(exported, INVALID_EXPORT).drop();
    const expectedClassName = pinned(getClassName(name.bytes()));
    if (!isSame(name.bytes(), expectedClassName.bytes())) cx.report(id, INVALID_CLASS_NAME).data("expected", expectedClassName).drop();
    let constructorBody: Func | null = null;
    for (const it of class_.members().each(Member)) {
      if (!it.isConstructor()) continue;
      const func = it.func();
      if (func !== null && func.hasBody()) {
        constructorBody = func;
        break;
      }
    }
    let member: Member | null = null;
    for (const it of class_.members().each(Member)) {
      if (it.kind() === MemberKind.Property && (it.flags() & (FLAGS_STATIC | FLAGS_ACCESSOR)) === 0) {
        const key = it.key();
        if (
          key !== null &&
          holdsFor(key.kind, kind => (kind.kind === KeyKindTag.Ident || kind.kind === KeyKindTag.String) && key.is("name"))
        ) {
          member = it;
          break;
        }
      }
    }
    const nameProperty = member;
    // The span of the `name` field's value, if it isn't the class's name.
    let invalidNameProperty: Span | null;
    if (nameProperty !== null) {
      const value = nameProperty.init();
      invalidNameProperty = value !== null ? (!isExpectedStringLiteral(value, name) ? value.outerSpan() : null) : nameProperty.span();
    } else {
      invalidNameProperty = null;
    }
    let func: [Func, Span] | null;
    if (constructorBody !== null) {
      const f = (it: Func): [Func, Span] | null => {
        const bodySpan = it.bodySpan();
        if (bodySpan === null) return null;
        return [it, bodySpan];
      };
      func = f(constructorBody);
    } else {
      func = null;
    }
    if (func === null) {
      const iterator = class_.members().iter();
      if (class_.members().find(Member, member => !!member.isConstructor()) === null) {
        const span = nameProperty !== null ? invalidNameProperty : class_.estreeSpan();
        if (span !== null) cx.report(span, INVALID_NAME_PROPERTY).data("name", name).drop();
      }
      return;
    }
    const [constructor_, body] = func;
    const bodyStatements = constructor_.bodyStatements();
    const lists: Lasting<List<Stmt>[]> = bodyStatements !== null ? [bodyStatements] : [];
    let stmt: Stmt | null = null;
    outer: for (const part of lists) {
      for (const stmt2 of part.each(Stmt)) {
        if (isSuperCall(stmt2)) {
          stmt = stmt2;
          break outer;
        }
      }
    }
    const superCall = stmt;
    if (superCall === null) {
      cx.report(body, MISSING_SUPER_CALL).drop();
    } else if (superCall !== null) {
      const bodyStatements = constructor_.bodyStatements();
      const lists: Lasting<List<Stmt>[]> = bodyStatements !== null ? [bodyStatements] : [];
      let holds: boolean = false;
      outer: for (const part of lists) {
        for (const stmt of part.each(Stmt)) {
          if (thisAssignment(stmt, "message") !== null) {
            holds = true;
            break outer;
          }
        }
      }
      if (holds) cx.report(superCall, PASS_MESSAGE_TO_SUPER).drop();
    }
    const bodyStatements2 = constructor_.bodyStatements();
    const lists2: Lasting<List<Stmt>[]> = bodyStatements2 !== null ? [bodyStatements2] : [];
    let expr: Expr | null = null;
    outer: for (const part of lists2) {
      for (const stmt of part.each(Stmt)) {
        const assignment = thisAssignment(stmt, "name");
        if (assignment !== null) {
          expr = assignment;
          break outer;
        }
      }
    }
    const invalidNameSpan =
      expr !== null
        ? !isExpectedStringLiteral(expr, name)
          ? expr.outerSpan()
          : null
        : expr === null && nameProperty !== null
          ? invalidNameProperty
          : body;
    if (invalidNameSpan !== null) cx.report(invalidNameSpan, INVALID_NAME_PROPERTY).data("name", name).drop();
  }

  start(given: File): true | null {
    return true;
  }
}

const INVALID_CLASS_NAME: Message = Message.new("", "Invalid class name, use `{{expected}}`.");
const MISSING_SUPER_CALL: Message = Message.new("", "Missing call to `super()` in constructor.");
const INVALID_NAME_PROPERTY: Message = Message.new("", "The `name` property should be set to `{{name}}`.");
const PASS_MESSAGE_TO_SUPER: Message = Message.new("", "Pass the error message to `super()` instead of setting `this.message`.");
const INVALID_EXPORT: Message = Message.new("", "Exported error name should match error class");

/** `Error`, `TypeError`, `Http2Error`: capitalized words, the last of which is `Error`. */
function isValidSuperClassName(name: Bytes): boolean {
  "use inline";
  const prefix = stripSuffix(name, "Error");
  return prefix !== null && (prefix.length === 0 || isAsciiUpper(prefix[0])) && prefix.every(x => isAsciiAlphanumeric(x));
}

function hasValidSuperClass(class_: Class): boolean {
  const extends2 = class_.extends();
  const superClass = extends2 !== null ? getInnerExpression(extends2) : null;
  if (superClass === null) return false;
  const tag = superClass.tag();
  const name =
    tag === ExprTag.Ident
      ? superClass.asIdent()
      : (tag === ExprTag.Dot || tag === ExprTag.Index) && !superClass.isChainRoot()
        ? staticPropertyName(superClass)
        : null;
  return name !== null && isValidSuperClassName(name.bytes());
}

/** The `a` in `exports.a = class ..`. */
function getExportAssignmentInfo(class_: Class): Ident | null {
  const owner = class_.owner();
  if (owner.kind !== NodeKind.Expr) return null;
  const ownerClass = owner.value;
  const iterator = nodeAncestors({ kind: NodeKind.Expr, value: ownerClass });
  const iterator2 = pinned(nodeAncestors({ kind: NodeKind.Expr, value: ownerClass }));
  let found: Node | null = null;
  for (let it = iterator2.next(); it !== null; it = iterator2.next()) {
    if (it.kind === NodeKind.Expr) {
      switch (it.value.tag()) {
        case ExprTag.As:
        case ExprTag.AsConst:
        case ExprTag.Satisfies:
        case ExprTag.NonNull:
        case ExprTag.Instantiation:
          continue;
      }
    }
    found = it;
    break;
  }
  if (found === null) return null;
  if (found.kind !== NodeKind.Expr) return null;
  const assignment = found.value;
  if (assignment.tag() !== ExprTag.Assign || assignment.isAssignmentTarget()) return null;
  const left = assignment.left();
  if (left === null) return null;
  const kind = left.kind();
  if (kind.kind === ExprKindTag.Dot) {
    const { obj, name } = kind;
    if (obj.isIdent("exports") && !obj.isParenthesized()) return !startsWithText(name.bytes(), "#") ? name : null;
  }
  return null;
}

/** Capitalizes `name` and makes it end in `Error`. */
function getClassName(name: Bytes): Buf {
  if (!isUtf8(name)) return Buf.of(name);
  const name2 = latin1(name);
  const chars = new Pulled<u32>(
    [],
    (function* (): Generator<u32> {
      for (let next: usize = 0; next < name2.length;) {
        const found = charIn(name2, next);
        next = next + found[1];
        yield found[0];
      }
    })(),
  );
  const x = chars.has() ? chars.take() : null;
  const all: Lasting<u32[]> = x !== null ? [x] : [];
  const vec = pinned(new Vec<u32>());
  for (const part of all) {
    for (const item of toUppercaseChar(part)) vec.push(item);
  }
  let uppered: string = textOf(vec.all());
  uppered += textOf(chars.rest());
  const stripped = uppered.length >= 5 ? splitAtChecked(uppered, uppered.length - 5) : null;
  if (stripped !== null && eqIgnoreAsciiCase(bytesOf(stripped[1]), bytesOf("error"))) {
    const len = stripped[0].length;
    if (len < uppered.length) {
      const first = uppered.slice(0, len);
      uppered = first;
    }
  }
  uppered += "Error";
  return Buf.ofText(uppered);
}

/** The `e` in the statement `e;`. */
function expressionOf(stmt: Stmt): Expr | null {
  "use inline";
  const kind = stmt.kind();
  if (kind.kind === StmtKindTag.Expr) {
    const e = kind.value;
    if (!e.isParenthesized() && stmt.directive() === null) return e;
  }
  return null;
}

function isSuperCall(stmt: Stmt): boolean {
  const it = expressionOf(stmt);
  const call = it !== null && it.tag() === ExprTag.Call && !it.isChainRoot() ? it : null;
  const it2 = call !== null ? call.callee() : null;
  return it2 !== null && it2.tag() === ExprTag.Super && !it2.isParenthesized();
}

/** The `a` in `this.prop_name = a;`. */
function thisAssignment(stmt: Stmt, propName: string): Expr | null {
  const expression = expressionOf(stmt);
  if (expression === null) return null;
  const kind = expression.kind();
  if (kind.kind !== ExprKindTag.Assign) return null;
  const { target, value } = kind;
  const targetKind = target.kind();
  if (targetKind.kind === ExprKindTag.Dot) {
    const { obj, name } = targetKind;
    if (obj.tag() === ExprTag.This && !obj.isParenthesized() && name.name.is(propName)) return value;
  }
  return null;
}

function isExpectedStringLiteral(e: Expr, expected: Name): boolean {
  "use inline";
  return e.asString()?.eq2(expected) === true && !e.isParenthesized();
}

const CUSTOM_ERROR_DEFINITION_ON: Pinned<On> = On.new().withEnter(NODE_TAGS_CLASS);
