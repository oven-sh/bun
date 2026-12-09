"use on demand";
"use among threads";
import { nextPowerOfTwo } from "../../../../rust/integers.ts";
import { Vec } from "../../../../rust/vec.ts";
import { int, subarray, u64, wrapU64 } from "dough";
import { KNOWN_TEXTS, KNOWN_default, type SemaAtom, atomIsSome } from "../../atom.ts";
import {
  type ExportSpec,
  FLAGS_DEFAULT,
  FLAGS_EXPORT,
  type ImportSpec,
  MAY_REDECLARE,
  ODD_EXPORT,
  type ParamId,
  type PatId,
  PatKindTag,
  Span,
  StmtKindTag,
  type TypeParamId,
  type VarDecl,
  stmtIdFrom,
} from "../../hir.ts";
import type { FileInGrowable } from "../../node.ts";
import type { Parser } from "./expr.ts";
import { hasFailed } from "./index.ts";

/** `var`, a parameter, the `e` of `catch (e)` */
const VAR: u16 = 1 << 0;

/** `let`, `const`, `using`, a name in a `catch` pattern */
const LEXICAL: u16 = 1 << 1;

const CLASS: u16 = 1 << 2;
const FUNCTION: u16 = 1 << 3;
const ENUM: u16 = 1 << 7;
const CONST_ENUM: u16 = 1 << 8;
const ENUM_MEMBER: u16 = 1 << 9;

/** Every namespace is treated as one that has values. */
const NAMESPACE: u16 = 1 << 11;

/**
 * In JavaScript, a function declared by a block inside the scope. Outside strict mode it's a `var` of the
 * enclosing function.
 */
const FUNCTION_IN_BLOCK: u16 = 1 << 12;

const VALUE: u16 = VAR | LEXICAL | CLASS | FUNCTION | ENUM | CONST_ENUM | ENUM_MEMBER | NAMESPACE | FUNCTION_IN_BLOCK;
const IMPORT: u16 = 1 << 4;
const INTERFACE: u16 = 1 << 6;
const TYPE_PARAMETER: u16 = 1 << 10;
const ALIAS: u16 = 1 << 5;
const TYPE: u16 = CLASS | INTERFACE | ENUM | CONST_ENUM | ENUM_MEMBER | TYPE_PARAMETER | ALIAS;

/**
 * Indexed by `Declares`: a declaration's flag, then the flags it can't share a scope with in TypeScript, where oxc
 * follows tsc, and in JavaScript, where oxc has extra checks that depend on where the declarations are.
 */
const RULES: Lasting<[u16, u16, u16][]> = [
  [VAR, VALUE & (~(VAR | FUNCTION) & 0xffff), (VALUE & (~VAR & 0xffff)) | IMPORT],
  [VAR, 0, 0],
  [LEXICAL, VALUE, VALUE | IMPORT],
  [FUNCTION, VALUE & (~(FUNCTION | NAMESPACE | CLASS) & 0xffff), VALUE | IMPORT],
  [CLASS, (VALUE | TYPE) & (~(NAMESPACE | FUNCTION | INTERFACE) & 0xffff), VALUE | IMPORT],
  [IMPORT, IMPORT, VALUE | IMPORT],
  [ALIAS, TYPE, TYPE],
  [INTERFACE, TYPE & (~(INTERFACE | CLASS) & 0xffff), TYPE],
  [TYPE_PARAMETER, TYPE & (~TYPE_PARAMETER & 0xffff), TYPE],
  [ENUM, (VALUE | TYPE) & (~(ENUM | NAMESPACE) & 0xffff), VALUE | TYPE],
  [CONST_ENUM, (VALUE | TYPE) & (~CONST_ENUM & 0xffff), VALUE | TYPE],
  [ENUM_MEMBER, ENUM_MEMBER, ENUM_MEMBER],
  [NAMESPACE, VALUE & (~(FUNCTION | CLASS | ENUM | NAMESPACE) & 0xffff), VALUE],
];

const DECLARED_RULES_AT_HAND: Inline<Lasting<[u16, u16, u16][]>, 13> = RULES.slice();

/** The kind of a declaration. */
export const enum Declares {
  Var,
  /**
   * Also the `e` of `catch (e)`. Two parameters with the same name are covered by
   * `File.mayBindAParameterTwice`.
   */
  Parameter,
  Lexical,
  Function,
  Class,
  Import,
  Alias,
  Interface,
  TypeParameter,
  Enum,
  ConstEnum,
  EnumMember,
  Namespace,
}

function scopeOf(entry: u64): u32 {
  return int(entry >> 32n);
}

function depthOf(entry: u64): usize {
  return int((entry >> 16n) & 0xffffn);
}

function stampOf(scope: u32, depth: usize): u64 {
  "use inline";
  return wrapU64(u64(scope) << 32n) | wrapU64(u64(depth) << 16n);
}

/** The number of scope depths that are tracked. In a deeper scope the answer is "maybe". */
const DEPTHS: usize = 0x100;

/**
 * Set on the slot index of a `Declared.log` entry to mark a name that's hoisted to the function. The entry's other
 * field is the name's flags.
 */
const HOISTED: u32 = (1 << 31) >>> 0;

/** An open scope. Levels are indexed by depth. */
class Level implements Value {
  constructor(
    /** 0 if no scope is open at this depth. */
    readonly id: u32,
    /** The length of `Declared.log` when the scope was opened. */
    readonly log: u32,
    /** `Declared.varScope` outside this scope. */
    readonly outerVarScope: u32,
  ) {}

  withId(value: u32): Level {
    "use inline";
    return new Level(value, this.log, this.outerVarScope);
  }

  static default(): Level {
    return new Level(0, 0, 0);
  }
}

/** The state when a speculative parse began. */
export class Mark implements Value {
  constructor(
    readonly stamp: u64,
    readonly log: u32,
    readonly varScope: u32,
    readonly unopened: u32,
  ) {}
}

export class Declared implements Value {
  constructor(
    /** False unless `Dialect.oxcNames` is set, and false again once the answer is "maybe". */
    public isOn: boolean,
    public isJavascript: boolean,
    /**
     * How many of the innermost scopes have no level yet. Most blocks don't declare anything, so a block only gets a
     * level at its first declaration. While `isOn` is false, every scope is counted here.
     */
    public unopened: u32,
    public mask: u32,
    /** An entry with no flags for the innermost scope that has a level. */
    public stamp: u64,
    /** The innermost open scope that `var` declarations belong to: a function, a static block, a namespace or the file. */
    public varScope: u32,
    /** The last id handed out. Ids are never reused, not even across files. */
    public last: u32,
    /**
     * Indexed by the low bits of a name's atom number. Two names that share a slot are treated as one, which can only
     * turn a "no" into a "maybe". It isn't cleared between files, because an entry from another file has the id of a
     * scope that isn't open.
     */
    readonly table: Inline<Pinned<Vec<u64>>>,
    readonly levels: Inline<Pinned<Vec<Level>>>,
    /**
     * Work to do when a scope closes. An open scope's entry that an inner scope replaced is stored with its slot in
     * `table`, and gets restored. A name that a block declared with `var` (`HOISTED`) gets declared in the enclosing
     * scope, because oxc records it in every scope up to the function. In JavaScript, a function in a block is hoisted
     * the same way.
     */
    readonly log: Inline<Pinned<Vec<[u32, u64]>>>,
    /** Scratch space for `closeLevelWithLog`. */
    readonly carried: Inline<Pinned<Vec<[u32, u16]>>>,
    /** The parameters of the function whose block comes next. */
    public parameters: [Span<TypeParamId>, Span<ParamId>],
  ) {}

  moved(): Declared {
    return new Declared(
      this.isOn,
      this.isJavascript,
      this.unopened,
      this.mask,
      this.stamp,
      this.varScope,
      this.last,
      this.table.moved(),
      this.levels.moved(),
      this.log.moved(),
      this.carried.moved(),
      this.parameters,
    );
  }

  become(this: Pinned<Declared>, other: Declared): void {
    this.isOn = other.isOn;
    this.isJavascript = other.isJavascript;
    this.unopened = other.unopened;
    this.mask = other.mask;
    this.stamp = other.stamp;
    this.varScope = other.varScope;
    this.last = other.last;
    this.table.become(other.table);
    this.levels.become(other.levels);
    this.log.become(other.log);
    this.carried.become(other.carried);
    this.parameters = other.parameters;
  }

  static default(): Declared {
    "use inline";
    return new Declared(
      /* isOn */ false,
      /* isJavascript */ false,
      /* unopened */ 0,
      /* mask */ 0,
      /* stamp */ 0n,
      /* varScope */ 0,
      /* last */ 0,
      /* table */ new Vec<u64>(),
      /* levels */ new Vec<Level>(),
      /* log */ new Vec<[u32, u64]>(),
      /* carried */ new Vec<[u32, u16]>(),
      /* parameters */ [Span.defaultTypeParamId(), Span.default_2()],
    );
  }

  begin(this: Pinned<Declared>, textLen: usize, names: DeclaredNames): void {
    this.isOn = names.areCollected;
    this.isJavascript = names.areOfJavascript;
    this.unopened = 0;
    if (!names.areCollected && !names.needTable) return;
    // A file with its own atoms numbers them from 0. Beyond a million names, some share a slot.
    const tableLen = Math.min(nextPowerOfTwo(KNOWN_TEXTS.length + Math.trunc(textLen / 4)), 0x100000);
    if (this.table.length < tableLen) this.table.resize(tableLen, 0n);
    this.mask = (tableLen - 1) >>> 0;
    if (this.last > 0x7fffffff) {
      this.table.room.fill(0n, 0, this.table.length);
      this.last = 0;
    }
    // The previous file closed all its scopes, unless the parser gave up on it.
    if (this.levels.length !== DEPTHS || depthOf(this.stamp) !== 0) {
      this.levels.length = 0;
      this.levels.resize(DEPTHS, Level.default());
    }
    this.last = (this.last + 1) >>> 0;
    this.varScope = this.last;
    this.stamp = stampOf(this.last, 0);
    if (this.levels.length > 0) this.levels.room[0] = this.levels.room[0].withId(this.last);
    this.log.length = 0;
    this.parameters = [Span.defaultTypeParamId(), Span.default_2()];
  }

  isOpen(this: Pinned<Declared>, entry: u64): boolean {
    "use inline";
    const at = depthOf(entry);
    return at < this.levels.length && this.levels.room[at].id === scopeOf(entry);
  }

  rule(this: Pinned<Declared>, kind: Declares): [u16, u16] {
    "use inline";
    const [flags, inTypescript, inJavascript] = DECLARED_RULES_AT_HAND[kind];
    if (this.isJavascript) return [flags, inJavascript];
    return [flags, inTypescript];
  }

  /** Returns true if the name may already have a declaration that conflicts with this one. */
  declare(this: Pinned<Declared>, name: SemaAtom, kind: Declares): boolean {
    "use inline";
    if (this.unopened !== 0 && !this.openLevels()) return true;
    const [flags, excludes]: [u16, u16] = this.rule(kind);
    const tableIndex = (name & this.mask) >>> 0;
    const isHoisted =
      (kind === Declares.Var || ((kind as Declares) === Declares.Function && this.isJavascript)) && scopeOf(this.stamp) !== this.varScope;
    if (tableIndex >= this.table.length) return false;
    const old = this.table.room[tableIndex];
    const at = depthOf(old);
    const isOpen = at < this.levels.length && this.levels.room[at].id === scopeOf(old);
    if (isHoisted || isOpen) return this.declareExistingOrHoisted(tableIndex, old, [flags, excludes], isHoisted);
    this.table.room[tableIndex] = this.stamp | u64(flags);
    return false;
  }

  put(this: Pinned<Declared>, tableIndex: u32, flags: u16): void {
    "use inline";
    if (tableIndex < this.table.length) this.table.room[tableIndex] = this.stamp | u64(flags);
  }

  /** `Declared.declare` for a name that an open scope already declares, or that's hoisted to the function. */
  declareExistingOrHoisted(this: Pinned<Declared>, tableIndex: u32, old: u64, given: [u16, u16], isHoisted: boolean): boolean {
    "use noinline";
    const [flags, excludes] = given;
    if (isHoisted) {
      const above = flags === FUNCTION ? FUNCTION_IN_BLOCK : flags;
      this.log.push([(tableIndex | HOISTED) >>> 0, u64(above)]);
    }
    if (!this.isOpen(old)) {
      this.put(tableIndex, flags);
      return false;
    }
    const clashes = (int(old & 0xffffn) & excludes) !== 0;
    if (scopeOf(old) === scopeOf(this.stamp)) {
      this.put(tableIndex, int(old & 0xffffn) | flags);
      return clashes;
    }
    this.log.push([tableIndex, old]);
    this.put(tableIndex, flags);
    // oxc checks each scope up to the function and stops at the first one that has the name.
    return isHoisted && scopeOf(old) >= this.varScope && clashes;
  }

  /** Returns false if the scope is too deep. */
  openLevel(this: Pinned<Declared>, isVarScope: boolean): boolean {
    "use inline";
    const depth = depthOf(this.stamp) + 1;
    if (depth >= this.levels.length) return false;
    this.last = (this.last + 1) >>> 0;
    this.levels.room[depth] = new Level(this.last, this.log.length, this.varScope);
    this.stamp = stampOf(this.last, depth);
    if (isVarScope) this.varScope = this.last;
    return true;
  }

  /** Gives a level to each scope that doesn't have one yet. They're all blocks. */
  openLevels(this: Pinned<Declared>): boolean {
    "use noinline";
    while (this.unopened !== 0) {
      if (!this.openLevel(false)) return false;
      this.unopened = (this.unopened - 1) >>> 0;
    }
    return true;
  }

  /** Closes the innermost scope, which has a level. */
  closeLevel(this: Pinned<Declared>): void {
    "use noinline";
    const depth = depthOf(this.stamp);
    if (!(depth < this.levels.length && this.isOn)) return;
    const level = this.levels.room[depth];
    if (this.log.length !== level.log) {
      this.closeLevelWithLog(depth, level);
      return;
    }
    this.leave(depth, level);
  }

  leave(this: Pinned<Declared>, depth: usize, level: Level): void {
    "use inline";
    if (depth < this.levels.length) this.levels.room[depth] = this.levels.room[depth].withId(0);
    const outerDepth = Math.max(depth - 1, 0);
    this.stamp = stampOf(outerDepth < this.levels.length ? this.levels.room[outerDepth].id : 0, outerDepth);
    this.varScope = level.outerVarScope;
  }

  /** Restores the entries replaced since the log had length `from`. Hoisted names are left in `carried`. */
  unwind(this: Pinned<Declared>, from: u32): void {
    this.carried.length = 0;
    while (this.log.length > from) {
      if (this.log.length === 0) break;
      const [tableIndex, entry] = this.log.pop();
      if ((tableIndex & HOISTED) !== 0) this.carried.push([tableIndex & ~HOISTED, int(entry & 0xffffn)]);
      else if (tableIndex < this.table.length) this.table.room[tableIndex] = entry;
    }
  }

  closeLevelWithLog(this: Pinned<Declared>, depth: usize, level: Level): void {
    "use noinline";
    const wasVarScope = this.varScope === scopeOf(this.stamp);
    this.unwind(level.log);
    this.leave(depth, level);
    if (wasVarScope) return;
    const keepsHoisting = scopeOf(this.stamp) !== this.varScope;
    const end = this.carried.length;
    for (let index = 0; index < end; index++) {
      if (index >= this.carried.length) break;
      const tableIndex = this.carried.room[index][0];
      const flags = this.carried.room[index][1];
      if (tableIndex >= this.table.length) continue;
      const old = this.table.room[tableIndex];
      const isOpen = this.isOpen(old);
      if (isOpen && scopeOf(old) === scopeOf(this.stamp)) {
        this.put(tableIndex, int(old & 0xffffn) | flags);
      } else if (isOpen) {
        this.log.push([tableIndex, old]);
        this.put(tableIndex, flags);
      } else {
        this.put(tableIndex, flags);
      }
      if (keepsHoisting) this.log.push([(tableIndex | HOISTED) >>> 0, u64(flags)]);
    }
  }

  mark(this: Pinned<Declared>): Mark {
    "use inline";
    return new Mark(this.stamp, this.log.length, this.varScope, this.unopened);
  }

  rollback(this: Pinned<Declared>, to: Mark): void {
    this.unopened = to.unopened;
    if (!this.isOn) return;
    this.unwind(to.log);
    const targetDepth = depthOf(to.stamp);
    const open = depthOf(this.stamp);
    const from = targetDepth + 1;
    const to2 = open + 1;
    const all: Lasting<Level[]> = from <= to2 && to2 <= this.levels.length ? subarray(this.levels.room, from, to2) : [];
    for (let i = 0; i < all.length; i++) all[i] = all[i].withId(0);
    this.stamp = to.stamp;
    this.varScope = to.varScope;
  }

  /**
   * Adds `name` to the set `names`, which is identified by an id that no scope has. Only valid at the end of the
   * file. A name that would share its slot with another is skipped.
   */
  addTo(this: Pinned<Declared>, names: u32, name: SemaAtom): void {
    "use inline";
    if (atomIsSome(name) && name <= this.mask && name < this.table.length) this.table.room[name] = stampOf(names, 0);
  }

  /** True if `addTo` added `name` to the set `names`. */
  isIn(this: Pinned<Declared>, names: u32, name: SemaAtom): boolean {
    "use inline";
    return name <= this.mask && name < this.table.length && this.table.room[name] === stampOf(names, 0);
  }

  /**
   * True if this was already called for `name`, or for a name that shares its slot. Only valid at the end of the
   * file. `names` is an id that no scope has.
   */
  exportsTwice(this: Pinned<Declared>, name: SemaAtom, names: u32): boolean {
    const at = (name & this.mask) >>> 0;
    if (at >= this.table.length) return true;
    const old = this.table.room[at];
    this.table.room[at] = stampOf(names, 0);
    return old === stampOf(names, 0);
  }

  /** True if a fully parsed JavaScript module may export a name twice, or export a name it doesn't declare. */
  hasOddExports(this: Pinned<Declared>, f: FileInGrowable): boolean {
    "use noinline";
    let isUndeclared: boolean = false;
    if (f.exports.all().some(x => !x.hasModuleSpecifier && !x.items.isEmpty())) {
      // Collect the names that top-level statements plainly declare. Any other name counts as possibly
      // undeclared, such as one bound in a pattern or a `var` in a block.
      this.last = (this.last + 1) >>> 0;
      const topLevelNames = this.last;
      const [from, to]: [usize, usize] = f.body.range();
      for (let i = from; i < to; i++) {
        const id = stmtIdFrom(f.ids.room[i]);
        const stmtKind = id < f.stmts.length ? f.stmts.room[id].kind : null;
        if (stmtKind !== null && stmtKind.kind === StmtKindTag.Fn) {
          const it = stmtKind.value;
          if (it < f.fns.length) this.addTo(topLevelNames, f.fns.room[it].name);
        } else if (stmtKind !== null && stmtKind.kind === StmtKindTag.Class) {
          const it = stmtKind.value;
          if (it < f.classes.length) this.addTo(topLevelNames, f.classes.room[it].name);
        } else if (stmtKind !== null && stmtKind.kind === StmtKindTag.Var) {
          const [from2, to]: [usize, usize] = stmtKind.value.range();
          const varDecls: Lasting<VarDecl[]> = from2 <= to && to <= f.varDecls.length ? subarray(f.varDecls.room, from2, to) : [];
          for (const it of varDecls) {
            const at = it.pat;
            const patKind = at < f.pats.length ? f.pats.room[at].kind : null;
            if (patKind !== null && patKind.kind === PatKindTag.Ident) {
              const name = patKind.value;
              this.addTo(topLevelNames, name);
            }
          }
        }
      }
      for (const it of f.imports.all()) {
        this.addTo(topLevelNames, it.default_);
        this.addTo(topLevelNames, it.namespace);
        const [from2, to]: [usize, usize] = it.named.range();
        const importSpecs: Lasting<ImportSpec[]> = from2 <= to && to <= f.importSpecs.length ? subarray(f.importSpecs.room, from2, to) : [];
        for (const it of importSpecs) this.addTo(topLevelNames, it.local);
      }
      const found = f.exports.all().some(item => {
        if (!(!item.hasModuleSpecifier && !item.items.isEmpty())) return false;
        const [from2, to]: [usize, usize] = item.items.range();
        const items: Lasting<ExportSpec[]> = from2 <= to && to <= f.exportSpecs.length ? subarray(f.exportSpecs.room, from2, to) : [];
        return !items.every(x => this.isIn(topLevelNames, x.local));
      });
      isUndeclared = found;
    }
    this.last = (this.last + 1) >>> 0;
    const names = this.last;
    const [from, to]: [usize, usize] = f.body.range();
    let found: boolean = false;
    for (let i = from; i < to; i++) {
      const id = stmtIdFrom(f.ids.room[i]);
      const stmtKind = id < f.stmts.length ? f.stmts.room[id].kind : null;
      let holds: boolean;
      if (stmtKind !== null && stmtKind.kind === StmtKindTag.ExportDefault) {
        const name = KNOWN_default;
        holds = atomIsSome(name) && this.exportsTwice(name, names);
      } else if (stmtKind !== null && stmtKind.kind === StmtKindTag.ExportStar) {
        const alias = stmtKind.alias;
        holds = atomIsSome(alias) && this.exportsTwice(alias, names);
      } else if (stmtKind !== null && stmtKind.kind === StmtKindTag.ExportNamed) {
        const it = stmtKind.value;
        const items = it < f.exports.length ? f.exports.room[it].items.range() : null;
        const items2 =
          items !== null
            ? items[0] <= items[1] && items[1] <= f.exportSpecs.length
              ? subarray(f.exportSpecs.room, items[0], items[1])
              : null
            : null;
        const exportSpecs: Lasting<ExportSpec[]> = items2 !== null ? items2 : [];
        holds = exportSpecs.some(x => {
          const name = x.exported;
          return atomIsSome(name) && this.exportsTwice(name, names);
        });
      } else if (stmtKind !== null && stmtKind.kind === StmtKindTag.Fn) {
        const it = stmtKind.value;
        if (it < f.fns.length) {
          const fn = f.fns.room[it];
          holds = (fn.flags & FLAGS_EXPORT) !== 0;
          if (holds) {
            const { flags, name } = fn;
            const name2 = (flags & FLAGS_DEFAULT) !== 0 ? KNOWN_default : name;
            holds = atomIsSome(name2) && this.exportsTwice(name2, names);
          }
        } else {
          holds = false;
        }
      } else if (stmtKind !== null && stmtKind.kind === StmtKindTag.Class) {
        const it = stmtKind.value;
        if (it < f.classes.length) {
          const classe = f.classes.room[it];
          holds = (classe.flags & FLAGS_EXPORT) !== 0;
          if (holds) {
            const { flags, name } = classe;
            const name2 = (flags & FLAGS_DEFAULT) !== 0 ? KNOWN_default : name;
            holds = atomIsSome(name2) && this.exportsTwice(name2, names);
          }
        } else {
          holds = false;
        }
      } else if (stmtKind !== null && stmtKind.kind === StmtKindTag.Var) {
        const [from2, to]: [usize, usize] = stmtKind.value.range();
        const list: Lasting<VarDecl[]> = from2 <= to && to <= f.varDecls.length ? subarray(f.varDecls.room, from2, to) : [];
        const found = list.some(item => {
          if ((item.flags & FLAGS_EXPORT) === 0) return false;
          const at = item.pat;
          const patKind = at < f.pats.length ? f.pats.room[at].kind : null;
          if (patKind !== null && patKind.kind === PatKindTag.Ident) {
            const name = patKind.value;
            return atomIsSome(name) && this.exportsTwice(name, names);
          }
          // Names bound by a pattern aren't checked here.
          return true;
        });
        holds = found;
      } else {
        holds = false;
      }
      if (holds) {
        found = true;
        break;
      }
    }
    return isUndeclared || found;
  }
}

export class DeclaredNames implements Value {
  constructor(
    readonly areCollected: boolean,
    /** `noteOddExports` will be called. */
    readonly needTable: boolean,
    readonly areOfJavascript: boolean,
  ) {}
}

export function mayRedeclare<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): void {
  "use cold";
  self.f.rareSyntax = (self.f.rareSyntax | MAY_REDECLARE) >>> 0;
  self.declared.isOn = false;
}

/** Declares `name` in the current scope. */
export function declare<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  name: SemaAtom,
  kind: Declares,
): void {
  "use inline";
  if (self.declared.isOn) declareName(self, name, kind);
}

function declareName<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  name: SemaAtom,
  kind: Declares,
): void {
  "use noinline";
  if (self.declared.isOn && self.declared.declare(name, kind)) mayRedeclare(self);
}

/** The same for the names that `pat` binds. */
export function declarePattern<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  pat: PatId,
  kind: Declares,
): void {
  "use inline";
  if (self.declared.isOn) declarePatternNames(self, pat, kind);
}

function declarePatternNames<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  pat: PatId,
  kind: Declares,
): void {
  "use noinline";
  const patKind = pat < self.f.pats.length ? self.f.pats.room[pat].kind : null;
  if (patKind !== null && patKind.kind === PatKindTag.Ident) {
    const name = patKind.value;
    if (self.declared.declare(name, kind)) {
      mayRedeclare(self);
      return;
    }
    return;
  }
  declareNestedPatternNames(self, pat, kind);
}

/**
 * A pattern's parts are right before it in the list. So are the parameters of a function inside one of its default
 * values, which can only turn a "no" into a "maybe".
 */
function declareNestedPatternNames<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  pat: PatId,
  kind: Declares,
): void {
  "use noinline";
  if (pat >= self.f.pats.length) return;
  const start = self.f.pats.room[pat].pos;
  for (let index = pat - 1; index >= 0; index--) {
    const part = index < self.f.pats.length ? self.f.pats.room[index] : null;
    if (part !== null && part.pos < start) break;
    if (part !== null && part.kind.kind === PatKindTag.Ident) {
      const name = part.kind.value;
      declareName(self, name, kind);
    }
  }
}

/** Opens the scope of a block, a `for` (head and body), a `switch`'s cases, a `catch` clause or an enum's members. */
export function openScope<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): void {
  self.declared.unopened = (self.declared.unopened + 1) >>> 0;
}

/** Opens the scope of a namespace body. */
export function openScopeForVars<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): void {
  "use inline";
  if (self.declared.isOn) {
    openLevelForVars(self);
    return;
  }
  self.declared.unopened = (self.declared.unopened + 1) >>> 0;
}

function openLevelForVars<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): void {
  "use noinline";
  if (!(self.declared.openLevels() && self.declared.openLevel(true))) {
    // The scope will be closed like any other scope without a level.
    self.declared.unopened = (self.declared.unopened + 1) >>> 0;
    mayRedeclare(self);
  }
}

/** Records the parameters of the function whose block comes next. */
export function noteParameters<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  types: Span<TypeParamId>,
  values: Span<ParamId>,
): void {
  "use inline";
  if (self.declared.isOn) self.declared.parameters = [types, values];
}

/**
 * Opens the scope of a function's block or a static block. In a function without a block, there's nothing its
 * parameters could clash with.
 */
export function openFunction<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): void {
  "use inline";
  if (self.declared.isOn) {
    openLevelOfFunction(self);
    return;
  }
  self.declared.unopened = (self.declared.unopened + 1) >>> 0;
}

function openLevelOfFunction<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): void {
  "use noinline";
  openLevelForVars(self);
  const old = self.declared.parameters;
  self.declared.parameters = [Span.defaultTypeParamId(), Span.default_2()];
  const [typeParameters, parameters] = old;
  const [from, end]: [usize, usize] = typeParameters.range();
  for (let index = from; index < end; index++) {
    if (index < self.f.typeParams.length) {
      const name = self.f.typeParams.room[index].name;
      declareName(self, name, Declares.TypeParameter);
    }
  }
  const [from2, end2]: [usize, usize] = parameters.range();
  for (let index = from2; index < end2; index++) {
    if (index < self.f.params.length) {
      const pat = self.f.params.room[index].pat;
      if (self.declared.isOn) declarePatternNames(self, pat, Declares.Parameter);
    }
  }
}

export function closeScope<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): void {
  "use inline";
  if (self.declared.unopened === 0) {
    self.declared.closeLevel();
    return;
  }
  self.declared.unopened = (self.declared.unopened - 1) >>> 0;
}

/** Call at the end of a JavaScript file. Sets `rare::ODD_EXPORT`. */
export function noteOddExports<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): void {
  if (!self.options.dialect.oxc || !self.options.isJavascript || !self.f.hasModuleSyntax) return;
  // For a file that doesn't parse, oxlint only prints the parser's errors, and the tree has holes.
  if (hasFailed(self) || self.f.hasParseDiagnostics) return;
  if (self.declared.hasOddExports(self.f)) self.f.rareSyntax = (self.f.rareSyntax | ODD_EXPORT) >>> 0;
}
