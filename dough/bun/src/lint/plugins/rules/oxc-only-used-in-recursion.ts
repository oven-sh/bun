"use on demand";
"use among threads";
import { charInBytes, startInBytes } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, cut, isAsciiLower } from "../../../../rust/bytes.ts";
import { Ref } from "../../../../rust/core.ts";
import { isWhitespaceChar } from "../../../../rust/texts.ts";
import { Vec, pinned, vecOf } from "../../../../rust/vec.ts";
import { ch } from "dough";
import { containsChar } from "../../../bun-core/string/immutable.ts";
import { ExportSpec, type Func, KeyKindTag, ModuleNameKind, Param, Prop } from "../../ast/decl.ts";
import { type Call, Expr, ExprKindTag, type Jsx } from "../../ast/expr.ts";
import { type Iter, body } from "../../ast/index.ts";
import { type Name, OfNameName } from "../../ast/name.ts";
import { nodeAncestors, nodeAsExpr } from "../../ast/node.ts";
import { type Pat, PatKindTag, PatProp, PatTag } from "../../ast/pat.ts";
import { Stmt, StmtKindTag, VarDecl } from "../../ast/stmt.ts";
import { TypeTag } from "../../ast/ty.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerRemove } from "../../fix.ts";
import { Fixable, Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Reference, type SemanticSymbol, referenceList } from "../../semantic/index.ts";
import { Span } from "../../span.ts";
import "../../../model/rustc-hash.ts";
import { HashSet } from "../../../model/std/collections/hash/set.ts";
import { ExprTag, FLAGS_EXPORT, FnKind, PropKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Checks for arguments that are only used in recursion with no side effects. */
export class OnlyUsedInRecursion implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Oxc, "only-used-in-recursion", Kind.Problem).withFixable(Fixable.Code);
  }

  static get ON(): Pinned<On> {
    return On.new().funcs();
  }

  static new(given: Lasting<Json[]>): OnlyUsedInRecursion {
    return new OnlyUsedInRecursion();
  }

  start(given: File): State | null {
    return State.default();
  }

  onFunc(func: Func, cx: Pinned<Cx<OnlyUsedInRecursion, State>>): void {
    const kind = func.kind();
    if (!(kind === FnKind.Decl || kind === FnKind.Expr || kind === FnKind.Arrow) || !func.hasBody() || func.params().isEmpty(Param)) return;
    const function_ = functionSymbol(func);
    if (function_ === null) return;
    // Computed lazily, once a parameter qualifies.
    let known: boolean | null = null;
    let count = 0;
    for (const param of func.params().each(Param)) {
      if (param.isRest()) continue;
      count++;
    }
    const iterator: Pinned<Iter<Param>> = func.params().iter();
    let count2 = 0;
    let count3 = 0;
    while (count3 < count) {
      const parameter: Param | null = iterator.next(Param);
      if (parameter === null) break;
      count3++;
      const i = count2++;
      const pattern = parameter.pat();
      const kind = pattern.kind();
      if (kind.kind === PatKindTag.Ident) {
        const symbol = pattern.symbol();
        if (symbol !== null && isParameterOnlyUsedInRecursion(function_, symbol, i)) {
          if (known === null) known = isFunctionReassigned(function_);
          if (!known) {
            const isLast = i + 1 === count;
            reportParameter(cx, func, function_, pattern, symbol, isLast ? i : null);
          }
        }
      } else if (kind.kind === PatKindTag.Object) {
        const properties = kind.value;
        for (const property of properties.each(PatProp)) {
          if (property.isRest()) continue;
          const symbol = property.value().symbol();
          if (symbol !== null) {
            const key = property.key();
            const name = key !== null ? key.getName() : null;
            if (name !== null && isJsxPropertyOnlyUsedInRecursion(symbol, name, function_)) {
              if (known === null) known = isFunctionReassigned(function_);
              if (!known) reportJsxProperty(cx, function_, property, symbol, name);
            }
          }
        }
      }
    }
  }
}

const ONLY_USED_IN_RECURSION: Message = Message.new("", "Parameter `{{param_name}}` is only used in recursive calls");

export class State implements Value {
  constructor(
    /** The names the module exports. Computed lazily, once there's something to report. */
    readonly exportedBindings: Pinned<HashSet<Name, typeof OfNameName>> | null,
  ) {}

  withExportedBindings(value: Pinned<HashSet<Name, typeof OfNameName>> | null): State {
    "use inline";
    return new State(value);
  }

  static default(): State {
    return new State(null);
  }
}

/** Returns the variable that the function initializes, or else the symbol its own name declares. */
function functionSymbol(func: Func): SemanticSymbol | null {
  const owner = func.owner();
  let declared: SemanticSymbol | null;
  if (owner.kind === NodeKind.Expr) {
    const parent = owner.value.parent();
    if (parent.kind === NodeKind.VarDecl && parent.value.pat().tag() === PatTag.Ident) declared = parent.value.pat().symbol();
    else declared = null;
  } else {
    declared = null;
  }
  return declared ?? func.symbol();
}

/** Returns the call that directly contains the reference, as an argument or as the callee. */
function enclosingCall(reference: Reference): [Expr, Call] | null {
  const identifier = reference.expr();
  if (!(identifier !== null && !identifier.isParenthesized())) return null;
  const parent = nodeAsExpr(identifier.parent());
  if (parent === null) return null;
  const call = parent.asCall();
  if (call === null) return null;
  return [parent, call];
}

function stateIsExported(self: Ref<State>, function_: SemanticSymbol): boolean {
  if (self.value.exportedBindings === null) self.value = self.value.withExportedBindings(pinned(exportedBindings(function_.file)));
  const value = function_.getName();
  return self.value.exportedBindings!.has(value);
}

function exportedBindings(file: File): HashSet<Name, typeof OfNameName> {
  const names = pinned(HashSet.default2<Name, typeof OfNameName>(OfNameName));
  for (const statement of body(file).each(Stmt)) {
    const kind = statement.kind();
    switch (kind.kind) {
      case StmtKindTag.ExportNamed: {
        const export_ = kind.value;
        for (const item of export_.items().each(ExportSpec)) {
          const value = item.exported().name;
          names.insert(value);
        }
        continue;
      }
      case StmtKindTag.ExportStar: {
        const alias = kind.alias;
        names.extend2(alias !== null ? alias.name : null);
        continue;
      }
      case StmtKindTag.ImportEquals: {
        const import_ = kind.value;
        if ((import_.flags() & FLAGS_EXPORT) !== 0) {
          names.insert(import_.getName().name);
          continue;
        }
        break;
      }
    }
    if (!statement.isExported() || statement.isDefaultExport()) continue;
    switch (kind.kind) {
      case StmtKindTag.Var: {
        const declarations = kind.value;
        for (const declarator of declarations.each(VarDecl)) {
          declarator.pat().forEachBinding(pat => {
            names.extend2(pat.asIdent());
          });
        }
        continue;
      }
      case StmtKindTag.Fn: {
        const func = kind.value;
        const name = func.getName();
        names.extend2(name !== null ? name.name : null);
        continue;
      }
      case StmtKindTag.Class: {
        const class_ = kind.value;
        const name = class_.getName();
        names.extend2(name !== null ? name.name : null);
        continue;
      }
      case StmtKindTag.Interface: {
        const interface_ = kind.value;
        names.insert(interface_.getName().name);
        continue;
      }
      case StmtKindTag.TypeAlias: {
        const alias = kind.value;
        names.insert(alias.getName().name);
        continue;
      }
      case StmtKindTag.Enum: {
        const declaration = kind.value;
        names.insert(declaration.getName().name);
        continue;
      }
      case StmtKindTag.Module: {
        const module = kind.value;
        const name = module.getName();
        if (name.kind === ModuleNameKind.Ident) {
          const name2 = name.value;
          names.insert(name2.name);
        }
        continue;
      }
    }
  }
  return names.moved();
}

/** `lastIndex`: the parameter's index, if it's the last parameter. */
function reportParameter(
  cx: Pinned<Cx<OnlyUsedInRecursion, State>>,
  func: Func,
  function_: SemanticSymbol,
  parameter: Pat,
  symbol: SemanticSymbol,
  lastIndex: usize | null,
): void {
  let fixable: usize | null;
  if (lastIndex !== null) {
    const ref = new Ref<State>(cx.state);
    const result = stateIsExported(ref, function_);
    cx.state = ref.value;
    fixable = !result ? lastIndex : null;
  } else {
    fixable = null;
  }
  const report = pinned(cx.report(parameter, ONLY_USED_IN_RECURSION).data("param_name", symbol.getName()));
  let reportLives = true;
  try {
    if (fixable === null) return;
    const parameterIndex = fixable;
    reportLives = false;
    const gone = pinned(
      report.fixDangerously(fixer => {
        const fix = pinned(vecOf<Pinned<Fix>>([deleteWithPrecedingSeparator(fixer, parameter.span())]));
        const all = referenceList(symbol.file).ofVariable(symbol.index);
        const list = referenceList(symbol.file).all.all();
        for (const item of all) {
          const it = new Reference(symbol.file, list[item]);
          if (!!it.isJsxPragma()) continue;
          const node = it.node();
          const holds = node.kind === NodeKind.Pat ? false : node.kind === NodeKind.Type ? node.value.tag() !== TypeTag.Predicate : true;
          if (!holds) continue;
          fix.push(deleteWithPrecedingSeparator(fixer, it.span()));
        }
        // Also remove the argument from calls outside the function.
        const functionSpan = func.estreeSpan();
        const ofVariable = referenceList(function_.file).ofVariable(function_.index);
        const rawReferences = referenceList(function_.file).all.all();
        for (const item of ofVariable) {
          const it = new Reference(function_.file, rawReferences[item]);
          if (!!it.isJsxPragma()) continue;
          const node = it.node();
          const holds = node.kind === NodeKind.Pat ? false : node.kind === NodeKind.Type ? node.value.tag() !== TypeTag.Predicate : true;
          if (!holds) continue;
          const expr = enclosingCall(it);
          if (expr === null) continue;
          const [callExpr, call] = expr;
          if (call.args().getLen(Expr) === parameterIndex + 1 && !functionSpan.contains(callExpr.span())) {
            const argument = call.args().get(parameterIndex, Expr);
            if (argument !== null) fix.push(deleteWithPrecedingSeparator(fixer, argument.outerSpan()));
          }
        }
        return fix;
      }),
    );
    gone.drop();
    return;
  } finally {
    if (reportLives) report.drop();
  }
}

function reportJsxProperty(
  cx: Pinned<Cx<OnlyUsedInRecursion, State>>,
  function_: SemanticSymbol,
  property: PatProp,
  symbol: SemanticSymbol,
  propertyName: Name,
): void {
  const ref = new Ref<State>(cx.state);
  const exported = stateIsExported(ref, function_);
  cx.state = ref.value;
  const report = pinned(cx.report(property, ONLY_USED_IN_RECURSION).data("param_name", propertyName));
  let reportLives = true;
  try {
    if (exported) return;
    reportLives = false;
    const gone = pinned(
      report.fixDangerously((fixer: File): Pinned<Vec<Pinned<Fix>>> | null => {
        // The property could also come from a spread attribute.
        const all = referenceList(symbol.file).ofVariable(symbol.index);
        const list = referenceList(symbol.file).all.all();
        const found = all.some(item => {
          const it = new Reference(symbol.file, list[item]);
          if (!!it.isJsxPragma()) return false;
          const node = it.node();
          const holds = node.kind === NodeKind.Pat ? false : node.kind === NodeKind.Type ? node.value.tag() !== TypeTag.Predicate : true;
          if (!holds) return false;
          return isUsedWithSpreadAttribute(it);
        });
        if (found) return null;
        const fix = pinned(vecOf<Pinned<Fix>>([deleteWithSurroundingSeparators(fixer, property.span())]));
        const ofVariable = referenceList(symbol.file).ofVariable(symbol.index);
        const rawReferences = referenceList(symbol.file).all.all();
        for (const item of ofVariable) {
          const it = new Reference(symbol.file, rawReferences[item]);
          if (!!it.isJsxPragma()) continue;
          const node = it.node();
          const holds = node.kind === NodeKind.Pat ? false : node.kind === NodeKind.Type ? node.value.tag() !== TypeTag.Predicate : true;
          if (!holds) continue;
          const at = enclosingJsxAttribute(it.node());
          if (at === null) continue;
          fix.push(pinned(fixerRemove(fixer, at)));
        }
        return fix;
      }),
    );
    gone.drop();
    return;
  } finally {
    if (reportLives) report.drop();
  }
}

function enclosingJsxAttribute(node: Node): Prop | null {
  const iterator = pinned(nodeAncestors(node));
  let found: Prop | null = null;
  for (let it = iterator.next(); it !== null; it = iterator.next()) {
    const prop = it.kind === NodeKind.Prop && it.value.isJsxAttribute() ? it.value : null;
    if (prop === null) continue;
    if (prop.kind() !== PropKind.Spread) {
      found = prop;
      break;
    }
  }
  return found;
}

function jsxElementOf(attribute: Prop): Jsx | null {
  const expr = nodeAsExpr(attribute.parent());
  if (expr === null) return null;
  const kind = expr.kind();
  if (kind.kind === ExprKindTag.Jsx) return kind.value;
  return null;
}

function isUsedWithSpreadAttribute(reference: Reference): boolean {
  const iterator = pinned(nodeAncestors(reference.node()));
  let found: boolean = false;
  for (let it = iterator.next(); it !== null; it = iterator.next()) {
    const attribute = it.kind === NodeKind.Prop && it.value.isJsxAttribute() ? it.value : null;
    if (attribute === null) continue;
    const element = jsxElementOf(attribute);
    if (element === null) continue;
    if (element.attrs().some(Prop, attr => attr.kind() === PropKind.Spread)) {
      found = true;
      break;
    }
  }
  return found;
}

function isParameterOnlyUsedInRecursion(function_: SemanticSymbol, parameter: SemanticSymbol, parameterIndex: usize): boolean {
  let isUsed: boolean = false;
  const all = referenceList(parameter.file).ofVariable(parameter.index);
  const list = referenceList(parameter.file).all.all();
  for (const item of all) {
    const it = new Reference(parameter.file, list[item]);
    if (!!it.isJsxPragma()) continue;
    const node = it.node();
    if (!(node.kind === NodeKind.Pat ? false : node.kind === NodeKind.Type ? node.value.tag() !== TypeTag.Predicate : true)) continue;
    isUsed = true;
    const expr = enclosingCall(it);
    if (expr === null) return false;
    const call = expr[1];
    const callArg = call.args().get(parameterIndex, Expr);
    if (callArg === null) return false;
    const ident = callArg.asIdent();
    if (ident !== null && !ident.eq2(parameter.getName()) && !callArg.isParenthesized()) return false;
    const callee = call.callee();
    if (callee.isParenthesized() || callee.symbol()?.eq(function_) !== true) return false;
  }
  return isUsed;
}

function isJsxPropertyOnlyUsedInRecursion(symbol: SemanticSymbol, propertyName: Name, function_: SemanticSymbol): boolean {
  let isUsed: boolean = false;
  const all = referenceList(symbol.file).ofVariable(symbol.index);
  const list = referenceList(symbol.file).all.all();
  for (const item of all) {
    const it = new Reference(symbol.file, list[item]);
    if (!!it.isJsxPragma()) continue;
    const node2 = it.node();
    const holds = node2.kind === NodeKind.Pat ? false : node2.kind === NodeKind.Type ? node2.value.tag() !== TypeTag.Predicate : true;
    if (!holds) continue;
    isUsed = true;
    // It has to be the whole content of the braces.
    const expr = it.expr();
    if (!(expr !== null && expr.jsxContainerSpan() !== null && !expr.isParenthesized())) return false;
    const node: Node = { kind: NodeKind.Expr, value: expr };
    // `a:b` isn't an identifier.
    const jsxAttribute = enclosingJsxAttribute(node);
    const key = jsxAttribute !== null ? jsxAttribute.key() : null;
    if (key === null) return false;
    const kind = key.kind;
    if (!(kind.kind === KeyKindTag.Ident && kind.value.eq2(propertyName) && !containsChar(kind.value.bytes(), ch(":")))) return false;
    const iterator = nodeAncestors(node);
    const iterator2 = pinned(nodeAncestors(node));
    let attribute: Prop | null = null;
    for (let it = iterator2.next(); it !== null; it = iterator2.next()) {
      const prop = it.kind === NodeKind.Prop && it.value.isJsxAttribute() ? it.value : null;
      if (prop === null) continue;
      attribute = prop;
      break;
    }
    const element = attribute !== null ? jsxElementOf(attribute) : null;
    const symbol2 = element !== null ? getJsxElementSymbol(element) : null;
    if (!(symbol2 !== null && symbol2.eq(function_))) return false;
  }
  return isUsed;
}

function isFunctionReassigned(function_: SemanticSymbol): boolean {
  if (!function_.hasModifyingReferences()) return false;
  const all = referenceList(function_.file).ofVariable(function_.index);
  const list = referenceList(function_.file).all.all();
  const found = all.some(item => {
    const it = new Reference(function_.file, list[item]);
    if (!!it.isJsxPragma()) return false;
    const node = it.node();
    if (!(node.kind === NodeKind.Pat ? false : node.kind === NodeKind.Type ? node.value.tag() !== TypeTag.Predicate : true)) return false;
    const identifier = it.expr();
    if (identifier === null) return false;
    const parent = identifier.parent();
    return (
      parent.kind === NodeKind.Expr &&
      parent.value.tag() === ExprTag.Assign &&
      parent.value.left()?.eq2(identifier) === true &&
      !parent.value.isAssignmentTarget()
    );
  });
  return found;
}

/** Returns what the `A` in `<A>` or `<A.b.c>` refers to. `<a>` doesn't refer to anything. */
function getJsxElementSymbol(element: Jsx): SemanticSymbol | null {
  const tag = element.tag();
  if (tag === null) return null;
  let identifier = tag;
  for (;;) {
    const kind = identifier.kind();
    if (kind.kind !== ExprKindTag.Dot) break;
    identifier = kind.obj;
  }
  let isIntrinsic = identifier.eq2(tag);
  if (isIntrinsic) {
    const ident = identifier.asIdent();
    if (ident === null) return null;
    const all = ident.bytes();
    isIntrinsic = all.length > 0 && isAsciiLower(all[0]);
  }
  const symbol2 = !isIntrinsic ? identifier.symbol() : undefined;
  return symbol2 !== undefined ? symbol2 : null;
}

function isSeparator(c: u32): boolean {
  "use inline";
  return isWhitespaceChar(c) || c === ch(",");
}

/** Returns the start of the whitespace and commas before `at`. */
function skipSeparatorsBack(text: Bytes, at: u32): u32 {
  const before = at <= text.length ? cut(text, 0, at) : NOTHING;
  const all = pinned(new Vec<[usize, usize, u32]>());
  for (let next: usize = before.length; next > 0;) {
    const at = startInBytes(before, next);
    const found = charInBytes(before, at);
    next = at;
    const item = at + found[1];
    const foundItem = found[0];
    if (!isSeparator(foundItem)) break;
    all.push([at, item, foundItem]);
  }
  const all2 = all.all();
  return 0 < all2.length ? all2[all2.length - 1 - 0][0] >>> 0 : at;
}

function deleteWithPrecedingSeparator(fixer: File, span: Span): Fix {
  "use inline";
  return fixerRemove(fixer, Span.new(skipSeparatorsBack(fixer.hir.text, span.start), span.end));
}

function deleteWithSurroundingSeparators(fixer: File, span: Span): Fix {
  const text = fixer.hir.text;
  const after = span.end <= text.length ? cut(text, span.end) : NOTHING;
  // If only separators follow up to the end of the text, none of them are deleted.
  let found: [usize, usize, u32] | null = null;
  for (let next: usize = 0; next < after.length;) {
    const at = next;
    const char = charInBytes(after, at);
    next = at + char[1];
    const item = at + char[1];
    const charItem = char[0];
    if (!isSeparator(charItem)) {
      found = [at, item, charItem];
      break;
    }
  }
  const end = found !== null ? (span.end + (found[0] >>> 0)) >>> 0 : span.end;
  return fixerRemove(fixer, Span.new(skipSeparatorsBack(text, span.start), end));
}
