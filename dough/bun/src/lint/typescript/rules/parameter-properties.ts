"use on demand";
"use among threads";
import { type Bytes, isSame, startsWithText } from "../../../../rust/bytes.ts";
import { pinned } from "../../../../rust/vec.ts";
import { optionU32AndU8sCmpOrd2 } from "../../../common/answers.ts";
import { type Class, KeyKindTag, Member, Modifier, Param } from "../../ast/decl.ts";
import { ExprKindTag } from "../../ast/expr.ts";
import { type Iter, type List, slice } from "../../ast/index.ts";
import { type Name, OfNameName } from "../../ast/name.ts";
import { Stmt } from "../../ast/stmt.ts";
import type { Cx } from "../../context.ts";
import { collectSortedByKey4 } from "../../index.ts";
import { objectStr, objectStrings, optionsObject } from "../../options.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import "../../../model/rustc-hash.ts";
import { HashMap } from "../../../model/std/collections/hash/map.ts";
import { HashSet } from "../../../model/std/collections/hash/set.ts";
import {
  ExprTag,
  FLAGS_ABSTRACT,
  FLAGS_ACCESSOR,
  FLAGS_PRIVATE,
  FLAGS_PROTECTED,
  FLAGS_PUBLIC,
  FLAGS_READONLY,
  type Flags,
  MemberKind,
} from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Require or disallow parameter properties in class constructors. */
export class ParameterProperties implements Value {
  constructor(
    /** One bit per allowed combination of modifiers, numbered by `modifiersOf`. */
    readonly allow: u8,
    readonly prefersParameterProperty: boolean,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.typescript("parameter-properties", Kind.Problem);
  }

  static get ON(): Pinned<On> {
    return On.new().classes().params();
  }

  isAllowed(flags: Flags): boolean {
    return (this.allow & ((1 << modifiersOf(flags)) & 255)) !== 0;
  }

  checkParameter(param: Param, cx: Pinned<Cx<ParameterProperties>>): void {
    if (hasKeyword(param) && !this.isAllowed(param.flags())) {
      const name = param.pat().asIdent();
      if (name !== null) cx.report(param, PREFER_CLASS_PROPERTY).data("parameter", name).drop();
    }
  }

  checkClass(class_: Class, cx: Pinned<Cx<ParameterProperties>>): void {
    const assigned = pinned(HashSet.default2<Name, typeof OfNameName>(OfNameName));
    const members = pinned(class_.members().iter());
    const iterator: Pinned<Iter<Member>> = members.copy();
    for (let next: Member | null = iterator.next(Member); next !== null; next = iterator.next(Member)) {
      if (next.kind() !== MemberKind.Constructor) continue;
      const constructor_ = next.func();
      if (constructor_ === null) continue;
      const bodyStatements = constructor_.bodyStatements();
      const all: Lasting<List<Stmt>[]> = bodyStatements !== null ? [bodyStatements] : [];
      outer2: for (const part of all) {
        for (const stmt of part.each(Stmt)) {
          const value = assignedName(stmt);
          if (value === null) break outer2;
          assigned.insert(value);
        }
      }
    }
    if (assigned.all.length === 0) return;
    // If several have the same name, the last one wins.
    const members2 = pinned(class_.members().iter());
    const iterator2: Pinned<Iter<Member>> = members2.copy();
    const map = pinned(HashMap.default2<Name, Param, typeof OfNameName>(OfNameName));
    for (let next: Member | null = iterator2.next(Member); next !== null; next = iterator2.next(Member)) {
      if (next.kind() !== MemberKind.Constructor) continue;
      const constructor_ = next.func();
      if (constructor_ === null) continue;
      for (const param of constructor_.params().each(Param)) {
        const f = (it: Param): [Name, Param] | null => {
          const name = plainName(it);
          if (name === null) return null;
          return [name, it];
        };
        const name = f(param);
        if (name === null) continue;
        const [k, v] = name;
        map.insert(k, v);
      }
    }
    const properties = pinned(HashMap.default2<Name, Member, typeof OfNameName>(OfNameName));
    for (const member of class_.members().each(Member)) {
      if (
        member.kind() === MemberKind.Property &&
        (member.flags() & (FLAGS_ABSTRACT | FLAGS_ACCESSOR)) === 0 &&
        member.init() === null &&
        !this.isAllowed(member.flags())
      ) {
        const name = identifierKey(member);
        if (name !== null) properties.insert(name, member);
      }
    }
    const list = pinned(
      collectSortedByKey4(
        assigned,
        (it: Name): [u32 | null, Bytes] => {
          const eq2 = properties.find(it);
          return [eq2 !== null ? properties.rows.values.room[eq2].spannedSpan().start : null, it.bytes()];
        },
        optionU32AndU8sCmpOrd2,
      ),
    );
    for (const name of list.all()) {
      const parameter = map.get(name);
      const eq22 = properties.find(name);
      if (parameter !== null && eq22 !== null) {
        const property = properties.rows.values.room[eq22];
        if (typeAnnotationsMatch(property, parameter)) cx.report(property, PREFER_PARAMETER_PROPERTY).data("parameter", name).drop();
      }
    }
  }

  static new(options: Lasting<Json[]>): ParameterProperties {
    const object = optionsObject(options, 0);
    let allow: u8 = 0;
    for (const modifiers of objectStrings(object, "allow").all()) {
      let x: u8;
      if (modifiers === "readonly") x = READONLY;
      else if (modifiers === "private") x = PRIVATE;
      else if (modifiers === "protected") x = PROTECTED;
      else if (modifiers === "public") x = PUBLIC;
      else if (modifiers === "private readonly") x = PRIVATE | READONLY;
      else if (modifiers === "protected readonly") x = PROTECTED | READONLY;
      else if (modifiers === "public readonly") x = PUBLIC | READONLY;
      else continue;
      allow |= 1 << x;
    }
    return new ParameterProperties(allow, objectStr(object, "prefer") === "parameter-property");
  }

  narrow(given: File): On {
    if (this.prefersParameterProperty) return On.new().classes();
    return On.new().params();
  }

  onClass(class_: Class, cx: Pinned<Cx<ParameterProperties>>): void {
    this.checkClass(class_, cx);
  }

  onParam(param: Param, cx: Pinned<Cx<ParameterProperties>>): void {
    this.checkParameter(param, cx);
  }

  start(given: File): true | null {
    return true;
  }
}

const PREFER_CLASS_PROPERTY: Message = Message.new("preferClassProperty", "Property {{parameter}} should be declared as a class property.");

const PREFER_PARAMETER_PROPERTY: Message = Message.new(
  "preferParameterProperty",
  "Property {{parameter}} should be declared as a parameter property.",
);

const READONLY: u8 = 1;

const PRIVATE: u8 = 2;

const PROTECTED: u8 = 4;

const PUBLIC: u8 = 6;

/** Upstream's `getModifiers`, as a number below 8. */
function modifiersOf(flags: Flags): u8 {
  "use inline";
  const accessibility =
    (flags & FLAGS_PRIVATE) !== 0 ? PRIVATE : (flags & FLAGS_PROTECTED) !== 0 ? PROTECTED : (flags & FLAGS_PUBLIC) !== 0 ? PUBLIC : 0;
  return accessibility | ((flags & FLAGS_READONLY) !== 0 ? READONLY : 0);
}

/** True where typescript-estree has a `TSParameterProperty`, that is, if a keyword precedes the parameter. */
function hasKeyword(param: Param): boolean {
  return param.modifiers().some(Modifier, modifier => modifier.decorator() === null);
}

/** Returns the name of a parameter that's an `Identifier` for typescript-estree. */
function plainName(param: Param): Name | null {
  const name = param.pat().asIdent();
  if (name === null) return null;
  return !param.isRest() && param.default() === null && !hasKeyword(param) ? name : null;
}

/** Returns the name of a key that's an `Identifier`, in brackets or not. */
export function identifierKey(member: Member): Name | null {
  const key = member.key();
  if (key === null) return null;
  const kind = key.kind;
  if (kind.kind === KeyKindTag.Ident) return kind.value;
  if (kind.kind === KeyKindTag.Computed) return kind.value.asIdent();
  return null;
}

/** Returns the `name` in the statement `this.property = name`. */
function assignedName(statement: Stmt): Name | null {
  const expr = statement.asExpr();
  if (expr === null) return null;
  const assign = expr.asAssign();
  if (assign === null) return null;
  const [, target, value] = assign;
  const kind = target.kind();
  const isPropertyOfThis =
    kind.kind === ExprKindTag.Dot
      ? kind.obj.tag() === ExprTag.This && !startsWithText(kind.name.bytes(), "#")
      : kind.kind === ExprKindTag.Index
        ? kind.obj.tag() === ExprTag.This && kind.index.tag() === ExprTag.Ident
        : false;
  const ident = value.asIdent();
  return ident !== null && isPropertyOfThis ? ident : null;
}

function typeAnnotationsMatch(classProperty: Member, constructorParameter: Param): boolean {
  const a = classProperty.ty();
  const b = constructorParameter.ty();
  if (a !== null && b !== null) {
    const file = a.file;
    return isSame(slice(file, a.annotationSpan()), slice(file, b.annotationSpan()));
  }
  if (a === null && b === null) return true;
  return false;
}
