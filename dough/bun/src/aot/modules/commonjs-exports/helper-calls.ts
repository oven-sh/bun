"use on demand";
"use among threads";
import { ThrownUsize, anyFrom } from "../../../../rust/lists.ts";
import { type Aim, aim } from "../../../../rust/pointers.ts";
import { Vec, pinned, searchBy } from "../../../../rust/vec.ts";
import { subarray } from "dough";
import { type ResolvedBuiltins, ResolvedKind } from "../../builtins/resolve.ts";
import { Mutability } from "../../builtins/table/entries.ts";
import type { KnownHelpers } from "../../known-helpers.ts";
import type { KnownFunction } from "../../known-helpers/find.ts";
import { Helper, Shape, shapeHelper as knownHelpersPublishedShapeHelper } from "../../known-helpers/published.ts";
import { type StoredName, StoredNameKind, namesExportsOfInnerModule, storedNameName } from "./summary.ts";
import type { BindInput } from "../index.ts";
import { FileText } from "../order.ts";
import type { InnerModule, WrappedModules } from "../wrapped.ts";
import { DescribedPartKind, WrittenDescriptor } from "../written-descriptor.ts";
import { BuiltinId } from "../../../codegen/aot-builtin-ids.ts";
import { u32Cmp } from "../../../common/answers.ts";
import { type SemaAtom, esModule } from "../../../sema/atom.ts";
import {
  type BoundInInArena,
  DeclKind,
  FnOwnerKind,
  type Parent,
  ParentKind,
  type SymbolId,
  getValueOfParent,
  symbolIdCmp,
} from "../../../sema/bind/index.ts";
import { type Binding, BindingInitializerKind, BindingTag, CommonJsVariable, equalsBinding } from "../../../sema/bind/runtime.ts";
import type { FileAnalysis } from "../../../sema/file-analysis.ts";
import { type Constant, ConstantKind, FoldedValueKind, equalsConstant } from "../../../sema/fold.ts";
import {
  Chain,
  type ExprId,
  ExprKindTag,
  FnKind,
  type PropId,
  PropKeyKind,
  PropKind,
  type Span,
  type StmtId,
  StmtKindTag,
  exprIdFrom,
  exprIdIsSome,
  exprIdSome,
  propIdFrom,
  stmtIdIsSome,
} from "../../../sema/hir.ts";
import { fileInSkipTypeAssertions, fileInTypeAssertionOperand } from "../../../sema/hir/expr-flags.ts";
import { fileInRuntimePropertyKey } from "../../../sema/hir/runtime-syntax.ts";
import { ImportSiteKindTag } from "../../../sema/import-sites.ts";
import { type FileInInArena, NodeDataKind } from "../../../sema/node.ts";
import type { FileId, Files } from "../../../sema/program.ts";
import { sharedSortUnstableByKey } from "../../../sema/util.ts";

export class CallReader implements Value {
  constructor(
    readonly files: Files,
    public file: FileId,
    readonly hir: Pinned<FileInInArena>,
    readonly bound: Pinned<BoundInInArena>,
    readonly analysis: Pinned<FileAnalysis>,
    readonly builtins: Pinned<ResolvedBuiltins>,
    readonly bind: Pinned<BindInput>,
    readonly helpers: Pinned<KnownHelpers>,
    readonly wrapped: WrappedModules,
    readonly inner: Pinned<InnerModule> | null,
    readonly statement: StmtId,
    readonly names: Pinned<Vec<StoredName>>,
    readonly marker: Aim<boolean | null>,
  ) {}

  readCall(this: Pinned<CallReader>, node: ExprId): true | null {
    const plainCall = this.findPlainCall(node);
    if (plainCall === null) return null;
    const [callee, arguments_] = plainCall;
    if (this.findExpressionStatement(node) !== this.statement) return this.readToCommonJs(node, callee, arguments_.all());
    const builtin = this.findLockedBuiltin(callee);
    if (builtin !== null) {
      if (builtin === BuiltinId.ObjectDefineProperty || builtin === BuiltinId.ReflectDefineProperty)
        return this.readDefineProperty(arguments_.all());
      if (builtin === BuiltinId.ObjectAssign) return this.readObjectAssign(arguments_.all());
      return null;
    }
    const known = this.findHelper(callee);
    if (known === null) return null;
    switch (knownHelpersPublishedShapeHelper(known.shape)) {
      case Helper.Export:
        return this.readExport(known.shape, arguments_.all());
      case Helper.ExportStar:
        return this.readExportStar(arguments_.all());
      case Helper.ReExport:
        return this.readReExport(arguments_.all());
      case Helper.CreateBinding:
        return this.readCreateBinding(known, arguments_.all());
      case Helper.MarkAsModule:
        return this.readMarkAsModule(arguments_.all());
      default:
        return null;
    }
  }

  parent(this: Pinned<CallReader>, expression: ExprId): [ExprId, Parent] {
    let outermost: ExprId = expression;
    for (;;) {
      const parent = this.bound.parentOfExpr(outermost);
      if (parent.kind === ParentKind.Expr && fileInTypeAssertionOperand(this.hir, parent.value) === outermost) outermost = parent.value;
      else return [outermost, parent];
    }
  }

  findExpressionStatement(this: Pinned<CallReader>, expression: ExprId): StmtId | null {
    const parent = this.parent(expression)[1];
    if (parent.kind === ParentKind.Stmt) {
      const holder = parent.value;
      if (stmtIdIsSome(holder) && this.hir.stmts[holder].kind.kind === StmtKindTag.Expr) return holder;
    }
    return null;
  }

  isTopLevelStatement(this: Pinned<CallReader>, expression: ExprId): boolean {
    const statement = this.findExpressionStatement(expression);
    return statement !== null && this.bound.parentOfStmt(statement).kind === ParentKind.File;
  }

  findPlainCall(this: Pinned<CallReader>, node: ExprId): [ExprId, Pinned<Vec<ExprId>>] | null {
    const hir = this.hir;
    const exprId = exprIdSome(node);
    if (exprId === null) return null;
    const kind = hir.exprs[exprId].kind;
    if (kind.kind !== ExprKindTag.Call) return null;
    const call = kind.value;
    const call2 = hir.calls[call];
    const range = call2.args.range();
    const all = hir.ids;
    const [from, to] = range;
    const arguments_ = pinned(new Vec<u32>(64));
    arguments_.reserve(Math.max(to - from, 0));
    for (let i = from; i < to; i++) arguments_.push(exprIdFrom(all[i]));
    const hasSpread = arguments_.all().some(x => {
      return hir.exprs[x].kind.kind === ExprKindTag.Spread;
    });
    return call2.chain === Chain.No && !hasSpread ? [call2.callee, arguments_] : null;
  }

  findLockedBuiltin(this: Pinned<CallReader>, callee: ExprId): BuiltinId | null {
    const callee2 = fileInSkipTypeAssertions(this.hir, callee);
    const ofPureExpr = this.builtins.ofPureExpr(callee2);
    if (ofPureExpr === null) return null;
    if (ofPureExpr.kind === ResolvedKind.Builtin) {
      const path = ofPureExpr.value;
      if (path.mutability === Mutability.AlwaysLocked) return path.id;
    }
    return null;
  }

  findHelper(this: Pinned<CallReader>, callee: ExprId): Pinned<KnownFunction> | null {
    "use inline";
    return this.helpers.certainCallee(this.files, this.file, callee) ?? this.wrapped.helperOfMember(this.files, this.file, callee);
  }

  isExportsObject(this: Pinned<CallReader>, expression: ExprId): boolean {
    const expression2 = fileInSkipTypeAssertions(this.hir, expression);
    const inner = this.inner;
    if (inner !== null) return namesExportsOfInnerModule(this.hir, this.bound, inner, expression2);
    const kind = this.hir.exprs[expression2].kind;
    const isExportsName =
      kind.kind === ExprKindTag.Ident &&
      equalsBinding(this.bound.binding(expression2), { kind: BindingTag.CommonJs, value: CommonJsVariable.Exports });
    const builtin = this.builtins.builtinOfExpression(expression2);
    return isExportsName || builtin === BuiltinId.ModuleObjectExports;
  }

  findConstant(this: Pinned<CallReader>, expression: ExprId): Constant | null {
    const expression2 = fileInSkipTypeAssertions(this.hir, expression);
    const constant = this.analysis.decisions.constant(this.hir, expression2);
    if (constant.kind === FoldedValueKind.Constant) {
      const constant2 = constant.value;
      return constant2;
    }
    return null;
  }

  isTrueConstant(this: Pinned<CallReader>, value: ExprId): boolean {
    "use inline";
    const constant = this.findConstant(value);
    return constant !== null && equalsConstant(constant, { kind: ConstantKind.Boolean, value: true });
  }

  canBeVariable(this: Pinned<CallReader>, name: SemaAtom): boolean {
    "use inline";
    return this.bind.isPlainName(name);
  }

  findPlainName(this: Pinned<CallReader>, key: ExprId): SemaAtom | null {
    const constant = this.findConstant(key);
    if (constant === null) return null;
    if (constant.kind === ConstantKind.String) {
      const name = constant.value;
      if (this.canBeVariable(name)) return name;
    }
    return null;
  }

  findNameOfProperty(this: Pinned<CallReader>, property: PropId): SemaAtom | null {
    const propertyKey = fileInRuntimePropertyKey(this.hir, property);
    if (propertyKey.kind === PropKeyKind.Name) {
      const name = propertyKey.value;
      if (this.canBeVariable(name)) return name;
    }
    return null;
  }

  isMethod(this: Pinned<CallReader>, value: ExprId): boolean {
    "use inline";
    const kind = this.hir.exprs[value].kind;
    if (kind.kind === ExprKindTag.Fn) {
      const function_ = kind.value;
      if (this.hir.fns[function_].kind === FnKind.Method) return true;
    }
    return false;
  }

  mayAlreadyExist(this: Pinned<CallReader>, name: SemaAtom): boolean {
    return this.names.all().some(x => {
      const atom = storedNameName(x);
      return atom === null || atom === name;
    });
  }

  addGetter(this: Pinned<CallReader>, name: SemaAtom, getter: ExprId, isEnumerable: boolean): true | null {
    const written = fileInSkipTypeAssertions(this.hir, getter);
    if (this.hir.exprs[written].kind.kind !== ExprKindTag.Fn) return null;
    this.names.push({ kind: StoredNameKind.Getter, name, statement: this.statement, getter, isEnumerable });
    return true;
  }

  addGettersOfLiteral(this: Pinned<CallReader>, shape: Shape, literal: ExprId): true | null {
    const hir = this.hir;
    const kind = hir.exprs[fileInSkipTypeAssertions(hir, literal)].kind;
    if (kind.kind !== ExprKindTag.Object) return null;
    const properties = kind.value;
    this.names.reserve(properties.len);
    const from = properties.start;
    const end = (properties.start + properties.len) >>> 0;
    for (let i = from; i < end; i++) {
      const id = propIdFrom(i);
      const property = hir.props[id];
      if (shape === Shape.ExportGettersOfLiteral) {
        if (property.kind !== PropKind.Getter) return null;
      } else {
        const kind = property.kind;
        if (!(kind === PropKind.Init || kind === PropKind.Method)) return null;
      }
      const name = this.findNameOfProperty(id);
      if (name === null) return null;
      if (this.addGetter(name, property.value, true) === null) return null;
    }
    return true;
  }

  addValuesOfLiteral(this: Pinned<CallReader>, properties: Span<PropId>): true | null {
    const hir = this.hir;
    this.names.reserve(properties.len);
    const from = properties.start;
    const end = (properties.start + properties.len) >>> 0;
    for (let i = from; i < end; i++) {
      const id = propIdFrom(i);
      const property = hir.props[id];
      const kind = property.kind;
      if (!(kind === PropKind.Init || kind === PropKind.Shorthand)) return null;
      const name = this.findNameOfProperty(id);
      if (name === null) return null;
      this.names.push({ kind: StoredNameKind.Value, name, statement: this.statement, value: property.value });
    }
    return true;
  }

  findSiteOfRequire(this: Pinned<CallReader>, source: ExprId): u32 | null {
    const hir = this.hir;
    const source2 = fileInSkipTypeAssertions(hir, source);
    const kind = hir.exprs[source2].kind;
    if (kind.kind !== ExprKindTag.Call) return null;
    const call = kind.value;
    const callee = fileInSkipTypeAssertions(hir, hir.calls[call].callee);
    const text = FileText.new(this.files, this.wrapped, this.file);
    if (hir.calls[call].chain !== Chain.No || !text.isFree(callee, CommonJsVariable.Require) || text.getMayReplaceRequire()) return null;
    const site = this.analysis.importSiteOfCall(source2);
    if (site === null) return null;
    const isRequire = this.analysis.importSites[site].kind.kind === ImportSiteKindTag.Require;
    return isRequire ? site >>> 0 : null;
  }

  addAllOf(this: Pinned<CallReader>, source: ExprId): true | null {
    "use inline";
    const site = this.findSiteOfRequire(source);
    if (site === null) return null;
    this.names.push({ kind: StoredNameKind.AllOf, statement: this.statement });
    return true;
  }

  readDefineProperty(this: Pinned<CallReader>, arguments_: Lasting<ExprId[]>): true | null {
    if (arguments_.length !== 3) return null;
    const object = arguments_[0];
    const key = arguments_[1];
    const descriptor = arguments_[2];
    if (!this.isExportsObject(object)) return null;
    const name = this.findPlainName(key);
    if (name === null) return null;
    const decisions = this.analysis.decisions;
    const written = WrittenDescriptor.read(this.hir, decisions, descriptor);
    if (written === null) return null;
    const part = written.part;
    switch (part.kind) {
      case DescribedPartKind.Accessor:
        if (part.getter !== null && part.setter === null) {
          const getter = part.getter;
          const writtenIsEnumerable = written.isEnumerable;
          let isEnumerable: boolean;
          if (writtenIsEnumerable !== null) {
            isEnumerable = writtenIsEnumerable;
          } else {
            if (writtenIsEnumerable === null && this.mayAlreadyExist(name)) return null;
            isEnumerable = false;
          }
          return this.addGetter(name, getter, isEnumerable);
        }
        return null;
      case DescribedPartKind.Data:
        if (part.value !== null) {
          const value = part.value;
          if (name === esModule) {
            const next = this.isTrueConstant(value) || null;
            aim<boolean | null>(this.marker, next);
            return true;
          }
        }
        if (part.value !== null) {
          const value = part.value;
          if (!this.isMethod(value)) {
            this.names.push({ kind: StoredNameKind.Value, name, statement: this.statement, value });
            return true;
          }
        }
        return null;
    }
  }

  readObjectAssign(this: Pinned<CallReader>, arguments_: Lasting<ExprId[]>): true | null {
    if (arguments_.length === 0) return null;
    const object = arguments_[0];
    const sources = subarray(arguments_, 1);
    if (!this.isExportsObject(object)) return null;
    for (const source of sources) {
      const kind = this.hir.exprs[fileInSkipTypeAssertions(this.hir, source)].kind;
      if (kind.kind === ExprKindTag.Object) {
        const properties = kind.value;
        if (this.addValuesOfLiteral(properties) === null) return null;
      } else {
        if (this.addAllOf(source) === null) return null;
        aim<boolean | null>(this.marker, null);
      }
    }
    return true;
  }

  readExport(this: Pinned<CallReader>, shape: Shape, arguments_: Lasting<ExprId[]>): true | null {
    if (arguments_.length !== 2) return null;
    const object = arguments_[0];
    const getters = arguments_[1];
    if (!this.isExportsObject(object)) return null;
    const first = this.names.length;
    if (this.addGettersOfLiteral(shape, getters) === null) return null;
    if (shape === Shape.ExportGettersIfMissing) {
      const before = subarray(this.names.room, 0, first);
      const added = subarray(this.names.room, first, this.names.length);
      const mayExist = (added: StoredName): boolean =>
        before.some(x => storedNameName(x) === null || storedNameName(x) === storedNameName(added));
      if (added.some(x => mayExist(x))) return null;
    }
    if (shape === Shape.ExportMarksModuleAndDefinesGetters) aim<boolean | null>(this.marker, true);
    return true;
  }

  readExportStar(this: Pinned<CallReader>, arguments_: Lasting<ExprId[]>): true | null {
    if (arguments_.length !== 2) return null;
    const source = arguments_[0];
    const object = arguments_[1];
    if (!this.isExportsObject(object)) return null;
    return this.addAllOf(source);
  }

  readReExport(this: Pinned<CallReader>, arguments_: Lasting<ExprId[]>): true | null {
    if (!(arguments_.length === 2 || arguments_.length === 3)) return null;
    const target = arguments_[0];
    const source = arguments_[1];
    const second: ExprId | null = 2 < arguments_.length ? arguments_[2] : null;
    if (!this.isExportsObject(target) && !(second !== null && this.isExportsObject(second))) return null;
    return this.addAllOf(source);
  }

  readCreateBinding(this: Pinned<CallReader>, known: Pinned<KnownFunction>, arguments_: Lasting<ExprId[]>): true | null {
    if (!(arguments_.length === 3 || arguments_.length === 4)) return null;
    const object = arguments_[0];
    const source = arguments_[1];
    const key = arguments_[2];
    if (!(known.shape === Shape.CreateBindingDefinesGetter && known.functions.length === 2)) return null;
    const getter = known.functions[1];
    const owner = this.bound.fns[getter].owner;
    if (owner.kind !== FnOwnerKind.Expr) return null;
    const ownerGetter = owner.value;
    if (!this.isExportsObject(object) || this.isExportsObject(source)) return null;
    const renamed: ExprId | null = 3 < arguments_.length ? arguments_[3] : null;
    let renamed2: ExprId | null;
    if (renamed !== null) {
      const constant = this.findConstant(renamed);
      renamed2 = !(constant !== null && constant.kind === ConstantKind.Undefined) ? renamed : null;
    } else {
      renamed2 = null;
    }
    const name = this.findPlainName(renamed2 ?? key);
    if (name === null) return null;
    return this.addGetter(name, ownerGetter, true);
  }

  readMarkAsModule(this: Pinned<CallReader>, arguments_: Lasting<ExprId[]>): true | null {
    "use inline";
    if (arguments_.length !== 1) return null;
    const object = arguments_[0];
    if (!this.isExportsObject(object)) return null;
    aim<boolean | null>(this.marker, true);
    return true;
  }

  isStoredAsExports(this: Pinned<CallReader>, call: ExprId): boolean {
    const parent = this.parent(call);
    if (parent[1].kind === ParentKind.Expr) {
      const stored = parent[0];
      const user = getValueOfParent(parent[1]);
      if (exprIdIsSome(user)) {
        const kind = this.hir.exprs[user].kind;
        if (kind.kind === ExprKindTag.Assign && kind.op === 255) {
          const target = kind.target;
          if (kind.value === stored && this.isExportsObject(target)) return true;
        }
        return false;
      }
    }
    if (parent[1].kind === ParentKind.Stmt) {
      const user = getValueOfParent(parent[1]);
      if (stmtIdIsSome(user)) {
        if (this.hir.stmts[user].kind.kind === StmtKindTag.ExportAssign) return true;
        return false;
      }
    }
    return false;
  }

  findNewEmptyObject(this: Pinned<CallReader>, name: ExprId): [SymbolId, u32] | null {
    const { hir, bound } = this;
    const name2 = fileInSkipTypeAssertions(hir, name);
    const kind = hir.exprs[name2].kind;
    const binding = bound.binding(name2);
    if (!(kind.kind === ExprKindTag.Ident && binding.kind === BindingTag.Symbol)) return null;
    const symbol = binding.value;
    const bindingInitializer = bound.bindingInitializer(hir, symbol);
    if (bindingInitializer.kind !== BindingInitializerKind.Expression) return null;
    const value = bindingInitializer.value;
    const kind2 = hir.exprs[fileInSkipTypeAssertions(hir, value)].kind;
    if (kind2.kind !== ExprKindTag.Object) return null;
    const properties = kind2.value;
    const parentOfExpr = bound.parentOfExpr(value);
    if (parentOfExpr.kind !== ParentKind.VarInit) return null;
    const declaration = parentOfExpr.value;
    const isKnown =
      properties.isEmpty() &&
      bound.isStableBinding(symbol) &&
      !bound.isVisibleToEval(symbol) &&
      bound.parentOfStmt(bound.varStmt[declaration]).kind === ParentKind.File;
    return isKnown ? [symbol, hir.exprs[value].end] : null;
  }

  readToCommonJs(this: Pinned<CallReader>, node: ExprId, callee: ExprId, arguments_: Lasting<ExprId[]>): true | null {
    const { hir, bound, analysis } = this;
    if (arguments_.length !== 1) return null;
    const copied = arguments_[0];
    if (this.inner !== null) return null;
    const helper2 = this.findHelper(callee);
    if (helper2 === null) return null;
    if (helper2.shape !== Shape.ToCommonJsCopiesOntoNewMarkedObject || !this.isStoredAsExports(node)) return null;
    const newEmptyObject = this.findNewEmptyObject(copied);
    if (newEmptyObject === null) return null;
    const [newEmptyObjectCopied, createdAt] = newEmptyObject;
    const copied2: Binding = { kind: BindingTag.Symbol, value: newEmptyObjectCopied };
    const list = hir.importEquals;
    const end = (list !== null ? list.all() : []).length;
    const all = bound.runtime.implicitReferences();
    if (hir.exprs[node].pos < createdAt) return null;
    let found: boolean = false;
    outer: {
      for (let item = 0; item < end; item++) {
        const name = bound.declaredSymbol({ kind: DeclKind.ImportEquals, value: item });
        const isEvaluated = searchBy(analysis.unusedImportSymbols, x => symbolIdCmp(x, name)) instanceof ThrownUsize;
        const binding = isEvaluated ? bound.entityRootBinding(item) : null;
        if (binding === null) continue;
        if (equalsBinding(binding, copied2)) {
          found = true;
          break outer;
        }
      }
      for (const item of all) {
        const node = item.node;
        if (node.kind === NodeDataKind.Expr && analysis.decisions.isDeadExpr(node.value)) continue;
        if (equalsBinding(item.binding, copied2)) {
          found = true;
          break outer;
        }
      }
    }
    if (found) return null;
    const copy_ = hir.stmts[this.statement];
    const literals = pinned(new Vec<[u32, Shape, u32]>(64));
    const end2 = hir.exprs.length;
    for (let mention = 0; mention < end2; mention++) {
      if (!bound.isEvaluatedIdent(mention) || !equalsBinding(bound.binding(mention), copied2) || analysis.decisions.isDeadExpr(mention))
        continue;
      const parent = this.parent(mention);
      if (parent[1].kind !== ParentKind.Expr) return null;
      const argument = parent[0];
      const user = getValueOfParent(parent[1]);
      if (user === node) continue;
      const plainCall = this.findPlainCall(user);
      if (plainCall === null) return null;
      const [callee, plainCallArguments] = plainCall;
      if (
        !(plainCallArguments.length > 0 && plainCallArguments.room[0] === argument) ||
        hir.exprs[user].pos < createdAt ||
        !this.isTopLevelStatement(user)
      )
        return null;
      const helper2 = this.findHelper(callee);
      if (helper2 === null) return null;
      const shape = helper2.shape;
      const shapeHelper = knownHelpersPublishedShapeHelper(shape);
      if (shapeHelper === Helper.Export && plainCallArguments.length === 2) {
        const literal = plainCallArguments.room[1];
        if (hir.exprs[user].end <= copy_.start) {
          literals.push([hir.exprs[user].pos, shape, literal]);
          continue;
        }
      }
      if (!(shapeHelper === Helper.ReExport && hir.exprs[user].pos >= copy_.loc.end)) return null;
    }
    sharedSortUnstableByKey(literals.all(), entry => entry[0], u32Cmp);
    const first = this.names.length;
    const shapes = literals.all();
    for (const [, shape, literal] of shapes) if (this.addGettersOfLiteral(shape, literal) === null) return null;
    if (anyFrom(first, this.names.length, i => storedNameName(this.names.room[i]) === esModule)) return null;
    aim<boolean | null>(this.marker, true);
    return true;
  }
}
