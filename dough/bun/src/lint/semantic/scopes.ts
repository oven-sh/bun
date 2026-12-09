"use on demand";
"use among threads";
import { NOTHING, cut, isText } from "../../../rust/bytes.ts";
import { orderOf, unreachable, wrappingSub } from "../../../rust/core.ts";
import { ThrownUsize, lastPositionFrom } from "../../../rust/lists.ts";
import { Scrap, scrapOfWords } from "../../../rust/scraps.ts";
import { Vec, mappedList, partitionPoint, pinned, searchBy, sortPart } from "../../../rust/vec.ts";
import { int, subarray, swap, u64 } from "dough";
import { ScopeKind, body, hasOxcScopes, hasSyntheticNodes, isInJsdoc } from "../../ahead.ts";
import { Stmt } from "../ast/stmt.ts";
import { ImportAttributes } from "../ast/ty.ts";
import { Parser, SourceType } from "../language.ts";
import { type File, inWalkOrder } from "../runner.ts";
import { atomIsSome } from "../../sema/atom.ts";
import { ClassOwnerKind, FnOwnerKind, MemberOwnerKind, ParentKind, TYPES, scopeIdIsNone, scopeIdIsSome } from "../../sema/bind/index.ts";
import {
  type Alias,
  type ClassId,
  type Enum,
  type ExprId,
  ExprKindTag,
  FnBodyKind,
  type FnId,
  FnKind,
  type Interface,
  MemberKind,
  type Modifier,
  ModifierKindTag,
  type Module,
  ModuleNameKind,
  Span as HirSpan,
  type StmtId,
  StmtKindTag,
  type TypeNode,
  type TypeNodeId,
  TypeNodeKindTag,
  TypeTag,
  VarKind,
  exprIdIsSome,
  paramIdFrom,
} from "../../sema/hir.ts";

let keptScopeData: PerThread<Pinned<Scrap<ScopeData>> | null> = null;
const scrapOfScopeData = (): Pinned<Scrap<ScopeData>> => (keptScopeData ??= pinned(new Scrap<ScopeData>()));
let keptChange: PerThread<Pinned<Scrap<Change>> | null> = null;
const scrapOfChange = (): Pinned<Scrap<Change>> => (keptChange ??= pinned(new Scrap<Change>()));
let keptProto: PerThread<Pinned<Scrap<Proto>> | null> = null;
const scrapOfProto = (): Pinned<Scrap<Proto>> => (keptProto ??= pinned(new Scrap<Proto>()));
let keptRegion: PerThread<Pinned<Scrap<Region>> | null> = null;
const scrapOfRegion = (): Pinned<Scrap<Region>> => (keptRegion ??= pinned(new Scrap<Region>()));

function equalsBlock(block: Block, block2: Block): boolean {
  switch (block.kind) {
    case BlockKind.File:
      return block2.kind === BlockKind.File;
    case BlockKind.Stmt:
      return block2.kind === BlockKind.Stmt && block.value === block2.value;
    case BlockKind.Fn:
      return block2.kind === BlockKind.Fn && block.value === block2.value;
    case BlockKind.Class:
      return block2.kind === BlockKind.Class && block.value === block2.value;
    case BlockKind.Expr:
      return block2.kind === BlockKind.Expr && block.value === block2.value;
    case BlockKind.Type:
      return block2.kind === BlockKind.Type && block.value === block2.value;
  }
}

function withThirdOfWhat(what: What, value: u32): What {
  switch (what.kind) {
    case WhatKind.Scope:
      return { kind: WhatKind.Scope, first: what.first, second: what.second, third: value };
    default:
      unreachable();
  }
}

export const NONE: u32 = 0xffffffff;

/** The node that creates a scope: ESLint's `scope.block`. */
export const enum BlockKind {
  File,
  Stmt,
  Fn,
  Class,
  /** A class field's initializer. */
  Expr,
  Type,
}
export type Block =
  | { readonly kind: BlockKind.File }
  | { readonly kind: BlockKind.Stmt; readonly value: StmtId }
  | { readonly kind: BlockKind.Fn; readonly value: FnId }
  | { readonly kind: BlockKind.Class; readonly value: ClassId }
  | { readonly kind: BlockKind.Expr; readonly value: ExprId }
  | { readonly kind: BlockKind.Type; readonly value: TypeNodeId };

export class ScopeData implements Value {
  constructor(
    readonly kind: ScopeKind,
    readonly isStrict: boolean,
    readonly block: Block,
    readonly parent: u32,
    /** The last scope inside it, or itself. */
    readonly last: u32,
    readonly variableScope: u32,
    /** For a function with a body, the body's start. 0 for every other scope. */
    readonly bodyStart: u32,
    /** Its range in the text. */
    readonly start: u32,
    readonly end: u32,
  ) {}

  withLast(value: u32): ScopeData {
    "use inline";
    return new ScopeData(
      this.kind,
      this.isStrict,
      this.block,
      this.parent,
      /* last */ value,
      this.variableScope,
      this.bodyStart,
      this.start,
      this.end,
    );
  }

  withIsStrict(value: boolean): ScopeData {
    "use inline";
    return new ScopeData(
      this.kind,
      /* isStrict */ value,
      this.block,
      this.parent,
      this.last,
      this.variableScope,
      this.bodyStart,
      this.start,
      this.end,
    );
  }
}

/**
 * A part of a scope-creating node that's outside the scope: a `switch`'s discriminant, a `with`'s
 * object, a class's decorators, a conditional type's false branch. ESLint's `getScope` still
 * returns that scope for a node here.
 */
class Zone implements Value {
  constructor(
    readonly start: u32,
    readonly end: u32,
    readonly scope: u32,
  ) {}

  withScope(value: u32): Zone {
    "use inline";
    return new Zone(this.start, this.end, value);
  }
}

/**
 * A text range with the scope that ESLint's `getScope` returns for a node in it, unless the node
 * is in a nested region.
 */
class Region implements Value {
  constructor(
    readonly start: u32,
    readonly end: u32,
    /** The enclosing region. The first region is its own parent. */
    readonly parent: u32,
    readonly get: u32,
  ) {}
}

export class ScopeTree implements Value {
  constructor(
    readonly scopes: Inline<Pinned<Vec<ScopeData>>>,
    /** Indexed by `FnId`. */
    readonly scopeOfFn: Inline<Pinned<Vec<u32>>>,
    /** Indexed by `ClassId`. */
    readonly scopeOfClass: Inline<Pinned<Vec<u32>>>,
    /** The `export as namespace N` statements. */
    readonly namespaceExports: Inline<Pinned<Vec<StmtId>>>,
    /**
     * The ranges that typescript-eslint doesn't visit, which therefore contain no scopes,
     * variables or references: the types of `catch` parameters and the options of import types.
     * oxc visits them.
     */
    readonly unvisited: Inline<Pinned<Vec<[u32, u32]>>>,
    /**
     * Each position where the text starts to belong to a different scope. Sorted. If several have
     * the same position, the last one counts.
     */
    readonly changes: Inline<Pinned<Vec<Change>>>,
    readonly zones: Inline<Pinned<Vec<Zone>>>,
    /** Sorted by start. A region comes after the regions that contain it. Computed on demand. */
    public regions: Pinned<Vec<Region>> | null,
    /**
     * The start of each of `zones`, sorted, with the highest end among the zones up to it.
     * Computed on demand.
     */
    public zoneEnds: Pinned<Vec<[u32, u32]>> | null,
    /**
     * True if some part of a scope is evaluated in the enclosing scope. A scope in such a part has
     * that enclosing scope as its `parent`, not the scope whose range it's in.
     */
    public hasLiftedParts: boolean,
  ) {}

  moved(): ScopeTree {
    return new ScopeTree(
      this.scopes.moved(),
      this.scopeOfFn.moved(),
      this.scopeOfClass.moved(),
      this.namespaceExports.moved(),
      this.unvisited.moved(),
      this.changes.moved(),
      this.zones.moved(),
      this.regions,
      this.zoneEnds,
      this.hasLiftedParts,
    );
  }

  static new(file: File): ScopeTree {
    const run = pinned(Collector.run(file));
    const { protos, zones, namespaceExports, unvisited } = run;
    // Of two that start together, the one that ends later contains the other.
    const order: Pinned<Vec<u64>> = inWalkOrder(mappedList<Proto, u32>(protos.all(), item => item.start).all(), at => {
      if (at < protos.length) {
        const it = protos.room[at];
        return [it.end, it.rank];
      }
      return [0, 0];
    });
    const language = file.language;
    const supportsStrict = !isJavascriptMode(file) || language.ecmaVersion >= 5;
    const tree = pinned(
      new ScopeTree(
        /* scopes */ scrapOfScopeData().roomy(protos.length),
        /* scopeOfFn */ scrapOfWords().filled(file.hir.fns.length, NONE),
        /* scopeOfClass */ scrapOfWords().filled(file.hir.classes.length, NONE),
        namespaceExports.moved(),
        unvisited.moved(),
        /* changes */ scrapOfChange().roomy(protos.length * 2),
        new Vec<Zone>(),
        /* regions */ null,
        /* zoneEnds */ null,
        /* hasLiftedParts */ false,
      ),
    );
    const scopeOfProto = pinned(scrapOfWords().filled(zones.length === 0 ? 0 : protos.length, NONE));
    // The open ranges: each one's end, the scope that the text in it belongs to, and the step
    // at its end.
    const stack = pinned(new Vec<[u32, u32, Step]>());
    for (const key of order.all()) {
      const index = int(key & 0xffffffffn);
      const proto = protos.room[index];
      while (stack.length > 0) {
        const end = stack.room[stack.length - 1][0];
        const step = stack.room[stack.length - 1][2];
        if (end > proto.start) break;
        if (step.kind === StepKind.Leave) {
          const scope = step.value;
          tree.scopes.room[scope] = tree.scopes.room[scope].withLast((tree.scopes.length - 1) >>> 0);
        }
        if (stack.length > 0) stack.pop();
        tree.changes.push(new Change(end, stack.length > 0 ? stack.room[stack.length - 1][1] : 0, step));
      }
      let x: [u32, u32];
      if (stack.length > 0) {
        const it = stack.room[stack.length - 1];
        x = [it[0], it[1]];
      } else {
        x = [0xffffffff, NONE];
      }
      const [enclosingEnd, outer]: [u32, u32] = x;
      // After a syntax error ranges can overlap.
      const end = Math.min(proto.end, enclosingEnd);
      const what = proto.what;
      if (what.kind === WhatKind.Lifted) {
        tree.hasLiftedParts = true;
        const parent = outer < tree.scopes.length ? tree.scopes.room[outer].parent : NONE;
        if (parent !== NONE) {
          tree.changes.push(new Change(proto.start, parent, { kind: StepKind.Suspend, value: outer }));
          stack.push([end, parent, { kind: StepKind.Resume, value: outer }]);
        }
      } else {
        const { first: kind, second: block, third: bodyStart } = what;
        const id = tree.scopes.length;
        if (index < scopeOfProto.length) scopeOfProto.room[index] = id;
        if (block.kind === BlockKind.Fn && kind !== ScopeKind.FunctionExpressionName) {
          const f = block.value;
          tree.scopeOfFn.room[f] = id;
        } else if (block.kind === BlockKind.Class) {
          const c = block.value;
          tree.scopeOfClass.room[c] = id;
        }
        const parent = outer < tree.scopes.length ? tree.scopes.room[outer] : null;
        let isVariableScope: boolean;
        switch (kind) {
          case ScopeKind.Global:
          case ScopeKind.Module:
          case ScopeKind.Function:
          case ScopeKind.ClassFieldInitializer:
          case ScopeKind.ClassStaticBlock:
          case ScopeKind.TsModule:
            isVariableScope = true;
            break;
          default:
            isVariableScope = false;
        }
        tree.scopes.push(
          new ScopeData(
            kind,
            supportsStrict && tree.isStrict(file, kind, block, parent),
            block,
            /* parent */ outer,
            /* last */ id,
            !isVariableScope && parent !== null ? parent.variableScope : id,
            bodyStart,
            proto.start,
            end,
          ),
        );
        tree.changes.push(new Change(proto.start, id, { kind: StepKind.Enter, value: id }));
        stack.push([end, id, { kind: StepKind.Leave, value: id }]);
      }
    }
    const last = (tree.scopes.length - 1) >>> 0;
    while (stack.length > 0) {
      const [end, , step] = stack.pop();
      if (step.kind === StepKind.Leave) {
        const scope = step.value;
        tree.scopes.room[scope] = tree.scopes.room[scope].withLast(last);
      }
      tree.changes.push(new Change(end, stack.length > 0 ? stack.room[stack.length - 1][1] : 0, step));
    }
    const zones2 = zones.all();
    for (let i = 0; i < zones2.length; i++) zones2[i] = zones2[i].withScope(scopeOfProto.room[zones2[i].scope]);
    tree.zones.become(zones);
    // ESLint's `Referencer.Program`
    if (isJavascriptMode(file) && language.impliedStrict && supportsStrict) {
      const scopeDatas = tree.scopes.all();
      const innermost = lastPositionFrom(0, scopeDatas.length, i => scopeDatas[i].block.kind === BlockKind.File);
      if (innermost !== null) {
        for (let i = innermost; i < tree.scopes.length; i++) tree.scopes.room[i] = tree.scopes.room[i].withIsStrict(true);
      }
    }
    return tree.moved();
  }

  /** ESLint's `isStrictScope`. */
  isStrict(this: Pinned<ScopeTree>, file: File, kind: ScopeKind, block: Block, parent: ScopeData | null): boolean {
    if (parent !== null && parent.isStrict) return true;
    switch (kind) {
      case ScopeKind.Class:
      case ScopeKind.Module:
      case ScopeKind.ConditionalType:
      case ScopeKind.FunctionType:
      case ScopeKind.MappedType:
      case ScopeKind.TsEnum:
      case ScopeKind.TsModule:
      case ScopeKind.Type:
        return true;
      case ScopeKind.Global: {
        // "Force strictness of GlobalScope to false when using node.js scope."
        if (!!hasTopLevelFunction(file)) return false;
        const all: Pinned<Vec<StmtId>> = new Vec<u32>();
        for (const stmt of body(file).each(Stmt)) all.push(stmt.id);
        return hasUseStrict(file, all.all());
      }
      case ScopeKind.Function:
        if (block.kind === BlockKind.File) {
          const all: Pinned<Vec<StmtId>> = new Vec<u32>();
          for (const stmt of body(file).each(Stmt)) all.push(stmt.id);
          return hasUseStrict(file, all.all());
        }
        if (block.kind === BlockKind.Fn) {
          const f = block.value;
          const fnBody = f < file.hir.fns.length ? file.hir.fns[f].body : null;
          if (fnBody !== null && fnBody.kind === FnBodyKind.Block) {
            const statements = fnBody.value;
            const [from, to]: [usize, usize] = statements.range();
            const ids: Lasting<u32[]> = from <= to && to <= file.hir.ids.length ? subarray(file.hir.ids, from, to) : [];
            return hasUseStrict(file, mappedList<u32, u32>(ids, item => item).all());
          }
          return false;
        }
        break;
    }
    return false;
  }

  /** ESLint's `reference.from` for the text at `pos`. */
  scopeAt(this: Pinned<ScopeTree>, pos: u32): u32 {
    const after = partitionPoint(this.changes.room, 0, this.changes.length, it => it.pos <= pos);
    const at = wrappingSub(after, 1);
    return at < this.changes.length ? this.changes.room[at].from : 0;
  }

  getRegions(this: Pinned<ScopeTree>): Lasting<Region[]> {
    if (this.regions === null) {
      const all = this.scopes.all();
      const zones = this.zones.all();
      const vec = pinned(new Vec<u32>());
      for (const item of all) vec.push(item.start);
      for (const zone of zones) vec.push(zone.start);
      const order: Pinned<Vec<u64>> = inWalkOrder(vec.all(), at => {
        if (at < this.scopes.length) {
          const it = this.scopes.room[at];
          return [it.end, rankOf(it.kind, it.block)];
        }
        const at2 = at - this.scopes.length;
        return at2 < this.zones.length ? [this.zones.room[at2].end, 2] : [0, 2];
      });
      const regions = pinned(scrapOfRegion().roomy(order.length));
      const stack = pinned(new Vec<u32>());
      for (const key of order.all()) {
        const index = int(key & 0xffffffffn);
        let start: u32;
        let end: u32;
        let get: u32;
        if (index < this.scopes.length) {
          const it = this.scopes.room[index];
          start = it.start;
          end = it.end;
          get = index;
        } else {
          const it = this.zones.room[index - this.scopes.length];
          start = it.start;
          end = it.end;
          get = it.scope;
        }
        while (stack.length > 0 && regions.room[stack.room[stack.length - 1]].end <= start) if (stack.length > 0) stack.pop();
        const region = regions.length;
        const enclosingRegion = stack.length > 0 ? stack.room[stack.length - 1] : null;
        regions.push(
          new Region(
            start,
            enclosingRegion !== null ? Math.min(end, regions.room[enclosingRegion].end) : end,
            /* parent */ enclosingRegion ?? region,
            get,
          ),
        );
        stack.push(region);
      }
      this.regions = regions;
    }
    return this.regions.all();
  }

  /** True if `pos` is in one of `zones`. */
  isInZone(this: Pinned<ScopeTree>, pos: u32): boolean {
    if (this.zoneEnds === null) {
      const all = this.zones.all();
      const ends = mappedList<Zone, [u32, u32]>(all, item => [item.start, item.end]);
      sortPart(ends.room, 0, ends.length, (x, y) => {
        const x2 = x[0];
        const x3 = y[0];
        const x4 = x[1];
        const x5 = y[1];
        return orderOf(x2, x3) || orderOf(x4, x5);
      });
      let last: u32 = 0;
      const endsAll = ends.all();
      for (let i = 0; i < endsAll.length; i++) {
        last = Math.max(last, endsAll[i][1]);
        endsAll[i] = [endsAll[i][0], last];
      }
      this.zoneEnds = ends;
    }
    const ends = this.zoneEnds;
    const after = partitionPoint(ends.room, 0, ends.length, it => it[0] <= pos);
    let x: [u32, u32] | null;
    if (after >= 1) {
      const at = after - 1;
      x = at < ends.length ? ends.room[at] : null;
    } else {
      x = null;
    }
    return x !== null && pos < x[1];
  }

  /**
   * `scopeOfNode` for a node that starts outside all `zones`, in a file without lifted parts.
   * No zone encloses it then, and without zones the regions are exactly the scopes, in the same
   * order, each with the enclosing one as its `parent`.
   */
  scopeOfNodeOutsideZones(this: Pinned<ScopeTree>, start: u32, end: u32, block: Block | null): u32 {
    const after = partitionPoint(this.scopes.room, 0, this.scopes.length, it => it.start <= start);
    let at: usize = Math.max(after - 1, 0);
    for (;;) {
      if (at >= this.scopes.length) break;
      const scope = this.scopes.room[at];
      const enclosesNode = Math.max(end, (start + 1) >>> 0) <= scope.end && !(scope.start === start && scope.end === end);
      if ((block !== null && equalsBlock(block, scope.block)) || enclosesNode || scope.parent === NONE) break;
      at = scope.parent;
    }
    return at >>> 0;
  }

  /**
   * ESLint's `getScope` for a node with this range. `block` is the node, if its sort of node can
   * create a scope.
   */
  scopeOfNode(this: Pinned<ScopeTree>, start: u32, end: u32, block: Block | null): u32 {
    "use inline";
    // A debug build takes the fast path wherever it's valid, and compares the results.
    if (this.regions === null && !this.hasLiftedParts && !this.isInZone(start)) {
      const scope = this.scopeOfNodeOutsideZones(start, end, block);
      return scope;
    }
    return this.scopeOfNodeByRegions(start, end, block);
  }

  scopeOfNodeByRegions(this: Pinned<ScopeTree>, start: u32, end: u32, block: Block | null): u32 {
    const regions = this.getRegions();
    const after = partitionPoint(regions, 0, regions.length, it => it.start <= start);
    let at: usize = Math.max(after - 1, 0);
    for (;;) {
      const region = regions[at];
      if (block !== null) {
        const at = region.get;
        const block2 = at < this.scopes.length ? this.scopes.room[at].block : null;
        if (block2 === null || block === null ? block2 === null && block === null : equalsBlock(block2, block)) return region.get;
      }
      // A region with the node's exact range is created by something inside the node.
      const enclosesNode = Math.max(end, (start + 1) >>> 0) <= region.end && !(region.start === start && region.end === end);
      if (enclosesNode || region.parent === at) return region.get;
      at = region.parent;
    }
  }

  /** A cursor that finds the scopes of non-decreasing positions. */
  cursor(this: Pinned<ScopeTree>): Cursor {
    return new Cursor(this.changes.all(), /* from */ 0, /* until */ 0, /* then */ null);
  }

  /** True if `inner` is `outer` or inside it. */
  contains(this: Pinned<ScopeTree>, outer: u32, inner: u32): boolean {
    "use inline";
    return outer <= inner && outer < this.scopes.length && inner <= this.scopes.room[outer].last;
  }
}

class Change implements Value {
  constructor(
    readonly pos: u32,
    /** The scope that the text from `pos` on belongs to: ESLint's `reference.from`. */
    readonly from: u32,
    readonly step: Step,
  ) {}
}

/** The effect of a `Change` on the scopes whose range contains `pos`. */
export const enum StepKind {
  /** The scope's range starts. */
  Enter,
  /** It ends. */
  Leave,
  /** A part of the scope's range starts that's evaluated in the enclosing scope. */
  Suspend,
  /** It ends. */
  Resume,
}
export type Step =
  | { readonly kind: StepKind.Enter; readonly value: u32 }
  | { readonly kind: StepKind.Leave; readonly value: u32 }
  | { readonly kind: StepKind.Suspend; readonly value: u32 }
  | { readonly kind: StepKind.Resume; readonly value: u32 };

const enum WhatKind {
  Scope,
  /** A part of a scope that's evaluated in the enclosing scope. */
  Lifted,
}
type What =
  | { readonly kind: WhatKind.Scope; readonly first: ScopeKind; readonly second: Block; readonly third: u32 }
  | { readonly kind: WhatKind.Lifted };

class Proto implements Value {
  constructor(
    readonly start: u32,
    readonly end: u32,
    /** Among equal ranges, the lower rank contains the higher. */
    readonly rank: u8,
    readonly what: What,
  ) {}

  withWhat(value: What): Proto {
    "use inline";
    return new Proto(this.start, this.end, this.rank, /* what */ value);
  }
}

function rankOf(kind: ScopeKind, block: Block): u8 {
  switch (kind) {
    case ScopeKind.Global:
      return 0;
    case ScopeKind.Module:
      return 1;
    case ScopeKind.Function:
      if (block.kind === BlockKind.File) return 1;
      break;
    case ScopeKind.With:
      return 2;
    case ScopeKind.ClassFieldInitializer:
      return 3;
    case ScopeKind.FunctionExpressionName:
      return 4;
  }
  return 5;
}

/**
 * True if the file is analyzed the way `eslint-scope` does it. Otherwise it's analyzed like
 * `@typescript-eslint/scope-manager`, which is what oxlint gives its JavaScript plugins for every
 * file.
 */
export function isJavascriptMode(file: File): boolean {
  "use inline";
  const language = file.language;
  return file.isJs && language.parser !== Parser.TypeScript && (!language.isOxlint || hasOxcScopes(file));
}

/** ESLint's `scopeManager.isGlobalReturn()`. */
function hasTopLevelFunction(file: File): boolean {
  return file.language.hasFunctionScopeAtTopLevel();
}

/** The kind of scope that a function creates. */
function kindOfFunction(file: File, f: usize): ScopeKind | null {
  if (f >= file.hir.fns.length) return null;
  switch (file.hir.fns[f].kind) {
    case FnKind.Decl:
    case FnKind.Expr:
    case FnKind.Arrow:
    case FnKind.Constructor:
      return ScopeKind.Function;
    case FnKind.Method:
    case FnKind.Getter:
    case FnKind.Setter: {
      const fnOwner = f < file.bound.fns.length ? file.bound.fns[f].owner : null;
      let holds: boolean = false;
      if (fnOwner !== null && fnOwner.kind === FnOwnerKind.Member) {
        const m = fnOwner.value;
        const memberOwner = m < file.bound.memberOwner.length ? file.bound.memberOwner[m] : null;
        if (memberOwner !== null && (memberOwner.kind === MemberOwnerKind.Interface || memberOwner.kind === MemberOwnerKind.TypeLiteral)) {
          holds = true;
        }
      }
      if (holds) return ScopeKind.FunctionType;
      return ScopeKind.Function;
    }
    case FnKind.StaticBlock:
      return ScopeKind.ClassStaticBlock;
    case FnKind.CallSignature:
    case FnKind.ConstructSignature:
    case FnKind.FunctionType:
    case FnKind.ConstructorType:
      return ScopeKind.FunctionType;
    default:
      return null;
  }
}

/**
 * True if the scope is strict for oxc, in a file that isn't a module: it's in a class or under a
 * `"use strict"`. `ScopeData.isStrict` treats every file as a module there.
 */
export function isStrictForOxc(file: File, tree: Pinned<ScopeTree>, scope: u32): boolean {
  let at: ScopeData | null = scope < tree.scopes.length ? tree.scopes.room[scope] : null;
  for (;;) {
    if (at === null) break;
    const { kind: x, block: x2 } = at;
    if (x === ScopeKind.Class) {
      return true;
    } else if (x2.kind === BlockKind.File) {
      const all: Pinned<Vec<StmtId>> = new Vec<u32>();
      for (const stmt of body(file).each(Stmt)) all.push(stmt.id);
      if (hasUseStrict(file, all.all())) return true;
    } else if (x2.kind === BlockKind.Fn) {
      const f = x2.value;
      const fnBody = f < file.hir.fns.length ? file.hir.fns[f].body : null;
      if (fnBody !== null && fnBody.kind === FnBodyKind.Block) {
        const statements = fnBody.value;
        const [from, to]: [usize, usize] = statements.range();
        const ids: Lasting<u32[]> = from <= to && to <= file.hir.ids.length ? subarray(file.hir.ids, from, to) : [];
        if (hasUseStrict(file, mappedList<u32, u32>(ids, item => item).all())) return true;
      }
    }
    const at2 = at.parent;
    at = at2 < tree.scopes.length ? tree.scopes.room[at2] : null;
  }
  return false;
}

/** True if the statements start with a `"use strict"` directive. */
function hasUseStrict(file: File, statements: Lasting<StmtId[]>): boolean {
  const hir = file.hir;
  for (const s of statements) {
    if (s >= hir.stmts.length) return false;
    const statement = hir.stmts[s];
    if (hasSyntheticNodes(file) && isInJsdoc(file, statement.start)) continue;
    const kind = statement.kind;
    if (!(kind.kind === StmtKindTag.Expr || kind.kind === StmtKindTag.Directive)) return false;
    const e = kind.kind === StmtKindTag.Expr ? kind.value : kind.kind === StmtKindTag.Directive ? kind.expr : unreachable();
    const expr = e < hir.exprs.length ? hir.exprs[e] : null;
    if (!(expr !== null && expr.kind.kind === ExprKindTag.String)) return false;
    const { pos, end } = expr;
    const rawText = pos <= end && end <= hir.text.length ? cut(hir.text, pos, end) : NOTHING;
    // A template or a parenthesized string isn't a directive.
    if (
      !(rawText.length > 0 && (rawText[0] === 34 || rawText[0] === 39)) ||
      !(
        searchBy(hir.parens, x => {
          return orderOf(x[0], e);
        }) instanceof ThrownUsize
      )
    ) {
      return false;
    }
    const to = rawText.length - 1;
    if (1 <= to && to <= rawText.length && isText(cut(rawText, 1, to), "use strict")) return true;
  }
  return false;
}

export class Cursor implements Value {
  constructor(
    /** The entries of `ScopeTree.changes` after `until`. */
    public changes: Lasting<Change[]>,
    /** `ScopeTree.scopeAt` for the positions from the last one up to `until`. */
    public from: u32,
    public until: u32,
    /** The change at `until`. */
    public then: Change | null,
  ) {}

  moved(): Cursor {
    return new Cursor(this.changes, this.from, this.until, this.then);
  }

  /** `ScopeTree.scopeAt` for `pos`, which must not be lower than in the previous call. */
  seek(this: Pinned<Cursor>, pos: u32): u32 {
    "use inline";
    return this.seekBySteps(pos, given => {});
  }

  /** Same. `take` is called with every step along the way, in order. */
  seekBySteps(this: Pinned<Cursor>, pos: u32, take: (a: Step) => void): u32 {
    "use inline";
    if (pos >= this.until) this.advanceTo(pos, take);
    return this.from;
  }

  advanceTo(this: Pinned<Cursor>, pos: u32, take: (a: Step) => void): void {
    "use noinline";
    while (pos >= this.until) {
      const change = this.then;
      if (change !== null) {
        this.from = change.from;
        take(change.step);
      }
      const left = this.changes;
      if (left.length > 0) this.changes = subarray(left, 1);
      this.then = left.length > 0 ? left[0] : null;
      const then = this.then;
      this.until = then !== null ? then.pos : 0xffffffff;
      if (this.until === 0xffffffff) break;
    }
  }
}

/** Lists all of the file's scopes, and the parts of their nodes that are outside them. */
class Collector implements Value {
  constructor(
    readonly file: File,
    readonly isJavascript: boolean,
    /** Before ES2015 only functions, `catch` and `with` create scopes. */
    readonly hasBlockScopes: boolean,
    readonly protos: Inline<Pinned<Vec<Proto>>>,
    /** `Zone.scope` is an index into `protos`. */
    readonly zones: Inline<Pinned<Vec<Zone>>>,
    readonly namespaceExports: Inline<Pinned<Vec<StmtId>>>,
    readonly unvisited: Inline<Pinned<Vec<[u32, u32]>>>,
    /** `hir::File.bodyStarts` by `FnId`. */
    readonly bodyStarts: Inline<Pinned<Vec<u32>>>,
  ) {}

  moved(): Collector {
    return new Collector(
      this.file,
      this.isJavascript,
      this.hasBlockScopes,
      this.protos.moved(),
      this.zones.moved(),
      this.namespaceExports.moved(),
      this.unvisited.moved(),
      this.bodyStarts.moved(),
    );
  }

  static run(file: File): Collector {
    "use noinline";
    const hir = file.hir;
    const isJavascript = isJavascriptMode(file);
    const all = pinned(
      new Collector(
        file,
        isJavascript,
        /* hasBlockScopes */ !isJavascript || file.language.ecmaVersion >= 2015,
        scrapOfProto().roomy(hir.fns.length * 2 + hir.classes.length + 8),
        new Vec<Zone>(),
        /* namespaceExports */ new Vec<u32>(),
        /* unvisited */ new Vec<[u32, u32]>(),
        /* bodyStarts */ scrapOfWords().filled(hir.fns.length, 0),
      ),
    );
    const bodyStarts = hir.bodyStarts;
    for (const [function_, start] of bodyStarts) if (function_ < all.bodyStarts.length) all.bodyStarts.room[function_] = start;
    all.scope(ScopeKind.Global, { kind: BlockKind.File }, 0, 0xffffffff);
    if (hasTopLevelFunction(file)) all.scope(ScopeKind.Function, { kind: BlockKind.File }, 0, 0xffffffff);
    if (file.language.scopeSourceType() === SourceType.Module && all.hasBlockScopes) {
      all.scope(ScopeKind.Module, { kind: BlockKind.File }, 0, 0xffffffff);
    }
    all.collectFromTree();
    all.removeUnvisited();
    return all.moved();
  }

  /** `TypeVisitor.TSImportType` visits the type arguments and nothing else. `PatternVisitor.TSTypeAnnotation` visits nothing. */
  removeUnvisited(this: Pinned<Collector>): void {
    const hir = this.file.hir;
    if (this.isJavascript || hasOxcScopes(this.file)) {
      this.unvisited.length = 0;
      return;
    }
    if (hir.importAttributes.length !== 0) {
      for (const type2 of hir.types) {
        const f = (ty: TypeNode): [u32, u32] | null => {
          const within = ImportAttributes.searchSpanOfType(hir, ty);
          if (within === null) return null;
          const first = hir.importAttributes.find(item => within.containsOffset(item[0])) ?? null;
          if (first === null) return null;
          const at = first[1];
          if (at < hir.exprs.length) {
            const it = hir.exprs[at];
            return [it.pos, it.end];
          }
          return null;
        };
        const f2 = f(type2);
        if (f2 === null) continue;
        this.unvisited.push(f2);
      }
    }
    if (this.unvisited.length === 0) return;
    const unvisited = this.unvisited;
    // The new index of each of `protos`.
    let retainedCount: u32 = 0;
    const all = this.protos.all();
    const newIndexes = pinned(new Vec<u32 | null>());
    newIndexes.reserve(all.length);
    for (const item of all) {
      const pos = item.start;
      const unvisitedAll = unvisited.all();
      let x: u32 | null;
      if (!unvisitedAll.some(x => pos >= x[0] && pos < x[1])) {
        retainedCount = (retainedCount + 1) >>> 0;
        x = (retainedCount - 1) >>> 0;
      } else {
        x = null;
      }
      newIndexes.push(x);
    }
    this.protos.retain(it => {
      const pos = it.start;
      return !unvisited.all().some(x => pos >= x[0] && pos < x[1]);
    });
    const list = this.zones;
    let kept = 0;
    for (let i = 0; i < list.length; i++) {
      const at = list.room[i].scope;
      const newIndex = at < newIndexes.length ? newIndexes.room[at] : null;
      list.room[i] = list.room[i].withScope(newIndex ?? list.room[i].scope);
      if (newIndex !== null) swap(list.room, kept++, i);
    }
    list.length = kept;
  }

  collectFromTree(this: Pinned<Collector>): void {
    const hir = this.file.hir;
    const end = hir.stmts.length;
    for (let item = 0; item < end; item++) this.statement(item);
    const end2 = hir.fns.length;
    for (let item = 0; item < end2; item++) this.function(item);
    const end3 = hir.classes.length;
    for (let item = 0; item < end3; item++) this.class(item);
    const end4 = hir.members.length;
    for (let item = 0; item < end4; item++) this.member(item);
    if (this.isJavascript) return;
    const counted = this.file.bound.kindCounts;
    const at = TYPES + TypeTag.Cond;
    // Few files have a type that creates a scope, and the binder has counted them.
    const counted2 = this.file.bound.kindCounts;
    const at2 = TYPES + TypeTag.Mapped;
    if (!(at < counted.length && counted[at] === 0 && at2 < counted2.length && counted2[at2] === 0)) {
      const end = hir.types.length;
      for (let item = 0; item < end; item++) this.ty(item);
    }
    for (const interface2 of hir.interfaces) this.interface(interface2);
    for (const aliase of hir.aliases) this.alias(aliase);
    for (const enum2 of hir.enums) this.enumeration(enum2);
    for (const module of hir.modules) this.module(module);
  }

  isSynthetic(this: Pinned<Collector>, pos: u32): boolean {
    "use inline";
    return hasSyntheticNodes(this.file) && isInJsdoc(this.file, pos);
  }

  scope(this: Pinned<Collector>, kind: ScopeKind, block: Block, start: u32, end: u32): void {
    this.protos.push(new Proto(start, end, rankOf(kind, block), { kind: WhatKind.Scope, first: kind, second: block, third: 0 }));
  }

  /** Adds the scope, and `[start, inside)` as a part of its node that's outside it. */
  scopeFrom(this: Pinned<Collector>, kind: ScopeKind, block: Block, start: u32, inside: u32, end: u32): void {
    if (start < inside) this.zones.push(new Zone(start, inside, this.protos.length));
    this.scope(kind, block, inside, end);
  }

  statement(this: Pinned<Collector>, i: usize): void {
    const { hir, bound } = this.file;
    if (i >= hir.stmts.length) return;
    const stmt = hir.stmts[i];
    const kind = stmt.kind;
    let isScope: boolean;
    switch (kind.kind) {
      case StmtKindTag.Block:
      case StmtKindTag.For:
      case StmtKindTag.ForIn:
      case StmtKindTag.ForOf:
      case StmtKindTag.Switch:
      case StmtKindTag.Try:
      case StmtKindTag.ExportAsNamespace:
      case StmtKindTag.With:
        isScope = true;
        break;
      default:
        isScope = false;
    }
    if (!isScope || bound.parentOfStmt(i >>> 0).kind === ParentKind.None) return;
    const block: Block = { kind: BlockKind.Stmt, value: i >>> 0 };
    const start = stmt.start;
    const end = stmt.loc.end;
    const stmtKind = stmt.kind;
    switch (stmtKind.kind) {
      case StmtKindTag.With: {
        const object = stmtKind.object;
        const after = partitionPoint(hir.parens, 0, hir.parens.length, it => it[0] <= object);
        let exprId: [ExprId, u32, u32] | null;
        if (after >= 1) {
          const at = after - 1;
          exprId = at < hir.parens.length ? hir.parens[at] : null;
        } else {
          exprId = null;
        }
        let inside: u32;
        done: {
          if (exprId !== null) {
            const [expr, , parenEnd] = exprId;
            if (expr === object) {
              inside = parenEnd;
              break done;
            }
          }
          inside = object < hir.exprs.length ? hir.exprs[object].end : start;
        }
        this.scopeFrom(ScopeKind.With, block, start, inside, end);
        return;
      }
      case StmtKindTag.Block:
        if (this.hasBlockScopes) {
          this.scope(ScopeKind.Block, block, start, end);
          return;
        }
        break;
      case StmtKindTag.For: {
        const head = stmtKind.init;
        const stmtKind2 = head < hir.stmts.length ? hir.stmts[head].kind : null;
        if (
          stmtKind2 !== null &&
          stmtKind2.kind === StmtKindTag.Var &&
          stmtKind2.value.start < hir.varDecls.length &&
          hir.varDecls[stmtKind2.value.start].kind !== VarKind.Var
        ) {
          this.scope(ScopeKind.For, block, start, end);
          return;
        }
        break;
      }
      case StmtKindTag.ForIn: {
        const head = stmtKind.left;
        const stmtKind2 = head < hir.stmts.length ? hir.stmts[head].kind : null;
        if (
          stmtKind2 !== null &&
          stmtKind2.kind === StmtKindTag.Var &&
          stmtKind2.value.start < hir.varDecls.length &&
          hir.varDecls[stmtKind2.value.start].kind !== VarKind.Var
        ) {
          this.scope(ScopeKind.For, block, start, end);
          return;
        }
        break;
      }
      case StmtKindTag.ForOf: {
        const head = stmtKind.left;
        const stmtKind2 = head < hir.stmts.length ? hir.stmts[head].kind : null;
        if (
          stmtKind2 !== null &&
          stmtKind2.kind === StmtKindTag.Var &&
          stmtKind2.value.start < hir.varDecls.length &&
          hir.varDecls[stmtKind2.value.start].kind !== VarKind.Var
        ) {
          this.scope(ScopeKind.For, block, start, end);
          return;
        }
        break;
      }
      case StmtKindTag.Switch: {
        const expr = stmtKind.expr;
        if (this.hasBlockScopes) {
          const inside = expr < hir.exprs.length ? hir.exprs[expr].end : start;
          this.scopeFrom(ScopeKind.Switch, block, start, inside, end);
          return;
        }
        break;
      }
      case StmtKindTag.Try: {
        const { block: tried, param, handler } = stmtKind;
        if (tried < hir.stmts.length && handler < hir.stmts.length) {
          const tried2 = hir.stmts[tried];
          const handler2 = hir.stmts[handler];
          this.scope(ScopeKind.Catch, block, tried2.loc.end, handler2.loc.end);
        }
        if (param < hir.varDecls.length) {
          const at = hir.varDecls[param].ty;
          const ty = at < hir.types.length ? hir.types[at] : null;
          if (ty !== null) {
            const x: [u32, u32] | null = [ty.pos, ty.end];
            if (x !== null) this.unvisited.push(x);
          }
        }
        return;
      }
      case StmtKindTag.ExportAsNamespace:
        this.namespaceExports.push(i >>> 0);
        return;
    }
  }

  function(this: Pinned<Collector>, i: usize): void {
    const file = this.file;
    const { hir, bound } = file;
    const func = i < hir.fns.length ? hir.fns[i] : null;
    const kind = kindOfFunction(file, i);
    if (!(func !== null && kind !== null)) return;
    if (this.isSynthetic(func.start) || (this.isJavascript && kind === ScopeKind.FunctionType)) return;
    const fnOwner = i < bound.fns.length ? bound.fns[i].owner : null;
    let range: [u32, u32] | null;
    if (fnOwner !== null && fnOwner.kind === FnOwnerKind.Expr) {
      const e = fnOwner.value;
      if (e < hir.exprs.length) {
        const e2 = hir.exprs[e];
        range = [e2.pos, e2.end];
      } else {
        range = null;
      }
    } else if (fnOwner !== null && fnOwner.kind === FnOwnerKind.Stmt) {
      const s = fnOwner.value;
      if (s < hir.stmts.length) {
        const s2 = hir.stmts[s];
        range = [s2.start, s2.loc.end];
      } else {
        range = null;
      }
    } else if (fnOwner !== null && fnOwner.kind === FnOwnerKind.Member) {
      const m = fnOwner.value;
      if (m < hir.members.length) {
        const m2 = hir.members[m];
        range = [m2.start, m2.loc.end];
      } else {
        range = null;
      }
    } else if (fnOwner !== null && fnOwner.kind === FnOwnerKind.Type) {
      const t = fnOwner.value;
      if (t < hir.types.length) {
        const t2 = hir.types[t];
        range = [t2.pos, t2.end];
      } else {
        range = null;
      }
    } else {
      range = null;
    }
    if (range === null) return;
    const [wholeStart, end] = range;
    const block: Block = { kind: BlockKind.Fn, value: i >>> 0 };
    // After the name.
    const at = func.typeParams.start;
    let fromParams: u32;
    done: {
      if (at < hir.typeParams.length) {
        const first = hir.typeParams[at];
        if (!func.typeParams.isEmpty() && !this.isSynthetic(first.start)) {
          // Not a `@template` tag's.
          fromParams = first.start;
          break done;
        }
      }
      fromParams = func.anchor;
    }
    const funcKind = func.kind;
    matched: {
      switch (funcKind) {
        case FnKind.StaticBlock:
        case FnKind.Arrow:
        case FnKind.CallSignature:
        case FnKind.ConstructSignature:
        case FnKind.FunctionType:
        case FnKind.ConstructorType:
          this.scope(kind, block, wholeStart, end);
          break matched;
        case FnKind.Expr:
          if (atomIsSome(func.name)) {
            this.scope(ScopeKind.FunctionExpressionName, block, wholeStart, end);
            this.scope(kind, block, fromParams, end);
            break matched;
          }
          break;
      }
      if (kind === ScopeKind.FunctionType) {
        // A method signature's block is the member.
        this.scopeFrom(kind, block, wholeStart, fromParams, end);
        break matched;
      }
      this.scope(kind, block, fromParams, end);
    }
    if (kind !== ScopeKind.Function) return;
    const body = func.body;
    let bodyStart: u32;
    switch (body.kind) {
      case FnBodyKind.None:
        bodyStart = 0;
        break;
      case FnBodyKind.Expr: {
        const e = body.value;
        bodyStart = e < hir.exprs.length ? hir.exprs[e].pos : 0;
        break;
      }
      case FnBodyKind.Block: {
        const start = this.bodyStarts.room[i];
        if (start === 0) bodyStart = func.anchor;
        else bodyStart = start;
        break;
      }
    }
    const last = this.protos.length - 1;
    const x = this.protos.length > 0 ? this.protos.room[last] : null;
    if (x !== null && x.what.kind === WhatKind.Scope) {
      let slot: u32 = x.what.third;
      slot = bodyStart;
      this.protos.room[last] = this.protos.room[last].withWhat(withThirdOfWhat(this.protos.room[last].what, slot));
    }
    // A method's parameter decorators are evaluated in the class's scope.
    if (hir.modifiersOfParams.length !== 0) {
      const fnOwner = i < bound.fns.length ? bound.fns[i].owner : null;
      if (fnOwner !== null && fnOwner.kind === FnOwnerKind.Member && func.body.kind !== FnBodyKind.None) {
        const from = func.params.start;
        const end = (func.params.start + func.params.len) >>> 0;
        for (let i2 = from; i2 < end; i2++) {
          const p = paramIdFrom(i2);
          const modifiers = p < hir.modifiersOfParams.length ? hir.modifiersOfParams[p] : HirSpan.default();
          const [from2, to]: [usize, usize] = modifiers.range();
          const all: Lasting<Modifier[]> = from2 <= to && to <= hir.modifiers.length ? subarray(hir.modifiers, from2, to) : [];
          let best: u32 | null = null;
          let top: u32 | null = null;
          for (const item of all) {
            const kind = item.kind;
            const x = kind.kind === ModifierKindTag.Decorator ? (kind.value < hir.exprs.length ? hir.exprs[kind.value].end : null) : null;
            if (x === null) continue;
            if (top === null || orderOf(x, top) >= 0) {
              best = x;
              top = x;
            }
          }
          if (best !== null && p < hir.params.length) {
            const param = hir.params[p];
            this.protos.push(new Proto(/* start */ param.pos, best, /* rank */ 5, { kind: WhatKind.Lifted }));
          }
        }
      }
    }
  }

  class(this: Pinned<Collector>, i: usize): void {
    const { hir, bound } = this.file;
    if (i >= hir.classes.length) return;
    const class_ = hir.classes[i];
    const classOwner = i < bound.classOwner.length ? bound.classOwner[i] : null;
    const end =
      classOwner !== null && classOwner.kind === ClassOwnerKind.Expr
        ? classOwner.value < hir.exprs.length
          ? hir.exprs[classOwner.value].end
          : null
        : classOwner !== null && classOwner.kind === ClassOwnerKind.Stmt
          ? classOwner.value < hir.stmts.length
            ? hir.stmts[classOwner.value].loc.end
            : null
          : null;
    const isReached = i < bound.classScope.length && scopeIdIsSome(bound.classScope[i]);
    if (!(end !== null && isReached)) return;
    // After the name, or else after the modifiers.
    const some = atomIsSome(class_.name);
    let inside: u32;
    if (some) {
      inside = (class_.namePos + 1) >>> 0;
    } else {
      const [from, to]: [usize, usize] = class_.modifiers.range();
      const modifiers: Lasting<Modifier[]> = from <= to && to <= hir.modifiers.length ? subarray(hir.modifiers, from, to) : [];
      let best: u32 | null = null;
      let top: u32 | null = null;
      for (const modifier of modifiers) {
        const kind = modifier.kind;
        const x =
          kind.kind === ModifierKindTag.Decorator
            ? kind.value < hir.exprs.length
              ? hir.exprs[kind.value].end
              : modifier.pos
            : (modifier.pos + 1) >>> 0;
        if (top === null || orderOf(x, top) >= 0) {
          best = x;
          top = x;
        }
      }
      inside = Math.max(best ?? class_.start, class_.start);
    }
    const block: Block = { kind: BlockKind.Class, value: i >>> 0 };
    this.scopeFrom(ScopeKind.Class, block, class_.start, inside, end);
  }

  /** A class field's initializer. */
  member(this: Pinned<Collector>, i: usize): void {
    const { hir, bound } = this.file;
    if (i < hir.members.length) {
      const member = hir.members[i];
      if (exprIdIsSome(member.init) && member.kind === MemberKind.Property) {
        const memberOwner = i < bound.memberOwner.length ? bound.memberOwner[i] : null;
        if (memberOwner !== null && memberOwner.kind === MemberOwnerKind.Class) {
          const at = member.init;
          if (at < hir.exprs.length) {
            const init = hir.exprs[at];
            // The HIR positions a class expression after its decorators.
            const kind = init.kind;
            const start =
              kind.kind === ExprKindTag.Class
                ? kind.value < hir.classes.length
                  ? Math.min(hir.classes[kind.value].start, init.pos)
                  : init.pos
                : init.pos;
            this.scope(ScopeKind.ClassFieldInitializer, { kind: BlockKind.Expr, value: member.init }, start, init.end);
          }
        }
      }
    }
  }

  ty(this: Pinned<Collector>, i: usize): void {
    const { hir, bound } = this.file;
    if (i >= hir.types.length) return;
    const ty = hir.types[i];
    const kind = ty.kind;
    if (
      !(kind.kind === TypeNodeKindTag.Cond || kind.kind === TypeNodeKindTag.Mapped) ||
      i >= bound.typeScope.length ||
      scopeIdIsNone(bound.typeScope[i]) ||
      this.isSynthetic(ty.pos)
    )
      return;
    const block: Block = { kind: BlockKind.Type, value: i >>> 0 };
    const tyKind = ty.kind;
    if (tyKind.kind === TypeNodeKindTag.Cond) {
      const yes = tyKind.yes;
      const insideEnd = Math.min(yes < hir.types.length ? hir.types[yes].end : ty.end, ty.end);
      this.zones.push(new Zone(insideEnd, ty.end, this.protos.length));
      this.scope(ScopeKind.ConditionalType, block, ty.pos, insideEnd);
      return;
    }
    this.scope(ScopeKind.MappedType, block, ty.pos, ty.end);
  }

  declaration(this: Pinned<Collector>, kind: ScopeKind, s: StmtId, namePos: u32): void {
    if (s < this.file.hir.stmts.length) {
      const stmt = this.file.hir.stmts[s];
      if (this.file.bound.parentOfStmt(s).kind !== ParentKind.None && !this.isSynthetic(namePos)) {
        this.scopeFrom(kind, { kind: BlockKind.Stmt, value: s }, stmt.start, (namePos + 1) >>> 0, stmt.loc.end);
      }
    }
  }

  interface(this: Pinned<Collector>, it: Interface | null): void {
    "use inline";
    if (it !== null && !it.typeParams.isEmpty()) this.declaration(ScopeKind.Type, it.stmt, it.namePos);
  }

  alias(this: Pinned<Collector>, it: Alias | null): void {
    "use inline";
    if (it !== null && !it.typeParams.isEmpty()) this.declaration(ScopeKind.Type, it.stmt, it.namePos);
  }

  enumeration(this: Pinned<Collector>, it: Enum | null): void {
    "use inline";
    if (it !== null) this.declaration(ScopeKind.TsEnum, it.stmt, it.namePos);
  }

  module(this: Pinned<Collector>, it: Module | null): void {
    if (it === null) return;
    // `namespace A.B.C { }` is one declaration, which the HIR stores as three.
    if (hasOxcScopes(this.file)) {
      this.declaration(ScopeKind.TsModule, it.stmt, it.namePos);
      return;
    }
    if (!isAfterDot(this.file, it)) this.declaration(ScopeKind.TsModule, it.stmt, lastNamePos(this.file, it));
  }
}

/** True if `module` is the `B` in `namespace A.B`. */
export function isAfterDot(file: File, module: Module): boolean {
  const at = module.stmt;
  return at < file.hir.stmts.length && file.hir.stmts[at].start === module.namePos && module.name.kind === ModuleNameKind.Ident;
}

/** Given the `A` in `namespace A.B`, returns the `B`. */
export function afterDot(file: File, module: Module): Module | null {
  if (module.body.len !== 1) return null;
  const at = module.body.start;
  if (at >= file.hir.ids.length) return null;
  const fileAt = file.hir.ids[at];
  if (fileAt >= file.hir.stmts.length) return null;
  const only = file.hir.stmts[fileAt];
  const kind = only.kind;
  if (kind.kind === StmtKindTag.Module) {
    const inner = kind.value;
    return inner < file.hir.modules.length && isAfterDot(file, file.hir.modules[inner]) ? file.hir.modules[inner] : null;
  }
  return null;
}

function lastNamePos(file: File, module: Module): u32 {
  "use inline";
  for (;;) {
    const inner = afterDot(file, module);
    if (inner === null) break;
    module = inner;
  }
  return module.namePos;
}
