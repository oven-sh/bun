"use on demand";
import { ch, fixedOf, latin1 } from "dough";
import { bytesOf, indexOfText, isAsciiAlphanumeric, isSame, isText } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { append, unreachable } from "../rust/core.ts";
import { indexOfAny } from "../rust/search.ts";
import { madeFixed } from "../rust/rows.ts";
import { ThrownFailure, attemptFailure } from "./base/failure.ts";
import { NO_REF, innerIndex, isEmptyRef, keyOfRef } from "./base/ref.ts";
import type { SymbolRef } from "./base/ref.ts";
import { Path } from "./base/path.ts";
import { lastIndexOfText } from "./base/text.ts";
import { Stmt, StmtTag, stmtDataSClass } from "./ast-stmt.ts";
import { SymbolKind, followSymbols } from "./ast-symbol.ts";
import { findSymbolWithRecordUsage } from "./scan-symbols.ts";
import { OpCode } from "./ast-op.ts";
import { LocalKind, LocalOrigin, SBlock, SClass, SExpr, SLocal, SReturn } from "./ast-s.ts";
import { Binding, BindingTag } from "./ast-binding.ts";
import { lowerStandardDecoratorsStmt } from "./lower-decorators-2.ts";
import { Arg, Decl, Fn, FnBody, Property, PropertyKind } from "./ast-g.ts";
import { ENUM_SET_FUNCTION_NONE, PropertyFlag } from "./ast.ts";
import type { Loc } from "./ast.ts";
import {
  CallKind,
  CallUnwrap,
  EArray,
  EArrow,
  EBinary,
  ECall,
  EDot,
  EFunction,
  EIndex,
  EObject,
  ESpread,
  eIdentifierInit,
  eImportIdentifierCreate,
} from "./ast-e.ts";
import { EInlinedEnum, EString } from "./ast-e-2.ts";
import { Expr, ExprTag } from "./ast-expr.ts";
import type { ExprData } from "./ast-expr.ts";
import { ReplaceableExportKind, replaceableExportInjectsDefault } from "./ast-runtime.ts";
import type { ReplaceableExport } from "./ast-runtime.ts";
import { BIdentifier } from "./ast-b.ts";
import { ARGUMENTS_STR, UsedAs, statementCaresAboutScope } from "./parser-parser.ts";
import { visitExpr } from "./visit-expr.ts";
import { MetadataKind } from "./ast-ts.ts";
import { leadingDirectiveCount } from "./parser-visit-3.ts";
import { P } from "./parser-p.ts";
import {
  loadNameFromRef,
  newExpr,
  newExprEArray,
  newExprEArrow,
  newExprEBinary,
  newExprECall,
  newExprEDot,
  newExprEFunction,
  newExprEIdentifier,
  newExprEImportIdentifier,
  newExprEIndex,
  newExprEInlinedEnum,
  newExprENull,
  newExprENumber,
  newExprEObject,
  newExprESpread,
  newExprEString,
  newExprESuper,
  newExprEThis,
  newExprEUndefined,
} from "./parser-p-3.ts";
import { handleIdentifier, recordUsage } from "./parser-p-4.ts";
import { newSymbol } from "./parser-p-7.ts";
import { declareGeneratedSymbol, declareSymbol } from "./parser-p-8.ts";
import { emitDecoratorMetadataForProp, serializeMetadata } from "./parser-p-11.ts";
import { NoOptionalChain, StmtOrExprKind } from "./ast-nodes.ts";
import type { StmtOrExpr } from "./ast-nodes.ts";
import { DefineData } from "./parser.ts";
import { NO_ARGS, NO_EXPRS } from "./tables.ts";

const BYTES_SLASH_NODE_MODULES_SLASH = bytesOf("/node_modules/");
const BYTES_SLASH = bytesOf("/");
const BYTES_CONSTRUCTOR = bytesOf("constructor");
const BYTES___LEGACYDECORATEPARAMTS = bytesOf("__legacyDecorateParamTS");
const BYTES_PROTOTYPE = bytesOf("prototype");
const BYTES___LEGACYDECORATECLASSTS = bytesOf("__legacyDecorateClassTS");
const BYTES_DESIGN_COLON_PARAMTYPES = bytesOf("design:paramtypes");
const BYTES___LEGACYMETADATATS = bytesOf("__legacyMetadataTS");

export function replaceDeclAndPossiblyRemove(p: P, decl: Decl, replacement: ReplaceableExport): boolean {
  if (replacement.kind === ReplaceableExportKind.Delete) return false;
  if (replacement.kind === ReplaceableExportKind.Inject && replaceableExportInjectsDefault(replacement)) return false;
  if (replacement.kind === ReplaceableExportKind.Replace) {
    const value = replacement.value;
    let v: Expr = value;
    v = visitExpr(p, v);
    decl.value = v;
    return true;
  }
  const { name, value: value2 } = replacement;
  const bindLoc = decl.binding.loc;
  const it = decl.value;
  const valLoc = it !== null ? it.loc : bindLoc;
  // declare_symbol stores the name in the symbol table for the parser lifetime;
  // arena-copy the boxed `name` so it lives for `'a`.
  const name2 = name;
  const ref = declareSymbol(p, SymbolKind.Other, bindLoc, name2);
  // Preserve pre-refactor evaluation order: original by-value form built the
  // G::Decl struct literal field-order (binding via self.b() first, then
  // visit_expr for value). P::b is a pure arena alloc so the order is not
  // observable today, but keep it mechanical so the &mut refactor stays a
  // semantics-neutral rewrite.
  const binding = new Binding(bindLoc, { kind: BindingTag.BIdentifier, value: new BIdentifier(ref) });
  let v: Expr = new Expr(valLoc, value2.data);
  v = visitExpr(p, v);
  decl.become(new Decl(binding, v));
  return true;
}

export function markExportedDeclsInsideNamespace(p: P, nsRef: SymbolRef, decls: Fixed<Decl>): void {
  "use cold";
  for (const decl of decls) markExportedBindingInsideNamespace(p, nsRef, decl.binding);
}

export function appendIfBodyPreservingScope(p: P, stmts: Stmt[], body: Stmt): void {
  const data = body.data;
  if (data.kind === StmtTag.SBlock) {
    const block = data.value;
    // `S::Block.stmts` is `StoreSlice<Stmt>` arena-owned for parser 'a; no aliasing &mut.
    const blockStmts = block.stmts;
    let keepBlock: boolean = false;
    for (const stmt of blockStmts) {
      if (statementCaresAboutScope(stmt)) {
        keepBlock = true;
        break;
      }
    }
    if (!keepBlock && blockStmts.length !== 0) {
      append(stmts, blockStmts);
      return;
    }
  }
  if (statementCaresAboutScope(body)) {
    const blockStmts = fixedOf<Stmt>([body]);
    stmts.push(new Stmt(body.loc, { kind: StmtTag.SBlock, value: new SBlock(blockStmts, -1) }));
    return;
  }
  stmts.push(body);
}

function markExportedBindingInsideNamespace(p: P, ref: SymbolRef, binding: Binding): void {
  "use cold";
  const data = binding.data;
  switch (data.kind) {
    case BindingTag.BMissing:
      return;
    case BindingTag.BIdentifier: {
      const ident = data.value;
      p.isExportedInsideNamespace.set(keyOfRef(ident.ref), ref);
      return;
    }
    case BindingTag.BArray: {
      const array = data.value;
      for (const item of array.items) markExportedBindingInsideNamespace(p, ref, item.binding);
      return;
    }
    case BindingTag.BObject: {
      const obj = data.value;
      for (const item of obj.properties) markExportedBindingInsideNamespace(p, ref, item.value);
      return;
    }
  }
}

export function generateClosureForTypeScriptNamespaceOrEnum(
  p: P,
  stmts: Stmt[],
  stmtLoc: Loc,
  isExport: boolean,
  nameLoc: Loc,
  originalNameRef: SymbolRef,
  argRef: SymbolRef,
  stmtsInsideClosure: Fixed<Stmt>,
  allValuesArePure: boolean,
): void {
  "use cold";
  // Follow the link chain in case symbols were merged
  const nameRef = followSymbols(p.symbols, originalNameRef);
  const symbolKind: SymbolKind = p.symbols[innerIndex(nameRef)].kind;
  // Make sure to only emit a variable once for a given namespace, since there
  // can be multiple namespace blocks for the same namespace
  if ((symbolKind === SymbolKind.TsNamespace || symbolKind === SymbolKind.TsEnum) && !p.emittedNamespaceVars.has(keyOfRef(nameRef))) {
    const result = p.emittedNamespaceVars.set(keyOfRef(nameRef), true);
    const decls = fixedOf<Decl>([new Decl(new Binding(nameLoc, { kind: BindingTag.BIdentifier, value: new BIdentifier(nameRef) }), null)]);
    if (p.currentScope === p.moduleScope) {
      // Top-level namespace: "var"
      stmts.push(new Stmt(stmtLoc, { kind: StmtTag.SLocal, value: new SLocal(LocalKind.KVar, decls, isExport, LocalOrigin.Normal) }));
    } else {
      // Nested namespace: "let"
      stmts.push(new Stmt(stmtLoc, { kind: StmtTag.SLocal, value: new SLocal(LocalKind.KLet, decls, false, LocalOrigin.Normal) }));
    }
  }
  let argExpr: Expr;
  argExpr2: {
    if (isExport) {
      const namespace = p.enclosingNamespaceArgRef;
      if (namespace !== null) {
        const name = p.symbols[innerIndex(nameRef)].originalName;
        // "name = (enclosing.name ||= {})"
        recordUsage(p, namespace);
        recordUsage(p, nameRef);
        const left = newExprEDot(
          p,
          new EDot(Expr.initIdentifier(namespace, nameLoc), name, nameLoc, NoOptionalChain.None, false, CallUnwrap.Never, false),
          nameLoc,
        );
        const right = newExprEObject(p, EObject.initial(), nameLoc);
        argExpr = Expr.assign(
          Expr.initIdentifier(nameRef, nameLoc),
          newExprEBinary(p, new EBinary(left, right, OpCode.BinLogicalOrAssign), nameLoc),
        );
        break argExpr2;
      }
    }
    // "name ||= {}"
    recordUsage(p, nameRef);
    const right = newExprEObject(p, EObject.initial(), nameLoc);
    argExpr = newExprEBinary(p, new EBinary(Expr.initIdentifier(nameRef, nameLoc), right, OpCode.BinLogicalOrAssign), nameLoc);
  }
  const funcArgs = fixedOf<Arg>([
    new Arg(NO_EXPRS, new Binding(nameLoc, { kind: BindingTag.BIdentifier, value: new BIdentifier(argRef) }), null, false, {
      kind: MetadataKind.MNone,
    }),
  ]);
  const argsList = fixedOf([argExpr]);
  let target: Expr;
  target2: {
    // "(() => { foo() })()" => "(() => foo())()"
    if (p.options.features.minifySyntax && stmtsInsideClosure.length === 1) {
      const data = stmtsInsideClosure[0].data;
      if (data.kind === StmtTag.SExpr) {
        const se = data.value;
        const val = se.value;
        const l = stmtsInsideClosure[0].loc;
        stmtsInsideClosure[0] = new Stmt(l, { kind: StmtTag.SReturn, value: new SReturn(val) });
      }
    }
    target = newExprEArrow(p, new EArrow(funcArgs, new FnBody(stmtLoc, fixedOf(stmtsInsideClosure)), false, false, true, false), stmtLoc);
    break target2;
  }
  // Call the closure with the name object
  const call = newExprECall(p, new ECall(target, argsList, NoOptionalChain.None, CallKind.AsPrinted, -1, CallUnwrap.Never, false), stmtLoc);
  const closure = new Stmt(stmtLoc, { kind: StmtTag.SExpr, value: new SExpr(call, allValuesArePure) });
  stmts.push(closure);
}

export function wrapInlinedEnum(p: P, value: Expr, comment: Bytes): Expr {
  "use cold";
  // Used for forcing CommonJS
  if (indexOfText(comment, "*/") >= 0) {
    // Don't wrap with a comment
    return value;
  }
  // Wrap with a comment
  const loc = value.loc;
  return newExprEInlinedEnum(p, new EInlinedEnum(value, comment), loc);
}

export function runtimeIdentifierRef(p: P, name: Bytes): SymbolRef {
  p.hasCalledRuntime = true;
  if (!p.runtimeImports.has(latin1(name))) {
    const ref = declareGeneratedSymbol(p, SymbolKind.Other, name);
    p.runtimeImports.put(latin1(name), ref);
    return ref;
  }
  return p.runtimeImports.at(latin1(name))!;
}

function runtimeIdentifier(p: P, loc: Loc, name: Bytes): Expr {
  const ref = runtimeIdentifierRef(p, name);
  recordUsage(p, ref);
  return newExprEImportIdentifier(p, eImportIdentifierCreate(ref, false), loc);
}

export function callRuntime(p: P, loc: Loc, name: Bytes, args: Fixed<Expr>): Expr {
  const target = runtimeIdentifier(p, loc, name);
  return newExprECall(p, new ECall(target, args, NoOptionalChain.None, CallKind.AsPrinted, -1, CallUnwrap.Never, false), loc);
}

export function valueForDefine(p: P, loc: Loc, usedAs: UsedAs, defineData: DefineData): Expr {
  // Callers gate on `!valueless()` before reaching here, so `value` is a
  // real Expr.Data by contract.
  const value: ExprData = defineData.value;
  switch (value.kind) {
    case ExprTag.EIdentifier: {
      const id = value.value;
      // Identifier defines always carry a name. Match the
      // contract so `handle_identifier`'s trailing `find_symbol`
      // rebind runs against the *resolved* scope ref, not the
      // define-time ref silently passed through with `None`.
      const originalName = defineData.getOriginalName()!;
      return handleIdentifier(p, loc, id, originalName, usedAs, true);
    }
    case ExprTag.EString: {
      const str = value.value;
      return newExpr(p, str, loc);
    }
    case ExprTag.EObject:
    case ExprTag.EArray: {
      const shared = new Expr(loc, value);
      const deepCloneNoDetach = attemptFailure(() => shared.deepCloneNoDetach());
      if (!(deepCloneNoDetach instanceof ThrownFailure)) return deepCloneNoDetach;
      break;
    }
  }
  return new Expr(loc, value);
}

export function isDotDefineMatch(p: P, expr: Expr, parts: Bytes[]): boolean {
  let count = parts.length;
  while (count > 1) {
    const last = count - 1;
    // Intermediates must be dot expressions
    const data = expr.data;
    if (data.kind === ExprTag.EDot) {
      const ex = data.value;
      if (ex.optionalChain !== NoOptionalChain.None || !isSame(parts[last], ex.name)) return false;
      expr = ex.target;
      count = last;
      continue;
    }
    // Note: this behavior differs from esbuild
    // esbuild does not try to match index accessors
    // we do, but only if it's a UTF8 string
    // the intent is to handle people using this form instead of E.Dot. So we really only want to do this if the accessor can also be an identifier
    const data2 = expr.data;
    let s: EString;
    if (data2.kind === ExprTag.EIndex) {
      const index = data2.value;
      const data3 = index.index.data;
      if (data3.kind === ExprTag.EString && ((s = data3.value), s.isUtf8())) {
        if (index.optionalChain !== NoOptionalChain.None || !isSame(parts[last], s.slice())) return false;
        expr = index.target;
        count = last;
        continue;
      }
    }
    break;
  }
  const data = expr.data;
  if (data.kind === ExprTag.EImportMeta) return count === 2 && isText(parts[0], "import") && isText(parts[1], "meta");
  if (data.kind === ExprTag.EIdentifier) {
    const ex = data.value;
    if (count === 1) {
      const name = loadNameFromRef(p, ex);
      if (!isSame(name, parts[0])) return false;
      const symbolWithRecordUsage = attemptFailure(() => findSymbolWithRecordUsage(false, p, expr.loc, name));
      if (symbolWithRecordUsage instanceof ThrownFailure) return false;
      // We must not be in a "with" statement scope
      if (symbolWithRecordUsage.isInsideWithScope) return false;
      // when there's actually no symbol by that name, we return Ref.None
      // If a symbol had already existed by that name, we return .unbound
      return isEmptyRef(symbolWithRecordUsage.ref) || p.symbols[innerIndex(symbolWithRecordUsage.ref)].kind === SymbolKind.Unbound;
    }
  }
  return false;
}

/** The unscoped npm package of a specifier (`react/x`) or path (`node_modules<sep>react<sep>x.js`). */
export function pathPackageName(path: Path): Bytes | null {
  const nodeModules = lastIndexOfText(path.text, latin1(BYTES_SLASH_NODE_MODULES_SLASH));
  const [nameToUse, separators]: [Bytes, Bytes] =
    nodeModules >= 0 ? [path.text.subarray(nodeModules + BYTES_SLASH_NODE_MODULES_SLASH.length), BYTES_SLASH] : [path.pretty, BYTES_SLASH];
  const str = nameToUse;
  let pkgname: Bytes;
  block: {
    if (str.length === 0) {
      pkgname = str;
      break block;
    }
    if (str[0] === ch("@")) {
      const firstSlash = indexOfAny(str.subarray(1), latin1(separators));
      if (firstSlash >= 0) {
        const remainder = str.subarray(1 + firstSlash + 1);
        const lastSlash = indexOfAny(remainder, latin1(separators));
        if (lastSlash >= 0) {
          pkgname = str.subarray(0, firstSlash + 1 + lastSlash + 1);
          break block;
        }
      }
    }
    const firstSlash = indexOfAny(str, latin1(separators));
    if (firstSlash >= 0) {
      pkgname = str.subarray(0, firstSlash);
      break block;
    }
    pkgname = str;
  }
  if (pkgname.length === 0 || !isAsciiAlphanumeric(pkgname[0])) return null;
  return pkgname;
}

export function lowerClass(p: P, stmtorexpr: StmtOrExpr): Fixed<Stmt> {
  let it2: Fixed<Stmt>;
  if (stmtorexpr.kind === StmtOrExprKind.Stmt) {
    const stmt = stmtorexpr.value;
    // Every call site is the visitStmt s_class branch. `StoreRef` gives us
    // safe `Deref`/`DerefMut` into the arena-owned `S::Class`; each access
    // below materialises a fresh short-lived borrow, so the `&mut self`
    // helper calls in between never overlap an outstanding `&mut G::Class`.
    let sClass: SClass = stmtDataSClass(stmt.data)!;
    // Standard decorator lowering path (for both JS and TS files)
    if (sClass.class_.shouldLowerStandardDecorators) {
      // `lower_standard_decorators_stmt` takes an out-param Vec; wrap to
      // keep this function's slice contract.
      const out: Stmt[] = [];
      lowerStandardDecoratorsStmt(p, stmt, out);
      return fixedOf(out);
    }
    if (!p.typescript) if (!sClass.class_.hasDecorators) return fixedOf<Stmt>([stmt]);
    let constructorFunction: EFunction | null = null;
    const staticDecorators: Stmt[] = [];
    const instanceDecorators: Stmt[] = [];
    const instanceMembers: Stmt[] = [];
    const staticMembers: Stmt[] = [];
    const classProperties: Property[] = [];
    const constructorParamDecorators: Expr[] = [];
    for (const prop of sClass.class_.properties) {
      const paramDecorators: Expr[] = [];
      // merge parameter decorators with method decorators
      if ((prop.flags & (1 << PropertyFlag.IsMethod)) !== 0) {
        const propValue = prop.value;
        if (propValue !== null) {
          const data = propValue.data;
          if (data.kind === ExprTag.EFunction) {
            const func = data.value;
            let isConstructor: boolean;
            const k = prop.key;
            found: {
              if (k !== null) {
                const data2 = k.data;
                if (data2.kind === ExprTag.EString && data2.value.eqlComptime(BYTES_CONSTRUCTOR)) {
                  isConstructor = true;
                  break found;
                }
              }
              isConstructor = false;
            }
            if (isConstructor) {
              constructorFunction = func;
            }
            // arena-owned `StoreSlice<Arg>` valid for parser 'a.
            for (let i = 0; i < func.func.args.length; i++) {
              const arg = func.func.args[i];
              for (const argDecorator of arg.tsDecorators) {
                const arg0 = newExprENumber(p, i, argDecorator.loc);
                const args = fixedOf<Expr>([arg0, argDecorator]);
                const args2 = args;
                const call = callRuntime(p, argDecorator.loc, BYTES___LEGACYDECORATEPARAMTS, args2);
                if (isConstructor) {
                  constructorParamDecorators.push(call);
                } else {
                  paramDecorators.push(call);
                }
              }
            }
          } else if (data.kind !== ExprTag.EMissing || !p.reportedStackOverflow) {
            unreachable();
          }
        }
      }
      const isDecorated = prop.tsDecorators.length !== 0 || paramDecorators.length !== 0;
      if (isDecorated) {
        const descriptorKey = prop.key!;
        const loc = descriptorKey.loc;
        const descriptorKind = (prop.flags & (1 << PropertyFlag.IsMethod)) === 0 ? newExprEUndefined(p, loc) : newExprENull(p, loc);
        const className = sClass.class_.className!;
        const classRef = className.ref;
        let target: Expr;
        if ((prop.flags & (1 << PropertyFlag.IsStatic)) !== 0) {
          recordUsage(p, classRef);
          target = newExprEIdentifier(p, eIdentifierInit(classRef), className.loc);
        } else {
          const inner = newExprEIdentifier(p, eIdentifierInit(classRef), className.loc);
          target = newExprEDot(p, new EDot(inner, BYTES_PROTOTYPE, loc, NoOptionalChain.None, false, CallUnwrap.Never, false), loc);
        }
        const array: Expr[] = [];
        if (p.options.features.emitDecoratorMetadata) emitDecoratorMetadataForProp(p, prop, array, loc);
        const full: Expr[] = [];
        append(full, prop.tsDecorators);
        append(full, paramDecorators);
        append(full, array);
        const fullItems = fixedOf(full);
        const arrayExpr = newExprEArray(p, new EArray(fullItems, -1, false, false, false, -1), loc);
        const argsSlice = fixedOf<Expr>([arrayExpr, target, descriptorKey, descriptorKind]);
        const args = argsSlice;
        const decorator = callRuntime(p, prop.key!.loc, BYTES___LEGACYDECORATECLASSTS, args);
        const decoratorStmt = new Stmt(decorator.loc, { kind: StmtTag.SExpr, value: new SExpr(decorator, false) });
        if ((prop.flags & (1 << PropertyFlag.IsStatic)) !== 0) {
          staticDecorators.push(decoratorStmt);
        } else {
          instanceDecorators.push(decoratorStmt);
        }
      }
      if (
        prop.kind !== PropertyKind.ClassStaticBlock &&
        (prop.flags & (1 << PropertyFlag.IsMethod)) === 0 &&
        (prop.key === null || prop.key.data.kind !== ExprTag.EPrivateIdentifier) &&
        isDecorated
      ) {
        // remove decorated fields without initializers to avoid assigning undefined.
        const initializer = prop.initializer;
        if (initializer === null) continue;
        let target: Expr;
        if ((prop.flags & (1 << PropertyFlag.IsStatic)) !== 0) {
          const className = sClass.class_.className!;
          const classRef = className.ref;
          recordUsage(p, classRef);
          target = newExprEIdentifier(p, eIdentifierInit(classRef), className.loc);
        } else {
          target = newExprEThis(p, prop.key!.loc);
        }
        const key = prop.key!;
        const data = key.data;
        if (data.kind === ExprTag.EString && data.value.isUtf8() && (prop.flags & (1 << PropertyFlag.IsComputed)) === 0) {
          const s = data.value;
          target = newExprEDot(p, new EDot(target, s.data, key.loc, NoOptionalChain.None, false, CallUnwrap.Never, false), key.loc);
        } else {
          target = newExprEIndex(p, new EIndex(key, target, NoOptionalChain.None, false), key.loc);
        }
        // remove fields with decorators from class body. Move static members outside of class.
        if ((prop.flags & (1 << PropertyFlag.IsStatic)) !== 0) {
          staticMembers.push(Stmt.assign(target, initializer));
        } else {
          instanceMembers.push(Stmt.assign(target, initializer));
        }
        continue;
      }
      classProperties.push(prop);
    }
    sClass.class_.properties = fixedOf(classProperties);
    if (instanceMembers.length !== 0) {
      if (constructorFunction !== null) {
        let cf: EFunction = constructorFunction;
        // `body.stmts` is an arena-owned `StoreSlice<Stmt>`.
        const oldStmts = cf.func.body.stmts;
        // statements coming from class body inserted after super call or beginning of constructor,
        // where a directive prologue still comes first.
        let superIndex: usize | null = null;
        for (let index = 0; index < oldStmts.length; index++) {
          const item = oldStmts[index];
          const data = item.data;
          let holds = false;
          if (data.kind === StmtTag.SExpr) {
            const se = data.value;
            const data2 = se.value.data;
            if (data2.kind === ExprTag.ECall) {
              const c = data2.value;
              const data3 = c.target.data;
              if (data3.kind === ExprTag.ESuper) holds = true;
            }
          }
          if (!holds) continue;
          superIndex = index;
          break;
        }
        const i = superIndex !== null ? superIndex + 1 : leadingDirectiveCount(oldStmts);
        const constructorStmts: Stmt[] = [];
        append(constructorStmts, fixedOf(oldStmts, 0, i));
        append(constructorStmts, instanceMembers);
        append(constructorStmts, fixedOf(oldStmts, i));
        cf.func.body = cf.func.body.withStmts(fixedOf(constructorStmts));
      } else {
        // Rebuild the property list with the new entry at index 0
        const oldProps = sClass.class_.properties;
        const oldLen = oldProps.length;
        const properties: Property[] = [];
        const constructorStmts: Stmt[] = [];
        if (sClass.class_.extends_ !== null) {
          const target = newExprESuper(p, stmt.loc);
          const argumentsRef = newSymbol(p, SymbolKind.Unbound, ARGUMENTS_STR);
          p.currentScope.generated.push(argumentsRef);
          const spreadInner = newExprEIdentifier(p, eIdentifierInit(argumentsRef), stmt.loc);
          const super_ = newExprESpread(p, new ESpread(spreadInner), stmt.loc);
          const args = fixedOf([super_]);
          const callValue = newExprECall(
            p,
            new ECall(target, args, NoOptionalChain.None, CallKind.AsPrinted, -1, CallUnwrap.Never, false),
            stmt.loc,
          );
          constructorStmts.push(new Stmt(stmt.loc, { kind: StmtTag.SExpr, value: new SExpr(callValue, false) }));
        }
        append(constructorStmts, instanceMembers);
        const keyExpr = newExprEString(p, EString.fromStatic(BYTES_CONSTRUCTOR), stmt.loc);
        const valueExpr = newExprEFunction(
          p,
          new EFunction(
            new Fn(null, -1, NO_ARGS, new FnBody(stmt.loc, fixedOf(constructorStmts)), NO_REF, ENUM_SET_FUNCTION_NONE, {
              kind: MetadataKind.MNone,
            }),
          ),
          stmt.loc,
        );
        properties.push(
          new Property(null, PropertyKind.Normal, 1 << PropertyFlag.IsMethod, null, NO_EXPRS, keyExpr, valueExpr, {
            kind: MetadataKind.MNone,
          }),
        );
        append(properties, oldProps);
        sClass.class_.properties = fixedOf(properties);
      }
    }
    let stmtsCount: usize = 1 + staticMembers.length + instanceDecorators.length + staticDecorators.length;
    const isDecorated = sClass.class_.tsDecorators.length !== 0 || constructorParamDecorators.length !== 0;
    if (isDecorated) stmtsCount++;
    const stmts: Stmt[] = [];
    stmts.push(stmt);
    append(stmts, staticMembers);
    append(stmts, instanceDecorators);
    append(stmts, staticDecorators);
    if (isDecorated) {
      const decorators = sClass.class_.tsDecorators;
      sClass.class_.tsDecorators = NO_EXPRS;
      let array: Expr[] = [];
      append(array, decorators);
      append(array, constructorParamDecorators);
      if (p.options.features.emitDecoratorMetadata) {
        if (constructorFunction !== null) {
          const cf: EFunction = constructorFunction;
          // design:paramtypes
          const constructorArgs = cf.func.args;
          let args1: Expr;
          if (constructorArgs.length !== 0) {
            const paramArray = madeFixed(constructorArgs.length, () => Expr.initial());
            for (let i = 0; i < constructorArgs.length; i++) {
              const ca = constructorArgs[i];
              paramArray[i] = serializeMetadata(p, ca.tsMetadata);
            }
            const items = paramArray;
            args1 = newExprEArray(p, new EArray(items, -1, false, false, false, -1), -1);
          } else {
            args1 = newExprEArray(p, new EArray(NO_EXPRS, -1, false, false, false, -1), -1);
          }
          const label = newExprEString(p, EString.fromStatic(BYTES_DESIGN_COLON_PARAMTYPES), -1);
          const argsSlice = fixedOf<Expr>([label, args1]);
          const args = argsSlice;
          array.push(callRuntime(p, stmt.loc, BYTES___LEGACYMETADATATS, args));
        }
      }
      const className = sClass.class_.className!;
      const classRef = className.ref;
      const arrayExpr = newExprEArray(p, new EArray(fixedOf(array), -1, false, false, false, -1), stmt.loc);
      const classIdent = newExprEIdentifier(p, eIdentifierInit(classRef), className.loc);
      const argsSlice = fixedOf<Expr>([arrayExpr, classIdent]);
      const args = argsSlice;
      const lhs = newExprEIdentifier(p, eIdentifierInit(classRef), className.loc);
      const rhs = callRuntime(p, stmt.loc, BYTES___LEGACYDECORATECLASSTS, args);
      stmts.push(Stmt.assign(lhs, rhs));
      recordUsage(p, classRef);
      recordUsage(p, classRef);
    }
    it2 = fixedOf(stmts);
  } else {
    const expr = stmtorexpr.value;
    it2 = fixedOf<Stmt>([new Stmt(expr.loc, { kind: StmtTag.SExpr, value: new SExpr(expr, false) })]);
  }
  return it2;
}
