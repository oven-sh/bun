"use on demand";
"use among threads";
import { Buf, concat, listed } from "../../../rust/buf.ts";
import type { Bytes } from "../../../rust/bytes.ts";
import { unreachable } from "../../../rust/core.ts";
import { numberIsSignNegative } from "../../../rust/formatting.ts";
import { Records } from "../../../rust/records.ts";
import { Vec, pinned, roomy, vecOf } from "../../../rust/vec.ts";
import { ch, letters, rawEquals, subarray } from "dough";
import { itoa } from "../../bun-core/fmt.ts";
import "../../model/rustc-hash.ts";
import { HashSet } from "../../model/std/collections/hash/set.ts";
import {
  ATOM_NONE,
  type Interner,
  KNOWN_default,
  KNOWN_process,
  KNOWN_type,
  OfU32,
  type SemaAtom,
  __proto__,
  esModule,
  exports as atomExports,
  module as atomModule,
  require as atomRequire,
} from "../atom.ts";
import { sliceIn } from "../fold.ts";
import {
  type BinOp,
  Call,
  type CallId,
  Chain,
  EXPR_ID_NONE,
  Export,
  ExportSpec,
  type ExprId,
  type ExprKind,
  ExprKindTag,
  FileKind,
  NameKind,
  PatKindTag,
  Prop,
  type PropId,
  PropKeyKind,
  PropKind,
  ResolutionMode,
  STMT_ID_NONE,
  Span,
  type StmtId,
  StmtKindTag,
  TYPE_NODE_ID_NONE,
  TextRange,
  UnOp,
  VarDecl,
  type VarDeclId,
  VarKind,
  fileInAddCall,
  fileInAddProps,
  fileInAddVarDecl,
  fileInDefault,
  fileInDot,
  fileInExpr,
  fileInIntoArena,
  fileInList,
  fileInNumber,
  fileInPat,
  fileInStmt,
} from "../hir.ts";
import {
  type DataModule,
  DataModuleKind,
  DataModuleTree,
  type DataValue,
  DataValueKind,
  DatabasePlace,
  FOLDER_OF_DATABASE,
  type HostValue,
  HostValueKind,
} from "../hir-from-data.ts";
import { EXPR_FLAGS_RESOLVED_AT_RUNTIME, fileInAddFlags } from "../hir/expr-flags.ts";
import { FileInGrowable } from "../node.ts";

const LOCAL_NAMES_TABLE: Bytes = listed([ch("_")]);

export function build(module: DataModule, atoms: Pinned<Interner>): DataModuleTree {
  "use inline";
  const builder = pinned(new Builder(javascriptModuleFile(), atoms, new Vec<[u32, HostValue]>(), /* hasWrittenTemporal */ false));
  const statements = pinned(builder.statements(module));
  return builder.finish(statements.all());
}

function javascriptModuleFile(): FileInGrowable {
  const base = fileInDefault();
  return new FileInGrowable(
    base.exprs.moved(),
    base.stmts.moved(),
    base.types.moved(),
    base.fns.moved(),
    base.members.moved(),
    FileKind.Tsx,
    /* isJs */ true,
    base.isFlow,
    base.checkDirective,
    base.isForcedModule,
    base.isScriptForProject,
    base.isScriptWithCode,
    base.runsBesideLoader,
    base.unknownImportsOfTexts.moved(),
    base.importedRequires.moved(),
    base.placesOfImportedRequires.moved(),
    base.importedConstants.moved(),
    base.textsOfDataFiles.moved(),
    base.importedFileChangers.moved(),
    base.textsOfOtherFiles.moved(),
    base.exportsThatOthersTouch.moved(),
    base.textsWrittenByLoader.moved(),
    base.functionsWrittenByLoader.moved(),
    base.replacedEvaluations.moved(),
    base.knownEvaluations.moved(),
    base.settledEvals.moved(),
    base.copiedFactories.moved(),
    /* hasModuleSyntax */ true,
    base.hasErrors,
    base.ranOutOfStack,
    base.decorators.moved(),
    base.legacyDecorators,
    base.mayBindAParameterTwice,
    base.rareSyntax,
    base.diagnostics.moved(),
    base.hasParseDiagnostics,
    base.syntaxErrors,
    base.errorPos,
    base.sourceLen,
    base.text,
    base.body,
    base.references.moved(),
    base.commentDirectives.moved(),
    base.ignoreComments.moved(),
    base.comments.moved(),
    base.mentioned.moved(),
    base.withBodies.moved(),
    base.detachedSemicolons.moved(),
    base.bodyStarts.moved(),
    base.afterSkipped.moved(),
    base.modifiersOfParams.moved(),
    base.modifiersOfStmts.moved(),
    base.modifiersOfProps.moved(),
    base.unclosedLiterals.moved(),
    base.strayDecorators.moved(),
    base.specifierUses.moved(),
    base.deferredImportCalls.moved(),
    base.importCallTypeArgs.moved(),
    base.importAttributes.moved(),
    base.specifierExpressions.moved(),
    base.exportsFromExpressions.moved(),
    base.parens.moved(),
    base.nonNullEnds.moved(),
    base.farNames.moved(),
    base.taggedTemplates.moved(),
    base.jsxExpressions.moved(),
    base.jsxPragmas.copy(),
    base.jsdocComments.moved(),
    base.jsdocAsterisks.moved(),
    base.jsdocHosts.moved(),
    base.jsdocTypes.moved(),
    base.jsdocModifiers.moved(),
    base.jsdocMemberComments.moved(),
    base.jsdocParamErrors.moved(),
    base.functionsWithParamTags.moved(),
    base.unmatchedAugmentsTags.moved(),
    base.ids.moved(),
    base.numbers.moved(),
    base.pats.moved(),
    base.patProps.moved(),
    base.patElems.moved(),
    base.params.moved(),
    base.typeParams.moved(),
    base.classes.moved(),
    base.interfaces.moved(),
    base.aliases.moved(),
    base.enums.moved(),
    base.enumMembers.moved(),
    base.modules.moved(),
    base.props.moved(),
    base.varDecls.moved(),
    base.calls.moved(),
    base.cases.moved(),
    base.jsx.moved(),
    base.imports.moved(),
    base.importSpecs.moved(),
    base.importEquals.moved(),
    base.exports.moved(),
    base.exportSpecs.moved(),
    base.tupleElems.moved(),
    base.mapped.moved(),
    base.modifiers.moved(),
    base.names.moved(),
    base.bases.slice(),
    base.lazy.moved(),
    base.keywordIdentifierPositions.moved(),
    base.exprFlags.moved(),
    base.templateParts.moved(),
    base.templatePartStarts.moved(),
    base.jsxAttributeTexts.moved(),
    base.exportStarAttributes.moved(),
    base.bigintNames.moved(),
    /* isStrict */ true,
    /* isStrictBySyntax */ true,
  );
}

function builderProperty(key: SemaAtom, nameKind: NameKind, value: ExprId): Prop {
  return new Prop(
    PropKind.Init,
    { kind: PropKeyKind.Name, value: key },
    nameKind,
    value,
    /* pos */ 0,
    /* start */ 0,
    /* end */ 0,
    /* postfixToken */ 0,
  );
}

function dataKeyKind(key: SemaAtom): NameKind {
  "use inline";
  if (key === __proto__) return NameKind.ComputedString;
  return NameKind.StringLiteral;
}

const enum CompositeKind {
  Array,
  Object,
}
type Composite =
  | { readonly kind: CompositeKind.Array; readonly value: Lasting<DataValue[]> }
  | { readonly kind: CompositeKind.Object; readonly value: Lasting<[SemaAtom, DataValue][]> };

class Frame implements Value {
  constructor(
    public composite: Composite,
    public nextChild: usize,
    public childIdsStart: usize,
  ) {}

  moved(): Frame {
    return new Frame(this.composite, this.nextChild, this.childIdsStart);
  }

  become(this: Pinned<Frame>, other: Frame): void {
    this.composite = other.composite;
    this.nextChild = other.nextChild;
    this.childIdsStart = other.childIdsStart;
  }

  static new(composite: Composite, childIdsStart: usize): Frame {
    return new Frame(composite, 0, childIdsStart);
  }

  takeChild(this: Pinned<Frame>): DataValue | null {
    const composite = this.composite;
    let child: DataValue | null;
    if (composite.kind === CompositeKind.Array) {
      const elements = composite.value;
      const at = this.nextChild;
      child = at < elements.length ? elements[at] : null;
    } else {
      const properties = composite.value;
      const at = this.nextChild;
      const property = at < properties.length ? properties[at] : null;
      child = property !== null ? property[1] : null;
    }
    this.nextChild++;
    return child;
  }
}

class Builder implements Value {
  constructor(
    public file: FileInGrowable,
    readonly atoms: Pinned<Interner>,
    readonly hostValues: Inline<Pinned<Vec<[ExprId, HostValue]>>>,
    public hasWrittenTemporal: boolean,
  ) {}

  statements(this: Pinned<Builder>, module: DataModule): Vec<StmtId> {
    switch (module.kind) {
      case DataModuleKind.Value:
        if (!module.exportsKeys) {
          const default2 = this.hostValue(module.default_);
          return vecOf<u32>([this.exportDefault(default2)]);
        }
        if (module.exportsKeys as boolean) {
          const default_ = module.default_;
          if (default_.kind === DataValueKind.Object) {
            const properties = default_.value;
            return this.objectExports(default_, properties);
          }
          return this.defaultExportWithMarker(default_);
        }
        unreachable();
      case DataModuleKind.MarkedDefault: {
        const default_ = module.value;
        return this.defaultExportWithMarker(default_);
      }
      case DataModuleKind.RuntimeRequire:
        return vecOf<u32>([this.exportDefault(this.runtimeRequire(module.specifier, module.loaderType, module.member))]);
      case DataModuleKind.NativeAddon:
        return this.nativeAddon(module.path);
      case DataModuleKind.CompiledC:
        return this.compiledC(module.path, module.functions);
      case DataModuleKind.EmbeddedFile: {
        const path = this.expr({ kind: ExprKindTag.String, value: module.path });
        fileInAddFlags(this.file, path, EXPR_FLAGS_RESOLVED_AT_RUNTIME);
        return this.exportDefaultBesideMarker(path);
      }
      case DataModuleKind.FileInPlace: {
        const path = module.value;
        const path2 = this.hostValue(path);
        return this.exportDefaultBesideMarker(path2);
      }
      case DataModuleKind.Database: {
        const { path, place } = module;
        const names = pinned(this.localNames([], 2));
        const databaseName = names.room[0];
        const markerName = names.room[1];
        const database = this.database(path, place);
        const marker = this.expr({ kind: ExprKindTag.True });
        const constants: [[SemaAtom, ExprId], [SemaAtom, ExprId]] = [
          [databaseName, database],
          [markerName, marker],
        ];
        const exports: [[SemaAtom, SemaAtom], [SemaAtom, SemaAtom], [SemaAtom, SemaAtom]] = [
          [databaseName, KNOWN_default],
          [databaseName, this.atoms.intern(letters("db"))],
          [markerName, esModule],
        ];
        return vecOf<u32>([this.constants([constants[0], constants[1]]), this.exportList([exports[0], exports[1], exports[2]])]);
      }
      case DataModuleKind.Page: {
        const kind = this.unary(UnOp.Void, 0);
        const manifest = this.expr(kind);
        this.hostValues.push([manifest, { kind: HostValueKind.Deferred }]);
        return vecOf<u32>([this.exportDefault(manifest)]);
      }
    }
  }

  finish(this: Pinned<Builder>, statements: Lasting<StmtId[]>): DataModuleTree {
    this.file.body = fileInList(this.file, statements);
    const file = fileInIntoArena(this.file, this.atoms.session)[0];
    file.finishNodes();
    return new DataModuleTree(file, sliceIn(this.hostValues.all()));
  }

  hostValue(this: Pinned<Builder>, value: DataValue): ExprId {
    "use inline";
    this.hasWrittenTemporal = false;
    const root = this.value(value);
    if (!this.hasWrittenTemporal) this.hostValues.push([root, { kind: HostValueKind.Data, value }]);
    return root;
  }

  objectExports(this: Pinned<Builder>, object: DataValue, properties: Lasting<[SemaAtom, DataValue][]>): Vec<StmtId> {
    const keys = pinned(new Vec<u32>());
    for (const [item] of properties) {
      if (item === KNOWN_default) continue;
      keys.push(item);
    }
    const names = pinned(this.localNames(properties, 1 + keys.length));
    const objectName = names.room[0];
    const keyNames = subarray(names.room, 1, names.length);
    const exports = pinned(vecOf<[u32, u32]>([[objectName, KNOWN_default]]));
    const all = keys.all();
    const count = Math.min(keyNames.length, all.length);
    for (let i = 0; i < count; i++) exports.push([keyNames[i], all[i]]);
    const object2 = this.hostValue(object);
    const statements = pinned(vecOf<u32>([this.constants([[objectName, object2]])]));
    if (keys.length !== 0) {
      const all = keys.all();
      const count = Math.min(keyNames.length, all.length);
      const reads = pinned(new Vec<[u32, u32]>());
      reads.reserve(count);
      for (let i = 0; i < count; i++) {
        const name = keyNames[i];
        const key = all[i];
        reads.push([name, this.keyRead(objectName, key)]);
      }
      statements.push(this.constants(reads.all()));
    }
    statements.push(this.exportList(exports.all()));
    return statements.moved();
  }

  exportDefaultBesideMarker(this: Pinned<Builder>, default_: ExprId): Vec<StmtId> {
    const markerName = pinned(this.localNames([], 1)).room[0];
    const marker = this.expr({ kind: ExprKindTag.True });
    return vecOf<u32>([this.exportDefault(default_), this.constants([[markerName, marker]]), this.exportList([[markerName, esModule]])]);
  }

  defaultExportWithMarker(this: Pinned<Builder>, default_: DataValue): Vec<StmtId> {
    const names = pinned(this.localNames([], 2));
    const defaultName = names.room[0];
    const markerName = names.room[1];
    const default2 = this.hostValue(default_);
    const marker = this.expr({ kind: ExprKindTag.True });
    const constants = this.constants([
      [defaultName, default2],
      [markerName, marker],
    ]);
    const exports: [[SemaAtom, SemaAtom], [SemaAtom, SemaAtom]] = [
      [defaultName, KNOWN_default],
      [markerName, esModule],
    ];
    return vecOf<u32>([constants, this.exportList([exports[0], exports[1]])]);
  }

  localNames(this: Pinned<Builder>, keys: Lasting<[SemaAtom, DataValue][]>, count: usize): Vec<SemaAtom> {
    const set = pinned(HashSet.default2<SemaAtom, typeof OfU32>(OfU32));
    for (const key of keys) set.insert(key[0]);
    const text = pinned(Buf.of(LOCAL_NAMES_TABLE));
    const all = pinned(new Vec<u32>());
    let count2 = 0;
    for (let i = 0; ; i++) {
      if (count2 >= count) break;
      text.truncate(1);
      text.add(itoa<usize>(i));
      const atomAtom = this.atoms.intern(text.bytes());
      if (set.has(atomAtom)) continue;
      count2++;
      all.push(atomAtom);
    }
    return all.moved();
  }

  value(this: Pinned<Builder>, root: DataValue): ExprId {
    const frames = pinned(new Records<Frame>());
    const childIds = pinned(new Vec<u32>());
    this.visitValue(root, frames, childIds);
    for (;;) {
      const last = frames.length - 1;
      if (frames.length === 0) break;
      const frame = frames.room[last];
      const child = frame.takeChild();
      if (child !== null) {
        this.visitValue(child, frames, childIds);
        continue;
      }
      const { composite, childIdsStart: start } = frame;
      frames.length > 0 ? pinned(frames.pop()) : null;
      const id = this.composite(composite, subarray(childIds.room, start, childIds.length));
      childIds.truncate(start);
      childIds.push(id);
    }
    return childIds.room[0];
  }

  visitValue(this: Pinned<Builder>, value: DataValue, frames: Pinned<Records<Frame>>, childIds: Pinned<Vec<ExprId>>): void {
    let kind: ExprKind;
    switch (value.kind) {
      case DataValueKind.Undefined:
        kind = this.unary(UnOp.Void, 0);
        break;
      case DataValueKind.Null:
        kind = { kind: ExprKindTag.Null };
        break;
      case DataValueKind.Boolean:
        if (value.value as boolean) {
          kind = { kind: ExprKindTag.True };
          break;
        }
        if (!(value.value as boolean)) {
          kind = { kind: ExprKindTag.False };
          break;
        }
        unreachable();
      case DataValueKind.Number: {
        const number = value.value as number;
        if (numberIsSignNegative(+number) && rawEquals(number, number)) {
          kind = this.unary(UnOp.Minus, -number);
          break;
        }
        const number2 = value.value as number;
        kind = { kind: ExprKindTag.Number, value: fileInNumber(this.file, number2) };
        break;
      }
      case DataValueKind.String: {
        const text = value.value;
        kind = { kind: ExprKindTag.String, value: text };
        break;
      }
      case DataValueKind.BigInt: {
        const digits = value.value;
        kind = { kind: ExprKindTag.BigInt, value: digits };
        break;
      }
      case DataValueKind.Temporal: {
        const { class_, text } = value;
        this.hasWrittenTemporal = true;
        const temporal = this.expr({ kind: ExprKindTag.Ident, value: this.atoms.intern(letters("Temporal")) });
        const class2 = this.member(temporal, class_);
        const from = this.member(class2, this.atoms.intern(letters("from")));
        const text2 = this.expr({ kind: ExprKindTag.String, value: text });
        kind = { kind: ExprKindTag.Call, value: this.withCall(from, [text2]) };
        break;
      }
      case DataValueKind.Array: {
        const elements = value.value;
        frames.push(Frame.new({ kind: CompositeKind.Array, value: elements }, childIds.length));
        return;
      }
      case DataValueKind.Object: {
        const properties = value.value;
        frames.push(Frame.new({ kind: CompositeKind.Object, value: properties }, childIds.length));
        return;
      }
    }
    childIds.push(this.expr(kind));
  }

  composite(this: Pinned<Builder>, composite: Composite, childIds: Lasting<ExprId[]>): ExprId {
    let kind: ExprKind;
    if (composite.kind === CompositeKind.Array) {
      kind = { kind: ExprKindTag.Array, value: fileInList<ExprId>(this.file, childIds) };
    } else {
      const properties = composite.value;
      const start = this.file.props.length;
      const count = Math.min(properties.length, childIds.length);
      for (let i = 0; i < count; i++) {
        const key = properties[i][0];
        this.file.props.push(builderProperty(key, dataKeyKind(key), childIds[i]));
      }
      kind = { kind: ExprKindTag.Object, value: Span.new<PropId>(start, properties.length) };
    }
    return this.expr(kind);
  }

  runtimeRequire(this: Pinned<Builder>, specifier: SemaAtom, loaderType: SemaAtom | null, member: SemaAtom | null): ExprId {
    const importMeta = this.expr({ kind: ExprKindTag.ImportMeta });
    const callee = this.member(importMeta, atomRequire);
    const specifier2 = this.expr({ kind: ExprKindTag.String, value: specifier });
    let call: CallId;
    if (loaderType !== null) {
      const options = this.loaderTypeOptions(loaderType);
      call = this.withCall(callee, [specifier2, options]);
    } else {
      call = this.withCall(callee, [specifier2]);
    }
    const call2 = this.expr({ kind: ExprKindTag.Call, value: call });
    fileInAddFlags(this.file, call2, EXPR_FLAGS_RESOLVED_AT_RUNTIME);
    if (member !== null) return this.member(call2, member);
    return call2;
  }

  nativeAddon(this: Pinned<Builder>, path: SemaAtom): Vec<StmtId> {
    const moduleName = pinned(this.localNames([], 1)).room[0];
    const noProps = fileInAddProps(this.file, []);
    const exports = this.expr({ kind: ExprKindTag.Object, value: noProps });
    const props = fileInAddProps(this.file, [builderProperty(atomExports, NameKind.Identifier, exports)]);
    const module = this.expr({ kind: ExprKindTag.Object, value: props });
    const declaration = this.constants([[moduleName, module]]);
    const dlopen = this.atoms.intern(letters("dlopen"));
    const process = this.expr({ kind: ExprKindTag.Ident, value: KNOWN_process });
    const callee = this.member(process, dlopen);
    const module2 = this.expr({ kind: ExprKindTag.Ident, value: moduleName });
    const path2 = this.expr({ kind: ExprKindTag.String, value: path });
    const call = this.withCall(callee, [module2, path2]);
    const call2 = this.expr({ kind: ExprKindTag.Call, value: call });
    const load = fileInStmt(this.file, { kind: StmtKindTag.Expr, value: call2 }, 0);
    const module3 = this.expr({ kind: ExprKindTag.Ident, value: moduleName });
    return vecOf<u32>([declaration, load, this.exportDefault(this.member(module3, atomExports))]);
  }

  compiledC(this: Pinned<Builder>, path: SemaAtom, functions: Lasting<SemaAtom[]> | null): Vec<StmtId> {
    this.file.hasModuleSyntax = false;
    this.file.checkDirective = false;
    const load = functions !== null ? letters("loadEmbedded") : letters("loadEmbeddedAddon");
    const bun = this.expr({ kind: ExprKindTag.Ident, value: this.atoms.intern(letters("Bun")) });
    const ffi = this.member(bun, this.atoms.intern(letters("FFI")));
    const load2 = this.member(ffi, this.atoms.intern(load));
    const path2 = this.expr({ kind: ExprKindTag.String, value: path });
    const call = this.withCall(load2, [path2]);
    let value: ExprId = this.expr({ kind: ExprKindTag.Call, value: call });
    const statements = pinned(roomy<u32>(2));
    if (functions !== null) {
      const listName = pinned(this.localNames([], 1)).room[0];
      statements.push(this.constants([[listName, value]]));
      const props = pinned(roomy<Prop>(functions.length));
      for (let index = 0; index < functions.length; index++) {
        const name = functions[index];
        const obj = this.expr({ kind: ExprKindTag.Ident, value: listName });
        const index2 = fileInNumber(this.file, index);
        const index3 = this.expr({ kind: ExprKindTag.Number, value: index2 });
        const function_ = this.expr({ kind: ExprKindTag.Index, obj, index: index3, chain: Chain.No });
        props.push(builderProperty(name, dataKeyKind(name), function_));
      }
      const props2 = fileInAddProps(this.file, props.all());
      value = this.expr({ kind: ExprKindTag.Object, value: props2 });
    }
    const module = this.expr({ kind: ExprKindTag.Ident, value: atomModule });
    const target = this.member(module, atomExports);
    const op: BinOp | null = null as BinOp | null;
    const store = this.expr({ kind: ExprKindTag.Assign, op: op ?? 255, target, value });
    statements.push(fileInStmt(this.file, { kind: StmtKindTag.Expr, value: store }, 0));
    return statements.moved();
  }

  database(this: Pinned<Builder>, name: SemaAtom, place: DatabasePlace): ExprId {
    const path = this.expr({ kind: ExprKindTag.String, value: name });
    let source: ExprId;
    switch (place) {
      case DatabasePlace.Executable: {
        const readFile = this.memberOfRequiredModule(letters("node:fs"), letters("readFileSync"));
        const call = this.withCall(readFile, [path]);
        source = this.expr({ kind: ExprKindTag.Call, value: call });
        break;
      }
      case DatabasePlace.Disk:
        source = path;
        break;
      default: {
        const holder = pinned(concat(FOLDER_OF_DATABASE, this.atoms.bytes(name)));
        const folder = this.requiredModule(holder.bytes());
        const bun = this.expr({ kind: ExprKindTag.Ident, value: this.atoms.intern(letters("Bun")) });
        const resolve = this.member(bun, this.atoms.intern(letters("resolveSync")));
        const call = this.withCall(resolve, [path, folder]);
        source = this.expr({ kind: ExprKindTag.Call, value: call });
        break;
      }
    }
    const constructor_ = this.memberOfRequiredModule(letters("bun:sqlite"), letters("Database"));
    const call = this.withCall(constructor_, [source]);
    return this.expr({ kind: ExprKindTag.New, value: call });
  }

  memberOfRequiredModule(this: Pinned<Builder>, specifier: Bytes, member: Bytes): ExprId {
    const module = this.requiredModule(specifier);
    return this.member(module, this.atoms.intern(member));
  }

  requiredModule(this: Pinned<Builder>, specifier: Bytes): ExprId {
    const importMeta = this.expr({ kind: ExprKindTag.ImportMeta });
    const require = this.member(importMeta, atomRequire);
    const specifier2 = this.expr({ kind: ExprKindTag.String, value: this.atoms.intern(specifier) });
    const call = this.withCall(require, [specifier2]);
    return this.expr({ kind: ExprKindTag.Call, value: call });
  }

  withCall(this: Pinned<Builder>, callee: ExprId, args: Lasting<ExprId[]>): CallId {
    const args2 = fileInList(this.file, args);
    return fileInAddCall(this.file, new Call(callee, args2, /* typeArgs */ 0xffffffff, /* closePos */ 0, Chain.No, /* isPure */ false));
  }

  loaderTypeOptions(this: Pinned<Builder>, loaderType: SemaAtom): ExprId {
    const option = builderProperty(KNOWN_type, NameKind.Identifier, this.expr({ kind: ExprKindTag.String, value: loaderType }));
    const props = fileInAddProps(this.file, [option]);
    return this.expr({ kind: ExprKindTag.Object, value: props });
  }

  constants(this: Pinned<Builder>, declarations: Lasting<[SemaAtom, ExprId][]>): StmtId {
    const start = this.file.varDecls.length;
    for (const [name, init] of declarations) {
      const pat = fileInPat(this.file, { kind: PatKindTag.Ident, value: name }, 0, 0);
      fileInAddVarDecl(this.file, new VarDecl(pat, TYPE_NODE_ID_NONE, init, VarKind.Const, /* flags */ 0, /* loc */ TextRange.default()));
    }
    const declarations2 = Span.new<VarDeclId>(start, declarations.length);
    return fileInStmt(this.file, { kind: StmtKindTag.Var, value: declarations2 }, 0);
  }

  exportList(this: Pinned<Builder>, items: Lasting<[SemaAtom, SemaAtom][]>): StmtId {
    const export_ = this.file.exports.length;
    const start = this.file.exportSpecs.length;
    for (const item of items) {
      this.file.exportSpecs.push(
        new ExportSpec(
          /* start */ 0,
          /* local */ item[0],
          /* exported */ item[1],
          /* pos */ 0,
          /* typeOnly */ false,
          /* localPos */ 0,
          /* end */ 0,
          export_,
        ),
      );
    }
    this.file.exports.push(
      new Export(
        /* spec */ ATOM_NONE,
        /* hasModuleSpecifier */ false,
        Span.new(start, items.length),
        /* typeOnly */ false,
        ResolutionMode.None,
        STMT_ID_NONE,
        /* attributes */ EXPR_ID_NONE,
      ),
    );
    return fileInStmt(this.file, { kind: StmtKindTag.ExportNamed, value: export_ }, 0);
  }

  exportDefault(this: Pinned<Builder>, value: ExprId): StmtId {
    return fileInStmt(this.file, { kind: StmtKindTag.ExportDefault, value }, 0);
  }

  keyRead(this: Pinned<Builder>, objectName: SemaAtom, key: SemaAtom): ExprId {
    const obj = this.expr({ kind: ExprKindTag.Ident, value: objectName });
    const index = this.expr({ kind: ExprKindTag.String, value: key });
    return this.expr({ kind: ExprKindTag.Index, obj, index, chain: Chain.No });
  }

  member(this: Pinned<Builder>, obj: ExprId, name: SemaAtom): ExprId {
    "use inline";
    const kind = fileInDot(this.file, [obj, Chain.No], [name, 0], 0);
    return this.expr(kind);
  }

  unary(this: Pinned<Builder>, op: UnOp, operand: number): ExprKind {
    const operand2 = fileInNumber(this.file, operand);
    const operand3 = this.expr({ kind: ExprKindTag.Number, value: operand2 });
    return { kind: ExprKindTag.Unary, op, operand: operand3 };
  }

  expr(this: Pinned<Builder>, kind: ExprKind): ExprId {
    return fileInExpr(this.file, kind, 0, 0);
  }
}
