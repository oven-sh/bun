"use on demand";
"use among threads";
import { Buf, concat } from "../../../../rust/buf.ts";
import { type Bytes, cut, isSame, isText, startsWithText } from "../../../../rust/bytes.ts";
import { Ref, holdsFor, isSomeAnd, orNull } from "../../../../rust/core.ts";
import { Vec, pinned, vecOf } from "../../../../rust/vec.ts";
import { bitOf, ch, letters, subarray } from "dough";
import { contains } from "../../../bun-core/string/immutable.ts";
import { trimJsWhitespaceStart } from "../../../bun-core/string/immutable/whitespace.ts";
import { type Wtf8Codepoints, wtf8Codepoints, wtf8CodepointsNext } from "../../../bun-core/string/immutable/wtf8-text.ts";
import { FnBodyKind, type Func, type Key, KeyKindTag, Param, Prop } from "../../ast/decl.ts";
import { type Expr, ExprKindTag } from "../../ast/expr.ts";
import { slice } from "../../ast/index.ts";
import type { Name } from "../../ast/name.ts";
import { type Node, NodeKind, nodeForEachChild } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerInsertAfter, fixerReplace } from "../../fix.ts";
import { objectBoolOr, objectStr, optionsObject, optionsStr } from "../../options.ts";
import { Regex } from "../../regex/index.ts";
import { ThrownValidatorSyntaxError } from "../../regex/validator.ts";
import { Fixable, Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { ScopeKind } from "../../semantic/index.ts";
import { Span } from "../../span.ts";
import {
  TokenKind,
  type TokensToken,
  commentsExistBetween,
  commentsIn,
  nextToken,
  tokenAfter,
  tokenBefore,
  tokensIn,
} from "../../tokens/index.ts";
import { getStaticKeyName } from "../../utils/ast-utils.ts";
import { isAssignmentTarget } from "../../utils/estree-compat.ts";
import { isLetter } from "../../utils/string-utils.ts";
import { isUpperCase } from "../../utils/text.ts";
import { cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import { ExprTag, FnKind, PropKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Require or disallow method and property shorthand syntax for object literals. */
export class ObjectShorthand implements Value {
  constructor(
    public appliesToMethods: boolean,
    readonly appliesToProps: boolean,
    readonly isNever: boolean,
    readonly isConsistent: boolean,
    readonly isConsistentAsNeeded: boolean,
    readonly ignoresConstructors: boolean,
    readonly methodsIgnorePattern: Pinned<Regex> | null,
    readonly avoidsQuotes: boolean,
    readonly avoidsExplicitReturnArrows: boolean,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.eslint("object-shorthand", Kind.Suggestion).withFixable(Fixable.Code).reportsOnExit();
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Object]).props();
  }

  /** ESLint's `checkConsistency` */
  checkConsistency(this: Pinned<ObjectShorthand>, e: Expr, cx: Pinned<Cx<Pinned<ObjectShorthand>>>): void {
    const kind = e.kind();
    if (kind.kind !== ExprKindTag.Object) return;
    const props = kind.value;
    let longform: i32 = 0;
    let shorthand: i32 = 0;
    for (const prop of props.each(Prop)) {
      switch (prop.kind()) {
        case PropKind.Init:
          longform = (longform + 1) | 0;
          break;
        case PropKind.Shorthand:
        case PropKind.Method:
          shorthand = (shorthand + 1) | 0;
          break;
        default:
          break;
      }
    }
    if (longform === 0 || isAssignmentTarget(e)) return;
    if (shorthand > 0) {
      cx.report(e, UNEXPECTED_MIX).drop();
      return;
    }
    if (this.isConsistentAsNeeded) {
      const found = props.every(Prop, prop => {
        if (!canHaveShorthand(prop)) return true;
        return !!isRedundant(prop);
      });
      if (found) cx.report(e, EXPECTED_ALL_PROPERTIES_SHORTHANDED).drop();
    }
  }

  find(this: Pinned<ObjectShorthand>, prop: Prop, key: Key, value: Expr, file: File): Finding | null {
    const kind = prop.kind();
    const func = value.asFn();
    const name = value.asIdent();
    if (kind === PropKind.Method && func !== null) {
      let message: Message;
      if (this.isNever) message = EXPECTED_METHOD_LONGFORM;
      else if (this.avoidsQuotes && isStringLiteralKey(key, file)) message = EXPECTED_LITERAL_METHOD_LONGFORM;
      else return null;
      return { kind: FindingKind.MethodLongform, first: message, second: func };
    }
    if (kind === PropKind.Shorthand && this.isNever) {
      const keyKind = key.kind;
      if (keyKind.kind === KeyKindTag.Ident) {
        const name = keyKind.value;
        return { kind: FindingKind.PropertyLongform, value: name };
      }
      return null;
    }
    if (kind === PropKind.Init && func !== null && this.appliesToMethods && func.getName() === null) {
      const name = getStaticKeyName(key);
      const name2 = name !== null ? cowDeref_U8s(name) : null;
      // For oxlint, only an identifier key can name a constructor.
      const canBeConstructor = !file.language.isOxlint || key.kind.kind === KeyKindTag.Ident;
      const holds =
        (this.ignoresConstructors && canBeConstructor && name2 !== null && isConstructor(name2)) ||
        (this.methodsIgnorePattern !== null && name2 !== null && this.methodsIgnorePattern.test(name2));
      if (holds || (this.avoidsQuotes && isStringLiteralKey(key, file))) return null;
      const funcKind = func.kind();
      const isMethod =
        funcKind === FnKind.Expr
          ? true
          : funcKind === FnKind.Arrow
            ? this.avoidsExplicitReturnArrows && func.body().kind === FnBodyKind.Block && !hasLexicalIdentifier(func)
            : false;
      return isMethod ? { kind: FindingKind.MethodShorthand, value: func } : null;
    }
    if (kind === PropKind.Init && name !== null && this.appliesToProps) {
      const keyKind = key.kind;
      let isQuoted: boolean;
      if (keyKind.kind === KeyKindTag.Ident && keyKind.value.eq2(name)) isQuoted = false;
      else if (keyKind.kind === KeyKindTag.String && keyKind.value.eq2(name) && !this.avoidsQuotes) isQuoted = true;
      else return null;
      // A JSDoc type annotation would be lost.
      const iterator = pinned(commentsIn(file, prop));
      let found: boolean = false;
      for (let comment = iterator.next(); comment !== null; comment = iterator.next()) {
        const text = comment.commentValue();
        const start = isQuoted ? text : trimJsWhitespaceStart(text);
        if (comment.raw.kind === TokenKind.Block && startsWithText(start, "*") && contains(text, letters("@type"))) {
          found = true;
          break;
        }
      }
      return !found ? { kind: FindingKind.PropertyShorthand, value: name } : null;
    }
    return null;
  }

  /**
   * Fast check: true if `ObjectShorthand.find` may find a problem with a property of this kind whose value is
   * `value`.
   */
  mayFind(this: Pinned<ObjectShorthand>, prop: Prop, value: Expr): boolean {
    "use inline";
    switch (prop.kind()) {
      case PropKind.Method:
        return this.isNever || this.avoidsQuotes;
      case PropKind.Shorthand:
        return this.isNever;
      case PropKind.Init: {
        const tag = value.tag();
        if (tag === ExprTag.Fn) return this.appliesToMethods;
        if (tag === ExprTag.Ident) return this.appliesToProps;
        return false;
      }
      default:
        return false;
    }
  }

  checkProperty(this: Pinned<ObjectShorthand>, prop: Prop, value: Expr, cx: Pinned<Cx<Pinned<ObjectShorthand>>>): void {
    "use noinline";
    const key = prop.key();
    if (key === null) return;
    const finding = this.find(prop, key, value, cx.base.file);
    if (finding === null) return;
    const parent = prop.parent();
    const isInPattern = parent.kind === NodeKind.Expr && isAssignmentTarget(parent.value);
    if (isProtoKey(key) || isInPattern) return;
    const finding2 = finding;
    switch (finding2.kind) {
      case FindingKind.MethodLongform: {
        const { first: message, second: func } = finding2;
        cx.report(prop, message)
          .fix(fixer => makeFunctionLongform(fixer, prop, func))
          .drop();
        return;
      }
      case FindingKind.PropertyLongform: {
        const name = finding2.value;
        const gone = pinned(
          cx
            .report(prop, EXPECTED_PROPERTY_LONGFORM)
            .fix((fixer): Pinned<Fix> => fixerInsertAfter<Span, Pinned<Buf>>(fixer, key.span(fixer), concat(letters(": "), name.bytes()))),
        );
        gone.drop();
        return;
      }
      case FindingKind.MethodShorthand: {
        const func = finding2.value;
        // oxlint points at the function.
        const location = cx.base.file.language.isOxlint ? value.span() : prop.span();
        const report = pinned(cx.report(location, EXPECTED_METHOD_SHORTHAND).calledWith(prop));
        report.fix(fixer => makeFunctionShorthand(fixer, prop, func)).drop();
        return;
      }
      case FindingKind.PropertyShorthand: {
        const name = finding2.value;
        const gone = pinned(
          cx.report(prop, EXPECTED_PROPERTY_SHORTHAND).fix(fixer => {
            const hasComments = commentsIn(fixer, prop).next() !== null;
            return !hasComments ? pinned(fixerReplace(fixer, prop, name)) : null;
          }),
        );
        gone.drop();
        return;
      }
    }
  }

  static new(options: Lasting<Json[]>): ObjectShorthand {
    const apply = optionsStr(options, 0) ?? "always";
    const params = optionsObject(options, 1);
    const paramsStr = objectStr(params, "methodsIgnorePattern");
    const pattern = paramsStr !== null && paramsStr !== "" ? paramsStr : null;
    const appliesToMethods = apply === "methods" || apply === "always";
    const appliesToProps = apply === "properties" || apply === "always";
    const isNever = apply === "never";
    const isConsistent = apply === "consistent";
    const isConsistentAsNeeded = apply === "consistent-as-needed";
    const ignoresConstructors = objectBoolOr(params, "ignoreConstructors", false);
    const methodsIgnorePattern: Pinned<Regex> | null =
      pattern !== null ? orNull(() => Regex.new(pattern, "u"), ThrownValidatorSyntaxError) : null;
    return new ObjectShorthand(
      appliesToMethods,
      appliesToProps,
      isNever,
      isConsistent,
      isConsistentAsNeeded,
      ignoresConstructors,
      methodsIgnorePattern,
      /* avoidsQuotes */ objectBoolOr(params, "avoidQuotes", false),
      /* avoidsExplicitReturnArrows */ objectBoolOr(params, "avoidExplicitReturnArrows", false),
    );
  }

  narrow(this: Pinned<ObjectShorthand>, given: File): On {
    let on: Pinned<On> = On.new();
    if (this.isConsistent || this.isConsistentAsNeeded) on = on.withExprs([ExprTag.Object]);
    if (this.appliesToMethods || this.appliesToProps || this.isNever || this.avoidsQuotes) on = on.props();
    return on.copy();
  }

  onExpr(this: Pinned<ObjectShorthand>, e: Expr, cx: Pinned<Cx<Pinned<ObjectShorthand>>>): void {
    this.checkConsistency(e, cx);
  }

  onProp(this: Pinned<ObjectShorthand>, prop: Prop, cx: Pinned<Cx<Pinned<ObjectShorthand>>>): void {
    if (!prop.isJsxAttribute()) {
      const value = prop.value();
      if (value !== null && this.mayFind(prop, value)) this.checkProperty(prop, value, cx);
    }
  }

  start(this: Pinned<ObjectShorthand>, given: File): true | null {
    return true;
  }
}

const EXPECTED_ALL_PROPERTIES_SHORTHANDED: Message = Message.new(
  "expectedAllPropertiesShorthanded",
  "Expected shorthand for all properties.",
);

const EXPECTED_LITERAL_METHOD_LONGFORM: Message = Message.new(
  "expectedLiteralMethodLongform",
  "Expected longform method syntax for string literal keys.",
);

const EXPECTED_PROPERTY_SHORTHAND: Message = Message.new("expectedPropertyShorthand", "Expected property shorthand.");
const EXPECTED_PROPERTY_LONGFORM: Message = Message.new("expectedPropertyLongform", "Expected longform property syntax.");
const EXPECTED_METHOD_SHORTHAND: Message = Message.new("expectedMethodShorthand", "Expected method shorthand.");
const EXPECTED_METHOD_LONGFORM: Message = Message.new("expectedMethodLongform", "Expected longform method syntax.");
const UNEXPECTED_MIX: Message = Message.new("unexpectedMix", "Unexpected mix of shorthand and non-shorthand properties.");

/** The problem found with a property. */
const enum FindingKind {
  /** `{ x() {} }` should be written as `{ x: function() {} }` */
  MethodLongform,
  /** `{ x }` should be written as `{ x: x }` */
  PropertyLongform,
  /** `{ x: function() {} }` should be written as `{ x() {} }` */
  MethodShorthand,
  /** `{ x: x }` should be written as `{ x }` */
  PropertyShorthand,
}
type Finding =
  | { readonly kind: FindingKind.MethodLongform; readonly first: Message; readonly second: Func }
  | { readonly kind: FindingKind.PropertyLongform; readonly value: Name }
  | { readonly kind: FindingKind.MethodShorthand; readonly value: Func }
  | { readonly kind: FindingKind.PropertyShorthand; readonly value: Name };

/** ESLint's `isConstructor`: true if the first character of `name` after any `_`, `$` and digits is a capital letter. */
function isConstructor(name: Bytes): boolean {
  let iterator = wtf8Codepoints(name);
  const all = pinned(new Vec<[usize, u32]>());
  let skips = true;
  for (;;) {
    const ref = new Ref<Wtf8Codepoints>(iterator);
    const it = wtf8CodepointsNext(ref);
    iterator = ref.value;
    if (it === null) break;
    const x = it[1];
    let holds: boolean;
    switch (x) {
      case 95:
      case 36:
      case 48:
      case 49:
      case 50:
      case 51:
      case 52:
      case 53:
      case 54:
      case 55:
      case 56:
      case 57:
        holds = true;
        break;
      default:
        holds = false;
    }
    if (skips && holds) continue;
    skips = false;
    all.push(it);
  }
  let rest = all.all();
  const left = rest;
  if (left.length > 0) rest = subarray(left, 1);
  if (left.length === 0) return false;
  const start = left[0][0];
  const first = left[0][1];
  const left2 = rest;
  if (left2.length > 0) rest = subarray(left2, 1);
  const end = left2.length > 0 ? left2[0][0] : name.length;
  return isLetter(first) && start <= end && end <= name.length && isUpperCase(cut(name, start, end));
}

/** ESLint's `canHaveShorthand` */
function canHaveShorthand(prop: Prop): boolean {
  "use inline";
  const kind = prop.kind();
  return !(kind === PropKind.Getter || kind === PropKind.Setter || kind === PropKind.Spread);
}

/** ESLint's `isStringLiteral(property.key)` */
function isStringLiteralKey(key: Key, file: File): boolean {
  const kind = key.kind;
  switch (kind.kind) {
    case KeyKindTag.String:
      return true;
    case KeyKindTag.ComputedString: {
      // A template without substitutions is a `ComputedString` too.
      const at = key.innerSpan(file).start;
      return !(at < file.hir.text.length && file.hir.text[at] === ch("`"));
    }
    case KeyKindTag.Computed:
      if (kind.value.kind().kind === ExprKindTag.String) return true;
      return false;
    default:
      return false;
  }
}

/** ESLint's `isProtoKey` */
function isProtoKey(key: Key): boolean {
  return !key.isComputed() && key.is("__proto__");
}

/** ESLint's `isRedundant` */
function isRedundant(prop: Prop): boolean {
  const key = prop.key();
  const value = prop.value();
  if (!(key !== null && value !== null)) return false;
  // oxlint doesn't look into parentheses.
  if (isProtoKey(key) || (value.file.language.isOxlint && value.isParenthesized())) return false;
  const kind = value.kind();
  if (kind.kind === ExprKindTag.Fn) {
    const func = kind.value;
    if (func.kind() === FnKind.Expr) return func.getName() === null;
  }
  if (kind.kind === ExprKindTag.Ident) {
    const name = kind.value;
    const cow = getStaticKeyName(key);
    return cow !== null && isSame(cowDeref_U8s(cow), name.bytes());
  }
  return false;
}

/** True if `e`, an identifier named `arguments`, refers to a variable of a non-arrow function or of the global scope. */
function isArgumentsOfFunction(e: Expr): boolean {
  const reference = e.reference();
  const symbol = reference !== null ? reference.symbol() : null;
  if (symbol === null) return false;
  const scope = symbol.scope();
  const kind = scope.kind();
  if (kind === ScopeKind.Global) return true;
  if (kind === ScopeKind.Function) {
    const node = scope.node();
    if (node.kind === NodeKind.Func) {
      const func = node.value;
      if (!func.isArrow()) return true;
    }
    return false;
  }
  return false;
}

/** True if `arrow` has a `this`, `super`, `new.target` or `arguments` that would mean something else in a method. */
function hasLexicalIdentifier(arrow: Func): boolean {
  const pending = pinned(vecOf<Node>([{ kind: NodeKind.Func, value: arrow }]));
  while (pending.length > 0) {
    const node = pending.pop();
    if (node.kind === NodeKind.Func) {
      const func = node.value;
      const definesItsOwn = func.hasBody() && holdsFor(func.kind(), kind => !(kind === FnKind.Arrow || kind === FnKind.StaticBlock));
      if (definesItsOwn) {
        continue;
      }
    } else if (node.kind === NodeKind.Expr) {
      const e = node.value;
      const kind = e.kind();
      switch (kind.kind) {
        case ExprKindTag.Super:
        case ExprKindTag.NewTarget:
          return true;
        case ExprKindTag.This:
          if (!e.isJsxTagName()) return true;
          break;
        case ExprKindTag.Ident: {
          const name = kind.value;
          if (name.is("arguments") && isArgumentsOfFunction(e)) return true;
          break;
        }
      }
    }
    nodeForEachChild(node, child => {
      pending.push(child);
    });
  }
  return false;
}

/** ESLint's `makeFunctionShorthand`. `func` is the value of `prop`. */
function makeFunctionShorthand(fixer: File, prop: Prop, func: Func): Pinned<Fix> | null {
  const key = prop.key();
  if (key === null) return null;
  const key2 = key.span(fixer);
  const expr = prop.value();
  if (expr === null) return null;
  const value = expr.span();
  if (commentsExistBetween(fixer, key2, value)) return null;
  const method = pinned(new Buf());
  if (func.isAsync()) method.addShort(0x20636e797361n, 6);
  if (func.isGenerator()) method.push(ch("*"));
  method.add(slice(fixer, key2));
  const arrow = func.arrowSpan();
  if (arrow === null) {
    // `function`, `async function`
    const first = nextToken(fixer.hir.text, value.start);
    const keyword = func.isAsync() ? nextToken(fixer.hir.text, first.end) : first;
    const text = isText(slice(fixer, keyword), "function");
    let functionToken: Span;
    if (text) {
      functionToken = keyword;
    } else {
      const iterator = pinned(tokensIn(fixer, value));
      let found: TokensToken | null = null;
      for (let next = iterator.next(); next !== null; next = iterator.next()) {
        if (next.isKeyword("function")) {
          found = next;
          break;
        }
      }
      if (found === null) return null;
      functionToken = found.span();
    }
    const isGenerator = func.isGenerator();
    let tokenBeforeParams: Span;
    if (isGenerator) {
      const span = nextToken(fixer.hir.text, functionToken.end);
      let span2: Span | null;
      if (isText(slice(fixer, span), "*")) {
        span2 = span;
      } else {
        const after = tokenAfter(fixer, functionToken);
        span2 = after !== null ? after.span() : null;
      }
      if (span2 === null) return null;
      tokenBeforeParams = span2;
    } else {
      tokenBeforeParams = functionToken;
    }
    method.add(slice(fixer, Span.new(tokenBeforeParams.end, value.end)));
  } else {
    // The first token that isn't `async`.
    const iterator = pinned(tokensIn(fixer, value));
    let found: TokensToken | null = null;
    let count = 0;
    for (let next = iterator.next(); next !== null; next = iterator.next()) {
      if (!(count++ >= bitOf(func.isAsync()))) continue;
      found = next;
      break;
    }
    if (found === null) return null;
    const start = found.raw.start;
    const before = tokenBefore(fixer, arrow);
    if (before === null) return null;
    const params = slice(fixer, Span.new(start, before.raw.end));
    const shouldAddParens =
      func.params().getLen(Param) === 1 && isSomeAnd(func.params().first(Param), params => params.span().start === start);
    if (shouldAddParens) method.push(ch("("));
    method.add(params);
    if (shouldAddParens) method.push(ch(")"));
    method.add(slice(fixer, Span.new(arrow.end, value.end)));
  }
  return fixerReplace<Span, Pinned<Buf>>(fixer, Span.new(key2.start, prop.span().end), method);
}

/** ESLint's `makeFunctionLongform`. `func` is the value of `prop`. */
function makeFunctionLongform(fixer: File, prop: Prop, func: Func): Pinned<Fix> | null {
  const propKey = prop.key();
  if (propKey === null) return null;
  const key = propKey.span(fixer);
  const longform = pinned(Buf.of(slice(fixer, key)));
  const all = func.isAsync() ? letters(": async function") : letters(": function");
  longform.add(all);
  if (func.isGenerator()) longform.push(ch("*"));
  return fixerReplace<Span, Pinned<Buf>>(fixer, Span.new(prop.span().start, key.end), longform);
}
