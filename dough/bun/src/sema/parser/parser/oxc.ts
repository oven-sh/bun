"use on demand";
"use among threads";
import { Buf, concat } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesNear, cut, endsWith, isAsciiLower, isText } from "../../../../rust/bytes.ts";
import { holdsFor, isSomeAnd, unreachable, wrappingSub } from "../../../../rust/core.ts";
import { popcount32 } from "../../../../rust/integers.ts";
import { anyFrom, lastPositionFrom } from "../../../../rust/lists.ts";
import { Records } from "../../../../rust/records.ts";
import { Vec, pinned, vecCopied, vecOf } from "../../../../rust/vec.ts";
import { bitOf, ch, letters, subarray } from "dough";
import { type SemaAtom, constructor } from "../../atom.ts";
import { skipTrivia, skipTriviaBack, tokenEnd } from "../../check/spans.ts";
import {
  BinOp,
  type Case,
  Chain,
  DIAGNOSTIC_NO_LENGTH,
  Diagnostic,
  DiagnosticKind,
  EMPTY_SPAN,
  type EnumMember,
  type Expr,
  type ExprId,
  ExprKindTag,
  FLAGS_ABSTRACT,
  FLAGS_ACCESSOR,
  FLAGS_AMBIENT,
  FLAGS_ASYNC,
  FLAGS_CONST,
  FLAGS_DEFAULT,
  FLAGS_DEFINITE,
  FLAGS_EXPORT,
  FLAGS_GENERATOR,
  FLAGS_IN,
  FLAGS_OPTIONAL,
  FLAGS_OUT,
  FLAGS_OVERRIDE,
  FLAGS_PRIVATE,
  FLAGS_PROTECTED,
  FLAGS_PUBLIC,
  FLAGS_READONLY,
  FLAGS_REST,
  FLAGS_STATIC,
  type Flags,
  type FnBody,
  FnBodyKind,
  type FnId,
  FnKind,
  type Func,
  type IdList,
  ImportEqualsTargetKind,
  Keyword,
  type Member,
  MemberKind,
  type Modifier,
  type ModifierId,
  ModifierKindTag,
  type Param,
  type ParamId,
  type Pat,
  type PatId,
  PatKindTag,
  PropKeyKind,
  type Span,
  type Stmt,
  type StmtId,
  type StmtKind,
  StmtKindTag,
  type TupleElem,
  type TypeNodeId,
  TypeNodeKindTag,
  UnOp,
  type VarDecl,
  VarKind,
  equalsModifierKind,
  exprIdIsNone,
  exprIdIsSome,
  fileInStmtModifiers_Growable,
  modifierKindFlag,
  modifierText,
  paramIdFrom,
  paramIdIsSome,
  stmtModifiersIn,
  typeNodeIdIsNone,
  typeNodeIdIsSome,
} from "../../hir.ts";
import type { FileInGrowable } from "../../node.ts";
import type { Parser } from "./expr.ts";
import { AMBIENT, CLASS_MEMBER, TYPE, canParseSemicolon, isIdentifier, lookAhead, lookAhead2, next } from "./index.ts";
import { oxcTokenName, rangeOfToken } from "./recover.ts";
import { TokenT, tIsIdentifierOrKeyword } from "../token.ts";

const EMPTY_PARENTHESES_TABLE: Lasting<Bytes[]> = [letters("if"), letters("while"), letters("switch"), letters("with"), letters("catch")];

const MODIFIER_AFTER_TABLE: Lasting<u32[]> = [FLAGS_STATIC, FLAGS_PRIVATE, FLAGS_ASYNC];

const ACCESSIBILITY: Flags = FLAGS_PUBLIC | FLAGS_PRIVATE | FLAGS_PROTECTED;

const PARAMETER_PROPERTY: Flags = ACCESSIBILITY | FLAGS_READONLY | FLAGS_OVERRIDE;

/** The modifiers that JavaScript has. */
const JAVASCRIPT: Flags = FLAGS_STATIC | FLAGS_ASYNC | FLAGS_ACCESSOR | FLAGS_EXPORT | FLAGS_DEFAULT;

const METHOD: Flags = ACCESSIBILITY | FLAGS_STATIC | FLAGS_ABSTRACT | FLAGS_OVERRIDE | FLAGS_ASYNC;

/**
 * oxc's `ModifierKind`, in oxc's order. A help text lists modifiers in this order, and when several earlier modifiers
 * conflict with one, the message names the first in this order.
 */
const MODIFIERS: Lasting<Flags[]> = [
  FLAGS_AMBIENT,
  FLAGS_PRIVATE,
  FLAGS_PROTECTED,
  FLAGS_PUBLIC,
  FLAGS_STATIC,
  FLAGS_READONLY,
  FLAGS_ABSTRACT,
  FLAGS_OVERRIDE,
  FLAGS_ASYNC,
  FLAGS_CONST,
  FLAGS_IN,
  FLAGS_OUT,
  FLAGS_DEFAULT,
  FLAGS_ACCESSOR,
  FLAGS_EXPORT,
];

/** The label `start..end`. An empty label stays empty. */
function label(start: u32, end: u32): [u32, u32] {
  "use inline";
  if (end <= start) return [start, DIAGNOSTIC_NO_LENGTH];
  return [start, end];
}

function error(code: u32, at: [u32, u32], message: string, help: string): Diagnostic {
  return errorWithText(code, at, bytesNear(message), help);
}

/** `error` with a message that quotes the source. */
function errorWithText(code: u32, at: [u32, u32], message: Bytes, help: string): Diagnostic {
  "use noinline";
  return Diagnostic.new(DiagnosticKind.Oxc, label(at[0], at[1]), code, [message, bytesNear(help)]);
}

/** An error at which oxc's parser gives up. */
function fatal(at: [u32, u32], message: string): Diagnostic {
  const base = pinned(error(0, at, message, ""));
  return new Diagnostic(DiagnosticKind.OxcFatal, base.start, base.end, base.code, base.args, base.related.moved(), base.class_);
}

function unexpected(at: [u32, u32]): Diagnostic {
  return fatal(at, "Unexpected token");
}

/** oxc's parser gives up at `at`, where it expected `wanted` but found `found` (oxc's name for the token). */
function expected(wanted: string, found: Bytes, at: [u32, u32]): Diagnostic {
  const message = pinned(new Buf());
  const bytess: Lasting<Bytes[]> = [letters("Expected `"), bytesNear(wanted), letters("` but found `"), found, letters("`")];
  for (const item of bytess) message.add(item);
  const labelText = `\`${wanted}\` expected`;
  return Diagnostic.new(DiagnosticKind.OxcFatal, label(at[0], at[1]), 0, [message.bytes(), NOTHING, bytesNear(labelText)]);
}

/** `expected` for the token at `at`, which is a punctuator or a non-keyword name. */
function expectedAt(wanted: string, src: Bytes, at: u32): Diagnostic {
  const end = tokenEnd(src, at, false) >>> 0;
  const text = at <= end && end <= src.length ? cut(src, at, end) : NOTHING;
  const found =
    text.length === 0
      ? letters("EOF")
      : text.length > 0 &&
          ((text[0] >= ch("a") && text[0] <= ch("z")) ||
            (text[0] >= ch("A") && text[0] <= ch("Z")) ||
            text[0] === ch("_") ||
            text[0] === ch("$") ||
            text[0] >= 128)
        ? letters("Identifier")
        : text;
  return expected(wanted, found, [at, end]);
}

/** oxc's parser treats what ends at `after` as a complete statement and gives up at what follows on the same line. */
function missingSemicolon(after: u32): Diagnostic {
  const message = "Expected a semicolon or an implicit semicolon after a statement, but found none";
  const base = pinned(error(0, [after, after], message, "Try inserting a semicolon here"));
  return new Diagnostic(DiagnosticKind.OxcFatal, base.start, base.end, base.code, base.args, base.related.moved(), base.class_);
}

/** An error from oxc's scope-building pass. */
function semantic(code: u32, at: [u32, u32], message: string): Diagnostic {
  const base = pinned(error(code, at, message, ""));
  return new Diagnostic(DiagnosticKind.OxcSemantic, base.start, base.end, base.code, base.args, base.related.moved(), base.class_);
}

/** oxc reports `error` when its parser has read up to `now`, which is after the label. */
function noticedAt(error: Pinned<Diagnostic>, now: u32): Diagnostic {
  "use noinline";
  const marker = pinned(Diagnostic.new(error.kind, [now, now], 0, []));
  error.related.push(marker);
  return error.moved();
}

/** Adds the first label's text and a second label. */
function withLabels(error: Pinned<Diagnostic>, first: string, at: [u32, u32], second: string): Diagnostic {
  const old = error.args;
  error.args = [];
  const texts = pinned(vecOf(old));
  texts.push(bytesNear(first));
  error.args = texts.all();
  error.related.push(Diagnostic.new(error.kind, label(at[0], at[1]), 0, [bytesNear(second)]));
  return error.moved();
}

/** The help under an error about a modifier. */
const enum HelpKind {
  None,
  Text,
  /** Lists the modifiers that are allowed there. */
  Allowed,
}
type Help =
  | { readonly kind: HelpKind.None }
  | { readonly kind: HelpKind.Text; readonly value: string }
  | { readonly kind: HelpKind.Allowed; readonly value: Flags };

function helpText(self: Help): string {
  let allowed: Flags;
  switch (self.kind) {
    case HelpKind.None:
      return "";
    case HelpKind.Text:
      return self.value;
    case HelpKind.Allowed:
      allowed = self.value;
      break;
  }
  let left = MODIFIERS;
  let only: string | null = null;
  for (;;) {
    const left2 = left;
    if (left2.length === 0) break;
    left = subarray(left2, 1);
    const modifier = left2[0];
    if ((allowed & modifier) >>> 0 !== modifier) continue;
    only = modifierText(modifier);
    break;
  }
  const popcount322 = popcount32(allowed);
  if (only === null) return "No modifiers are allowed here.";
  if (only !== null && popcount322 === 1) {
    return `Only '${only}' modifier is allowed here.`;
  }
  if (only === null) unreachable();
  let sum: string = `Allowed modifiers are: ${only}`;
  for (;;) {
    const left2 = left;
    if (left2.length === 0) break;
    left = subarray(left2, 1);
    const modifier = left2[0];
    if ((allowed & modifier) >>> 0 !== modifier) continue;
    const it = modifierText(modifier);
    sum = sum + ", " + it;
  }
  return sum;
}

/** `'readonly' modifier <rest>`, at the modifier. */
function aboutModifier(code: u32, given: [Flags, u32], rest: string, help: Help): Diagnostic {
  const [modifier, pos] = given;
  const name = modifierText(modifier);
  const message = `'${name}' modifier ${rest}`;
  return error(code, [pos, (pos + (name.length >>> 0)) >>> 0], message, helpText(help));
}

/** oxc's `ILLEGAL_PRECEDING_MODIFIERS` */
function cannotPrecede(modifier: Flags): Flags {
  const others =
    (ACCESSIBILITY & modifier) >>> 0 === modifier
      ? ACCESSIBILITY | FLAGS_OVERRIDE | FLAGS_STATIC | FLAGS_ACCESSOR | FLAGS_READONLY | FLAGS_ASYNC | FLAGS_ABSTRACT
      : modifier === FLAGS_STATIC
        ? FLAGS_READONLY | FLAGS_ASYNC | FLAGS_ACCESSOR | FLAGS_OVERRIDE | FLAGS_ABSTRACT
        : modifier === FLAGS_OVERRIDE
          ? FLAGS_READONLY | FLAGS_ACCESSOR | FLAGS_ASYNC | FLAGS_AMBIENT
          : modifier === FLAGS_ABSTRACT
            ? FLAGS_OVERRIDE | FLAGS_ACCESSOR | FLAGS_STATIC | FLAGS_PRIVATE | FLAGS_ASYNC
            : modifier === FLAGS_EXPORT
              ? FLAGS_AMBIENT | FLAGS_ABSTRACT | FLAGS_ASYNC
              : modifier === FLAGS_AMBIENT
                ? FLAGS_OVERRIDE
                : modifier === FLAGS_ASYNC
                  ? FLAGS_ABSTRACT
                  : 0;
  return (others | modifier) >>> 0;
}

/** oxc's `check_modifier`: `modifier`, at `pos`, follows the modifiers `seen`. */
export function modifierAfter(errors: Pinned<Records<Diagnostic>>, seen: Flags, modifier: Flags, pos: u32): void {
  "use noinline";
  const conflicting = (cannotPrecede(modifier) & seen) >>> 0;
  if (conflicting === 0) return;
  const twice: Help = { kind: HelpKind.Text, value: "Remove the duplicate modifier." };
  if ((ACCESSIBILITY & modifier) >>> 0 === modifier && (seen & ACCESSIBILITY) !== 0) {
    const end = (pos + (modifierText(modifier).length >>> 0)) >>> 0;
    const message = "Accessibility modifier already seen.";
    errors.push(error(0x404, [pos, end], message, helpText(twice)));
    return;
  }
  if ((seen & modifier) >>> 0 === modifier) {
    errors.push(aboutModifier(1030, [modifier, pos], "already seen.", twice));
    return;
  }
  let other: u32 | null = null;
  for (const item of MODIFIERS) {
    if ((conflicting & item) >>> 0 === item) {
      other = item;
      break;
    }
  }
  if (other === null) return;
  const both = (modifier | other) >>> 0;
  let withAbstract: u32 | null = null;
  for (const item of MODIFIER_AFTER_TABLE) {
    if (both === (item | FLAGS_ABSTRACT) >>> 0) {
      withAbstract = item;
      break;
    }
  }
  let diagnostic: Pinned<Diagnostic>;
  if (withAbstract !== null) {
    const rest = "cannot be used with 'abstract' modifier.";
    const base = pinned(aboutModifier(1243, [withAbstract, pos], rest, { kind: HelpKind.None }));
    diagnostic = new Diagnostic(
      base.kind,
      /* start */ pos,
      /* end */ (pos + (modifierText(modifier).length >>> 0)) >>> 0,
      base.code,
      base.args,
      base.related.moved(),
      base.class_,
    );
  } else if (both === (FLAGS_OVERRIDE | FLAGS_AMBIENT)) {
    const rest = modifier === FLAGS_OVERRIDE ? "cannot be used with 'declare' modifier." : "cannot be used in an ambient context.";
    const code = modifier === FLAGS_OVERRIDE ? 1243 : 0x410;
    const base = pinned(aboutModifier(code, [FLAGS_OVERRIDE, pos], rest, { kind: HelpKind.None }));
    diagnostic = new Diagnostic(
      base.kind,
      /* start */ pos,
      /* end */ (pos + (modifierText(modifier).length >>> 0)) >>> 0,
      base.code,
      base.args,
      base.related.moved(),
      base.class_,
    );
  } else {
    const rest = `must precede '${modifierText(other)}' modifier.`;
    diagnostic = aboutModifier(1029, [modifier, pos], rest, { kind: HelpKind.None });
  }
  errors.push(diagnostic);
}

/**
 * oxc's `verify_modifiers`: calls `report` with each keyword of `modifiers` that isn't in `allowed`. oxc only
 * remembers the last position of each keyword.
 */
function verify(modifiers: Lasting<Modifier[]>, allowed: Flags, report: (a: [Flags, u32]) => void): void {
  for (let index = 0; index < modifiers.length; index++) {
    const it = modifiers[index];
    const kind = it.kind;
    if (kind.kind !== ModifierKindTag.Keyword) continue;
    const modifier = kind.value;
    if ((allowed & modifier) >>> 0 !== modifier) {
      const from = index + 1;
      if (!anyFrom(from, modifiers.length, i => equalsModifierKind(modifiers[i].kind, it.kind))) report([modifier, it.pos]);
    }
  }
}

const MISPLACED_DECORATOR: string = "Decorators are not valid here.";

function decorator(modifier: Modifier): ExprId | null {
  "use inline";
  const kind = modifier.kind;
  if (kind.kind === ModifierKindTag.Decorator) return kind.value;
  return null;
}

/** The spans of the decorators among `modifiers`. */
function decorators(f: FileInGrowable, modifiers: Span<ModifierId>): Vec<[u32, u32]> {
  const [from, to]: [usize, usize] = modifiers.range();
  const modifierList: Lasting<Modifier[]> = from <= to && to <= f.modifiers.length ? subarray(f.modifiers.room, from, to) : [];
  const all = pinned(new Vec<[u32, u32]>());
  for (const item of modifierList) {
    const f2 = (it: Modifier): [u32, u32] | null => {
      const pos = it.pos;
      const exprId = decorator(it);
      if (exprId === null) return null;
      const span = outerSpan(f, exprId);
      if (span === null) return null;
      return [pos, span[1]];
    };
    const f22 = f2(item);
    if (f22 === null) continue;
    all.push(f22);
  }
  return all.moved();
}

function keywords(modifiers: Lasting<Modifier[]>): Flags {
  "use inline";
  let sum: u32 = 0;
  for (const modifier of modifiers) sum = (sum | modifierKindFlag(modifier.kind)) >>> 0;
  return sum;
}

const AMBIENT_IMPLEMENTATION: string = "An implementation cannot be declared in ambient contexts.";

function implementationInAmbientContext(openBrace: u32): Diagnostic {
  return error(1183, [openBrace, openBrace], AMBIENT_IMPLEMENTATION, "");
}

/** Checks `func`'s parameters in the order oxc's parser reads them. Returns false if oxc gives up. */
function parameters(f: FileInGrowable, src: Bytes, func: Func, site: CallSite): boolean {
  const isAmbient = site.isAmbient;
  const { params, pats, modifiers, modifiersOfParams, types, exprs, parens, diagnostics: errors } = f;
  const [from, to]: [usize, usize] = func.params.range();
  const list: Lasting<Param[]> = from <= to && to <= params.length ? subarray(params.room, from, to) : [];
  let hasOptional: boolean = false;
  const fromStart = func.params.start;
  const end = (func.params.start + func.params.len) >>> 0;
  const count = Math.min(list.length, end - fromStart);
  for (let index = 0; index < count; index++) {
    const id = paramIdFrom(fromStart + index);
    const param = list[index];
    const at = param.pat;
    if (at >= pats.length) continue;
    const name = pats.room[at];
    const modifierList = id < modifiersOfParams.length ? modifiersOfParams.room[id] : null;
    const [from2, to]: [usize, usize] = (modifierList ?? EMPTY_SPAN).range();
    const modifierList2: Lasting<Modifier[]> = from2 <= to && to <= modifiers.length ? subarray(modifiers.room, from2, to) : [];
    const allowed = func.kind === FnKind.Constructor && !site.isJavascript ? PARAMETER_PROPERTY : 0;
    // oxc checks the modifiers before it continues, and everything else after the parameter.
    const afterModifiers = modifierList2.length > 0 ? (modifierList2[modifierList2.length - 1].pos + 1) >>> 0 : param.pos;
    verify(modifierList2, allowed, it => {
      const help: Help = { kind: HelpKind.Allowed, value: allowed };
      let found: Pinned<Diagnostic>;
      if (site.isJavascript) {
        const message = "Parameter modifiers can only be used in TypeScript files.";
        const end = (it[1] + (modifierText(it[0]).length >>> 0)) >>> 0;
        found = error(8012, [it[1], end], message, helpText(help));
      } else {
        found = aboutModifier(1090, it, "cannot appear on a parameter.", help);
      }
      errors.push(noticedAt(found, afterModifiers));
    });
    if (!site.isClassMember || site.isJavascript) {
      for (const item of modifierList2) {
        const f2 = (it: Modifier): [Modifier, ExprId] | null => {
          const exprId = decorator(it);
          if (exprId === null) return null;
          return [it, exprId];
        };
        const modifier = f2(item);
        if (modifier === null) continue;
        const [it, e] = modifier;
        if (e >= exprs.length) continue;
        const inner = exprs.room[e];
        const all = parens.all();
        let sum: u32 = inner.end;
        for (const item of all) {
          if (item[0] !== e) continue;
          sum = Math.max(sum, item[2]);
        }
        errors.push(noticedAt(pinned(error(0, [it.pos, sum], MISPLACED_DECORATOR, "")), param.loc.end));
      }
    }
    const isOptional = (param.flags & FLAGS_OPTIONAL) !== 0;
    const whole = param.pos;
    const paramWhole = param.loc.end;
    const isProperty = (keywords(modifierList2) & PARAMETER_PROPERTY) !== 0;
    if (isProperty && func.kind === FnKind.Constructor && func.body.kind === FnBodyKind.None) {
      const message = "A parameter property is only allowed in a constructor implementation.";
      errors.push(semantic(2369, [whole, paramWhole], message));
    }
    if ((param.flags & FLAGS_REST) !== 0) {
      if (modifierList2.length > 0 && modifierKindFlag(modifierList2[modifierList2.length - 1].kind) !== 0) {
        const last = modifierList2[modifierList2.length - 1];
        const after = last.pos + modifierText(modifierKindFlag(last.kind)).length;
        const dots = skipTrivia(src, after) >>> 0;
        errors.push(fatal([dots, (dots + 3) >>> 0], "Unexpected token"));
        return false;
      }
      if (isOptional) {
        const question = skipTrivia(src, name.end) >>> 0;
        const help = "Remove this `?`. The default value is an empty array";
        const message = "A rest parameter cannot be optional";
        errors.push(error(1047, [question, (question + 1) >>> 0], message, help));
      }
      if (exprIdIsSome(param.default_) && typeNodeIdIsNone(param.ty)) {
        const message = "A rest parameter cannot have an initializer.";
        errors.push(noticedAt(pinned(error(0, [name.pos, param.loc.end], message, "")), param.loc.end));
      } else {
        const { ty: at, default_: at2 } = param;
        if (at < types.length && at2 < exprs.length) {
          const ty = types.room[at];
          // After the type, and the parentheses around it.
          let equals: usize = skipTrivia(src, ty.end);
          for (;;) {
            if (!(equals < src.length && src[equals] === ch(")"))) break;
            equals = skipTrivia(src, equals + 1);
          }
          const found = pinned(fatal([equals >>> 0, ((equals >>> 0) + 1) >>> 0], "Expected `,` or `)` but found `=`"));
          const open = func.anchor;
          const open2 = (func.anchor + 1) >>> 0;
          errors.push(noticedAt(pinned(withLabels(found, "`,` or `)` expected", [open, open2], "Opened here")), equals >>> 0));
          return false;
        }
      }
      if (index + 1 < list.length) {
        const message = "A rest parameter must be last in a parameter list";
        errors.push(fatal([whole, paramWhole], message));
        return false;
      }
      const comma = skipTrivia(src, param.loc.end);
      if (comma < src.length && src[comma] === ch(",") && !isAmbient) {
        const message = "A rest parameter or binding pattern may not have a trailing comma.";
        errors.push(error(0, [comma >>> 0, ((comma >>> 0) + 1) >>> 0], message, "Remove the trailing comma here"));
      }
      continue;
    }
    if (isOptional && exprIdIsSome(param.default_)) {
      const message = "A parameter cannot have a question mark and an initializer.";
      errors.push(noticedAt(pinned(error(1015, [name.pos, name.end], message, "")), param.loc.end));
    }
    if (isProperty) {
      const kind = name.kind;
      if (kind.kind === PatKindTag.Ident && kind.value === constructor && func.kind === FnKind.Constructor) {
        const message = "'constructor' cannot be used as a parameter property name.";
        errors.push(noticedAt(pinned(error(2398, [name.pos, name.end], message, "")), param.loc.end));
      } else if (kind.kind !== PatKindTag.Ident) {
        const message = "A parameter property may not be declared using a binding pattern.";
        errors.push(noticedAt(error(1187, [whole, paramWhole], message, ""), param.loc.end));
      }
    }
    if (isOptional) {
      hasOptional = true;
    } else if (hasOptional && exprIdIsNone(param.default_)) {
      const message = "A required parameter cannot follow an optional parameter.";
      errors.push(noticedAt(error(1016, [whole, paramWhole], message, ""), param.loc.end));
    }
  }
  return true;
}

/** A `this` at `at` that isn't the first parameter. */
export function thisAfterParameter(errors: Pinned<Records<Diagnostic>>, at: u32): void {
  "use cold";
  const message = "Identifier expected. 'this' is a reserved word that cannot be used here.";
  errors.push(fatal([at, (at + 4) >>> 0], message));
}

/** oxc's `checkGetter` and `checkSetter`, minus what all JavaScript parsers report: parameter count, rest parameter. */
function accessor(f: FileInGrowable, func: Func): Pinned<Diagnostic> | null {
  const at = func.typeParams.start;
  const at2 = wrappingSub(func.typeParams.range()[1], 1);
  if (at < f.typeParams.length && at2 < f.typeParams.length) {
    const first = f.typeParams.room[at];
    const last = f.typeParams.room[at2];
    if (!func.typeParams.isEmpty()) {
      // The label includes the angle brackets.
      const message = "An accessor cannot have type parameters.";
      return error(1094, [first.start, last.end], message, "");
    }
  }
  const funcAt = func.params.start;
  if (funcAt >= f.params.length) return null;
  const only = f.params.room[funcAt];
  if (func.kind !== FnKind.Setter || func.params.len !== 1 || (only.flags & FLAGS_REST) !== 0) return null;
  const at3 = func.ret;
  if (at3 < f.types.length) {
    const ret = f.types.room[at3];
    const message = "A 'set' accessor cannot have a return type annotation.";
    return error(1095, [ret.pos, ret.end], message, "");
  }
  if ((only.flags & FLAGS_OPTIONAL) !== 0) {
    const message = "A 'set' accessor cannot have an optional parameter.";
    return error(1051, [only.pos, only.loc.end], message, "");
  }
  if (exprIdIsSome(only.default_)) {
    const message = "A 'set' accessor cannot have an initializer.";
    return error(0, [func.anchor, func.anchor], message, "");
  }
  return null;
}

/** True if `declare` is one of the modifiers on the declaration `func`. */
function isAfterDeclare(src: Bytes, func: Func): boolean {
  let at: usize = func.start;
  for (;;) {
    const rest: Bytes = at <= src.length ? cut(src, at) : NOTHING;
    let count = 0;
    for (const item of rest) {
      if (!isAsciiLower(item)) break;
      count++;
    }
    const x = cut(rest, 0, count);
    if (isText(x, "declare")) return true;
    if (isText(x, "export") || isText(x, "default") || isText(x, "async")) at = skipTrivia(src, at + count);
    else return false;
  }
}

/** The parser's state when it calls into this file. */
class CallSite implements Value {
  constructor(
    /** The end of the last token. */
    readonly now: u32,
    /** `ctx::AMBIENT` */
    readonly isAmbient: boolean,
    /** `ctx::TYPE` */
    readonly isInType: boolean,
    /** `ctx::CLASS_MEMBER` */
    readonly isClassMember: boolean,
    readonly isJavascript: boolean,
  ) {}
}

/** Call at the end of the function `id`. `openBrace`: the `{` of its body. */
function oxcFunction(f: FileInGrowable, src: Bytes, id: FnId, openBrace: u32, site: CallSite, canEndHere: boolean): void {
  "use cold";
  if (id >= f.fns.length) return;
  const func = f.fns.room[id];
  const { now, isAmbient } = site;
  if (!parameters(f, src, func, site)) return;
  const hasBody = func.body.kind !== FnBodyKind.None;
  const at = func.thisParam;
  if (at < f.params.length) {
    const this_ = f.params.room[at];
    const at2 = this_.pos;
    const at3 = this_.loc.end;
    const kind = func.kind;
    let found: Pinned<Diagnostic> | null;
    if (kind === FnKind.Arrow) {
      const message = "An arrow function cannot have a `this` parameter.";
      const help = "Arrow function does not bind `this` and inherits `this` from the outer scope";
      found = noticedAt(error(2730, [at2, at3], message, help), func.anchor);
    } else if (kind === FnKind.Constructor || kind === FnKind.ConstructorType || kind === FnKind.ConstructSignature) {
      const message = "A constructor cannot have a `this` parameter.";
      found = noticedAt(error(2681, [at2, at3], message, ""), now);
    } else {
      found = null;
    }
    if (found !== null) f.diagnostics.push(found);
  }
  const kind = func.kind;
  if (kind === FnKind.Getter || kind === FnKind.Setter) {
    const found = accessor(f, func);
    if (found !== null && (found.code !== 0 || (!site.isInType && !site.isJavascript))) {
      // A signature in a type can have an initializer.
      // These labels extend to a bracket.
      switch (found.code) {
        case 1094: {
          const lessThan = skipTriviaBack(src, found.start) >>> 0;
          found.start = Math.max(lessThan - 1, 0);
          found.end = ((skipTrivia(src, found.end) >>> 0) + 1) >>> 0;
          if (site.isInType) {
            const found2 = pinned(fatal([found.start, (found.start + 1) >>> 0], "Expected `(` but found `<`"));
            found2.args = [letters("Expected `(` but found `<`"), NOTHING, letters("`(` expected")];
            f.diagnostics.push(found2);
            return;
          }
          break;
        }
        case 1095:
          found.start = colonBefore(src, found.start);
          break;
        case 0: {
          const at = func.params.start;
          const last = at < f.params.length ? f.params.room[at] : null;
          const close = skipTrivia(src, last !== null ? last.loc.end : 0);
          found.end = ((close >>> 0) + 1) >>> 0;
          break;
        }
      }
      f.diagnostics.push(noticedAt(found, now));
    }
  }
  // After `declare function f() {}` oxc requires the end of a statement, and only then checks what it parsed.
  if (func.kind === FnKind.Decl && hasBody && !canEndHere && isAfterDeclare(src, func)) {
    f.diagnostics.push(missingSemicolon(now));
    return;
  }
  if (func.kind === FnKind.Decl && isAmbient && hasBody) {
    const found = pinned(implementationInAmbientContext(openBrace));
    f.diagnostics.push(noticedAt(found, now));
  }
  if ((func.flags & FLAGS_GENERATOR) !== 0 && (isAmbient || !hasBody)) {
    // From the `*`, or from the start of what is only a signature.
    const star = Math.max(skipTriviaBack(src, func.namePos) - 1, 0) >>> 0;
    let found: Pinned<Diagnostic>;
    if (isAmbient) {
      const message = "Generators are not allowed in an ambient context.";
      found = error(1221, [star, now], message, "");
    } else {
      const message = "An overload signature cannot be declared as a generator.";
      const start = func.kind === FnKind.Decl ? func.start : star;
      found = error(1222, [start, now], message, "");
    }
    // Reported at the token after the signature. In `function* enum() {}` oxc has given up by then.
    const next = skipTrivia(src, now) >>> 0;
    f.diagnostics.push(noticedAt(found, next));
  }
}

/** The `:` of the type annotation whose type starts at `ty`. */
function colonBefore(src: Bytes, ty: u32): u32 {
  "use inline";
  return Math.max((skipTriviaBack(src, ty) >>> 0) - 1, 0);
}

/** A member of a class, after its last token. */
class ClassMember implements Value {
  unused: u8 = 0;

  constructor(
    readonly member: Member,
    /** From the first token of its name to the end of the name. */
    readonly name: [u32, u32],
    readonly site: CallSite,
  ) {}
}

/** The span of oxc's `PropertyKey`: for `[a]` it's `a`. */
function keySpan(src: Bytes, given: [u32, u32]): [u32, u32] {
  const [start, end] = given;
  if (start < src.length && src[start] === ch("["))
    return [skipTrivia(src, start + 1) >>> 0, skipTriviaBack(src, Math.max(end - 1, 0)) >>> 0];
  return [start, end];
}

/** How oxc's messages name a member: a string without its quotes, anything else verbatim. */
function keyText(src: Bytes, given: [u32, u32]): Bytes {
  const [start, end] = given;
  const text = start <= end && end <= src.length ? cut(src, start, end) : NOTHING;
  if (
    text.length >= 2 &&
    (text[0] === ch('"') || text[0] === ch("'")) &&
    (text[text.length - 1] === ch('"') || text[text.length - 1] === ch("'"))
  ) {
    const inner = cut(text, 1, text.length - 1);
    return inner;
  }
  return text;
}

/** The span of `e` with the parentheses around it. The list of parentheses isn't sorted yet. */
function outerSpan(f: FileInGrowable, e: ExprId): [u32, u32] | null {
  if (e >= f.exprs.length) return null;
  const inner = f.exprs.room[e];
  const all = f.parens.all();
  let sum: [u32, u32] = [inner.pos, inner.end];
  for (const item of all) {
    if (item[0] !== e) continue;
    const span = sum;
    sum = [Math.min(span[0], item[1]), Math.max(span[1], item[2])];
  }
  return sum;
}

/** Reports the modifiers of a `static {}` block, which can't have any. */
export function staticBlock(f: FileInGrowable, modifiers: Span<ModifierId>): void {
  "use cold";
  const misplaced = pinned(decorators(f, modifiers));
  const { modifiers: modifierList, diagnostics: errors } = f;
  for (const item of misplaced.all()) errors.push(error(0, item, MISPLACED_DECORATOR, ""));
  const [from, to]: [usize, usize] = modifiers.range();
  const modifierList2: Lasting<Modifier[]> = from <= to && to <= modifierList.length ? subarray(modifierList.room, from, to) : [];
  const after = modifierList2.length > 0 ? (modifierList2[modifierList2.length - 1].pos + 1) >>> 0 : 0;
  verify(modifierList2, 0, ([modifier, pos]) => {
    const end = (pos + (modifierText(modifier).length >>> 0)) >>> 0;
    errors.push(noticedAt(pinned(error(1184, [pos, end], "Modifiers cannot appear here.", "")), after));
  });
}

/** Checks the modifiers of an index signature. `allowed`: `readonly`, and in a class `static`. */
export function indexSignature(f: FileInGrowable, modifiers: Span<ModifierId>, allowed: Flags): void {
  "use cold";
  const misplaced = pinned(decorators(f, modifiers));
  const { modifiers: modifierList, diagnostics: errors } = f;
  for (const item of misplaced.all()) errors.push(error(0, item, MISPLACED_DECORATOR, ""));
  const [from, to]: [usize, usize] = modifiers.range();
  const modifierList2: Lasting<Modifier[]> = from <= to && to <= modifierList.length ? subarray(modifierList.room, from, to) : [];
  const after = modifierList2.length > 0 ? (modifierList2[modifierList2.length - 1].pos + 1) >>> 0 : 0;
  verify(modifierList2, allowed, it => {
    const rest = "cannot appear on an index signature.";
    errors.push(noticedAt(pinned(aboutModifier(1071, it, rest, { kind: HelpKind.Allowed, value: allowed })), after));
  });
}

/** Reports what oxc's parser reports about a class member that's neither a static block nor an index signature. */
function classMember(f: FileInGrowable, src: Bytes, it: Pinned<ClassMember>): void {
  "use cold";
  const member = it.member;
  const { now, isAmbient } = it.site;
  const at = member.func;
  const func: Func | null = at < f.fns.length ? f.fns.room[at] : null;
  const hasBody = func !== null && func.body.kind !== FnBodyKind.None;
  const openBrace = f.bodyStarts.length > 0 ? f.bodyStarts.room[f.bodyStarts.length - 1][1] : 0;
  const initializer = outerSpan(f, member.init);
  const onOverload: Pinned<Vec<[u32, u32]>> =
    func !== null && func.body.kind === FnBodyKind.None ? decorators(f, member.modifiers) : new Vec<[u32, u32]>();
  const typeNode = func !== null ? (func.ret < f.types.length ? f.types.room[func.ret] : null) : null;
  const returnType = typeNode;
  const typeParams = func !== null ? func.typeParams : EMPTY_SPAN;
  const typeParamsAt = typeParams.start;
  const at2 = wrappingSub(typeParams.range()[1], 1);
  const typeParams2 = typeParamsAt < f.typeParams.length ? f.typeParams.room[typeParamsAt] : null;
  const typeParams3 = at2 < f.typeParams.length ? f.typeParams.room[at2] : null;
  const { modifiers: modifierList, diagnostics: errors } = f;
  const [from, to]: [usize, usize] = member.modifiers.range();
  const modifierList2: Lasting<Modifier[]> = from <= to && to <= modifierList.length ? subarray(modifierList.room, from, to) : [];
  const seen = keywords(modifierList2);
  const key = keySpan(src, it.name);
  const name = keyText(src, key);
  const keyAt = key[0];
  const isPrivate = keyAt < src.length && src[keyAt] === ch("#");
  const isAbstract = (seen & FLAGS_ABSTRACT) !== 0;
  // The `?` or the `!` after the name.
  const postfix = skipTrivia(src, it.name[1]) >>> 0;
  const postfix2 = (postfix + 1) >>> 0;
  // The `!` of `a?!`.
  const exclamation = (member.flags & FLAGS_OPTIONAL) !== 0 ? skipTrivia(src, postfix2) >>> 0 : postfix;
  const exclamation2 = (exclamation + 1) >>> 0;
  // After the modifiers, and after the name.
  const [beforeName, afterName] = it.name;
  if (it.site.isJavascript) {
    const afterModifiers = modifierList2.length > 0 ? (modifierList2[modifierList2.length - 1].pos + 1) >>> 0 : 0;
    verify(modifierList2, JAVASCRIPT, ([modifier, pos]) => {
      const name = modifierText(modifier);
      const message = `The '${name}' modifier can only be used in TypeScript files.`;
      errors.push(noticedAt(pinned(error(8009, [pos, (pos + (name.length >>> 0)) >>> 0], message, "")), afterModifiers));
    });
  }
  verify(modifierList2, ~FLAGS_EXPORT & 0x1fbfffff, it => {
    const rest = "cannot appear on class elements of this kind.";
    errors.push(noticedAt(pinned(aboutModifier(1031, it, rest, { kind: HelpKind.None })), beforeName));
  });
  // `static constructor() {}` is a method.
  const memberKind = member.kind;
  const kind = memberKind === MemberKind.Constructor && (seen & FLAGS_STATIC) !== 0 ? MemberKind.Method : memberKind;
  const onlyOnProperty = "can only appear on a property declaration.";
  const onlyOnPropertyOrIndex = "can only appear on a property declaration or index signature.";
  if (kind !== MemberKind.Constructor) {
    // oxc's `parse_class_element_name`
    verify(modifierList2, ~(FLAGS_CONST | FLAGS_IN | FLAGS_OUT) & 0x1fbfffff, (it: [Flags, u32]): void => {
      const x = it[0] === FLAGS_CONST;
      const found = x
        ? pinned(error(1248, [it[1], (it[1] + 5) >>> 0], "A class member cannot have the 'const' keyword.", "Did you mean `readonly`?"))
        : pinned(aboutModifier(1274, it, MISPLACED_VARIANCE, { kind: HelpKind.None }));
      errors.push(noticedAt(found, beforeName));
    });
    if (isPrivate && !it.site.isJavascript) {
      verify(modifierList2, ~ACCESSIBILITY & 0x1fbfffff, ([modifier, pos]) => {
        const end = (pos + (modifierText(modifier).length >>> 0)) >>> 0;
        const message = "An accessibility modifier cannot be used with a private identifier.";
        const help =
          "Private identifiers are enforced at runtime, while accessibility modifiers only affect type checking, so using both is redundant.";
        errors.push(noticedAt(error(18010, [pos, end], message, help), afterName));
      });
    }
  }
  switch (kind) {
    case MemberKind.Getter:
    case MemberKind.Setter: {
      if ((member.flags & FLAGS_OPTIONAL) !== 0) {
        errors.push(expected("(", letters("?"), [postfix, postfix2]));
        return;
      }
      if (isAmbient && hasBody) errors.push(implementationInAmbientContext(openBrace));
      if (isAbstract && hasBody) {
        const all = pinned(new Buf());
        for (const item of [letters("Accessor"), letters(" '"), name, letters("' cannot have an "), letters("implementation")] as const) {
          all.add(item);
        }
        const message = pinned(concat(all.bytes(), letters(" because it is marked abstract.")));
        errors.push(noticedAt(errorWithText(1318, key, message.bytes(), ""), now));
      }
      const allowed = ~(FLAGS_ASYNC | FLAGS_AMBIENT | FLAGS_ACCESSOR) & 0x1fbfffff;
      verify(modifierList2, allowed, it => {
        const x = it[0] === FLAGS_ACCESSOR;
        const found = x
          ? pinned(aboutModifier(1275, it, onlyOnProperty, { kind: HelpKind.None }))
          : pinned(aboutModifier(0, it, "cannot be used here.", { kind: HelpKind.None }));
        errors.push(noticedAt(found, now));
      });
      break;
    }
    case MemberKind.Constructor: {
      const allowed = ~(FLAGS_AMBIENT | FLAGS_READONLY | FLAGS_ACCESSOR) & 0x1fbfffff;
      verify(modifierList2, allowed, it => {
        const x = it[0];
        let found: Pinned<Diagnostic>;
        if (x === FLAGS_AMBIENT) {
          const rest = "cannot appear on a constructor declaration.";
          found = aboutModifier(1031, it, rest, { kind: HelpKind.None });
        } else if (x === FLAGS_READONLY) {
          found = aboutModifier(0x400, it, onlyOnPropertyOrIndex, { kind: HelpKind.None });
        } else {
          found = aboutModifier(1275, it, onlyOnProperty, { kind: HelpKind.None });
        }
        errors.push(noticedAt(found, beforeName));
      });
      if (isAbstract) errors.push(noticedAt(error(1242, key, MISPLACED_ABSTRACT, ""), now));
      if (isAmbient && hasBody) errors.push(implementationInAmbientContext(openBrace));
      if (typeParams2 !== null && typeParams3 !== null) {
        const start = Math.max((skipTriviaBack(src, typeParams2.start) >>> 0) - 1, 0);
        const end = ((skipTrivia(src, typeParams3.end) >>> 0) + 1) >>> 0;
        errors.push(typeParametersOfConstructor([start, end], now));
      }
      if (returnType !== null) {
        const message = "Type annotation cannot appear on a constructor declaration.";
        errors.push(noticedAt(error(1093, [returnType.pos, returnType.end], message, ""), now));
      }
      break;
    }
    case MemberKind.Method: {
      const allowed = ~(FLAGS_AMBIENT | FLAGS_READONLY | FLAGS_ACCESSOR) & 0x1fbfffff;
      verify(modifierList2, allowed, it => {
        const x = it[0];
        const rest =
          x === FLAGS_AMBIENT
            ? "cannot appear on class elements of this kind."
            : x === FLAGS_READONLY
              ? onlyOnPropertyOrIndex
              : onlyOnProperty;
        const x2 = it[0];
        const code = x2 === FLAGS_AMBIENT ? 1031 : x2 === FLAGS_READONLY ? 0x400 : 1275;
        errors.push(noticedAt(pinned(aboutModifier(code, it, rest, { kind: HelpKind.Allowed, value: METHOD })), afterName));
      });
      if (isAbstract && isPrivate) errors.push(noticedAt(error(18019, key, ABSTRACT_PRIVATE, ""), afterName));
      if (isAmbient && hasBody) errors.push(noticedAt(pinned(implementationInAmbientContext(openBrace)), now));
      if (isAbstract && hasBody) {
        const all = pinned(new Buf());
        for (const item of [letters("Method"), letters(" '"), name, letters("' cannot have an "), letters("implementation")] as const) {
          all.add(item);
        }
        const message = pinned(concat(all.bytes(), letters(" because it is marked abstract.")));
        errors.push(noticedAt(errorWithText(1245, key, message.bytes(), ""), now));
      }
      break;
    }
    case MemberKind.Property:
      if ((seen & FLAGS_ACCESSOR) !== 0) {
        if ((member.flags & FLAGS_OPTIONAL) !== 0) {
          const message = "An 'accessor' property cannot be declared optional.";
          errors.push(error(1276, [postfix, postfix2], message, "Remove this `?`"));
        }
        const others = ACCESSIBILITY | FLAGS_STATIC | FLAGS_ABSTRACT | FLAGS_OVERRIDE;
        verify(modifierList2, (others | FLAGS_ACCESSOR) >>> 0, ([modifier, pos]: [Flags, u32]): void => {
          const name = modifierText(modifier);
          const message = `'accessor' modifier cannot be used with '${name}' modifier.`;
          const at = (pos + (name.length >>> 0)) >>> 0;
          const help = helpText({ kind: HelpKind.Allowed, value: others });
          errors.push(noticedAt(error(1243, [pos, at], message, help), now));
        });
        const isDisallowed = (isAmbient && (seen & FLAGS_AMBIENT) === 0) || isAbstract || (seen & FLAGS_STATIC) !== 0;
        if ((member.flags & FLAGS_DEFINITE) !== 0) {
          const found = definite([exclamation, exclamation2], initializer !== null, member.ty, isDisallowed);
          const diagnostic: Pinned<Diagnostic> | null = found !== null ? noticedAt(found, now) : null;
          if (diagnostic !== null) errors.push(diagnostic);
        }
        break;
      }
      verify(modifierList2, ~FLAGS_ASYNC & 0x1fbfffff, it => {
        errors.push(noticedAt(pinned(aboutModifier(0, it, "cannot be used here.", { kind: HelpKind.None })), afterName));
      });
      if (isAbstract && isPrivate) {
        const modifier = FLAGS_ABSTRACT as u32;
        let found: Modifier | null = null;
        for (let i = modifierList2.length - 1; i >= 0; i--) {
          const item = modifierList2[i];
          if (modifierKindFlag(item.kind) === modifier) {
            found = item;
            break;
          }
        }
        const at = found !== null ? found.pos : 0;
        errors.push(noticedAt(error(18019, [at, (at + 8) >>> 0], ABSTRACT_PRIVATE, ""), now));
      }
      if (initializer !== null) {
        if (isAbstract) {
          const all = pinned(new Buf());
          for (const item of [letters("Property"), letters(" '"), name, letters("' cannot have an "), letters("initializer")] as const) {
            all.add(item);
          }
          const message = pinned(concat(all.bytes(), letters(" because it is marked abstract.")));
          errors.push(noticedAt(errorWithText(1267, key, message.bytes(), ""), now));
        }
        const isConstant = (seen & FLAGS_READONLY) !== 0 && typeNodeIdIsNone(member.ty);
        if (isAmbient && !isConstant) errors.push(noticedAt(error(1039, initializer, AMBIENT_INITIALIZER, ""), now));
      }
      if ((member.flags & FLAGS_DEFINITE) !== 0) {
        const isDisallowed = isAmbient || isAbstract || (seen & FLAGS_STATIC) !== 0;
        const found = definite([exclamation, exclamation2], initializer !== null, member.ty, isDisallowed);
        const diagnostic: Pinned<Diagnostic> | null = found !== null ? noticedAt(found, now) : null;
        if (diagnostic !== null) errors.push(diagnostic);
      }
      break;
  }
  for (const at of onOverload.all()) {
    const message = "A decorator can only decorate a method implementation, not an overload.";
    errors.push(noticedAt(pinned(error(1249, at, message, "Move this after all the overloads")), now));
  }
  // Reported by oxc's scope-building pass.
  if ((kind === MemberKind.Getter || kind === MemberKind.Setter) && !hasBody && !isAbstract && !isAmbient) {
    const message = "Getters and setters must have an implementation.";
    errors.push(semantic(0, key, message));
  }
}

/** `at`: from the `<` to the `>` of a constructor's type parameters. `now`: the end of the constructor. */
function typeParametersOfConstructor(at: [u32, u32], now: u32): Diagnostic {
  const message = "Type parameters cannot appear on a constructor declaration";
  const help = "Instead, add type parameters to the class itself";
  return noticedAt(error(1092, at, message, help), now);
}

/** `'constructor'<T>() {}`, a method for TypeScript but the constructor for oxc. `nameEnd`: the end of the string. */
export function typeParametersOfQuotedConstructor(f: FileInGrowable, src: Bytes, func: FnId, given: [u32, u32]): void {
  "use cold";
  const [nameEnd, now] = given;
  if (func >= f.fns.length) return;
  const func2 = f.fns.room[func];
  const start = skipTrivia(src, nameEnd) >>> 0;
  const end = skipTriviaBack(src, func2.anchor) >>> 0;
  f.diagnostics.push(typeParametersOfConstructor([start, end], now));
}

/** Checks the modifiers of an object literal member. The only valid one is `async` on a method. */
export function objectMember(f: FileInGrowable, modifiers: Span<ModifierId>, isMethod: boolean): void {
  "use cold";
  const { modifiers: modifierList, diagnostics: errors } = f;
  const [from, to]: [usize, usize] = modifiers.range();
  const modifierList2: Lasting<Modifier[]> = from <= to && to <= modifierList.length ? subarray(modifierList.room, from, to) : [];
  const allowed = isMethod ? FLAGS_ASYNC : 0;
  verify(modifierList2, allowed, it => {
    const help: Help = { kind: HelpKind.Allowed, value: allowed };
    errors.push(aboutModifier(0, it, "cannot be used here.", help));
  });
}

/** The error for the `!` at `at`, after a variable or property name. `isDisallowed`: `!` is never allowed there. */
function definite(at: [u32, u32], hasInitializer: boolean, ty: TypeNodeId, isDisallowed: boolean): Pinned<Diagnostic> | null {
  let code: u32;
  let message: string;
  if (hasInitializer) {
    const message2 = "Declarations with initializers cannot also have definite assignment assertions.";
    code = 1263;
    message = message2;
  } else if (typeNodeIdIsNone(ty)) {
    const message2 = "Declarations with definite assignment assertions must also have type annotations.";
    code = 1264;
    message = message2;
  } else if (isDisallowed) {
    const message2 = "A definite assignment assertion '!' is not permitted in this context.";
    code = 1255;
    message = message2;
  } else {
    return null;
  }
  return error(code, at, message, "");
}

/**
 * oxc's `checkClass`, which its scope-building pass runs when it leaves a class. Reports abstract members of a
 * non-abstract class, and overloads that aren't followed by an implementation.
 */
export function classMembers(f: FileInGrowable, src: Bytes, members: Lasting<Member[]>, isAbstract: boolean, site: CallSite): void {
  "use cold";
  const { fns, diagnostics: errors } = f;
  for (const it of members) {
    if (!(!isAbstract && (it.flags & FLAGS_ABSTRACT) !== 0)) continue;
    // The parser has already reported an abstract constructor.
    let code: u32;
    let message: string;
    if (it.kind === MemberKind.Property) {
      code = 1253;
      message = "Abstract properties can only appear within an abstract class.";
    } else {
      code = 1244;
      message = "Abstract methods can only appear within an abstract class.";
    }
    const start = it.namePos;
    const end = start < src.length && src[start] === ch("[") ? closingBracket(src, start) : tokenEnd(src, start, false);
    const found = pinned(semantic(code, keySpan(src, [it.namePos, end >>> 0]), message));
    errors.push(noticedAt(found, site.now));
  }
  if (site.isAmbient) return;
  let isInOverloads: boolean = false;
  for (let index = 0; index < members.length; index++) {
    const it = members[index];
    const at = it.func;
    const lacksBody = at < fns.length && fns.room[at].body.kind === FnBodyKind.None;
    const kind = it.kind;
    if (
      !(kind === MemberKind.Method || kind === MemberKind.Getter || kind === MemberKind.Setter || kind === MemberKind.Constructor) ||
      !lacksBody ||
      (it.flags & (FLAGS_ABSTRACT | FLAGS_OPTIONAL)) !== 0
    ) {
      isInOverloads = false;
      continue;
    }
    const at2 = index + 1;
    const next = at2 < members.length ? members[at2] : null;
    if (next !== null) {
      const kind = next.kind;
      if (kind === MemberKind.Method || kind === MemberKind.Getter || kind === MemberKind.Setter || kind === MemberKind.Constructor) {
        const key = next.key;
        let atom: SemaAtom | null;
        if (key.kind === PropKeyKind.Name) {
          // oxc's `staticName`
          atom = key.value;
        } else {
          atom = null;
        }
        const key2 = it.key;
        const atom2 = key2.kind === PropKeyKind.Name ? key2.value : null;
        if (atom === atom2) {
          isInOverloads = true;
          continue;
        }
      }
    }
    const key = it.key;
    const atom = key.kind === PropKeyKind.Name ? key.value : null;
    if (atom !== null || isInOverloads) {
      const isConstructor = it.kind === MemberKind.Constructor && (it.flags & FLAGS_STATIC) === 0;
      let found: Pinned<Diagnostic>;
      if (isConstructor) {
        const start = it.namePos;
        const end = start < src.length && src[start] === ch("[") ? closingBracket(src, start) : tokenEnd(src, start, false);
        found = semantic(2390, keySpan(src, [it.namePos, end >>> 0]), "Constructor implementation is missing.");
      } else {
        const start = it.namePos;
        const end = start < src.length && src[start] === ch("[") ? closingBracket(src, start) : tokenEnd(src, start, false);
        found = semantic(
          2391,
          keySpan(src, [it.namePos, end >>> 0]),
          "Function implementation is missing or not immediately following the declaration.",
        );
      }
      errors.push(noticedAt(found, site.now));
    }
    isInOverloads = false;
  }
}

/** The end of the computed name whose `[` is at `open`. */
function closingBracket(src: Bytes, open: usize): usize {
  let at: usize = open;
  let depth: usize = 0;
  while (at < src.length) {
    switch (src[at]) {
      case ch("["):
      case ch("("):
      case ch("{"):
        depth++;
        break;
      case ch("]"):
      case ch(")"):
      case ch("}"):
        depth = Math.max(depth - 1, 0);
        break;
    }
    at = Math.max(tokenEnd(src, at, false), at + 1);
    if (depth === 0) return at;
    at = skipTrivia(src, at);
  }
  return src.length;
}

const MISPLACED_VARIANCE: string = "can only appear on a type parameter of a class, interface or type alias.";

const MISPLACED_ABSTRACT: string = "'abstract' modifier can only appear on a class, method, or property declaration.";

const ABSTRACT_PRIVATE: string = "'abstract' modifier cannot be used with a private identifier.";

const AMBIENT_INITIALIZER: string = "Initializers are not allowed in ambient contexts.";

/** Checks a variable declaration that has a `!`, or that's in an ambient context with an initializer or `using`. */
export function variable(f: FileInGrowable, src: Bytes, it: VarDecl): void {
  "use cold";
  const at = it.pat;
  if (at >= f.pats.length) return;
  const name = f.pats.room[at];
  const isAmbient = (it.flags & FLAGS_AMBIENT) !== 0;
  const initializer = outerSpan(f, it.init);
  const errors = f.diagnostics;
  if (isAmbient && (it.kind === VarKind.Using || it.kind === VarKind.AwaitUsing)) {
    let code: u32;
    let message: string;
    if ((it.kind as VarKind) === VarKind.Using) {
      code = 1545;
      message = "'using' declarations are not allowed in ambient contexts.";
    } else {
      code = 1546;
      message = "'await using' declarations are not allowed in ambient contexts.";
    }
    errors.push(error(code, [name.pos, name.end], message, ""));
    return;
  }
  if (initializer !== null && isAmbient && (it.kind !== VarKind.Const || typeNodeIdIsSome(it.ty))) {
    errors.push(noticedAt(pinned(error(1039, initializer, AMBIENT_INITIALIZER, "")), initializer[1]));
  }
  if ((it.flags & FLAGS_DEFINITE) !== 0) {
    const at = skipTrivia(src, name.end) >>> 0;
    const diagnostic = definite([at, (at + 1) >>> 0], initializer !== null, it.ty, isAmbient);
    if (diagnostic !== null) errors.push(diagnostic);
  }
}

/** Checks the modifiers of the declaration `statement`, which has modifiers other than `export` and `default`. */
export function declaration(f: FileInGrowable, src: Bytes, statement: StmtId, site: CallSite): void {
  "use cold";
  const modifiers = fileInStmtModifiers_Growable(f, statement);
  if (statement >= f.stmts.length) return;
  const statement2 = f.stmts.room[statement];
  const isDone = decoratorsOfDeclaration(f, src, [statement2, modifiers], site);
  const { modifiers: modifierList, diagnostics: errors } = f;
  const [from, to]: [usize, usize] = modifiers.range();
  const modifierList2: Lasting<Modifier[]> = from <= to && to <= modifierList.length ? subarray(modifierList.room, from, to) : [];
  const isDecorated = modifierList2.some(x => decorator(x) !== null);
  if (isDone) return;
  if (site.isJavascript && !isDecorated) {
    const modifier = modifierInJavascript(src, modifierList2, statement2.kind);
    if (modifier !== null) errors.push(modifier);
    return;
  }
  const kind = statement2.kind;
  let allowed: Flags;
  switch (kind.kind) {
    case StmtKindTag.Fn:
      allowed = FLAGS_AMBIENT | FLAGS_ASYNC;
      break;
    case StmtKindTag.Class:
      allowed = FLAGS_AMBIENT | FLAGS_ABSTRACT;
      break;
    case StmtKindTag.Enum:
      allowed = FLAGS_AMBIENT | FLAGS_CONST;
      break;
    case StmtKindTag.Var:
    case StmtKindTag.Interface:
    case StmtKindTag.TypeAlias:
    case StmtKindTag.Module:
      allowed = FLAGS_AMBIENT;
      break;
    case StmtKindTag.ImportEquals:
      allowed = FLAGS_EXPORT;
      break;
    default:
      return;
  }
  const allowed2 = allowed;
  const isImport = statement2.kind.kind === StmtKindTag.ImportEquals;
  const namesAbstract = isImport || statement2.kind.kind === StmtKindTag.Interface;
  // oxc checks a variable statement's modifiers before it parses the variables.
  const kind2 = statement2.kind;
  const now =
    kind2.kind === StmtKindTag.Var || kind2.kind === StmtKindTag.ImportEquals
      ? modifierList2.length > 0
        ? (modifierList2[modifierList2.length - 1].pos + 1) >>> 0
        : site.now
      : site.now;
  // `export` and `export default` at the start, after the decorators, aren't modifiers for oxc.
  let count = 0;
  for (const item of modifierList2) {
    if (decorator(item) === null) break;
    count++;
  }
  let first: usize = count;
  for (;;) {
    if ((first < modifierList2.length ? modifierKindFlag(modifierList2[first].kind) : 0) !== FLAGS_EXPORT) break;
    first++;
  }
  first += bitOf((first < modifierList2.length ? modifierKindFlag(modifierList2[first].kind) : 0) === FLAGS_DEFAULT);
  const modifierList3: Lasting<Modifier[]> = first <= modifierList2.length ? subarray(modifierList2, first) : [];
  verify(modifierList3, allowed2, it => {
    const x = it[0];
    let found: Pinned<Diagnostic>;
    if (x === FLAGS_ABSTRACT && namesAbstract) {
      found = error(1242, [it[1], (it[1] + 8) >>> 0], MISPLACED_ABSTRACT, "");
    } else if (x === FLAGS_AMBIENT && isImport) {
      const message = "A 'declare' modifier cannot be used with an import declaration.";
      found = error(1079, [it[1], (it[1] + 7) >>> 0], message, "");
    } else {
      found = aboutModifier(0, it, "cannot be used here.", { kind: HelpKind.Allowed, value: allowed2 });
    }
    errors.push(noticedAt(found, now));
  });
}

/**
 * Returns oxc's error about the first modifier in `modifierList`, a JavaScript statement's modifiers, that JavaScript
 * doesn't have. oxc treats it as a name, or as something that can't follow `export`.
 */
function modifierInJavascript(src: Bytes, modifierList: Lasting<Modifier[]>, kind: StmtKind): Pinned<Diagnostic> | null {
  const index = 0 as usize;
  let first: usize = bitOf((index < modifierList.length ? modifierKindFlag(modifierList[index].kind) : 0) === FLAGS_EXPORT);
  if (first === 1) {
    const index = 1 as usize;
    if ((index < modifierList.length ? modifierKindFlag(modifierList[index].kind) : 0) === FLAGS_DEFAULT) {
      // oxc accepts this in every file.
      const index2 = 2 as usize;
      if (
        (index2 < modifierList.length ? modifierKindFlag(modifierList[index2].kind) : 0) === FLAGS_ABSTRACT &&
        kind.kind === StmtKindTag.Class
      )
        return null;
      first = 2;
    }
  }
  if (first >= modifierList.length) return null;
  const it = modifierList[first];
  const end = (it.pos + (modifierText(modifierKindFlag(it.kind)).length >>> 0)) >>> 0;
  // A duplicate `export`, which is already reported.
  const flag2 = modifierKindFlag(it.kind);
  if (flag2 === FLAGS_ASYNC) {
    if (kind.kind === StmtKindTag.Fn) return null;
  }
  if (flag2 === FLAGS_EXPORT) return null;
  if (flag2 === FLAGS_CONST) {
    const keyword = skipTrivia(src, end) >>> 0;
    const message = "Identifier expected. 'enum' is a reserved word that cannot be used here.";
    return fatal([keyword, (keyword + 4) >>> 0], message);
  }
  if (first === 0) return missingSemicolon(end);
  return unexpected([it.pos, end]);
}

/** Reports errors about `statement`'s decorators. Returns true if nothing else should be reported about its modifiers. */
function decoratorsOfDeclaration(f: FileInGrowable, src: Bytes, given: [Stmt, Span<ModifierId>], site: CallSite): boolean {
  const [statement, modifiers] = given;
  const spans = pinned(decorators(f, modifiers));
  if (spans.length === 0) return false;
  const kind = statement.kind;
  let firstVariable: Pat | null;
  if (kind.kind === StmtKindTag.Var) {
    const list = kind.value;
    const at = list.start;
    const first = at < f.varDecls.length && list.len > 0 ? f.varDecls.room[at] : null;
    const pat = first !== null ? (first.pat < f.pats.length ? f.pats.room[first.pat] : null) : null;
    firstVariable = pat;
  } else {
    firstVariable = null;
  }
  // oxc assumes a class follows `export @a`. This is where it expects the class's `{`.
  const statementKind = statement.kind;
  let afterName: u32 | null;
  switch (statementKind.kind) {
    case StmtKindTag.Fn: {
      const it = statementKind.value;
      afterName = it < f.fns.length ? f.fns.room[it].anchor : null;
      break;
    }
    case StmtKindTag.Var:
      if (firstVariable !== null) {
        afterName = firstVariable.kind.kind === PatKindTag.Ident ? skipTrivia(src, firstVariable.end) >>> 0 : firstVariable.pos;
      } else {
        afterName = null;
      }
      break;
    case StmtKindTag.TypeAlias: {
      const it = statementKind.value;
      if (it < f.aliases.length) {
        const end = tokenEnd(src, f.aliases.room[it].namePos, false);
        afterName = skipTrivia(src, end) >>> 0;
      } else {
        afterName = null;
      }
      break;
    }
    default:
      afterName = null;
  }
  const { modifiers: modifierList, diagnostics: errors } = f;
  const [from, to]: [usize, usize] = modifiers.range();
  const modifierList2: Lasting<Modifier[]> = from <= to && to <= modifierList.length ? subarray(modifierList.room, from, to) : [];
  const isClass = statement.kind.kind === StmtKindTag.Class;
  let count = 0;
  for (const item of modifierList2) {
    if (decorator(item) === null) break;
    count++;
  }
  if (count === 0) {
    // `export default @a`
    const index = 1 as usize;
    if ((index < modifierList2.length ? modifierKindFlag(modifierList2[index].kind) : 0) === FLAGS_DEFAULT) {
      if (!isClass) {
        for (const span of spans.all()) errors.push(error(0, span, MISPLACED_DECORATOR, ""));
      }
      return !isClass;
    }
    const allowed = FLAGS_AMBIENT | FLAGS_ABSTRACT;
    verify(1 <= modifierList2.length ? subarray(modifierList2, 1) : [], allowed, (it: [Flags, u32]): void => {
      errors.push(noticedAt(pinned(aboutModifier(0, it, "cannot be used here.", { kind: HelpKind.Allowed, value: allowed })), site.now));
    });
    // oxc takes `{ a }` as the class body, and a new statement starts after it.
    const body = firstVariable !== null ? (firstVariable.kind.kind === PatKindTag.Object ? firstVariable : null) : null;
    if (body !== null) {
      const at = skipTrivia(src, body.end);
      errors.push(unexpected([at >>> 0, tokenEnd(src, at, false) >>> 0]));
      return true;
    }
    const diagnostic: Pinned<Diagnostic> | null = afterName !== null ? expectedAt("{", src, afterName) : null;
    if (diagnostic !== null) errors.push(diagnostic);
    return true;
  }
  const kind2 = statement.kind;
  let isExport: boolean;
  switch (kind2.kind) {
    case StmtKindTag.ExportNamed:
    case StmtKindTag.ExportStar:
    case StmtKindTag.ExportAssign:
    case StmtKindTag.ExportAsNamespace:
    case StmtKindTag.ExportDefault:
      isExport = true;
      break;
    default:
      isExport = false;
  }
  // The `export` of these isn't a modifier.
  if ((count < modifierList2.length ? modifierKindFlag(modifierList2[count].kind) : 0) !== FLAGS_EXPORT && !isExport) {
    if (isClass) return false;
    // oxc's parser expects `class`, `export` or a modifier of a class.
    let end: u32;
    done2: {
      if (modifierList2.length > 0) {
        const last = modifierList2[modifierList2.length - 1];
        if (decorator(last) === null) {
          end = (last.pos + (modifierText(modifierKindFlag(last.kind)).length >>> 0)) >>> 0;
          break done2;
        }
      }
      end = spans.length > 0 ? spans.room[spans.length - 1][1] : 0;
    }
    const at = skipTrivia(src, end);
    errors.push(unexpected([at >>> 0, tokenEnd(src, at, false) >>> 0]));
    return true;
  }
  switch ((statement.kind as StmtKind).kind) {
    case StmtKindTag.Class:
      break;
    case StmtKindTag.ExportNamed:
    case StmtKindTag.ExportStar:
    case StmtKindTag.ExportAssign:
    case StmtKindTag.ExportAsNamespace:
    case StmtKindTag.ImportEquals:
      return true;
    default: {
      const all = spans.all();
      const count2 = Math.min(all.length, count);
      for (let i = 0; i < count2; i++) errors.push(error(0, all[i], MISPLACED_DECORATOR, ""));
      return false;
    }
  }
  // JavaScript has no class modifiers after `export`.
  const from2 = count + 1;
  const afterExport: Lasting<Modifier[]> = from2 <= modifierList2.length ? subarray(modifierList2, from2) : [];
  if (site.isJavascript) {
    const found: Modifier | null =
      afterExport.find(item => {
        const other = modifierKindFlag(item.kind);
        return ((FLAGS_DEFAULT | FLAGS_EXPORT) & other) >>> 0 !== other;
      }) ?? null;
    if (found !== null) {
      const all = spans.all();
      const count2 = Math.min(all.length, count);
      for (let i = 0; i < count2; i++) errors.push(error(0, all[i], MISPLACED_DECORATOR, ""));
      const end = (found.pos + (modifierText(modifierKindFlag(found.kind)).length >>> 0)) >>> 0;
      errors.push(unexpected([found.pos, end]));
      return true;
    }
  }
  if (count < spans.length) {
    const again = spans.room[count];
    const message = "Decorators may not appear after 'export' or 'export default' if they also appear before 'export'.";
    errors.push(error(0, again, message, ""));
  }
  return false;
}

/** Reports a TypeScript-only declaration, or one after `declare`, as the body of an `if`, a loop, a `with` or a label. */
export function declarationAsBody(f: FileInGrowable, statement: StmtId): void {
  "use cold";
  if (statement >= f.stmts.length) return;
  const it = f.stmts.room[statement];
  const modifierList = fileInStmtModifiers_Growable(f, statement);
  const [from, to]: [usize, usize] = modifierList.range();
  const modifierList2: Lasting<Modifier[]> = from <= to && to <= f.modifiers.length ? subarray(f.modifiers.room, from, to) : [];
  const isDeclared = (keywords(modifierList2) & FLAGS_AMBIENT) !== 0;
  // Every JavaScript parser already reports the others.
  const kind = it.kind;
  let isReportedHere: boolean;
  switch (kind.kind) {
    case StmtKindTag.Interface:
    case StmtKindTag.TypeAlias:
    case StmtKindTag.Module:
      isReportedHere = true;
      break;
    case StmtKindTag.Enum:
      isReportedHere = (keywords(modifierList2) & FLAGS_CONST) === 0 || isDeclared;
      break;
    case StmtKindTag.Var: {
      const list = kind.value;
      isReportedHere =
        isDeclared && isSomeAnd(list.start < f.varDecls.length ? f.varDecls.room[list.start] : null, first => first.kind === VarKind.Var);
      break;
    }
    case StmtKindTag.Fn:
      isReportedHere = isDeclared;
      break;
    default:
      isReportedHere = false;
  }
  if (isReportedHere) {
    const message = "Declaration cannot appear in a single-statement context";
    const help = "Wrap this declaration in a block statement";
    const found = pinned(error(0, [it.start, it.loc.end], message, help));
    f.diagnostics.push(noticedAt(found, it.loc.end));
  }
}

/** `import type a = b.c`, from its start to its end. */
export function typeOnlyImportAlias(errors: Pinned<Records<Diagnostic>>, statement: [u32, u32]): void {
  "use cold";
  const message = "An import alias cannot use 'import type'";
  errors.push(noticedAt(error(1392, statement, message, ""), statement[1]));
}

/** `import type a, { b } from "c"`: `name` is the `a`. */
export function typeOnlyImportOfBoth(errors: Pinned<Records<Diagnostic>>, src: Bytes, name: u32): void {
  "use cold";
  const message = "A type-only import can specify a default import or named bindings, but not both.";
  const end = tokenEnd(src, name, false) >>> 0;
  errors.push(error(1363, [name, end], message, ""));
}

/** Which kind of specifier has the duplicate `type`. */
export const enum Specifier {
  Import,
  Export,
}

/** The `type` at `at` of `import type { type a }` or `export type { type a }`. */
export function duplicateTypeModifier(errors: Pinned<Records<Diagnostic>>, at: u32, of: Specifier): void {
  "use cold";
  let code: u32;
  let message: string;
  if (of === Specifier.Import) {
    code = 2206;
    message = "The 'type' modifier cannot be used on a named import when 'import type' is used on its import statement.";
  } else {
    code = 2207;
    message = "The 'type' modifier cannot be used on a named export when 'export type' is used on its export statement.";
  }
  errors.push(error(code, [at, (at + 4) >>> 0], message, "Remove this 'type' modifier"));
}

/**
 * Checks the statements `list` of an ambient context, which can only contain declarations. oxc reports the first
 * statement that isn't one.
 */
export function statementsInAmbientContext(f: FileInGrowable, src: Bytes, list: IdList<StmtId>): void {
  "use cold";
  const { stmts: statements, exprs, diagnostics: errors } = f;
  const [from, to]: [usize, usize] = list.range();
  const list2: Lasting<u32[]> = from <= to && to <= f.ids.length ? subarray(f.ids.room, from, to) : [];
  let isPrologue: boolean = true;
  for (const it of list2) {
    if (it >= statements.length) continue;
    const statement = statements.room[it];
    // A template without substitutions is stored as a string.
    let holds = statement.kind.kind === StmtKindTag.Directive;
    if (!holds) {
      const kind = statement.kind;
      done: {
        if (kind.kind === StmtKindTag.Expr) {
          const e = kind.value;
          const expr = e < exprs.length ? exprs.room[e] : null;
          if (expr !== null && expr.kind.kind === ExprKindTag.String) {
            const pos = expr.pos;
            if (!(pos < src.length && src[pos] === ch("`"))) {
              holds = true;
              break done;
            }
          }
        }
        holds = false;
      }
    }
    isPrologue &&= holds;
    const kind = statement.kind;
    let isStatement: boolean;
    switch (kind.kind) {
      case StmtKindTag.Empty:
      case StmtKindTag.Debugger:
      case StmtKindTag.Expr:
      case StmtKindTag.Return:
      case StmtKindTag.If:
      case StmtKindTag.For:
      case StmtKindTag.ForIn:
      case StmtKindTag.ForOf:
      case StmtKindTag.While:
      case StmtKindTag.DoWhile:
      case StmtKindTag.Block:
      case StmtKindTag.Switch:
      case StmtKindTag.Try:
      case StmtKindTag.Throw:
      case StmtKindTag.Break:
      case StmtKindTag.Continue:
      case StmtKindTag.Labeled:
      case StmtKindTag.Directive:
      case StmtKindTag.With:
        isStatement = true;
        break;
      default:
        isStatement = false;
    }
    if (!isStatement || isPrologue) continue;
    // oxc has given up inside the statement, or right after it where something is missing.
    const next = skipTrivia(src, statement.loc.end) >>> 0;
    if (
      !errors
        .all()
        .some(
          x =>
            x.kind === DiagnosticKind.Parse &&
            ((x.start >= statement.start && x.start < statement.loc.end) || (x.start === next && x.code === 1005)),
        )
    ) {
      const message = "Statements are not allowed in ambient contexts.";
      errors.push(noticedAt(pinned(error(1036, [statement.start, statement.loc.end], message, "")), statement.loc.end));
    }
    return;
  }
}

/**
 * oxc's `check_namespace_body_statement` for the statements `list` of `namespace N {}`, which isn't a module. `declare
 * module "m" {}` and `declare global {}` allow all of these.
 */
export function namespaceBody(f: FileInGrowable, src: Bytes, list: IdList<StmtId>, isAmbient: boolean): void {
  "use cold";
  if (isAmbient) statementsInAmbientContext(f, src, list);
  const { ids, stmts, modifiers, modifiersOfStmts, exports, importEquals, diagnostics: errors } = f;
  const [from, to]: [usize, usize] = list.range();
  const list2: Lasting<u32[]> = from <= to && to <= ids.length ? subarray(ids.room, from, to) : [];
  for (const item of list2) {
    const f2 = (given: u32): [u32, Stmt] | null => {
      if (given >= stmts.length) return null;
      return [given, stmts.room[given]];
    };
    const stmt = f2(item);
    if (stmt === null) continue;
    const [id, it] = stmt;
    const modifierList = stmtModifiersIn(modifiersOfStmts.all(), id);
    const [from2, to]: [usize, usize] = modifierList.range();
    const modifierList2: Lasting<Modifier[]> = from2 <= to && to <= modifiers.length ? subarray(modifiers.room, from2, to) : [];
    const kind = it.kind;
    let code: u32;
    let message: string;
    matched: {
      switch (kind.kind) {
        case StmtKindTag.ExportDefault:
          code = DEFAULT_EXPORT_IN_NAMESPACE[0];
          message = DEFAULT_EXPORT_IN_NAMESPACE[1];
          break matched;
        case StmtKindTag.Fn:
        case StmtKindTag.Class:
        case StmtKindTag.Interface:
          if ((keywords(modifierList2) & FLAGS_DEFAULT) !== 0) {
            code = DEFAULT_EXPORT_IN_NAMESPACE[0];
            message = DEFAULT_EXPORT_IN_NAMESPACE[1];
            break matched;
          }
          break;
        case StmtKindTag.ExportAssign:
          code = 1063;
          message = "An export assignment cannot be used in a namespace.";
          break matched;
        case StmtKindTag.ExportNamed: {
          const export_ = kind.value;
          if (export_ < exports.length && exports.room[export_].hasModuleSpecifier) {
            code = EXPORT_IN_NAMESPACE[0];
            message = EXPORT_IN_NAMESPACE[1];
            break matched;
          }
          break;
        }
        case StmtKindTag.ExportStar:
          code = EXPORT_IN_NAMESPACE[0];
          message = EXPORT_IN_NAMESPACE[1];
          break matched;
        case StmtKindTag.ExportAsNamespace:
          code = 1316;
          message = "Global module exports may only appear at top level.";
          break matched;
        case StmtKindTag.Import:
          code = IMPORT_IN_NAMESPACE[0];
          message = IMPORT_IN_NAMESPACE[1];
          break matched;
        case StmtKindTag.ImportEquals: {
          const import_ = kind.value;
          if (import_ < importEquals.length && importEquals.room[import_].target.kind !== ImportEqualsTargetKind.Entity) {
            code = IMPORT_IN_NAMESPACE[0];
            message = IMPORT_IN_NAMESPACE[1];
            break matched;
          }
          break;
        }
      }
      continue;
    }
    errors.push(noticedAt(pinned(error(code, [it.start, it.loc.end], message, "")), it.loc.end));
  }
}

const DEFAULT_EXPORT_IN_NAMESPACE: [u32, string] = [1319, "A default export can only be used in an ECMAScript-style module."];

const EXPORT_IN_NAMESPACE: [u32, string] = [1194, "Export declarations are not permitted in a namespace."];

const IMPORT_IN_NAMESPACE: [u32, string] = [1147, "Import declarations in a namespace cannot reference a module."];

/**
 * Checks an enum member's name, at `name`, that starts with a `[`, a number or a bigint. oxc's parser gives up at all
 * of them except `["a"]`.
 */
export function enumMemberName(errors: Pinned<Records<Diagnostic>>, src: Bytes, name: [u32, u32]): void {
  "use cold";
  const key = keySpan(src, name);
  const at = key[0];
  let code: u32;
  let message: string;
  if (at < src.length && src[at] === ch("#")) {
    code = 0;
    message = "Unexpected token";
  } else if (at < src.length && ((src[at] >= ch("0") && src[at] <= ch("9")) || src[at] === ch("."))) {
    code = 2452;
    message = "An enum member cannot have a numeric name.";
  } else {
    if (at < src.length && (src[at] === ch('"') || src[at] === ch("'")) && tokenEnd(src, key[0], false) >>> 0 === key[1]) return;
    if (at < src.length && src[at] === ch("`")) {
      if (tokenEnd(src, key[0], false) >>> 0 === key[1]) {
        const at = key[1] - 1;
        if (at < src.length && src[at] === ch("`")) return;
      }
    }
    code = 1164;
    message = "Computed property names are not allowed in enums.";
  }
  const base = pinned(fatal(key, message));
  errors.push(new Diagnostic(base.kind, base.start, base.end, code, base.args, base.related.moved(), base.class_));
}

/** oxc's `check_ts_enum_declaration`: a member without an initializer after one whose initializer may not be a number. */
export function enumMembers(f: FileInGrowable, members: Lasting<EnumMember[]>): void {
  "use cold";
  const { exprs, diagnostics: errors } = f;
  let needsInitializer: boolean = false;
  for (const it of members) {
    const at = it.init;
    if (at >= exprs.length) {
      if (needsInitializer) {
        const message = "Enum member must have initializer.";
        errors.push(semantic(0, [it.pos, it.loc.end], message));
      }
      continue;
    }
    const initializer = exprs.room[at];
    const kind = initializer.kind;
    let holds: boolean;
    switch (kind.kind) {
      case ExprKindTag.Number:
      case ExprKindTag.Ident:
        holds = true;
        break;
      case ExprKindTag.Dot:
        holds = kind.chain === Chain.No;
        break;
      case ExprKindTag.Index:
        holds = kind.chain === Chain.No;
        break;
      case ExprKindTag.Binary: {
        const op = kind.op;
        holds = !(op === BinOp.And || op === BinOp.Or || op === BinOp.Nullish || op === BinOp.Comma);
        break;
      }
      case ExprKindTag.Unary: {
        const op = kind.op;
        holds = !(op === UnOp.PreInc || op === UnOp.PreDec || op === UnOp.PostInc || op === UnOp.PostDec);
        break;
      }
      default:
        holds = false;
    }
    needsInitializer = !holds;
  }
}

/** `a ?? b || c`, from its start to its end. */
export function mixedCoalesce(errors: Pinned<Records<Diagnostic>>, at: [u32, u32]): void {
  "use cold";
  const message = "Logical expressions and coalesce expressions cannot be mixed";
  errors.push(noticedAt(pinned(error(0, at, message, "Wrap either expression by parentheses")), at[1]));
}

/** A `=>` at `at`, at the start of a line. */
export function arrowAfterLineBreak(errors: Pinned<Records<Diagnostic>>, at: u32): void {
  "use cold";
  const message = "Line terminator not permitted before arrow";
  const help = "Remove the line break before here";
  errors.push(error(0, [at, (at + 2) >>> 0], message, help));
}

/** `throw` at `keyword`, and the next token on another line. */
export function lineBreakAfterThrow(errors: Pinned<Records<Diagnostic>>, keyword: u32, next: [u32, u32]): void {
  "use cold";
  const found = pinned(error(0, [keyword, (keyword + 5) >>> 0], "Illegal newline after throw", ""));
  // Reported before any error about the token itself.
  errors.push(noticedAt(pinned(withLabels(found, "throw starts here", next, "A newline is not expected here")), (keyword + 5) >>> 0));
}

/** Reports each `return` in the static block `body` that isn't inside a nested function. */
export function returnsInStaticBlock(f: FileInGrowable, body: FnBody): void {
  "use noinline";
  if (body.kind !== FnBodyKind.Block) return;
  const body2 = body.value;
  const { stmts, ids, diagnostics: errors } = f;
  const [from, to]: [usize, usize] = body2.range();
  const left: Pinned<Vec<u32>> = vecCopied(from <= to && to <= ids.length ? subarray(ids.room, from, to) : []);
  while (left.length > 0) {
    const id = left.pop();
    // `NONE`: an `if` without an `else`, for example.
    if (id >= stmts.length) continue;
    const it = stmts.room[id];
    const kind = it.kind;
    switch (kind.kind) {
      case StmtKindTag.Return: {
        const message = "A 'return' statement cannot be used inside a class static block.";
        errors.push(error(18041, [it.start, (it.start + 6) >>> 0], message, ""));
        break;
      }
      case StmtKindTag.Block: {
        const inner = kind.value;
        const [from2, to]: [usize, usize] = inner.range();
        left.add(from2 <= to && to <= ids.length ? subarray(ids.room, from2, to) : []);
        break;
      }
      case StmtKindTag.If:
        left.pushAll(kind.yes, kind.no);
        break;
      case StmtKindTag.For:
        left.push(kind.body);
        break;
      case StmtKindTag.ForIn:
        left.push(kind.body);
        break;
      case StmtKindTag.ForOf:
        left.push(kind.body);
        break;
      case StmtKindTag.While:
        left.push(kind.body);
        break;
      case StmtKindTag.DoWhile:
        left.push(kind.body);
        break;
      case StmtKindTag.Labeled:
        left.push(kind.body);
        break;
      case StmtKindTag.With:
        left.push(kind.body);
        break;
      case StmtKindTag.Try:
        left.pushAll(kind.block, kind.handler, kind.finalizer);
        break;
      case StmtKindTag.Switch: {
        const [from2, to]: [usize, usize] = kind.cases.range();
        const cases: Lasting<Case[]> = from2 <= to && to <= f.cases.length ? subarray(f.cases.room, from2, to) : [];
        for (const case2 of cases) {
          const [from2, to]: [usize, usize] = case2.body.range();
          left.add(from2 <= to && to <= ids.length ? subarray(ids.room, from2, to) : []);
        }
        break;
      }
    }
  }
}

/** `<a.b-c />`: the `b-c`. */
export function hyphenInJsxMemberName(errors: Pinned<Records<Diagnostic>>, at: [u32, u32]): void {
  "use cold";
  const message = "Identifiers in JSX cannot contain hyphens";
  const base = pinned(error(0, at, message, "Remove the hyphen from the identifier"));
  errors.push(new Diagnostic(DiagnosticKind.OxcFatal, base.start, base.end, base.code, base.args, base.related.moved(), base.class_));
}

/** `<a b={} />`: the braces. */
export function emptyJsxAttributeValue(errors: Pinned<Records<Diagnostic>>, braces: [u32, u32]): void {
  "use cold";
  const message = "JSX attributes must only be assigned a non-empty 'expression'.";
  errors.push(error(17000, braces, message, ""));
}

/** `export using a`, from `start` after the `export` to the token `name` after `using`. */
function exportedUsing(errors: Pinned<Records<Diagnostic>>, src: Bytes, start: u32, name: [u32, u32]): void {
  const [from, to] = name;
  const text = from <= to && to <= src.length ? cut(src, from, to) : null;
  const help = text ?? NOTHING;
  const all = pinned(new Buf());
  for (const item of [
    letters("Remove the `export` here and add `export { "),
    help,
    letters(" }` as a separate statement to export the declaration"),
  ] as const) {
    all.add(item);
  }
  errors.push(
    Diagnostic.new(DiagnosticKind.OxcFatal, label(start, name[1]), 0, [
      letters("Using declarations cannot be exported directly."),
      all.bytes(),
    ]),
  );
}

/**
 * A `)` that ends at `end` where an expression is required, after the token that ends at `after_open`. If that token
 * is the `(` of a parenthesized expression, oxc has a dedicated message. It doesn't if the `(` belongs to a
 * statement's head.
 */
function emptyParentheses(errors: Pinned<Records<Diagnostic>>, src: Bytes, given: [u32, u32]): void {
  const [afterOpen, end] = given;
  if (afterOpen < 1) return;
  const at = afterOpen - 1;
  const open: usize | null = at < src.length && src[at] === ch("(") ? afterOpen - 1 : null;
  if (open === null) return;
  const to = skipTriviaBack(src, open);
  const before = to <= src.length ? cut(src, 0, to) : NOTHING;
  if (!EMPTY_PARENTHESES_TABLE.some(x => endsWith(before, x))) {
    errors.push(fatal([open >>> 0, end], "Empty parenthesized expression"));
  }
}

/** True if a statement starts at `at`, judging by the text before it: after a `;`, a `{` or a `}`, or at the start. */
function startsStatement(src: Bytes, at: u32): boolean {
  const before = skipTriviaBack(src, at);
  let x: u8 | null;
  if (before >= 1) {
    const at = before - 1;
    x = at < src.length ? src[at] : null;
  } else {
    x = null;
  }
  if (x === null || (x !== null && (x === 59 || x === 123 || x === 125))) return true;
  return false;
}

/** `new import("a")`. `at`: from the `import` to the end of the expression. */
export function newImport(errors: Pinned<Records<Diagnostic>>, at: [u32, u32]): void {
  "use cold";
  const message = "Cannot use new with dynamic import";
  errors.push(noticedAt(pinned(error(0, at, message, "Wrap this with parenthesis")), at[1]));
}

/**
 * Checks the arguments of the `import(..)` that starts at `start` and whose `)` is at `close`. oxc's parser gives up
 * at each of these errors.
 */
export function importCall(f: FileInGrowable, src: Bytes, start: u32, args: IdList<ExprId>, close: u32): void {
  "use noinline";
  const { exprs, diagnostics: errors } = f;
  const [from, to]: [usize, usize] = args.range();
  const args2: Lasting<u32[]> = from <= to && to <= f.ids.length ? subarray(f.ids.room, from, to) : [];
  let left: Lasting<u32[]> = args2;
  let found: Expr | null = null;
  for (;;) {
    const left2 = left;
    if (left2.length === 0) break;
    left = subarray(left2, 1);
    const at = left2[0];
    if (at >= exprs.length) continue;
    found = exprs.room[at];
    break;
  }
  const first = found;
  let expr: Expr | null = null;
  for (;;) {
    const left2 = left;
    if (left2.length === 0) break;
    left = subarray(left2, 1);
    const at = left2[0];
    if (at >= exprs.length) continue;
    expr = exprs.room[at];
    break;
  }
  const second = expr;
  if (first === null || (first !== null && first.kind.kind === ExprKindTag.Missing)) {
    const message = "import() requires a specifier.";
    errors.push(noticedAt(fatal([start, (close + 1) >>> 0], message), close));
    return;
  }
  let spread: Expr | null = null;
  for (const item of [first, second] as const) {
    if (item === null) continue;
    if (item.kind.kind === ExprKindTag.Spread) {
      spread = item;
      break;
    }
  }
  if (spread !== null) {
    const message = "Argument of dynamic import cannot be a spread element.";
    const base = pinned(fatal([spread.pos, (spread.pos + 3) >>> 0], message));
    errors.push(new Diagnostic(base.kind, base.start, base.end, /* code */ 1325, base.args, base.related.moved(), base.class_));
    return;
  }
  const x = args2.length > 2;
  if (1 < args2.length && x) {
    const second = args2[1];
    const message = "Dynamic imports can only accept a module specifier and an optional set of attributes as arguments";
    const span = outerSpan(f, second);
    const end = span !== null ? span[1] : close;
    const comma = skipTrivia(src, end) >>> 0;
    const found = pinned(noticedAt(fatal([start, (comma + 1) >>> 0], message), comma));
    f.diagnostics.push(found);
  }
}

/** `let a?: T`: the `?`. */
export function optionalDeclaration(errors: Pinned<Records<Diagnostic>>, at: [u32, u32]): void {
  "use cold";
  const message = "Optional declaration is not allowed here";
  errors.push(error(0, at, message, "Remove the `?`"));
}

/** `a?!: T` in a class, with the `?` at `question`. */
export function optionalAndDefinite(errors: Pinned<Records<Diagnostic>>, question: u32): void {
  "use cold";
  const message = "A property cannot be both optional and definite.";
  const help = "Remove either the `?` or the `!`";
  errors.push(error(0, [question, (question + 2) >>> 0], message, help));
}

/**
 * A pattern without an initializer, where nothing else gives it a value: `let [a];`. `next`: the token after the
 * declaration, which is where oxc's parser is when it checks.
 */
export function patternWithoutInitializer(f: FileInGrowable, pattern: PatId, next: u32): void {
  "use cold";
  if (pattern >= f.pats.length) return;
  const it = f.pats.room[pattern];
  const message = "Missing initializer in destructuring declaration";
  const help = "Add an initializer (e.g. ` = undefined`) here";
  const found = pinned(error(0, [it.pos, it.end], message, help));
  f.diagnostics.push(noticedAt(found, next));
}

/** `for (let.a of b)`: `at` is the `let.a`. */
export function letBeforeOf(errors: Pinned<Records<Diagnostic>>, at: [u32, u32]): void {
  "use cold";
  const message = "The left-hand side of a `for...of` statement may not start with `let`";
  errors.push(noticedAt(error(0, at, message, ""), at[1]));
}

/** A piece of an untagged template with an invalid escape. `at`: the text between its delimiters. */
export function badEscapeInTemplate(errors: Pinned<Records<Diagnostic>>, at: [u32, u32]): void {
  "use cold";
  const message = "Bad escape sequence in untagged template literal";
  errors.push(error(0, at, message, ""));
}

/** `for (async of a)`: the `async` is at `at`. */
export function asyncBeforeOf(errors: Pinned<Records<Diagnostic>>, at: u32): void {
  "use cold";
  const message = "The left-hand side of a `for...of` statement may not be `async`";
  const help = "Did you mean to use a for await...of statement?";
  errors.push(error(0, [at, (at + 5) >>> 0], message, help));
}

/** `for await (a in b)`, `for await (;;)`: `head` is the statement up to its `)`. */
export function awaitWithoutOf(errors: Pinned<Records<Diagnostic>>, head: [u32, u32]): void {
  "use cold";
  const message = "await can only be used in conjunction with `for...of` statements";
  const help = "Did you mean to use a for...of statement?";
  errors.push(noticedAt(error(0, head, message, help), head[1]));
}

/** Checks the modifiers of an interface or type literal member that isn't an index signature. */
export function typeMember(f: FileInGrowable, member: Member): void {
  "use cold";
  const { modifiers: modifierList, diagnostics: errors } = f;
  const [from, to]: [usize, usize] = member.modifiers.range();
  const modifierList2: Lasting<Modifier[]> = from <= to && to <= modifierList.length ? subarray(modifierList.room, from, to) : [];
  const after = modifierList2.length > 0 ? (modifierList2[modifierList2.length - 1].pos + 1) >>> 0 : 0;
  verify(modifierList2, FLAGS_READONLY, it => {
    const rest = "cannot appear on a type member.";
    errors.push(noticedAt(pinned(aboutModifier(1070, it, rest, { kind: HelpKind.Allowed, value: FLAGS_READONLY })), after));
  });
  if (member.kind === MemberKind.Method) {
    verify(modifierList2, ~FLAGS_READONLY & 0x1fbfffff, it => {
      const rest = "can only appear on a property declaration or index signature.";
      errors.push(noticedAt(pinned(aboutModifier(0x400, it, rest, { kind: HelpKind.None })), (member.namePos + 1) >>> 0));
    });
  }
}

/** An index signature without a type, from its `[` to its `]`. */
export function indexSignatureWithoutType(errors: Pinned<Records<Diagnostic>>, brackets: [u32, u32]): void {
  "use cold";
  const message = "An index signature must have a type annotation.";
  errors.push(error(1021, brackets, message, ""));
}

/** Checks the only parameter of an index signature whose `[` is at `bracket`. */
export function indexSignatureParameter(f: FileInGrowable, src: Bytes, param: ParamId, bracket: u32): void {
  "use cold";
  if (param >= f.params.length) return;
  const param2 = f.params.room[param];
  const errors = f.diagnostics;
  const at = param2.pat;
  if (at >= f.pats.length) return;
  const name = f.pats.room[at];
  if ((param2.flags & FLAGS_REST) !== 0) {
    errors.push(fatal([param2.pos, (param2.pos + 3) >>> 0], "Unexpected token"));
    return;
  }
  if (param2.pos !== name.pos) {
    errors.push(fatal([name.pos, name.end], "Unexpected token"));
    return;
  }
  const at2 = param2.ty;
  if (at2 >= f.types.length) return;
  const ty = f.types.room[at2];
  if (exprIdIsSome(param2.default_)) {
    const equals = skipTrivia(src, ty.end) >>> 0;
    const found = pinned(fatal([equals, (equals + 1) >>> 0], "Expected `,` or `]` but found `=`"));
    const open = (bracket + 1) >>> 0;
    errors.push(noticedAt(pinned(withLabels(found, "`,` or `]` expected", [bracket, open], "Opened here")), equals));
    return;
  }
  // oxc accepts any type in parentheses.
  const at3 = wrappingSub(skipTriviaBack(src, ty.pos), 1);
  if (at3 < src.length && src[at3] === ch("(")) return;
  const kind = ty.kind;
  let diagnostic: Pinned<Diagnostic>;
  matched: {
    switch (kind.kind) {
      case TypeNodeKindTag.Keyword:
        switch (kind.value) {
          case Keyword.String:
          case Keyword.Number:
          case Keyword.Symbol:
          case Keyword.Any:
          case Keyword.Intrinsic:
            return;
          default: {
            const message = "An index signature parameter type must be 'string', 'number', 'symbol', or a template literal type.";
            diagnostic = error(1268, [param2.pos, param2.loc.end], message, "");
            break matched;
          }
        }
        break;
      case TypeNodeKindTag.StringLit:
      case TypeNodeKindTag.NumberLit:
      case TypeNodeKindTag.BigIntLit:
      case TypeNodeKindTag.BoolLit: {
        const message =
          "An index signature parameter type cannot be a literal type or generic type. Consider using a mapped object type instead.";
        diagnostic = error(1337, [ty.pos, ty.end], message, "");
        break;
      }
      default:
        return;
    }
  }
  errors.push(diagnostic);
}

/** The argument of `import(..)` in a type, which isn't a string. */
export function argumentOfImportType(errors: Pinned<Records<Diagnostic>>, at: [u32, u32]): void {
  "use cold";
  errors.push(error(1141, at, "String literal expected.", ""));
}

/** An element of an interface's `extends` clause that isn't a name. */
export function interfaceExtendsExpression(errors: Pinned<Records<Diagnostic>>, at: [u32, u32]): void {
  "use cold";
  const message = "An interface can only extend an identifier/qualified-name with optional type arguments.";
  // Reported after errors inside the element and before errors about the token after it.
  const now = Math.max(Math.max(at[1] - 1, 0), at[0]);
  errors.push(noticedAt(error(2499, at, message, ""), now));
}

/** The kind of declaration that names a type. */
export const enum TypeName {
  Class,
  Interface,
  Enum,
  TypeAlias,
  TypeParameter,
}

/** A declared type name at `at` that's the name of a built-in type: `interface string {}`. */
function reservedTypeName(errors: Pinned<Records<Diagnostic>>, src: Bytes, at: [u32, u32], what: TypeName): void {
  let code: u32;
  let what2: string;
  switch (what) {
    case TypeName.Class:
      code = 2414;
      what2 = "Class";
      break;
    case TypeName.Interface:
      code = 2427;
      what2 = "Interface";
      break;
    case TypeName.Enum:
      code = 2431;
      what2 = "Enum";
      break;
    case TypeName.TypeAlias:
      code = 2457;
      what2 = "Type alias";
      break;
    default:
      code = 2368;
      what2 = "Type parameter";
      break;
  }
  const [from, to] = at;
  const name = from <= to && to <= src.length ? cut(src, from, to) : NOTHING;
  const message = pinned(concat(bytesNear(what2), letters(" name cannot be '"), name, letters("'")));
  errors.push(errorWithText(code, at, message.bytes(), ""));
}

/** `readonly` at `at`, before a type that is neither `T[]` nor `[T]`. */
export function readonlyType(errors: Pinned<Records<Diagnostic>>, at: u32): void {
  "use cold";
  const message = "'readonly' type modifier is only permitted on array and tuple literal types.";
  errors.push(error(1354, [at, (at + 8) >>> 0], message, ""));
}

/** `infer U` that isn't inside any conditional type's `extends` clause. */
export function inferType(errors: Pinned<Records<Diagnostic>>, at: [u32, u32]): void {
  "use cold";
  const message = "'infer' declarations are only permitted in the 'extends' clause of a conditional type.";
  errors.push(semantic(1338, at, message));
}

/** `<>` where type parameters are declared. */
export function emptyTypeParameters(errors: Pinned<Records<Diagnostic>>, at: [u32, u32]): void {
  "use cold";
  errors.push(error(1098, at, "Type parameter list cannot be empty.", ""));
}

/** Checks the elements of a tuple type that has an optional element. */
export function tupleElements(errors: Pinned<Records<Diagnostic>>, elements: Lasting<TupleElem[]>): void {
  "use cold";
  let optional: [u32, u32] | null = null;
  for (const it of elements) {
    if (it.optional) {
      optional = [it.start, it.end];
    } else {
      if (optional !== null && !it.hasDots) {
        const message = "A required element cannot follow an optional element.";
        errors.push(
          noticedAt(
            pinned(
              withLabels(
                pinned(error(1257, [it.start, it.end], message, "")),
                "Required element here",
                optional,
                "Optional element seen here",
              ),
            ),
            it.end,
          ),
        );
      }
    }
  }
}

/** The comma at `comma`, after the last element of an interface's `extends` clause. */
export function trailingComma(errors: Pinned<Records<Diagnostic>>, comma: [u32, u32]): void {
  "use cold";
  errors.push(error(1009, comma, "Trailing comma not allowed.", ""));
}

/** A second class in the `extends` clause of a class. */
export function secondBaseClass(errors: Pinned<Records<Diagnostic>>, at: [u32, u32]): void {
  "use cold";
  const help = "Remove the extra base class or use interfaces for multiple inheritance";
  errors.push(error(1174, at, "Classes can only extend a single class.", help));
}

/**
 * A misplaced heritage clause: a second `extends` (1172), `extends` after `implements` (1173), or a second
 * `implements` (1175).
 * `implements`: the first `implements` keyword. `keyword`: the misplaced clause's keyword.
 */
export function misplacedClause(errors: Pinned<Records<Diagnostic>>, code: u32, implements_: [u32, u32], keyword: [u32, u32]): void {
  "use cold";
  const found =
    code === 1172
      ? pinned(error(1172, keyword, "'extends' clause already seen", ""))
      : code === 1173
        ? pinned(
            withLabels(
              error(
                1173,
                implements_,
                "'extends' clause must precede 'implements' clause",
                "Move the 'extends' clause before the 'implements' clause",
              ),
              "'implements' clause found here",
              keyword,
              "'extends' clause found here",
            ),
          )
        : pinned(
            withLabels(
              error(1175, implements_, "'implements' clause already seen", "Merge the two 'implements' clauses into one by a ','"),
              "",
              keyword,
              "",
            ),
          );
  errors.push(found);
}

/** `implements` at `keyword`, in the head of an interface. `now`: where the body starts. */
export function interfaceImplements(errors: Pinned<Records<Diagnostic>>, keyword: [u32, u32], now: u32): void {
  "use cold";
  const message = "Interface declaration cannot have 'implements' clause.";
  errors.push(noticedAt(error(1176, keyword, message, ""), now));
}

/** True if [`function`] has anything to check in a function whose parameters are plain. `context`: `Parser::context`. */
function isOddFunction(given: [FnKind, Flags], body: FnBody, context: u32): boolean {
  "use inline";
  const [kind, flags] = given;
  const hasBody = body.kind !== FnBodyKind.None;
  const isGenerator = (flags & FLAGS_GENERATOR) !== 0;
  return (
    kind === FnKind.Getter ||
    kind === FnKind.Setter ||
    (isGenerator && !hasBody) ||
    ((context & AMBIENT) !== 0 && (isGenerator || ((kind as FnKind) === FnKind.Decl && hasBody)))
  );
}

/** Which checks a class member needs. */
class NeededChecks implements Value {
  constructor(
    /** Needs [`class_member`]. */
    readonly needsClassMember: boolean,
    /** Needs [`class_members`]. */
    readonly needsClassMembers: boolean,
  ) {}

  /** `func`: the function of `member`. `modifier_flags`: its modifiers. */
  static of(member: Member, func: Func | null, modifierFlags: Flags, site: CallSite): NeededChecks {
    // A member without a body isn't valid JavaScript, which is reported elsewhere.
    if (site.isJavascript) {
      const usual = member.kind === MemberKind.Method ? FLAGS_STATIC | FLAGS_ASYNC : FLAGS_STATIC;
      const kind = member.kind;
      const isAccessor = kind === MemberKind.Getter || kind === MemberKind.Setter;
      return new NeededChecks(
        (modifierFlags & (~usual & 0x1fbfffff)) !== 0 ||
          (member.flags & FLAGS_DEFINITE) !== 0 ||
          (isAccessor && (member.flags & FLAGS_OPTIONAL) !== 0),
        false,
      );
    }
    const isAmbient = site.isAmbient;
    const lacksBody = func !== null && func.body.kind === FnBodyKind.None;
    const hasBody = func !== null && !lacksBody;
    const kind = member.kind;
    let flags: Flags;
    switch (kind) {
      case MemberKind.Property:
        flags = FLAGS_STATIC | FLAGS_OVERRIDE | FLAGS_READONLY;
        break;
      case MemberKind.Method:
        flags = FLAGS_STATIC | FLAGS_OVERRIDE | FLAGS_ASYNC;
        break;
      case MemberKind.Getter:
      case MemberKind.Setter:
        flags = FLAGS_STATIC | FLAGS_OVERRIDE | FLAGS_READONLY;
        break;
      default:
        flags = 0;
    }
    const usual = (ACCESSIBILITY | flags) >>> 0;
    // It may have a decorator.
    const holds =
      (modifierFlags & (~usual & 0x1fbfffff)) !== 0 ||
      (member.flags & FLAGS_DEFINITE) !== 0 ||
      (isAmbient && (hasBody || exprIdIsSome(member.init))) ||
      ((modifierFlags & ACCESSIBILITY) !== 0 && member.key.kind === PropKeyKind.Private);
    const needsClassMember =
      holds ||
      (lacksBody && !member.modifiers.isEmpty()) ||
      holdsFor(member.kind, kind =>
        kind === MemberKind.Constructor
          ? func !== null && (!func.typeParams.isEmpty() || typeNodeIdIsSome(func.ret))
          : (kind === MemberKind.Getter || kind === MemberKind.Setter) &&
            ((lacksBody && !isAmbient) || (member.flags & FLAGS_OPTIONAL) !== 0),
      );
    return new NeededChecks(needsClassMember, (modifierFlags & FLAGS_ABSTRACT) !== 0 || (lacksBody && !isAmbient));
  }
}

/**
 * Where a type is required, oxc treats `await` and `yield` as names, whatever they are in the surrounding code.
 * Where oxc only looks ahead for a type, they don't start one: `a as T ? await b : c`.
 */
export function isNameInTypeForOxc<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): boolean {
  "use inline";
  const token = self.lx.token;
  return (token === TokenT.Await || token === TokenT.Yield) && self.options.dialect.oxc;
}

/** oxc's parser gives up at the current token. */
export function unexpectedLikeOxc<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): void {
  "use cold";
  const at = rangeOfToken(self);
  self.f.diagnostics.push(unexpected(at));
}

/** Like `unexpected_like_oxc`, where oxc's message says what it expected. */
export function expectedLikeOxc<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>, wanted: string): void {
  "use cold";
  const found = pinned(oxcTokenName(self.lx.token, self.lx.text()));
  const at = rangeOfToken(self);
  self.f.diagnostics.push(expected(wanted, found.bytes(), at));
}

/**
 * At an element of a class's `implements` clause that TypeScript parses as an expression. oxc expects
 * dot-separated words, optionally followed by type arguments, and then the clause has to continue or end.
 */
export function checkImplementedLikeOxc<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): void {
  "use cold";
  lookAhead2(self, p => {
    const tokenT = p.lx.token;
    if (!(tIsIdentifierOrKeyword(tokenT) && tokenT !== TokenT.PrivateIdentifier)) {
      unexpectedLikeOxc(p);
      return;
    }
    next(p);
    while (p.lx.token === TokenT.Dot) {
      next(p);
      const tokenT = p.lx.token as TokenT;
      if (!(tIsIdentifierOrKeyword(tokenT) && tokenT !== TokenT.PrivateIdentifier)) {
        unexpectedLikeOxc(p);
        return;
      }
      next(p);
    }
    let depth: u32 = 0;
    outer: for (;;) {
      const token = p.lx.token as TokenT;
      matched: {
        switch (token) {
          case TokenT.LessThan:
            depth = (depth + 1) >>> 0;
            break matched;
          case TokenT.LessThanLessThan:
            depth = (depth + 2) >>> 0;
            break matched;
          case TokenT.GreaterThan:
            if (depth > 0) {
              depth = (depth - 1) >>> 0;
              break matched;
            }
            break;
          case TokenT.Eof:
            break outer;
        }
        if (depth === 0) break;
      }
      next(p);
      if (depth === 0) break;
    }
    const token = p.lx.token as TokenT;
    if (!(token === TokenT.Comma || token === TokenT.OpenBrace || token === TokenT.Extends || token === TokenT.Implements)) {
      expectedLikeOxc(p, "{");
      return;
    }
  });
}

/** Where a declaration is required, after the modifiers above `base`. */
export function missingDeclarationLikeOxc<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  base: usize,
): void {
  "use cold";
  const modifierList: Lasting<Modifier[]> =
    base <= self.s.modifiers.length ? subarray(self.s.modifiers.room, base, self.s.modifiers.length) : [];
  if (
    !(modifierList.length > 0 && equalsModifierKind(modifierList[0].kind, { kind: ModifierKindTag.Keyword, value: FLAGS_EXPORT })) ||
    modifierList.length < 2
  ) {
    unexpectedLikeOxc(self);
    return;
  }
  // After `export @d` oxc parses a class, whatever token is where the keyword belongs.
  const hasGivenUp = lookAhead(self, p => {
    if (p.lx.token === TokenT.Default) next(p);
    next(p);
    if (isIdentifier(p)) next(p);
    const isBody = p.lx.token === TokenT.OpenBrace;
    if (!isBody) {
      expectedLikeOxc(p, "{");
    }
    return !isBody;
  });
  if (!hasGivenUp) unexpectedLikeOxc(self);
  // Reported before TypeScript's errors about the tokens that oxc has consumed.
  const found: Pinned<Diagnostic> | null = self.f.diagnostics.length > 0 ? self.f.diagnostics.pop() : null;
  if (found !== null) {
    self.f.diagnostics.push(noticedAt(found, self.lx.start));
  }
}

/**
 * At the `using` of a declaration with the modifiers `flags`. `keyword`: the position of the `await` before it, or
 * of the `using` itself.
 */
export function checkExportedUsingLikeOxc<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  flags: Flags,
  keyword: u32,
): void {
  "use cold";
  if ((flags & FLAGS_EXPORT) === 0 || !self.options.dialect.oxc) return;
  const all = self.s.modifiers.all();
  const export_ = lastPositionFrom(0, all.length, i =>
    equalsModifierKind(all[i].kind, { kind: ModifierKindTag.Keyword, value: FLAGS_EXPORT }),
  );
  let afterExport: Modifier | null;
  if (export_ !== null) {
    const at = export_ + 1;
    afterExport = at < self.s.modifiers.length ? self.s.modifiers.room[at] : null;
  } else {
    afterExport = null;
  }
  const start = afterExport !== null ? afterExport.pos : keyword;
  const name = lookAhead(self, (p): [u32, u32] => {
    next(p);
    return [p.lx.start, p.lx.end];
  });
  exportedUsing(self.f.diagnostics, self.lx.src, start, name);
}

/** At a `)` where an expression is required. */
export function emptyParenthesesLikeOxc<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): void {
  "use cold";
  const { fullStart: at, end: at2 } = self.lx;
  emptyParentheses(self.f.diagnostics, self.lx.src, [at, at2]);
}

/**
 * At the token after an `import` at `start` that isn't followed by a `(` or a `.`. At the start of a statement,
 * oxc parses it as a declaration.
 */
export function importWithoutCallLikeOxc<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  start: u32,
): void {
  "use cold";
  if (!self.options.dialect.oxc) return;
  if (startsStatement(self.lx.src, start)) {
    expectedLikeOxc(self, "from");
  } else {
    unexpectedLikeOxc(self);
  }
  // Reported before TypeScript's error about the token.
  const found: Pinned<Diagnostic> | null = self.f.diagnostics.length > 0 ? self.f.diagnostics.pop() : null;
  if (found !== null) {
    self.f.diagnostics.push(noticedAt(found, start));
  }
}

export function callSite<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): CallSite {
  return callSiteIn(self, self.context);
}

/** The parser's state at the end of the last token, in `context`. */
function callSiteIn<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>, context: u32): CallSite {
  "use inline";
  return new CallSite(
    /* now */ self.lx.fullStart,
    /* isAmbient */ (context & AMBIENT) !== 0,
    /* isInType */ (context & TYPE) !== 0,
    (context & CLASS_MEMBER) !== 0,
    self.options.isJavascript,
  );
}

/**
 * True if `check_function_like_oxc` has anything to check in a function. `odd_parameters`:
 * `Parser::odd_parameters` before the function's parameters.
 */
export function parserIsOddFunction<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  signature: [FnKind, Flags],
  given: [u32, ParamId],
  body: FnBody,
): boolean {
  "use inline";
  const [oddParameters, this_] = given;
  return (
    self.options.dialect.oxc &&
    (self.oddParameters !== oddParameters ||
      paramIdIsSome(this_) ||
      (self.isTypescriptForOxc && isOddFunction(signature, body, self.context)))
  );
}

/** At a declared type's name that's a TypeScript keyword. */
export function checkTypeNameLikeOxc<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  what: TypeName,
): void {
  "use cold";
  switch (self.lx.token) {
    case TokenT.Any:
    case TokenT.Unknown:
    case TokenT.Never:
    case TokenT.NumberKeyword:
    case TokenT.BigIntKeyword:
    case TokenT.Boolean:
    case TokenT.StringKeyword:
    case TokenT.Symbol:
    case TokenT.Object:
    case TokenT.Undefined: {
      const { start: at, end: at2 } = self.lx;
      reservedTypeName(self.f.diagnostics, self.lx.src, [at, at2], what);
      return;
    }
  }
}

/** Call after the function `id`. `open_brace`: the `{` of its body. */
export function checkFunctionLikeOxc<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  id: FnId,
  openBrace: u32,
): void {
  "use cold";
  const site = callSite(self);
  const canEndHere = canParseSemicolon(self);
  oxcFunction(self.f, self.lx.src, id, openBrace, site, canEndHere);
}

/**
 * Call after a class member that's neither a static block nor an index signature. `modifier_flags`: its modifiers.
 * `name`: its name's range. `context`: the member's context.
 */
export function checkClassMemberLikeOxc<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  member: Member,
  modifierFlags: Flags,
  name: [u32, u32],
  context: u32,
): void {
  const site = callSiteIn(self, context);
  const at = member.func;
  const func = at < self.f.fns.length ? self.f.fns.room[at] : null;
  const odd = NeededChecks.of(member, func, modifierFlags, site);
  self.hasOddMembers ||= odd.needsClassMembers;
  if (odd.needsClassMember) {
    const it = pinned(new ClassMember(member, name, site));
    classMember(self.f, self.lx.src, it);
  }
}
