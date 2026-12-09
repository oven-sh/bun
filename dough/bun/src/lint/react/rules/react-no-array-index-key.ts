"use on demand";
"use among threads";
import { type Bytes, NOTHING, isSame, isText } from "../../../../rust/bytes.ts";
import { Pulled, Vec, pinned, vecOf } from "../../../../rust/vec.ts";
import { bitOf, subarray } from "dough";
import { sortSliceByKey } from "../../../collections/index-sort.ts";
import { u32AndReverseU32CmpOrd2, u32Cmp } from "../../../common/answers.ts";
import { KeyKindTag, Param, Prop } from "../../ast/decl.ts";
import { Expr, ExprKindTag } from "../../ast/expr.ts";
import type { Iter } from "../../ast/index.ts";
import { type Name, OfNameName } from "../../ast/name.ts";
import type { Pat } from "../../ast/pat.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { getInnerExpression, isMethodCall } from "../../oxlint/ast-util.ts";
import { asJsxElement, attributeValueAsExpression, getPropValue } from "../jsx.ts";
import { KEY_BIT } from "./tables.ts";
import { nameOfKey } from "../util-ast.ts";
import { isMemberCalled } from "../util-is-create-element.ts";
import { getFromContext } from "../util-pragma.ts";
import { FoundKind, findVariableByName } from "../util-variable.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import { type File, groupedExpr } from "../../runner.ts";
import { DeclarationTag, type SemanticSymbol } from "../../semantic/index.ts";
import { mentionsBit } from "../../source.ts";
import type { Span } from "../../span.ts";
import { bitOfName, bitsOfNames } from "../../../model/lint/source.ts";
import "../../../model/rustc-hash.ts";
import { HashMap } from "../../../model/std/collections/hash/map.ts";
import { BinOp, ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

const CLONE_ELEMENT_BIT: u32 = bitOfName("cloneElement");

const CREATE_ELEMENT_OR_REACT_ETC_BITS: Lasting<u32[]> = bitsOfNames(["createElement", "react", "#createElement", "#cloneElement"]);

/** Disallow usage of Array index in keys */
export class NoArrayIndexKey implements Value {
  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.React, "no-array-index-key", Kind.None);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Jsx, ExprTag.Call]).finish();
  }

  static new(given: Lasting<Json[]>): NoArrayIndexKey {
    return new NoArrayIndexKey();
  }

  narrow(file: File): On {
    const on = pinned(On.new().withExprs([ExprTag.Jsx]).finish());
    if (mayCreateElements(file)) return on.withExprs([ExprTag.Call]);
    return on.copy();
  }

  start(file: File): Pinned<State> | null {
    return mentionsBit(file, KEY_BIT) && (file.hasExprs([ExprTag.Jsx]) || mayCreateElements(file)) ? State.default() : null;
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoArrayIndexKey, Pinned<State>>>): void {
    const isOxlint = cx.base.file.language.isOxlint;
    const tag = e.tag();
    if (tag === ExprTag.Jsx) {
      const jsx = asJsxElement(e);
      if (jsx === null) return;
      const iterator: Pinned<Iter<Prop>> = jsx.attrs().iter();
      cx.state.addCandidateKeys(
        new Pulled<Prop>(
          [],
          (function* (): Generator<Prop> {
            for (let it: Prop | null = iterator.next(Prop); it !== null; it = iterator.next(Prop)) {
              if (it.key()?.is("key") !== true) continue;
              const attributeValue2 = getPropValue(it);
              if (!(attributeValue2 !== null && attributeValueAsExpression(attributeValue2) !== null)) continue;
              yield it;
            }
          })(),
        ),
      );
      return;
    }
    if (tag === ExprTag.Call) {
      const call = e.asCall();
      if (call === null) return;
      // oxlint's AST has a node for parentheses.
      const args = call.args().get(1, Expr);
      const expr2 = args !== null && (!isOxlint || !args.isParenthesized()) ? args : null;
      const exprKind = expr2 !== null ? expr2.kind() : null;
      if (!(exprKind !== null && exprKind.kind === ExprKindTag.Object)) return;
      const properties = exprKind.value;
      const found = properties.some(Prop, it => {
        const key = it.key();
        if (key !== null && isOxlint) {
          const kind = key.kind;
          if (kind.kind === KeyKindTag.Ident && kind.value.is("key")) return true;
          return false;
        }
        if (key !== null) {
          // Upstream treats `[key]` as `key`.
          const name = nameOfKey(key);
          return name !== null && isText(name, "key");
        }
        return false;
      });
      const isCreation =
        found && (isOxlint ? isMethodCall(call, ["React"], ["cloneElement"], 2, 3) : isCreateCloneElement(call.callee(), cx));
      if (isCreation) {
        const iterator: Pinned<Iter<Prop>> = properties.iter();
        cx.state.addCandidateKeys(
          new Pulled<Prop>(
            [],
            (function* (): Generator<Prop> {
              for (let it: Prop | null = iterator.next(Prop); it !== null; it = iterator.next(Prop)) {
                const key = it.key();
                if (key !== null && isOxlint) {
                  const kind = key.kind;
                  if (!(kind.kind === KeyKindTag.Ident && kind.value.is("key"))) continue;
                } else if (key !== null) {
                  const name = nameOfKey(key);
                  if (!(name !== null && isText(name, "key"))) continue;
                } else {
                  continue;
                }
                yield it;
              }
            })(),
          ),
        );
      }
    }
  }

  /** Upstream keeps a stack of the enclosing calls. This walks the calls and the keys in source order instead. */
  finish(cx: Pinned<Cx<NoArrayIndexKey, Pinned<State>>>): void {
    const keys = pinned(cx.state.keys.taken());
    if (keys.length === 0) return;
    const isOxlint = cx.base.file.language.isOxlint;
    const file = cx.base.file;
    const pragma = isOxlint ? NOTHING : cx.state.withPragma(file);
    const all = file.exprsOf(ExprTag.Call);
    const calls2 = pinned(new Vec<IteratorCall>());
    for (const item of all) {
      const groupedExpr2 = IteratorCall.new(groupedExpr(file, item), isOxlint, pragma);
      if (groupedExpr2 === null) continue;
      calls2.push(groupedExpr2);
    }
    if (calls2.length === 0) return;
    sortSliceByKey(calls2.all(), (it: IteratorCall): [u32, u32] => [it.span.start, it.span.end], u32AndReverseU32CmpOrd2);
    sortSliceByKey(keys.all(), it => it.spannedSpan().start, u32Cmp);
    let calls = vecOf(calls2.all()).all();
    const enclosingCalls = pinned(EnclosingCalls.default());
    for (const key of keys.all()) {
      const value = key.value();
      if (value === null) continue;
      const at = value.span().start;
      for (;;) {
        const left = calls;
        let iteratorCall: IteratorCall | null;
        if (left.length > 0 && left[0].span.start < at) {
          calls = subarray(left, 1);
          iteratorCall = left[0];
        } else {
          iteratorCall = null;
        }
        if (iteratorCall === null) break;
        enclosingCalls.closeUntil(iteratorCall.span.start);
        enclosingCalls.push(iteratorCall);
      }
      enclosingCalls.closeUntil(at);
      let symbol2: SemanticSymbol | null;
      if (enclosingCalls.calls.length > 0 && isOxlint) {
        const f = (it: IteratorCall): SemanticSymbol | null => {
          const index = it.index;
          if (index === null) return null;
          return index.symbol();
        };
        symbol2 = f(enclosingCalls.calls.room[enclosingCalls.calls.length - 1]);
      } else {
        symbol2 = null;
      }
      const innermost = symbol2;
      const isArrayIndex = (it: Expr): boolean => {
        if (isOxlint) {
          // oxlint only accepts the innermost call's parameter, and looks through TypeScript wrappers.
          if (innermost === null) return false;
          const symbol2 = getInnerExpression(it).symbol();
          return symbol2 === null || innermost === null ? symbol2 === null && innermost === null : symbol2.eq(innermost);
        }
        const ident = it.asIdent();
        if (ident === null) return false;
        return enclosingCalls.names.has(ident);
      };
      let isReported: boolean = false;
      checkPropValue(value, isOxlint, isArrayIndex, node => {
        // oxlint reports the attribute or property, once.
        if (!isOxlint) {
          cx.report(node, NO_ARRAY_INDEX).drop();
          return;
        }
        const old = isReported;
        isReported = true;
        if (!old) {
          cx.report(key, NO_ARRAY_INDEX_KEY).drop();
          return;
        }
      });
    }
  }
}

const NO_ARRAY_INDEX: Message = Message.new("noArrayIndex", "Do not use Array index in keys");

const NO_ARRAY_INDEX_KEY: Message = Message.new("", "Usage of Array index in keys is not allowed");

export class State implements Value {
  constructor(
    /** `null` until it's first needed. Unused for oxlint, which has no pragma setting. */
    public pragma: Bytes | null,
    /** The attributes and properties named `key` whose value could be built from an index. */
    readonly keys: Inline<Pinned<Vec<Prop>>>,
  ) {}

  moved(): State {
    return new State(this.pragma, this.keys.moved());
  }

  static default(): State {
    return new State(null, new Vec<Prop>());
  }

  withPragma(this: Pinned<State>, file: File): Bytes {
    "use inline";
    if (this.pragma === null) this.pragma = getFromContext(file);
    return this.pragma;
  }

  addCandidateKeys(this: Pinned<State>, keys: Pulled<Prop>): void {
    while (!!keys.has()) {
      const it = keys.take();
      const value = it.value();
      if (value === null) continue;
      const tag = value.tag();
      if (!!(tag === ExprTag.Dot || tag === ExprTag.Index || tag === ExprTag.String || tag === ExprTag.Number)) continue;
      this.keys.push(it);
    }
  }
}

/** oxlint only recognizes `React.cloneElement`. For upstream a named import from `react` can also create elements. */
function mayCreateElements(file: File): boolean {
  return (
    mentionsBit(file, CLONE_ELEMENT_BIT) || (!file.language.isOxlint && CREATE_ELEMENT_OR_REACT_ETC_BITS.some(x => mentionsBit(file, x)))
  );
}

function isCreateCloneElement(callee: Expr, cx: Pinned<Cx<NoArrayIndexKey, Pinned<State>>>): boolean {
  const name = callee.asIdent();
  if (name !== null) {
    const variableByName = findVariableByName({ kind: NodeKind.Expr, value: callee }, name);
    if (variableByName !== null && variableByName.kind === FoundKind.Import && variableByName.value.kind === DeclarationTag.ImportSpec) {
      const specifier = variableByName.value.value;
      if (specifier.import().spec().is("react")) return true;
    }
    return false;
  }
  const file = cx.base.file;
  if (!(isMemberCalled(callee, "createElement") || isMemberCalled(callee, "cloneElement"))) return false;
  const calleeObject = callee.object();
  const it = calleeObject !== null ? calleeObject.asIdent() : null;
  return it !== null && isSame(it.bytes(), cx.state.withPragma(file));
}

/** `a.map(..)` or a similar call. */
class IteratorCall implements Value {
  constructor(
    readonly span: Span,
    /** The callback's index parameter, if it has one. */
    readonly index: Pat | null,
  ) {}

  /** upstream's `getMapIndexParamName` */
  static new(e: Expr, isOxlint: boolean, pragma: Bytes): IteratorCall | null {
    const call = e.asCall();
    if (call === null) return null;
    const callee = call.callee();
    // oxlint's AST has a node for parentheses.
    if (callee.isChainRoot() || (isOxlint && callee.isParenthesized())) return null;
    const kind = callee.kind();
    let method: Name;
    if (kind.kind === ExprKindTag.Dot) {
      method = kind.name.name;
    } else {
      if (kind.kind === ExprKindTag.Index && !isOxlint) {
        // Upstream treats `a[map]` as `a.map`.
        const ident = kind.index.asIdent();
        if (ident === null) return null;
        method = ident;
      } else {
        return null;
      }
    }
    const bytes = method.bytes();
    let position: usize;
    if (
      isText(bytes, "every") ||
      isText(bytes, "filter") ||
      isText(bytes, "find") ||
      isText(bytes, "findIndex") ||
      isText(bytes, "flatMap") ||
      isText(bytes, "forEach") ||
      isText(bytes, "map") ||
      isText(bytes, "some")
    ) {
      position = 1;
    } else if (isText(bytes, "reduce") || isText(bytes, "reduceRight")) {
      position = 2;
    } else {
      return null;
    }
    // oxlint doesn't recognize `Children.map(children, callback)`.
    const callback = bitOf(!isOxlint && isUsingReactChildren(callee, method, pragma));
    const args = call.args().get(callback, Expr);
    const callback2 = args !== null && (!isOxlint || !args.isParenthesized()) ? args : null;
    const callback3 = callback2 !== null ? callback2.asFn() : null;
    let index2: Param | null;
    if (callback3 !== null) {
      if (isOxlint) {
        index2 = callback3.params().get(position, Param);
      } else {
        // For upstream `this` counts as a parameter, and `index = 0` has no name.
        callback3.thisParam();
        const iterator = callback3.params().intoIter();
        const thisParam = callback3.thisParam();
        const params: Lasting<Param[]> = thisParam !== null ? [thisParam] : [];
        const iterator2: Pinned<Iter<Param>> = callback3.params().intoIter();
        let found: Param | null = null;
        let count = 0;
        outer: {
          for (const param of params) {
            if (!(count++ >= position)) continue;
            found = param;
            break outer;
          }
          for (let next: Param | null = iterator2.next(Param); next !== null; next = iterator2.next(Param)) {
            if (!(count++ >= position)) continue;
            found = next;
            break outer;
          }
        }
        index2 = found !== null && found.default() === null ? found : null;
      }
    } else {
      index2 = null;
    }
    const pat = index2 !== null && !index2.isRest() ? index2.pat() : null;
    const index = pat !== null && pat.asIdent() !== null ? pat : null;
    // oxlint stops at the innermost call, whether it has an index or not.
    return isOxlint || index !== null ? new IteratorCall(e.span(), index) : null;
  }
}

function isUsingReactChildren(callee: Expr, method: Name, pragma: Bytes): boolean {
  if (!method.isAny(["map", "forEach"])) return false;
  const obj = callee.object();
  if (obj !== null) {
    const object2 = obj.object();
    const expr = object2 !== null && !obj.isChainRoot() ? object2 : null;
    const object = expr !== null ? expr.asIdent() : null;
    return obj.isIdent("Children") || (object !== null && isSame(object.bytes(), pragma));
  }
  return false;
}

/** upstream's `indexParamNames` */
class EnclosingCalls implements Value {
  constructor(
    /** The enclosing calls at the current position, innermost last. */
    readonly calls: Inline<Pinned<Vec<IteratorCall>>>,
    /** For each name, how many of them use it as their index. */
    readonly names: Inline<Pinned<HashMap<Name, u32, typeof OfNameName>>>,
  ) {}

  static default(): EnclosingCalls {
    "use inline";
    return new EnclosingCalls(new Vec<IteratorCall>(), HashMap.default2(OfNameName));
  }

  push(this: Pinned<EnclosingCalls>, call: IteratorCall): void {
    const index = call.index;
    const name = index !== null ? index.asIdent() : null;
    if (name !== null) {
      const x = this.names.findOrInsert(name, 0);
      this.names.rows.values.room[x] = (this.names.rows.values.room[x] + 1) >>> 0;
    }
    this.calls.push(call);
  }

  /** Pops the calls that end before `at`. */
  closeUntil(this: Pinned<EnclosingCalls>, at: u32): void {
    for (;;) {
      const call = this.calls.length > 0 && this.calls.room[this.calls.length - 1].span.end <= at ? (() => this.calls.pop())() : null;
      if (call === null) break;
      const index = call.index;
      const name = index !== null ? index.asIdent() : null;
      if (name !== null) {
        const i = this.names.find(name);
        if (i !== null) {
          this.names.rows.values.room[i] = (this.names.rows.values.room[i] - 1) >>> 0;
          if (this.names.rows.values.room[i] === 0) {
            const i2 = this.names.find(name);
            if (i2 !== null) this.names.rows.removeVec(i2);
          }
        }
      }
    }
  }
}

/** `BinaryExpression`: not `a && b` or `a, b`. For oxlint not `#a in b` either. */
function asBinaryExpression(expr: Expr, isOxlint: boolean): [Expr, Expr] | null {
  const kind = expr.kind();
  if (kind.kind === ExprKindTag.Binary) {
    const { op, left, right } = kind;
    if (
      !(op === BinOp.And || op === BinOp.Or || op === BinOp.Nullish || op === BinOp.Comma) &&
      (!isOxlint || left.tag() !== ExprTag.PrivateIdentifier)
    )
      return [left, right];
  }
  return null;
}

function checkPropValue(node: Expr, isOxlint: boolean, isArrayIndex: (a: Expr) => boolean, report: (a: Expr) => void): void {
  // key={bar}
  if (isArrayIndex(node)) {
    report(node);
    return;
  }
  // oxlint's AST has a node for parentheses.
  if (!(!isOxlint || !node.isParenthesized())) return;
  const kind = node.kind();
  switch (kind.kind) {
    case ExprKindTag.Template: {
      const template = kind.value;
      // key={`foo-${bar}`}
      for (const getExpr of template.getExprs().each(Expr)) {
        if (!isArrayIndex(getExpr)) continue;
        report(node);
      }
      return;
    }
    case ExprKindTag.Binary: {
      // key={'foo' + bar}
      const pending = pinned(new Vec<Expr>(64));
      pending.push(node);
      while (pending.length > 0) {
        const side = pending.pop();
        if (isArrayIndex(side)) {
          report(node);
        } else if (!isOxlint || !side.isParenthesized()) {
          const sides = asBinaryExpression(side, isOxlint);
          if (sides !== null) pending.add([sides[0], sides[1]]);
        }
      }
      return;
    }
    case ExprKindTag.Call: {
      const call = kind.value;
      if (!node.isChainRoot()) {
        const callee = call.callee();
        const kind = callee.kind();
        if (callee.isChainRoot() || !(!isOxlint || !callee.isParenthesized())) return;
        switch (kind.kind) {
          case ExprKindTag.Dot: {
            const obj = kind.obj;
            if (kind.name.name.is("toString") && isArrayIndex(obj)) {
              report(node);
              return;
            }
            break;
          }
          case ExprKindTag.Index: {
            const { obj, index } = kind;
            if (!isOxlint && index.isIdent("toString") && isArrayIndex(obj)) {
              // key={bar.toString()}
              // Upstream treats `bar[toString]` as `bar.toString`.
              report(node);
              return;
            }
            break;
          }
          case ExprKindTag.Ident: {
            const name = kind.value;
            if (name.is("String")) {
              // key={String(bar)}
              const argument = call.args().first(Expr);
              if (argument !== null && argument.tag() !== ExprTag.Spread && isArrayIndex(argument)) {
                report(argument);
                return;
              }
              return;
            }
            break;
          }
        }
        return;
      }
      break;
    }
  }
}
