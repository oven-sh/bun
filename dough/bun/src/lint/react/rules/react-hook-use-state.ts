"use on demand";
"use among threads";
import { Buf, concat, oneByte, stripPrefix } from "../../../../rust/buf.ts";
import { type Bytes, cut, isAsciiLower, isSame, isText, upper } from "../../../../rust/bytes.ts";
import { holdsFor, isSomeAnd } from "../../../../rust/core.ts";
import { type One, oneOf } from "../../../../rust/pointers.ts";
import { mappedBytes } from "../../../../rust/rare.ts";
import { Vec, partitionPoint, pinned } from "../../../../rust/vec.ts";
import { bitOf, ch, letters, u64 } from "dough";
import { sortSliceUnstableByKey } from "../../../collections/index-sort.ts";
import { u32Cmp } from "../../../common/answers.ts";
import { type Import, ImportSpec } from "../../ast/decl.ts";
import { Expr, ExprKindTag } from "../../ast/expr.ts";
import { type Ident, type Name, OfNameName } from "../../ast/name.ts";
import { PatElem, PatKindTag } from "../../ast/pat.ts";
import { Stmt, StmtKindTag, StmtTag } from "../../ast/stmt.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerInsertAfter, fixerReplace } from "../../fix.ts";
import { objectBoolOr, optionsObject } from "../../options.ts";
import { isReactFunctionCall } from "../react.ts";
import { isInObjectPrototype } from "../util-prop-types.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import {
  DeclarationKind,
  Reference,
  type Scope,
  declarationKind_586,
  newDeclaration,
  nodeScope,
  referenceList,
  variables,
} from "../../semantic/index.ts";
import { findName, mentionsBit } from "../../source.ts";
import type { Span } from "../../span.ts";
import { bitOfName } from "../../../model/lint/source.ts";
import { type FxHasher, fxBuildHasherBuildHasher } from "../../../model/rustc-hash.ts";
import { EntryKind, HashMap } from "../../../model/std/collections/hash/map.ts";
import type { Decl } from "../../../sema/bind/index.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

const USE_STATE_BIT: u32 = bitOfName("useState");

/** Ensure destructuring and symmetric naming of useState hook value and setter variables */
export class HookUseState implements Value {
  constructor(readonly allowDestructuredState: boolean) {}

  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.React, "hook-use-state", Kind.Suggestion).getHasSuggestions();
  }

  static get ON(): Pinned<On> {
    return HOOK_USE_STATE_ON;
  }

  static new(options: Lasting<Json[]>): HookUseState {
    "use inline";
    return new HookUseState(objectBoolOr(optionsObject(options, 0), "allowDestructuredState", false));
  }

  narrow(file: File): On {
    // For upstream the hook can have any local name it's imported under.
    if (file.language.isOxlint && findName(file, "useState") === null) return On.new();
    if (file.language.isOxlint) return On.new().callsNamed(["useState"]);
    return HOOK_USE_STATE_ON.copy();
  }

  start(file: File): Pinned<ReactImports> | null {
    if (!mentionsBit(file, USE_STATE_BIT)) return null;
    // oxlint only checks the names, regardless of the imports.
    if (file.language.isOxlint) return ReactImports.default();
    const imports = pinned(ReactImports.new(file));
    return imports.starts.length !== 0 ? imports : null;
  }

  onExpr(e: Expr, cx: Pinned<Cx<HookUseState, Pinned<ReactImports>>>): void {
    const isOxlint = cx.base.file.language.isOxlint;
    const isUseState = isOxlint ? isSomeAnd(e.asCall(), call => isReactFunctionCall(call, "useState")) : cx.state.isUseStateCall(e);
    if (!isUseState) return;
    const notDestructured = isOxlint ? REQUIRE_TO_DESTRUCT : USE_STATE_ERROR_MESSAGE;
    // oxlint's AST has a node for parentheses.
    const isChild = !e.isChainRoot() && !(isOxlint && e.isParenthesized());
    const parent = e.parent();
    if (!(parent.kind === NodeKind.VarDecl && isChild)) {
      if (parent.kind === NodeKind.Stmt) {
        const statement = parent.value;
        if (isChild && statement.tag() === StmtTag.Return) return;
      }
      cx.report(e, notDestructured).drop();
      return;
    }
    const var_ = parent.value;
    const arrayPattern = var_.pat();
    const kind = arrayPattern.kind();
    if (kind.kind !== PatKindTag.Array) {
      // oxlint reports the declarator.
      cx.report(isOxlint ? var_.span() : e.span(), notDestructured).drop();
      return;
    }
    const elements = kind.value;
    // `valueVariable` and `setterVariable`, if they're names or patterns. oxlint treats `a = 1` like `a`.
    const i = 0 as usize;
    const it = elements.get(i, PatElem);
    const patElem = it !== null && !it.isRest() && (isOxlint || it.default() === null) ? it : null;
    const valueNode = patElem !== null ? patElem.pat() : null;
    const i2 = 1 as usize;
    const elementsIt = elements.get(i2, PatElem);
    const patElem2 = elementsIt !== null && !elementsIt.isRest() && (isOxlint || elementsIt.default() === null) ? elementsIt : null;
    const setterNode = patElem2 !== null ? patElem2.pat() : null;
    const names = valueNode !== null ? valueNode.asIdent() : null;
    const names2 = setterNode !== null ? setterNode.asIdent() : null;
    if (elements.getLen(PatElem) === 2 && names !== null && names2 !== null && isSetterOf(names2.bytes(), names.bytes())) return;
    if (isOxlint) {
      const holds = elements.getLen(PatElem) !== 2 || elements.some(PatElem, element => element.isRest());
      let message: Message;
      if (holds) {
        message = REQUIRE_TO_DESTRUCT;
      } else {
        if (valueNode === null || setterNode === null) return;
        if (names === null && names2 !== null && this.allowDestructuredState) return;
        if (names2 === null || (names === null && names2 !== null)) message = REQUIRE_TO_DESTRUCT;
        else message = FOLLOW_NAMING_CONVENTION;
      }
      cx.report(arrayPattern, message).drop();
      // A hole is fine.
      return;
    }
    const id = var_.bindingSpan();
    // `isOnlyValueDestructuring`
    if (valueNode !== null && valueNode.asIdent() === null && !(setterNode !== null && setterNode.asIdent() === null)) {
      if (!this.allowDestructuredState) cx.report(id, USE_STATE_ERROR_MESSAGE_OR_ADD_OPTION).drop();
      return;
    }
    const isSingleGetter = elements.getLen(PatElem) === 1;
    const gone = pinned(
      cx
        .report(id, USE_STATE_ERROR_MESSAGE)
        .suggest(SUGGEST_MEMO, (fixer): Pinned<Vec<Pinned<Fix>>> | null => {
          if (!(names !== null && isSingleGetter)) return null;
          return cx.state.withUseMemo(fixer, e, id, names);
        })
        .suggest(SUGGEST_PAIR, (fixer): Pinned<Fix> | null => {
          if (names === null) return null;
          const value = names.bytes();
          if (value.length >= 1 && value[0] >= ch("a") && value[0] <= ch("z")) {
            const first = value[0];
            const rest = cut(value, 1);
            const firstOneByte = oneByte(upper(first));
            return fixerReplace<Span, Pinned<Buf>>(
              fixer,
              id,
              concat(letters("["), value, letters(", set"), firstOneByte, rest, letters("]")),
            );
          }
          return null;
        }),
    );
    gone.drop();
  }
}

const USE_STATE_ERROR_MESSAGE: Message = Message.new("useStateErrorMessage", "useState call is not destructured into value + setter pair");

const USE_STATE_ERROR_MESSAGE_OR_ADD_OPTION: Message = Message.new(
  "useStateErrorMessageOrAddOption",
  'useState call is not destructured into value + setter pair (you can allow destructuring by enabling "allowDestructuredState" option)',
);

const SUGGEST_PAIR: Message = Message.new("suggestPair", "Destructure useState call into value + setter pair");
const SUGGEST_MEMO: Message = Message.new("suggestMemo", "Replace useState call with useMemo");
const REQUIRE_TO_DESTRUCT: Message = Message.new("", "useState call is not destructured into value + setter pair");
const FOLLOW_NAMING_CONVENTION: Message = Message.new("", "useState call does not follow the [thing, setThing] naming convention");

/**
 * What `Components.detect` collects from `import .. from "react"`. At any node, upstream only has the imports above
 * it.
 */
export class ReactImports implements Value {
  constructor(
    /** The imports' start offsets, in source order. */
    readonly starts: Inline<Pinned<Vec<u32>>>,
    /** `getDefaultReactImports()[0].local` */
    public default_: Ident | null,
    /** `getNamedReactImports()[0]`, and the first named imports of `useState` and `useMemo`. */
    public named: ImportSpec | null,
    public useState: ImportSpec | null,
    public useMemo: ImportSpec | null,
    /** `reactHookImportNames`, keyed by local name. */
    readonly hooks: Inline<Pinned<HashMap<Name, ImportSpec, typeof OfNameName>>>,
    readonly firstReferences: Inline<Pinned<HashMap<FirstReferenceKey, Reference | null, typeof OfFirstReferenceKey>>>,
  ) {}

  moved(): ReactImports {
    return new ReactImports(
      this.starts.moved(),
      this.default_,
      this.named,
      this.useState,
      this.useMemo,
      this.hooks.moved(),
      this.firstReferences.moved(),
    );
  }

  static default(): ReactImports {
    "use inline";
    return new ReactImports(
      /* starts */ new Vec<u32>(64),
      /* default_ */ null,
      /* named */ null,
      /* useState */ null,
      /* useMemo */ null,
      /* hooks */ HashMap.default2(OfNameName),
      /* firstReferences */ HashMap.default2(OfFirstReferenceKey),
    );
  }

  static new(file: File): ReactImports {
    const all = file.stmtsOf(StmtTag.Import);
    const react = pinned(new Vec<Import>(64));
    for (const item of all) {
      const it = Stmt.fromRaw(file, item);
      const kind = it.kind();
      const import2 = kind.kind === StmtKindTag.Import && kind.value.spec().is("react") ? kind.value : null;
      if (import2 === null) continue;
      react.push(import2);
    }
    sortSliceUnstableByKey(react.all(), it => it.span().start, u32Cmp);
    const all2 = pinned(ReactImports.default());
    for (const import_ of react.all()) {
      all2.starts.push(import_.span().start);
      all2.default_ = all2.default_ ?? import_.default();
      for (const specifier of import_.named().each(ImportSpec)) {
        all2.named = all2.named ?? specifier;
        // A quoted name isn't an `Identifier`.
        const imported = specifier.imported();
        if (imported.isString() || !isHookName(imported.bytes())) continue;
        all2.hooks.insert(specifier.local().name, specifier);
        const bytes = imported.bytes();
        if (isText(bytes, "useState")) all2.useState = all2.useState ?? specifier;
        else if (isText(bytes, "useMemo")) all2.useMemo = all2.useMemo ?? specifier;
      }
    }
    return all2.moved();
  }

  /** `utils.isReactHookCall(node, ["useState"])` */
  isUseStateCall(this: Pinned<ReactImports>, e: Expr): boolean {
    const callee = e.callee();
    if (callee === null) return false;
    const calleeKind = callee.kind();
    let localHookName: Name | null;
    switch (calleeKind.kind) {
      case ExprKindTag.Ident:
        localHookName = calleeKind.value;
        break;
      case ExprKindTag.Dot: {
        const name = calleeKind.name;
        if (!callee.isPrivateMember()) {
          localHookName = name.name;
          break;
        }
        localHookName = null;
        break;
      }
      case ExprKindTag.Index:
        localHookName = calleeKind.index.asIdent();
        break;
      default:
        localHookName = null;
    }
    if (!(localHookName !== null && isHookName(localHookName.bytes()) && !callee.isChainRoot())) return false;
    const localHookName2 = localHookName;
    const { starts, hooks, firstReferences } = this;
    const at = e.span().start;
    const eq2 = hooks.find(localHookName2);
    const hookName =
      eq2 !== null && hooks.rows.values.room[eq2].spannedSpan().start < at ? hooks.rows.values.room[eq2].imported().name : localHookName2;
    if (!hookName.is("useState")) return false;
    // `isPotentialReactHookCall` if there's an object, which has to be the default import, else
    // `isPotentialHookCall`.
    const object = callee.object();
    let react: Name | null;
    if (object !== null) {
      const react2 = this.default_;
      if (react2 !== null && react2.start < at && object.asIdent()?.eq2(react2.name) === true) react = react2.name;
      else return false;
    } else {
      if (object !== null) return false;
      const named = this.named;
      if (!(named !== null && named.span().start < at)) return false;
      react = null;
    }
    const scope = nodeScope({ kind: NodeKind.Expr, value: e });
    const cacheKey = new FirstReferenceKey(
      scope,
      partitionPoint(starts.room, 0, starts.length, it => it < at),
      react,
    );
    const entry = firstReferences.entry(cacheKey);
    let one: One<Reference | null>;
    if (entry.kind === EntryKind.Occupied) {
      const it = entry.value;
      const at = it.at;
      one = oneOf(it.rows.values.room, at);
    } else {
      const it = entry.value;
      const all = referenceList(scope.file).inScopes(scope.file, scope.id, scope.id);
      const list = referenceList(scope.file).all.all();
      let found: Reference | null = null;
      for (const item of all) {
        const it = new Reference(scope.file, list[item]);
        let holds: boolean;
        if (react !== null) {
          holds = it.getName().eq2(react);
        } else {
          const local = it.getName();
          const eq2 = hooks.find(local);
          holds = (eq2 !== null && hooks.rows.values.room[eq2].spannedSpan().start < at) || isInObjectPrototype(it.getName().bytes());
        }
        if (holds) {
          found = it;
          break;
        }
      }
      const at2 = it.rows.add(it.hash, it.key, found);
      one = oneOf(it.rows.values.room, at2);
    }
    const first = one[0];
    if (first === null) return false;
    const symbol = first.symbol();
    if (symbol !== null) {
      let holds: boolean = react === null && !first.getName().eq2(localHookName2);
      if (!holds) {
        const file = symbol.file;
        const variable = symbol.variable();
        const all: Lasting<Decl[]> = variable !== null ? variables(file).declarationsOf(variable) : [];
        holds = all.every(x => {
          return declarationKind_586(newDeclaration(file, x)) === DeclarationKind.ImportBinding;
        });
      }
      return holds;
    }
    // Upstream throws if it doesn't resolve to anything.
    return first.global() !== null;
  }

  /** The `suggestMemo` fix. */
  withUseMemo(this: Pinned<ReactImports>, fixer: File, e: Expr, id: Span, value: Name): Pinned<Vec<Pinned<Fix>>> | null {
    "use cold";
    const call2 = e.asCall();
    if (call2 === null) return null;
    const arguments_ = call2.args();
    const argument = arguments_.first(Expr);
    if (!(argument !== null && arguments_.getLen(Expr) === 1)) return null;
    const ident = this.default_;
    const react = ident !== null && ident.start < e.span().start ? ident : null;
    const useMemo2 = this.useMemo;
    const useMemo3 = useMemo2 !== null && useMemo2.spannedSpan().start < e.span().start ? useMemo2 : null;
    const useMemoCode =
      useMemo3 !== null
        ? pinned(Buf.of(useMemo3.local().bytes()))
        : useMemo3 === null && react !== null
          ? pinned(concat(react.bytes(), letters(".useMemo")))
          : pinned(Buf.ofText("useMemo"));
    const useState2 = this.useState;
    const importSpec = useState2 !== null && useState2.spannedSpan().start < e.span().start ? useState2 : null;
    const useState = importSpec !== null && (useMemo3 === null || react !== null) ? importSpec : null;
    const import_ = useState !== null ? pinned(fixerInsertAfter(fixer, useState, ", useMemo")) : null;
    const call = pinned(concat(useMemoCode.bytes(), letters("(() => "), argument.text(), letters(", [])")));
    const all: Lasting<Pinned<Fix>[]> = import_ !== null ? [import_] : [];
    const fixs: Lasting<Pinned<Fix>[]> = [pinned(fixerReplace(fixer, id, value)), fixerReplace(fixer, e, call)];
    const vec = pinned(new Vec<Pinned<Fix>>());
    vec.add(all);
    vec.add(fixs);
    return vec;
  }
}

/**
 * Cache key for the first reference in `scope` to `react`, or to any hook if `react` is `null`, with `imports` imports
 * above the call.
 */
class FirstReferenceKey implements Value {
  constructor(
    readonly scope: Scope,
    readonly imports: usize,
    readonly react: Name | null,
  ) {}

  equals(firstReferenceKey: FirstReferenceKey): boolean {
    return (
      this.scope.eq2(firstReferenceKey.scope) &&
      this.imports === firstReferenceKey.imports &&
      (this.react === null || firstReferenceKey.react === null
        ? this.react === null && firstReferenceKey.react === null
        : this.react.eq2(firstReferenceKey.react))
    );
  }

  eq(other: FirstReferenceKey): boolean {
    return this.equals(other);
  }

  hash(other: Pinned<FxHasher>): void {
    this.hash2(other);
  }

  hashOne(): u64 {
    "use inline";
    const state = fxBuildHasherBuildHasher();
    this.hash2(state);
    return state.finish();
  }

  hash2(state: Pinned<FxHasher>): void {
    this.scope.hash2(state);
    state.writeUsize(this.imports);
    const react = this.react;
    state.writeIsize(bitOf(react !== null));
    if (react !== null) react.hash2(state);
  }
}

const HOOK_USE_STATE_ON: Pinned<On> = On.new().withExprs([ExprTag.Call]);

/** `USE_HOOK_PREFIX_REGEX` */
function isHookName(name: Bytes): boolean {
  "use inline";
  if (name.length >= 4 && name[0] === ch("u") && name[1] === ch("s") && name[2] === ch("e") && name[3] >= ch("A") && name[3] <= ch("Z"))
    return true;
  return false;
}

/** `setFooBar` or `setFOOBar` for `fooBar`. */
function isSetterOf(setter: Bytes, value: Bytes): boolean {
  let count = 0;
  for (const item of value) {
    if (!isAsciiLower(item)) break;
    count++;
  }
  const lowercasePrefix = cut(value, 0, count);
  const suffix = cut(value, count);
  const setterStripPrefix = stripPrefix(setter, "set");
  if (setterStripPrefix === null) return false;
  const at = lowercasePrefix.length;
  const bytes: [Bytes, Bytes] | null = at <= setterStripPrefix.length ? [cut(setterStripPrefix, 0, at), cut(setterStripPrefix, at)] : null;
  if (bytes === null) return false;
  const [prefix, rest] = bytes;
  if (!(lowercasePrefix.length !== 0 && isSame(rest, suffix))) return false;
  let holds: boolean;
  if (prefix.length >= 1 && lowercasePrefix.length >= 1) {
    const first = prefix[0];
    const others = cut(prefix, 1);
    const lowercaseFirst = lowercasePrefix[0];
    const lowercaseOthers = cut(lowercasePrefix, 1);
    holds = first === upper(lowercaseFirst) && isSame(others, lowercaseOthers);
  } else {
    holds = false;
  }
  return holds || holdsFor(pinned(mappedBytes(lowercasePrefix, upper)), buffer => isSame(prefix, buffer.bytes()));
}

class OfFirstReferenceKey {
  static hashOne(self: FirstReferenceKey): u64 {
    "use inline";
    return self.hashOne();
  }

  static eq(self: FirstReferenceKey, other: FirstReferenceKey): boolean {
    "use inline";
    return self.eq(other);
  }
}
