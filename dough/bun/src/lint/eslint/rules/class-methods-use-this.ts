"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { NOTHING, isSame } from "../../../../rust/bytes.ts";
import { USIZE_MAX, holdsFor, wrappingSub } from "../../../../rust/core.ts";
import { oneOf } from "../../../../rust/pointers.ts";
import { Vec, filled, mappedList, partitionPoint, pinned, vecOf } from "../../../../rust/vec.ts";
import { sortSliceByKey } from "../../../collections/index-sort.ts";
import { u32Cmp } from "../../../common/answers.ts";
import { type Class, type Func, KeyKindTag, Member, TypeParam } from "../../ast/decl.ts";
import type { Expr } from "../../ast/expr.ts";
import { TypeNode } from "../../ast/ty.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { objectBoolOr, objectStr, objectStrings, optionsObject } from "../../options.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import { type File, groupedExpr } from "../../runner.ts";
import { Span } from "../../span.ts";
import { IdSet } from "../../types/id-set.ts";
import { AncestorMemo } from "../../utils/ancestor-memo.ts";
import { getFunctionHeadLoc, getFunctionNameWithKind } from "../../utils/ast-utils.ts";
import {
  ExprTag,
  FLAGS_ABSTRACT,
  FLAGS_ACCESSOR,
  FLAGS_OVERRIDE,
  FLAGS_PRIVATE,
  FLAGS_PROTECTED,
  FLAGS_STATIC,
  FnKind,
  MemberKind,
} from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Enforce that class methods utilize `this`. */
export class ClassMethodsUseThis implements Value {
  constructor(readonly checker: Checker) {}

  static get META(): Pinned<Meta> {
    return Meta.eslint("class-methods-use-this", Kind.Suggestion).reportsOnExit();
  }

  static get ON(): Pinned<On> {
    return On.new().classes().finish();
  }

  static new(options: Lasting<Json[]>): ClassMethodsUseThis {
    const options2 = optionsObject(options, 0);
    const str2 = objectStr(options2, "ignoreClassesWithImplements");
    const ignoreClassesWithImplements =
      str2 !== null && str2 === "all"
        ? IgnoreClassesWithImplements.All
        : str2 !== null && str2 === "public-fields"
          ? IgnoreClassesWithImplements.PublicFields
          : IgnoreClassesWithImplements.None;
    return new ClassMethodsUseThis(Checker.new(options2, ignoreClassesWithImplements, false));
  }

  start(file: File): Pinned<State> | null {
    return file.hasClasses() ? State.default() : null;
  }

  onClass(class_: Class, cx: Pinned<Cx<ClassMethodsUseThis, Pinned<State>>>): void {
    this.checker.checkClass(class_, cx.state);
  }

  finish(cx: Pinned<Cx<ClassMethodsUseThis, Pinned<State>>>): void {
    this.checker.markThisUsed(cx.base.file, cx.state);
    const all = cx.state.methods.all();
    const all2 = cx.state.isUsingThis.all();
    const count = Math.min(all.length, all2.length);
    for (let i = 0; i < count; i++) {
      const func = all[i];
      if (all2[i]) continue;
      if (cx.state.usesThis.contains(func)) continue;
      cx.report(getFunctionHeadLoc(func), MISSING_THIS)
        .calledWithNode(func.owner())
        .data<Pinned<Buf>>("name", getFunctionNameWithKind(func))
        .drop();
    }
  }
}

export const MISSING_THIS: Message = Message.new("missingThis", "Expected 'this' to be used by class {{name}}.");

/** Selects the members to skip in a class that has an `implements` clause. */
export const enum IgnoreClassesWithImplements {
  None,
  All,
  PublicFields,
}

/** The code this rule shares with typescript-eslint's version. */
export class Checker implements Value {
  constructor(
    readonly enforceForClassFields: boolean,
    readonly exceptMethods: Pinned<Vec<Pinned<Buf>>>,
    readonly ignoreOverrideMethods: boolean,
    readonly ignoreClassesWithImplements: IgnoreClassesWithImplements,
    /** typescript-eslint only looks at `private` and `protected`. */
    readonly arePrivateNamesPublic: boolean,
  ) {}

  static new(
    options: Lasting<[Pinned<Buf>, Json][]>,
    ignoreClassesWithImplements: IgnoreClassesWithImplements,
    arePrivateNamesPublic: boolean,
  ): Checker {
    const exceptMethods = pinned(objectStrings(options, "exceptMethods"));
    const enforceForClassFields = objectBoolOr(options, "enforceForClassFields", true);
    const list = mappedList<string, Pinned<Buf>>(exceptMethods.all(), item => Buf.ofText(item));
    return new Checker(
      enforceForClassFields,
      /* exceptMethods */ list,
      /* ignoreOverrideMethods */ objectBoolOr(options, "ignoreOverrideMethods", false),
      ignoreClassesWithImplements,
      arePrivateNamesPublic,
    );
  }

  /**
   * Records which class member functions the `this` and `super` expressions in `file` belong to. Call it once the
   * functions that have to use `this` are known.
   */
  markThisUsed(file: File, state: Pinned<State>): void {
    const self = this;
    if (state.methods.length === 0) return;
    state.isUsingThis.become(vecOf(filled(state.methods.length, false)));
    const all = state.methods.all();
    const funcs = state.others.all();
    const methods = pinned(new Vec<[Span, Func, usize, boolean]>());
    for (let i = 0; i < all.length; i++) {
      const func = all[i];
      const whole = func.span();
      const open = func.openParen();
      let start: u32;
      if (open !== null) {
        const typeParams = func.typeParams().first(TypeParam);
        start = typeParams !== null ? typeParams.span().start : open;
      } else {
        start = whole.start;
      }
      const start2 = start;
      methods.push([Span.new(start2, whole.end), func, i, false]);
    }
    for (const func of funcs) {
      // For each function: the span where a `this` belongs to it or to something nested in it, the function, its
      // index, and whether nothing more needs to be found out about it.
      const whole = func.span();
      const open = func.openParen();
      let start: u32;
      if (open !== null) {
        const typeParams = func.typeParams().first(TypeParam);
        start = typeParams !== null ? typeParams.span().start : open;
      } else {
        start = whole.start;
      }
      const start2 = start;
      methods.push([Span.new(start2, whole.end), func, USIZE_MAX, true]);
    }
    sortSliceByKey(methods.all(), it => it[0].start, u32Cmp);
    // The index of the last function that starts before the `this`.
    let at: usize = 0;
    const exprsOf = file.exprsOf(ExprTag.This);
    const fileExprsOf = file.exprsOf(ExprTag.Super);
    const count = exprsOf.length;
    const count2 = count + fileExprsOf.length;
    for (let i = 0; i < count2; i++) {
      const e = i < count ? groupedExpr(file, exprsOf[i]) : groupedExpr(file, fileExprsOf[i - count]);
      const start = e.span().start;
      const at2 = at;
      const isAt =
        at2 < methods.length &&
        methods.room[at2][0].start <= start &&
        holdsFor(at + 1, at2 => !(at2 < methods.length) || start < methods.room[at2][0].start);
      if (!isAt)
        at = wrappingSub(
          partitionPoint(methods.room, 0, methods.length, it => it[0].start <= start),
          1,
        );
      const at3 = at;
      const hasEnclosingMethod = at3 < methods.length && start < methods.room[at3][0].end;
      if (hasEnclosingMethod && methods.room[at3][3]) continue;
      const owner = self.ownerOfThis(e, state);
      const enclosingMethod = hasEnclosingMethod ? oneOf(methods.room, at3) : null;
      if (owner !== null && enclosingMethod !== null && enclosingMethod[0][1].eq(owner)) {
        enclosingMethod[0] = [enclosingMethod[0][0], enclosingMethod[0][1], enclosingMethod[0][2], true];
        const at = enclosingMethod[0][2];
        if (at < state.isUsingThis.length) state.isUsingThis.room[at] = true;
      } else if (owner !== null) {
        state.usesThis.insert(owner);
      }
    }
  }

  /** Returns the class member function that `e`, a `this` or `super`, counts for. */
  ownerOfThis(e: Expr, state: Pinned<State>): Func | null {
    const self = this;
    const isOxlint = e.file.language.isOxlint;
    if (e.isJsxTagName() && !isOxlint) return null;
    // oxlint also treats a declaration without a body as a function.
    const owner = state.ownersOfThis.find_2({ kind: NodeKind.Expr, value: e }, (child, ancestor) => {
      switch (ancestor.kind) {
        case NodeKind.Func: {
          const func = ancestor.value;
          switch (func.kind()) {
            case FnKind.StaticBlock:
              return null;
            case FnKind.Arrow:
              if (self.enforceForClassFields && isValueOfField(func)) return func;
              break;
            case FnKind.Decl:
            case FnKind.Expr:
            case FnKind.Method:
            case FnKind.Getter:
            case FnKind.Setter:
            case FnKind.Constructor: {
              let hasBody = func.hasBody();
              if (!hasBody) {
                hasBody = isOxlint;
                if (hasBody) {
                  const owner = func.owner();
                  hasBody = !(owner.kind === NodeKind.Member && owner.value.isSignature());
                }
              }
              if (hasBody) return isChildOfMember(func) ? func : null;
              break;
            }
          }
          return undefined;
        }
        case NodeKind.Member: {
          const member = ancestor.value;
          if (isOxlint && member.kind() === MemberKind.Property && !member.isSignature()) {
            // In a field, oxlint only looks at the key, and not even that if the field has `accessor`.
            let isKey2: boolean = (member.flags() & FLAGS_ACCESSOR) === 0;
            if (isKey2) {
              const key = member.key();
              const keyKind = key !== null ? key.kind : null;
              isKey2 =
                keyKind !== null && keyKind.kind === KeyKindTag.Computed && child.kind === NodeKind.Expr && keyKind.value.eq2(child.value);
            }
            return !isKey2 ? null : undefined;
          }
          const ancestorMember = ancestor.value;
          if (
            ancestorMember.kind() === MemberKind.Property &&
            (ancestorMember.flags() & FLAGS_ABSTRACT) === 0 &&
            !ancestorMember.isSignature()
          ) {
            // Everything after a field's key is an implicit function.
            const isAfterKey =
              child.kind === NodeKind.Expr ? ancestorMember.init()?.eq2(child.value) === true : child.kind === NodeKind.Type ? true : false;
            return isAfterKey ? null : undefined;
          }
          break;
        }
      }
      return undefined;
    });
    const func = owner !== undefined ? owner : null;
    if (func !== null) {
      let holds = !isOxlint;
      if (!holds) {
        const arrow = func.arrowSpan();
        let x: u32 | null;
        if (arrow !== null) {
          // oxlint only looks at the body.
          x = arrow.end;
        } else {
          const bodySpan = func.bodySpan();
          x = bodySpan !== null ? bodySpan.start : null;
        }
        holds = x !== null && x <= e.span().start;
      }
      return holds ? func : null;
    }
    return null;
  }

  /** Records which member functions of `class` have to use `this`, and which don't. */
  checkClass(class_: Class, state: Pinned<State>): void {
    for (const member of class_.members().each(Member)) {
      const before = state.methods.length;
      this.checkMember(member, class_, state);
      if (state.methods.length === before) {
        const func = member.func();
        if (func !== null && func.hasBody()) state.others.push(func);
      }
    }
  }

  checkMember(member: Member, class_: Class, state: Pinned<State>): void {
    const kind = member.kind();
    let isField: boolean;
    switch (kind) {
      case MemberKind.Method:
        if (member.isConstructor()) return;
        isField = false;
        break;
      case MemberKind.Getter:
      case MemberKind.Setter:
        isField = false;
        break;
      case MemberKind.Property:
        if (this.enforceForClassFields) {
          isField = true;
          break;
        }
        return;
      default:
        return;
    }
    const flags = member.flags();
    if ((flags & (FLAGS_STATIC | FLAGS_ABSTRACT)) !== 0) return;
    // oxlint doesn't see a parenthesized function, or one in a key.
    const isOxlint = member.file.language.isOxlint;
    let value: Func | null;
    if (isField) {
      const init = member.init();
      const expr = init !== null && !(isOxlint && init.isParenthesized()) ? init : null;
      value = expr !== null ? expr.asFn() : null;
    } else {
      value = member.func();
    }
    const value2 = value !== null && value.hasBody() ? value : null;
    const key = member.key();
    // ESLint only looks at the parent of a function expression.
    const keyKind = key !== null ? key.kind : null;
    let functionInKey: Func | null;
    if (keyKind !== null && keyKind.kind === KeyKindTag.Computed) {
      const fn = keyKind.value.asFn();
      functionInKey = fn !== null && !fn.isArrow() && !isOxlint ? fn : null;
    } else {
      functionInKey = null;
    }
    if (value2 === null && functionInKey === null) return;
    if (this.ignoreOverrideMethods && (flags & FLAGS_OVERRIDE) !== 0) return;
    const ignoreClassesWithImplements = this.ignoreClassesWithImplements;
    let isIgnoredWithImplements: boolean;
    switch (ignoreClassesWithImplements) {
      case IgnoreClassesWithImplements.None:
        isIgnoredWithImplements = false;
        break;
      case IgnoreClassesWithImplements.All:
        isIgnoredWithImplements = true;
        break;
      default:
        isIgnoredWithImplements =
          (flags & (FLAGS_PRIVATE | FLAGS_PROTECTED)) === 0 && (this.arePrivateNamesPublic || !(key !== null && key.isPrivate()));
        break;
    }
    if (isIgnoredWithImplements && !class_.implements().isEmpty(TypeNode)) return;
    if (this.exceptMethods.length !== 0 && !(key !== null && key.isComputed())) {
      const name2 = key !== null ? key.getName() : null;
      const name = name2 !== null ? name2.bytes() : NOTHING;
      if (this.exceptMethods.all().some(x => isSame(x.bytes(), name))) return;
    }
    const all: Lasting<Func[]> = value2 !== null ? [value2] : [];
    const funcs: Lasting<Func[]> = functionInKey !== null ? [functionInKey] : [];
    state.methods.add(all);
    state.methods.add(funcs);
  }
}

export class State implements Value {
  constructor(
    /** The functions that have to use `this`. */
    readonly methods: Inline<Pinned<Vec<Func>>>,
    /** For each of them, whether it has its own `this` or `super`. */
    readonly isUsingThis: Inline<Pinned<Vec<boolean>>>,
    /** The other methods, accessors and constructors. */
    readonly others: Inline<Pinned<Vec<Func>>>,
    /** Class member functions whose own `this` or `super` was found outside the span tracked for them. */
    readonly usesThis: Inline<Pinned<IdSet<Func>>>,
    /** The class member function that a `this` inside a node belongs to. `null` if it belongs to something else. */
    readonly ownersOfThis: Inline<Pinned<AncestorMemo<Func | null, Func | null | undefined>>>,
  ) {}

  moved(): State {
    return new State(this.methods.moved(), this.isUsingThis.moved(), this.others.moved(), this.usesThis.moved(), this.ownersOfThis.moved());
  }

  static default(): State {
    "use inline";
    return new State(
      /* methods */ new Vec<Func>(),
      /* isUsingThis */ new Vec<boolean>(),
      /* others */ new Vec<Func>(),
      /* usesThis */ IdSet.default(),
      /* ownersOfThis */ AncestorMemo.default(),
    );
  }
}

/** True if `e` is `member`'s value or computed key, as opposed to a decorator. */
function isValueOrKey(member: Member, e: Expr): boolean {
  if (member.init()?.eq2(e) === true) return true;
  const key = member.key();
  const keyKind = key !== null ? key.kind : null;
  return keyKind !== null && keyKind.kind === KeyKindTag.Computed && keyKind.value.eq2(e);
}

/** True if `func`'s ESLint `parent` is a class member. */
function isChildOfMember(func: Func): boolean {
  const owner = func.owner();
  if (owner.kind === NodeKind.Member) return true;
  if (owner.kind === NodeKind.Expr) {
    const e = owner.value;
    const parent = e.parent();
    if (parent.kind === NodeKind.Member) {
      const member = parent.value;
      if (isValueOrKey(member, e)) return true;
    }
    return false;
  }
  return false;
}

/** `PropertyDefinition > ArrowFunctionExpression.value`, `AccessorProperty > ArrowFunctionExpression.value` */
function isValueOfField(arrow: Func): boolean {
  const owner = arrow.owner();
  if (owner.kind === NodeKind.Expr) {
    const e = owner.value;
    const parent = e.parent();
    if (parent.kind === NodeKind.Member && parent.value.init()?.eq2(e) === true) return true;
  }
  return false;
}
