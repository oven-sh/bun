"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { type Bytes, isSame, isText } from "../../../../rust/bytes.ts";
import { anyFrom } from "../../../../rust/lists.ts";
import { Pulled, Vec, pinned } from "../../../../rust/vec.ts";
import { type Func, type Key, KeyKindTag, Member, Prop } from "../../ast/decl.ts";
import type { Expr } from "../../ast/expr.ts";
import type { Iter, List } from "../../ast/index.ts";
import { nodeAsExpr } from "../../ast/node.ts";
import { TypeKindTag } from "../../ast/ty.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { objectBoolOr, optionsObject } from "../../options.ts";
import { getInnerExpression } from "../../oxlint/ast-util.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import { OBJECT_BIT } from "../../tables.ts";
import { equalTokens, getFunctionHeadLoc, getFunctionNameWithKind, getStaticKeyName, isPropertyDescriptor } from "../../utils/ast-utils.ts";
import { propertyKeyName, propertyKeySpan } from "../../utils/oxlint.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import { bitOfName, bitsOfNames } from "../../../model/lint/source.ts";
import { ExprTag, FLAGS_ABSTRACT, FnKind, MemberKind, PropKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

const SET_BIT: u32 = bitOfName("set");
const GET_BIT: u32 = bitOfName("get");
const DEFINE_PROPERTY_BIT: u32 = bitOfName("defineProperty");
const OBJECT_OR_REFLECT_BITS: Lasting<u32[]> = bitsOfNames(["Object", "Reflect"]);
const CREATE_OR_DEFINE_PROPERTIES_BITS: Lasting<u32[]> = bitsOfNames(["create", "defineProperties"]);

/** Enforce getter and setter pairs in objects and classes. */
export class AccessorPairs implements Value {
  constructor(
    readonly getWithoutSet: boolean,
    readonly setWithoutGet: boolean,
    readonly enforceForClassMembers: boolean,
    readonly enforceForTsTypes: boolean,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.eslint("accessor-pairs", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Object]).funcs();
  }

  /**
   * `func` is one of `accessors`, which holds every accessor of the object literal, class or type that could pair
   * with it.
   */
  check(
    func: Func,
    accessors: Pulled<AccessorPairsAccessor>,
    missingGetter: Message,
    missingSetter: Message,
    cx: Pinned<Cx<AccessorPairs>>,
  ): void {
    const accessors2 = pinned(new Vec<AccessorPairsAccessor>(288));
    while (!!accessors.has()) accessors2.push(accessors.take());
    const accessors3 = accessors2.all();
    let found: [usize, AccessorPairsAccessor] | null = null;
    for (let item = 0; item < accessors3.length; item++) {
      const it = accessors3[item];
      if (it.func.eq(func)) {
        found = [item, it];
        break;
      }
    }
    if (found === null) return;
    const [i, accessor] = found;
    // If a static name has several getters or setters, oxlint only looks at the last one.
    const isOxlint = cx.base.file.language.isOxlint;
    const usesLastOnly = isOxlint && accessor.key.getName() !== null;
    if (accessors2.all().some(x => x.isGetter !== accessor.isGetter && areEqualKeys(cx.base.file, x.key, accessor.key))) return;
    let holds = usesLastOnly;
    if (holds) {
      const accessors = accessors2.all();
      const from = i + 1;
      holds = anyFrom(from, accessors.length, i2 => {
        const other = accessors[i2];
        return other.isGetter === accessor.isGetter && areEqualKeys(cx.base.file, other.key, accessor.key);
      });
    }
    if (holds) return;
    const message = accessor.isGetter ? missingSetter : missingGetter;
    // oxlint reports at the key.
    const reportSpan = isOxlint ? propertyKeySpan(accessor.key, cx.base.file) : getFunctionHeadLoc(accessor.func);
    cx.report(reportSpan, message).data<Pinned<Buf>>("name", getFunctionNameWithKind(accessor.func)).drop();
  }

  checkType(func: Func, members: List<Member>, cx: Pinned<Cx<AccessorPairs>>): void {
    const self = this;
    const iterator: Pinned<Iter<Member>> = members.iter();
    self.check(
      func,
      new Pulled<AccessorPairsAccessor>(
        [],
        (function* (): Generator<AccessorPairsAccessor> {
          for (let next: Member | null = iterator.next(Member); next !== null; next = iterator.next(Member)) {
            const fromMember = AccessorPairsAccessor.fromMember(next);
            if (fromMember === null) continue;
            yield fromMember;
          }
        })(),
      ),
      MISSING_GETTER_IN_TYPE,
      MISSING_SETTER_IN_TYPE,
      cx,
    );
  }

  /** True if an object literal in the file could be a property descriptor that gets reported. */
  mayHaveDescriptors(file: File): boolean {
    return (
      ((this.setWithoutGet && mentionsBit(file, SET_BIT)) ||
        (this.getWithoutSet && !file.language.isOxlint && mentionsBit(file, GET_BIT))) &&
      ((mentionsBit(file, DEFINE_PROPERTY_BIT) && OBJECT_OR_REFLECT_BITS.some(x => mentionsBit(file, x))) ||
        (mentionsBit(file, OBJECT_BIT) && CREATE_OR_DEFINE_PROPERTIES_BITS.some(x => mentionsBit(file, x))))
    );
  }

  static new(options: Lasting<Json[]>): AccessorPairs {
    "use inline";
    const options2 = optionsObject(options, 0);
    return new AccessorPairs(
      /* getWithoutSet */ objectBoolOr(options2, "getWithoutSet", false),
      /* setWithoutGet */ objectBoolOr(options2, "setWithoutGet", true),
      /* enforceForClassMembers */ objectBoolOr(options2, "enforceForClassMembers", true),
      /* enforceForTsTypes */ objectBoolOr(options2, "enforceForTSTypes", false),
    );
  }

  narrow(file: File): On {
    if (this.mayHaveDescriptors(file)) return On.new().funcs().withExprs([ExprTag.Object]);
    return On.new().funcs();
  }

  start(given: File): true | null {
    "use inline";
    if (!this.getWithoutSet && !this.setWithoutGet) return null;
    return true;
  }

  onExpr(e: Expr, cx: Pinned<Cx<AccessorPairs>>): void {
    const props = e.asObject();
    if (props === null) return;
    let hasGetter: boolean = false;
    let hasSetter: boolean = false;
    let keyOfSetter: Key | null = null;
    const isOxlint = cx.base.file.language.isOxlint;
    for (const prop of props.each(Prop)) {
      // oxlint only compares the name, however the key is written and whatever kind of property it is.
      const key = prop.key();
      const keyKind = key !== null ? key.kind : null;
      const kind = prop.kind();
      let name: Bytes | null;
      if (isOxlint) {
        const key = prop.key();
        name = key !== null ? oxlintStaticName(key) : null;
      } else if (
        keyKind !== null &&
        keyKind.kind === KeyKindTag.Ident &&
        (kind === PropKind.Init || kind === PropKind.Shorthand || kind === PropKind.Method)
      ) {
        name = keyKind.value.bytes();
      } else {
        name = null;
      }
      hasGetter ||= name !== null && isText(name, "get");
      if (name !== null && isText(name, "set")) {
        const next = prop.key();
        hasSetter = true;
        keyOfSetter = next;
      }
    }
    let message: Message;
    if (!hasGetter && hasSetter && this.setWithoutGet) {
      message = MISSING_GETTER_IN_PROPERTY_DESCRIPTOR;
    } else if (hasGetter && !hasSetter && this.getWithoutSet && !isOxlint) {
      // oxlint doesn't report a descriptor's missing setter.
      message = MISSING_SETTER_IN_PROPERTY_DESCRIPTOR;
    } else {
      return;
    }
    if (isPropertyDescriptor(e) && (!isOxlint || isPlainDescriptor(e))) {
      // oxlint reports at the `set`.
      const reportSpan = keyOfSetter !== null && isOxlint ? keyOfSetter.innerSpan(cx.base.file) : e.span();
      cx.report(reportSpan, message).drop();
    }
  }

  onFunc(func: Func, cx: Pinned<Cx<AccessorPairs>>): void {
    "use inline";
    const kind = func.kind();
    const isChecked = kind === FnKind.Getter ? this.getWithoutSet : kind === FnKind.Setter && this.setWithoutGet;
    if (isChecked) this.checkAccessor(func, cx);
  }

  checkAccessor(func: Func, cx: Pinned<Cx<AccessorPairs>>): void {
    "use noinline";
    const self = this;
    const owner = func.owner();
    if (owner.kind === NodeKind.Expr) {
      const parent = owner.value.parent();
      if (parent.kind === NodeKind.Prop) {
        const prop = parent.value;
        const propParent = prop.parent();
        if (propParent.kind === NodeKind.Expr) {
          const object = propParent.value;
          const props = object.asObject();
          if (props !== null) {
            const iterator: Pinned<Iter<Prop>> = props.iter();
            self.check(
              func,
              new Pulled<AccessorPairsAccessor>(
                [],
                (function* (): Generator<AccessorPairsAccessor> {
                  for (let next: Prop | null = iterator.next(Prop); next !== null; next = iterator.next(Prop)) {
                    const fromProp = AccessorPairsAccessor.fromProp(next);
                    if (fromProp === null) continue;
                    yield fromProp;
                  }
                })(),
              ),
              MISSING_GETTER_IN_OBJECT_LITERAL,
              MISSING_SETTER_IN_OBJECT_LITERAL,
              cx,
            );
            return;
          }
        }
      }
      return;
    }
    if (owner.kind === NodeKind.Member) {
      const member = owner.value;
      const parent = member.parent();
      switch (parent.kind) {
        case NodeKind.Class: {
          const class_ = parent.value;
          if (self.enforceForClassMembers) {
            const isStatic = member.isStatic();
            // An abstract accessor isn't a `MethodDefinition`, except in oxlint.
            const isOxlint = cx.base.file.language.isOxlint;
            const iterator: Pinned<Iter<Member>> = class_.members().iter();
            self.check(
              func,
              new Pulled<AccessorPairsAccessor>(
                [],
                (function* (): Generator<AccessorPairsAccessor> {
                  for (let member: Member | null = iterator.next(Member); member !== null; member = iterator.next(Member)) {
                    if (!(member.isStatic() === isStatic && (isOxlint || (member.flags() & FLAGS_ABSTRACT) === 0))) continue;
                    const fromMember = AccessorPairsAccessor.fromMember(member);
                    if (fromMember === null) continue;
                    yield fromMember;
                  }
                })(),
              ),
              MISSING_GETTER_IN_CLASS,
              MISSING_SETTER_IN_CLASS,
              cx,
            );
            return;
          }
          break;
        }
        case NodeKind.Type: {
          const ty = parent.value;
          if (self.enforceForTsTypes) {
            const kind = ty.kind();
            if (kind.kind === TypeKindTag.Object) {
              const members = kind.value;
              self.checkType(func, members, cx);
              return;
            }
            return;
          }
          break;
        }
        case NodeKind.Stmt: {
          const statement = parent.value;
          if (self.enforceForTsTypes) {
            const interface_ = statement.asInterface();
            if (interface_ !== null) {
              self.checkType(func, interface_.members(), cx);
              return;
            }
            return;
          }
          break;
        }
      }
    }
  }
}

const MISSING_GETTER_IN_PROPERTY_DESCRIPTOR: Message = Message.new(
  "missingGetterInPropertyDescriptor",
  "Getter is not present in property descriptor.",
);

const MISSING_SETTER_IN_PROPERTY_DESCRIPTOR: Message = Message.new(
  "missingSetterInPropertyDescriptor",
  "Setter is not present in property descriptor.",
);

const MISSING_GETTER_IN_OBJECT_LITERAL: Message = Message.new("missingGetterInObjectLiteral", "Getter is not present for {{ name }}.");
const MISSING_SETTER_IN_OBJECT_LITERAL: Message = Message.new("missingSetterInObjectLiteral", "Setter is not present for {{ name }}.");
const MISSING_GETTER_IN_CLASS: Message = Message.new("missingGetterInClass", "Getter is not present for class {{ name }}.");
const MISSING_SETTER_IN_CLASS: Message = Message.new("missingSetterInClass", "Setter is not present for class {{ name }}.");
const MISSING_GETTER_IN_TYPE: Message = Message.new("missingGetterInType", "Getter is not present for type {{ name }}.");
const MISSING_SETTER_IN_TYPE: Message = Message.new("missingSetterInType", "Setter is not present for type {{ name }}.");

/** A `get` or `set` accessor in an object literal, class, interface or type literal. */
export class AccessorPairsAccessor implements Value {
  constructor(
    readonly key: Key,
    readonly func: Func,
    readonly isGetter: boolean,
  ) {}

  static fromProp(prop: Prop): AccessorPairsAccessor | null {
    const kind = prop.kind();
    let isGetter: boolean;
    if (kind === PropKind.Getter) isGetter = true;
    else if (kind === PropKind.Setter) isGetter = false;
    else return null;
    const key = prop.key();
    if (key === null) return null;
    const func = prop.func();
    if (func === null) return null;
    return new AccessorPairsAccessor(key, func, isGetter);
  }

  static fromMember(member: Member): AccessorPairsAccessor | null {
    const kind = member.kind();
    let isGetter: boolean;
    if (kind === MemberKind.Getter) isGetter = true;
    else if (kind === MemberKind.Setter) isGetter = false;
    else return null;
    const key = member.key();
    if (key === null) return null;
    const func = member.func();
    if (func === null) return null;
    return new AccessorPairsAccessor(key, func, isGetter);
  }
}

/** True if both keys have the same static name or, if neither name is static, the same tokens. */
function areEqualKeys(file: File, left: Key, right: Key): boolean {
  const kind = left.kind;
  const rightKind = right.kind;
  if (kind.kind === KeyKindTag.Private && rightKind.kind === KeyKindTag.Private) {
    const left = kind.value;
    const right = rightKind.value;
    return left.eq2(right);
  }
  const isOxlint = file.language.isOxlint;
  let cow: Cow<Bytes, Pinned<Buf>> | null;
  if (isOxlint) {
    const staticName = oxlintStaticName(left);
    cow = staticName !== null ? { kind: CowKind.Borrowed, value: staticName } : null;
  } else {
    cow = getStaticKeyName(left);
  }
  let cow2: Cow<Bytes, Pinned<Buf>> | null;
  if (isOxlint) {
    const staticName = oxlintStaticName(right);
    cow2 = staticName !== null ? { kind: CowKind.Borrowed, value: staticName } : null;
  } else {
    cow2 = getStaticKeyName(right);
  }
  if (cow !== null && cow2 !== null) return isSame(cowDeref_U8s(cow), cowDeref_U8s(cow2));
  if (cow === null && cow2 === null) {
    const kind = left.kind;
    const span = kind.kind === KeyKindTag.Computed && isOxlint ? getInnerExpression(kind.value).span() : left.innerSpan(file);
    const rightKind = right.kind;
    const span2 = rightKind.kind === KeyKindTag.Computed && isOxlint ? getInnerExpression(rightKind.value).span() : right.innerSpan(file);
    return equalTokens(file, span, span2);
  }
  return false;
}

/** `PropertyKey.staticName` */
function oxlintStaticName(key: Key): Bytes | null {
  "use inline";
  const keyName = propertyKeyName(key);
  return keyName !== null && !key.isPrivate() ? keyName : null;
}

/**
 * oxlint's extra conditions on a property descriptor, beyond [`ast_utils::isPropertyDescriptor`]: neither it nor its
 * containing object is parenthesized, and the method isn't accessed with brackets.
 */
function isPlainDescriptor(e: Expr): boolean {
  const parent = e.parent();
  const argument = parent.kind === NodeKind.Prop ? nodeAsExpr(parent.value.parent()) : e;
  let isParenthesized = !e.isParenthesized();
  if (isParenthesized) {
    if (argument !== null) {
      const expr = nodeAsExpr(argument.parent());
      const call = expr !== null ? expr.asCall() : null;
      isParenthesized = !argument.isParenthesized() && call !== null && call.callee().tag() === ExprTag.Dot;
    } else {
      isParenthesized = false;
    }
  }
  return isParenthesized;
}
