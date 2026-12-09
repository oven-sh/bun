"use on demand";
"use among threads";
import { concat } from "../../../rust/buf.ts";
import { type Bytes, bytesOf, isSame } from "../../../rust/bytes.ts";
import { orderOf } from "../../../rust/core.ts";
import { anyFrom, positionFrom } from "../../../rust/lists.ts";
import { Vec, mappedList, partitionPoint, pinned, sortPart, vecOf } from "../../../rust/vec.ts";
import { isUtf8 } from "../../../simd/utf8.ts";
import { bitOf, latin1, letters, subarray } from "dough";
import { BUN_OF_TEST_FILE, GLOBALS_LEFT_ALONE, LOADED_BELOW_VITEST, LOADED_BY_WORKER } from "../builtins/resolve.ts";
import { plan } from "./hoisted-mocks.ts";
import { POSITION, finishFile, putAroundBody, writeConstant, writeImport } from "./react-compiler/module-items.ts";
import { isTestModule } from "../../ast/import-record.ts";
import { JEST_GLOBALS, Jest } from "../../js-parser/parser.ts";
import { ATOM_NONE, type Interner, KNOWN_default, type SemaAtom, jest, module as atomModule, require } from "../../sema/atom.ts";
import { type BoundInInArena, ParentKind } from "../../sema/bind/index.ts";
import { BindingKind, BindingTag } from "../../sema/bind/runtime.ts";
import {
  BinOp,
  Branches,
  Call,
  Chain,
  EMPTY_ID_LIST,
  EXPR_ID_NONE,
  type Expr,
  type ExprId,
  type ExprKind,
  ExprKindTag,
  Import,
  type ImportSpec,
  type ImportSpecId,
  Keyword,
  NAME_QUALIFIED,
  Name,
  type NameId,
  NameKind,
  PatKindTag,
  PatProp,
  PropKeyKind,
  PropKind,
  STMT_ID_NONE,
  Span,
  type StmtId,
  StmtKindTag,
  TYPE_NODE_ID_NONE,
  TextRange,
  type TypeNodeKind,
  TypeNodeKindTag,
  UnOp,
  VarDecl,
  VarKind,
  fileInAddCall,
  fileInAddImport,
  fileInAddPatProps,
  fileInAddVarDecls,
  fileInDot,
  fileInExpr,
  fileInFromFile,
  fileInList,
  fileInNumber,
  fileInPat,
  fileInStmt,
  fileInStoreBranches,
  fileInTy,
  importSpecIdFrom,
} from "../../sema/hir.ts";
import { ImportSpecifierKind } from "../../sema/import-sites.ts";
import { ModuleFormat } from "../../sema/module-format.ts";
import type { FileInGrowable, FileInInArena } from "../../sema/node.ts";
import { type TransformRequest, TreeChange } from "../../sema/resolve/code-host.ts";

const MODULE: Bytes = bytesOf("bun:test");

const MODULE_OF_VITEST: Bytes = bytesOf("vitest");

const MODULE_OF_CHAI: Bytes = bytesOf("chai");

const LOCAL_NAME_PREFIX: Bytes = bytesOf("%test:");

const NAME_OF_VITEST_PREFIX: Bytes = bytesOf("%vitest:");

const MODULE_OF_BUN: Bytes = bytesOf("bun");

function imports(request: Pinned<TransformRequest>, atoms: Pinned<Interner>, isWanted: (a: Bytes) => boolean): boolean {
  const found = request.analysis.importSites.some(item => {
    const specifier = item.specifier;
    return specifier.kind === ImportSpecifierKind.Constant && isWanted(atoms.bytes(specifier.value));
  });
  return found;
}

function writesImportOfValues(hir: Pinned<FileInInArena>, module: SemaAtom): boolean {
  const all = hir.imports;
  let found: boolean = false;
  for (const item of all) {
    if (item.spec === module && !item.typeOnly) {
      let holds: boolean = item.default_ !== ATOM_NONE || item.namespace !== ATOM_NONE;
      if (!holds) {
        const from = item.named.start;
        const end = (item.named.start + item.named.len) >>> 0;
        holds = anyFrom(from, end, i => !hir.importSpecs[importSpecIdFrom(i)].typeOnly);
      }
      if (holds) {
        found = true;
        break;
      }
    }
  }
  return found;
}

function findUses(request: Pinned<TransformRequest>, names: Lasting<SemaAtom[]>): Vec<[ExprId, usize]> {
  const bound = request.bound;
  const all = request.hir.exprs;
  const count = all.length;
  const vec = pinned(new Vec<[u32, usize]>());
  for (let item = 0; item < count; item++) {
    const f = ([expression, node]: [ExprId, Expr]): [ExprId, usize] | null => {
      const kind = node.kind;
      if (kind.kind !== ExprKindTag.Ident) return null;
      const written = kind.value;
      const name = positionFrom(0, names.length, i => names[i] === written);
      if (name === null) return null;
      const isFree = bound.isEvaluatedIdent(expression) && bound.binding(expression).kind === BindingTag.Free;
      return isFree ? [expression, name] : null;
    };
    const exprId = f([item, all[item]]);
    if (exprId === null) continue;
    vec.push(exprId);
  }
  return vec.moved();
}

const enum ReadsKind {
  Value,
  Type,
}
type Reads = { readonly kind: ReadsKind.Value } | { readonly kind: ReadsKind.Type; readonly value: ExprId };

function findHowUseReads(request: Pinned<TransformRequest>, expression: ExprId): Reads | null {
  if (request.bound.isStoredTo(request.hir, expression)) return null;
  const parentOfExpr = request.bound.parentOfExpr(expression);
  if (parentOfExpr.kind !== ParentKind.Expr) return { kind: ReadsKind.Value };
  const user = parentOfExpr.value;
  const kind = request.hir.exprs[user].kind;
  if (kind.kind === ExprKindTag.Unary && kind.op === UnOp.Typeof) return { kind: ReadsKind.Type, value: user };
  if (kind.kind === ExprKindTag.Unary && kind.op === UnOp.Delete) return null;
  return { kind: ReadsKind.Value };
}

class Flavor implements Value {
  constructor(
    readonly variable: SemaAtom,
    readonly lacksName: RunnerNamesRunner,
  ) {}
}

const enum RunnerNamesRunner {
  Bun,
  Vitest,
}

class OwnGlobal implements Value {
  constructor(
    readonly variable: SemaAtom,
    readonly bit: u32,
  ) {}
}

class Asked implements Value {
  constructor(
    readonly byWorker: SemaAtom | null,
    readonly flavor: Flavor | null,
    readonly ownGlobal: OwnGlobal | null,
  ) {}
}

function chooseByFlavor(file: FileInGrowable, atoms: Pinned<Interner>, chosen: ExprId, asked: Asked, branches: Branches): void {
  const pos = file.exprs.room[chosen].pos;
  const end = file.exprs.room[chosen].end;
  const ask = (file: FileInGrowable, variable: SemaAtom, value: ExprId): ExprId => {
    const target = fileInExpr(file, { kind: ExprKindTag.Ident, value: variable }, pos, end);
    const op = BinOp.Nullish as BinOp | null;
    return fileInExpr(file, { kind: ExprKindTag.Assign, op: op ?? 255, target, value }, pos, end);
  };
  const variable = asked.byWorker;
  const byWorker = variable !== null ? ask(file, variable, writeQuestionOfRealm(file, atoms)) : null;
  const flavor = asked.flavor;
  let flavor2: ExprId | null;
  if (flavor !== null) {
    const value = writeQuestion(file, atoms);
    const operand = ask(file, flavor.variable, value);
    flavor2 =
      flavor.lacksName === RunnerNamesRunner.Vitest
        ? operand
        : fileInExpr(file, { kind: ExprKindTag.Unary, op: UnOp.Not, operand }, pos, end);
  } else {
    flavor2 = null;
  }
  const own = asked.ownGlobal;
  let ownGlobal: ExprId | null;
  if (own !== null) {
    const value = writeQuestionOfOwnGlobals(file, atoms);
    const left = ask(file, own.variable, value);
    const bit = fileInNumber(file, own.bit);
    const right = fileInExpr(file, { kind: ExprKindTag.Number, value: bit }, pos, end);
    ownGlobal = fileInExpr(file, { kind: ExprKindTag.Binary, op: BinOp.BitAnd, left, right }, pos, end);
  } else {
    ownGlobal = null;
  }
  const all: Lasting<(u32 | null)[]> = [byWorker, flavor2, ownGlobal];
  let sum: u32 | null = null;
  for (const item of all) {
    if (item === null) continue;
    const exprId: ExprId =
      sum === null ? item : fileInExpr(file, { kind: ExprKindTag.Binary, op: BinOp.Or, left: sum, right: item }, pos, end);
    sum = exprId;
  }
  const test = sum!;
  const branches2 = fileInStoreBranches(file, branches);
  file.exprs.room[chosen] = file.exprs.room[chosen].withKind({ kind: ExprKindTag.Cond, test, branches: branches2 });
}

function writeUseByFlavor(
  file: FileInGrowable,
  atoms: Pinned<Interner>,
  expression: ExprId,
  given: [SemaAtom, SemaAtom, Asked],
  reads: Reads,
): void {
  const [written, local, flavor] = given;
  const pos = file.exprs.room[expression].pos;
  const end = file.exprs.room[expression].end;
  const free = fileInExpr(file, { kind: ExprKindTag.Ident, value: written }, pos, end);
  if (reads.kind === ReadsKind.Value) {
    const ofRunner = fileInExpr(file, { kind: ExprKindTag.Ident, value: written }, pos, end);
    writeUse(file, ofRunner, written, local);
    const branches = new Branches(free, ofRunner);
    chooseByFlavor(file, atoms, expression, flavor, branches);
    return;
  }
  const user = reads.value;
  writeUse(file, expression, written, local);
  const filePos = file.exprs.room[user].pos;
  const fileEnd = file.exprs.room[user].end;
  const typeOf2 = (operand: ExprId): ExprKind => ({ kind: ExprKindTag.Unary, op: UnOp.Typeof, operand });
  const yes = fileInExpr(file, typeOf2(free), filePos, fileEnd);
  const no = fileInExpr(file, typeOf2(expression), filePos, fileEnd);
  chooseByFlavor(file, atoms, user, flavor, new Branches(yes, no));
}

function differsByFlavor(name: string): boolean {
  "use inline";
  if (
    name === "test" ||
    name === "it" ||
    name === "describe" ||
    name === "beforeAll" ||
    name === "beforeEach" ||
    name === "afterEach" ||
    name === "afterAll" ||
    name === "onTestFinished" ||
    name === "aroundEach" ||
    name === "aroundAll" ||
    name === "vi"
  )
    return true;
  return false;
}

function writeUseOfEitherRunner(
  file: FileInGrowable,
  atoms: Pinned<Interner>,
  expression: ExprId,
  given: [SemaAtom, SemaAtom, SemaAtom],
  asked: Asked,
): void {
  const [written, ofBun, ofVitest] = given;
  const pos = file.exprs.room[expression].pos;
  const end = file.exprs.room[expression].end;
  const yes = fileInExpr(file, { kind: ExprKindTag.Ident, value: written }, pos, end);
  writeUse(file, yes, written, ofVitest);
  const no = fileInExpr(file, { kind: ExprKindTag.Ident, value: written }, pos, end);
  writeUse(file, no, written, ofBun);
  const byFlavor = new Asked(null, asked.flavor, null);
  if (asked.byWorker === null && asked.ownGlobal === null) {
    chooseByFlavor(file, atoms, expression, byFlavor, new Branches(yes, no));
    return;
  }
  const ofRunner = fileInExpr(file, { kind: ExprKindTag.Ident, value: written }, pos, end);
  chooseByFlavor(file, atoms, ofRunner, byFlavor, new Branches(yes, no));
  const branches = new Branches(fileInExpr(file, { kind: ExprKindTag.Ident, value: written }, pos, end), ofRunner);
  const byRealm = new Asked(asked.byWorker, null, asked.ownGlobal);
  chooseByFlavor(file, atoms, expression, byRealm, branches);
}

function writeQuestionOfRealm(file: FileInGrowable, atoms: Pinned<Interner>): ExprId {
  const add = (file: FileInGrowable, kind: ExprKind): ExprId => fileInExpr(file, kind, POSITION, POSITION);
  let bun: ExprId = add(file, { kind: ExprKindTag.Ident, value: atoms.intern(BUN_OF_TEST_FILE) });
  if (!file.isJs) {
    const ty = fileInTy(file, { kind: TypeNodeKindTag.Keyword, value: Keyword.Any }, POSITION, POSITION);
    bun = add(file, { kind: ExprKindTag.As, expr: bun, ty });
  }
  const name = atoms.intern(letters("isMainThread"));
  const member = fileInDot(file, [bun, Chain.No], [name, POSITION], POSITION);
  const operand = add(file, member);
  return add(file, { kind: ExprKindTag.Unary, op: UnOp.Not, operand });
}

function writeCallOfJest(file: FileInGrowable, atoms: Pinned<Interner>, asksForOwnGlobals: boolean): ExprId {
  const add = (file: FileInGrowable, kind: ExprKind): ExprId => fileInExpr(file, kind, POSITION, POSITION);
  let bun: ExprId = add(file, { kind: ExprKindTag.Ident, value: atoms.intern(BUN_OF_TEST_FILE) });
  if (!file.isJs) {
    const ty = fileInTy(file, { kind: TypeNodeKindTag.Keyword, value: Keyword.Any }, POSITION, POSITION);
    bun = add(file, { kind: ExprKindTag.As, expr: bun, ty });
  }
  const callee = fileInDot(file, [bun, Chain.No], [jest, POSITION], POSITION);
  const callee2 = add(file, callee);
  const ownGlobals = add(file, asksForOwnGlobals ? { kind: ExprKindTag.True } : { kind: ExprKindTag.False });
  const args = fileInList<ExprId>(file, [ownGlobals]);
  const call = fileInAddCall(
    file,
    new Call(callee2, args, /* typeArgs */ 0xffffffff, /* closePos */ POSITION, Chain.No, /* isPure */ false),
  );
  return add(file, { kind: ExprKindTag.Call, value: call });
}

function writeQuestionOfOwnGlobals(file: FileInGrowable, atoms: Pinned<Interner>): ExprId {
  const left = writeCallOfJest(file, atoms, true);
  const zero = fileInNumber(file, 0);
  const right = fileInExpr(file, { kind: ExprKindTag.Number, value: zero }, POSITION, POSITION);
  return fileInExpr(file, { kind: ExprKindTag.Binary, op: BinOp.BitOr, left, right }, POSITION, POSITION);
}

function writeQuestion(file: FileInGrowable, atoms: Pinned<Interner>): ExprId {
  const left = writeCallOfJest(file, atoms, false);
  const one = fileInNumber(file, 1);
  const right = fileInExpr(file, { kind: ExprKindTag.Number, value: one }, POSITION, POSITION);
  return fileInExpr(file, { kind: ExprKindTag.Binary, op: BinOp.EqEqEq, left, right }, POSITION, POSITION);
}

function writeFlavor(file: FileInGrowable, atoms: Pinned<Interner>, flavor: Flavor): StmtId {
  "use inline";
  const init = writeQuestion(file, atoms);
  return writeAnswer(file, flavor.variable, init);
}

function writeAnswer(file: FileInGrowable, variable: SemaAtom, init: ExprId): StmtId {
  const pat = fileInPat(file, { kind: PatKindTag.Ident, value: variable }, POSITION, POSITION);
  const declarations = fileInAddVarDecls(file, [
    new VarDecl(pat, TYPE_NODE_ID_NONE, init, VarKind.Var, /* flags */ 0, /* loc */ TextRange.default()),
  ]);
  return fileInStmt(file, { kind: StmtKindTag.Var, value: declarations }, POSITION);
}

function writeUse(file: FileInGrowable, expression: ExprId, written: SemaAtom, local: SemaAtom): void {
  if (file.isJs) {
    file.exprs.room[expression] = file.exprs.room[expression].withKind({ kind: ExprKindTag.Ident, value: local });
    return;
  }
  const pos = file.exprs.room[expression].pos;
  const end = file.exprs.room[expression].end;
  const value = fileInExpr(file, { kind: ExprKindTag.Ident, value: local }, pos, end);
  const any_ = fileInTy(file, { kind: TypeNodeKindTag.Keyword, value: Keyword.Any }, pos, end);
  const untyped = fileInExpr(file, { kind: ExprKindTag.As, expr: value, ty: any_ }, pos, end);
  const queried = fileInExpr(file, { kind: ExprKindTag.Ident, value: written }, pos, end);
  const all: Lasting<[u32, u32][]> = [[written, pos]];
  const start = file.names.length;
  for (const [text, packedPos] of all) file.names.push(new Name(text, packedPos));
  const names = file.names.all();
  const from = start + 1;
  for (let i = from; i < names.length; i++) names[i] = names[i].withPackedPos((names[i].packedPos | NAME_QUALIFIED) >>> 0);
  const name = Span.new<NameId>(start, file.names.length - start);
  const query: TypeNodeKind = {
    kind: TypeNodeKindTag.Typeof,
    name,
    args: EMPTY_ID_LIST,
    hasTypeArguments: false,
    expr: queried,
  };
  const query2 = fileInTy(file, query, pos, end);
  file.exprs.room[expression] = file.exprs.room[expression].withKind({ kind: ExprKindTag.As, expr: untyped, ty: query2 });
}

function writeRequireOfFile(file: FileInGrowable, bound: Pinned<BoundInInArena>): ExprId {
  const declared = bound.lookup(bound.scopes[0].locals, require);
  const isDeclared = declared !== null && bound.bindingKind(declared) !== BindingKind.NoBinding;
  if (!isDeclared) return fileInExpr(file, { kind: ExprKindTag.Ident, value: require }, POSITION, POSITION);
  const module = fileInExpr(file, { kind: ExprKindTag.Ident, value: atomModule }, POSITION, POSITION);
  const member = fileInDot(file, [module, Chain.No], [require, POSITION], POSITION);
  return fileInExpr(file, member, POSITION, POSITION);
}

function writeRequire(
  file: FileInGrowable,
  given: [Pinned<Interner>, Pinned<BoundInInArena>],
  module: Bytes,
  names: Lasting<[SemaAtom, SemaAtom][]>,
): StmtId {
  const [atoms, bound] = given;
  const properties2 = pinned(new Vec<PatProp>());
  properties2.reserve(names.length);
  for (const [imported, local] of names) {
    properties2.push(
      new PatProp(
        { kind: PropKeyKind.Name, value: imported },
        NameKind.Identifier,
        fileInPat(file, { kind: PatKindTag.Ident, value: local }, POSITION, POSITION),
        /* default_ */ EXPR_ID_NONE,
        /* isRest */ false,
        POSITION,
        /* keyPos */ POSITION,
        /* end */ POSITION,
      ),
    );
  }
  const properties = fileInAddPatProps(file, properties2.all());
  const pat = fileInPat(file, { kind: PatKindTag.Object, value: properties }, POSITION, POSITION);
  const callee = writeRequireOfFile(file, bound);
  return writeConstant(file, pat, callee, atoms.intern(module));
}

function writeBun(file: FileInGrowable, given: [Pinned<Interner>, Pinned<BoundInInArena>], format: ModuleFormat): StmtId {
  const [atoms, bound] = given;
  const local = atoms.intern(BUN_OF_TEST_FILE);
  if (format === ModuleFormat.Esm) {
    const all: Lasting<[u32, u32][]> = [[KNOWN_default, local]];
    return writeImport(file, atoms, MODULE_OF_BUN, vecOf(all).all());
  }
  const pat = fileInPat(file, { kind: PatKindTag.Ident, value: local }, POSITION, POSITION);
  const callee = writeRequireOfFile(file, bound);
  return writeConstant(file, pat, callee, atoms.intern(MODULE_OF_BUN));
}

class NamesOfChai implements Value {
  constructor(
    readonly vitest: SemaAtom,
    readonly names: [SemaAtom, SemaAtom],
  ) {}

  static new(atoms: Pinned<Interner>): NamesOfChai {
    "use inline";
    return new NamesOfChai(atoms.intern(MODULE_OF_VITEST), [atoms.intern(letters("assert")), atoms.intern(letters("should"))]);
  }

  mayStandIn(import_: Import): boolean {
    return !import_.typeOnly && import_.spec === this.vitest;
  }

  holds(name: ImportSpec): boolean {
    "use inline";
    return !name.typeOnly && (name.imported === this.names[0] || name.imported === this.names[1]);
  }

  areImportedIn(hir: Pinned<FileInInArena>): boolean {
    const all = hir.imports;
    let found: boolean = false;
    for (const item of all) {
      if (this.mayStandIn(item)) {
        const from = item.named.start;
        const end = (item.named.start + item.named.len) >>> 0;
        if (anyFrom(from, end, i => this.holds(hir.importSpecs[importSpecIdFrom(i)]))) {
          found = true;
          break;
        }
      }
    }
    return found;
  }

  takeOutOf(file: FileInGrowable, atoms: Pinned<Interner>): Vec<StmtId> {
    const added = pinned(new Vec<u32>());
    const end = file.imports.length;
    for (let index = 0; index < end; index++) {
      const import_ = file.imports.room[index];
      if (!this.mayStandIn(import_)) continue;
      const { start, len } = import_.named;
      const names = subarray(file.importSpecs.room, start, (start + len) >>> 0);
      sortPart(names, 0, names.length, (x, y) => {
        const holds = this.holds(x);
        const holds2 = this.holds(y);
        return bitOf(holds) - bitOf(holds2);
      });
      const kept = partitionPoint(names, 0, names.length, name => !this.holds(name)) >>> 0;
      if (kept === len) continue;
      const ofChai = file.imports.length;
      for (let i = kept; i < names.length; i++) names[i] = names[i].withImport(ofChai);
      file.imports.room[index] = file.imports.room[index].withNamed(Span.new<ImportSpecId>(start, kept));
      fileInAddImport(
        file,
        new Import(
          /* spec */ atoms.intern(MODULE_OF_CHAI),
          /* default_ */ ATOM_NONE,
          import_.defaultPos,
          /* namespace */ ATOM_NONE,
          import_.namespacePos,
          import_.clauseStart,
          import_.clauseEnd,
          import_.namespaceStart,
          /* named */ Span.new((start + kept) >>> 0, (len - kept) >>> 0),
          /* hasNamedImports */ true,
          import_.typeOnly,
          import_.isDeferred,
          import_.mode,
          STMT_ID_NONE,
          /* attributes */ EXPR_ID_NONE,
          import_.loadedAs,
        ),
      );
      added.push(fileInStmt(file, { kind: StmtKindTag.Import, value: ofChai }, POSITION));
    }
    return added.moved();
  }
}

export class FileOfTestRun implements Value {
  constructor(
    readonly hasGlobalsOfVitest: boolean,
    readonly isEntryPoint: boolean,
    readonly mayLoadBelowVitest: boolean,
    readonly mayLoadInWorker: boolean,
  ) {}

  static default(): FileOfTestRun {
    return new FileOfTestRun(
      /* hasGlobalsOfVitest */ false,
      /* isEntryPoint */ false,
      /* mayLoadBelowVitest */ false,
      /* mayLoadInWorker */ false,
    );
  }
}

export function importUsedNames(atoms: Pinned<Interner>, request: Pinned<TransformRequest>, fileOfRun: FileOfTestRun): TreeChange {
  const isOfVitest =
    fileOfRun.hasGlobalsOfVitest ||
    imports(request, atoms, module => isSame(module, MODULE_OF_VITEST)) ||
    writesImportOfValues(request.hir, atoms.intern(MODULE_OF_VITEST));
  const module = isOfVitest ? MODULE_OF_VITEST : MODULE;
  const count = JEST_GLOBALS.length;
  const asksFlavorOfRun = fileOfRun.mayLoadBelowVitest && !isOfVitest;
  const bits = pinned(new Vec<u32>());
  const given = pinned(new Vec<Bytes>());
  for (let item = 0; item < count; item++) {
    const name = JEST_GLOBALS[item];
    if (!(isOfVitest ? !Jest.isOfBunOnly(name) : asksFlavorOfRun || !Jest.isOfVitestOnly(name))) continue;
    bits.push((1 << item) >>> 0);
    given.push(bytesOf(name));
  }
  const names = mappedList<Bytes, u32>(given.all(), item => atoms.intern(item));
  const uses = pinned(findUses(request, names.all()));
  const hoisting = plan(request, atoms, isOfVitest, fileOfRun.isEntryPoint);
  const namesOfChai = NamesOfChai.new(atoms);
  if (uses.length === 0 && hoisting === null && !namesOfChai.areImportedIn(request.hir)) return TreeChange.Unchanged;
  const withPrefix = (prefix: Bytes): Pinned<Vec<SemaAtom>> => {
    return mappedList<Bytes, u32>(given.all(), item => atoms.intern(concat(prefix, item).bytes()));
  };
  const ofRunner = withPrefix(LOCAL_NAME_PREFIX);
  const keepsOwnGlobals = imports(request, atoms, isTestModule);
  const file = fileInFromFile(request.hir);
  if (hoisting !== null) hoisting.withApply(file, atoms);
  const ofChai = pinned(namesOfChai.takeOutOf(file, atoms));
  if (uses.length === 0) {
    putAroundBody(file, ofChai.all(), []);
    request.hir.become(finishFile(file, atoms));
    return TreeChange.Changed;
  }
  const flavor: Flavor | null = asksFlavorOfRun ? new Flavor(atoms.intern(LOADED_BELOW_VITEST), RunnerNamesRunner.Vitest) : null;
  const leftAlone = atoms.intern(GLOBALS_LEFT_ALONE);
  const byWorker = fileOfRun.mayLoadInWorker ? atoms.intern(LOADED_BY_WORKER) : null;
  let asksFlavor: boolean = false;
  let asksRealm: boolean = false;
  let asksForOwnGlobals: boolean = false;
  const ofVitest = withPrefix(NAME_OF_VITEST_PREFIX);
  const takenFromVitest = pinned(new Vec<usize>());
  const all = uses.all();
  for (const [expression, name] of all) {
    const bytes = given.room[name];
    const text = isUtf8(bytes) ? latin1(bytes) : "";
    const ownGlobal = keepsOwnGlobals ? new OwnGlobal(leftAlone, bits.room[name]) : null;
    if (flavor !== null && differsByFlavor(text)) {
      const howUseReads = findHowUseReads(request, expression);
      if (howUseReads !== null && howUseReads.kind === ReadsKind.Value) {
        asksFlavor = true;
        asksRealm ||= byWorker !== null;
        asksForOwnGlobals ||= ownGlobal !== null;
        takenFromVitest.push(name);
        const atomsOfUse = names.room[name];
        const ofRunnerAtomsOfUse = ofRunner.room[name];
        const ofVitestAtomsOfUse = ofVitest.room[name];
        const asked: Asked = new Asked(byWorker, flavor, ownGlobal);
        writeUseOfEitherRunner(file, atoms, expression, [atomsOfUse, ofRunnerAtomsOfUse, ofVitestAtomsOfUse], asked);
        continue;
      }
    }
    const isOfVitestAlone = !isOfVitest && Jest.isOfVitestOnly(text);
    const lacksName = isOfVitestAlone ? RunnerNamesRunner.Bun : RunnerNamesRunner.Vitest;
    const flavor2 = flavor !== null && (isOfVitestAlone || Jest.isOfBunOnly(text)) ? new Flavor(flavor.variable, lacksName) : null;
    const local = isOfVitestAlone ? ofVitest.room[name] : ofRunner.room[name];
    const asked: Asked = new Asked(byWorker, flavor2, ownGlobal);
    const reads2: Reads | null | undefined =
      byWorker !== null || flavor2 !== null || ownGlobal !== null ? findHowUseReads(request, expression) : undefined;
    const reads3: Reads | null = reads2 !== undefined ? reads2 : null;
    const reads: [Asked, Reads] | null = reads3 !== null ? [asked, reads3] : null;
    if (reads !== null) {
      const [flavor, reads2] = reads;
      asksFlavor ||= flavor.flavor !== null;
      asksRealm ||= byWorker !== null;
      asksForOwnGlobals ||= ownGlobal !== null;
      if (isOfVitestAlone) takenFromVitest.push(name);
      const atomsOfUse = names.room[name];
      writeUseByFlavor(file, atoms, expression, [atomsOfUse, local, flavor], reads2);
    } else if (!(reads === null && isOfVitestAlone)) {
      writeUse(file, expression, names.room[name], ofRunner.room[name]);
    }
  }
  const props = file.props.all();
  for (let i = 0; i < props.length; i++) {
    const isRenamed = uses.all().some(x => x[0] === props[i].value);
    if (props[i].kind === PropKind.Shorthand && isRenamed) props[i] = props[i].withKind(PropKind.Init);
  }
  const isUsed = (name: usize): boolean => {
    return uses.all().some(x => x[1] === name);
  };
  const hasName = (name: usize): boolean => {
    const bytes = given.room[name];
    const text = isUtf8(bytes) ? latin1(bytes) : "";
    return isOfVitest || !Jest.isOfVitestOnly(text);
  };
  const end = names.length;
  const used = pinned(new Vec<usize>());
  for (let item = 0; item < end; item++) {
    if (!(isUsed(item) && hasName(item))) continue;
    used.push(item);
  }
  const usedAll = used.all();
  const imported = mappedList<usize, [u32, u32]>(usedAll, item => [names.room[item], ofRunner.room[item]]);
  const tables = request.bound;
  const added = pinned(new Vec<u32>());
  if (imported.length !== 0) {
    const moduleFormat = request.analysis.moduleFormat;
    const stmtId: StmtId =
      moduleFormat === ModuleFormat.Esm
        ? writeImport(file, atoms, module, imported.all())
        : writeRequire(file, [atoms, tables], module, imported.all());
    added.push(stmtId);
  }
  sortPart(takenFromVitest.room, 0, takenFromVitest.length, (x, y) => orderOf(x, y));
  takenFromVitest.dedup((x, y) => x === y);
  if (takenFromVitest.length !== 0) {
    const all = takenFromVitest.all();
    const imported = mappedList<usize, [u32, u32]>(all, item => [names.room[item], ofVitest.room[item]]);
    const moduleFormat = request.analysis.moduleFormat;
    const stmtId: StmtId =
      moduleFormat === ModuleFormat.Esm
        ? writeImport(file, atoms, MODULE_OF_VITEST, imported.all())
        : writeRequire(file, [atoms, tables], MODULE_OF_VITEST, imported.all());
    added.push(stmtId);
  }
  if (asksFlavor || asksRealm || asksForOwnGlobals) {
    const format = request.analysis.moduleFormat;
    added.push(writeBun(file, [atoms, tables], format));
  }
  if (flavor !== null && asksFlavor) added.push(writeFlavor(file, atoms, flavor));
  if (byWorker !== null && asksRealm) {
    const init = writeQuestionOfRealm(file, atoms);
    added.push(writeAnswer(file, byWorker, init));
  }
  if (asksForOwnGlobals) {
    const init = writeQuestionOfOwnGlobals(file, atoms);
    added.push(writeAnswer(file, leftAlone, init));
  }
  added.add(ofChai.all());
  putAroundBody(file, added.all(), []);
  request.hir.become(finishFile(file, atoms));
  return TreeChange.Changed;
}
