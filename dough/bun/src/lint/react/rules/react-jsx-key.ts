"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, isSame, isText } from "../../../../rust/bytes.ts";
import { unreachable } from "../../../../rust/core.ts";
import { shownFloat64 } from "../../../../rust/formatting.ts";
import { allFrom } from "../../../../rust/lists.ts";
import { type Aim, Ptr, aim, aimed } from "../../../../rust/pointers.ts";
import { saturatingMulUsize } from "../../../../rust/rare.ts";
import { Pulled, Vec, partitionPoint, pinned } from "../../../../rust/vec.ts";
import { letters, u64 } from "dough";
import { sortSliceUnstable2 } from "../../../collections/index-sort.ts";
import { OfAstNodeNodeAndU8, OfBytes4 } from "../../../common/manuals.ts";
import { FnBodyKind, type Func, ImportSpec, type Key, Prop } from "../../ast/decl.ts";
import { type Call, Expr, ExprKindTag, type Jsx } from "../../ast/expr.ts";
import { type Iter, slice } from "../../ast/index.ts";
import { type Ident, type Name, OfNameName } from "../../ast/name.ts";
import { nodeAsExpr, nodeEq, nodeFile } from "../../ast/node.ts";
import { Stmt, StmtKindTag, StmtTag } from "../../ast/stmt.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { objectBoolOr, optionsGet, optionsObject } from "../../options.ts";
import {
  asFunction,
  asMemberExpression,
  asObjectProperty,
  calleeName,
  getInnerExpression,
  staticPropertyInfo,
  staticPropertyName,
} from "../../oxlint/ast-util.ts";
import { AttributeValueKind, asJsxElement, getPropValue, hasJsxPropIgnoreCase } from "../jsx.ts";
import { AncestorWalk, isJsx } from "../react.ts";
import { KEY_BIT } from "./tables.ts";
import { isMemberCalled } from "../util-is-create-element.ts";
import { getFragmentFromContext, getFromContext } from "../util-pragma.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import { type File, groupedExpr } from "../../runner.ts";
import { type Declaration, SemanticSymbol, declarationNode, newDeclaration, topLevelScope, variables } from "../../semantic/index.ts";
import { mentionsBit } from "../../source.ts";
import type { Span } from "../../span.ts";
import { TO_ARRAY_BIT } from "../../tables.ts";
import { AncestorMemo } from "../../utils/ancestor-memo.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import { type ControlFlow, ControlFlowKind } from "../../../model/core/ops/control-flow.ts";
import "../../../model/rustc-hash.ts";
import { HashMap } from "../../../model/std/collections/hash/map.ts";
import { HashSet } from "../../../model/std/collections/hash/set.ts";
import type { Decl } from "../../../sema/bind/index.ts";
import { BinOp, ExprTag, PropKind } from "../../../sema/hir.ts";
import { type Json, jsonAsObject } from "../../../sema/json.ts";

class ToImportsOfState extends Ptr<Imports | null> {
  constructor(private readonly it: Pinned<State>) {
    super();
  }

  get(): Imports | null {
    return this.it.imports;
  }

  set(x: Imports | null): void {
    this.it.imports = x;
  }
}

export function optionInsideArrayOrIteratorDefault(): InsideArrayOrIterator | null {
  return null;
}

/** Disallow missing `key` props in iterators/collection literals */
export class JsxKey implements Value {
  constructor(
    readonly eslint: Checks,
    readonly oxlint: Checks,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.React, "jsx-key", Kind.None).recommended();
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Jsx, ExprTag.Array]);
  }

  static new(options: Lasting<Json[]>): JsxKey {
    const json = optionsGet(options, 0);
    const hasOptionsObject = json !== null && jsonAsObject(json) !== null;
    const options2 = optionsObject(options, 0);
    // oxlint turns every check off if there are no options. In an options object, a missing key is on.
    return new JsxKey(
      new Checks(
        /* keyMustBeforeSpread */ objectBoolOr(options2, "checkKeyMustBeforeSpread", false),
        /* warnOnDuplicates */ objectBoolOr(options2, "warnOnDuplicates", false),
        /* fragmentShorthand */ objectBoolOr(options2, "checkFragmentShorthand", false),
        /* arraysOutsideJsx */ objectBoolOr(options2, "checkArraysOutsideJSX", true),
      ),
      new Checks(
        /* keyMustBeforeSpread */ objectBoolOr(options2, "checkKeyMustBeforeSpread", hasOptionsObject),
        /* warnOnDuplicates */ objectBoolOr(options2, "warnOnDuplicates", hasOptionsObject),
        /* fragmentShorthand */ objectBoolOr(options2, "checkFragmentShorthand", hasOptionsObject),
        /* arraysOutsideJsx */ objectBoolOr(options2, "checkArraysOutsideJSX", true),
      ),
    );
  }

  narrow(file: File): On {
    let on: Pinned<On> = On.new().withExprs([ExprTag.Jsx]);
    if (this.checks(file).warnOnDuplicates && mentionsBit(file, KEY_BIT)) on = on.withExprs([ExprTag.Array]);
    return on.copy();
  }

  start(file: File): Pinned<State> | null {
    const isOxlint = file.language.isOxlint;
    if ((isOxlint && !isJsx(file)) || !file.hasExprs([ExprTag.Jsx])) return null;
    const checks = this.checks(file);
    const mentionsKey = mentionsBit(file, KEY_BIT);
    const mentionsToArray = mentionsBit(file, TO_ARRAY_BIT);
    return new State(
      /* inArrayOrIter */ AncestorWalk.default(() =>
        HashMap.default2<[Node, u8], InsideArrayOrIterator | null, typeof OfAstNodeNodeAndU8>(OfAstNodeNodeAndU8),
      ),
      /* withinChildrenToArray */ AncestorMemo.default(),
      /* imports */ null,
      /* childrenToArrayChanges */ null,
      /* pragma */ null,
      checks,
      isOxlint,
      mentionsKey,
      mentionsToArray,
    );
  }

  onExpr(e: Expr, cx: Pinned<Cx<JsxKey, Pinned<State>>>): void {
    const tag = e.tag();
    if (tag === ExprTag.Jsx) {
      checkElementOrFragment(e, cx);
      return;
    }
    if (tag === ExprTag.Array) {
      const isOxlint = cx.state.isOxlint;
      const kind = e.kind();
      if (kind.kind === ExprKindTag.Array) {
        const elements = kind.value;
        if (isOxlint || !cx.state.isWithinChildrenToArray(cx.base.file, e.span())) {
          // In oxlint's AST a parenthesized element isn't an element.
          const iterator: Pinned<Iter<Expr>> = elements.iter();
          checkDuplicateKeys(
            new Pulled<Expr>(
              [],
              (function* (): Generator<Expr> {
                for (let next: Expr | null = iterator.next(Expr); next !== null; next = iterator.next(Expr)) {
                  if (!(!isOxlint || !next.isParenthesized())) continue;
                  yield next;
                }
              })(),
            ),
            cx,
          );
        }
      }
    }
  }

  checks(file: File): Checks {
    "use inline";
    if (file.language.isOxlint) return this.oxlint;
    return this.eslint;
  }
}

class Checks implements Value {
  constructor(
    readonly keyMustBeforeSpread: boolean,
    readonly warnOnDuplicates: boolean,
    readonly fragmentShorthand: boolean,
    /**
     * `checkArraysOutsideJSX`, which only `bun lint` has. If false, an array literal only counts where React renders
     * it as a list.
     */
    readonly arraysOutsideJsx: boolean,
  ) {}
}

const MISSING_ITER_KEY: Message = Message.new("missingIterKey", 'Missing "key" prop for element in iterator');

const MISSING_ITER_KEY_USE_PRAG: Message = Message.new(
  "missingIterKeyUsePrag",
  'Missing "key" prop for element in iterator. Shorthand fragment syntax does not support providing keys. Use {{reactPrag}}.{{fragPrag}} instead',
);

const MISSING_ARRAY_KEY: Message = Message.new("missingArrayKey", 'Missing "key" prop for element in array');

const MISSING_ARRAY_KEY_USE_PRAG: Message = Message.new(
  "missingArrayKeyUsePrag",
  'Missing "key" prop for element in array. Shorthand fragment syntax does not support providing keys. Use {{reactPrag}}.{{fragPrag}} instead',
);

const KEY_BEFORE_SPREAD: Message = Message.new(
  "keyBeforeSpread",
  "`key` prop must be placed before any `{...spread}, to avoid conflicting with React\xe2\x80\x99s new JSX transform: https://reactjs.org/blog/2020/09/22/introducing-the-new-jsx-transform.html`",
);

const NON_UNIQUE_KEYS: Message = Message.new("nonUniqueKeys", "`key` prop must be unique");

const MISSING_KEY_PROP_FOR_ELEMENT_IN_ARRAY: Message = Message.new("", 'Missing "key" prop for element in array.');

const MISSING_KEY_PROP_FOR_ELEMENT_IN_ITERATOR: Message = Message.new("", 'Missing "key" prop for element in iterator.');

const KEY_PROP_MUST_BE_PLACED_BEFORE_SPREAD: Message = Message.new("", '"key" prop must be placed before any `{...spread}`');

const DUPLICATE_KEY_PROP: Message = Message.new("", "Duplicate key '{{key_value}}' found in JSX elements");

export const enum InsideArrayOrIteratorKind {
  Array,
  /** The span of the method name. For ESLint, the span of the call. */
  Iterator,
}
export type InsideArrayOrIterator =
  | { readonly kind: InsideArrayOrIteratorKind.Array; readonly value: Span }
  | { readonly kind: InsideArrayOrIteratorKind.Iterator; readonly value: Span };

const OUTSIDE_CONTAINING_FUNCTION: u8 = 1 << 0;

const EXPLICIT_RETURN: u8 = 1 << 1;

/** States of the upward walk for ESLint. `ELEMENT` is the element itself. */
const ELEMENT: u8 = 0;

/** At the `?:`, `&&`, `||` or `??` that evaluates to it. */
const BRANCH: u8 = 1;

/** At the `return` of it, or at an `if` around that. */
const RETURNED: u8 = 2;

/** At a block around that, which has to be a branch of an `if`. */
const BLOCK: u8 = 3;

/** At the function (`FUNCTION`), then at the function expression (`ARGUMENT`). */
const FUNCTION: u8 = 4;

const ARGUMENT: u8 = 5;

export class State implements Value {
  constructor(
    readonly inArrayOrIter: Inline<
      Pinned<AncestorWalk<u8, InsideArrayOrIterator | null, typeof OfAstNodeNodeAndU8, Vec<InsideArrayOrIterator | null>>>
    >,
    readonly withinChildrenToArray: Inline<Pinned<AncestorMemo<true>>>,
    public imports: Imports | null,
    /**
     * The sorted points where upstream's `isWithinChildrenToArray` changes: `2 * start + 1` where a call sets it, `2 *
     * end` where a call resets it.
     */
    public childrenToArrayChanges: Pinned<Vec<u64>> | null,
    public pragma: Bytes | null,
    readonly checks: Checks,
    readonly isOxlint: boolean,
    /** True if the file mentions `key`, `toArray`. */
    readonly mentionsKey: boolean,
    readonly mentionsToArray: boolean,
  ) {}

  moved(): State {
    return new State(
      this.inArrayOrIter.moved(),
      this.withinChildrenToArray.moved(),
      this.imports,
      this.childrenToArrayChanges,
      this.pragma,
      this.checks,
      this.isOxlint,
      this.mentionsKey,
      this.mentionsToArray,
    );
  }

  withPragma(this: Pinned<State>, file: File): Bytes {
    "use inline";
    return (this.pragma ??= getFromContext(file));
  }

  /** `childrenToArraySelector` */
  matchesChildrenToArraySelector(this: Pinned<State>, call: Expr): boolean {
    const callee = call.callee();
    const expr = callee !== null && isMemberCalled(callee, "toArray") ? callee : null;
    const object = expr !== null ? expr.object() : null;
    if (object === null) return false;
    // esquery sees a missing name as `undefined`.
    if (object.isIdent("Children")) return true;
    if (!isMemberCalled(object, "Children")) return false;
    const object2 = object.object();
    if (object2 !== null) {
      const ident = object2.asIdent();
      const all = ident !== null ? ident.bytes() : letters("undefined");
      return isSame(all, this.withPragma(call.file));
    }
    return false;
  }

  /**
   * Upstream's `isWithinChildrenToArray` at the moment ESLint enters `node`. It's set on entering such a call and
   * reset on leaving one, even a nested one.
   */
  isWithinChildrenToArray(this: Pinned<State>, file: File, node: Span): boolean {
    if (this.childrenToArrayChanges === null) {
      const changes = pinned(new Vec<u64>());
      for (const item of file.exprsOf(ExprTag.Call)) {
        const call = groupedExpr(file, item);
        if (!this.matchesChildrenToArraySelector(call)) continue;
        changes.pushAll(u64(call.span().start) * 2n + 1n, u64(call.span().end) * 2n);
      }
      sortSliceUnstable2(changes.all());
      this.childrenToArrayChanges = changes;
    }
    const changes = this.childrenToArrayChanges;
    const before = partitionPoint(changes.room, 0, changes.length, it => it <= u64(node.start) * 2n);
    let x: u64 | null;
    if (before >= 1) {
      const at = before - 1;
      x = at < changes.length ? changes.room[at] : null;
    } else {
      x = null;
    }
    return x !== null && x % 2n === 1n;
  }
}

/** Facts about a file's imports. */
class Imports implements Value {
  constructor(
    /** The local names of everything imported from `react`. */
    readonly fromReact: Pinned<HashSet<Name, typeof OfNameName>>,
    /** True if the file imports and declares nothing. */
    readonly isBare: boolean,
  ) {}

  static new(file: File): Imports {
    const fromReact = pinned(HashSet.default2<Name, typeof OfNameName>(OfNameName));
    for (const item of file.stmtsOf(StmtTag.Import)) {
      const statement = Stmt.fromRaw(file, item);
      const kind = statement.kind();
      if (kind.kind === StmtKindTag.Import) {
        const import_ = kind.value;
        if (import_.spec().is("react")) {
          const ident = import_.default();
          const idents: Lasting<Ident[]> = ident !== null ? [ident] : [];
          const namespace = import_.namespace();
          const idents2: Lasting<Ident[]> = namespace !== null ? [namespace] : [];
          for (const value of idents) fromReact.insert(value.name);
          for (const value of idents2) fromReact.insert(value.name);
          for (const importSpec of import_.named().each(ImportSpec)) {
            const value = importSpec.local().name;
            fromReact.insert(value);
          }
        }
      }
    }
    let requestsModules = file.hasStmtsStmtStmtTagAndStmtStmtTag([StmtTag.Import, StmtTag.ExportStar]);
    if (!requestsModules) {
      const found = file.stmtsOf(StmtTag.ExportNamed).some(item => {
        const it = Stmt.fromRaw(file, item);
        const kind = it.kind();
        return kind.kind === StmtKindTag.ExportNamed && kind.value.hasFrom();
      });
      requestsModules = found;
    }
    let isBare2 = !requestsModules;
    if (isBare2) {
      const self = topLevelScope(file);
      const file2 = self.file;
      const [from, end]: [usize, usize] = variables(file2).rangeOfScope(self.id);
      isBare2 = allFrom(from, end, i => SemanticSymbol.at(file2, i >>> 0).isImplicitArguments());
    }
    return new Imports(fromReact, isBare2);
  }

  /** True if `actualLocalName` is the local name of an import from `react`. */
  importMatcher(actualLocalName: Name): boolean {
    return this.fromReact.has(actualLocalName);
  }

  /** In a file that imports and declares nothing, `React` is React. */
  isImport(actualLocalName: Name): boolean {
    "use inline";
    if (this.isBare) return actualLocalName.is("React");
    return this.importMatcher(actualLocalName);
  }
}

function checkElementOrFragment(e: Expr, cx: Pinned<Cx<JsxKey, Pinned<State>>>): void {
  const kind = e.kind();
  if (kind.kind !== ExprKindTag.Jsx) return;
  const jsx = kind.value;
  const { checks, isOxlint } = cx.state;
  if (jsx.isFragment()) {
    if (checks.fragmentShorthand) checkMissingKey(e, jsx, cx);
    return;
  }
  if (!jsx.attrs().some(Prop, attr => isKey(attr))) checkMissingKey(e, jsx, cx);
  else if (checks.keyMustBeforeSpread) checkJsxElementIsKeyBeforeSpread(e, jsx, cx);
  if (!cx.state.mentionsKey || !(checks.warnOnDuplicates || (checks.keyMustBeforeSpread && !isOxlint))) return;
  if (!isOxlint) {
    // Upstream iterates over all the children once for each child that's an element.
    let count = 0;
    for (const it of jsx.children().each(Expr)) {
      if (it.jsxContainerSpan() !== null) continue;
      if (!(asJsxElement(it) !== null && !cx.state.isWithinChildrenToArray(cx.base.file, it.spannedSpan()))) continue;
      count++;
    }
    if (count === 0) return;
    if (checks.keyMustBeforeSpread) {
      let sum: usize = 0;
      for (const expr of jsx.children().each(Expr)) {
        if (expr.jsxContainerSpan() !== null) continue;
        const jsxElement = asJsxElement(expr);
        if (jsxElement === null) continue;
        sum += countKeysIfOneIsAfterSpread(jsxElement);
      }
      const end = saturatingMulUsize(count, sum);
      for (let i = 0; i < end; i++) cx.report(e, KEY_BEFORE_SPREAD).drop();
    }
  }
  if (checks.warnOnDuplicates) {
    const iterator: Pinned<Iter<Expr>> = jsx.children().iter();
    checkDuplicateKeys(
      new Pulled<Expr>(
        [],
        (function* (): Generator<Expr> {
          for (let it: Expr | null = iterator.next(Expr); it !== null; it = iterator.next(Expr)) {
            if (it.jsxContainerSpan() !== null) continue;
            yield it;
          }
        })(),
      ),
      cx,
    );
  }
}

function isKey(attribute: Prop): boolean {
  return attribute.key()?.is("key") === true;
}

/** Returns the array or iterator that `e` is an element of, unless it's inside `Children.toArray(..)`. */
function arrayOrIteratorOf(e: Expr, jsx: Jsx, cx: Pinned<Cx<JsxKey, Pinned<State>>>): InsideArrayOrIterator | null {
  if (!cx.state.isOxlint) {
    const outer = cx.state.inArrayOrIter.run({ kind: NodeKind.Expr, value: e }, ELEMENT, isElementOfArrayOrIter);
    if (outer === null) return null;
    // Upstream listens for arrays, calls and fragments.
    let listened: Span;
    if (outer.kind === InsideArrayOrIteratorKind.Array && jsx.isFragment()) {
      listened = e.span();
    } else {
      if (!(outer.kind === InsideArrayOrIteratorKind.Array || outer.kind === InsideArrayOrIteratorKind.Iterator)) unreachable();
      listened = outer.value;
    }
    return !cx.state.isWithinChildrenToArray(cx.base.file, listened) ? outer : null;
  }
  const outer = cx.state.inArrayOrIter.run({ kind: NodeKind.Expr, value: e }, 0, isInArrayOrIter);
  if (outer === null) return null;
  if (cx.state.mentionsToArray) {
    const withinChildrenToArray = cx.state.withinChildrenToArray;
    if (
      withinChildrenToArray.find({ kind: NodeKind.Expr, value: e }, (given: Node, parent: Node): true | null =>
        isChildrenToArray(parent, new ToImportsOfState(cx.state)),
      ) !== null
    )
      return null;
  }
  return outer;
}

/**
 * True if React renders `array` as a list, because it's a child of an element or a function returns it. Not
 * `steps[step]`, a table of icons, or a prop like `actions={[<a />, <b />]}`, where the component decides what to do
 * with the elements.
 */
function isRenderedAsAList(array: Expr): boolean {
  let e = array;
  for (;;) {
    const parent = e.parent();
    let expr: Expr;
    switch (parent.kind) {
      case NodeKind.Expr: {
        const parent2 = parent.value;
        const kind = parent2.kind();
        switch (kind.kind) {
          case ExprKindTag.Jsx:
            return true;
          case ExprKindTag.Cond:
            if (!kind.test.eq2(e)) {
              expr = parent2;
              break;
            }
            return false;
          case ExprKindTag.Binary:
            if (kind.op === BinOp.And || kind.op === BinOp.Or || kind.op === BinOp.Nullish) {
              expr = parent2;
              break;
            }
            return false;
          default:
            return false;
        }
        break;
      }
      case NodeKind.Stmt: {
        const statement = parent.value;
        return statement.tag() === StmtTag.Return;
      }
      case NodeKind.Func:
        return parent.value.isArrow();
      default:
        return false;
    }
    e = expr;
  }
}

/** `e`: an element without a `key`, or a fragment. */
function checkMissingKey(e: Expr, jsx: Jsx, cx: Pinned<Cx<JsxKey, Pinned<State>>>): void {
  const outer = arrayOrIteratorOf(e, jsx, cx);
  if (outer === null) return;
  if (!cx.state.isOxlint) {
    if (outer.kind === InsideArrayOrIteratorKind.Array && !cx.state.checks.arraysOutsideJsx) {
      const parent = e.parent();
      if (!(parent.kind === NodeKind.Expr && isRenderedAsAList(parent.value))) return;
    }
    const insideArrayOrIterator = outer;
    const isFragment = jsx.isFragment();
    let message: Message;
    if (insideArrayOrIterator.kind === InsideArrayOrIteratorKind.Array && !isFragment) {
      message = MISSING_ARRAY_KEY;
    } else if (insideArrayOrIterator.kind === InsideArrayOrIteratorKind.Array && isFragment) {
      message = MISSING_ARRAY_KEY_USE_PRAG;
    } else {
      if (insideArrayOrIterator.kind === InsideArrayOrIteratorKind.Iterator && !isFragment && hasJsxPropIgnoreCase(jsx, "key") !== null)
        return;
      if (insideArrayOrIterator.kind === InsideArrayOrIteratorKind.Iterator && !isFragment) message = MISSING_ITER_KEY;
      else message = MISSING_ITER_KEY_USE_PRAG;
    }
    const report = pinned(cx.report(e, message));
    let reportLives = true;
    try {
      if (jsx.isFragment()) {
        reportLives = false;
        report.data("reactPrag", cx.state.withPragma(cx.base.file)).data<Bytes>("fragPrag", getFragmentFromContext(cx.base.file)).drop();
      }
      // `hasProp` is case-insensitive.
      return;
    } finally {
      if (reportLives) report.drop();
    }
  }
  // oxlint reports the name, or the `<>`.
  const tag = jsx.tag();
  const span = tag !== null ? tag.span() : jsx.openingSpan();
  const insideArrayOrIterator = outer;
  if (insideArrayOrIterator.kind === InsideArrayOrIteratorKind.Array) {
    cx.report(span, MISSING_KEY_PROP_FOR_ELEMENT_IN_ARRAY).drop();
  } else {
    const iterSpan = insideArrayOrIterator.value;
    cx.report(iterSpan, MISSING_KEY_PROP_FOR_ELEMENT_IN_ITERATOR)
      .firstLabel_2("Iterator starts here.")
      .label(span, "Element generated here.")
      .drop();
  }
}

/**
 * One step up from an element, retracing the way upstream comes down: `checkArrowFunctionWithJSX`,
 * `checkFunctionsBlockStatement`, `getReturnStatements`.
 */
function isElementOfArrayOrIter(child: Node, parent: Node, state: u8): ControlFlow<InsideArrayOrIterator | null, u8> {
  let next: u8 | null;
  matched: {
    let func: Func;
    arm: {
      switch (state) {
        case ELEMENT:
          if (parent.kind === NodeKind.Expr) {
            const e = parent.value;
            const kind = e.kind();
            switch (kind.kind) {
              case ExprKindTag.Array:
                return { kind: ControlFlowKind.Break, value: { kind: InsideArrayOrIteratorKind.Array, value: e.span() } };
              case ExprKindTag.Cond:
                next = !nodeEq({ kind: NodeKind.Expr, value: kind.test }, child) ? BRANCH : null;
                break;
              case ExprKindTag.Binary:
                if (kind.op === BinOp.And || kind.op === BinOp.Or || kind.op === BinOp.Nullish) {
                  next = nodeEq({ kind: NodeKind.Expr, value: kind.right }, child) ? BRANCH : null;
                  break;
                }
                next = null;
                break;
              default:
                next = null;
            }
            break matched;
          }
          if (parent.kind === NodeKind.Func) {
            func = parent.value;
            break arm;
          }
          if (parent.kind === NodeKind.Stmt) {
            const statement = parent.value;
            next = statement.tag() === StmtTag.Return ? RETURNED : null;
            break matched;
          }
          break;
        case BRANCH:
          if (parent.kind === NodeKind.Func) {
            func = parent.value;
            break arm;
          }
          break;
        case RETURNED:
          if (parent.kind === NodeKind.Stmt) {
            const statement = parent.value;
            const tag = statement.tag();
            if (tag === StmtTag.If) next = RETURNED;
            else if (tag === StmtTag.Block) next = BLOCK;
            else next = null;
            break matched;
          }
          if (parent.kind === NodeKind.Func) {
            next = FUNCTION;
            break matched;
          }
          break;
        case BLOCK:
          if (parent.kind === NodeKind.Stmt) {
            const statement = parent.value;
            next = statement.tag() === StmtTag.If ? RETURNED : null;
            break matched;
          }
          break;
        case FUNCTION:
          if (parent.kind === NodeKind.Expr) {
            next = ARGUMENT;
            break matched;
          }
          break;
        case ARGUMENT:
          if (parent.kind === NodeKind.Expr) return { kind: ControlFlowKind.Break, value: iteratorOfArgument(parent.value, child) };
          break;
      }
      next = null;
      break matched;
    }
    const body = func.body();
    next = body.kind === FnBodyKind.Expr && nodeEq({ kind: NodeKind.Expr, value: body.value }, child) ? FUNCTION : null;
  }
  if (next !== null) return { kind: ControlFlowKind.Continue, value: next };
  return { kind: ControlFlowKind.Break, value: null };
}

/** oxlint's version: one step up from an element. */
function isInArrayOrIter(child: Node, parent: Node, state: u8): ControlFlow<InsideArrayOrIterator | null, u8> {
  const isOutsideContainingFunction = (state & OUTSIDE_CONTAINING_FUNCTION) !== 0;
  matched: {
    switch (parent.kind) {
      case NodeKind.Func: {
        const func = parent.value;
        if (asFunction(parent) !== null) {
          const isReturned = !func.isArrow() || (state & EXPLICIT_RETURN) !== 0 || func.body().kind === FnBodyKind.Expr;
          const owner = func.owner();
          const isProperty =
            owner.kind === NodeKind.Expr && !owner.value.isParenthesized() && asObjectProperty(owner.value.parent()) !== null;
          if (isReturned && !isProperty && !isOutsideContainingFunction) {
            return { kind: ControlFlowKind.Continue, value: state | OUTSIDE_CONTAINING_FUNCTION };
          }
          return { kind: ControlFlowKind.Break, value: null };
        }
        break;
      }
      case NodeKind.Expr: {
        const e = parent.value;
        switch (e.tag()) {
          case ExprTag.Array:
            return {
              kind: ControlFlowKind.Break,
              value: !isOutsideContainingFunction ? { kind: InsideArrayOrIteratorKind.Array, value: e.span() } : null,
            };
          case ExprTag.Call:
            return { kind: ControlFlowKind.Break, value: iteratorOfArgument(e, child) };
          case ExprTag.Jsx:
            return { kind: ControlFlowKind.Break, value: null };
          default:
            return { kind: ControlFlowKind.Continue, value: state };
        }
        break matched;
      }
      case NodeKind.Prop: {
        const prop = parent.value;
        if (prop.kind() !== PropKind.Spread || prop.isJsxAttribute()) return { kind: ControlFlowKind.Break, value: null };
        break;
      }
      case NodeKind.Stmt: {
        const statement = parent.value;
        if (statement.tag() === StmtTag.Return) return { kind: ControlFlowKind.Continue, value: state | EXPLICIT_RETURN };
        break;
      }
    }
    return { kind: ControlFlowKind.Continue, value: state };
  }
}

/**
 * Returns the iterator if `argument` is the callback that `a.map(..)`, `a.flatMap(..)` or `Array.from(a, ..)` calls
 * for each element.
 */
function iteratorOfArgument(e: Expr, argument: Node): InsideArrayOrIterator | null {
  const call = e.asCall();
  if (call === null) return null;
  const callee = call.callee();
  if (callee.isChainRoot()) return null;
  let span: Span;
  let targetArgIndex: usize;
  if (e.file.language.isOxlint) {
    const propertyInfo = staticPropertyInfo(callee);
    if (propertyInfo === null) return null;
    const [propertyInfoSpan, name] = propertyInfo;
    const bytes = name.bytes();
    if (isText(bytes, "from")) {
      span = propertyInfoSpan;
      targetArgIndex = 1;
    } else if (isText(bytes, "map") || isText(bytes, "flatMap")) {
      span = propertyInfoSpan;
      targetArgIndex = 0;
    } else {
      return null;
    }
  } else if (isMemberCalled(callee, "map")) {
    span = e.span();
    targetArgIndex = 0;
  } else if (isMemberCalled(callee, "from")) {
    span = e.span();
    targetArgIndex = 1;
  } else {
    return null;
  }
  const args = call.args().get(targetArgIndex, Expr);
  if (args === null) return null;
  return nodeEq({ kind: NodeKind.Expr, value: args }, argument) ? { kind: InsideArrayOrIteratorKind.Iterator, value: span } : null;
}

/** `Children.toArray(..)`, `React.Children.toArray(..)` */
function isChildrenToArray(node: Node, imports: Aim<Imports | null>): true | null {
  const expr = nodeAsExpr(node);
  if (expr === null) return null;
  const call = expr.asCall();
  if (call === null) return null;
  let holds = isToArray(call);
  if (holds) {
    if (aimed<Imports | null>(imports) === null) {
      aim<Imports | null>(imports, null);
      aim<Imports | null>(imports, Imports.new(nodeFile(node)));
    }
    holds = isChildren(call, aimed<Imports | null>(imports)!);
  }
  return holds ? true : null;
}

function isToArray(call: Call): boolean {
  "use inline";
  return calleeName(call)?.is("toArray") === true;
}

function isChildrenFromReact(ident: Expr, imports: Imports): boolean {
  const name = ident.asIdent();
  if (name === null) return false;
  if (imports.importMatcher(name)) return true;
  // `const { Children } = React;`
  if (name.is("Children")) {
    const it = ident.symbol();
    let semanticDeclaration: Declaration | null;
    if (it !== null) {
      const file = it.file;
      const variable = it.variable();
      const all: Lasting<Decl[]> = variable !== null ? variables(file).declarationsOf(variable) : [];
      const file2 = it.file;
      const variable2 = it.variable();
      const decls: Lasting<Decl[]> = variable2 !== null ? variables(file2).declarationsOf(variable2) : [];
      let found: Declaration | null = null;
      for (const decl of decls) {
        found = newDeclaration(file2, decl);
        break;
      }
      semanticDeclaration = found;
    } else {
      semanticDeclaration = null;
    }
    const node2 = semanticDeclaration !== null ? declarationNode(semanticDeclaration) : null;
    if (node2 !== null && node2.kind === NodeKind.VarDecl) {
      const declarator = node2.value;
      const init = declarator.init();
      if (init !== null && !init.isParenthesized()) {
        const init2 = init.asIdent();
        if (init2 !== null) return imports.importMatcher(init2);
      }
    }
  }
  return false;
}

function isChildren(call: Call, imports: Imports): boolean {
  const memberExpression = asMemberExpression(call.callee());
  const object = memberExpression !== null ? memberExpression.object() : null;
  if (object === null) return false;
  if (object.tag() === ExprTag.Ident && !object.isParenthesized()) return isChildrenFromReact(object, imports);
  const innerMember = getInnerExpression(object);
  const tag = innerMember.tag();
  if (!(tag === ExprTag.Dot || tag === ExprTag.Index) || innerMember.isChainRoot()) return false;
  if (staticPropertyName(innerMember)?.is("Children") !== true) return false;
  const innerMemberObject = innerMember.object();
  const name = innerMemberObject !== null ? getInnerExpression(innerMemberObject).asIdent() : null;
  return name !== null && imports.isImport(name);
}

/** Returns the number of `key`s on an element if `isKeyAfterSpread` is true for it, else 0. */
function countKeysIfOneIsAfterSpread(jsx: Jsx): usize {
  let found: boolean = false;
  let skips = true;
  for (const attr of jsx.attrs().each(Prop)) {
    if (skips && attr.kind() !== PropKind.Spread) continue;
    skips = false;
    if (isKey(attr)) {
      found = true;
      break;
    }
  }
  if (found) {
    let count = 0;
    for (const attr of jsx.attrs().each(Prop)) {
      if (!isKey(attr)) continue;
      count++;
    }
    return count;
  }
  return 0;
}

function checkJsxElementIsKeyBeforeSpread(e: Expr, jsx: Jsx, cx: Pinned<Cx<JsxKey, Pinned<State>>>): void {
  if (!cx.state.isOxlint) {
    const keys = countKeysIfOneIsAfterSpread(jsx);
    if (keys === 0) return;
    // Upstream reports the array, once per `key`, or the iterator's element.
    let at: Span;
    const arrayOrIterator = arrayOrIteratorOf(e, jsx, cx);
    let times: usize;
    if (arrayOrIterator !== null && arrayOrIterator.kind === InsideArrayOrIteratorKind.Array) {
      at = arrayOrIterator.value;
      times = keys;
    } else if (arrayOrIterator !== null && arrayOrIterator.kind === InsideArrayOrIteratorKind.Iterator) {
      at = e.span();
      times = 1;
    } else {
      return;
    }
    for (let i = 0; i < times; i++) cx.report(at, KEY_BEFORE_SPREAD).drop();
    return;
  }
  let key: Key | null = null;
  let hasSpread: boolean = false;
  for (const attribute of jsx.attrs().each(Prop)) {
    if (attribute.kind() === PropKind.Spread) {
      // A `key` before the spread is in the right place.
      if (key !== null) return;
      hasSpread = true;
    } else if (isKey(attribute)) {
      key = attribute.key();
      if (hasSpread) break;
    }
  }
  if (key !== null && hasSpread) cx.report(key.span(cx.base.file), KEY_PROP_MUST_BE_PLACED_BEFORE_SPREAD).drop();
}

/** Returns the value of an element's first `key` that's a string or a number, and the attribute. */
function getJsxElementKeyValue(e: Expr): [Cow<Bytes, Pinned<Buf>>, Prop] | null {
  const jsxElement = asJsxElement(e);
  if (jsxElement === null) return null;
  let found: [Cow<Bytes, Pinned<Buf>>, Prop] | null = null;
  for (const attr of jsxElement.attrs().each(Prop)) {
    if (!isKey(attr)) continue;
    const f = (attribute: Prop): [Cow<Bytes, Pinned<Buf>>, Prop] | null => {
      const propValue = getPropValue(attribute);
      if (propValue === null) return null;
      let value: Cow<Bytes, Pinned<Buf>>;
      if (propValue.kind === AttributeValueKind.StringLiteral) {
        const literal = propValue.value;
        value = { kind: CowKind.Borrowed, value: literal.value };
      } else {
        if (propValue.kind === AttributeValueKind.ExpressionContainer && !propValue.value.isParenthesized()) {
          const kind = propValue.value.kind();
          switch (kind.kind) {
            case ExprKindTag.String:
              value = { kind: CowKind.Borrowed, value: kind.value.bytes() };
              break;
            case ExprKindTag.Number:
              value = { kind: CowKind.Owned, value: Buf.ofText(shownFloat64(kind.value, null)) };
              break;
            case ExprKindTag.Template: {
              const template = kind.value;
              if (template.quasiCount() === 1) {
                value = { kind: CowKind.Borrowed, value: template.raw(0) };
                break;
              }
              return null;
            }
            default:
              return null;
          }
        } else {
          return null;
        }
      }
      return [value, attribute];
    };
    const cow = f(attr);
    if (cow !== null) {
      found = cow;
      break;
    }
  }
  return found;
}

/** `getText(context, attr.value)`. Empty if there's no value, where upstream gets the whole file's text. */
function textOfValue(attribute: Prop): Bytes {
  const it = attribute.value();
  const span = it !== null ? (it.jsxContainerSpan() ?? it.span()) : null;
  return span !== null ? slice(attribute.file, span) : NOTHING;
}

/** `elements`: an array's elements, or an element's children. */
function checkDuplicateKeys(elements: Pulled<Expr>, cx: Pinned<Cx<JsxKey, Pinned<State>>>): void {
  const isOxlint = cx.state.isOxlint;
  const keys = pinned(new Vec<[Cow<Bytes, Pinned<Buf>>, Prop]>(128));
  while (!!elements.has()) {
    const element = elements.take();
    if (element.tag() !== ExprTag.Jsx) continue;
    if (isOxlint) {
      const jsxElementKeyValue = getJsxElementKeyValue(element);
      if (jsxElementKeyValue !== null) keys.push(jsxElementKeyValue);
    } else {
      const jsx = asJsxElement(element);
      if (jsx !== null) {
        // Upstream compares the source text of all of them.
        for (const it of jsx.attrs().each(Prop)) {
          if (!isKey(it)) continue;
          keys.push([{ kind: CowKind.Borrowed, value: textOfValue(it) }, it]);
        }
      }
    }
  }
  if (keys.length < 2) return;
  const seenKeys = pinned(HashSet.default2<Bytes, typeof OfBytes4>(OfBytes4));
  const repeated = pinned(HashSet.default2<Bytes, typeof OfBytes4>(OfBytes4));
  const all = keys.all();
  for (const [keyValue, attribute] of all) {
    if (seenKeys.insert(cowDeref_U8s(keyValue))) continue;
    if (isOxlint) {
      const report = pinned(cx.report(attribute, DUPLICATE_KEY_PROP));
      const cow: Cow<Bytes, Pinned<Buf>> = keyValue.kind === CowKind.Borrowed
        ? { kind: CowKind.Borrowed, value: keyValue.value }
        : { kind: CowKind.Owned, value: pinned(Buf.of(keyValue.value.bytes())) };
      report.data("key_value", cow).drop();
    } else {
      repeated.insert(cowDeref_U8s(keyValue));
    }
  }
  // Upstream reports the first one too.
  for (const key of keys.all()) {
    const result = cowDeref_U8s(key[0]);
    if (!repeated.has(result)) continue;
    const attribute = key[1];
    cx.report(attribute, NON_UNIQUE_KEYS).drop();
  }
}
