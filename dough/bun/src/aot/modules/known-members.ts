"use on demand";
"use among threads";
import { Ref, caught, orderOf, unreachable } from "../../../rust/core.ts";
import { ThrownUsize, allFrom, anyFrom } from "../../../rust/lists.ts";
import { makeOnce } from "../../../rust/threads.ts";
import { Vec, chunkByList, filled, pinned, roomy, searchBy, sortPart, vecOf } from "../../../rust/vec.ts";
import { int, subarray } from "dough";
import { classifyName } from "../ir/name-class.ts";
import { MAX_FOLDED_STRING_BYTES } from "../load/fold-inputs.ts";
import { ExportBindingKind, type ImportBinding, ImportBindingKind } from "./bindings.ts";
import {
  type FileRow,
  StoredSiteAnswerKind,
  moduleGraphExports,
  moduleGraphImportBinding,
  moduleGraphIsLaidOnObjectPrototype,
  moduleGraphMemberBinding,
} from "./graph.ts";
import { findEnumsStoredInto } from "./known-members/stored-enums.ts";
import { MemberKind, type ModuleGraph, type ModuleRef, ModuleRefKind } from "./plan.ts";
import { wtf8LenUtf16 } from "../../bun-core/string/immutable/wtf8-text.ts";
import { ImportPhase, ModuleKind } from "../../codegen/aot-schema.ts";
import { NameClass } from "../../codegen/aot-schema-builtins.ts";
import { withDeclaration, withDeclaration_UnitFn } from "../../model/aot/modules/known-members.ts";
import "../../model/rustc-hash.ts";
import type { HashSet } from "../../model/std/collections/hash/set.ts";
import { KNOWN_default, type SemaAtom, __proto__, atomIsSome, length as atomLength } from "../../sema/atom.ts";
import { type BoundInInArena, type Decl, DeclKind, type Parent, ParentKind, type SymbolId, symbolIdCmp } from "../../sema/bind/index.ts";
import { BindingInitializerKind, BindingTag } from "../../sema/bind/runtime.ts";
import {
  findLinkFollowedByTranspiler,
  findMemberFollowedByTranspiler,
  isMemberVisitedBefore,
} from "../../sema/check/aot/enum-constants.ts";
import {
  type Constant,
  ConstantKind,
  DecisionKind,
  FoldedValueKind,
  applyBinary,
  applyTemplate,
  applyUnary,
  decisionOfData,
  isComputedByTranspiler,
} from "../../sema/fold.ts";
import {
  BinOp,
  Chain,
  type EnumId,
  type EnumMemberId,
  type ExprId,
  ExprKindTag,
  FLAGS_AMBIENT,
  StmtKindTag,
  UnOp,
  atomFrom,
  enumMemberIdFrom,
  exprIdFrom,
  exprIdIsNone,
  exprIdIsSome,
  exprIdSome,
  fileInBranches,
  fileInTemplateTexts,
  getObjOfExprKind,
} from "../../sema/hir.ts";
import { type DataValue, DataValueKind } from "../../sema/hir-from-data.ts";
import {
  MemberKeyKind,
  fileInMemberKey,
  fileInSkipTypeAssertions,
  fileInTypeAssertionOperand,
  getValueOfMemberKey,
} from "../../sema/hir/expr-flags.ts";
import { type ImportSiteKind, ImportSiteKindTag } from "../../sema/import-sites.ts";
import type { FileInInArena } from "../../sema/node.ts";
import { type FileId, type Files, type OfSym, Sym, fileIdCmp } from "../../sema/program.ts";
import { filesAnalysis } from "../../sema/program/code-graph.ts";

export const enum Validity {
  Always,
  WhileObjectIsNotHandedOn,
}

export class MemberRead implements Value {
  constructor(
    readonly object: Sym,
    readonly value: Constant,
    readonly validity: Validity,
  ) {}
}

class MemberValue implements Value {
  constructor(
    readonly value: Constant,
    readonly knownTo: KnownTo,
  ) {}
}

function knownToCmp(self: KnownTo, other: KnownTo): int {
  return orderOf(self, other);
}

const enum KnownTo {
  EveryTranspiler,
  BunRun,
  BuildAlone,
}

const enum Named {
  OwnAndEarlier,
  Own,
}

class DeclarationValues implements Value {
  constructor(
    readonly members: Pinned<Vec<MemberValue | null>>,
    readonly reliesOn: Pinned<Vec<Sym>>,
    readonly mayStoreOverMembers: boolean,
  ) {}
}

class Evaluated implements Value {
  constructor(
    readonly firstValue: u32,
    readonly valueCount: u32,
    readonly firstReliedOn: u32,
    readonly reliedOnCount: u32,
    readonly mayStoreOverMembers: boolean,
  ) {}

  values(): [usize, usize] {
    "use inline";
    const first = this.firstValue;
    return [first, first + this.valueCount];
  }

  reliedOn(): [usize, usize] {
    "use inline";
    const first = this.firstReliedOn;
    return [first, first + this.reliedOnCount];
  }
}

function evaluationDefault(): Evaluation {
  return { kind: EvaluationKind.NotAsked };
}

const enum EvaluationKind {
  NotAsked,
  Waiting,
  Done,
}
type Evaluation =
  | { readonly kind: EvaluationKind.NotAsked }
  | { readonly kind: EvaluationKind.Waiting }
  | { readonly kind: EvaluationKind.Done; readonly value: Evaluated };

export class DeclarationMemo implements Value {
  constructor(
    readonly evaluations: Inline<Lasting<Evaluation[]>, 2>,
    public names: [u32, u32] | null,
  ) {}

  copy(): DeclarationMemo {
    return new DeclarationMemo(this.evaluations.slice(), this.names);
  }

  static default(): Pinned<DeclarationMemo> {
    "use inline";
    const evaluation: [Evaluation, Evaluation] = [evaluationDefault(), evaluationDefault()];
    return new DeclarationMemo([evaluation[0], evaluation[1]], null);
  }
}

export class FileMemo implements Value {
  constructor(
    readonly file: FileId,
    readonly declarations: Pinned<Vec<Pinned<DeclarationMemo>>>,
  ) {}
}

class NamedMember implements Value {
  constructor(
    readonly name: SemaAtom,
    readonly declaration: EnumId,
    readonly member: EnumMemberId,
  ) {}
}

export class KnownMemberValues implements Value {
  constructor(
    readonly files: Inline<Pinned<Vec<FileMemo>>>,
    readonly values: Inline<Pinned<Vec<MemberValue | null>>>,
    readonly reliedOn: Inline<Pinned<Vec<Sym>>>,
    readonly names: Inline<Pinned<Vec<NamedMember>>>,
  ) {}

  moved(): KnownMemberValues {
    return new KnownMemberValues(this.files.moved(), this.values.moved(), this.reliedOn.moved(), this.names.moved());
  }

  static default(): Pinned<KnownMemberValues> {
    "use inline";
    return new KnownMemberValues(
      /* files */ new Vec<FileMemo>(),
      /* values */ new Vec<MemberValue | null>(),
      /* reliedOn */ new Vec<Sym>(),
      /* names */ new Vec<NamedMember>(),
    );
  }

  evaluation(this: Pinned<KnownMemberValues>, given: [FileId, EnumId, Named]): Evaluation {
    "use inline";
    const [file, declaration, named] = given;
    return withDeclaration<Evaluation>(this, file, declaration, memo => memo.evaluations[named]);
  }

  setEvaluation(this: Pinned<KnownMemberValues>, given: [FileId, EnumId, Named], evaluation: Evaluation): void {
    "use inline";
    const [file, declaration, named] = given;
    withDeclaration_UnitFn(this, file, declaration, memo => {
      memo.evaluations[named] = evaluation;
    });
  }

  keep(this: Pinned<KnownMemberValues>, declaration: [FileId, EnumId, Named], found: DeclarationValues): void {
    const { values, reliedOn } = this;
    const evaluated = new Evaluated(
      /* firstValue */ values.length,
      /* valueCount */ found.members.length,
      reliedOn.length,
      /* reliedOnCount */ found.reliesOn.length,
      found.mayStoreOverMembers,
    );
    values.add(found.members.all());
    reliedOn.add(found.reliesOn.all());
    this.setEvaluation(declaration, { kind: EvaluationKind.Done, value: evaluated });
  }

  valueAt(this: Pinned<KnownMemberValues>, evaluated: Evaluated, index: usize): MemberValue | null {
    const values = this.values;
    const [from, to]: [usize, usize] = evaluated.values();
    return index < to - from ? values.room[from + index] : null;
  }
}

class Initializers implements Value {
  constructor(
    readonly file: FileId,
    readonly declaration: EnumId,
    readonly earlier: Lasting<(MemberValue | null)[]>,
    readonly named: Named,
    readonly knownTo: Gc<Ref<KnownTo>>,
    readonly reliesOn: Pinned<Vec<Sym>>,
    readonly askedFor: Gc<Ref<[FileId, EnumId, Named] | null>>,
  ) {}

  findEarlier(hir: Pinned<FileInInArena>, member: EnumMemberId): Constant | null {
    const id = this.declaration;
    const list = hir.enums;
    const index: usize = (member - (list !== null ? list.all() : [])[id].members.start) >>> 0;
    const earlier = index < this.earlier.length ? this.earlier[index] : null;
    if (earlier === null) return null;
    this.restOn(earlier.knownTo);
    return earlier.value;
  }

  restOn(knownTo: KnownTo): void {
    "use inline";
    const to = this.knownTo;
    const other = this.knownTo.value;
    to.value = knownToCmp(knownTo, other) < 0 ? other : knownTo;
  }
}

export class KnownObjects implements Value {
  constructor(
    readonly files: Files,
    readonly graph: ModuleGraph,
    readonly known: Pinned<KnownMemberValues>,
  ) {}

  static new(files: Files, graph: ModuleGraph, known: Pinned<KnownMemberValues>): KnownObjects {
    return new KnownObjects(files, graph, known);
  }

  findRow(file: FileId): Pinned<FileRow> | null {
    "use inline";
    const index = file < this.graph.rowByFile.length ? this.graph.rowByFile.room[file] : null;
    if (index === null) return null;
    return this.graph.rows.room[index];
  }

  followImports(defined: Sym): [Sym, Pinned<FileRow>] | null {
    for (;;) {
      const row = this.findRow(defined.file);
      if (row === null) return null;
      done: {
        if (row.imports.length > 0 && row.imports.length > 0) {
          const first = row.imports.room[0];
          const last = row.imports.room[row.imports.length - 1];
          if (symbolIdCmp(first[0], defined.id) <= 0 && symbolIdCmp(defined.id, last[0]) <= 0) break done;
        }
        return [defined, row];
      }
      const binding = moduleGraphImportBinding(this.graph, defined.file, defined.id);
      if (binding.kind === ImportBindingKind.Local) return [defined, row];
      if (binding.kind === ImportBindingKind.Variable && !binding.value.equals(defined)) defined = binding.value;
      else return null;
    }
  }

  isStoredInto(enumeration: Sym): boolean {
    const find = (): Pinned<HashSet<Sym, typeof OfSym>> => findEnumsStoredInto(this.files, this.graph);
    makeOnce(this.graph.enumsStoredIntoAt, 0, () => find());
    const storedInto = this.graph.enumsStoredIntoAt[0]!;
    return storedInto.has(enumeration);
  }

  mayBeReplaced(variable: Sym): boolean {
    return this.graph.mayBeMocked({ kind: ModuleRefKind.File, value: variable.file }) || this.graph.isReplaceable(variable);
  }

  findEnum(file: FileId, expression: ExprId): Sym | null {
    const row = this.findRow(file);
    if (row === null) return null;
    const hir = this.files.hir(file);
    const bound = this.files.bound(file);
    const expression2 = fileInSkipTypeAssertions(hir, expression);
    const kind = hir.exprs[expression2].kind;
    let named: Sym;
    switch (kind.kind) {
      case ExprKindTag.Ident: {
        const list = hir.enums;
        if ((list !== null ? list.all() : []).length === 0 && row.imports.length === 0) return null;
        const binding = bound.binding(expression2);
        if (binding.kind === BindingTag.Symbol) named = new Sym(file, binding.value);
        else return null;
        break;
      }
      case ExprKindTag.Dot:
      case ExprKindTag.Index:
        if (isLinkOfNoChain(hir, expression2)) {
          const binding = moduleGraphMemberBinding(this.graph, file, expression2);
          if (binding !== null && binding.kind === ImportBindingKind.Variable) {
            named = binding.value;
          } else {
            if (binding !== null) return null;
            const member = this.graph.member(file, expression2);
            if (member !== null && member.kind === MemberKind.Binding) named = member.value;
            else return null;
          }
          break;
        }
        return null;
      default:
        return null;
    }
    const followImports = this.followImports(named);
    if (followImports === null) return null;
    const defined = followImports[0];
    if (defined.file !== file && this.mayBeReplaced(defined)) return null;
    let hir2: Pinned<FileInInArena>;
    let bound2: Pinned<BoundInInArena>;
    if (defined.file === file) {
      hir2 = hir;
      bound2 = bound;
    } else {
      hir2 = this.files.hir(defined.file);
      bound2 = this.files.bound(defined.file);
    }
    const hir22 = hir2;
    const bound22 = bound2;
    const list = hir22.enums;
    if ((list !== null ? list.all() : []).length === 0) return null;
    const isMadeAtTopOfFile = (given: Decl): boolean => {
      if (given.kind === DeclKind.Enum) {
        const declaration = given.value;
        const list = hir22.enums;
        const node = (list !== null ? list.all() : [])[declaration];
        return (node.flags & FLAGS_AMBIENT) === 0 && bound22.parentOfStmt(node.stmt).kind === ParentKind.File;
      }
      return false;
    };
    const declarations = bound22.symbol(defined.id).decls;
    const isKnownWhole =
      declarations.length !== 0 && declarations.every(x => isMadeAtTopOfFile(x)) && bound22.runtime.evalScopes().length === 0;
    return isKnownWhole ? defined : null;
  }

  mayBeTextOfNumber(name: SemaAtom): boolean {
    "use inline";
    const classifyName2 = classifyName(this.files.atoms.bytes(name));
    if (classifyName2 === NameClass.Index || classifyName2 === NameClass.CanonicalNumericString) return true;
    return false;
  }

  listMembersByName(enumeration: Sym): Vec<NamedMember> {
    const hir = this.files.hir(enumeration.file);
    const bound = this.files.bound(enumeration.file);
    const members = pinned(new Vec<NamedMember>());
    for (const declaration of bound.symbol(enumeration.id).decls) {
      if (declaration.kind !== DeclKind.Enum) return new Vec<NamedMember>();
      const declaration2 = declaration.value;
      const list = hir.enums;
      const self = (list !== null ? list.all() : [])[declaration2].members;
      const from = self.start;
      const end = (self.start + self.len) >>> 0;
      for (let i = from; i < end; i++) {
        const member = enumMemberIdFrom(i);
        const list = hir.enumMembers;
        if (exprIdIsNone((list !== null ? list.all() : [])[member].computedName)) {
          const enumMembers = hir.enumMembers;
          members.push(new NamedMember((enumMembers !== null ? enumMembers.all() : [])[member].name, declaration2, member));
        }
      }
    }
    sortPart(members.room, 0, members.length, (x, y) => orderOf(x.name, y.name));
    const chunk = chunkByList(members.all(), (a, b) => a.name === b.name);
    const vec = pinned(new Vec<NamedMember>());
    for (const item of chunk) {
      const namedMember = item.length === 1 ? item[0] : null;
      if (namedMember === null) continue;
      vec.push(namedMember);
    }
    return vec.moved();
  }

  findMember(enumeration: Sym, name: SemaAtom): [EnumId, EnumMemberId] | null {
    const declarations = this.files.bound(enumeration.file).symbol(enumeration.id).decls;
    const decl = declarations.length > 0 ? declarations[0] : null;
    if (!(decl !== null && decl.kind === DeclKind.Enum)) return null;
    const first = decl.value;
    const file = enumeration.file;
    const listed = withDeclaration(this.known, file, first, memo => memo.names);
    let x: [u32, u32];
    if (listed !== null) {
      x = listed;
    } else {
      const members = pinned(this.listMembersByName(enumeration));
      const names = this.known.names;
      const start = names.length;
      names.add(members.all());
      const range = names.length;
      withDeclaration_UnitFn(this.known, file, first, memo => {
        memo.names = [start, range];
      });
      x = [start, range];
    }
    const [start, end] = x;
    const names = subarray(this.known.names.room, start, end);
    const at = searchBy(names, x => orderOf(x.name, name));
    if (!!(at instanceof ThrownUsize)) return null;
    return [names[at].declaration, names[at].member];
  }

  findNamedMember(file: FileId, access: ExprId): [Sym, EnumId, EnumMemberId] | null {
    const hir = this.files.hir(file);
    const bound = this.files.bound(file);
    const object2 = findObjectOfLinkOfNoChain(hir, access);
    if (object2 === null) return null;
    const list = hir.enums;
    const declaresEnums = (list !== null ? list.all() : []).length !== 0;
    if (declaresEnums) {
      if (!isRead(hir, bound, access)) return null;
      const member = findMemberFollowedByTranspiler(this.files, file, access);
      if (member !== null) {
        const list = bound.enumMemberOwner;
        const declaration = (list !== null ? list.all() : [])[member];
        const id = bound.declaredSymbol({ kind: DeclKind.Enum, value: declaration });
        return [new Sym(file, id), declaration, member];
      }
    }
    const enumeration = this.findEnum(file, object2);
    if (enumeration === null) return null;
    if (enumeration.file === file || !(declaresEnums || isRead(hir, bound, access))) return null;
    const atoms = this.files.atoms;
    const link = findLinkFollowedByTranspiler(hir, access, name => atoms.bytes(name));
    if (link === null) return null;
    const name = link[1];
    const member2 = this.findMember(enumeration, name);
    if (member2 === null) return null;
    const [declaration, member] = member2;
    return [enumeration, declaration, member];
  }

  findRead(file: FileId, access: ExprId): MemberRead | null {
    const named = this.findNamedMember(file, access);
    if (named === null) return null;
    const values = this.valuesOf([named[0].file, named[1], Named.OwnAndEarlier]);
    const member = this.readMember(file, access, named, values);
    if (member === null) return null;
    const read = member[0];
    let mayBeStoredOver = read.validity === Validity.WhileObjectIsNotHandedOn;
    if (mayBeStoredOver) {
      const enumeration = named[0];
      const file = enumeration.file;
      const found = this.files
        .bound(file)
        .symbol(enumeration.id)
        .decls.some(item => {
          const fileId: [FileId, EnumId, Named] | null = item.kind === DeclKind.Enum ? [file, item.value, Named.OwnAndEarlier] : null;
          if (fileId === null) return false;
          return this.valuesOf(fileId).mayStoreOverMembers;
        });
      mayBeStoredOver = found;
    }
    return !mayBeStoredOver ? read : null;
  }

  enumsReliedOn(enumeration: Sym): Vec<Sym> {
    const reliedOn = pinned(new Vec<Sym>(64));
    const file = enumeration.file;
    for (const declaration of this.files.bound(file).symbol(enumeration.id).decls) {
      const fileId: [FileId, EnumId, Named] | null =
        declaration.kind === DeclKind.Enum ? [file, declaration.value, Named.OwnAndEarlier] : null;
      if (fileId === null) continue;
      const values = this.valuesOf(fileId);
      const valuesReliedOn = values.reliedOn();
      reliedOn.add(subarray(this.known.reliedOn.room, valuesReliedOn[0], valuesReliedOn[1]));
    }
    return reliedOn.moved();
  }

  findValueInPlace(file: FileId, member: EnumMemberId): Constant | null {
    const list = this.files.bound(file).enumMemberOwner;
    const declaration = (list !== null ? list.all() : [])[member];
    const values = this.valuesOf([file, declaration, Named.OwnAndEarlier]);
    const enums = this.files.hir(file).enums;
    const index: usize = (member - (enums !== null ? enums.all() : [])[declaration].members.start) >>> 0;
    const known = this.known.valueAt(values, index);
    if (known === null) return null;
    return known.knownTo !== KnownTo.BuildAlone ? known.value : null;
  }

  readMember(file: FileId, access: ExprId, given: [Sym, EnumId, EnumMemberId], values: Evaluated): [MemberRead, KnownTo] | null {
    const [enumeration, declaration, member] = given;
    const declaredIn = this.files.hir(enumeration.file);
    const list = declaredIn.enums;
    const index: usize = (member - (list !== null ? list.all() : [])[declaration].members.start) >>> 0;
    const valueAt = this.known.valueAt(values, index);
    if (valueAt === null) return null;
    const value = valueAt.value;
    const knownTo = valueAt.knownTo;
    const enumMembers = declaredIn.enumMembers;
    const name = (enumMembers !== null ? enumMembers.all() : [])[member].name;
    if (enumeration.file !== file && this.isLaidOnObjectPrototype(name)) return null;
    let isInPlace: boolean;
    switch (knownTo) {
      case KnownTo.EveryTranspiler:
        isInPlace = enumeration.file === file || !(this.graph.plan.runsTests || this.isStoredInto(enumeration));
        break;
      case KnownTo.BunRun:
        isInPlace = enumeration.file === file;
        break;
      default:
        isInPlace = false;
        break;
    }
    let validity: Validity;
    if (isInPlace) {
      validity = Validity.Always;
    } else if (
      enumeration.file !== file &&
      !this.graph.half({ kind: ModuleRefKind.File, value: file }) &&
      name !== __proto__ &&
      !this.mayBeTextOfNumber(name) &&
      isPlainRead(this.files.hir(file), this.files.bound(file), access)
    ) {
      validity = Validity.WhileObjectIsNotHandedOn;
    } else {
      return null;
    }
    const read = new MemberRead(enumeration, value, validity);
    return [read, knownTo];
  }

  findLookup(file: FileId, object: ExprId): Sym | null {
    const hir = this.files.hir(file);
    const bound = this.files.bound(file);
    const [outermost, parent] = findParent(hir, bound, object);
    let link: ExprId | null = null;
    let mayBeLookup: boolean;
    if (parent.kind === ParentKind.Expr) {
      const parent2 = parent.value;
      const kind = hir.exprs[parent2].kind;
      if (kind.kind === ExprKindTag.Dot || kind.kind === ExprKindTag.Index) {
        const obj = kind.obj;
        link = parent2;
        mayBeLookup = obj === outermost && isLinkOfNoChain(hir, parent2);
      } else if (kind.kind === ExprKindTag.Binary && kind.op === BinOp.In) {
        mayBeLookup = kind.right === outermost;
      } else {
        mayBeLookup = false;
      }
    } else if (parent.kind === ParentKind.Stmt) {
      const parent2 = parent.value;
      const kind = hir.stmts[parent2].kind;
      if (kind.kind === StmtKindTag.ForIn && kind.expr === outermost) mayBeLookup = true;
      else mayBeLookup = false;
    } else {
      mayBeLookup = false;
    }
    if (!mayBeLookup) return null;
    const enumeration = this.findEnum(file, object);
    if (enumeration === null) return null;
    return link === null || isPlainRead(hir, bound, link) ? enumeration : null;
  }

  isDataModule(file: FileId): boolean {
    const row = this.findRow(file);
    return row !== null && row.interop.kind === ModuleKind.Data;
  }

  isReachedThroughVariablesAlone(file: FileId): boolean {
    const module: ModuleRef = { kind: ModuleRefKind.File, value: file };
    const listed = this.graph.dataLinkedByNamesAlone;
    return (
      this.isDataModule(file) &&
      !this.graph.mayBeMocked(module) &&
      !this.graph.mayBeEvicted(module) &&
      !(searchBy(listed, x => fileIdCmp(x, file)) instanceof ThrownUsize)
    );
  }

  findDataIn(variable: Sym): DataValue | null {
    if (!this.isDataModule(variable.file)) return null;
    const hir = this.files.hir(variable.file);
    const bound = this.files.bound(variable.file);
    const bindingInitializer = bound.bindingInitializer(hir, variable.id);
    if (bindingInitializer.kind !== BindingInitializerKind.Expression) return null;
    const initializer = bindingInitializer.value;
    const decisions = filesAnalysis(this.files, variable.file).decisions;
    const decision = decisions.decision(initializer);
    if (decision.kind === DecisionKind.Data) {
      const data = decision.value;
      return data;
    }
    return null;
  }

  findVariableWithObject(file: FileId): Sym | null {
    const result = moduleGraphExports(this.graph, file).find(item => item.name === KNOWN_default) ?? null;
    if (result === null) return null;
    const binding = result.binding;
    if (binding.kind !== ExportBindingKind.Variable) return null;
    const variable = binding.value;
    let holdsObject = variable.file === file;
    if (holdsObject) {
      const dataIn = this.findDataIn(variable);
      if (dataIn === null) return null;
      holdsObject = dataIn.kind === DataValueKind.Object;
    }
    return holdsObject ? variable : null;
  }

  findDataObject(file: FileId): Sym | null {
    if (!this.isReachedThroughVariablesAlone(file)) return null;
    const object2 = this.findVariableWithObject(file);
    if (object2 === null) return null;
    return !this.graph.isReplaceable(object2) ? object2 : null;
  }

  findDataObjectSharedBy(variable: Sym): Sym | null {
    if (!this.isDataModule(variable.file)) return null;
    const object2 = this.findVariableWithObject(variable.file);
    if (object2 === null) return null;
    const holdsNoObject = !variable.equals(object2) && this.findDataVariable(variable) !== null;
    return !holdsNoObject ? object2 : null;
  }

  findDataVariable(variable: Sym): [Sym, Constant] | null {
    const followImports = this.followImports(variable);
    if (followImports === null) return null;
    const [followImportsVariable, row] = followImports;
    if (row.interop.kind !== ModuleKind.Data || this.mayBeReplaced(followImportsVariable)) return null;
    const hir = this.files.hir(followImportsVariable.file);
    const bound = this.files.bound(followImportsVariable.file);
    const bindingInitializer = bound.bindingInitializer(hir, followImportsVariable.id);
    if (bindingInitializer.kind !== BindingInitializerKind.Expression) return null;
    const initializer = bindingInitializer.value;
    const dataValue = this.findDataValue(followImportsVariable.file, initializer);
    if (dataValue === null) return null;
    return [followImportsVariable, dataValue[1]];
  }

  findDataRead(file: FileId, access: ExprId): MemberRead | null {
    const dataValue = this.findDataValue(file, access);
    if (dataValue === null) return null;
    const [object, value] = dataValue;
    return this.isReachedThroughVariablesAlone(object.file) ? new MemberRead(object, value, Validity.WhileObjectIsNotHandedOn) : null;
  }

  findDataValue(file: FileId, access: ExprId): [Sym, Constant] | null {
    const row2 = this.findRow(file);
    if (row2 === null) return null;
    if (row2.interop.kind !== ModuleKind.Data && row2.imports.length === 0) return null;
    const hir = this.files.hir(file);
    const bound = this.files.bound(file);
    const outermostLink = fileInSkipTypeAssertions(hir, access);
    let link: ExprId = outermostLink;
    let root: ExprId;
    for (;;) {
      const object2 = findObjectOfLinkOfNoChain(hir, link);
      if (object2 === null) return null;
      link = fileInSkipTypeAssertions(hir, object2);
      if (hir.exprs[link].kind.kind === ExprKindTag.Ident) {
        root = link;
        break;
      }
    }
    const binding = bound.binding(root);
    if (binding.kind !== BindingTag.Symbol) return null;
    const followImports = this.followImports(new Sym(file, binding.value));
    if (followImports === null) return null;
    const [object, row] = followImports;
    if (
      row.interop.kind !== ModuleKind.Data ||
      this.mayBeReplaced(object) ||
      this.findVariableWithObject(object.file)?.equals(object) !== true
    )
      return null;
    const names = pinned(new Vec<u32>(64));
    let link2: ExprId = outermostLink;
    while (link2 !== root) {
      const key = fileInMemberKey(hir, link2);
      if (!(key !== null && key[1].kind === MemberKeyKind.Name)) return null;
      const keyObject = key[0];
      const name = getValueOfMemberKey(key[1]);
      names.push(name);
      link2 = fileInSkipTypeAssertions(hir, keyObject);
    }
    const dataIn = this.findDataIn(object);
    if (dataIn === null) return null;
    let data = dataIn;
    const all = names.all();
    for (let i = all.length - 1; i >= 0; i--) {
      const name = all[i];
      if (data.kind !== DataValueKind.Object) return null;
      const entries = data.value;
      if (name === __proto__) return null;
      let found: [u32, DataValue] | null = null;
      for (let i2 = entries.length - 1; i2 >= 0; i2--) {
        const entry = entries[i2];
        if (entry[0] === name) {
          found = entry;
          break;
        }
      }
      if (found === null) return null;
      data = found[1];
    }
    const decision = decisionOfData(data);
    if (decision.kind !== DecisionKind.Constant) return null;
    const value = decision.value;
    return isPlainRead(hir, bound, access) ? [object, value] : null;
  }

  isLaidOnObjectPrototype(name: SemaAtom): boolean {
    if (atomIsSome(name)) return moduleGraphIsLaidOnObjectPrototype(this.graph, this.files.atoms.bytes(name));
    return this.graph.namesLaidOnObjectPrototype.length !== 0;
  }

  storesUnderNameLaidOnObjectPrototype(file: FileId, declaration: EnumId): boolean {
    const hir = this.files.hir(file);
    const list = hir.enums;
    const self2 = (list !== null ? list.all() : [])[declaration].members;
    const from = self2.start;
    const end = (self2.start + self2.len) >>> 0;
    return anyFrom(from, end, i => {
      const id = enumMemberIdFrom(i);
      const list = hir.enumMembers;
      return this.isLaidOnObjectPrototype((list !== null ? list.all() : [])[id].name);
    });
  }

  knowsEveryMember(file: FileId, declaration: EnumId): boolean {
    const values = this.valuesOf([file, declaration, Named.OwnAndEarlier]);
    const known = this.known.values;
    const [from, to]: [usize, usize] = values.values();
    return allFrom(from, to, i => known.room[i] !== null);
  }

  valuesOf(declaration: [FileId, EnumId, Named]): Evaluated {
    const evaluation = this.known.evaluation(declaration);
    if (evaluation.kind === EvaluationKind.Done) return evaluation.value;
    const waiting = pinned(new Vec<[u32, u32, Named]>(64));
    waiting.push(declaration);
    while (waiting.length > 0) {
      const next = waiting.room[waiting.length - 1];
      if (this.known.evaluation(next).kind === EvaluationKind.Done) {
        if (waiting.length > 0) waiting.pop();
        continue;
      }
      this.known.setEvaluation(next, { kind: EvaluationKind.Waiting });
      const values = caught(() => this.computeValues(next), ThrownFileIdAndEnumIdAndKnownMembersNamed);
      if (!(values instanceof ThrownFileIdAndEnumIdAndKnownMembersNamed)) {
        this.known.keep(next, values);
      } else {
        const askedFor = values.error;
        if (this.known.evaluation(askedFor).kind === EvaluationKind.NotAsked) {
          waiting.push(askedFor);
        } else {
          const id = next[1];
          const list = this.files.hir(next[0]).enums;
          const nothing: DeclarationValues = new DeclarationValues(
            vecOf(filled((list !== null ? list.all() : [])[id].members.len, null)),
            new Vec<Sym>(),
            true,
          );
          this.known.keep(next, nothing);
        }
      }
    }
    const evaluation2 = this.known.evaluation(declaration);
    if (evaluation2.kind === EvaluationKind.Done) return evaluation2.value;
    unreachable();
  }

  computeValues(given: [FileId, EnumId, Named]): DeclarationValues {
    const [file, declaration, named] = given;
    const hir = this.files.hir(file);
    const list = hir.enums;
    const members = (list !== null ? list.all() : [])[declaration].members;
    const values = pinned(roomy<MemberValue | null>(members.len));
    let mayStoreOverMembers: boolean = false;
    let counted: number | null = 0;
    const knownTo: Gc<Ref<KnownTo>> = new Ref<KnownTo>(KnownTo.EveryTranspiler);
    const reliesOn = pinned(new Vec<Sym>());
    const askedFor: Gc<Ref<[u32, u32, Named] | null>> = new Ref<[u32, u32, Named] | null>(null);
    const from = members.start;
    const end = (members.start + members.len) >>> 0;
    for (let i = from; i < end; i++) {
      const member = enumMemberIdFrom(i);
      const list = hir.enumMembers;
      const node = (list !== null ? list.all() : [])[member];
      let value: Constant | null;
      if (exprIdIsSome(node.computedName)) {
        value = null;
      } else {
        const initializer = exprIdSome(node.init);
        if (initializer !== null) {
          knownTo.value = KnownTo.EveryTranspiler;
          const initializers: Initializers = new Initializers(
            file,
            declaration,
            /* earlier */ values.all(),
            named,
            knownTo,
            reliesOn,
            askedFor,
          );
          const evaluate = this.evaluate(initializers, initializer);
          const askedFor2 = askedFor.value;
          askedFor.value = null as [u32, u32, Named] | null;
          if (askedFor2 !== null) throw new ThrownFileIdAndEnumIdAndKnownMembersNamed(askedFor2);
          value = evaluate;
        } else {
          value = counted !== null ? { kind: ConstantKind.Number, value: counted } : null;
        }
      }
      done: {
        if (value !== null && value.kind === ConstantKind.Number) {
          const number: number = value.value;
          if (knownTo.value !== KnownTo.BuildAlone) {
            counted = number + 1;
            break done;
          }
        }
        counted = null;
      }
      const holdsNumber = value !== null && value.kind === ConstantKind.Number;
      const initializer = exprIdSome(node.init);
      const holdsString = initializer !== null && isWrittenAsString(hir, initializer);
      mayStoreOverMembers ||= !holdsNumber && !holdsString;
      values.push(value !== null ? new MemberValue(value, knownTo.value) : null);
    }
    return new DeclarationValues(values, reliesOn, mayStoreOverMembers);
  }

  evaluate(initializers: Initializers, expression: ExprId): Constant | null {
    "use inline";
    const value = this.evaluateConstant(initializers, expression);
    if (value === null) return null;
    return value.kind === ConstantKind.Number || value.kind === ConstantKind.String ? value : null;
  }

  isTruthy(value: Constant): boolean | null {
    "use inline";
    const unary = applyUnary(this.files.atoms, UnOp.Not, value);
    if (unary === null) return null;
    if (unary.kind === ConstantKind.Boolean) return !unary.value;
    return null;
  }

  evaluateConstant(initializers: Initializers, expression: ExprId): Constant | null {
    const hir = this.files.hir(initializers.file);
    const decisions = filesAnalysis(this.files, initializers.file).decisions;
    const atoms = this.files.atoms;
    const rightOperands = pinned(new Vec<[BinOp, u32]>(64));
    let leftmost: ExprId = fileInSkipTypeAssertions(hir, expression);
    let constant: Constant;
    for (;;) {
      const decisionsConstant = decisions.constant(hir, leftmost);
      const kind = hir.exprs[leftmost].kind;
      if (decisionsConstant.kind === FoldedValueKind.Constant) {
        const decisionsConstantConstant = decisionsConstant.value;
        initializers.restOn(
          decisions.isConstantInBunRun(hir, leftmost)
            ? KnownTo.EveryTranspiler
            : decisions.isConstantUnderMinifySyntax(hir, leftmost)
              ? KnownTo.BunRun
              : KnownTo.BuildAlone,
        );
        constant = decisionsConstantConstant;
        break;
      }
      if (decisionsConstant.kind === FoldedValueKind.ConstantOutsideDeadZone) {
        const decisionsConstantConstant = decisionsConstant.value;
        if (decisions.isConstantUnderMinifySyntax(hir, leftmost)) {
          initializers.restOn(decisions.isConstantInBunRun(hir, leftmost) ? KnownTo.EveryTranspiler : KnownTo.BunRun);
          constant = decisionsConstantConstant;
          break;
        }
      }
      if (kind.kind === ExprKindTag.Binary) {
        const { op, left } = kind;
        rightOperands.push([op, kind.right]);
        leftmost = fileInSkipTypeAssertions(hir, left);
      } else {
        const evaluateOperand = this.evaluateOperand(initializers, leftmost);
        if (evaluateOperand === null) return null;
        constant = evaluateOperand;
        break;
      }
    }
    let constant2 = constant;
    while (rightOperands.length > 0) {
      const [op, right] = rightOperands.pop();
      let takesRight: boolean | null;
      switch (op) {
        case BinOp.And: {
          const isTruthy = this.isTruthy(constant2);
          if (isTruthy === null) return null;
          takesRight = isTruthy;
          break;
        }
        case BinOp.Or: {
          const isTruthy = this.isTruthy(constant2);
          if (isTruthy === null) return null;
          takesRight = !isTruthy;
          break;
        }
        case BinOp.Nullish:
          takesRight = constant2.kind === ConstantKind.Null || constant2.kind === ConstantKind.Undefined;
          break;
        default:
          takesRight = null;
      }
      let constant: Constant;
      if (takesRight !== null && takesRight) {
        const evaluateConstant2 = this.evaluateConstant(initializers, right);
        if (evaluateConstant2 === null) return null;
        constant = evaluateConstant2;
      } else if (takesRight !== null && !takesRight) {
        constant = constant2;
      } else {
        const evaluateConstant2 = this.evaluateConstant(initializers, right);
        if (evaluateConstant2 === null) return null;
        if (!isComputedByTranspiler(atoms, op, [constant2, evaluateConstant2])) initializers.restOn(KnownTo.BuildAlone);
        const binary = applyBinary(atoms, op, [constant2, evaluateConstant2], MAX_FOLDED_STRING_BYTES);
        if (binary === null) return null;
        constant = binary;
      }
      constant2 = constant;
    }
    return constant2;
  }

  evaluateOperand(initializers: Initializers, expression: ExprId): Constant | null {
    const file = initializers.file;
    const hir = this.files.hir(file);
    const bound = this.files.bound(file);
    const kind = hir.exprs[expression].kind;
    switch (kind.kind) {
      case ExprKindTag.Unary: {
        const op = kind.op;
        const operand = kind.operand;
        if (op === UnOp.Plus || op === UnOp.Minus || op === UnOp.BitNot) {
          const operand2 = this.evaluate(initializers, operand);
          if (operand2 === null) return null;
          return applyUnary(this.files.atoms, op, operand2);
        }
        if (kind.op === UnOp.Not) {
          const operand = this.evaluateConstant(initializers, kind.operand);
          if (operand === null) return null;
          return applyUnary(this.files.atoms, UnOp.Not, operand);
        }
        break;
      }
      case ExprKindTag.Template: {
        const exprs = kind.exprs;
        const substitutions = pinned(new Vec<Constant>(64));
        const range = exprs.range();
        const all = hir.ids;
        const [from, to] = range;
        for (let i = from; i < to; i++) {
          const substitution = exprIdFrom(all[i]);
          const evaluate = this.evaluate(initializers, substitution);
          if (evaluate === null) return null;
          substitutions.push(evaluate);
        }
        const range2 = fileInTemplateTexts(hir, exprs).range();
        const ids = hir.ids;
        const [from2, to2] = range2;
        const texts = pinned(new Vec<u32>(64));
        texts.reserve(Math.max(to2 - from2, 0));
        for (let i = from2; i < to2; i++) texts.push(atomFrom(ids[i]));
        return applyTemplate(this.files.atoms, texts.all(), substitutions.all(), MAX_FOLDED_STRING_BYTES);
      }
      case ExprKindTag.Ident: {
        const binding = bound.binding(expression);
        if (binding.kind !== BindingTag.Symbol) return null;
        const symbol = binding.value;
        const decls = bound.symbol(symbol).decls;
        const item = decls.length === 1 ? decls[0] : null;
        if (!(decls.length === 1 && item !== null && item.kind === DeclKind.EnumMember)) return null;
        const member = item.value;
        const list = bound.enumMemberOwner;
        const owner = (list !== null ? list.all() : [])[member];
        if (owner === initializers.declaration) return initializers.findEarlier(hir, member);
        const id = bound.declaredSymbol({ kind: DeclKind.Enum, value: owner });
        const enumeration = new Sym(file, id);
        const enumMembers = hir.enumMembers;
        const enumId = this.findMember(enumeration, (enumMembers !== null ? enumMembers.all() : [])[member].name);
        if (enumId === null) return null;
        const [enumIdOwner, enumIdMember] = enumId;
        return this.evaluateMemberFound(initializers, expression, [enumeration, enumIdOwner, enumIdMember]);
      }
      case ExprKindTag.Dot:
      case ExprKindTag.Index:
        return this.evaluateLength(initializers, expression) ?? this.evaluateMemberRead(initializers, expression);
      case ExprKindTag.Cond: {
        const test = kind.test;
        const branches2 = fileInBranches(hir, kind.branches);
        const test2 = this.evaluateConstant(initializers, test);
        if (test2 === null) return null;
        const isTruthy = this.isTruthy(test2);
        if (isTruthy === null) return null;
        const arm = isTruthy ? branches2.yes : branches2.no;
        return this.evaluateConstant(initializers, arm);
      }
    }
    return null;
  }

  evaluateLength(initializers: Initializers, access: ExprId): Constant | null {
    const hir = this.files.hir(initializers.file);
    const key = fileInMemberKey(hir, access);
    if (key === null) return null;
    if (key[1].kind !== MemberKeyKind.Name) return null;
    const text = key[0];
    const name = getValueOfMemberKey(key[1]);
    if (name !== atomLength) return null;
    const evaluate = this.evaluate(initializers, text);
    if (evaluate === null) return null;
    if (evaluate.kind !== ConstantKind.String) return null;
    const evaluateText = evaluate.value;
    initializers.restOn(KnownTo.BuildAlone);
    const length = wtf8LenUtf16(this.files.atoms.bytes(evaluateText));
    return { kind: ConstantKind.Number, value: length };
  }

  evaluateMemberRead(initializers: Initializers, access: ExprId): Constant | null {
    "use inline";
    const found = this.findNamedMember(initializers.file, access);
    if (found === null) return null;
    return this.evaluateMemberFound(initializers, access, found);
  }

  evaluateMemberFound(initializers: Initializers, access: ExprId, found: [Sym, EnumId, EnumMemberId]): Constant | null {
    const { file, declaration, named } = initializers;
    const hir = this.files.hir(file);
    const [enumeration, owner, member] = found;
    if (enumeration.file === file && owner === declaration) return initializers.findEarlier(hir, member);
    if (named === Named.Own) return null;
    const hasRunBefore =
      enumeration.file === file ? isMemberVisitedBefore(hir, member, access) : !this.graph.half({ kind: ModuleRefKind.File, value: file });
    let other: [FileId, EnumId, Named];
    if (hasRunBefore) {
      other = [enumeration.file, owner, Named.OwnAndEarlier];
    } else {
      if (!hasRunBefore && enumeration.file === file) return null;
      other = [enumeration.file, owner, Named.Own];
    }
    const evaluation = this.known.evaluation(other);
    if (evaluation.kind !== EvaluationKind.Done) {
      initializers.askedFor.value = other;
      return null;
    }
    const values = evaluation.value;
    const member2 = this.readMember(file, access, found, values);
    if (member2 === null) return null;
    const [read, knownTo] = member2;
    initializers.restOn(enumeration.file === file ? knownTo : KnownTo.BuildAlone);
    if (read.validity === Validity.WhileObjectIsNotHandedOn) {
      const parts = pinned(new Vec<Evaluated>(64));
      const file = enumeration.file;
      for (const part of this.files.bound(file).symbol(enumeration.id).decls) {
        const fileId: [FileId, EnumId, Named] | null = part.kind === DeclKind.Enum ? [file, part.value, Named.OwnAndEarlier] : null;
        if (fileId === null) continue;
        const evaluation = this.known.evaluation(fileId);
        switch (evaluation.kind) {
          case EvaluationKind.Done: {
            const evaluated = evaluation.value;
            if (!evaluated.mayStoreOverMembers) {
              parts.push(evaluated);
              break;
            }
            return null;
          }
          case EvaluationKind.NotAsked:
          case EvaluationKind.Waiting:
            initializers.askedFor.value = fileId;
            return null;
        }
      }
      initializers.restOn(KnownTo.BuildAlone);
      const reliesOn = initializers.reliesOn;
      const reliedOn = this.known.reliedOn;
      const evaluateds = parts.all();
      for (const reliedOn of [enumeration] as const) if (!reliesOn.all().some(other => other.equals(reliedOn))) reliesOn.push(reliedOn);
      for (const part of evaluateds) {
        const [from, to]: [usize, usize] = part.reliedOn();
        for (let i = from; i < to; i++) {
          const reliedOn2 = reliedOn.room[i];
          if (!reliesOn.all().some(other => other.equals(reliedOn2))) reliesOn.push(reliedOn2);
        }
      }
    }
    return read.value;
  }
}

export function findParent(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, expression: ExprId): [ExprId, Parent] {
  let outermost: ExprId = expression;
  for (;;) {
    const parent = bound.parentOfExpr(outermost);
    if (parent.kind === ParentKind.Expr && fileInTypeAssertionOperand(hir, parent.value) === outermost) outermost = parent.value;
    else return [outermost, parent];
  }
}

function isReadUnder(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, outermost: ExprId, parent: Parent): boolean {
  let isDeleted: boolean = false;
  if (parent.kind === ParentKind.Expr) {
    const parent2 = parent.value;
    const kind = hir.exprs[parent2].kind;
    if (kind.kind === ExprKindTag.Unary && kind.op === UnOp.Delete) isDeleted = true;
  }
  return !isDeleted && bound.getAssignmentTarget(hir, outermost) === null;
}

export function isRead(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, access: ExprId): boolean {
  "use inline";
  const [outermost, parent] = findParent(hir, bound, access);
  return isReadUnder(hir, bound, outermost, parent);
}

function isPlainRead(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, access: ExprId): boolean {
  const [outermost, parent] = findParent(hir, bound, access);
  let isCallee: boolean;
  if (parent.kind === ParentKind.Expr) {
    const parent2 = parent.value;
    const kind = hir.exprs[parent2].kind;
    if (kind.kind === ExprKindTag.Call) {
      const call = kind.value;
      isCallee = hir.calls[call].callee === outermost;
    } else if (kind.kind === ExprKindTag.TaggedTemplate) {
      const template = kind.value;
      isCallee = hir.calls[template].callee === outermost;
    } else {
      isCallee = false;
    }
  } else {
    isCallee = false;
  }
  return !isCallee && isReadUnder(hir, bound, outermost, parent);
}

function findObjectOfLinkOfNoChain(hir: Pinned<FileInInArena>, access: ExprId): ExprId | null {
  const kind = hir.exprs[access].kind;
  if ((kind.kind === ExprKindTag.Dot && kind.chain === Chain.No) || (kind.kind === ExprKindTag.Index && kind.chain === Chain.No)) {
    const obj = getObjOfExprKind(kind);
    return obj;
  }
  return null;
}

function isLinkOfNoChain(hir: Pinned<FileInInArena>, access: ExprId): boolean {
  return findObjectOfLinkOfNoChain(hir, access) !== null;
}

function isWrittenAsString(hir: Pinned<FileInInArena>, initializer: ExprId): boolean {
  const isText = (expression: ExprId): boolean => {
    const kind = hir.exprs[fileInSkipTypeAssertions(hir, expression)].kind;
    if (kind.kind === ExprKindTag.String || kind.kind === ExprKindTag.Template) return true;
    return false;
  };
  const kind = hir.exprs[fileInSkipTypeAssertions(hir, initializer)].kind;
  if (kind.kind === ExprKindTag.Binary && kind.op === BinOp.Add) {
    const { left, right } = kind;
    return isText(left) || isText(right);
  }
  return isText(initializer);
}

export function isEnum(bound: Pinned<BoundInInArena>, symbol: SymbolId): boolean {
  const all = bound.symbol(symbol).decls;
  const decl = all.length > 0 ? all[0] : null;
  if (decl !== null && decl.kind === DeclKind.Enum) return true;
  return false;
}

export function linksNamesAlone(site: ImportSiteKind): boolean {
  switch (site.kind) {
    case ImportSiteKindTag.Import:
    case ImportSiteKindTag.ExportFrom:
    case ImportSiteKindTag.ExportStar:
      return true;
    case ImportSiteKindTag.JsxRuntime:
    case ImportSiteKindTag.JsxPackage:
    case ImportSiteKindTag.ImportEquals:
    case ImportSiteKindTag.ImportCall:
    case ImportSiteKindTag.Require:
    case ImportSiteKindTag.RequireResolve:
    case ImportSiteKindTag.ImportMetaRequire:
    case ImportSiteKindTag.ImportMetaResolve:
    case ImportSiteKindTag.GetBuiltinModule:
    case ImportSiteKindTag.MockModule:
    case ImportSiteKindTag.ImportByTestRunner:
    case ImportSiteKindTag.RequireByTestRunner:
      return false;
  }
}

class DataLinks implements Value {
  constructor(
    readonly files: Inline<Pinned<Vec<FileId>>>,
    readonly hasOtherReferences: Inline<Pinned<Vec<boolean>>>,
  ) {}

  noteOtherReference(this: Pinned<DataLinks>, module: ModuleRef): void {
    if (module.kind === ModuleRefKind.File) {
      const file = module.value;
      const place = searchBy(this.files.all(), x => fileIdCmp(x, file));
      if (!(place instanceof ThrownUsize)) this.hasOtherReferences.room[place] = true;
    }
  }

  lookAtBinding(this: Pinned<DataLinks>, binding: ImportBinding): void {
    switch (binding.kind) {
      case ImportBindingKind.Namespace: {
        const module = binding.module;
        if (binding.phase !== ImportPhase.Evaluation) {
          this.noteOtherReference(module);
          return;
        }
        return;
      }
      case ImportBindingKind.NamespaceRead:
        this.noteOtherReference(binding.module);
        return;
      case ImportBindingKind.Exports:
        this.noteOtherReference(binding.module);
        return;
      case ImportBindingKind.Local:
      case ImportBindingKind.Unused:
      case ImportBindingKind.Unbound:
      case ImportBindingKind.Variable:
      case ImportBindingKind.Builtin:
      case ImportBindingKind.CapturedBuiltin:
      case ImportBindingKind.BuiltinMember:
      case ImportBindingKind.Synthetic:
        return;
    }
  }

  lookAt(this: Pinned<DataLinks>, row: Pinned<FileRow>): void {
    const all = row.imports.all();
    for (const [, binding] of all) this.lookAtBinding(binding);
    const importBindings = row.members.all();
    for (const [, binding] of importBindings) this.lookAtBinding(binding);
    const jsxImports = row.jsx.all();
    for (const [, binding] of jsxImports) {
      this.lookAtBinding(binding);
      if (binding.kind === ImportBindingKind.Namespace) this.noteOtherReference(binding.module);
    }
    for (const module of row.namespaceValues.all()) this.noteOtherReference(module);
    for (const export_ of row.exports.all()) {
      const binding = export_.binding;
      if (binding.kind === ExportBindingKind.Namespace || binding.kind === ExportBindingKind.Indirect) {
        this.noteOtherReference(binding.module);
      }
    }
    const importSiteKinds = row.sites.all();
    for (const [site, answer] of importSiteKinds) {
      if (linksNamesAlone(site)) continue;
      switch (answer.kind) {
        case StoredSiteAnswerKind.Module: {
          const module = answer.value;
          this.noteOtherReference(module);
          break;
        }
        case StoredSiteAnswerKind.AllModules:
          this.hasOtherReferences.room.fill(true, 0, this.hasOtherReferences.length);
          break;
        case StoredSiteAnswerKind.Candidates: {
          const [from, to] = answer.value;
          for (let i = from; i < to; i++) {
            const spelled = row.spellings.room[i];
            this.noteOtherReference(spelled.module);
          }
          break;
        }
        case StoredSiteAnswerKind.Failed:
        case StoredSiteAnswerKind.Erased:
          break;
      }
    }
  }
}

export function listDataLinkedByNamesAlone(
  rows: Lasting<Pinned<FileRow>[]>,
  formsRequireChecksFirst: Lasting<[FileId, FileId][]>,
): Lasting<FileId[]> {
  const isData = (row: Pinned<FileRow>): boolean => row.interop.kind === ModuleKind.Data && !row.isLibrary;
  const files = pinned(new Vec<u32>());
  for (const row of rows) {
    if (!isData(row)) continue;
    files.push(row.file);
  }
  if (files.length === 0) return [];
  const links = pinned(new DataLinks(files.moved(), vecOf(filled(files.length, false))));
  for (const row of rows) links.lookAt(row);
  for (const [, form] of formsRequireChecksFirst) links.noteOtherReference({ kind: ModuleRefKind.File, value: form });
  const all = links.files.all();
  const linksAll = links.hasOtherReferences.all();
  const count = Math.min(all.length, linksAll.length);
  const vec: Pinned<Vec<FileId>> = new Vec<u32>();
  for (let i = 0; i < count; i++) {
    const item = all[i];
    if (linksAll[i]) continue;
    vec.push(item);
  }
  return vec.all();
}

class ThrownFileIdAndEnumIdAndKnownMembersNamed {
  constructor(readonly error: [u32, u32, Named]) {}
}
