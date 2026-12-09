"use on demand";
"use among threads";
import { Buf, concat } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesNear, isSame } from "../../../../rust/bytes.ts";
import { Vec, mappedList, pinned } from "../../../../rust/vec.ts";
import { ch, letters, subarray } from "dough";
import { OfBytes2 } from "../../../common/manuals.ts";
import { Prop } from "../../ast/decl.ts";
import { type Expr, ExprKindTag } from "../../ast/expr.ts";
import { ident } from "../../ast/index.ts";
import type { Name as AstNameName } from "../../ast/name.ts";
import { nodeAsExpr } from "../../ast/node.ts";
import { type Pat, PatKindTag, PatProp, PatTag } from "../../ast/pat.ts";
import { TypeKindTag, type TypeNode, TypeTag } from "../../ast/ty.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { objectHas, objectOf, objectStr, objectStrings } from "../../options.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Span } from "../../span.ts";
import { getStaticPropertyName, isMemberExpression, memberObject } from "../../utils/ast-utils.ts";
import { estreeSpan, estreeTypeName, isAssignmentTarget } from "../../utils/estree-compat.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import "../../../model/rustc-hash.ts";
import { HashMap } from "../../../model/std/collections/hash/map.ts";
import { ExprTag, type Name as SemaHirName } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow certain properties on certain objects. */
export class NoRestrictedProperties implements Value {
  constructor(
    /** Keyed by object name, then by property name. */
    readonly restrictedProperties: Inline<Pinned<HashMap<Bytes, Pinned<HashMap<Bytes, Restriction, typeof OfBytes2>>, typeof OfBytes2>>>,
    readonly globallyRestrictedObjects: Inline<Pinned<HashMap<Bytes, Restriction, typeof OfBytes2>>>,
    readonly globallyRestrictedProperties: Inline<Pinned<HashMap<Bytes, Restriction, typeof OfBytes2>>>,
  ) {}

  moved(): NoRestrictedProperties {
    return new NoRestrictedProperties(
      this.restrictedProperties.moved(),
      this.globallyRestrictedObjects.moved(),
      this.globallyRestrictedProperties.moved(),
    );
  }

  static get META(): Pinned<Meta> {
    return Meta.eslint("no-restricted-properties", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Dot, ExprTag.Index]).withPats([PatTag.Object]).withExprs([ExprTag.Object]).withTypes([TypeTag.Ref]);
  }

  static default(): NoRestrictedProperties {
    "use inline";
    return new NoRestrictedProperties(HashMap.default2(OfBytes2), HashMap.default2(OfBytes2), HashMap.default2(OfBytes2));
  }

  /** Returns the restriction that accessing this property of this object violates. */
  find(this: Pinned<NoRestrictedProperties>, objectName: Bytes | null, propertyName: Bytes): Found | null {
    let matchedObjectProperty: Found | null;
    if (objectName !== null) {
      const isSame2 = this.restrictedProperties.find(objectName);
      if (isSame2 !== null) {
        const properties = this.restrictedProperties.rows.values.room[isSame2];
        const propertiesIsSame = properties.find(propertyName);
        matchedObjectProperty =
          propertiesIsSame !== null ? { kind: FoundKind.ObjectProperty, value: properties.rows.values.room[propertiesIsSame] } : null;
      } else {
        const isSame2 = this.globallyRestrictedObjects.find(objectName);
        matchedObjectProperty =
          isSame2 !== null ? { kind: FoundKind.Object, value: this.globallyRestrictedObjects.rows.values.room[isSame2] } : null;
      }
    } else {
      matchedObjectProperty = null;
    }
    if (
      matchedObjectProperty !== null &&
      (matchedObjectProperty.kind === FoundKind.ObjectProperty || matchedObjectProperty.kind === FoundKind.Object)
    ) {
      const matched = matchedObjectProperty.value;
      const found = matchedObjectProperty as Found;
      if (!matched.allows(propertyName)) return found;
    }
    const isSame2 = this.globallyRestrictedProperties.find(propertyName);
    let restriction: Restriction | null;
    if (isSame2 !== null) {
      const matched = this.globallyRestrictedProperties.rows.values.room[isSame2];
      restriction = !(objectName !== null && matched.allows(objectName))
        ? this.globallyRestrictedProperties.rows.values.room[isSame2]
        : null;
    } else {
      restriction = null;
    }
    return restriction !== null ? { kind: FoundKind.Property, value: restriction } : null;
  }

  report(
    this: Pinned<NoRestrictedProperties>,
    spans: Pinned<ReportSpans>,
    found: Found,
    objectName: AstNameName | null,
    propertyName: Cow<Bytes, Pinned<Buf>>,
    cx: Pinned<Cx<Pinned<NoRestrictedProperties>>>,
  ): void {
    let at: Span;
    if (!cx.base.file.language.isOxlint) {
      at = spans.eslint;
    } else {
      switch (found.kind) {
        case FoundKind.ObjectProperty:
          at = spans.access;
          break;
        case FoundKind.Object:
          at = spans.object ?? spans.property;
          break;
        case FoundKind.Property:
          at = spans.property;
          break;
      }
    }
    if (found.kind === FoundKind.ObjectProperty || found.kind === FoundKind.Object) {
      const matched = found.value;
      const allowed = pinned(matched.allowedMessage([letters(" Only these properties are allowed: ")]));
      const object = objectName !== null ? objectName.bytes() : NOTHING;
      // oxlint prints the restricted `object.property` as one name.
      const object2 =
        found.kind === FoundKind.ObjectProperty && cx.base.file.language.isOxlint
          ? pinned(concat(object, letters("."), cowDeref_U8s(propertyName)))
          : pinned(Buf.of(object));
      const report = pinned(
        cx
          .report(at, RESTRICTED_OBJECT_PROPERTY)
          .data<Pinned<Buf>>("objectName", object2)
          .data<Cow<Bytes, Pinned<Buf>>>("propertyName", propertyName)
          .data<Pinned<Buf>>("message", matched.getMessage())
          .data<Pinned<Buf>>("allowedPropertiesMessage", allowed),
      );
      let reportLives = true;
      try {
        if (cx.base.file.language.isOxlint) {
          reportLives = false;
          report.data<Pinned<Buf>>("help", Buf.of(matched.message)).drop();
          return;
        }
        return;
      } finally {
        if (reportLives) report.drop();
      }
    }
    const matched = found.value;
    const allowed = pinned(
      matched.allowedMessage([letters(" Property '"), cowDeref_U8s(propertyName), letters("' is only allowed on these objects: ")]),
    );
    const report = pinned(
      cx
        .report(at, RESTRICTED_PROPERTY)
        .data<Cow<Bytes, Pinned<Buf>>>("propertyName", propertyName)
        .data<Pinned<Buf>>("message", matched.getMessage())
        .data<Pinned<Buf>>("allowedObjectsMessage", allowed),
    );
    let reportLives = true;
    try {
      if (cx.base.file.language.isOxlint) {
        reportLives = false;
        report.data<Pinned<Buf>>("help", Buf.of(matched.message)).drop();
        return;
      }
      return;
    } finally {
      if (reportLives) report.drop();
    }
  }

  /** ESLint's `checkPropertyAccess`. */
  checkPropertyAccess(
    this: Pinned<NoRestrictedProperties>,
    at: () => Pinned<ReportSpans>,
    objectName: AstNameName | null,
    propertyName: Cow<Bytes, Pinned<Buf>> | null,
    cx: Pinned<Cx<Pinned<NoRestrictedProperties>>>,
  ): void {
    if (propertyName !== null) {
      const found = this.find(objectName !== null ? objectName.bytes() : null, cowDeref_U8s(propertyName));
      if (found !== null) this.report(at(), found, objectName, propertyName, cx);
    }
  }

  checkMemberExpression(this: Pinned<NoRestrictedProperties>, e: Expr, cx: Pinned<Cx<Pinned<NoRestrictedProperties>>>): void {
    const expr = memberObject(e);
    if (expr === null) return;
    const objectName = expr.asIdent();
    if (this.globallyRestrictedProperties.rows.keys.length === 0) {
      let holds: boolean;
      if (objectName !== null) {
        const k = objectName.bytes();
        holds = this.restrictedProperties.has(k);
        if (!holds) {
          const k = objectName.bytes();
          holds = this.globallyRestrictedObjects.has(k);
        }
      } else {
        holds = false;
      }
      if (!holds) return;
    }
    const propertyName = getStaticPropertyName(e);
    if (propertyName !== null) {
      const found = this.find(objectName !== null ? objectName.bytes() : null, cowDeref_U8s(propertyName));
      if (found !== null && isMemberExpression(e)) {
        const kind = e.kind();
        let object: Span | null;
        let property: Span;
        if (kind.kind === ExprKindTag.Dot) {
          const { obj, name } = kind;
          object = obj.outerSpan();
          property = name.span();
        } else if (kind.kind === ExprKindTag.Index) {
          const { obj, index } = kind;
          object = obj.outerSpan();
          property = index.outerSpan();
        } else {
          object = null;
          property = e.span();
        }
        const base = ReportSpans.allAt(e.span());
        const spans = pinned(new ReportSpans(base.eslint, object, property, base.access));
        this.report(spans, found, objectName, propertyName, cx);
      }
    }
  }

  /** Checks an `ObjectPattern` in a declaration or a parameter. */
  checkBindingPattern(this: Pinned<NoRestrictedProperties>, pat: Pat, cx: Pinned<Cx<Pinned<NoRestrictedProperties>>>): void {
    const kind = pat.kind();
    if (kind.kind !== PatKindTag.Object) return;
    const properties = kind.value;
    // The `init` of a `VariableDeclarator`, the `right` of an `AssignmentPattern`.
    const parent = pat.parent();
    let right: Expr | null;
    switch (parent.kind) {
      case NodeKind.VarDecl:
        right = parent.value.init();
        break;
      case NodeKind.Param:
        right = parent.value.default();
        break;
      case NodeKind.PatProp:
        right = parent.value.default();
        break;
      case NodeKind.PatElem:
        right = parent.value.default();
        break;
      default:
        right = null;
    }
    const objectName = right !== null ? right.asIdent() : null;
    for (const property of properties.each(PatProp)) {
      const propertyName = getStaticPropertyName(property);
      const spans = (): Pinned<ReportSpans> => {
        const propertyKey = property.key();
        const key = propertyKey !== null ? propertyKey.innerSpan(cx.base.file) : null;
        return ReportSpans.forPattern(estreeSpan({ kind: NodeKind.Pat, value: pat }), key);
      };
      this.checkPropertyAccess(spans, objectName, propertyName, cx);
    }
  }

  /** Checks an `ObjectPattern` in an assignment. */
  checkAssignmentPattern(this: Pinned<NoRestrictedProperties>, e: Expr, cx: Pinned<Cx<Pinned<NoRestrictedProperties>>>): void {
    const properties = e.asObject();
    if (properties === null) return;
    if (properties.isEmpty(Prop) || !isAssignmentTarget(e)) return;
    // The `right` of an `AssignmentExpression` or of an `AssignmentPattern`.
    const expr = nodeAsExpr(e.parent());
    const exprKind = expr !== null ? expr.kind() : null;
    const objectName =
      exprKind !== null && exprKind.kind === ExprKindTag.Assign && exprKind.target.eq2(e) ? exprKind.value.asIdent() : null;
    for (const property of properties.each(Prop)) {
      const propertyName = getStaticPropertyName(property);
      const spans = (): Pinned<ReportSpans> => {
        const span = e.span();
        const key = property.key();
        return ReportSpans.forPattern(span, key !== null ? key.innerSpan(cx.base.file) : null);
      };
      this.checkPropertyAccess(spans, objectName, propertyName, cx);
    }
  }

  /**
   * Checks `interface I extends a.b` and `class C implements a.b`, where typescript-eslint parses the name as a
   * `MemberExpression`.
   */
  checkHeritage(this: Pinned<NoRestrictedProperties>, ty: TypeNode, cx: Pinned<Cx<Pinned<NoRestrictedProperties>>>): void {
    const kind = ty.kind();
    if (kind.kind !== TypeKindTag.Ref) return;
    const name = kind.name;
    const nameIdent = name.first();
    let objectName: AstNameName | null = nameIdent !== null ? nameIdent.name : null;
    const file = name.file;
    const [from, to]: [usize, usize] = name.names.range();
    const names: Lasting<SemaHirName[]> = from <= to && to <= file.hir.names.length ? subarray(file.hir.names, from, to) : [];
    for (let i = 1; i < names.length; i++) {
      const name = names[i];
      const property = ident(file, name.text, name.pos());
      const found = this.find(objectName !== null ? objectName.bytes() : null, property.bytes());
      if (found !== null && estreeTypeName({ kind: NodeKind.Type, value: ty }) !== "TSTypeReference") {
        this.report(
          ReportSpans.allAt(Span.new(ty.span().start, property.span().end)),
          found,
          objectName,
          { kind: CowKind.Borrowed, value: property.bytes() },
          cx,
        );
      }
      objectName = null;
    }
  }

  static new(options: Lasting<Json[]>): NoRestrictedProperties {
    const rule = pinned(NoRestrictedProperties.default());
    for (const option of options) {
      const option2 = objectOf(option);
      const object = objectStr(option2, "object");
      const property = objectStr(option2, "property");
      if (object === null && property !== null) {
        const near = bytesNear(property);
        const allowed = "allowObjects";
        const bytess = objectHas(option2, allowed)
          ? mappedList<string, Bytes>(objectStrings(option2, allowed).all(), item => bytesNear(item))
          : null;
        rule.globallyRestrictedProperties.insert(near, new Restriction(bytess, bytesNear(objectStr(option2, "message") ?? "")));
      } else if (object !== null && property === null) {
        const near = bytesNear(object);
        const allowed = "allowProperties";
        const bytess = objectHas(option2, allowed)
          ? mappedList<string, Bytes>(objectStrings(option2, allowed).all(), item => bytesNear(item))
          : null;
        rule.globallyRestrictedObjects.insert(near, new Restriction(bytess, bytesNear(objectStr(option2, "message") ?? "")));
      } else if (object !== null && property !== null) {
        const properties = rule.restrictedProperties.getOrInsertWith(bytesNear(object), () => HashMap.default2(OfBytes2));
        properties.insert(bytesNear(property), new Restriction(null, bytesNear(objectStr(option2, "message") ?? "")));
      }
    }
    return rule.moved();
  }

  narrow(this: Pinned<NoRestrictedProperties>, file: File): On {
    let on: Pinned<On> = On.new().withExprs([ExprTag.Dot, ExprTag.Index]).withPats([PatTag.Object]).withExprs([ExprTag.Object]);
    if (!file.isJs) on = on.withTypes([TypeTag.Ref]);
    return on.copy();
  }

  start(this: Pinned<NoRestrictedProperties>, given: File): true | null {
    "use inline";
    if (
      this.restrictedProperties.rows.keys.length === 0 &&
      this.globallyRestrictedObjects.rows.keys.length === 0 &&
      this.globallyRestrictedProperties.rows.keys.length === 0
    )
      return null;
    return true;
  }

  onExpr(this: Pinned<NoRestrictedProperties>, e: Expr, cx: Pinned<Cx<Pinned<NoRestrictedProperties>>>): void {
    "use inline";
    const tag = e.tag();
    if (tag === ExprTag.Dot || tag === ExprTag.Index) {
      this.checkMemberExpression(e, cx);
      return;
    }
    if (tag === ExprTag.Object) this.checkAssignmentPattern(e, cx);
  }

  onTy(this: Pinned<NoRestrictedProperties>, ty: TypeNode, cx: Pinned<Cx<Pinned<NoRestrictedProperties>>>): void {
    this.checkHeritage(ty, cx);
  }

  onPat(this: Pinned<NoRestrictedProperties>, pat: Pat, cx: Pinned<Cx<Pinned<NoRestrictedProperties>>>): void {
    this.checkBindingPattern(pat, cx);
  }
}

class Restriction implements Value {
  constructor(
    /** `allowProperties` of a restricted object, `allowObjects` of a restricted property. */
    readonly allowed: Pinned<Vec<Bytes>> | null,
    readonly message: Bytes,
  ) {}

  /** ESLint's `isAllowed`. */
  allows(name: Bytes): boolean {
    const allowed = this.allowed;
    return allowed !== null && allowed.all().some(x => isSame(x, name));
  }

  /** Returns `before`, the allowed names and a `.`, or nothing if no names are configured. */
  allowedMessage(before: Lasting<Bytes[]>): Buf {
    const allowed = this.allowed;
    if (allowed === null) return new Buf();
    const message = pinned(new Buf());
    for (const item of before) message.add(item);
    const buf = pinned(new Buf());
    let isFirst = true;
    for (const item of allowed.all()) {
      if (!isFirst) buf.addShort(0x202cn, 2);
      isFirst = false;
      buf.add(item);
    }
    message.add(buf.bytes());
    message.push(ch("."));
    return message.moved();
  }

  getMessage(): Buf {
    "use inline";
    if (this.message.length === 0) return new Buf();
    return concat(letters(" "), this.message);
  }
}

const enum FoundKind {
  ObjectProperty,
  /** All of an object's properties. */
  Object,
  Property,
}
type Found =
  | { readonly kind: FoundKind.ObjectProperty; readonly value: Restriction }
  | { readonly kind: FoundKind.Object; readonly value: Restriction }
  | { readonly kind: FoundKind.Property; readonly value: Restriction };

/** The spans an access can be reported at. */
class ReportSpans implements Value {
  unused: u8 = 0;

  constructor(
    readonly eslint: Span,
    /** oxlint points at what is restricted: the object, the property, or both. */
    readonly object: Span | null,
    readonly property: Span,
    readonly access: Span,
  ) {}

  static allAt(at: Span): Pinned<ReportSpans> {
    return new ReportSpans(/* eslint */ at, /* object */ null, /* property */ at, /* access */ at);
  }

  /** `key` is the key of a property in the pattern. */
  static forPattern(pattern: Span, key: Span | null): Pinned<ReportSpans> {
    "use inline";
    const base = ReportSpans.allAt(key ?? pattern);
    return new ReportSpans(/* eslint */ pattern, base.object, base.property, base.access);
  }
}

const RESTRICTED_OBJECT_PROPERTY: Message = Message.new(
  "restrictedObjectProperty",
  "'{{objectName}}.{{propertyName}}' is restricted from being used.{{allowedPropertiesMessage}}{{message}}",
);

const RESTRICTED_PROPERTY: Message = Message.new(
  "restrictedProperty",
  "'{{propertyName}}' is restricted from being used.{{allowedObjectsMessage}}{{message}}",
);
