"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { isSame } from "../../../../rust/bytes.ts";
import { asUtf8 } from "../../../../rust/highway.ts";
import { absDiff } from "../../../../rust/integers.ts";
import { Pulled, Vec, pinned } from "../../../../rust/vec.ts";
import { subarray } from "dough";
import { type Func, type Key, KeyKindTag, Member, Prop } from "../../ast/decl.ts";
import type { Iter, List } from "../../ast/index.ts";
import { TypeKindTag } from "../../ast/ty.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { AccessorPairsAccessor as AccessorPairsAccessorPairsAccessor } from "./accessor-pairs.ts";
import { objectBoolOr, optionsObject, optionsStr as lintOptionsOptionsStr } from "../../options.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Span } from "../../span.ts";
import { equalTokens, getFunctionHeadLoc, getFunctionNameWithKind, getStaticKeyName } from "../../utils/ast-utils.ts";
import { cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import { FLAGS_ABSTRACT, FLAGS_STATIC, FnKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Require grouped accessor pairs in object literals and classes. */
export class GroupedAccessorPairs implements Value {
  constructor(
    readonly order: Order,
    readonly enforceForTsTypes: boolean,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.eslint("grouped-accessor-pairs", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().funcs();
  }

  /** ESLint's `checkList`, for `func`, one setter in the list. */
  checkList(func: Func, accessors: Pulled<AccessorPairsAccessor>, cx: Pinned<Cx<GroupedAccessorPairs>>): void {
    const all = pinned(new Vec<AccessorPairsAccessor>(352));
    while (!!accessors.has()) all.push(accessors.take());
    const setter = all.all().find(item => item.func.eq(func)) ?? null;
    if (setter === null) return;
    // Nothing is reported for a name that has several getters or several setters.
    let left = all.all();
    let accessor: AccessorPairsAccessor | null = null;
    for (;;) {
      const left2 = left;
      if (left2.length === 0) break;
      left = subarray(left2, 1);
      const it = left2[0];
      if (!(it.index !== setter.index && areEqualKeys(cx.base.file, setter.key, it.key))) continue;
      accessor = it;
      break;
    }
    let accessor2: AccessorPairsAccessor | null = null;
    for (;;) {
      const left2 = left;
      if (left2.length === 0) break;
      left = subarray(left2, 1);
      const it = left2[0];
      if (!(it.index !== setter.index && areEqualKeys(cx.base.file, setter.key, it.key))) continue;
      accessor2 = it;
      break;
    }
    if (accessor !== null && accessor2 === null) this.checkPair(accessor, setter, cx);
  }

  /** Checks `getter` and `setter`, the only two accessors with that name. */
  checkPair(getter: AccessorPairsAccessor, setter: AccessorPairsAccessor, cx: Pinned<Cx<GroupedAccessorPairs>>): void {
    if (setter.isGetter || !getter.isGetter) return;
    const isGetterFirst = getter.index < setter.index;
    let former: AccessorPairsAccessor;
    let latter: AccessorPairsAccessor;
    if (isGetterFirst) {
      former = getter;
      latter = setter;
    } else {
      former = setter;
      latter = getter;
    }
    const isOxlint = cx.base.file.language.isOxlint;
    const isGrouped = absDiff(getter.index, setter.index) <= 1;
    const order = this.order;
    let isInOrder: boolean;
    switch (order) {
      case Order.GetBeforeSet:
        isInOrder = isGetterFirst;
        break;
      case Order.SetBeforeGet:
        isInOrder = !isGetterFirst;
        break;
      default:
        isInOrder = true;
        break;
    }
    // oxlint reports at the getter.
    const head = getFunctionHeadLoc(isOxlint ? getter.func : latter.func);
    // For oxlint the span ends with the key, before the `]`.
    const end = isOxlint ? getter.key.innerSpan(cx.base.file).end : head.end;
    // oxlint reports both problems for a pair that's neither grouped nor in order.
    const reportsOrder = !isInOrder && (isGrouped || isOxlint);
    const all: Lasting<[boolean, Message][]> = [
      [!isGrouped, NOT_GROUPED],
      [reportsOrder, INVALID_ORDER],
    ];
    for (const [isReported, message] of all) {
      // For a pair that isn't grouped, oxlint's message mentions the getter first.
      let first: AccessorPairsAccessor;
      let second: AccessorPairsAccessor;
      if (isOxlint && message.id === NOT_GROUPED.id) {
        first = getter;
        second = setter;
      } else {
        first = former;
        second = latter;
      }
      if (isReported) {
        const gone = pinned(
          cx
            .report(Span.new(head.start, end), message)
            .data<Pinned<Buf>>("formerName", getFunctionNameWithKind(first.func))
            .data<Pinned<Buf>>("latterName", getFunctionNameWithKind(second.func))
            .labelsWith(labels => {
              const start = getFunctionHeadLoc(setter.func).start;
              const name = pinned(getFunctionNameWithKind(getter.func));
              labels.first_2(`${asUtf8(name.bytes())} is here`);
              const innerSpan = Span.new(start, setter.key.innerSpan(cx.base.file).end);
              const name2 = pinned(getFunctionNameWithKind(setter.func));
              labels.push_2(innerSpan, `${asUtf8(name2.bytes())} is here`);
            }),
        );
        gone.drop();
      }
    }
  }

  /** `TSMethodSignature`s */
  checkSignatures(func: Func, members: List<Member>, cx: Pinned<Cx<GroupedAccessorPairs>>): void {
    const self = this;
    const iterator: Pinned<Iter<Member>> = members.iter();
    self.checkList(
      func,
      new Pulled<AccessorPairsAccessor>(
        [],
        (function* (): Generator<AccessorPairsAccessor> {
          let count = 0;
          for (let next: Member | null = iterator.next(Member); next !== null; next = iterator.next(Member)) {
            const i = count++;
            const fromMember = AccessorPairsAccessor.fromMember(i, next);
            if (fromMember === null) continue;
            yield fromMember;
          }
        })(),
      ),
      cx,
    );
  }

  static new(options: Lasting<Json[]>): GroupedAccessorPairs {
    "use inline";
    const optionsStr = lintOptionsOptionsStr(options, 0);
    return new GroupedAccessorPairs(
      optionsStr !== null && optionsStr === "getBeforeSet"
        ? Order.GetBeforeSet
        : optionsStr !== null && optionsStr === "setBeforeGet"
          ? Order.SetBeforeGet
          : Order.Any,
      objectBoolOr(optionsObject(options, 1), "enforceForTSTypes", false),
    );
  }

  /** Only setters are visited, because a pair has exactly one. */
  onFunc(func: Func, cx: Pinned<Cx<GroupedAccessorPairs>>): void {
    "use inline";
    if (func.kind() === FnKind.Setter) this.checkSetter(func, cx);
  }

  checkSetter(func: Func, cx: Pinned<Cx<GroupedAccessorPairs>>): void {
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
            self.checkList(
              func,
              new Pulled<AccessorPairsAccessor>(
                [],
                (function* (): Generator<AccessorPairsAccessor> {
                  let count = 0;
                  for (let next: Prop | null = iterator.next(Prop); next !== null; next = iterator.next(Prop)) {
                    const i = count++;
                    const fromProp = AccessorPairsAccessor.fromProp(i, next);
                    if (fromProp === null) continue;
                    yield fromProp;
                  }
                })(),
              ),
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
          const isStatic = member.isStatic();
          // An abstract accessor isn't a `MethodDefinition`.
          const iterator: Pinned<Iter<Member>> = class_.members().iter();
          self.checkList(
            func,
            new Pulled<AccessorPairsAccessor>(
              [],
              (function* (): Generator<AccessorPairsAccessor> {
                let count = 0;
                for (let member: Member | null = iterator.next(Member); member !== null; member = iterator.next(Member)) {
                  const i = count++;
                  const flags = member.flags();
                  const accessor =
                    ((flags & FLAGS_STATIC) !== 0) === isStatic && (flags & FLAGS_ABSTRACT) === 0
                      ? AccessorPairsAccessor.fromMember(i, member)
                      : undefined;
                  const accessor2 = accessor !== undefined ? accessor : null;
                  if (accessor2 === null) continue;
                  yield accessor2;
                }
              })(),
            ),
            cx,
          );
          return;
        }
        case NodeKind.Type: {
          const ty = parent.value;
          if (self.enforceForTsTypes) {
            const kind = ty.kind();
            if (kind.kind === TypeKindTag.Object) {
              const members = kind.value;
              self.checkSignatures(func, members, cx);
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
              self.checkSignatures(func, interface_.members(), cx);
              return;
            }
            return;
          }
          break;
        }
      }
    }
  }

  start(given: File): true | null {
    return true;
  }
}

const enum Order {
  Any,
  GetBeforeSet,
  SetBeforeGet,
}

const NOT_GROUPED: Message = Message.new("notGrouped", "Accessor pair {{ formerName }} and {{ latterName }} should be grouped.");
const INVALID_ORDER: Message = Message.new("invalidOrder", "Expected {{ latterName }} to be before {{ formerName }}.");

class AccessorPairsAccessor implements Value {
  constructor(
    /** Its index among all the members of the object literal, class or type. */
    readonly index: usize,
    readonly isGetter: boolean,
    readonly key: Key,
    readonly func: Func,
  ) {}

  static at(index: usize, accessor: AccessorPairsAccessorPairsAccessor): AccessorPairsAccessor {
    "use inline";
    return new AccessorPairsAccessor(index, accessor.isGetter, accessor.key, accessor.func);
  }

  static fromMember(index: usize, member: Member): AccessorPairsAccessor | null {
    "use inline";
    const fromMember2 = AccessorPairsAccessorPairsAccessor.fromMember(member);
    return fromMember2 !== null ? AccessorPairsAccessor.at(index, fromMember2) : null;
  }

  static fromProp(index: usize, prop: Prop): AccessorPairsAccessor | null {
    "use inline";
    const fromProp2 = AccessorPairsAccessorPairsAccessor.fromProp(prop);
    return fromProp2 !== null ? AccessorPairsAccessor.at(index, fromProp2) : null;
  }
}

/** ESLint's `areEqualKeys`: the same static name, or the same tokens if neither name is static. */
function areEqualKeys(file: File, left: Key, right: Key): boolean {
  const kind = left.kind;
  const rightKind = right.kind;
  if (kind.kind === KeyKindTag.Private && rightKind.kind === KeyKindTag.Private) {
    const left = kind.value;
    const right = rightKind.value;
    return left.eq2(right);
  }
  if (kind.kind === KeyKindTag.Private || rightKind.kind === KeyKindTag.Private) return false;
  const left2 = getStaticKeyName(left);
  const right2 = getStaticKeyName(right);
  if (left2 !== null && right2 !== null) return isSame(cowDeref_U8s(left2), cowDeref_U8s(right2));
  if (left2 === null && right2 === null) return equalTokens(file, left.innerSpan(file), right.innerSpan(file));
  return false;
}
