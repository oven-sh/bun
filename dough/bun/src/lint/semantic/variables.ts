"use on demand";
"use among threads";
import { cut, endsWithText } from "../../../rust/bytes.ts";
import { orderOf } from "../../../rust/core.ts";
import { nextPowerOfTwo } from "../../../rust/integers.ts";
import { Scrap, scrapOfLongs, scrapOfPairs, scrapOfWords } from "../../../rust/scraps.ts";
import { Vec, chunkByList, partitionPoint, pinned, sortPart } from "../../../rust/vec.ts";
import { int, subarray, u64, wrapU64 } from "dough";
import { DeclarationKind, ScopeKind, hasOxcScopes, hasSyntheticNodes, isInJsdoc, semantic } from "../../ahead.ts";
import { sortSliceByKey } from "../../collections/index-sort.ts";
import { boolCmp, u32Cmp } from "../../common/answers.ts";
import { OfU32 } from "../../common/manuals.ts";
import { SourceType } from "../language.ts";
import type { File } from "../runner.ts";
import { BlockKind, NONE, type ScopeTree, afterDot, isAfterDot, isJavascriptMode, isStrictForOxc } from "./scopes.ts";
import { skipTrivia, skipTriviaBack } from "../tokens/index.ts";
import { sourceType } from "../utils/oxlint.ts";
import "../../model/rustc-hash.ts";
import { HashMap } from "../../model/std/collections/hash/map.ts";
import { ATOM_NONE, KNOWN_arguments, KNOWN_this, type SemaAtom, atomIsNone, atomIsSome, empty } from "../../sema/atom.ts";
import {
  ClassOwnerKind,
  type Decl,
  DeclKind,
  FnOwnerKind,
  ParentKind,
  type PatParent,
  PatParentKind,
  scopeIdIsSome,
} from "../../sema/bind/index.ts";
import {
  EXPR_ID_NONE,
  type ExprId,
  FLAGS_ASYNC,
  FLAGS_GENERATOR,
  type FnId,
  FnKind,
  ModuleNameKind,
  NameKind,
  PAT_ID_NONE,
  type PatId,
  PatKindTag,
  type Stmt,
  StmtKindTag,
  type VarDeclId,
  VarKind,
  enumMemberIdFrom,
  exprIdIsSome,
  importSpecIdFrom,
} from "../../sema/hir.ts";

let keptVariablesVariable: PerThread<Pinned<Scrap<VariablesVariable>> | null> = null;

const scrapOfVariablesVariable = (): Pinned<Scrap<VariablesVariable>> => (keptVariablesVariable ??= pinned(new Scrap<VariablesVariable>()));

let keptOthers: PerThread<Pinned<Scrap<[u32, u32, u32]>> | null> = null;

const scrapOfOthers = (): Pinned<Scrap<[u32, u32, u32]>> => (keptOthers ??= pinned(new Scrap<[u32, u32, u32]>()));

let keptEntry: PerThread<Pinned<Scrap<Entry>> | null> = null;

const scrapOfEntry = (): Pinned<Scrap<Entry>> => (keptEntry ??= pinned(new Scrap<Entry>()));

let keptNameSlot: PerThread<Pinned<Scrap<NameSlot>> | null> = null;

const scrapOfNameSlot = (): Pinned<Scrap<NameSlot>> => (keptNameSlot ??= pinned(new Scrap<NameSlot>()));

/** ESLint's `variable.isValueVariable`. */
export const VALUE: u8 = 1 << 0;

/** ESLint's `variable.isTypeVariable`. */
export const TYPE: u8 = 1 << 1;

export class VariablesVariable implements Value {
  constructor(
    readonly name: SemaAtom,
    /** The name's index in `NameTable.slots`. */
    readonly slot: u32,
    readonly scope: u32,
    /** Its scope's `ScopeData.bodyStart`. */
    readonly bodyStart: u32,
    /** The position of the name in its first declaration. 0 for the implicit `arguments`. */
    readonly firstPos: u32,
    /** Its first declaration. */
    readonly first: Decl,
    /** Number of declarations. 0 means it's the implicit `arguments`. */
    readonly count: u32,
    /** With more than one declaration, where they start in `Variables.declarations`. */
    readonly start: u32,
    readonly flags: u8,
    /** One bit per `DeclarationKind` among its declarations. */
    readonly kinds: u16,
  ) {}

  withStart(value: u32): VariablesVariable {
    "use inline";
    return new VariablesVariable(
      this.name,
      this.slot,
      this.scope,
      this.bodyStart,
      this.firstPos,
      this.first,
      this.count,
      /* start */ value,
      this.flags,
      this.kinds,
    );
  }

  withFlags(value: u8): VariablesVariable {
    "use inline";
    return new VariablesVariable(
      this.name,
      this.slot,
      this.scope,
      this.bodyStart,
      this.firstPos,
      this.first,
      this.count,
      this.start,
      /* flags */ value,
      this.kinds,
    );
  }

  withFirstPos(value: u32): VariablesVariable {
    "use inline";
    return new VariablesVariable(
      this.name,
      this.slot,
      this.scope,
      this.bodyStart,
      /* firstPos */ value,
      this.first,
      this.count,
      this.start,
      this.flags,
      this.kinds,
    );
  }

  withFirst(value: Decl): VariablesVariable {
    "use inline";
    return new VariablesVariable(
      this.name,
      this.slot,
      this.scope,
      this.bodyStart,
      this.firstPos,
      value,
      this.count,
      this.start,
      this.flags,
      this.kinds,
    );
  }

  withCount(value: u32): VariablesVariable {
    "use inline";
    return new VariablesVariable(
      this.name,
      this.slot,
      this.scope,
      this.bodyStart,
      this.firstPos,
      this.first,
      /* count */ value,
      this.start,
      this.flags,
      this.kinds,
    );
  }

  withKinds(value: u16): VariablesVariable {
    "use inline";
    return new VariablesVariable(
      this.name,
      this.slot,
      this.scope,
      this.bodyStart,
      this.firstPos,
      this.first,
      this.count,
      this.start,
      this.flags,
      /* kinds */ value,
    );
  }
}

export class Variables implements Value {
  constructor(
    /** Sorted by scope, then by position, except that a function's `arguments` comes first. */
    readonly list: Inline<Pinned<Vec<VariablesVariable>>>,
    /** For each scope, where its variables start in `list`. Has one more entry than there are scopes. */
    readonly starts: Inline<Pinned<Vec<u32>>>,
    /**
     * For each declaration that isn't a pattern: its name's position and the `list` index of the variable it declares.
     * Sorted.
     */
    readonly declaredAt: Inline<Pinned<Vec<[u32, u32]>>>,
    /** For each pattern that's a name, the `list` index of the variable it declares. */
    readonly patVariables: Inline<Pinned<Vec<u32>>>,
    readonly names: NameTable,
    /** `list` indices grouped by name. Within a name they're sorted, and therefore ordered by scope. */
    readonly byName: Inline<Pinned<Vec<u32>>>,
    /** The declarations of variables that have more than one, in source order. */
    readonly declarations: Inline<Pinned<Vec<Decl>>>,
    /** The `list` indices of variables with more than one declaration. */
    readonly several: Inline<Pinned<Vec<u32>>>,
    /**
     * True if some block declares a variable that belongs to the enclosing function: a `var`, or a function that's
     * hoisted out of its block (`hoistedFunctionScope`).
     */
    readonly hasHoistedBlockDeclarations: boolean,
    readonly deepPatterns: Inline<Pinned<DeepPatterns>>,
  ) {}

  static new(file: File, tree: Pinned<ScopeTree>): Variables {
    const hir = file.hir;
    const deepPatterns = pinned(DeepPatterns.default());
    const [entries, inOrder]: [Pinned<Vec<Entry>>, Pinned<Vec<u64>>] = entriesInOrder(file, tree.unvisited.all(), deepPatterns);
    const scopeCount = tree.scopes.length;
    const [entryStarts, hasHoistedBlockDeclarations]: [Pinned<Vec<u32>>, boolean] = assignScopes(file, tree, entries.all(), inOrder.all());
    // Entry indices grouped by scope, in source order within each scope.
    for (let i = 0; i < scopeCount; i++) {
      const at = i + 1;
      entryStarts.room[at] = (entryStarts.room[at] + entryStarts.room[i]) >>> 0;
    }
    const next = pinned(scrapOfWords().copied(entryStarts.all()));
    const byScope = pinned(scrapOfWords().filled(entryStarts.room[scopeCount], 0));
    for (const key of inOrder.all()) {
      const at = entries.room[int(key & 0xffffffffn)].scope;
      if (at < next.length) {
        byScope.room[next.room[at]] = int(key & 0xffffffffn);
        next.room[at] = (next.room[at] + 1) >>> 0;
      }
    }
    const starts = pinned(scrapOfWords().roomy(scopeCount + 1));
    const x = pinned(scrapOfVariablesVariable().roomy(byScope.length + hir.fns.length, 16));
    const byScopeX = byScope.length + 1;
    const entrys = entries.all();
    let sum: u32 = KNOWN_arguments;
    for (const entry of entrys) sum = Math.max(sum, entry.name);
    const builder = pinned(new Builder(x.moved(), NameTable.withCapacityFor(byScopeX, sum), new Vec<[u32, Decl]>()));
    const patVariables = pinned(scrapOfWords().filled(hir.pats.length, NONE));
    // For each non-pattern declaration: the name's position, the entry's index and the variable it declares.
    const others = pinned(scrapOfOthers().roomy(0, byScope.length));
    const scopeDatas = tree.scopes.all();
    for (let scope = 0; scope < scopeDatas.length; scope++) {
      const data = scopeDatas[scope];
      starts.push(builder.list.length);
      // "NOTE Arrow functions never have an arguments objects."
      const { kind: x, block: x2 } = data;
      const hasArguments =
        x === ScopeKind.Function && x2.kind === BlockKind.File
          ? true
          : x === ScopeKind.Function && x2.kind === BlockKind.Fn
            ? x2.value < hir.fns.length && hir.fns[x2.value].kind !== FnKind.Arrow
            : false;
      if (hasArguments) {
        const implicit: Entry = new Entry(
          scope >>> 0,
          /* name */ KNOWN_arguments,
          /* pos */ 0,
          { kind: DeclKind.File },
          /* owner */ NONE,
          /* flags */ VALUE | TYPE,
          /* kinds */ 0,
        );
        builder.declare(implicit, 0, data.bodyStart);
      }
      const from = entryStarts.room[scope];
      const to = entryStarts.room[scope + 1];
      for (let i = from; i < to; i++) {
        const i2 = byScope.room[i];
        const it = entries.room[i2];
        const declared = builder.declare(it, 1, data.bodyStart);
        const decl = it.decl;
        if (decl.kind === DeclKind.Var || decl.kind === DeclKind.Param) {
          const pat = decl.value;
          if (pat < patVariables.length) patVariables.room[pat] = declared;
        } else {
          others.push([it.pos, i2, declared]);
        }
      }
    }
    const { list, names, later } = builder;
    starts.push(list.length);
    sortPart(others.room, 0, others.length, (x, y) => {
      const x2 = x[0];
      const x3 = y[0];
      const x4 = x[1];
      const x5 = y[1];
      const x6 = x[2];
      const x7 = y[2];
      return orderOf(x2, x3) || orderOf(x4, x5) || orderOf(x6, x7);
    });
    const all = others.all();
    const declaredAt = pinned(scrapOfPairs().roomy(all.length));
    for (const item of all) declaredAt.push([item[0], item[2]]);
    const byName = pinned(scrapOfWords().filled(list.length, 0));
    // Group the variables by name.
    let filled2: u32 = 0;
    const variables = list.all();
    for (let index = 0; index < variables.length; index++) {
      const variable = variables[index];
      const at = variable.slot;
      if (names.slots.room[at].start === NONE) {
        names.slots.room[at] = names.slots.room[at].withStart(filled2);
        names.slots.room[at] = names.slots.room[at].withLast(0);
        filled2 = (filled2 + names.slots.room[at].count) >>> 0;
      }
      byName.room[(names.slots.room[at].start + names.slots.room[at].last) >>> 0] = index >>> 0;
      names.slots.room[at] = names.slots.room[at].withLast((names.slots.room[at].last + 1) >>> 0);
    }
    const declarations = pinned(new Vec<Decl>());
    const several = pinned(new Vec<u32>());
    sortSliceByKey<[u32, Decl], u32>(later.all(), it => it[0], u32Cmp);
    for (const group of chunkByList(later.all(), (a, b) => a[0] === b[0])) {
      several.push(group[0][0]);
      const at = group[0][0];
      list.room[at] = list.room[at].withStart(declarations.length);
      declarations.push(list.room[at].first);
      for (const item of group) declarations.push(item[1]);
      // `Referencer.visitFunction` defines the parameters before the type parameters.
      if (tree.scopes.room[list.room[at].scope].kind === ScopeKind.Function && list.room[at].flags === (VALUE | TYPE))
        sortSliceByKey<Decl, boolean>(
          subarray(declarations.room, list.room[at].start, declarations.length),
          it => it.kind !== DeclKind.Param,
          boolCmp,
        );
    }
    return new Variables(
      list.moved(),
      starts.moved(),
      declaredAt.moved(),
      patVariables.moved(),
      names,
      byName.moved(),
      declarations.moved(),
      several.moved(),
      hasHoistedBlockDeclarations,
      deepPatterns.moved(),
    );
  }

  /** Returns the `list` index of the variable declared by the non-pattern declaration whose name is at `pos`. */
  withDeclaredAt(this: Pinned<Variables>, pos: u32): u32 | null {
    const at = partitionPoint(this.declaredAt.room, 0, this.declaredAt.length, it => it[0] < pos);
    if (at >= this.declaredAt.length) return null;
    const found = this.declaredAt.room[at];
    return found[0] === pos ? found[1] : null;
  }

  /** Returns the `list` index of the variable that the name `pat` declares. */
  variableOfPat(this: Pinned<Variables>, pat: PatId): u32 | null {
    "use inline";
    return pat < this.patVariables.length && this.patVariables.room[pat] !== NONE ? this.patVariables.room[pat] : null;
  }

  /** The number of distinct values `slotOf` can return. */
  slotCount(this: Pinned<Variables>): usize {
    return this.names.slots.length;
  }

  /**
   * Returns the `Variable.slot` of the variables named `name`. If there are none, no variable has the returned
   * slot.
   */
  slotOf(this: Pinned<Variables>, name: SemaAtom): usize {
    return this.names.slotIndex(name);
  }

  rangeOfScope(this: Pinned<Variables>, scope: u32): [usize, usize] {
    "use inline";
    const at = scope + 1;
    if (scope < this.starts.length && at < this.starts.length) {
      const start = this.starts.room[scope];
      const end = this.starts.room[at];
      return [start, end];
    }
    return [0, 0];
  }

  /** True if another variable has the same name as `variable`. */
  sharesName(this: Pinned<Variables>, variable: VariablesVariable): boolean {
    "use inline";
    const at = variable.slot;
    return at < this.names.slots.length && this.names.slots.room[at].count > 1;
  }

  declarationsOf(this: Pinned<Variables>, variable: VariablesVariable): Lasting<Decl[]> {
    "use inline";
    if (variable.count === 0) return [];
    if (variable.count === 1) return [variable.first];
    const count = variable.count;
    const to = (variable.start + count) >>> 0;
    return variable.start <= to && to <= this.declarations.length ? subarray(this.declarations.room, variable.start, to) : [];
  }

  static isImplicit(variable: VariablesVariable): boolean {
    return variable.count === 0;
  }

  /** Returns the variables named `name`, ordered by scope. */
  named(this: Pinned<Variables>, name: SemaAtom): Lasting<u32[]> {
    "use inline";
    const slot = this.names.slots.room[this.names.slotIndex(name)];
    if (atomIsSome(slot.name)) {
      const to = (slot.start + slot.count) >>> 0;
      return slot.start <= to && to <= this.byName.length ? subarray(this.byName.room, slot.start, to) : [];
    }
    return [];
  }

  /** ESLint's `scope.set.get(name)`. */
  get(this: Pinned<Variables>, scope: u32, name: SemaAtom): u32 | null {
    const range = this.rangeOfScope(scope);
    const named = this.named(name);
    const at = partitionPoint(named, 0, named.length, given => given < range[0]);
    if (at >= named.length) return null;
    const found = named[at];
    return found >= range[0] && found < range[1] ? found : null;
  }

  /**
   * Returns what a reference to `name` at `pos`, in scope `from`, resolves to: ESLint's `Scope#__resolve`, scope by
   * scope. `wantedFlags` is `VALUE`, `TYPE` or both.
   */
  resolve(this: Pinned<Variables>, tree: Pinned<ScopeTree>, from: u32, name: SemaAtom, pos: u32, wantedFlags: u8): u32 | null {
    const named = this.named(name);
    if (named.length === 0) return null;
    // The innermost scope has the highest number.
    const end = this.rangeOfScope(from)[1];
    const before = partitionPoint(named, 0, named.length, given => given < end);
    const count = Math.min(before, SCANNED);
    for (let i = 0; i < count; i++) {
      const index = named[before - 1 - i];
      if (tree.contains(this.list.room[index].scope, from)) {
        const it = this.list.room[index];
        const scope = tree.scopes.room[it.scope];
        const bodyStart = scope.bodyStart;
        if (
          (it.flags & wantedFlags) !== 0 &&
          !(pos < bodyStart && (it.firstPos >= bodyStart || Variables.isImplicit(it))) &&
          scope.kind !== ScopeKind.With
        )
          return index;
      }
    }
    if (before <= SCANNED) return null;
    let scope: u32 = from;
    for (;;) {
      const at = scope;
      if (at >= tree.scopes.length) break;
      const data = tree.scopes.room[at];
      const index = this.get(scope, name);
      if (index !== null) {
        const it = this.list.room[index];
        // ESLint's `FunctionScope#isValidResolution`: "References in default parameters isn't
        // resolved to variables which are in their function body."
        const scope = tree.scopes.room[it.scope];
        const bodyStart = scope.bodyStart;
        if (
          (it.flags & wantedFlags) !== 0 &&
          !(pos < bodyStart && (it.firstPos >= bodyStart || Variables.isImplicit(it))) &&
          scope.kind !== ScopeKind.With
        )
          return index;
      }
      scope = data.parent;
    }
    return null;
  }
}

class Entry implements Value {
  constructor(
    readonly scope: u32,
    readonly name: SemaAtom,
    readonly pos: u32,
    readonly decl: Decl,
    /**
     * The owner of the outermost pattern around the name: the `VarDeclId` for a `Decl.Var`, the `ParamId` for a
     * `Decl.Param`. `NONE` for the name of a `this` parameter.
     */
    readonly owner: u32,
    readonly flags: u8,
    readonly kinds: u16,
  ) {}

  withScope(value: u32): Entry {
    "use inline";
    return new Entry(/* scope */ value, this.name, this.pos, this.decl, this.owner, this.flags, this.kinds);
  }

  withFlags(value: u8): Entry {
    "use inline";
    return new Entry(this.scope, this.name, this.pos, this.decl, this.owner, /* flags */ value, this.kinds);
  }

  withKinds(value: u16): Entry {
    "use inline";
    return new Entry(this.scope, this.name, this.pos, this.decl, this.owner, this.flags, /* kinds */ value);
  }
}

/** Returns a declaration's bit in `Variable.kinds`. `isCatchParameter` only applies to a `Decl.Var`. */
function kindBit(decl: Decl, isCatchParameter: boolean): u16 {
  let kind: DeclarationKind;
  switch (decl.kind) {
    case DeclKind.Var:
      if (isCatchParameter) {
        kind = DeclarationKind.CatchClause;
        break;
      }
      kind = DeclarationKind.Variable;
      break;
    case DeclKind.Param:
      kind = DeclarationKind.Parameter;
      break;
    case DeclKind.Fn:
      kind = DeclarationKind.FunctionName;
      break;
    case DeclKind.Class:
      kind = DeclarationKind.ClassName;
      break;
    case DeclKind.Interface:
    case DeclKind.Alias:
    case DeclKind.TypeParam:
      kind = DeclarationKind.Type;
      break;
    case DeclKind.Enum:
      kind = DeclarationKind.TsEnumName;
      break;
    case DeclKind.EnumMember:
      kind = DeclarationKind.TsEnumMember;
      break;
    case DeclKind.Module:
      kind = DeclarationKind.TsModuleName;
      break;
    case DeclKind.ImportDefault:
    case DeclKind.ImportNamespace:
    case DeclKind.ImportSpec:
    case DeclKind.ImportEquals:
      kind = DeclarationKind.ImportBinding;
      break;
    default:
      return 0;
  }
  return (1 << kind) & 0xffff;
}

class NameSlot implements Value {
  constructor(
    /** `NONE` if the slot is free. */
    readonly name: SemaAtom,
    /**
     * While the variables are built: the last one with this name. Afterwards: how many of them are in `byName` so
     * far.
     */
    readonly last: u32,
    /** Number of variables with this name. */
    readonly count: u32,
    /** Where they start in `byName`. */
    readonly start: u32,
  ) {}

  withStart(value: u32): NameSlot {
    "use inline";
    return new NameSlot(this.name, this.last, this.count, /* start */ value);
  }

  withLast(value: u32): NameSlot {
    "use inline";
    return new NameSlot(this.name, /* last */ value, this.count, this.start);
  }

  withName(value: SemaAtom): NameSlot {
    "use inline";
    return new NameSlot(/* name */ value, this.last, this.count, this.start);
  }

  withCount(value: u32): NameSlot {
    "use inline";
    return new NameSlot(this.name, this.last, /* count */ value, this.start);
  }
}

/** The names of a file's variables. */
class NameTable implements Value {
  constructor(
    readonly slots: Pinned<Vec<NameSlot>>,
    /**
     * If true, a name's atom number is its slot index, and the last slot, which stays free, covers all higher numbers.
     * That works because a file that's linted on its own numbers its names from 0. Otherwise it's an open-addressing
     * hash table, at most half full, with a power-of-two number of slots.
     */
    readonly isIndexedByAtom: boolean,
  ) {}

  /** `highest` is the highest atom number that will be stored. */
  static withCapacityFor(names: usize, highest: u32): NameTable {
    const free = new NameSlot(/* name */ ATOM_NONE, /* last */ NONE, /* count */ 0, /* start */ NONE);
    const isIndexedByAtom = highest < 8 * names + 0x400;
    return new NameTable(scrapOfNameSlot().filled(isIndexedByAtom ? highest + 2 : nextPowerOfTwo(names * 2 + 2), free), isIndexedByAtom);
  }

  /** Returns the index of `name`'s slot, or of the free slot where it would go. */
  slotIndex(name: SemaAtom): usize {
    "use inline";
    if (this.isIndexedByAtom) return Math.min(name, this.slots.length - 1);
    return this.slotIndexByHash(name);
  }

  slotIndexByHash(name: SemaAtom): usize {
    "use noinline";
    const mask = this.slots.length - 1;
    // Atoms are numbered sequentially, so Fibonacci hashing spreads them out.
    let at: usize = int(wrapU64(u64(name) * 0x9e3779b97f4a7c15n) >> 32n) & mask;
    while (this.slots.room[at].name !== name && atomIsSome(this.slots.room[at].name)) at = (at + 1) & mask;
    return at;
  }
}

/** The ancestors recorded for a pattern that's far above a name. */
export class PatternAncestors implements Value {
  constructor(
    /** The outermost enclosing pattern, or the pattern itself. */
    readonly top: PatId,
    /**
     * The nearest enclosing pattern, or the pattern itself, that's a property or element with a default value. `NONE`
     * if there isn't one.
     */
    readonly withDefault: PatId,
  ) {}

  withWithDefault(value: PatId): PatternAncestors {
    "use inline";
    return new PatternAncestors(this.top, value);
  }
}

/**
 * Patterns that are far above a name, as in `let [a, [b, [c, ..`, where walking up from every name would be quadratic.
 * Empty in a file without such patterns.
 */
export class DeepPatterns implements Value {
  constructor(readonly above: Inline<Pinned<HashMap<u32, PatternAncestors, typeof OfU32>>>) {}

  moved(): DeepPatterns {
    return new DeepPatterns(this.above.moved());
  }

  static default(): DeepPatterns {
    return new DeepPatterns(HashMap.default2(OfU32));
  }

  get(this: Pinned<DeepPatterns>, pat: PatId): PatternAncestors | null {
    return this.above.get(pat);
  }

  /**
   * Returns the outermost pattern around the name `pat`, and caches the patterns far above it. `visited` is scratch
   * space for the patterns visited on the way up.
   */
  add(this: Pinned<DeepPatterns>, file: File, pat: PatId, visited: Pinned<Vec<PatId>>): PatId {
    let at: PatId = pat;
    let steps: u32 = 0;
    let patternAncestors: PatternAncestors;
    for (;;) {
      if (steps >= DEEP_PATTERNS_PLAIN_STEPS) {
        const known = this.get(at);
        if (known !== null) {
          patternAncestors = known;
          break;
        }
        visited.push(at);
      }
      const pattern = outerPattern(file, at);
      if (pattern !== null) {
        const outer = pattern[0];
        at = outer;
        steps = (steps + 1) >>> 0;
      } else {
        patternAncestors = new PatternAncestors(at, PAT_ID_NONE);
        break;
      }
    }
    let above = patternAncestors;
    // Pop from the outermost pattern inward.
    while (visited.length > 0) {
      const it = visited.pop();
      const pattern = outerPattern(file, it);
      if (pattern !== null && exprIdIsSome(pattern[1])) above = above.withWithDefault(it);
      this.above.insert(it, above);
    }
    return above.top;
  }

  /** Returns the outermost pattern around `pat`. */
  static topOf(known: Pinned<DeepPatterns> | null, file: File, pat: PatId): PatId {
    let at: PatId = pat;
    let steps: u32 = 0;
    for (;;) {
      if (steps >= DEEP_PATTERNS_PLAIN_STEPS) {
        const above: PatternAncestors | null = known !== null ? known.get(at) : null;
        if (above !== null) return above.top;
      }
      const pattern = outerPattern(file, at);
      if (pattern !== null) {
        const outer = pattern[0];
        at = outer;
        steps = (steps + 1) >>> 0;
      } else {
        return at;
      }
    }
  }
}

/** Returns the pattern that `pat` is a property or element of, and `pat`'s default value there. */
function outerPattern(file: File, pat: PatId): [PatId, ExprId] | null {
  const hir = file.hir;
  if (pat >= file.bound.patParent.length) return null;
  const item = file.bound.patParent[pat];
  let outer: u32;
  let default_: u32 | null;
  if (item.kind === PatParentKind.Prop) {
    const { first: outer2, second: p } = item;
    outer = outer2;
    default_ = p < hir.patProps.length ? hir.patProps[p].default_ : null;
  } else if (item.kind === PatParentKind.Elem) {
    const { first: outer2, second: e } = item;
    outer = outer2;
    default_ = e < hir.patElems.length ? hir.patElems[e].default_ : null;
  } else {
    return null;
  }
  return outer !== pat ? [outer, default_ ?? EXPR_ID_NONE] : null;
}

/** The first this many steps up from a pattern are neither cached nor looked up. */
export const DEEP_PATTERNS_PLAIN_STEPS: u32 = 8;

/** Returns what the outermost pattern `top` belongs to. */
function ownerOfPattern(file: File, top: PatId): PatParent {
  "use inline";
  return top < file.bound.patParent.length ? file.bound.patParent[top] : { kind: PatParentKind.None };
}

/** Returns the declaration or parameter that the pattern `pat` is part of. */
export function rootOfPattern(file: File, pat: PatId): PatParent {
  const analysis = semantic(file);
  const variables = analysis.variables;
  const known = variables !== null ? variables.deepPatterns : null;
  return ownerOfPattern(file, DeepPatterns.topOf(known, file, pat));
}

/** True if `d` is the `e` in `catch (e)`. */
export function isCatchParameter(file: File, d: VarDeclId): boolean {
  let statement: Stmt | null;
  if (d < file.bound.varStmt.length) {
    const at = file.bound.varStmt[d];
    statement = at < file.hir.stmts.length ? file.hir.stmts[at] : null;
  } else {
    statement = null;
  }
  const stmtKind = statement !== null ? statement.kind : null;
  if (stmtKind !== null && stmtKind.kind === StmtKindTag.Try) return true;
  return false;
}

/** Returns the name of a declaration that declares a variable, and the name's position. */
export function nameOfDeclaration(file: File, decl: Decl): [SemaAtom, u32] | null {
  const hir = file.hir;
  let name: u32;
  let pos: u32;
  matched: {
    let p: PatId;
    switch (decl.kind) {
      case DeclKind.Var:
        p = decl.value;
        break;
      case DeclKind.Param:
        p = decl.value;
        break;
      case DeclKind.Fn: {
        const f = decl.value;
        if (f >= hir.fns.length) return null;
        const f2 = hir.fns[f];
        const kind = f2.kind;
        if (kind === FnKind.Decl || kind === FnKind.Expr) {
          name = f2.name;
          pos = f2.namePos;
        } else {
          return null;
        }
        break matched;
      }
      case DeclKind.Class: {
        const c = decl.value;
        if (c >= hir.classes.length) return null;
        const it = hir.classes[c];
        const atom: [SemaAtom, u32] | null = [it.name, it.namePos];
        if (atom === null) return null;
        name = atom[0];
        pos = atom[1];
        break matched;
      }
      case DeclKind.Interface: {
        const i = decl.value;
        if (i >= hir.interfaces.length) return null;
        const it = hir.interfaces[i];
        const atom: [SemaAtom, u32] | null = [it.name, it.namePos];
        if (atom === null) return null;
        name = atom[0];
        pos = atom[1];
        break matched;
      }
      case DeclKind.Alias: {
        const a = decl.value;
        if (a >= hir.aliases.length) return null;
        const it = hir.aliases[a];
        const atom: [SemaAtom, u32] | null = [it.name, it.namePos];
        if (atom === null) return null;
        name = atom[0];
        pos = atom[1];
        break matched;
      }
      case DeclKind.Enum: {
        const e = decl.value;
        if (e >= hir.enums.length) return null;
        const it = hir.enums[e];
        const atom: [SemaAtom, u32] | null = [it.name, it.namePos];
        if (atom === null) return null;
        name = atom[0];
        pos = atom[1];
        break matched;
      }
      case DeclKind.EnumMember: {
        const m = decl.value;
        if (m >= hir.enumMembers.length) return null;
        const m2 = hir.enumMembers[m];
        const nameKind = m2.nameKind;
        switch (nameKind) {
          case NameKind.StringLiteral:
            if (atomIsSome(m2.name)) return [m2.name, m2.pos];
            return null;
          case NameKind.ComputedString:
            if (atomIsSome(m2.name)) {
              // `["a"]`, which typescript-estree rejects. The name is the string. Only oxc accepts a template as a
              // name.
              const pos = skipTrivia(file.hir.text, (m2.pos + 1) >>> 0);
              const isString = pos < file.hir.text.length && (file.hir.text[pos] === 34 || file.hir.text[pos] === 39);
              return isString || hasOxcScopes(file) ? [m2.name, pos] : null;
            }
            return null;
          case NameKind.Identifier:
            name = m2.name;
            pos = m2.pos;
            break;
          default:
            return null;
        }
        break matched;
      }
      case DeclKind.Module: {
        const m = decl.value;
        if (m >= hir.modules.length) return null;
        const m2 = hir.modules[m];
        const name2 = m2.name;
        if (name2.kind === ModuleNameKind.Ident && (hasOxcScopes(file) || (!isAfterDot(file, m2) && afterDot(file, m2) === null))) {
          // `namespace A.B { }` doesn't declare anything a name can refer to.
          name = name2.value;
          pos = m2.namePos;
        } else {
          return null;
        }
        break matched;
      }
      case DeclKind.TypeParam: {
        const p = decl.value;
        if (p >= hir.typeParams.length) return null;
        const it = hir.typeParams[p];
        const atom: [SemaAtom, u32] | null = [it.name, it.pos];
        if (atom === null) return null;
        name = atom[0];
        pos = atom[1];
        break matched;
      }
      case DeclKind.ImportDefault: {
        const i = decl.value;
        if (i >= hir.imports.length) return null;
        const it = hir.imports[i];
        const atom: [SemaAtom, u32] | null = [it.default_, it.defaultPos];
        if (atom === null) return null;
        name = atom[0];
        pos = atom[1];
        break matched;
      }
      case DeclKind.ImportNamespace: {
        const i = decl.value;
        if (i >= hir.imports.length) return null;
        const it = hir.imports[i];
        const atom: [SemaAtom, u32] | null = [it.namespace, it.namespacePos];
        if (atom === null) return null;
        name = atom[0];
        pos = atom[1];
        break matched;
      }
      case DeclKind.ImportSpec: {
        const s = decl.value;
        if (s >= hir.importSpecs.length) return null;
        const it = hir.importSpecs[s];
        const atom: [SemaAtom, u32] | null = [it.local, it.pos];
        if (atom === null) return null;
        name = atom[0];
        pos = atom[1];
        break matched;
      }
      case DeclKind.ImportEquals: {
        const i = decl.value;
        if (i >= hir.importEquals.length) return null;
        const it = hir.importEquals[i];
        const atom: [SemaAtom, u32] | null = [it.name, it.namePos];
        if (atom === null) return null;
        name = atom[0];
        pos = atom[1];
        break matched;
      }
      default:
        return null;
    }
    if (p >= hir.pats.length) return null;
    const pat = hir.pats[p];
    if (pat.kind.kind === PatKindTag.Ident) {
      const patName = pat.kind.value;
      const patPos = pat.pos;
      name = patName;
      pos = patPos;
    } else {
      return null;
    }
  }
  return atomIsSome(name) && name !== empty ? [name, pos] : null;
}

/** Returns every variable declaration, plus a sorted list of each one's position and index. */
function entriesInOrder(
  file: File,
  unvisited: Lasting<[u32, u32][]>,
  deepPatterns: Pinned<DeepPatterns>,
): [Pinned<Vec<Entry>>, Pinned<Vec<u64>>] {
  "use noinline";
  const { hir, bound } = file;
  const room = hir.pats.length + Math.trunc(hir.fns.length / 4) + hir.typeParams.length + hir.importSpecs.length + hir.classes.length;
  const entries = pinned(scrapOfEntry().roomy(room, room + 16));
  // Each entry's position (high half) and index (low half).
  const inOrder = pinned(scrapOfLongs().roomy(room, room + 16));
  const addNamed = (decl: Decl, owner: u32, name: SemaAtom, pos: u32): void => {
    if (!(hasSyntheticNodes(file) && isInJsdoc(file, pos)) && !unvisited.some(x => pos >= x[0] && pos < x[1])) {
      inOrder.push(wrapU64(u64(pos) << 32n) | u64(entries.length));
      entries.push(new Entry(NONE, name, pos, decl, owner, /* flags */ 0, /* kinds */ 0));
      return;
    }
  };
  // Nodes the parser left behind when it backtracked have no parent.
  const visited = pinned(new Vec<u32>());
  const all = hir.pats;
  for (let i = 0; i < all.length; i++) {
    const pat = all[i];
    const kind = pat.kind;
    if (kind.kind !== PatKindTag.Ident) continue;
    const name = kind.value;
    const id = i >>> 0;
    const owner = ownerOfPattern(file, deepPatterns.add(file, id, visited));
    // The same check as in `nameOfDeclaration`.
    if (atomIsNone(name) || name === empty) continue;
    switch (owner.kind) {
      case PatParentKind.Var:
        addNamed({ kind: DeclKind.Var, value: id }, owner.value, name, pat.pos);
        continue;
      case PatParentKind.Param:
        // A `this` parameter's name has no parent.
        addNamed({ kind: DeclKind.Param, value: id }, owner.value, name, pat.pos);
        continue;
      case PatParentKind.None:
        if (name === KNOWN_this) {
          addNamed({ kind: DeclKind.Param, value: id }, NONE, name, pat.pos);
          continue;
        }
        break;
    }
  }
  const fns = hir.fns;
  for (let i = 0; i < fns.length; i++) {
    const func = fns[i];
    const kind = func.kind;
    if (
      (kind === FnKind.Decl || kind === FnKind.Expr) &&
      atomIsSome(func.name) &&
      i < bound.fns.length &&
      bound.fns[i].owner.kind !== FnOwnerKind.None
    ) {
      const decl: Decl = { kind: DeclKind.Fn, value: i >>> 0 };
      const name = nameOfDeclaration(file, decl);
      if (name !== null) {
        const [name2, pos] = name;
        addNamed(decl, NONE, name2, pos);
      }
    }
  }
  for (let i = 0; i < hir.classes.length; i++) {
    const class_ = hir.classes[i];
    if (atomIsSome(class_.name) && i < bound.classScope.length && scopeIdIsSome(bound.classScope[i])) {
      const decl: Decl = { kind: DeclKind.Class, value: i >>> 0 };
      const name = nameOfDeclaration(file, decl);
      if (name !== null) {
        const [name2, pos] = name;
        addNamed(decl, NONE, name2, pos);
      }
    }
  }
  const imports = hir.imports;
  for (let i = 0; i < imports.length; i++) {
    const import_ = imports[i];
    if (bound.parentOfStmt(import_.stmt).kind !== ParentKind.None) {
      const decl: Decl = { kind: DeclKind.ImportDefault, value: i >>> 0 };
      const name = nameOfDeclaration(file, decl);
      if (name !== null) {
        const [name2, pos] = name;
        addNamed(decl, NONE, name2, pos);
      }
      const decl2: Decl = { kind: DeclKind.ImportNamespace, value: i >>> 0 };
      const atom = nameOfDeclaration(file, decl2);
      if (atom !== null) {
        const [name, pos] = atom;
        addNamed(decl2, NONE, name, pos);
      }
      const from = import_.named.start;
      const end = (import_.named.start + import_.named.len) >>> 0;
      for (let i2 = from; i2 < end; i2++) {
        const spec = importSpecIdFrom(i2);
        const decl: Decl = { kind: DeclKind.ImportSpec, value: spec };
        const name = nameOfDeclaration(file, decl);
        if (name !== null) {
          const [name2, pos] = name;
          addNamed(decl, NONE, name2, pos);
        }
      }
    }
  }
  if (!isJavascriptMode(file)) {
    const typeParams = hir.typeParams;
    for (let i = 0; i < typeParams.length; i++) {
      if (i < bound.typeParamScope.length && scopeIdIsSome(bound.typeParamScope[i])) {
        const decl: Decl = { kind: DeclKind.TypeParam, value: i >>> 0 };
        const name = nameOfDeclaration(file, decl);
        if (name !== null) {
          const [name2, pos] = name;
          addNamed(decl, NONE, name2, pos);
        }
      }
    }
    const interfaces = hir.interfaces;
    for (let i = 0; i < interfaces.length; i++) {
      if (bound.parentOfStmt(interfaces[i].stmt).kind !== ParentKind.None) {
        const decl: Decl = { kind: DeclKind.Interface, value: i >>> 0 };
        const name = nameOfDeclaration(file, decl);
        if (name !== null) {
          const [name2, pos] = name;
          addNamed(decl, NONE, name2, pos);
        }
      }
    }
    const aliases = hir.aliases;
    for (let i = 0; i < aliases.length; i++) {
      if (bound.parentOfStmt(aliases[i].stmt).kind !== ParentKind.None) {
        const decl: Decl = { kind: DeclKind.Alias, value: i >>> 0 };
        const name = nameOfDeclaration(file, decl);
        if (name !== null) {
          const [name2, pos] = name;
          addNamed(decl, NONE, name2, pos);
        }
      }
    }
    const enums = hir.enums;
    for (let i = 0; i < enums.length; i++) {
      const it = enums[i];
      if (bound.parentOfStmt(it.stmt).kind !== ParentKind.None) {
        const decl: Decl = { kind: DeclKind.Enum, value: i >>> 0 };
        const name = nameOfDeclaration(file, decl);
        if (name !== null) {
          const [name2, pos] = name;
          addNamed(decl, NONE, name2, pos);
        }
        const from = it.members.start;
        const end = (it.members.start + it.members.len) >>> 0;
        for (let i2 = from; i2 < end; i2++) {
          const member = enumMemberIdFrom(i2);
          const decl: Decl = { kind: DeclKind.EnumMember, value: member };
          const name = nameOfDeclaration(file, decl);
          if (name !== null) {
            const [name2, pos] = name;
            addNamed(decl, NONE, name2, pos);
          }
        }
      }
    }
    const modules = hir.modules;
    for (let i = 0; i < modules.length; i++) {
      if (bound.parentOfStmt(modules[i].stmt).kind !== ParentKind.None) {
        const decl: Decl = { kind: DeclKind.Module, value: i >>> 0 };
        const name = nameOfDeclaration(file, decl);
        if (name !== null) {
          const [name2, pos] = name;
          addNamed(decl, NONE, name2, pos);
        }
      }
    }
    const importEquals = hir.importEquals;
    for (let i = 0; i < importEquals.length; i++) {
      if (bound.parentOfStmt(importEquals[i].stmt).kind !== ParentKind.None) {
        const decl: Decl = { kind: DeclKind.ImportEquals, value: i >>> 0 };
        const name = nameOfDeclaration(file, decl);
        if (name !== null) {
          const [name2, pos] = name;
          addNamed(decl, NONE, name2, pos);
        }
      }
    }
  }
  // Each list is nearly in source order.
  sortPart(inOrder.room, 0, inOrder.length, (x, y) => orderOf(x, y));
  return [entries, inOrder];
}

/**
 * Returns the scope oxc puts function `f` in, if it isn't `here`, the scope it's declared in. `f` is `entries[index]`.
 * Outside strict code, a plain function in a block is a variable of the enclosing function, unless that function
 * already declared the name earlier. An earlier function from the same block that was hoisted there doesn't count,
 * because the two are one variable.
 */
function hoistedFunctionScope(
  file: File,
  tree: Pinned<ScopeTree>,
  entries: Lasting<Entry[]>,
  index: usize,
  f: FnId,
  here: u32,
): u32 | null {
  if (here >= tree.scopes.length) return null;
  const enclosingScope = tree.scopes.room[here].variableScope;
  if (f >= file.hir.fns.length) return null;
  if (index >= entries.length) return null;
  const raw = file.hir.fns[f];
  const it = entries[index];
  const notPlain = FLAGS_ASYNC | FLAGS_GENERATOR;
  let isMoved: boolean =
    enclosingScope !== here && raw.kind === FnKind.Decl && (raw.flags & notPlain) === 0 && !isStrictForOxc(file, tree, here);
  if (isMoved) {
    const found = entries.every(item => {
      if (!(item.name === it.name && item.scope === enclosingScope && item.pos < it.pos)) return true;
      return item.decl.kind === DeclKind.Fn && tree.scopeAt(item.pos) === here;
    });
    isMoved = found;
  }
  return isMoved ? enclosingScope : null;
}

/**
 * Finds the scope each entry is declared in, starting from the scope its name is written in. Entries that don't
 * declare a variable keep `NONE`. Returns the number of entries per scope, stored at the scope's index plus 1, and
 * `Variables.hasHoistedBlockDeclarations`.
 */
function assignScopes(
  file: File,
  tree: Pinned<ScopeTree>,
  entries: Lasting<Entry[]>,
  inOrder: Lasting<u64[]>,
): [Pinned<Vec<u32>>, boolean] {
  "use noinline";
  const { hir, bound } = file;
  const entryStarts = pinned(scrapOfWords().filled(tree.scopes.length + 1, 0));
  let hoistsNames: boolean = false;
  const cursor = pinned(tree.cursor());
  const movesFunctions = hasOxcScopes(file) && file.isJs && sourceType(file) !== SourceType.Module;
  for (const key of inOrder) {
    const here = cursor.seek(entries[int(key & 0xffffffffn)].pos);
    const decl = entries[int(key & 0xffffffffn)].decl;
    let movedTo: u32 | null;
    if (decl.kind === DeclKind.Fn && movesFunctions) {
      const f = decl.value;
      const index = int(key & 0xffffffffn);
      const to = hoistedFunctionScope(file, tree, entries, index, f, here);
      hoistsNames ||= to !== null;
      movedTo = to;
    } else {
      movedTo = null;
    }
    const at = int(key & 0xffffffffn);
    let isCatch: boolean = false;
    const entriesDecl = entries[at].decl;
    let lhs: u32;
    let lhs2: u8;
    switch (entriesDecl.kind) {
      case DeclKind.Var: {
        const d = entries[at].owner;
        isCatch = isCatchParameter(file, d);
        const isHoisted = d < hir.varDecls.length && hir.varDecls[d].kind === VarKind.Var && !isCatch;
        const scope = isHoisted ? tree.scopes.room[here].variableScope : here;
        hoistsNames ||= scope !== here;
        lhs = scope;
        lhs2 = VALUE;
        break;
      }
      case DeclKind.Param: {
        const param = entries[at].owner;
        if (param === NONE) {
          lhs = here;
          lhs2 = VALUE;
        } else {
          let scope: u32 | null;
          if (param < bound.paramFn.length) {
            const at = bound.paramFn[param];
            scope = at < tree.scopeOfFn.length ? tree.scopeOfFn.room[at] : null;
          } else {
            scope = null;
          }
          lhs = scope ?? NONE;
          lhs2 = VALUE;
        }
        break;
      }
      case DeclKind.Fn:
        lhs = movedTo ?? here;
        lhs2 = VALUE;
        break;
      case DeclKind.Class: {
        const c = entriesDecl.value;
        const classOwner = c < bound.classOwner.length ? bound.classOwner[c] : null;
        if (classOwner !== null && classOwner.kind === ClassOwnerKind.Expr) {
          lhs = c < tree.scopeOfClass.length ? tree.scopeOfClass.room[c] : NONE;
          lhs2 = VALUE | TYPE;
        } else {
          lhs = here;
          lhs2 = VALUE | TYPE;
        }
        break;
      }
      case DeclKind.Interface:
      case DeclKind.Alias:
        lhs = here;
        lhs2 = TYPE;
        break;
      case DeclKind.TypeParam:
        lhs = scopeOfTypeParameter(file, tree, here, entries[at].pos);
        lhs2 = TYPE;
        break;
      default:
        lhs = here;
        lhs2 = VALUE | TYPE;
    }
    entries[at] = entries[at].withScope(lhs);
    entries[at] = entries[at].withFlags(lhs2);
    entries[at] = entries[at].withKinds(kindBit(entries[at].decl, isCatch));
    const entriesAt = entries[at].scope + 1;
    if (entriesAt < entryStarts.length) entryStarts.room[entriesAt] = (entryStarts.room[entriesAt] + 1) >>> 0;
  }
  return [entryStarts, hoistsNames];
}

/** The variables while they're being built. */
class Builder implements Value {
  constructor(
    readonly list: Inline<Pinned<Vec<VariablesVariable>>>,
    readonly names: NameTable,
    /** Each variable's declarations after the first, with the variable's index. */
    readonly later: Inline<Pinned<Vec<[u32, Decl]>>>,
  ) {}

  /**
   * Adds a declaration and returns the index of the variable it declares. A scope's declarations are all added
   * consecutively, in source order. `count` is 0 for the implicit `arguments`, which comes first.
   */
  declare(this: Pinned<Builder>, it: Entry, count: u32, bodyStart: u32): u32 {
    const at = this.names.slotIndex(it.name);
    // If the scope already declared the name, that's the last variable with that name.
    const at2 = this.names.slots.room[at].last;
    if (at2 < this.list.length && this.list.room[at2].scope === it.scope) {
      if (this.list.room[at2].count === 0) {
        // ESLint lists a function's `arguments` first, whether or not the code declares it.
        this.list.room[at2] = this.list.room[at2].withFlags(0);
        this.list.room[at2] = this.list.room[at2].withFirstPos(it.pos);
        this.list.room[at2] = this.list.room[at2].withFirst(it.decl);
      } else {
        this.later.push([this.names.slots.room[at].last, it.decl]);
      }
      this.list.room[at2] = this.list.room[at2].withCount((this.list.room[at2].count + 1) >>> 0);
      this.list.room[at2] = this.list.room[at2].withFlags(this.list.room[at2].flags | it.flags);
      this.list.room[at2] = this.list.room[at2].withKinds(this.list.room[at2].kinds | it.kinds);
      return this.names.slots.room[at].last;
    }
    this.names.slots.room[at] = this.names.slots.room[at].withName(it.name);
    this.names.slots.room[at] = this.names.slots.room[at].withLast(this.list.length);
    this.names.slots.room[at] = this.names.slots.room[at].withCount((this.names.slots.room[at].count + 1) >>> 0);
    this.list.push(
      new VariablesVariable(it.name, /* slot */ at >>> 0, it.scope, bodyStart, it.pos, it.decl, count, /* start */ 0, it.flags, it.kinds),
    );
    return this.names.slots.room[at].last;
  }
}

const SCANNED: usize = 8;

/** Returns the scope that the type parameter at `pos`, written in scope `here`, is declared in. */
function scopeOfTypeParameter(file: File, tree: Pinned<ScopeTree>, here: u32, pos: u32): u32 {
  if (!(
    here < tree.scopes.length &&
    (tree.scopes.room[here].kind === ScopeKind.FunctionType || tree.scopes.room[here].kind === ScopeKind.MappedType)
  ))
    return here;
  const before = skipTriviaBack(file.hir.text, pos);
  if (!(before <= file.hir.text.length && endsWithText(cut(file.hir.text, 0, before), "infer"))) return here;
  // `TypeVisitor.TSInferType`: "In cases where there is a sub-type scope created within a
  // conditional type, then the generic should be defined in the conditional type's scope".
  let scope: u32 = tree.scopes.room[here].parent;
  for (;;) {
    if (!(
      scope < tree.scopes.length &&
      (tree.scopes.room[scope].kind === ScopeKind.FunctionType || tree.scopes.room[scope].kind === ScopeKind.MappedType)
    ))
      break;
    scope = tree.scopes.room[scope].parent;
  }
  if (scope < tree.scopes.length && tree.scopes.room[scope].kind === ScopeKind.ConditionalType) return scope;
  return here;
}
