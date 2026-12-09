"use on demand";
"use among threads";
import { stripSuffix, utf8Of } from "../../../rust/buf.ts";
import { type Bytes, bytesNear, bytesOf, cut, isSame, isText } from "../../../rust/bytes.ts";
import { Ref } from "../../../rust/core.ts";
import { displayed, formatted, stripPrefixOfText, stripSuffixOfText } from "../../../rust/formatting.ts";
import { saturatingAddU32 } from "../../../rust/integers.ts";
import { isCharBoundary } from "../../../rust/texts.ts";
import { Vec, pinned, vecOf } from "../../../rust/vec.ts";
import { ch, letters } from "dough";
import { contains, indexOf, indexOfCharUsize, split } from "../../bun-core/string/immutable.ts";
import { OfUsize } from "../../common/manuals.ts";
import { type Func, Param } from "../ast/decl.ts";
import { type Call, Expr, ExprKindTag } from "../ast/expr.ts";
import { type List, slice } from "../ast/index.ts";
import { type Ident, type Name, OfNameName } from "../ast/name.ts";
import { nodeAncestors, nodeAsExpr, nodeAsFunc, nodeAsStmt, nodeEnclosingFunction, nodeParent, nodeSpan } from "../ast/node.ts";
import { StmtKindTag } from "../ast/stmt.ts";
import { type Node, NodeKind, nodeForEachChild } from "../ast/walk.ts";
import { DetailKind, type Finding } from "./finding.ts";
import { diagnosticSpan } from "./program.ts";
import type { File } from "../runner.ts";
import {
  type Declaration,
  DeclarationTag,
  Reference,
  type SemanticSymbol,
  declarationNameSpan,
  newDeclaration,
  nodeScope,
  referenceAt,
  referenceList,
  variables,
} from "../semantic/index.ts";
import type { RawReference } from "../semantic/references.ts";
import { Span } from "../span.ts";
import { getNodeByRangeIndex } from "../utils/estree-compat.ts";
import { type Cow, CowKind, cowDeref2 } from "../../model/alloc/borrow.ts";
import { Successors } from "../../model/core/iter/sources/successors.ts";
import { HashSet } from "../../model/std/collections/hash/set.ts";
import { ErrorCategory } from "../../react-compiler/diagnostics/index.ts";
import type { Decl } from "../../sema/bind/index.ts";
import { BinOp, ExprTag } from "../../sema/hir.ts";

export class Label implements Value {
  constructor(
    readonly span: Span,
    /** Empty if the span is marked without a message. */
    readonly text: Cow<string, string>,
  ) {}

  withSpan(value: Span): Label {
    "use inline";
    return new Label(value, this.text);
  }

  withText(value: Cow<string, string>): Label {
    "use inline";
    return new Label(this.span, value);
  }
}

export class Rendered implements Value {
  constructor(
    public message: Cow<string, string>,
    public help: Cow<string, string>,
    public note: Cow<string, string>,
    /** In `-f json` order. The first is the primary label in every oxc diagnostic. */
    readonly labels: Inline<Pinned<Vec<Label>>>,
  ) {}

  moved(): Rendered {
    return new Rendered(this.message, this.help, this.note, this.labels.moved());
  }

  say(this: Pinned<Rendered>, message: string, help: string): void {
    "use inline";
    this.message = { kind: CowKind.Borrowed, value: message } as Cow<string, string>;
    this.help = { kind: CowKind.Borrowed, value: help } as Cow<string, string>;
  }

  /** The first label's span. */
  primarySpan(this: Pinned<Rendered>): Span | null {
    "use inline";
    return this.labels.length > 0 ? this.labels.room[0].span : null;
  }

  /** The first label's text. */
  text(this: Pinned<Rendered>): string {
    "use inline";
    return this.labels.length > 0 ? cowDeref2(this.labels.room[0].text) : "";
  }

  /** Sets the first label's text. */
  relabel(this: Pinned<Rendered>, text: string): void {
    "use inline";
    if (this.labels.length > 0) this.labels.room[0] = this.labels.room[0].withText({ kind: CowKind.Borrowed, value: text });
  }

  /** Sets the first label's text. */
  relabel_2(this: Pinned<Rendered>, text: string): void {
    "use inline";
    if (this.labels.length > 0) this.labels.room[0] = this.labels.room[0].withText({ kind: CowKind.Owned, value: text });
  }

  /** Moves the first label to `span`, if that's known. */
  moveTo(this: Pinned<Rendered>, span: Span | null): void {
    "use inline";
    if (this.labels.length > 0 && span !== null) this.labels.room[0] = this.labels.room[0].withSpan(span);
  }

  /** Adds a label, unless it would be at the same span as the first. */
  also(this: Pinned<Rendered>, span: Span | null, text: string): void {
    "use inline";
    if (span !== null) {
      if (this.primarySpan()?.equals(span) !== true) this.push_2(span, text);
    }
  }

  /** Adds a label, unless it would be at the same span as the first. */
  also_2(this: Pinned<Rendered>, span: Span | null, text: string): void {
    "use inline";
    if (span !== null) {
      if (this.primarySpan()?.equals(span) !== true) this.push_3(span, text);
    }
  }

  push(this: Pinned<Rendered>, span: Span, text: Cow<string, string>): void {
    this.labels.push(new Label(span, text));
  }

  push_2(this: Pinned<Rendered>, span: Span, text: string): void {
    this.labels.push(new Label(span, { kind: CowKind.Borrowed, value: text }));
  }

  push_3(this: Pinned<Rendered>, span: Span, text: string): void {
    this.labels.push(new Label(span, { kind: CowKind.Owned, value: text }));
  }
}

/** oxc's `ErrorCategory.documentationUrl` */
function documentationUrl(category: ErrorCategory): string {
  switch (category) {
    case ErrorCategory.Hooks:
      return "https://react.dev/reference/eslint-plugin-react-hooks/lints/rules-of-hooks";
    case ErrorCategory.CapitalizedCalls:
    case ErrorCategory.StaticComponents:
      return "https://react.dev/reference/eslint-plugin-react-hooks/lints/static-components";
    case ErrorCategory.UseMemo:
    case ErrorCategory.VoidUseMemo:
      return "https://react.dev/reference/eslint-plugin-react-hooks/lints/use-memo";
    case ErrorCategory.PreserveManualMemo:
      return "https://react.dev/reference/eslint-plugin-react-hooks/lints/preserve-manual-memoization";
    case ErrorCategory.MemoDependencies:
    case ErrorCategory.EffectExhaustiveDependencies:
      return "https://react.dev/reference/eslint-plugin-react-hooks/lints/exhaustive-deps";
    case ErrorCategory.IncompatibleLibrary:
      return "https://react.dev/reference/eslint-plugin-react-hooks/lints/incompatible-library";
    case ErrorCategory.Immutability:
      return "https://react.dev/reference/eslint-plugin-react-hooks/lints/immutability";
    case ErrorCategory.Globals:
      return "https://react.dev/reference/eslint-plugin-react-hooks/lints/globals";
    case ErrorCategory.Refs:
      return "https://react.dev/reference/eslint-plugin-react-hooks/lints/refs";
    case ErrorCategory.EffectSetState:
    case ErrorCategory.EffectDerivationsOfState:
      return "https://react.dev/reference/eslint-plugin-react-hooks/lints/set-state-in-effect";
    case ErrorCategory.ErrorBoundaries:
      return "https://react.dev/reference/eslint-plugin-react-hooks/lints/error-boundaries";
    case ErrorCategory.Purity:
      return "https://react.dev/reference/eslint-plugin-react-hooks/lints/purity";
    case ErrorCategory.RenderSetState:
      return "https://react.dev/reference/eslint-plugin-react-hooks/lints/set-state-in-render";
    case ErrorCategory.Config:
      return "https://react.dev/reference/eslint-plugin-react-hooks/lints/config";
    case ErrorCategory.Gating:
      return "https://react.dev/reference/eslint-plugin-react-hooks/lints/gating";
    case ErrorCategory.Syntax:
    case ErrorCategory.UnsupportedSyntax:
    case ErrorCategory.Todo:
      return "https://react.dev/reference/eslint-plugin-react-hooks/lints/unsupported-syntax";
    case ErrorCategory.Invariant:
      return "https://github.com/oxc-project/oxc/issues/new/choose";
    default:
      // oxc doesn't have the last two.
      return "https://react.dev/reference/eslint-plugin-react-hooks";
  }
}

/** oxc's `ErrorCategory.defaultHelp` */
function defaultHelp(category: ErrorCategory): string {
  switch (category) {
    case ErrorCategory.Invariant:
      return "Please report this internal React Compiler error to Oxc with a minimal reproduction";
    case ErrorCategory.Config:
    case ErrorCategory.Gating:
      return "Update the React Compiler configuration and try again";
    case ErrorCategory.Todo:
    case ErrorCategory.UnsupportedSyntax:
    case ErrorCategory.Syntax:
      return "Rewrite the highlighted code using syntax supported by React Compiler";
    case ErrorCategory.Suppression:
      return "Remove the suppression and address the reported React rule violation";
    default:
      return "Rewrite the highlighted code to follow the Rules of React";
  }
}

/** oxc's `ErrorCategory.defaultNote` */
function defaultNote(category: ErrorCategory): string {
  if (category === ErrorCategory.Invariant) return "This is an internal React Compiler error; the component or hook was not optimized";
  if (category === ErrorCategory.Config || category === ErrorCategory.Gating)
    return "React Compiler could not continue with this configuration";
  return "React Compiler skipped optimizing this component or hook";
}

const LOCAL_FBT: string = "Support local variables named `fbt`";

/**
 * The compiler reports these every time it encounters them. oxc's `validateNoRefAccessInRender` drops a
 * diagnostic that equals an earlier one (`DiagnosticKey`), and its `resolve_binding_with_span` only complains about a
 * binding the first time it resolves it.
 */
export function isReportedOnce(finding: Pinned<Finding>): boolean {
  "use inline";
  return finding.category === ErrorCategory.Refs || finding.reason === LOCAL_FBT;
}

export function render(file: File, finding: Pinned<Finding>): Rendered {
  const category = finding.category;
  // oxc's `diagnostic()`. The compiler's hints are dropped.
  const description = finding.description;
  const out = pinned(
    new Rendered(
      /* message */ { kind: CowKind.Owned, value: finding.reason },
      description !== null ? { kind: CowKind.Owned, value: description } : { kind: CowKind.Borrowed, value: defaultHelp(category) },
      { kind: CowKind.Borrowed, value: defaultNote(category) },
      labelsOf(finding),
    ),
  );
  switch (category) {
    case ErrorCategory.Hooks:
      hooks(file, finding, out);
      break;
    case ErrorCategory.CapitalizedCalls:
      capitalizedCalls(file, finding, out);
      break;
    case ErrorCategory.StaticComponents:
      staticComponents(file, out);
      break;
    case ErrorCategory.UseMemo:
      useMemo(file, finding, out);
      break;
    case ErrorCategory.VoidUseMemo:
      voidUseMemo(file, finding, out);
      break;
    case ErrorCategory.PreserveManualMemo:
      preserveManualMemo(file, out);
      break;
    case ErrorCategory.MemoDependencies:
    case ErrorCategory.EffectExhaustiveDependencies:
      exhaustiveDependencies(finding, out);
      break;
    case ErrorCategory.Immutability:
      immutability(file, finding, out);
      break;
    case ErrorCategory.Globals:
      globals(out);
      break;
    case ErrorCategory.Refs:
      refs(file, out);
      break;
    case ErrorCategory.EffectSetState:
      setStateInEffect(file, out);
      break;
    case ErrorCategory.EffectDerivationsOfState:
      derivedStateInEffect(file, out);
      break;
    case ErrorCategory.ErrorBoundaries:
      jsxInTry(file, out);
      break;
    case ErrorCategory.Purity:
      purity(finding, out);
      break;
    case ErrorCategory.RenderSetState:
      setStateInRender(finding, out);
      break;
    case ErrorCategory.Invariant:
      invariant(finding, out);
      break;
    case ErrorCategory.Todo:
      todo(file, finding, out);
      break;
    case ErrorCategory.Syntax:
      syntax(file, finding, out);
      break;
    case ErrorCategory.UnsupportedSyntax:
      unsupportedSyntax(finding, out);
      break;
    case ErrorCategory.Suppression:
      suppression(finding, out);
      break;
    case ErrorCategory.IncompatibleLibrary:
      incompatibleLibrary(file, out);
      break;
    default:
      break;
  }
  // oxc's `with_fallback_label`
  if (out.labels.length === 0) {
    const span = finding.functionSpan;
    if (span !== null) {
      const message = out.message;
      const text: Cow<string, string> =
        message.kind === CowKind.Borrowed
          ? { kind: CowKind.Borrowed, value: message.value }
          : { kind: CowKind.Owned, value: message.value };
      out.push(span, text);
    }
  }
  // oxlint's `run_react_compiler_rule`
  out.note = {
    kind: CowKind.Owned,
    value: `${formatted(f => f.pad(cowDeref2<string>(out.note)))}. Additional guidance: ${documentationUrl(category)}`,
  } as Cow<string, string>;
  return out.moved();
}

/**
 * Of a call's effects, oxc's ref validation only checks those on the call's operands. Upstream's also checks those on
 * values captured by a function operand, and such a diagnostic points into that function.
 */
export function isAboutCallbackCapture(file: File, finding: Pinned<Finding>): boolean {
  const detail = finding.details.length > 0 ? finding.details.room[0] : null;
  if (!(detail !== null && detail.kind === DetailKind.Error && detail.span !== null && detail.message !== null)) return false;
  const at = detail.span;
  const message = detail.message;
  if (
    finding.category !== ErrorCategory.Refs ||
    message !== "Passing a ref to a function may read its value during render" ||
    finding.functionSpan === null
  )
    return false;
  // If the operand is itself a function, that function doesn't count as enclosing it.
  const innermost = getNodeByRangeIndex(file, at.start);
  const iterator = pinned(nodeAncestors(innermost));
  let sum: Node | null = null;
  outer: {
    for (const item of [innermost] as const) {
      if (!at.contains(nodeSpan(item))) break outer;
      sum = item;
    }
    for (let next = iterator.next(); next !== null; next = iterator.next()) {
      if (!at.contains(nodeSpan(next))) break outer;
      sum = next;
    }
  }
  const first = nodeEnclosingFunction(sum ?? innermost);
  const successors: Pinned<Successors<Func>> = new Successors<Func>(first, it => it.enclosing());
  let found: boolean = false;
  for (let next = successors.iteratorNext(); next !== null; next = successors.iteratorNext()) {
    if (!!(finding.functionSpan !== null && finding.functionSpan.equals(diagnosticSpan(next)))) break;
    if (!isInlined(next)) {
      found = true;
      break;
    }
  }
  return found;
}

/** The compiler inlines the body of an immediately invoked function, and of a `useMemo` callback, at the call. */
function isInlined(func: Func): boolean {
  const owner = func.owner();
  const node = nodeParent(owner);
  if (node.kind !== NodeKind.Expr) return false;
  const parent = node.value;
  const call = parent.asCall();
  if (call === null) return false;
  const callee = call.callee();
  if (callee.span().equals(nodeSpan(owner))) return true;
  const kind = callee.kind();
  const holds =
    kind.kind === ExprKindTag.Ident ? kind.value.is("useMemo") : kind.kind === ExprKindTag.Dot ? kind.name.name.is("useMemo") : false;
  return holds;
}

function labelsOf(finding: Pinned<Finding>): Vec<Label> {
  // The compiler's `invariant()` repeats the reason if it has no other message.
  const all = finding.details.all();
  const vec = pinned(new Vec<Label>());
  for (const item of all) {
    if (!(item.kind === DetailKind.Error && item.span !== null)) continue;
    const span = item.span;
    const message = item.message;
    const message2 = message !== null ? message : null;
    const label: Label | null = new Label(
      span,
      message2 !== null
        ? { kind: CowKind.Owned, value: message2 }
        : message2 === null && finding.category === ErrorCategory.Invariant && !finding.isErrorDetail
          ? { kind: CowKind.Owned, value: finding.reason }
          : { kind: CowKind.Borrowed, value: "" },
    );
    if (label === null) continue;
    vec.push(label);
  }
  return vec.moved();
}

/** Returns the first `Some` that `pick` returns for a node whose span is exactly `span`, trying the innermost first. */
export function find<T>(file: File, span: Span, pick: (a: Node) => T | null): T | null {
  const innermost = getNodeByRangeIndex(file, span.start);
  const all: Lasting<Node[]> = [innermost];
  const iterator = pinned(nodeAncestors(innermost));
  let found: T | null = null;
  outer: {
    for (const item of all) {
      if (!span.contains(nodeSpan(item))) break outer;
      if (!nodeSpan(item).equals(span)) continue;
      const pick2 = pick(item);
      if (pick2 !== null) {
        found = pick2;
        break outer;
      }
    }
    for (let next = iterator.next(); next !== null; next = iterator.next()) {
      if (!span.contains(nodeSpan(next))) break outer;
      if (!nodeSpan(next).equals(span)) continue;
      const nextPick = pick(next);
      if (nextPick !== null) {
        found = nextPick;
        break outer;
      }
    }
  }
  return found;
}

function functionAt(file: File, span: Span): Func | null {
  "use inline";
  return find<Func>(file, span, nodeAsFunc);
}

/** Innermost function enclosing `span`. */
function enclosingFunction(file: File, span: Span): Func | null {
  return nodeEnclosingFunction(getNodeByRangeIndex(file, span.start));
}

/** The parameter that contains the start of `span`. */
function parameterAt(file: File, span: Span): Param | null {
  const innermost = getNodeByRangeIndex(file, span.start);
  const all: Lasting<Node[]> = [innermost];
  const iterator = pinned(nodeAncestors(innermost));
  let found: Param | null = null;
  outer: {
    for (const item of all) {
      if (item.kind === NodeKind.Func) break outer;
      const node = item as Node;
      const param = node.kind === NodeKind.Param ? node.value : null;
      if (param !== null) {
        found = param;
        break outer;
      }
    }
    for (let node = iterator.next(); node !== null; node = iterator.next()) {
      if (node.kind === NodeKind.Func) break outer;
      const param = node.kind === NodeKind.Param ? node.value : null;
      if (param !== null) {
        found = param;
        break outer;
      }
    }
  }
  return found;
}

/** The pattern or object literal property that contains `span`. */
export function enclosingProperty(file: File, span: Span): Span | null {
  const innermost = getNodeByRangeIndex(file, span.start);
  const all: Lasting<Node[]> = [innermost];
  const iterator = pinned(nodeAncestors(innermost));
  let found: Span | null = null;
  outer: {
    for (const item of all) {
      const span = item.kind === NodeKind.PatProp ? item.value.span() : item.kind === NodeKind.Prop ? item.value.span() : null;
      if (span !== null) {
        found = span;
        break outer;
      }
    }
    for (let node = iterator.next(); node !== null; node = iterator.next()) {
      const span = node.kind === NodeKind.PatProp ? node.value.span() : node.kind === NodeKind.Prop ? node.value.span() : null;
      if (span !== null) {
        found = span;
        break outer;
      }
    }
  }
  return found;
}

/** Where the variable read or written at `span` is declared. That's the `span` of a named `Identifier` in oxc's HIR. */
function declarationOf(file: File, span: Span): Span | null {
  const reference = referenceAt(file, span.start);
  if (!(reference !== null && reference.span().equals(span))) return null;
  const referenceSymbol = reference.symbol();
  if (referenceSymbol === null) return null;
  const referenceSymbolFile = referenceSymbol.file;
  const variable = referenceSymbol.variable();
  const all: Lasting<Decl[]> = variable !== null ? variables(referenceSymbolFile).declarationsOf(variable) : [];
  const symbol2 = reference.symbol();
  if (symbol2 === null) return null;
  const file2 = symbol2.file;
  const variable2 = symbol2.variable();
  const decls: Lasting<Decl[]> = variable2 !== null ? variables(file2).declarationsOf(variable2) : [];
  let semanticDeclaration: Declaration | null = null;
  for (const decl of decls) {
    semanticDeclaration = newDeclaration(file2, decl);
    break;
  }
  if (semanticDeclaration === null) return null;
  return declarationNameSpan(semanticDeclaration);
}

/**
 * Where the variable called `` `name` `` in the scope at the start of `span` is declared. The text at `span` can be
 * another name for the same value, or more than a name.
 */
function declarationNamed(file: File, span: Span, name: string): Span | null {
  const rest: string | null = stripPrefixOfText(name, utf8Of(ch("`")));
  if (rest === null) return null;
  const name2 = stripSuffixOfText(rest, utf8Of(ch("`")));
  if (name2 === null) return null;
  const reference = referenceAt(file, span.start);
  const scope = reference !== null ? reference.scope() : nodeScope(getNodeByRangeIndex(file, span.start));
  const scopeSymbol = scope.resolveBytes(bytesNear(name2));
  if (scopeSymbol === null) return null;
  const scopeSymbolFile = scopeSymbol.file;
  const variable = scopeSymbol.variable();
  const all: Lasting<Decl[]> = variable !== null ? variables(scopeSymbolFile).declarationsOf(variable) : [];
  const file2 = scopeSymbol.file;
  const scopeSymbolVariable = scopeSymbol.variable();
  const decls: Lasting<Decl[]> = scopeSymbolVariable !== null ? variables(file2).declarationsOf(scopeSymbolVariable) : [];
  let semanticDeclaration: Declaration | null = null;
  for (const decl of decls) {
    semanticDeclaration = newDeclaration(file2, decl);
    break;
  }
  if (semanticDeclaration === null) return null;
  return declarationNameSpan(semanticDeclaration);
}

/** The first `len` bytes of `span`. */
function startOf(span: Span, len: u32): Span {
  "use inline";
  return Span.new(span.start, Math.min(saturatingAddU32(span.start, len), span.end));
}

/** The span oxc's HIR has for a parameter. It has none for a pattern or a parameter with a default. */
function parameterSpan(param: Param): Span | null {
  if (param.isRest()) return param.span();
  const pat = param.pat();
  return param.default() === null && pat.asIdent() !== null ? pat.span() : null;
}

/**
 * oxc's `HirFunction.diagnosticSpan`: through the `{`. For an arrow function without one it's `async`, or through
 * the first parameter, or two bytes.
 */
function functionHead(func: Func): Span {
  const whole = func.span();
  const body = func.bodySpan();
  let end: u32;
  if (body !== null) {
    end = saturatingAddU32(body.start, 1);
  } else if (body === null && func.isAsync()) {
    end = saturatingAddU32(whole.start, 5);
  } else {
    const param = func.params().first(Param);
    const first = param !== null ? parameterSpan(param) : null;
    if (first !== null) end = first.end;
    else end = saturatingAddU32(whole.start, 2);
  }
  return Span.new(whole.start, Math.min(end, whole.end));
}

/** A variable's initializer: the `init` in `const name = init`. */
function initializer(declaration: Declaration): Expr | null {
  if (declaration.kind === DeclarationTag.Var) {
    const pat = declaration.value;
    const parent = pat.parent();
    if (parent.kind === NodeKind.VarDecl) return parent.value.init();
    return null;
  }
  return null;
}

/**
 * Resolves the value at `span` to a function. `span` can be the function itself, the name of a function declaration,
 * or a variable initialized with a function, with `useCallback` of a function, or with another such name. oxc follows
 * the loads and stores in its HIR, which also covers later assignments.
 */
function functionOfValue(file: File, span: Span): Func | null {
  const referenceAt2 = referenceAt(file, span.start);
  if (!(referenceAt2 !== null && referenceAt2.span().equals(span))) return functionAt(file, span);
  let reference = referenceAt2;
  // Names that refer to each other in a cycle would loop forever.
  const seen = pinned(HashSet.default2<usize, typeof OfUsize>(OfUsize));
  for (;;) {
    const referenceSymbol = reference.symbol();
    if (referenceSymbol === null) return null;
    if (!seen.insert(referenceSymbol.index)) return null;
    const file = referenceSymbol.file;
    const variable = referenceSymbol.variable();
    const all: Lasting<Decl[]> = variable !== null ? variables(file).declarationsOf(variable) : [];
    const referenceSymbolFile = referenceSymbol.file;
    const referenceSymbolVariable = referenceSymbol.variable();
    const decls: Lasting<Decl[]> =
      referenceSymbolVariable !== null ? variables(referenceSymbolFile).declarationsOf(referenceSymbolVariable) : [];
    let declaration: Declaration | null = null;
    for (const decl of decls) {
      declaration = newDeclaration(referenceSymbolFile, decl);
      break;
    }
    if (declaration === null) return null;
    if (declaration.kind === DeclarationTag.Fn) return declaration.value;
    const init = initializer(declaration);
    if (init === null) return null;
    const call = init.asCall();
    let value: Expr;
    if (call !== null && called(call)?.is("useCallback") === true) {
      const args = call.args().first(Expr);
      if (args === null) return null;
      value = args;
    } else {
      value = init;
    }
    const func = value.asFn();
    if (func !== null) return func;
    const reference2 = value.reference();
    if (reference2 === null) return null;
    reference = reference2;
  }
}

/** The callee's name: `name(..)` or `object.name(..)`. */
function called(call: Call): Name | null {
  const kind = call.callee().kind();
  if (kind.kind === ExprKindTag.Ident) return kind.value;
  if (kind.kind === ExprKindTag.Dot) return kind.name.name;
  return null;
}

/** The `object.name` or `object["name"]` whose object is `object`, possibly as `object!`. */
function enclosingMember(object: Expr): Expr | null {
  for (;;) {
    const parent = nodeAsExpr(object.parent());
    if (parent === null) return null;
    const kind = parent.kind();
    switch (kind.kind) {
      case ExprKindTag.NonNull:
        object = parent;
        continue;
      case ExprKindTag.Dot:
        if (kind.obj.eq2(object)) return parent;
        break;
      case ExprKindTag.Index: {
        const { obj, index } = kind;
        if (obj.eq2(object)) {
          const tag = index.tag();
          if (tag === ExprTag.String || tag === ExprTag.Number) return parent;
        }
        break;
      }
    }
    return null;
  }
}

/** The span of `member`'s property name, if the name is `name`. */
function propertyNamed(member: Expr, name: Bytes): Span | null {
  const kind = member.kind();
  if (kind.kind === ExprKindTag.Dot) {
    const memberName = kind.name;
    return isSame(memberName.bytes(), name) ? memberName.span() : null;
  }
  if (kind.kind === ExprKindTag.Index) {
    const index = kind.index;
    const indexKind = index.kind();
    const indexKindIsSame = indexKind.kind === ExprKindTag.String ? isSame(indexKind.value.bytes(), name) : isSame(index.text(), name);
    return indexKindIsSame ? index.span() : null;
  }
  return null;
}

/** The span of the name that `callee` calls. */
function calledName(callee: Expr): Span {
  const kind = callee.kind();
  if (kind.kind === ExprKindTag.Dot) return kind.name.span();
  if (kind.kind === ExprKindTag.Index) return kind.index.span();
  return callee.span();
}

/** The call whose first argument is the function `func`. */
function callWithCallback(func: Func): Call | null {
  const callback = nodeAsExpr(func.owner());
  if (callback === null) return null;
  const expr = nodeAsExpr(callback.parent());
  if (expr === null) return null;
  const call = expr.asCall();
  if (call === null) return null;
  const args = call.args().first(Expr);
  return args !== null && args.eq2(callback) ? call : null;
}

/** The `useEffect`-like call whose callback directly contains `span`, not through a nested function. */
function enclosingEffect(file: File, span: Span): Call | null {
  const func = enclosingFunction(file, span);
  if (func === null) return null;
  const call = callWithCallback(func);
  if (call === null) return null;
  const name = called(call);
  if (name === null) return null;
  return name.isAny(["useEffect", "useLayoutEffect", "useInsertionEffect"]) ? call : null;
}

/** The `useMemo` or `useCallback` call at `span`, or the one whose callback is at `span`. */
function memoCallAt(file: File, span: Span): Call | null {
  return find<Call>(file, span, node => {
    if (node.kind === NodeKind.Func) {
      const func = node.value;
      return callWithCallback(func);
    }
    if (node.kind === NodeKind.Expr) return node.value.asCall();
    return null;
  });
}

/** Narrows the first label to the head of the function it's at. */
function narrowToFunctionHead(file: File, out: Pinned<Rendered>): void {
  const span = out.primarySpan();
  const head = span !== null ? functionAt(file, span) : null;
  out.moveTo(head !== null ? functionHead(head) : null);
}

function hooks(file: File, finding: Pinned<Finding>, out: Pinned<Rendered>): void {
  const reason = finding.reason;
  if (reason.startsWith("Hooks must always be called in a consistent order")) {
    // `conditional_hook`
    out.say(
      "Hooks must always be called in a consistent order and may not be called conditionally",
      "Call Hooks unconditionally at the top level of the component or custom Hook",
    );
    out.relabel("This Hook is called conditionally");
    return;
  }
  if (reason.startsWith("Hooks may not be referenced as normal values")) {
    // `hook_used_as_value`
    out.say(
      "Hooks may not be referenced as normal values; they must be called",
      "Call the Hook directly instead of passing or storing it as a value",
    );
    out.relabel("This Hook is used as a value");
    return;
  }
  if (reason.startsWith("Hooks must be the same function on every render")) {
    // `dynamic_hook`. A value called by name originates at the name's declaration, anything else where it's
    // written.
    out.say(
      "Hooks must be the same function on every render, but this value may change over time",
      "Call a statically known Hook instead of selecting a Hook dynamically",
    );
    out.relabel("This Hook may change between renders");
    const span = out.primarySpan();
    const origin = span !== null ? declarationOf(file, span) : null;
    out.also(origin, "This dynamic Hook value originates here");
    return;
  }
  if (reason.startsWith("Hooks must be called at the top level")) {
    // `hook_in_function_expression`
    out.message = { kind: CowKind.Borrowed, value: "Hooks must be called at the top level of a function component or custom Hook" } as Cow<
      string,
      string
    >;
    out.relabel("This Hook is called inside a nested function");
    const span = out.primarySpan();
    const nested = span !== null ? enclosingFunction(file, span) : null;
    out.also(nested !== null ? functionHead(nested) : null, "This is the nested function");
  }
}

/** `capitalized_call` */
function capitalizedCalls(file: File, finding: Pinned<Finding>, out: Pinned<Rendered>): void {
  const description = finding.description ?? "";
  const name = stripSuffixOfText(description, " may be a component") ?? description;
  out.message = { kind: CowKind.Borrowed, value: "Capitalized function called without JSX" } as Cow<string, string>;
  out.help = {
    kind: CowKind.Owned,
    value: `Render \`${name}\` with JSX if it is a component; otherwise rename it to start with a lowercase letter or allowlist it in the compiler configuration`,
  } as Cow<string, string>;
  out.note = {
    kind: CowKind.Owned,
    value: `\`${name}\` is treated as a component because it begins with an uppercase letter; React Compiler skipped optimizing this component or hook`,
  } as Cow<string, string>;
  out.relabel_2(`\`${name}\` may be a component`);
  const at = out.primarySpan();
  const callee =
    at !== null
      ? find(file, at, (node): Expr | null => {
          const expr = nodeAsExpr(node);
          if (expr === null) return null;
          return expr.callee();
        })
      : null;
  out.moveTo(callee !== null ? calledName(callee) : null);
}

/** `static_component_during_render` */
function staticComponents(file: File, out: Pinned<Rendered>): void {
  if (1 >= out.labels.length) return;
  const narrower = find(file, out.labels.room[1].span, (node: Node): Span | null => {
    if (node.kind === NodeKind.Func) {
      const func = node.value;
      return functionHead(func);
    }
    if (node.kind === NodeKind.Expr) {
      const callee = node.value.callee();
      if (callee === null) return null;
      return callee.span();
    }
    return null;
  });
  out.labels.room[1] = out.labels.room[1].withSpan(narrower ?? out.labels.room[1].span);
}

function useMemo(file: File, finding: Pinned<Finding>, out: Pinned<Rendered>): void {
  const reason = finding.reason;
  if (reason === "Expected the first argument to be an inline function expression") {
    // `expected_inline_memo_function`
    // `expected_simple_memo_dependencies`
    out.help = { kind: CowKind.Borrowed, value: "Pass an inline function expression as the first argument" } as Cow<string, string>;
    return;
  }
  if (reason === "Expected the dependency list to be an array of simple expressions (e.g. `x`, `x.y.z`, `x?.y?.z`)") {
    out.help = { kind: CowKind.Borrowed, value: "Use an array literal containing identifiers or property access expressions" } as Cow<
      string,
      string
    >;
    return;
  }
  if (reason === "useMemo() callbacks may not accept parameters") {
    // `use_memo_callback_parameters`
    const span = out.primarySpan();
    const param = span !== null ? parameterAt(file, span) : null;
    if (param !== null) {
      const span = parameterSpan(param);
      if (span !== null) {
        out.moveTo(span);
        return;
      }
      out.labels.length = 0;
      return;
    }
    return;
  }
  if (reason === "useMemo() callbacks may not be async or generator functions") {
    // `async_or_generator_use_memo`
    narrowToFunctionHead(file, out);
    return;
  }
  if (reason === "useMemo() callbacks may not reassign variables declared outside of the callback") {
    // `use_memo_reassigns_outer_variable`
    const span = out.primarySpan();
    const origin = span !== null ? declarationOf(file, span) : null;
    out.also(origin, "This variable is captured from outside the callback");
    return;
  }
  // `expected_memo_dependency_array`
  const hook = stripPrefixOfText(reason, "Expected the dependency list for ");
  const hook2 = hook !== null ? stripSuffixOfText(hook, " to be an array literal") : null;
  if (hook2 !== null) {
    out.help = { kind: CowKind.Owned, value: `Pass an array literal as the dependency list for ${hook2}` } as Cow<string, string>;
  }
}

function voidUseMemo(file: File, finding: Pinned<Finding>, out: Pinned<Rendered>): void {
  "use inline";
  // `use_memo_no_return`
  if (finding.reason === "useMemo() callbacks must return a value") narrowToFunctionHead(file, out);
}

function preserveManualMemo(file: File, out: Pinned<Rendered>): void {
  const span = out.primarySpan();
  const call = span !== null ? memoCallAt(file, span) : null;
  const text = out.text();
  if (text === "Could not preserve existing memoization") {
    // `preserve_memo_unmemoized`
    out.help = {
      kind: CowKind.Borrowed,
      value:
        "React Compiler could not prove that this useMemo/useCallback remains memoized. Fix related React Compiler errors inside the callback first. If manual memoization is not required for semantics, remove it; otherwise restructure the callback to avoid values that invalidate memoization",
    } as Cow<string, string>;
    out.relabel("Manual memoization is not preserved here");
    if (call === null) return;
    const callee = call.callee().span();
    out.moveTo(callee);
    const args = call.args().first(Expr);
    const callback = args !== null ? startOf(args.span(), 1) : null;
    if (callback !== null && (callback.end <= callee.start || callback.start >= callee.end)) {
      out.push_2(callback, "Manual memoization callback starts here");
      return;
    }
    return;
  }
  if (text === "Could not preserve existing manual memoization") {
    // `preserve_memo_inferred_dependencies`
    const dependencies = call !== null ? call.args().get(1, Expr) : null;
    if (dependencies !== null) {
      out.moveTo(dependencies.span());
      out.relabel("This dependency list does not match the dependencies inferred from the callback");
    }
    const inferred = call !== null ? inferredDependency(call, cowDeref2(out.help)) : null;
    out.also(inferred, "This dependency is inferred here");
  }
}

/**
 * The first place in a reactive scope of `call`'s callback where the compiler encounters the dependency named in
 * `help`. oxc keeps that in its `ReactiveScopeDependency`. For `a.b.c` it's the span of the `c`. For a plain variable
 * it's the whole `a.b.c` that's read from it there.
 *
 * Only the compiler knows where the scopes are. A `useCallback` callback is entirely in one scope, the function's. A
 * `useMemo` callback is part of the component: see `isInReactiveScope`.
 */
function inferredDependency(call: Call, help: string): Span | null {
  const index = indexOf(bytesNear(help), BEFORE);
  if (index === null) return null;
  const from = index + BEFORE.length;
  if (from > help.length) return null;
  const rest = bytesNear(help.slice(from, help.length));
  const restIndexOfCharUsize: usize | null = indexOfCharUsize(rest, ch("`"));
  if (restIndexOfCharUsize === null) return null;
  if (!(restIndexOfCharUsize <= rest.length)) return null;
  const dependency: Bytes = cut(rest, 0, restIndexOfCharUsize);
  // `a?.b` is printed as written.
  const left = split(dependency, letters("."));
  let found: Bytes | null = null;
  for (let it: Bytes | null = left.iteratorNext(); it !== null; it = left.iteratorNext()) {
    found = stripSuffix(it, "?") ?? it;
    break;
  }
  const variable: Bytes | null = found;
  if (variable === null) return null;
  const path = pinned(new Vec<Bytes>());
  for (let it: Bytes | null = left.iteratorNext(); it !== null; it = left.iteratorNext()) {
    path.push(stripSuffix(it, "?") ?? it);
  }
  const callback: Expr | null = call.args().first(Expr);
  if (callback === null) return null;
  const func: Func | null = callback.asFn();
  if (func === null) return null;
  const whole = callback.span();
  const name: Name | null = called(call);
  if (name === null) return null;
  const isSingleScope = name.is("useCallback");
  const symbol2: SemanticSymbol | null = nodeScope(callback.parent()).resolveBytes(variable);
  if (symbol2 === null) return null;
  const barren = Span.default();
  let first: Span | null = null;
  let barren2: Span = barren;
  const ofVariable: Lasting<u32[]> = referenceList(symbol2.file).ofVariable(symbol2.index);
  const list: Lasting<RawReference[]> = referenceList(symbol2.file).all.all();
  for (const item of ofVariable) {
    const reference = new Reference(symbol2.file, list[item]);
    if (!whole.contains(reference.span())) continue;
    const variable: Expr | null = reference.expr();
    const expr: [Expr, Span] | null = variable !== null ? readOf(variable, path.all()) : null;
    if (expr === null) continue;
    const [read, dependencySpan] = expr;
    if (isSingleScope) return dependencySpan;
    const ref = new Ref<Span>(barren2);
    const readIsInReactiveScope = isInReactiveScope(read, func, ref);
    barren2 = ref.value;
    if (readIsInReactiveScope) return dependencySpan;
    if (first === null) first = dependencySpan;
  }
  return first;
}

const BEFORE: Bytes = bytesOf("The inferred dependency was `");

/**
 * With the path `a`, `b`, returns the `variable.a.b` read from `variable` and the span of the `b`. With an empty path,
 * returns the longest member chain read from `variable` and its span.
 */
function readOf(variable: Expr, path: Lasting<Bytes[]>): [Expr, Span] | null {
  let read = variable;
  let propertySpan: Span | null = null;
  for (const name of path) {
    const member = enclosingMember(read);
    if (member === null) return null;
    read = member;
    const named = propertyNamed(read, name);
    if (named === null) return null;
    propertySpan = named;
  }
  if (propertySpan !== null) return [read, propertySpan];
  for (;;) {
    const member = enclosingMember(read);
    if (member === null) break;
    read = member;
  }
  return [read, read.span()];
}

/**
 * True if `read` is in a reactive scope of a `useMemo` callback, as far as the syntax can tell: it's part of an
 * expression that creates an object, or part of a `?:`, `&&`, `||` or `??` that contains one. The test in
 * `if (!a?.b) return` isn't.
 *
 * `barren` caches the last `?:`, `&&`, `||` or `??` that doesn't create an object anywhere inside.
 */
function isInReactiveScope(read: Expr, callback: Func, barren: Ref<Span>): boolean {
  if (barren.value.contains(read.span())) return false;
  let outermost: Expr | null = null;
  const iterator = pinned(nodeAncestors({ kind: NodeKind.Expr, value: read }));
  for (let node = iterator.next(); node !== null; node = iterator.next()) {
    if (node.kind === NodeKind.Func) {
      const func = node.value;
      if (func.eq(callback)) break;
    }
    if (createsObject(node)) return true;
    if (node.kind === NodeKind.Expr) {
      const e = node.value;
      const kind = e.kind();
      if (
        kind.kind === ExprKindTag.Cond ||
        (kind.kind === ExprKindTag.Binary && (kind.op === BinOp.And || kind.op === BinOp.Or || kind.op === BinOp.Nullish))
      )
        outermost = e;
    }
  }
  if (outermost === null) return false;
  const rest = pinned(vecOf<Node>([{ kind: NodeKind.Expr, value: outermost }]));
  while (rest.length > 0) {
    const node = rest.pop();
    if (createsObject(node)) return true;
    nodeForEachChild(node, child => {
      rest.push(child);
    });
  }
  barren.value = outermost.span();
  return false;
}

function createsObject(node: Node): boolean {
  if (node.kind === NodeKind.Func || node.kind === NodeKind.Class) return true;
  if (node.kind === NodeKind.Expr) {
    switch (node.value.tag()) {
      case ExprTag.Call:
      case ExprTag.New:
      case ExprTag.Array:
      case ExprTag.Object:
      case ExprTag.Jsx:
      case ExprTag.TaggedTemplate:
      case ExprTag.Regex:
        return true;
      default:
        return false;
    }
  } else {
    return false;
  }
}

/**
 * The label that oxc's `validateDependencies` adds to `exhaustiveDependencies`. The list's span is the range that
 * the compiler suggests replacing.
 */
function exhaustiveDependencies(finding: Pinned<Finding>, out: Pinned<Rendered>): void {
  const reason = finding.reason;
  if (
    (reason === "Found missing memoization dependencies" || reason === "Found missing effect dependencies") &&
    finding.suggestions.length > 0
  ) {
    const suggestion = finding.suggestions.room[0];
    out.labels.insert(
      0,
      new Label(suggestion.range, { kind: CowKind.Borrowed, value: "This dependency list is missing values used by the callback" }),
    );
  }
}

function immutability(file: File, finding: Pinned<Finding>, out: Pinned<Rendered>): void {
  const reason = finding.reason;
  if (reason === "This value cannot be modified") {
    // `immutable_value`. A value without a name is a temporary, which originates where it's modified.
    if (
      cowDeref2<string>(out.help) === "Modifying component props or hook arguments is not allowed. Consider using a local variable instead"
    ) {
      out.help = {
        kind: CowKind.Borrowed,
        value:
          "Do not mutate component props or hook arguments. If the value should change, update it where it is owned and pass an update callback, or use local state",
      } as Cow<string, string>;
    }
    const variable = stripSuffixOfText(out.text(), " cannot be modified");
    if (variable !== null && variable.startsWith(utf8Of(ch("`")))) {
      const text = `${variable} originates here`;
      const span: Span | null = out.primarySpan();
      const origin: Span | null = span !== null ? declarationNamed(file, span, variable) : null;
      out.also_2(origin, text);
      return;
    }
    return;
  }
  if (reason === "Cannot access variable before it is declared") {
    // `variable_accessed_before_declaration`, which isn't passed the variable's declaration.
    const description = finding.description ?? "";
    const index: usize | null = indexOf(bytesNear(description), letters(" is accessed before it is declared"));
    const x: string | null =
      index !== null
        ? 0 <= index && isCharBoundary(description, 0) && isCharBoundary(description, index)
          ? description.slice(0, index)
          : null
        : null;
    const variable = x !== null && x.startsWith(utf8Of(ch("`"))) ? x : null;
    out.message = { kind: CowKind.Borrowed, value: "Cannot access variable while it is being initialized" } as Cow<string, string>;
    out.help = {
      kind: CowKind.Owned,
      value: `${variable ?? "This variable"} is read while its declaration is still being initialized. Move the access after initialization. For a recursive callback, use a named function expression or restructure the callback so it does not capture itself during initialization`,
    } as Cow<string, string>;
    out.labels.retain(label => cowDeref2<string>(label.text).endsWith(" accessed before it is declared"));
    out.relabel_2(`${variable ?? "variable"} is read during its own initialization`);
    return;
  }
  if (reason === "Cannot reassign variable after render completes") {
    // `reassigned_after_render`
    const variable = stripPrefixOfText(out.text(), "Cannot reassign ");
    const variable2 = variable !== null ? stripSuffixOfText(variable, " after render completes") : null;
    declaredHere(file, variable2, out);
    return;
  }
  if (reason === "Cannot reassign variable in async function") {
    // `reassigned_in_async_function`
    declaredHere(file, stripPrefixOfText(out.text(), "Cannot reassign "), out);
    return;
  }
  if (reason === "Cannot modify local variables after render completes") knownMutableFunction(file, out);
}

function declaredHere(file: File, variable: string | null, out: Pinned<Rendered>): void {
  "use alone";
  "use among threads";
  if (variable !== null) {
    const span = out.primarySpan();
    const declaration = span !== null ? declarationNamed(file, span, variable) : null;
    out.also_2(declaration, `${variable} is declared here`);
  }
}

/**
 * `knownMutableFunction`. The modified value comes first. A function is dropped if its label would contain that
 * span.
 */
function knownMutableFunction(file: File, out: Pinned<Rendered>): void {
  const all = out.labels.taken().all();
  const yes = pinned(new Vec<Label>());
  const no = pinned(new Vec<Label>());
  for (const item of all) {
    if (cowDeref2<string>(item.text).startsWith("This modifies ")) yes.push(item);
    else no.push(item);
  }
  out.labels.become(yes);
  const modified = out.primarySpan();
  for (const function_ of no.all()) {
    let function2 = function_;
    const func = functionOfValue(file, function2.span);
    if (func !== null) {
      const next = functionHead(func);
      function2 = function2.withSpan(next);
    }
    if (modified === null || !function2.span.contains(modified)) out.labels.push(function2);
  }
}

/** `global_reassignment` */
function globals(out: Pinned<Rendered>): void {
  const variable = stripSuffixOfText(out.text(), " cannot be reassigned");
  if (variable !== null) {
    out.help = {
      kind: CowKind.Owned,
      value: `Variable ${variable} is declared outside of the component/hook. Reassigning this value during render is a side effect which can cause unpredictable behavior. If this variable is used in rendering, use useState instead. Otherwise, update it in an effect`,
    } as Cow<string, string>;
  }
}

/** `ref_access` and its callers. */
function refs(file: File, out: Pinned<Rendered>): void {
  out.help = {
    kind: CowKind.Borrowed,
    value:
      "React refs are values that are not needed for rendering. Refs should only be accessed outside of render, such as in event handlers or effects. Accessing a ref value (the `current` property) during render can cause your component not to update as expected",
  } as Cow<string, string>;
  const text = out.text();
  if (text === "Cannot update ref during render") {
    refUpdate(file, out);
    return;
  }
  if (text === "This function accesses a ref value") {
    // `functionAccessesRef`. The compiler reports the location of the function's first error:
    // `RefFnType.ref_access_span`.
    const primarySpan = out.primarySpan();
    if (1 < out.labels.length) {
      if (cowDeref2<string>(out.labels.room[1].text) === "The ref is updated here") {
        const part = updatedPart(file, out.labels.room[1].span);
        out.labels.room[1] = out.labels.room[1].withSpan(part !== null ? part[0] : out.labels.room[1].span);
      }
      out.labels.room[1] = out.labels.room[1].withText({ kind: CowKind.Borrowed, value: "The ref is accessed here" });
      if (primarySpan !== null && primarySpan.equals(out.labels.room[1].span)) out.labels.truncate(1);
    }
  }
}

/** The part of the assignment target `whole` that `refUpdate` marks, and the ref's span. */
function updatedPart(file: File, whole: Span): [Span, Span] | null {
  const span = find(file, whole, (node): Span | null => {
    const expr = nodeAsExpr(node);
    if (expr === null) return null;
    const exprObject = expr.object();
    if (exprObject === null) return null;
    return exprObject.span();
  });
  if (span === null) return null;
  return [whole.start === span.start && span.end < whole.end ? Span.new(span.end, whole.end) : whole, span];
}

function refUpdate(file: File, out: Pinned<Rendered>): void {
  out.relabel("Cannot update ref value during render");
  const whole = out.primarySpan();
  if (whole === null) return;
  const part = updatedPart(file, whole);
  if (part === null) return;
  const [value, object] = part;
  out.moveTo(value);
  if (object.end <= value.start || object.start >= value.end) out.push_2(object, "This value is a ref");
}

/**
 * `setStateInEffect`. Only the compiler knows which effect it is, unless the call is written in the effect's
 * callback.
 */
function setStateInEffect(file: File, out: Pinned<Rendered>): void {
  out.help = {
    kind: CowKind.Borrowed,
    value:
      "Effects should synchronize React with external systems. Calling setState synchronously inside an effect starts another render and is usually unnecessary. Derive the value during render, initialize state directly, or update it from the event that caused the change. Use an effect only when synchronizing with an external system.",
  } as Cow<string, string>;
  const span = out.primarySpan();
  const effect = span !== null ? enclosingEffect(file, span) : null;
  out.also(effect !== null ? effect.callee().span() : null, "This is the containing effect");
}

/**
 * `derived_state_in_effect_from_dependencies`. The compiler only reports it if the callback and the dependencies are
 * written inline in the call and each dependency is a variable.
 */
function derivedStateInEffect(file: File, out: Pinned<Rendered>): void {
  out.message = {
    kind: CowKind.Borrowed,
    value: "Values derived from props and state should be calculated during render, not in an effect",
  } as Cow<string, string>;
  out.relabel("This state update stores a value that can be calculated during render");
  const span = out.primarySpan();
  const effect = span !== null ? enclosingEffect(file, span) : null;
  let dependencies: List<Expr> | null;
  if (effect !== null) {
    const f = (call: Call): List<Expr> | null => {
      const args = call.args().get(1, Expr);
      if (args === null) return null;
      const kind = args.kind();
      if (kind.kind === ExprKindTag.Array) return kind.value;
      return null;
    };
    dependencies = f(effect);
  } else {
    dependencies = null;
  }
  const total = dependencies !== null ? dependencies.getLen(Expr) : 0;
  const seen = pinned(HashSet.default2<Name, typeof OfNameName>(OfNameName));
  let names: string = "";
  const all: Lasting<List<Expr>[]> = dependencies !== null ? [dependencies] : [];
  let count = 0;
  for (const part of all) {
    for (const dependency of part.each(Expr)) {
      const i = count++;
      // Writing to a `String` can't fail.
      const name = dependency.asIdent();
      if (name !== null && seen.insert(name)) {
        const separator = names === "" ? "" : "`, `";
        names = names + `${separator}${displayed(name)}`;
      }
      const text =
        i === 0 && total === 1
          ? "This reactive value contributes to the derived state"
          : i === 0
            ? "These reactive values contribute to the derived state"
            : "";
      out.push_2(dependency.span(), text);
    }
  }
  const x = seen.all.length;
  const values =
    x === 0 ? "the effect's reactive dependencies" : x === 1 ? `the reactive value \`${names}\`` : `the reactive values \`${names}\``;
  out.help = {
    kind: CowKind.Owned,
    value: `This effect derives state from ${values}, causing an extra render and potentially showing a stale value. Calculate the derived value during render, then remove the redundant state and effect.`,
  } as Cow<string, string>;
}

function jsxInTry(file: File, out: Pinned<Rendered>): void {
  out.help = {
    kind: CowKind.Borrowed,
    value:
      "React does not immediately render components when JSX is constructed, so rendering errors will not be caught by the try/catch. Wrap the component in an error boundary instead",
  } as Cow<string, string>;
  const at = out.primarySpan();
  const name =
    at !== null
      ? find(file, at, (node): Span | null => {
          const expr = nodeAsExpr(node);
          if (expr === null) return null;
          const kind = expr.kind();
          if (kind.kind === ExprKindTag.Jsx) {
            const jsx = kind.value;
            const tag = jsx.tag();
            return tag !== null ? tag.span() : jsx.openingSpan();
          }
          return null;
        })
      : null;
  out.moveTo(name);
}

/** `impure_function` */
function purity(finding: Pinned<Finding>, out: Pinned<Rendered>): void {
  const description = finding.description ?? "";
  const start = indexOf(bytesNear(description), letters("Calling an impure function can produce"));
  if (start !== null && 0 <= start && isCharBoundary(description, 0) && isCharBoundary(description, start)) {
    const prefix = description.slice(0, start);
    out.help = {
      kind: CowKind.Owned,
      value: `${prefix}Calling an impure function can produce unstable results that update unpredictably when the component re-renders`,
    } as Cow<string, string>;
  }
}

function setStateInRender(finding: Pinned<Finding>, out: Pinned<Rendered>): void {
  const description = finding.description ?? "";
  const reason = finding.reason;
  if (reason === "Calling setState from useMemo may trigger an infinite loop") {
    // `set_state_in_use_memo`
    // `setStateInRender`. `set_state_in_render_with_keyed_state` keeps the compiler's text.
    out.help = {
      kind: CowKind.Borrowed,
      value:
        "Each time the memo callback is evaluated it will change state. This can cause a memoization dependency to change, running the memo function again and causing an infinite loop. Instead of setting state in useMemo(), prefer deriving the value during render",
    } as Cow<string, string>;
    return;
  }
  if (reason === "Cannot call setState during render" && !contains(bytesNear(description), letters("useKeyedState"))) {
    out.help = {
      kind: CowKind.Borrowed,
      value:
        "Calling setState during render may trigger an infinite loop.\n* To reset state when other state/props change, store the previous value in state and update conditionally.\n* To derive data from other state/props, compute the derived data during render without using state",
    } as Cow<string, string>;
  }
}

/** The tree given to the compiler has `useVirtualizer` in place of `useWindowVirtualizer`. */
function incompatibleLibrary(file: File, out: Pinned<Rendered>): void {
  const span = out.primarySpan();
  if (span !== null && isText(slice(file, span), "useWindowVirtualizer")) {
    const rest = stripPrefixOfText(out.text(), "TanStack Virtual's `useVirtualizer()`");
    if (rest !== null) {
      const text = `TanStack Virtual's \`useWindowVirtualizer()\`${rest}`;
      out.relabel_2(text);
    }
  }
}

function invariant(finding: Pinned<Finding>, out: Pinned<Rendered>): void {
  // `empty_goto`, which is never passed a span.
  if (finding.reason === "Unexpected empty block with `goto` terminal") out.labels.length = 0;
  // `invariant_build_hir_lower_assignment_could_not_find_binding_declaration`
  if (
    finding.reason === "(BuildHIR::lowerAssignment) Could not find binding for declaration." ||
    finding.reason === "[PruneHoistedContexts] Unexpected hoisted function"
  ) {
    out.relabel("");
  }
}

function todo(file: File, finding: Pinned<Finding>, out: Pinned<Rendered>): void {
  const reason = finding.reason;
  const primarySpan = out.primarySpan();
  if (reason === "(BuildHIR::lowerStatement) Handle TryStatement without a catch clause") {
    // `todo_build_hir_lower_statement_handle_try_statement_without_catch_clause`
    out.say(
      "`try`/`finally` without `catch` is not supported by React Compiler",
      "React Compiler cannot analyze this control flow. Refactor the cleanup to avoid `finally`, or suppress this warning if this function should remain uncompiled",
    );
    out.relabel("Unsupported `try` starts here");
    out.moveTo(primarySpan !== null ? startOf(primarySpan, 3) : null);
    const finally_ =
      primarySpan !== null
        ? find(file, primarySpan, (node: Node): Span | null => {
            const stmt = nodeAsStmt(node);
            if (stmt === null) return null;
            const kind = stmt.kind();
            if (kind.kind === StmtKindTag.Try && kind.finalizer !== null) {
              const block = kind.block;
              const finalizer = kind.finalizer;
              return block.span().between(finalizer.span());
            }
            return null;
          })
        : null;
    out.also(finally_, "This `finally` clause requires unsupported control flow");
    return;
  }
  if (reason === "(BuildHIR::lowerStatement) Handle TryStatement with a finalizer ('finally') clause") {
    out.moveTo(
      primarySpan !== null
        ? find(file, primarySpan, (node: Node): Span | null => {
            const stmt = nodeAsStmt(node);
            if (stmt === null) return null;
            const kind = stmt.kind();
            if (kind.kind === StmtKindTag.Try && kind.handler !== null && kind.finalizer !== null) {
              const handler = kind.handler;
              const finalizer = kind.finalizer;
              return handler.span().between(finalizer.span());
            }
            return null;
          })
        : null,
    );
    return;
  }
  if (reason === "(BuildHIR::lowerStatement) Handle for-await loops") {
    out.moveTo(
      primarySpan !== null
        ? find(file, primarySpan, (node: Node): Span | null => {
            const stmt = nodeAsStmt(node);
            if (stmt === null) return null;
            const kind = stmt.kind();
            if (kind.kind === StmtKindTag.ForOf) {
              const left = kind.left;
              return Span.before(primarySpan.start, left.span());
            }
            return null;
          })
        : null,
    );
    return;
  }
  if (reason === "(BuildHIR::lowerExpression) Handle ClassExpression expressions") {
    let span: Span | null;
    if (primarySpan !== null) {
      const name = find(file, primarySpan, (node: Node): Ident | null => {
        const expr = nodeAsExpr(node);
        if (expr === null) return null;
        const exprClass = expr.asClass();
        if (exprClass === null) return null;
        return exprClass.getName();
      });
      span = name !== null ? Span.new(primarySpan.start, name.span().end) : startOf(primarySpan, 5);
    } else {
      span = null;
    }
    out.moveTo(span);
    return;
  }
  if (reason === "(BuildHIR::lowerAssignment) Handle computed properties in ObjectPattern") {
    // The compiler marks the key here, oxc the whole property.
    out.moveTo(primarySpan !== null ? enclosingProperty(file, primarySpan) : null);
    return;
  }
  const f = (prefix: string, suffix: string): string | null => {
    const rest = stripPrefixOfText(reason, prefix);
    if (rest === null) return null;
    return stripSuffixOfText(rest, suffix);
  };
  const kind = f("(BuildHIR::lowerExpression) Handle ", " functions in ObjectExpression");
  if (kind !== null) {
    // `unsupported_object_method`
    out.relabel_2(`Unsupported ${kind} function`);
    out.moveTo(primarySpan !== null ? startOf(primarySpan, kind.length >>> 0) : null);
    return;
  }
  const f2 = (prefix: string, suffix: string): string | null => {
    const rest = stripPrefixOfText(reason, prefix);
    if (rest === null) return null;
    return stripSuffixOfText(rest, suffix);
  };
  const kind2 = f2("(BuildHIR::lowerAssignment) Handle ", " rest element in ObjectPattern");
  if (kind2 !== null) {
    // `unsupported_object_pattern_rest`
    out.relabel_2(`Unsupported ${kind2} rest element`);
    return;
  }
  const f3 = (prefix: string, suffix: string): string | null => {
    const rest = stripPrefixOfText(reason, prefix);
    if (rest === null) return null;
    return stripSuffixOfText(rest, suffix);
  };
  const kind3 = f3("(BuildHIR::node.lowerReorderableExpression) Expression type `", "` cannot be safely reordered");
  if (kind3 !== null) {
    // `unsafe_reorderable_expression`
    out.relabel_2(`\`${kind3}\` cannot be safely reordered`);
    const func = primarySpan !== null ? functionAt(file, primarySpan) : null;
    out.moveTo(func !== null ? diagnosticSpan(func) : null);
    return;
  }
  if (reason === "Support functions with unreachable code that may contain hoisted declarations") {
    const func = primarySpan !== null ? functionAt(file, primarySpan) : null;
    out.moveTo(func !== null ? diagnosticSpan(func) : null);
    return;
  }
  if (reason === "(BuildHIR::lowerExpression) Support UpdateExpression where argument is a global") {
    // oxc treats a variable of a function that encloses the compiled one as captured.
    const variable =
      primarySpan !== null
        ? find(file, primarySpan, (node: Node): SemanticSymbol | null => {
            const expr = nodeAsExpr(node);
            if (expr === null) return null;
            const kind = expr.kind();
            if (kind.kind === ExprKindTag.Unary) return kind.operand.symbol();
            return null;
          })
        : null;
    if (variable !== null && nodeAsFunc(variable.scope().variableScope().node()) !== null) {
      out.message = {
        kind: CowKind.Borrowed,
        value: "(BuildHIR::lowerExpression) Handle UpdateExpression to variables captured within lambdas.",
      } as Cow<string, string>;
      return;
    }
    return;
  }
  if (reason === LOCAL_FBT) {
    // `local_fbt_variable`, which is passed the variable's declaration.
    out.relabel("Local variables named `fbt` are not supported");
    out.moveTo(primarySpan !== null ? declarationOf(file, primarySpan) : null);
    return;
  }
  if (reason === "[hoisting] EnterSSA: Expected identifier to be defined before being used") {
    // `undefined_ssa_identifier`
    const description = finding.description ?? "";
    const name = stripPrefixOfText(description, "Identifier ");
    const name2 = name !== null ? stripSuffixOfText(name, " is undefined") : null;
    if (name2 !== null) {
      out.relabel_2(`\`${name2}\` is used before it is defined`);
    }
  }
}

function syntax(file: File, finding: Pinned<Finding>, out: Pinned<Rendered>): void {
  const reason = finding.reason;
  if (reason === "Cannot reassign a `const` variable") {
    // `const_reassignment`
    const description = finding.description ?? "";
    const name = stripSuffixOfText(description, " is declared as const");
    if (name === null) return;
    out.relabel_2(`Cannot reassign ${name}`);
    const span = out.primarySpan();
    const declaration = span !== null ? declarationNamed(file, span, name) : null;
    if (declaration !== null) {
      out.push_3(declaration, `${name} is declared here`);
      return;
    }
    return;
  }
  if (reason === "Expected JSXNamespacedName to have no colons in the namespace or name") {
    // `invalid_jsx_namespace`
    out.relabel("JSX namespace names cannot contain additional colons");
  }
}

function unsupportedSyntax(finding: Pinned<Finding>, out: Pinned<Rendered>): void {
  const reason = finding.reason;
  if (reason === "The 'eval' function is not supported") {
    // `unsupported_eval`
    out.relabel("`eval` cannot be analyzed by React Compiler");
    return;
  }
  if (reason === "JavaScript 'with' syntax is not supported") {
    // `unsupported_with_statement`
    out.relabel("`with` cannot be analyzed by React Compiler");
    return;
  }
  if (reason === "Inline `class` declarations are not supported") {
    // `unsupported_inline_class`
    out.relabel("Move this class outside the component or hook");
  }
}

/** `suppression`. The compiler's text becomes the note. */
function suppression(finding: Pinned<Finding>, out: Pinned<Rendered>): void {
  out.say("React rule suppression prevents optimization", defaultHelp(ErrorCategory.Suppression));
  const description = finding.description;
  out.note = { kind: CowKind.Owned, value: description !== null ? `${finding.reason}. ${description}` : finding.reason } as Cow<
    string,
    string
  >;
}

// From src/lint/react_compiler/oxlint.rs:
// [`render`] first applies the rules that hold for every diagnostic, which are oxc's `diagnostic()`,
// `with_fallback_label()` and `run_react_compiler_rule()`. Then come the exceptions, one function per category, which
// recognize a diagnostic by its reason. Each is marked with the name of oxc's function. What oxc reads from its HIR is
// derived from the syntax and the scopes here. [`render_all`] drops the repeats of diagnostics that oxc reports only
// once.
