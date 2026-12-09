"use on demand";
"use among threads";
import { Buf, concat } from "../../../../rust/buf.ts";
import { type Bytes, bytesOf, isAsciiGraphic } from "../../../../rust/bytes.ts";
import { unreachable } from "../../../../rust/core.ts";
import { pinned } from "../../../../rust/vec.ts";
import { letters } from "dough";
import { type Func, KeyKindTag, type Member, Modifier, Param, type Prop } from "../../ast/decl.ts";
import type { Expr } from "../../ast/expr.ts";
import { slice } from "../../ast/index.ts";
import { nodeParent } from "../../ast/node.ts";
import { Stmt } from "../../ast/stmt.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx, Report } from "../../context.ts";
import { fixerReplace } from "../../fix.ts";
import { objectStrings, optionsObject } from "../../options.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { getFunctionNameWithKind } from "../../utils/ast-utils.ts";
import { FunctionParentKind, functionParentOf, memberKeyName } from "../../utils/oxlint.ts";
import { FLAGS_ABSTRACT, FLAGS_OVERRIDE, FLAGS_PRIVATE, FLAGS_PROTECTED, FnKind, MemberKind, PropKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow empty functions. */
export class NoEmptyFunction implements Value {
  constructor(readonly allow: Allow) {}

  static get META(): Pinned<Meta> {
    return Meta.eslint("no-empty-function", Kind.Suggestion).getHasSuggestions();
  }

  static get ON(): Pinned<On> {
    return On.new().funcs();
  }

  static new(options: Lasting<Json[]>): NoEmptyFunction {
    return new NoEmptyFunction(newAllow(options));
  }

  onFunc(func: Func, cx: Pinned<Cx<NoEmptyFunction>>): void {
    "use inline";
    noEmptyFunctionCheck(func, this.allow, cx);
  }

  start(given: File): true | null {
    return true;
  }
}

const UNEXPECTED: Message = Message.new("unexpected", "Unexpected empty {{name}}.");
const SUGGEST_COMMENT: Message = Message.new("suggestComment", "Add comment inside empty {{name}}.");
const FUNCTIONS: u16 = 1 << 0;
const ARROW_FUNCTIONS: u16 = 1 << 1;
const GENERATOR_FUNCTIONS: u16 = 1 << 2;
const METHODS: u16 = 1 << 3;
const GENERATOR_METHODS: u16 = 1 << 4;
const GETTERS: u16 = 1 << 5;
const SETTERS: u16 = 1 << 6;
const CONSTRUCTORS: u16 = 1 << 7;
const ASYNC_FUNCTIONS: u16 = 1 << 8;
const ASYNC_METHODS: u16 = 1 << 9;
const PRIVATE_CONSTRUCTORS: u16 = 1 << 10;
const PROTECTED_CONSTRUCTORS: u16 = 1 << 11;
const DECORATED_FUNCTIONS: u16 = 1 << 12;
const OVERRIDE_METHODS: u16 = 1 << 13;

/** Not an option. typescript-eslint also looks at a constructor's decorators and `override`. */
const CONSTRUCTORS_AS_METHODS: u16 = 1 << 14;

/** The option `allow`: the kinds of functions that may be empty. */
export type Allow = u16;

/**
 * typescript-eslint spells two of them with a hyphen. The other alternative names are oxlint's, and no schema
 * allows them.
 */
function newAllow(options: Lasting<Json[]>): Allow {
  const all = objectStrings(optionsObject(options, 0), "allow").all();
  let sum: u16 = 0;
  for (const item of all) {
    const all2 = sum;
    sum =
      all2 |
      (item === "functions" || item === "function"
        ? FUNCTIONS
        : item === "arrowFunctions" || item === "arrow-functions"
          ? ARROW_FUNCTIONS
          : item === "generatorFunctions" || item === "generator-functions"
            ? GENERATOR_FUNCTIONS
            : item === "methods" || item === "method"
              ? METHODS
              : item === "generatorMethods" || item === "generator-methods"
                ? GENERATOR_METHODS
                : item === "getters" || item === "getter"
                  ? GETTERS
                  : item === "setters" || item === "setter"
                    ? SETTERS
                    : item === "constructors" || item === "constructor"
                      ? CONSTRUCTORS
                      : item === "asyncFunctions" || item === "async-functions"
                        ? ASYNC_FUNCTIONS
                        : item === "asyncMethods" || item === "async-methods"
                          ? ASYNC_METHODS
                          : item === "privateConstructors" || item === "private-constructors"
                            ? PRIVATE_CONSTRUCTORS
                            : item === "protectedConstructors" || item === "protected-constructors"
                              ? PROTECTED_CONSTRUCTORS
                              : item === "decoratedFunctions" || item === "decorated-functions"
                                ? DECORATED_FUNCTIONS
                                : item === "overrideMethods" || item === "override-methods"
                                  ? OVERRIDE_METHODS
                                  : 0);
  }
  return sum;
}

export function allowForTypescriptEslint(options: Lasting<Json[]>): Allow {
  return newAllow(options) | CONSTRUCTORS_AS_METHODS;
}

function allowIncludes(self: Allow, kind: u16): boolean {
  return (self & kind) !== 0;
}

/** Returns `func`'s ESLint `parent` if that's a `MethodDefinition`, so `func` is its function or its computed key. */
function methodDefinitionOf(func: Func): Member | null {
  const owner = func.owner();
  let member: Member;
  if (owner.kind === NodeKind.Member) {
    member = owner.value;
  } else if (owner.kind === NodeKind.Expr) {
    const e = owner.value;
    const parent = e.parent();
    if (parent.kind !== NodeKind.Member) return null;
    const parentMember = parent.value;
    const key = parentMember.key();
    const keyKind = key !== null ? key.kind : null;
    if (keyKind === null || keyKind.kind !== KeyKindTag.Computed || !keyKind.value.eq2(e)) return null;
    member = parentMember;
  } else {
    return null;
  }
  const isMethodDefinition = member.func() !== null && !member.isSignature() && (member.flags() & FLAGS_ABSTRACT) === 0;
  return isMethodDefinition ? member : null;
}

/** Same for a `Property`, where `func` can also be the value. */
function propertyOf(func: Func): Prop | null {
  const node = nodeParent(func.owner());
  if (node.kind === NodeKind.Prop) return node.value;
  return null;
}

/** `null` for something that isn't a function in ESLint. */
function getKind(func: Func): u16 | null {
  const kind = func.kind();
  let isMethod: boolean;
  matched: {
    const owner = func.owner();
    if (owner.kind === NodeKind.Member && owner.value.isSignature()) return null;
    switch (kind) {
      case FnKind.Arrow:
        return ARROW_FUNCTIONS;
      case FnKind.Decl:
        isMethod = false;
        break matched;
      case FnKind.Expr:
      case FnKind.Method:
      case FnKind.Getter:
      case FnKind.Setter:
      case FnKind.Constructor: {
        const member = methodDefinitionOf(func);
        const property = propertyOf(func);
        const kind = property !== null ? property.kind() : null;
        if (member !== null && member.isConstructor()) return CONSTRUCTORS;
        if (member !== null) {
          const kind = member.kind();
          if (kind === MemberKind.Getter) return GETTERS;
          if (kind === MemberKind.Setter) return SETTERS;
          isMethod = true;
        } else {
          if (member === null && kind !== null && kind === PropKind.Getter) return GETTERS;
          if (member === null && kind !== null && kind === PropKind.Setter) return SETTERS;
          if (member !== null) unreachable();
          isMethod = kind === PropKind.Method;
        }
        break matched;
      }
    }
    // An interface accessor with a body, which is an error.
    return null;
  }
  const isGenerator = func.isGenerator();
  const isAsync = func.isAsync();
  return isMethod && isGenerator
    ? GENERATOR_METHODS
    : isMethod && !isGenerator && isAsync
      ? ASYNC_METHODS
      : isMethod && !isGenerator && !isAsync
        ? METHODS
        : !isMethod && isGenerator
          ? GENERATOR_FUNCTIONS
          : !isMethod && !isGenerator && isAsync
            ? ASYNC_FUNCTIONS
            : FUNCTIONS;
}

function isAllowedEmptyFunction(func: Func, kind: u16, allow: Allow): boolean {
  if (allowIncludes(allow, kind)) return true;
  const member = methodDefinitionOf(func);
  if (!(member !== null && kind !== ARROW_FUNCTIONS)) return false;
  const flags = member.flags();
  if (kind === CONSTRUCTORS) {
    const holds =
      ((flags & FLAGS_PRIVATE) !== 0 && allowIncludes(allow, PRIVATE_CONSTRUCTORS)) ||
      ((flags & FLAGS_PROTECTED) !== 0 && allowIncludes(allow, PROTECTED_CONSTRUCTORS)) ||
      func.params().some(Param, param => param.isParameterProperty());
    if (holds) return true;
    if (!allowIncludes(allow, CONSTRUCTORS_AS_METHODS)) return false;
  }
  let holds = allowIncludes(allow, DECORATED_FUNCTIONS);
  if (holds) {
    const iterator = member.modifiers().iter();
    let found: Expr | null = null;
    for (const modifier of member.modifiers().each(Modifier)) {
      const decorator = modifier.decorator();
      if (decorator === null) continue;
      found = decorator;
      break;
    }
    holds = found !== null;
  }
  return holds || (allowIncludes(allow, OVERRIDE_METHODS) && (flags & FLAGS_OVERRIDE) !== 0);
}

/**
 * The part of oxlint's `get_function_name_and_kind` that decides whether the function may be empty. There `methods`
 * covers all methods, `asyncFunctions` also covers arrow functions, `overrideMethods` doesn't cover accessors, and
 * nothing covers `export default function () {}`.
 */
function isAllowedByOxlint(func: Func, allow: Allow): boolean {
  const isAsync = func.isAsync();
  const isGenerator = func.isGenerator();
  const isAllowedFunction =
    (isAsync && allowIncludes(allow, ASYNC_FUNCTIONS)) ||
    (isGenerator && allowIncludes(allow, GENERATOR_FUNCTIONS)) ||
    (!isAsync && !isGenerator && allowIncludes(allow, FUNCTIONS));
  const isAllowedMethod =
    (isAsync && allowIncludes(allow, ASYNC_METHODS)) ||
    (isGenerator && allowIncludes(allow, GENERATOR_METHODS)) ||
    allowIncludes(allow, METHODS);
  if (func.isArrow()) {
    if (allowIncludes(allow, ARROW_FUNCTIONS) || (isAsync && allowIncludes(allow, ASYNC_FUNCTIONS))) return true;
    const functionParent = functionParentOf(func);
    if (functionParent.kind === FunctionParentKind.PropertyDefinition) {
      const member = functionParent.value;
      if (allowIncludes(allow, DECORATED_FUNCTIONS)) {
        const iterator = member.modifiers().iter();
        let found: Expr | null = null;
        for (const modifier of member.modifiers().each(Modifier)) {
          const decorator = modifier.decorator();
          if (decorator === null) continue;
          found = decorator;
          break;
        }
        if (found !== null) return true;
      }
    }
    return false;
  }
  if (func.getName() !== null) return isAllowedFunction;
  const functionParent = functionParentOf(func);
  switch (functionParent.kind) {
    case FunctionParentKind.MethodDefinition: {
      const member = functionParent.value;
      const flags = member.flags();
      if (allowIncludes(allow, DECORATED_FUNCTIONS)) {
        const iterator = member.modifiers().iter();
        let found: Expr | null = null;
        for (const modifier of member.modifiers().each(Modifier)) {
          const decorator = modifier.decorator();
          if (decorator === null) continue;
          found = decorator;
          break;
        }
        if (found !== null) return true;
      }
      const kind = member.kind();
      if (member.isConstructor()) {
        const holds = allowIncludes(allow, CONSTRUCTORS) || func.params().some(Param, param => param.isParameterProperty());
        return (
          holds ||
          ((flags & FLAGS_PRIVATE) !== 0 && allowIncludes(allow, PRIVATE_CONSTRUCTORS)) ||
          ((flags & FLAGS_PROTECTED) !== 0 && allowIncludes(allow, PROTECTED_CONSTRUCTORS))
        );
      }
      if (kind === MemberKind.Getter) return allowIncludes(allow, GETTERS);
      if (kind === MemberKind.Setter) return allowIncludes(allow, SETTERS);
      return isAllowedMethod || ((flags & FLAGS_OVERRIDE) !== 0 && allowIncludes(allow, OVERRIDE_METHODS));
    }
    case FunctionParentKind.ObjectProperty: {
      const prop = functionParent.value;
      switch (prop.kind()) {
        case PropKind.Getter:
          return allowIncludes(allow, GETTERS);
        case PropKind.Setter:
          return allowIncludes(allow, SETTERS);
        case PropKind.Method:
          return isAllowedMethod;
        default:
          return isAllowedFunction;
      }
      break;
    }
    case FunctionParentKind.PropertyDefinition: {
      const member = functionParent.value;
      if (isAllowedFunction) return true;
      if (!allowIncludes(allow, DECORATED_FUNCTIONS)) return false;
      const iterator = member.modifiers().iter();
      let found: Expr | null = null;
      for (const modifier of member.modifiers().each(Modifier)) {
        const decorator = modifier.decorator();
        if (decorator === null) continue;
        found = decorator;
        break;
      }
      return found !== null;
    }
    case FunctionParentKind.VariableDeclarator:
    case FunctionParentKind.Other:
      return isAllowedFunction && func.kind() !== FnKind.Decl;
  }
  unreachable();
}

/** Returns oxlint's name for the function, and the name it uses in its `help`. */
function nameForOxlint(func: Func): [Pinned<Buf>, Bytes] {
  const funcName = func.getName();
  const functionParent = functionParentOf(func);
  let kind: Bytes;
  let name: Bytes | null;
  if (funcName !== null && func.isAsync()) {
    kind = letters("async function");
    name = funcName.bytes();
  } else if (funcName !== null && func.isGenerator()) {
    kind = letters("generator function");
    name = funcName.bytes();
  } else if (funcName !== null) {
    kind = FUNCTION;
    name = funcName.bytes();
  } else {
    switch (functionParent.kind) {
      case FunctionParentKind.MethodDefinition:
        if (funcName === null) {
          const member = functionParent.value;
          const memberKind = member.kind();
          const kind2 = member.isConstructor()
            ? letters("constructor")
            : memberKind === MemberKind.Getter
              ? letters("getter")
              : memberKind === MemberKind.Setter
                ? letters("setter")
                : member.isStatic()
                  ? letters("static method")
                  : letters("method");
          kind = kind2;
          name = memberKeyName(member);
          break;
        }
        unreachable();
      case FunctionParentKind.PropertyDefinition:
        if (funcName === null) {
          const member = functionParent.value;
          kind = FUNCTION;
          name = memberKeyName(member);
          break;
        }
        unreachable();
      case FunctionParentKind.VariableDeclarator:
        if (funcName === null) {
          const declarator = functionParent.value;
          const ident = declarator.pat().asIdent();
          kind = FUNCTION;
          name = ident !== null ? ident.bytes() : null;
          break;
        }
        unreachable();
      case FunctionParentKind.ObjectProperty:
      case FunctionParentKind.Other:
        if (funcName === null) {
          kind = FUNCTION;
          name = null;
          break;
        }
        unreachable();
    }
  }
  if (name !== null) return [concat(kind, letters(" `"), name, letters("`")), kind];
  return [Buf.of(FUNCTION), kind];
}

const FUNCTION: Bytes = bytesOf("function");

/** The whole rule for one function. typescript-eslint's rule of the same name uses it too. */
export function noEmptyFunctionCheck<R>(func: Func, allow: Allow, cx: Pinned<Cx<R>>): void {
  "use inline";
  if (func.bodyStatements()?.isEmpty(Stmt) === true) checkWithoutStatements(func, allow, cx);
}

function checkWithoutStatements<R>(func: Func, allow: Allow, cx: Pinned<Cx<R>>): void {
  "use noinline";
  const kind = getKind(func);
  const body = func.bodySpan();
  if (!(kind !== null && body !== null)) return;
  // There are no statements, so the body can only contain comments and whitespace, of which TypeScript recognizes
  // more kinds.
  const inside = body.shrink(1, 1);
  const all = slice(cx.base.file, inside);
  if (
    all.some(x => isAsciiGraphic(x)) ||
    (cx.base.file.language.isOxlint ? isAllowedByOxlint(func, allow) : isAllowedEmptyFunction(func, kind, allow))
  )
    return;
  const name = pinned(getFunctionNameWithKind(func));
  let report: Pinned<Report>;
  if (cx.base.file.language.isOxlint) {
    const name = nameForOxlint(func);
    const [name2, fnKind] = name;
    const bodyReport = pinned(cx.report(body, UNEXPECTED).calledWith(func));
    report = bodyReport.data<Pinned<Buf>>("name", name2).data<Bytes>("fn_kind", fnKind);
  } else {
    report = cx.report(body, UNEXPECTED).data<Pinned<Buf>>("name", name.clone());
  }
  const gone = pinned(
    report.suggestWith(SUGGEST_COMMENT, [["name", name.bytes()]], fixer => pinned(fixerReplace(fixer, inside, " /* empty */ "))),
  );
  gone.drop();
}
