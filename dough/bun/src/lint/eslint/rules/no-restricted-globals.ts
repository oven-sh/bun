"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { type Bytes, isSame, kept } from "../../../../rust/bytes.ts";
import { Vec, pinned, vecOf } from "../../../../rust/vec.ts";
import { letters } from "dough";
import { OfBytes2 } from "../../../common/manuals.ts";
import { ImportEqualsTargetKind } from "../../ast/decl.ts";
import { type Expr, ExprKindTag } from "../../ast/expr.ts";
import { StmtKindTag, StmtTag } from "../../ast/stmt.ts";
import { TypeKindTag } from "../../ast/ty.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx, IntoTextPutInto } from "../../context.ts";
import { global } from "../../linter/globals/index.ts";
import { objectArray, objectBoolOr, objectHas, optionsObject } from "../../options.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Reference, fileScope, referenceList } from "../../semantic/index.ts";
import type { Span } from "../../span.ts";
import { getStaticPropertyName, isMemberExpression } from "../../utils/ast-utils.ts";
import { estreeTypeName } from "../../utils/estree-compat.ts";
import { type Cow, cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import "../../../model/rustc-hash.ts";
import { HashMap } from "../../../model/std/collections/hash/map.ts";
import { type Json, jsonAsStr, jsonGet } from "../../../sema/json.ts";

/** Disallow specified global variables. */
export class NoRestrictedGlobals implements Value {
  constructor(
    /** Maps each restricted name to its custom message. */
    readonly restricted: Pinned<HashMap<Bytes, Bytes | null, typeof OfBytes2>>,
    readonly checksGlobalObject: boolean,
    readonly globalObjects: Pinned<Vec<Bytes>>,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.eslint("no-restricted-globals", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  static report<U extends IntoTextPutInto>(cx: Pinned<Cx<NoRestrictedGlobals>>, at: Span, name: U, customMessage: Bytes | null): void {
    if (customMessage !== null) {
      cx.report(at, CUSTOM_MESSAGE).data("name", name).data<Pinned<Buf>>("customMessage", Buf.of(customMessage)).drop();
    } else {
      cx.report(at, DEFAULT_MESSAGE).data("name", name).drop();
    }
  }

  /** Reports `window.name`, given the reference `window`. */
  checkPropertyOfGlobalObject(reference: Reference, cx: Pinned<Cx<NoRestrictedGlobals>>): void {
    const object = reference.expr();
    if (object === null) return;
    let parent = object.parent();
    // `window.window.name`
    let access: Expr;
    let name: Cow<Bytes, Pinned<Buf>>;
    for (;;) {
      if (parent.kind !== NodeKind.Expr) return;
      const nodeAccess = parent.value;
      if (!isMemberExpression(nodeAccess)) return;
      const cow = getStaticPropertyName(nodeAccess);
      if (cow === null) return;
      // oxlint stops at the first property.
      if (!isSame(cowDeref_U8s(cow), reference.getName().bytes()) || cx.base.file.language.isOxlint) {
        access = nodeAccess;
        name = cow;
        break;
      }
      parent = nodeAccess.parent();
    }
    const result = cowDeref_U8s(name);
    const customMessage = this.restricted.lookUp(result);
    if (customMessage === undefined) return;
    const kind = access.kind();
    let property: Span;
    if (kind.kind === ExprKindTag.Dot) property = kind.name.span();
    else if (kind.kind === ExprKindTag.Index) property = kind.index.span();
    else return;
    NoRestrictedGlobals.report(cx, property, name, customMessage !== null ? customMessage : null);
  }

  check(cx: Pinned<Cx<NoRestrictedGlobals>>): void {
    const file = cx.base.file;
    const all = referenceList(file).unresolved();
    const list = referenceList(file).all.all();
    for (const item of all) {
      const reference = new Reference(file, list[item]);
      const name = reference.getName();
      const k = name.bytes();
      const customMessage = this.restricted.lookUp(k);
      if (customMessage !== undefined) {
        if (!isInTypeContext(reference, file.language.isOxlint))
          NoRestrictedGlobals.report(cx, reference.span(), name, customMessage !== null ? customMessage : null);
      }
      const holds = this.checksGlobalObject && this.globalObjects.all().some(x => isSame(x, name.bytes()));
      if (holds && (file.language.isOxlint || global(file, name.bytes())?.accepts(false) === true))
        this.checkPropertyOfGlobalObject(reference, cx);
    }
    if (!this.checksGlobalObject) return;
    // A script's top-level declarations are global variables too.
    for (const name of this.globalObjects.all()) {
      const symbol = fileScope(file).getBytes(name);
      if (symbol === null) continue;
      const ofVariable = referenceList(symbol.file).ofVariable(symbol.index);
      const list = referenceList(symbol.file).all.all();
      for (const item of ofVariable) {
        const reference = new Reference(symbol.file, list[item]);
        // oxlint doesn't require the global object to be defined.
        this.checkPropertyOfGlobalObject(reference, cx);
      }
    }
  }

  static new(options: Lasting<Json[]>): NoRestrictedGlobals {
    const object = optionsObject(options, 0);
    const isGlobalsObject = objectHas(object, "globals");
    const globals = isGlobalsObject ? objectArray(object, "globals") : options;
    const restricted = pinned(HashMap.default2<Bytes, Bytes | null, typeof OfBytes2>(OfBytes2));
    for (const global of globals) {
      const name = jsonAsStr(global);
      if (name !== null) {
        restricted.insert_2(kept(name), null);
      } else {
        const json = jsonGet(global, letters("name"));
        const name = json !== null ? jsonAsStr(json) : null;
        if (name !== null) {
          const json = jsonGet(global, letters("message"));
          const message = json !== null ? jsonAsStr(json) : null;
          restricted.insert_2(kept(name), message !== null && message.length !== 0 ? kept(message) : null);
        }
      }
    }
    const globalObjects = pinned(vecOf([letters("globalThis"), letters("self"), letters("window")]));
    if (isGlobalsObject) {
      for (const name of objectArray(object, "globalObjects")) {
        const name2 = jsonAsStr(name);
        if (name2 === null) continue;
        if (!globalObjects.all().some(x => isSame(x, name2))) globalObjects.push(kept(name2));
      }
    }
    return new NoRestrictedGlobals(restricted, isGlobalsObject && objectBoolOr(object, "checkGlobalObject", false), globalObjects);
  }

  start(given: File): true | null {
    return this.restricted.rows.keys.length !== 0 ? true : null;
  }

  finish(cx: Pinned<Cx<NoRestrictedGlobals>>): void {
    this.check(cx);
  }
}

const DEFAULT_MESSAGE: Message = Message.new("defaultMessage", "Unexpected use of '{{name}}'.");

const CUSTOM_MESSAGE: Message = Message.new("customMessage", "Unexpected use of '{{name}}'. {{customMessage}}");

/**
 * True if the identifier's parent is a `TSTypeReference`, a `TSInterfaceHeritage`, a `TSClassImplements`, a
 * `TSTypeQuery` or a `TSQualifiedName`.
 */
function isInTypeContext(reference: Reference, isOxlint: boolean): boolean {
  // In oxc, a `typeof` type's operand is a value, and the operand of `export default` can be a type.
  if (isOxlint) {
    const it = reference.expr();
    if (it !== null) {
      const parent = it.parent();
      const expr = parent.kind === NodeKind.Stmt && parent.value.tag() === StmtTag.ExportDefault ? it : null;
      if (expr !== null) return !expr.isParenthesized();
    }
    return reference.isType();
  }
  const node = reference.node();
  switch (node.kind) {
    case NodeKind.Expr:
      return node.value.isInTypeQuery();
    case NodeKind.Type: {
      const ty = node.value;
      const kind = ty.kind();
      if (kind.kind === TypeKindTag.Ref) {
        // The `a.b` of `extends a.b` and `implements a.b` is a `MemberExpression`.
        return kind.name.len() === 1 || estreeTypeName({ kind: NodeKind.Type, value: ty }) === "TSTypeReference";
      }
      if (kind.kind === TypeKindTag.Predicate) return false;
      return true;
    }
    case NodeKind.Stmt: {
      const statement = node.value;
      const kind = statement.kind();
      if (kind.kind === StmtKindTag.ImportEquals) {
        const import_ = kind.value;
        const target = import_.target();
        if (target.kind === ImportEqualsTargetKind.Entity && target.value.len() > 1) return true;
      }
      return false;
    }
    default:
      return false;
  }
}
