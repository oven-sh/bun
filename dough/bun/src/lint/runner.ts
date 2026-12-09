"use on demand";
"use among threads";
import type { Json } from "../sema/json.ts";
import { Buf } from "../../rust/buf.ts";
import type { Bytes } from "../../rust/bytes.ts";
import { orderOf } from "../../rust/core.ts";
import { divCeil } from "../../rust/integers.ts";
import { anyFrom, at4, at5, both, with4, with5 } from "../../rust/lists.ts";
import { type Aim, ToPlace, aimed } from "../../rust/pointers.ts";
import { Records } from "../../rust/records.ts";
import { scrapOfLongs, scrapOfWords } from "../../rust/scraps.ts";
import { Vec, filled, isSameList, mappedList, pinned, roomy, sortPart, vecCopied, vecOf } from "../../rust/vec.ts";
import { Wide } from "../../rust/wide.ts";
import { bitOf, ch, copyOver, ctz64, int, subarray, u64, wrapU64 } from "dough";
import {
  Class,
  EnumMember as AstDeclEnumMember,
  ExportSpec as AstDeclExportSpec,
  ExprExpr as AstExprExpr,
  Func,
  ImportSpec as AstDeclImportSpec,
  Member,
  NUMBERS,
  NodeKind,
  Param,
  Prop,
  RULE_BITS_EMPTY,
  Severity,
  TypeParam,
  nodeFile,
  nodeSpan,
  ruleBitsInsert,
  rulesLISTENS,
  rulesLISTENSTOKINDS,
  useEslintScopes,
} from "../ahead.ts";
import { containsChar } from "../bun-core/string/immutable.ts";
import { OfU32 } from "../common/manuals.ts";
import { filled256U32, filled3U64 } from "../common/members.ts";
import { Room1U64 } from "../common/records.ts";
import { type Bound, type Hir, type Lazy, hasSyntheticNodes, name as astName, unwrapJsdocCasts } from "./ast/index.ts";
import { PAT_TAG_ALL, Pat as AstPatPat, PatElem, PatProp, PatTag, patTagOf } from "./ast/pat.ts";
import {
  NOT_IN_TREE,
  exprInTree,
  exprTagsInTreeAs,
  patInTree,
  patTagsInTree,
  stmtTagsInTree,
  typeInTree,
  typeTagsInTree,
} from "./ast/reach.ts";
import { Case, STMT_TAG_ALL, Stmt as StmtStmt, type StmtTag, VarDecl, stmtTagOf } from "./ast/stmt.ts";
import { TYPE_TAG_ALL, TupleElem, TypeNode as AstTyTypeNode, type TypeTag, typeTagOf } from "./ast/ty.ts";
import type { Node } from "./ast/walk.ts";
import type { Diagnostic, Sink } from "./context.ts";
import type { FormatsFormatter, Reason } from "./formats.ts";
import type { LanguageOptions } from "./language.ts";
import type { Parsed } from "./languages.ts";
import type { InferredGlobals, ProgramGlobals } from "./linter/globals/inferred.ts";
import type { RawLiteral } from "./literal.ts";
import { copied24U64, copied3U64, filled12U32 } from "./members.ts";
import type { Modules } from "./modules.ts";
import {
  type Meta,
  NAME_CLASSES,
  NODE_TAGS_CASE,
  NODE_TAGS_CLASS,
  NODE_TAGS_COUNT,
  NODE_TAGS_ENUM_MEMBER,
  NODE_TAGS_EXPORT_SPEC,
  NODE_TAGS_FILE,
  NODE_TAGS_FUNC,
  NODE_TAGS_IMPORT_SPEC,
  NODE_TAGS_MEMBER,
  NODE_TAGS_PARAM,
  NODE_TAGS_PAT,
  NODE_TAGS_PAT_ELEM,
  NODE_TAGS_PAT_PROP,
  NODE_TAGS_PROP,
  NODE_TAGS_TUPLE_ELEM,
  NODE_TAGS_TYPE_PARAM,
  NODE_TAGS_VAR_DECL,
  ON_ALWAYS,
  ON_CASES,
  ON_CLASSES,
  ON_ENUM_MEMBERS,
  ON_EXPORT_SPECS,
  ON_FUNCS,
  ON_IMPORT_SPECS,
  ON_KINDS,
  ON_MEMBERS,
  ON_NUMBER_LITERALS,
  ON_OPTIONAL_CHAINS,
  ON_PARAMS,
  ON_PROPS,
  ON_ROWS,
  ON_SORTS,
  ON_STRING_LITERALS,
  ON_SYMBOLS,
  ON_TYPE_PARAMS,
  ON_VAR_DECLS,
  type On,
  When,
  nameClass,
  nodeTagsBitor,
  nodeTagsFirstIndex,
  nodeTagsFromHirExprTag,
  nodeTagsFromStmtStmtTag,
  nodeTagsFromTyTypeTag,
  nodeTagsIntersects,
  nodeTagsIsEmpty,
} from "./rule.ts";
import { type LineBreaks, NearbyLine, mentionsBit } from "./source.ts";
import { Span } from "./span.ts";
import type { Checker } from "./types/index.ts";
import { ChunkByMut } from "../model/core/slice/iter.ts";
import { EntryKind, HashMap } from "../model/std/collections/hash/map.ts";
import type { Intern, OwnTexts, SemaAtom } from "../sema/atom.ts";
import {
  ClassOwnerKind,
  EXPRESSION_LOOP_HEADS,
  FnOwnerKind,
  MemberOwnerKind,
  PATS,
  PATS_WITHOUT_PARENT,
  STMTS,
  TYPES,
  equalsClassOwner,
  scopeIdIsSome,
} from "../sema/bind/index.ts";
import {
  Chain,
  EXPR_ID_NONE,
  EXPR_TAG_COUNT,
  type Expr as SemaHirExpr,
  ExprKindTag,
  ExprTag,
  FN_ID_NONE,
  type FileKind,
  type IdList,
  STMT_ID_NONE,
  type Stmt as SemaHirStmt,
  type StmtId,
} from "../sema/hir.ts";

const RANK_TABLE: Inline<Bytes, 19> = new Uint8Array([0, 15, 1, 14, 18, 7, 8, 17, 6, 12, 16, 3, 4, 5, 2, 9, 10, 11, 13]);

function filled193U32(x: u32): Lasting<u32[]> {
  "use inline";
  return pinned(new Room193U32(new Array<u32>(193).fill(x))).all;
}

function filled1U64(x: u64): Lasting<u64[]> {
  "use inline";
  return pinned(new Room1U64(new Array<u64>(1).fill(x))).all;
}

function filled257U32(x: u32): Lasting<u32[]> {
  "use inline";
  return pinned(new Room257U32(new Array<u32>(257).fill(x))).all;
}

function filled27U32(x: u32): Lasting<u32[]> {
  "use inline";
  return pinned(new Room27U32(new Array<u32>(27).fill(x))).all;
}

function filled28U32(x: u32): Lasting<u32[]> {
  "use inline";
  return pinned(new Room28U32(new Array<u32>(28).fill(x))).all;
}

function filled32U32(x: u32): Lasting<u32[]> {
  "use inline";
  return pinned(new Room32U32(new Array<u32>(32).fill(x))).all;
}

function filled77U32(x: u32): Lasting<u32[]> {
  "use inline";
  return pinned(new Room77U32(new Array<u32>(77).fill(x))).all;
}

/** Indices into one HIR vector, grouped by node kind. `ENDS` is the number of kinds plus one. */
class Grouped<ENDS_ extends number> implements Value {
  constructor(
    readonly ids: Inline<Pinned<Vec<u32>>>,
    /** The start of each kind in `ids`, plus the end of the last. */
    readonly starts: Inline<Lasting<u32[]>, ENDS_>,
    /** One bit per kind that has a node, if there are at most 64 kinds. */
    readonly present: u64,
  ) {}

  moved(): Grouped<ENDS_> {
    return new Grouped<ENDS_>(this.ids.moved(), this.starts.slice(), this.present);
  }

  /** `tags` writes the kind of each node in a HIR vector, or `NOT_IN_TREE` to skip it. */
  static new(tags: (a: Pinned<Buf>) => void): Grouped<28> {
    "use inline";
    const kinds = pinned(new Buf());
    tags(kinds);
    return Grouped.fromKinds([0, kinds.length >>> 0], kinds.bytes());
  }

  /** `tags` writes the kind of each node in a HIR vector, or `NOT_IN_TREE` to skip it. */
  static new32(tags: (a: Pinned<Buf>) => void): Grouped<32> {
    "use inline";
    const kinds = pinned(new Buf());
    tags(kinds);
    return Grouped.fromKinds32([0, kinds.length >>> 0], kinds.bytes());
  }

  /** `kindOf(id)` returns the kind of node `id`, which is one of `all`, or `null` to skip it. */
  static fromIds(all: Lasting<u32[]>, kindOf2: (a: u32) => usize | null): Grouped<12> {
    if (all.length === 0) return Grouped.empty();
    const kinds = pinned(new Buf());
    kinds.reserve(all.length);
    for (const item of all) {
      const kind = kindOf2(item);
      kinds.push(kind !== null ? kind & 255 : NOT_IN_TREE);
    }
    const counts = filled12U32(0);
    const counts2 = filled257U32(0);
    for (const kind of kinds.bytes()) {
      const at = kind + 1;
      counts2[at] = (counts2[at] + 1) >>> 0;
    }
    copyOver(counts, 0, subarray(counts2, 0, 12));
    return Grouped.fromCountedKindsLasting(all, kinds.bytes(), counts, 12);
  }

  /** `kindOf(id)` returns the kind of node `id`, which is one of `all`, or `null` to skip it. */
  static fromIds27(all: Lasting<u32[]>, kindOf2: (a: u32) => usize | null): Grouped<27> {
    if (all.length === 0) return Grouped.empty27();
    const kinds = pinned(new Buf());
    kinds.reserve(all.length);
    for (const item of all) {
      const kind = kindOf2(item);
      kinds.push(kind !== null ? kind & 255 : NOT_IN_TREE);
    }
    const counts = filled27U32(0);
    const counts2 = filled257U32(0);
    for (const kind of kinds.bytes()) {
      const at = kind + 1;
      counts2[at] = (counts2[at] + 1) >>> 0;
    }
    copyOver(counts, 0, subarray(counts2, 0, 27));
    return Grouped.fromCountedKindsLasting(all, kinds.bytes(), counts, 27);
  }

  /** `kinds` has the kind of each of `all`, or `NOT_IN_TREE` to skip it. */
  static fromKinds(all: [u32, u32], kinds: Bytes): Grouped<28> {
    const counts = filled28U32(0);
    const counts2 = filled257U32(0);
    for (const kind of kinds) {
      const at = kind + 1;
      counts2[at] = (counts2[at] + 1) >>> 0;
    }
    copyOver(counts, 0, subarray(counts2, 0, 28));
    return Grouped.fromCountedKinds(all, kinds, counts, 28);
  }

  /** `kinds` has the kind of each of `all`, or `NOT_IN_TREE` to skip it. */
  static fromKinds32(all: [u32, u32], kinds: Bytes): Grouped<32> {
    const counts = filled32U32(0);
    const counts2 = filled257U32(0);
    for (const kind of kinds) {
      const at = kind + 1;
      counts2[at] = (counts2[at] + 1) >>> 0;
    }
    copyOver(counts, 0, subarray(counts2, 0, 32));
    return Grouped.fromCountedKinds(all, kinds, counts, 32);
  }

  /** `counts` has, at `kind + 1`, how many of `kinds` are `kind`. */
  static fromCountedKindsLasting<ENDS_ extends Exact<number>>(
    all: Lasting<u32[]>,
    kinds: Bytes,
    counts: Lasting<u32[]>,
    ends: ENDS_,
  ): Grouped<ENDS_> {
    const starts: Lasting<u32[]> = counts.slice();
    const present = groupedPresent(counts, ends);
    const end = ends - 1;
    for (let kind = 0; kind < end; kind++) {
      const at = kind + 1;
      starts[at] = (starts[at] + starts[kind]) >>> 0;
    }
    // Where the next node of each kind goes. Skipped nodes have no slot.
    const next = filled256U32(0xffffffff);
    copyOver(next, 0, subarray(starts, 0, ends - 1));
    const ids = pinned(scrapOfWords().filled(starts[ends - 1], 0));
    const count = Math.min(all.length, kinds.length);
    for (let i = 0; i < count; i++) {
      const id = all[i];
      const kind = kinds[i];
      const at = next[kind];
      if (at < ids.length) {
        ids.room[at] = id;
        next[kind] = (next[kind] + 1) >>> 0;
      }
    }
    return new Grouped<ENDS_>(ids.moved(), starts.slice(), present);
  }

  /** `counts` has, at `kind + 1`, how many of `kinds` are `kind`. */
  static fromCountedKinds_3<ENDS_ extends Exact<number>>(
    all: [u32, u32],
    kinds: Bytes,
    counts: Lasting<u32[]>,
    ends: ENDS_,
  ): Grouped<ENDS_> {
    const starts: Lasting<u32[]> = counts.slice();
    const present = groupedPresent(counts, ends);
    const end = ends - 1;
    for (let kind = 0; kind < end; kind++) {
      const at = kind + 1;
      starts[at] = (starts[at] + starts[kind]) >>> 0;
    }
    // Where the next node of each kind goes. Skipped nodes have no slot.
    const next = filled256U32(0xffffffff);
    copyOver(next, 0, subarray(starts, 0, ends - 1));
    const ids = pinned(scrapOfWords().filled(starts[ends - 1], 0));
    const from = all[0];
    const count = kinds.length;
    for (let i = 0; i < count; i++) {
      const id = from + i;
      const kind = kinds[i];
      const at = next[kind];
      if (at < ids.length) {
        ids.room[at] = id;
        next[kind] = (next[kind] + 1) >>> 0;
      }
    }
    return new Grouped<ENDS_>(ids.moved(), starts.slice(), present);
  }

  /** `counts` has, at `kind + 1`, how many of `kinds` are `kind`. */
  static fromCountedKinds<ENDS_ extends Exact<number>>(all: [u32, u32], kinds: Bytes, counts: Lasting<u32[]>, ends: ENDS_): Grouped<ENDS_> {
    const starts: Lasting<u32[]> = counts.slice();
    const present = groupedPresent(counts, ends);
    const end = ends - 1;
    for (let kind = 0; kind < end; kind++) {
      const at = kind + 1;
      starts[at] = (starts[at] + starts[kind]) >>> 0;
    }
    // Where the next node of each kind goes. Skipped nodes have no slot.
    const next = filled256U32(0xffffffff);
    copyOver(next, 0, subarray(starts, 0, ends - 1));
    const ids = pinned(scrapOfWords().filled(starts[ends - 1], 0));
    const [from, allEnd] = all;
    const count = Math.min(Math.max(allEnd - from, 0), kinds.length);
    for (let i = 0; i < count; i++) {
      const id = from + i;
      const kind = kinds[i];
      const at = next[kind];
      if (at < ids.length) {
        ids.room[at] = id;
        next[kind] = (next[kind] + 1) >>> 0;
      }
    }
    return new Grouped<ENDS_>(ids.moved(), starts.slice(), present);
  }

  static empty(): Grouped<12> {
    "use inline";
    return new Grouped<12>(new Vec<u32>(), new Array<u32>(12).fill(0), 0n);
  }

  static empty27(): Grouped<27> {
    "use inline";
    return new Grouped<27>(new Vec<u32>(), new Array<u32>(27).fill(0), 0n);
  }

  static empty28(): Grouped<28> {
    "use inline";
    return new Grouped<28>(new Vec<u32>(), new Array<u32>(28).fill(0), 0n);
  }

  of(this: Pinned<Grouped<ENDS_>>, kind: usize): Lasting<u32[]> {
    "use inline";
    return subarray(this.ids.room, this.starts[kind], this.starts[kind + 1]);
  }
}

/** Indices into one HIR vector, grouped by node kind. `ENDS` is the number of kinds plus one. */
class Grouped5 implements Value {
  constructor(
    readonly ids: Pinned<Vec<u32>>,
    /** The start of each kind in `ids`, plus the end of the last. */
    readonly starts: [u32, u32, u32, u32, u32],
    /** One bit per kind that has a node, if there are at most 64 kinds. */
    readonly present: u64,
  ) {}

  /** `tags` writes the kind of each node in a HIR vector, or `NOT_IN_TREE` to skip it. */
  static new(tags: (a: Pinned<Buf>) => void): Grouped5 {
    "use inline";
    const kinds = pinned(new Buf());
    tags(kinds);
    return Grouped5.fromKinds([0, kinds.length >>> 0], kinds.bytes());
  }

  /** `kinds` has the kind of each of `all`, or `NOT_IN_TREE` to skip it. */
  static fromKinds(all: [u32, u32], kinds: Bytes): Grouped5 {
    const counts: Lasting<u32[]> = [0, 0, 0, 0, 0];
    const counts2 = filled257U32(0);
    for (const kind of kinds) {
      const at = kind + 1;
      counts2[at] = (counts2[at] + 1) >>> 0;
    }
    copyOver(counts, 0, subarray(counts2, 0, 5));
    return Grouped5.fromCountedKinds_2(all, kinds, [counts[0], counts[1], counts[2], counts[3], counts[4]]);
  }

  /** `counts` has, at `kind + 1`, how many of `kinds` are `kind`. */
  static fromCountedKinds(all: [u32, u32], kinds: Bytes, counts: [u32, u32, u32, u32, u32]): Grouped5 {
    const present = groupedPresent_5(counts);
    let starts = counts;
    const end = 5 - 1;
    for (let kind = 0; kind < end; kind++) {
      const at = kind + 1;
      starts = with5(starts, at, (at5(starts, at) + at5(starts, kind)) >>> 0);
    }
    // Where the next node of each kind goes. Skipped nodes have no slot.
    const next = filled256U32(0xffffffff);
    const all2: Lasting<u32[]> = [starts[0], starts[1], starts[2], starts[3], starts[4]];
    const to = 5 - 1;
    copyOver(next, 0, subarray(all2, 0, to));
    const ids = pinned(scrapOfWords().filled(at5(starts, 5 - 1), 0));
    const from = all[0];
    const count = kinds.length;
    for (let i = 0; i < count; i++) {
      const id = from + i;
      const kind = kinds[i];
      const at = next[kind];
      if (at < ids.length) {
        ids.room[at] = id;
        next[kind] = (next[kind] + 1) >>> 0;
      }
    }
    return new Grouped5(ids, starts, present);
  }

  /** `counts` has, at `kind + 1`, how many of `kinds` are `kind`. */
  static fromCountedKinds_2(all: [u32, u32], kinds: Bytes, counts: [u32, u32, u32, u32, u32]): Grouped5 {
    const present = groupedPresent_5(counts);
    let starts = counts;
    const end = 5 - 1;
    for (let kind = 0; kind < end; kind++) {
      const at = kind + 1;
      starts = with5(starts, at, (at5(starts, at) + at5(starts, kind)) >>> 0);
    }
    // Where the next node of each kind goes. Skipped nodes have no slot.
    const next = filled256U32(0xffffffff);
    const all2: Lasting<u32[]> = [starts[0], starts[1], starts[2], starts[3], starts[4]];
    const to = 5 - 1;
    copyOver(next, 0, subarray(all2, 0, to));
    const ids = pinned(scrapOfWords().filled(at5(starts, 5 - 1), 0));
    const [from, allEnd] = all;
    const count = Math.min(Math.max(allEnd - from, 0), kinds.length);
    for (let i = 0; i < count; i++) {
      const id = from + i;
      const kind = kinds[i];
      const at = next[kind];
      if (at < ids.length) {
        ids.room[at] = id;
        next[kind] = (next[kind] + 1) >>> 0;
      }
    }
    return new Grouped5(ids, starts, present);
  }

  static empty(): Grouped5 {
    "use inline";
    return new Grouped5(new Vec<u32>(), [0, 0, 0, 0, 0], 0n);
  }

  of(kind: usize): Lasting<u32[]> {
    "use inline";
    return subarray(this.ids.room, at5(this.starts, kind), at5(this.starts, kind + 1));
  }
}

/** One bit per kind that has a node, if there are at most 64 kinds. `counts` is as below. */
function groupedPresent<ENDS_ extends Exact<number>>(counts: Lasting<u32[]>, ends: ENDS_): u64 {
  const to = ends - 1 <= 64 ? ends - 1 : 0;
  let sum: u64 = 0n;
  for (let item = 0; item < to; item++) sum = sum | wrapU64(u64(bitOf(counts[item + 1] !== 0)) << u64(item));
  return sum;
}

/** One bit per kind that has a node, if there are at most 64 kinds. `counts` is as below. */
function groupedPresent_5(counts: [u32, u32, u32, u32, u32]): u64 {
  const to = 5 - 1 <= 64 ? 5 - 1 : 0;
  let sum: u64 = 0n;
  for (let item = 0; item < to; item++) sum |= wrapU64(u64(bitOf(at5(counts, item + 1) !== 0)) << u64(item));
  return sum;
}

/** A file's expressions. */
class Exprs implements Value {
  constructor(
    /** Each kind is in two parts: first the expressions outside optional chains, then those that are part of one. */
    readonly grouped: Inline<Pinned<Grouped<77>>>,
    /** One bit per `ExprTag` that has an expression, and one per `ExprTag` that has one in an optional chain. */
    public present: u64,
    public chained: u64,
  ) {}

  moved(): Exprs {
    return new Exprs(this.grouped.moved(), this.present, this.chained);
  }

  static new(file: File): Exprs {
    const exprs = Exprs.fromBinder(file) ?? pinned(Exprs.fromHir(file));
    const starts = exprs.grouped.starts;
    for (let kind = 0; kind < EXPR_TAG_COUNT; kind++) {
      const first = starts[2 * kind];
      const chained = starts[2 * kind + 1];
      const end = starts[2 * kind + 2];
      exprs.present |= wrapU64(u64(bitOf(first < end)) << u64(kind));
      exprs.chained |= wrapU64(u64(bitOf(chained < end)) << u64(kind));
    }
    return exprs.moved();
  }

  /**
   * Builds the groups from the kinds that the binder recorded along the way, if it did. Those are the HIR's kinds,
   * where a template without substitutions is a string.
   */
  static fromBinder(file: File): Pinned<Exprs> | null {
    const kinds = file.bound.exprKinds;
    const counted = file.bound.exprKindCounts;
    if (!file.usesBinderExprKinds()) return null;
    const counts = filled77U32(0);
    const to = counted.length + 1;
    if (!(1 <= to && to <= 77)) return null;
    copyOver(counts, 1, counted);
    const grouped = pinned(Grouped.fromCountedKinds([0, kinds.length >>> 0], kinds, counts, 77));
    if (containsChar(file.hir.text, ch("`"))) {
      const strings = 18 as usize;
      const templates = 24 as usize;
      const all: Lasting<u32[]> = grouped.of(strings);
      const moved = pinned(new Vec<u32>());
      for (const item of all) {
        const raw: SemaHirExpr | null = item < file.hir.exprs.length ? file.hir.exprs[item] : null;
        if (!(
          raw !== null &&
          raw.pos < file.hir.text.length &&
          file.hir.text[raw.pos] === ch("`") &&
          exprInTree(file, item) === ExprTag.Template
        ))
          continue;
        moved.push(item);
      }
      if (moved.length !== 0) {
        // The strings that stay, then the kinds between the two, then the templates from both sources sorted by
        // index.
        const start = grouped.starts[strings];
        const end = grouped.starts[templates + 1];
        const all = grouped.of(strings);
        const rest = pinned(new Vec<u32>());
        for (const item of all) {
          const raw = item < file.hir.exprs.length ? file.hir.exprs[item] : null;
          if (!!(
            raw !== null &&
            raw.pos < file.hir.text.length &&
            file.hir.text[raw.pos] === ch("`") &&
            exprInTree(file, item) === ExprTag.Template
          ))
            continue;
          rest.push(item);
        }
        rest.add(subarray(grouped.ids.room, grouped.starts[strings + 1], grouped.starts[templates]));
        const allTemplates = pinned(new Vec<u32>());
        allTemplates.add(grouped.of(templates));
        allTemplates.add(moved.all());
        sortPart(allTemplates.room, 0, allTemplates.length, (x, y) => orderOf(x, y));
        rest.add(allTemplates.all());
        if (!(start <= end && end <= grouped.ids.length)) return null;
        grouped.ids.writeAt(start, rest.all());
        const starts: Lasting<u32[]> = grouped.starts;
        const from = strings + 1;
        const to = templates + 1;
        for (let i = from; i < to; i++) {
          starts[i] = (starts[i] - moved.length) >>> 0;
        }
      }
    }
    return new Exprs(grouped.moved(), 0n, 0n);
  }

  static fromHir(file: File): Exprs {
    const kinds = pinned(new Buf());
    const counts = filled77U32(0);
    exprTagsInTreeAs(file, kinds, (tag, raw) => {
      const rawKind = raw.kind;
      const chain =
        rawKind.kind === ExprKindTag.Dot || rawKind.kind === ExprKindTag.Index
          ? rawKind.chain
          : rawKind.kind === ExprKindTag.Call
            ? rawKind.value < file.hir.calls.length
              ? file.hir.calls[rawKind.value].chain
              : Chain.No
            : Chain.No;
      const kind = (((2 * tag) & 255) + bitOf(chain !== Chain.No)) & 255;
      const at = kind + 1;
      counts[at] = (counts[at] + 1) >>> 0;
      return kind;
    });
    return new Exprs(Grouped.fromCountedKinds([0, kinds.length >>> 0], kinds.bytes(), counts, 77), 0n, 0n);
  }
}

/**
 * Expression `id` from a group. None of them is a cast synthesized from a JSDoc comment, whose handle would represent
 * the operand.
 */
export function groupedExpr(file: File, id: u32): AstExprExpr {
  return new AstExprExpr(file, id);
}

/** The file being linted or formatted. */
export class File {
  readonly serial: Inline<Lasting<usize[]>, 1> = [0];

  constructor(
    readonly hir: Inline<Pinned<Hir>>,
    /** `hir.exprs`, if there are no casts to hide. Otherwise empty. */
    readonly plainExprs: Lasting<SemaHirExpr[]>,
    /** `hir.stmts`, if there are no casts to hide. Otherwise empty. */
    readonly plainStmts: Lasting<SemaHirStmt[]>,
    readonly bound: Inline<Pinned<Bound>>,
    readonly atoms: Intern,
    readonly texts: OwnTexts,
    readonly lazy: Inline<Pinned<Lazy>>,
    readonly types: Pinned<Checker> | null,
    readonly sink: Inline<Pinned<Sink>>,
    public modules: Modules | null,
    public formatter: FormatsFormatter | null,
    public handedBack: Reason | null,
    public packageModule: Bytes | null,
    public inferredFrom: InferredGlobals | null,
    public inferredGlobals: ProgramGlobals | null | undefined,
    public isLaterScript: boolean,
    /** [`File::in_language`] */
    public parsed: [Parsed, LineBreaks] | null,
    readonly language: Pinned<LanguageOptions>,
    readonly configuredLanguage: Pinned<LanguageOptions>,
    readonly body: IdList<StmtId>,
    readonly path: Bytes,
    readonly kind: FileKind,
    readonly isJs: boolean,
    readonly isFlow: boolean,
    /** True if there may be casts synthesized from JSDoc comments. */
    readonly hidesCasts: boolean,
    readonly hasParseErrors: boolean,
    readonly mayBindAParameterTwice: boolean,
    readonly rareSyntax: u32,
  ) {}

  /** True if the expression groups are built from the kinds that the binder recorded (`Bound::expr_kinds`). */
  usesBinderExprKinds(): boolean {
    "use inline";
    return this.bound.exprKinds.length === this.hir.exprs.length && !hasSyntheticNodes(this) && this.hir.importAttributes.length === 0;
  }

  exprs(): Pinned<Exprs> {
    "use inline";
    return (this.lazy.byKind.exprs ??= Exprs.new(this));
  }

  exprsOf(tag: ExprTag): Lasting<u32[]> {
    "use noinline";
    const grouped = this.exprs().grouped;
    return subarray(grouped.ids.room, grouped.starts[2 * tag], grouped.starts[2 * tag + 2]);
  }

  /** The subset of `exprs_of` that's part of an optional chain. */
  chainedExprsOf(tag: ExprTag): Lasting<u32[]> {
    "use noinline";
    return this.exprs().grouped.of(2 * tag + 1);
  }

  /**
   * The binder's counts starting at `first`, at `kind + 1` for each kind. There are `ENDS - 1` kinds. `None` if it
   * didn't count, or if the file has synthesized nodes, which are counted but aren't nodes here.
   */
  counted(first: usize): Lasting<u32[]> | null {
    const to = first + 28 - 1;
    if (!(first <= to && to <= this.bound.kindCounts.length)) return null;
    const counted = subarray(this.bound.kindCounts, first, to);
    const counts = filled28U32(0);
    if (1 > 28) return null;
    copyOver(counts, 1, counted);
    return !hasSyntheticNodes(this) ? counts.slice() : null;
  }

  /**
   * The binder's counts starting at `first`, at `kind + 1` for each kind. There are `ENDS - 1` kinds. `None` if it
   * didn't count, or if the file has synthesized nodes, which are counted but aren't nodes here.
   */
  counted32(first: usize): Lasting<u32[]> | null {
    const to = first + 32 - 1;
    if (!(first <= to && to <= this.bound.kindCounts.length)) return null;
    const counted = subarray(this.bound.kindCounts, first, to);
    const counts = filled32U32(0);
    if (1 > 32) return null;
    copyOver(counts, 1, counted);
    return !hasSyntheticNodes(this) ? counts.slice() : null;
  }

  /**
   * The binder's counts starting at `first`, at `kind + 1` for each kind. There are `ENDS - 1` kinds. `None` if it
   * didn't count, or if the file has synthesized nodes, which are counted but aren't nodes here.
   */
  counted5(first: usize): [u32, u32, u32, u32, u32] | null {
    const to = first + 5 - 1;
    if (!(first <= to && to <= this.bound.kindCounts.length)) return null;
    const counted = subarray(this.bound.kindCounts, first, to);
    const counts: Lasting<u32[]> = [0, 0, 0, 0, 0];
    if (1 > 5) return null;
    copyOver(counts, 1, counted);
    return !hasSyntheticNodes(this) ? [counts[0], counts[1], counts[2], counts[3], counts[4]] : null;
  }

  /**
   * The number of statements of each kind, if the binder counted them and all of them are nodes. That means none is
   * a `for` head that's an expression, or the `B` in `namespace A.B`.
   */
  countedStmts(): Lasting<u32[]> | null {
    const counts = this.counted32(STMTS);
    if (counts === null) return null;
    if (EXPRESSION_LOOP_HEADS >= this.bound.kindCounts.length) return null;
    const heads = this.bound.kindCounts[EXPRESSION_LOOP_HEADS];
    return heads === 0 && counts[10] < 2 ? counts.slice() : null;
  }

  /** Same for types. None may be an error with an operand that isn't a node. */
  countedTypes(): Lasting<u32[]> | null {
    "use inline";
    const counts = this.counted(TYPES);
    if (counts === null) return null;
    return counts[24] === 0 ? counts.slice() : null;
  }

  /** Same for patterns. Missing patterns aren't nodes, and every other pattern has to have a parent. */
  countedPats(): [u32, u32, u32, u32, u32] | null {
    const counted5 = this.counted5(PATS);
    if (counted5 === null) return null;
    let counts = counted5;
    counts = [counts[0], 0, counts[2], counts[3], counts[4]];
    if (PATS_WITHOUT_PARENT >= this.bound.kindCounts.length) return null;
    const orphans = this.bound.kindCounts[PATS_WITHOUT_PARENT];
    return orphans === 0 ? counts : null;
  }

  stmts(): Pinned<Grouped<32>> {
    if (this.lazy.byKind.stmts === null) {
      const counts = this.countedStmts();
      let grouped: Pinned<Grouped<32>>;
      if (counts !== null) {
        const all = this.hir.stmts;
        const buf = pinned(new Buf());
        buf.reserve(all.length);
        for (const item of all) {
          buf.push(stmtTagOf(item.kind));
        }
        const grouped2 = pinned(Grouped.fromCountedKinds_3([0, 0], buf.bytes(), counts, 32));
        grouped = grouped2;
      } else {
        grouped = Grouped.new32(kinds => {
          stmtTagsInTree(this, kinds);
        });
      }
      this.lazy.byKind.stmts = grouped;
    }
    return this.lazy.byKind.stmts;
  }

  stmtsOf(tag: StmtTag): Lasting<u32[]> {
    "use noinline";
    return this.stmts().of(tag);
  }

  typeNodes(): Pinned<Grouped<28>> {
    if (this.lazy.byKind.types === null) {
      const x = this.hir.types.length === 0;
      let types: Pinned<Grouped<28>>;
      if (x) {
        types = Grouped.empty28();
      } else {
        const counts = this.countedTypes();
        let grouped: Pinned<Grouped<28>>;
        if (counts !== null) {
          const all = this.hir.types;
          const buf = pinned(new Buf());
          buf.reserve(all.length);
          for (const item of all) {
            buf.push(typeTagOf(item.kind));
          }
          const grouped2 = pinned(Grouped.fromCountedKinds_3([0, 0], buf.bytes(), counts, 28));
          grouped = grouped2;
        } else {
          grouped = Grouped.new(kinds => {
            typeTagsInTree(this, kinds);
          });
        }
        types = grouped;
      }
      this.lazy.byKind.types = types;
    }
    return this.lazy.byKind.types;
  }

  typesOf(tag: TypeTag): Lasting<u32[]> {
    "use noinline";
    return this.typeNodes().of(tag);
  }

  binaries(): Pinned<Grouped<27>> {
    if (this.lazy.byKind.binaries === null) {
      const all = this.exprsOf(ExprTag.Binary);
      this.lazy.byKind.binaries = Grouped.fromIds27(all, id => {
        if (id >= this.hir.exprs.length) return null;
        const kind = this.hir.exprs[id].kind;
        if (kind.kind === ExprKindTag.Binary) {
          return kind.op;
        }
        return null;
      });
    }
    return this.lazy.byKind.binaries;
  }

  /** `op` is a `BinOp` as a number. */
  binariesAt(op: usize): Lasting<u32[]> {
    "use noinline";
    return this.binaries().of(op);
  }

  unaries(): Pinned<Grouped<12>> {
    if (this.lazy.byKind.unaries === null) {
      const all = this.exprsOf(ExprTag.Unary);
      this.lazy.byKind.unaries = Grouped.fromIds(all, id => {
        if (id >= this.hir.exprs.length) return null;
        const kind = this.hir.exprs[id].kind;
        if (kind.kind === ExprKindTag.Unary) {
          return kind.op;
        }
        return null;
      });
    }
    return this.lazy.byKind.unaries;
  }

  /** `op` is an `UnOp` as a number. */
  unariesAt(op: usize): Lasting<u32[]> {
    "use noinline";
    return this.unaries().of(op);
  }

  /**
   * True if the file has an expression of one of these kinds. It's for a rule that otherwise has nothing to do and
   * whose listeners aren't free: code path listeners make the linter walk and analyze the whole file.
   */
  hasExprs(tags: [ExprTag]): boolean {
    "use inline";
    const all: Lasting<ExprTag[]> = [tags[0]];
    return all.some(x => this.exprsOf(x).length !== 0);
  }

  /**
   * True if the file has an expression of one of these kinds. It's for a rule that otherwise has nothing to do and
   * whose listeners aren't free: code path listeners make the linter walk and analyze the whole file.
   */
  hasExprsHirExprTagAndHirExprTag(tags: [ExprTag, ExprTag]): boolean {
    "use inline";
    const all: Lasting<ExprTag[]> = [tags[0], tags[1]];
    return all.some(x => this.exprsOf(x).length !== 0);
  }

  /**
   * True if the file has an expression of one of these kinds. It's for a rule that otherwise has nothing to do and
   * whose listeners aren't free: code path listeners make the linter walk and analyze the whole file.
   */
  hasExprs_3(tags: [ExprTag, ExprTag, ExprTag]): boolean {
    "use inline";
    const all: Lasting<ExprTag[]> = [tags[0], tags[1], tags[2]];
    return all.some(x => this.exprsOf(x).length !== 0);
  }

  /** Same for statements. */
  hasStmts(tags: [StmtTag]): boolean {
    "use inline";
    const all: Lasting<StmtTag[]> = [tags[0]];
    return all.some(x => this.stmtsOf(x).length !== 0);
  }

  /** Same for statements. */
  hasStmtsStmtStmtTagAndStmtStmtTag(tags: [StmtTag, StmtTag]): boolean {
    "use inline";
    const all: Lasting<StmtTag[]> = [tags[0], tags[1]];
    return all.some(x => this.stmtsOf(x).length !== 0);
  }

  /** Same for statements. */
  hasStmts_3(tags: [StmtTag, StmtTag, StmtTag]): boolean {
    "use inline";
    const all: Lasting<StmtTag[]> = [tags[0], tags[1], tags[2]];
    return all.some(x => this.stmtsOf(x).length !== 0);
  }

  /** Same for statements. */
  hasStmts_4(tags: [StmtTag, StmtTag, StmtTag, StmtTag]): boolean {
    "use inline";
    const all: Lasting<StmtTag[]> = [tags[0], tags[1], tags[2], tags[3]];
    return all.some(x => this.stmtsOf(x).length !== 0);
  }

  /** Same for statements. */
  hasStmts_5(tags: [StmtTag, StmtTag, StmtTag, StmtTag, StmtTag]): boolean {
    "use inline";
    const all: Lasting<StmtTag[]> = [tags[0], tags[1], tags[2], tags[3], tags[4]];
    return all.some(x => this.stmtsOf(x).length !== 0);
  }

  /** Same for statements. */
  hasStmtsLasting(tags: Lasting<StmtTag[]>): boolean {
    "use inline";
    return tags.some(x => this.stmtsOf(x).length !== 0);
  }

  /** Same for classes. */
  hasClasses(): boolean {
    return this.hir.classes.length !== 0;
  }

  pats(): Grouped5 {
    if (this.lazy.byKind.pats === null) {
      const x = this.hir.pats.length === 0;
      let grouped: Grouped5;
      if (x) {
        grouped = Grouped5.empty();
      } else {
        const counts = this.countedPats();
        let grouped2: Grouped5;
        if (counts !== null) {
          const all = this.hir.pats;
          const buf = pinned(new Buf());
          buf.reserve(all.length);
          for (const item of all) {
            const tag = patTagOf(item.kind);
            buf.push(tag === PatTag.Missing ? NOT_IN_TREE : tag);
          }
          const grouped = Grouped5.fromCountedKinds([0, 0], buf.bytes(), counts);
          grouped2 = grouped;
        } else {
          grouped2 = Grouped5.new(kinds => {
            patTagsInTree(this, kinds);
          });
        }
        grouped = grouped2;
      }
      this.lazy.byKind.pats = grouped;
    }
    return this.lazy.byKind.pats;
  }

  patsOf(tag: PatTag): Lasting<u32[]> {
    "use noinline";
    return this.pats().of(tag);
  }

  /**
   * Which of these kinds the file has, one bit each, as in [`On`]. Not inlined, because the first call groups the
   * nodes.
   */
  presentExprs(): u64 {
    "use noinline";
    return this.exprs().present;
  }

  presentChained(): u64 {
    "use noinline";
    return this.exprs().chained;
  }

  presentBinaries(): u64 {
    "use noinline";
    return this.binaries().present;
  }

  presentUnaries(): u64 {
    "use noinline";
    return this.unaries().present;
  }

  presentStmts(): u64 {
    "use noinline";
    if (this.lazy.byKind.presentStmts === null) {
      const counts = this.countedStmts();
      this.lazy.byKind.presentStmts = counts !== null ? groupedPresent(counts, 32) : this.stmts().present;
    }
    return this.lazy.byKind.presentStmts;
  }

  presentTypes(): u64 {
    "use noinline";
    if (this.hir.types.length === 0) return 0n;
    if (this.lazy.byKind.presentTypes === null) {
      const counts = this.countedTypes();
      this.lazy.byKind.presentTypes = counts !== null ? groupedPresent(counts, 28) : this.typeNodes().present;
    }
    return this.lazy.byKind.presentTypes;
  }

  presentPats(): u64 {
    "use noinline";
    if (this.hir.pats.length === 0) return 0n;
    if (this.lazy.byKind.presentPats === null) {
      const counts = this.countedPats();
      this.lazy.byKind.presentPats = counts !== null ? groupedPresent_5(counts) : this.pats().present;
    }
    return this.lazy.byKind.presentPats;
  }

  casesInTree(): Lasting<u32[]> {
    "use noinline";
    if (this.lazy.byKind.cases === null) {
      const f = (): Pinned<Vec<u32>> => {
        const to = this.hir.cases.length;
        // In nearly every file all of them are in the tree, which can be checked without looking at
        // each one separately.
        if (!hasSyntheticNodes(this) && this.hir.importAttributes.length === 0) {
          const all = this.bound.caseStmt;
          if (all.length === to) {
            let sum: boolean = true;
            for (const item of all) {
              sum = both(sum, item !== STMT_ID_NONE);
            }
            if (sum) {
              const all = pinned(scrapOfWords().roomy(to));
              for (let item = 0; item < to; item++) {
                all.push(item);
              }
              return all;
            }
          }
        }
        // Nearly all are in the tree, so reserve room for all of them up front.
        const inTree = pinned(scrapOfWords().roomy(to));
        for (let item = 0; item < to; item++) {
          if (!Case.fromRaw(this, item).isInTree()) continue;
          inTree.push(item);
        }
        return inTree;
      };
      this.lazy.byKind.cases = f();
    }
    return this.lazy.byKind.cases.all();
  }

  classesInTree(): Lasting<u32[]> {
    "use noinline";
    if (this.lazy.byKind.classes === null) {
      const f = (): Pinned<Vec<u32>> => {
        const to = this.hir.classes.length;
        // In nearly every file all of them are in the tree, which can be checked without looking at
        // each one separately.
        if (!hasSyntheticNodes(this) && this.hir.importAttributes.length === 0) {
          const all = this.bound.classOwner;
          if (all.length === to) {
            let sum: boolean = true;
            for (const item of all) {
              sum = both(sum, !equalsClassOwner(item, { kind: ClassOwnerKind.Stmt, value: STMT_ID_NONE }));
            }
            if (sum) {
              const all = pinned(scrapOfWords().roomy(to));
              for (let item = 0; item < to; item++) {
                all.push(item);
              }
              return all;
            }
          }
        }
        // Nearly all are in the tree, so reserve room for all of them up front.
        const inTree = pinned(scrapOfWords().roomy(to));
        for (let item = 0; item < to; item++) {
          if (!Class.fromRaw(this, item).isInTree()) continue;
          inTree.push(item);
        }
        return inTree;
      };
      this.lazy.byKind.classes = f();
    }
    return this.lazy.byKind.classes.all();
  }

  enumMembersInTree(): Lasting<u32[]> {
    "use noinline";
    if (this.lazy.byKind.enumMembers === null) {
      const f = (): Pinned<Vec<u32>> => {
        const to = this.hir.enumMembers.length;
        // In nearly every file all of them are in the tree, which can be checked without looking at
        // each one separately.
        if (!hasSyntheticNodes(this) && this.hir.importAttributes.length === 0) {
          const all = this.hir.enumMembers;
          if (all.length === to) {
            let sum: boolean = true;
            for (const item of all) {
              sum = both(sum, true);
            }
            if (sum) {
              const all = pinned(scrapOfWords().roomy(to));
              for (let item = 0; item < to; item++) {
                all.push(item);
              }
              return all;
            }
          }
        }
        // Nearly all are in the tree, so reserve room for all of them up front.
        const inTree = pinned(scrapOfWords().roomy(to));
        for (let item = 0; item < to; item++) {
          if (!AstDeclEnumMember.fromRaw(this, item).isInTree()) continue;
          inTree.push(item);
        }
        return inTree;
      };
      this.lazy.byKind.enumMembers = f();
    }
    return this.lazy.byKind.enumMembers.all();
  }

  exportSpecsInTree(): Lasting<u32[]> {
    "use noinline";
    if (this.lazy.byKind.exportSpecs === null) {
      const f = (): Pinned<Vec<u32>> => {
        const to = this.hir.exportSpecs.length;
        // In nearly every file all of them are in the tree, which can be checked without looking at
        // each one separately.
        if (!hasSyntheticNodes(this) && this.hir.importAttributes.length === 0) {
          const all = this.hir.exportSpecs;
          if (all.length === to) {
            let sum: boolean = true;
            for (const item of all) {
              sum = both(sum, true);
            }
            if (sum) {
              const all = pinned(scrapOfWords().roomy(to));
              for (let item = 0; item < to; item++) {
                all.push(item);
              }
              return all;
            }
          }
        }
        // Nearly all are in the tree, so reserve room for all of them up front.
        const inTree = pinned(scrapOfWords().roomy(to));
        for (let item = 0; item < to; item++) {
          if (!AstDeclExportSpec.fromRaw(this, item).isInTree()) continue;
          inTree.push(item);
        }
        return inTree;
      };
      this.lazy.byKind.exportSpecs = f();
    }
    return this.lazy.byKind.exportSpecs.all();
  }

  funcsInTree(): Lasting<u32[]> {
    "use noinline";
    if (this.lazy.byKind.fns === null) {
      const f = (): Pinned<Vec<u32>> => {
        const to = this.hir.fns.length;
        // In nearly every file all of them are in the tree, which can be checked without looking at
        // each one separately.
        if (!hasSyntheticNodes(this) && this.hir.importAttributes.length === 0) {
          const all = this.bound.fns;
          if (all.length === to) {
            let sum: boolean = true;
            for (const item of all) {
              sum = both(sum, item.owner.kind !== FnOwnerKind.None);
            }
            if (sum) {
              const all = pinned(scrapOfWords().roomy(to));
              for (let item = 0; item < to; item++) {
                all.push(item);
              }
              return all;
            }
          }
        }
        // Nearly all are in the tree, so reserve room for all of them up front.
        const inTree = pinned(scrapOfWords().roomy(to));
        for (let item = 0; item < to; item++) {
          if (!Func.fromRaw(this, item).isInTree()) continue;
          inTree.push(item);
        }
        return inTree;
      };
      this.lazy.byKind.fns = f();
    }
    return this.lazy.byKind.fns.all();
  }

  importSpecsInTree(): Lasting<u32[]> {
    "use noinline";
    if (this.lazy.byKind.importSpecs === null) {
      const f = (): Pinned<Vec<u32>> => {
        const to = this.hir.importSpecs.length;
        // In nearly every file all of them are in the tree, which can be checked without looking at
        // each one separately.
        if (!hasSyntheticNodes(this) && this.hir.importAttributes.length === 0) {
          const all = this.hir.importSpecs;
          if (all.length === to) {
            let sum: boolean = true;
            for (const item of all) {
              sum = both(sum, true);
            }
            if (sum) {
              const all = pinned(scrapOfWords().roomy(to));
              for (let item = 0; item < to; item++) {
                all.push(item);
              }
              return all;
            }
          }
        }
        // Nearly all are in the tree, so reserve room for all of them up front.
        const inTree = pinned(scrapOfWords().roomy(to));
        for (let item = 0; item < to; item++) {
          if (!AstDeclImportSpec.fromRaw(this, item).isInTree()) continue;
          inTree.push(item);
        }
        return inTree;
      };
      this.lazy.byKind.importSpecs = f();
    }
    return this.lazy.byKind.importSpecs.all();
  }

  membersInTree(): Lasting<u32[]> {
    "use noinline";
    if (this.lazy.byKind.members === null) {
      const f = (): Pinned<Vec<u32>> => {
        const to = this.hir.members.length;
        // In nearly every file all of them are in the tree, which can be checked without looking at
        // each one separately.
        if (!hasSyntheticNodes(this) && this.hir.importAttributes.length === 0) {
          const all = this.bound.memberOwner;
          if (all.length === to) {
            let sum: boolean = true;
            for (const item of all) {
              sum = both(sum, item.kind !== MemberOwnerKind.None);
            }
            if (sum) {
              const all = pinned(scrapOfWords().roomy(to));
              for (let item = 0; item < to; item++) {
                all.push(item);
              }
              return all;
            }
          }
        }
        // Nearly all are in the tree, so reserve room for all of them up front.
        const inTree = pinned(scrapOfWords().roomy(to));
        for (let item = 0; item < to; item++) {
          if (!Member.fromRaw(this, item).isInTree()) continue;
          inTree.push(item);
        }
        return inTree;
      };
      this.lazy.byKind.members = f();
    }
    return this.lazy.byKind.members.all();
  }

  paramsInTree(): Lasting<u32[]> {
    "use noinline";
    if (this.lazy.byKind.params === null) {
      const f = (): Pinned<Vec<u32>> => {
        const to = this.hir.params.length;
        // In nearly every file all of them are in the tree, which can be checked without looking at
        // each one separately.
        if (!hasSyntheticNodes(this) && this.hir.importAttributes.length === 0) {
          const all = this.bound.paramFn;
          if (all.length === to) {
            let sum: boolean = true;
            for (const item of all) {
              sum = both(sum, item !== FN_ID_NONE);
            }
            if (sum) {
              const all = pinned(scrapOfWords().roomy(to));
              for (let item = 0; item < to; item++) {
                all.push(item);
              }
              return all;
            }
          }
        }
        // Nearly all are in the tree, so reserve room for all of them up front.
        const inTree = pinned(scrapOfWords().roomy(to));
        for (let item = 0; item < to; item++) {
          if (!Param.fromRaw(this, item).isInTree()) continue;
          inTree.push(item);
        }
        return inTree;
      };
      this.lazy.byKind.params = f();
    }
    return this.lazy.byKind.params.all();
  }

  propsInTree(): Lasting<u32[]> {
    "use noinline";
    if (this.lazy.byKind.props === null) {
      const f = (): Pinned<Vec<u32>> => {
        const to = this.hir.props.length;
        // In nearly every file all of them are in the tree, which can be checked without looking at
        // each one separately.
        if (!hasSyntheticNodes(this) && this.hir.importAttributes.length === 0) {
          const all = this.bound.propOwner;
          if (all.length === to) {
            let sum: boolean = true;
            for (const item of all) {
              sum = both(sum, item !== EXPR_ID_NONE);
            }
            if (sum) {
              const all = pinned(scrapOfWords().roomy(to));
              for (let item = 0; item < to; item++) {
                all.push(item);
              }
              return all;
            }
          }
        }
        // Nearly all are in the tree, so reserve room for all of them up front.
        const inTree = pinned(scrapOfWords().roomy(to));
        for (let item = 0; item < to; item++) {
          if (!Prop.fromRaw(this, item).isInTree()) continue;
          inTree.push(item);
        }
        return inTree;
      };
      this.lazy.byKind.props = f();
    }
    return this.lazy.byKind.props.all();
  }

  typeParamsInTree(): Lasting<u32[]> {
    "use noinline";
    if (this.lazy.byKind.typeParams === null) {
      const f = (): Pinned<Vec<u32>> => {
        const to = this.hir.typeParams.length;
        // In nearly every file all of them are in the tree, which can be checked without looking at
        // each one separately.
        if (!hasSyntheticNodes(this) && this.hir.importAttributes.length === 0) {
          const all = this.bound.typeParamScope;
          if (all.length === to) {
            let sum: boolean = true;
            for (const item of all) {
              sum = both(sum, scopeIdIsSome(item) !== false);
            }
            if (sum) {
              const all = pinned(scrapOfWords().roomy(to));
              for (let item = 0; item < to; item++) {
                all.push(item);
              }
              return all;
            }
          }
        }
        // Nearly all are in the tree, so reserve room for all of them up front.
        const inTree = pinned(scrapOfWords().roomy(to));
        for (let item = 0; item < to; item++) {
          if (!TypeParam.fromRaw(this, item).isInTree()) continue;
          inTree.push(item);
        }
        return inTree;
      };
      this.lazy.byKind.typeParams = f();
    }
    return this.lazy.byKind.typeParams.all();
  }

  varDeclsInTree(): Lasting<u32[]> {
    "use noinline";
    if (this.lazy.byKind.varDecls === null) {
      const f = (): Pinned<Vec<u32>> => {
        const to = this.hir.varDecls.length;
        // In nearly every file all of them are in the tree, which can be checked without looking at
        // each one separately.
        if (!hasSyntheticNodes(this) && this.hir.importAttributes.length === 0) {
          const all = this.bound.varStmt;
          if (all.length === to) {
            let sum: boolean = true;
            for (const item of all) {
              sum = both(sum, item !== STMT_ID_NONE);
            }
            if (sum) {
              const all = pinned(scrapOfWords().roomy(to));
              for (let item = 0; item < to; item++) {
                all.push(item);
              }
              return all;
            }
          }
        }
        // Nearly all are in the tree, so reserve room for all of them up front.
        const inTree = pinned(scrapOfWords().roomy(to));
        for (let item = 0; item < to; item++) {
          if (!VarDecl.fromRaw(this, item).isInTree()) continue;
          inTree.push(item);
        }
        return inTree;
      };
      this.lazy.byKind.varDecls = f();
    }
    return this.lazy.byKind.varDecls.all();
  }

  everyCase(visit: (a: Case) => void): void {
    "use inline";
    for (const id of this.casesInTree()) {
      visit(Case.fromRaw(this, id));
    }
  }

  everyClass(visit: (a: Class) => void): void {
    "use inline";
    for (const id of this.classesInTree()) {
      visit(Class.fromRaw(this, id));
    }
  }

  everyEnumMember(visit: (a: AstDeclEnumMember) => void): void {
    "use inline";
    for (const id of this.enumMembersInTree()) {
      visit(AstDeclEnumMember.fromRaw(this, id));
    }
  }

  everyExportSpec(visit: (a: AstDeclExportSpec) => void): void {
    "use inline";
    for (const id of this.exportSpecsInTree()) {
      visit(AstDeclExportSpec.fromRaw(this, id));
    }
  }

  everyFunc(visit: (a: Func) => void): void {
    "use inline";
    for (const id of this.funcsInTree()) {
      visit(Func.fromRaw(this, id));
    }
  }

  everyImportSpec(visit: (a: AstDeclImportSpec) => void): void {
    "use inline";
    for (const id of this.importSpecsInTree()) {
      visit(AstDeclImportSpec.fromRaw(this, id));
    }
  }

  everyMember(visit: (a: Member) => void): void {
    "use inline";
    for (const id of this.membersInTree()) {
      visit(Member.fromRaw(this, id));
    }
  }

  everyParam(visit: (a: Param) => void): void {
    "use inline";
    for (const id of this.paramsInTree()) {
      visit(Param.fromRaw(this, id));
    }
  }

  everyProp(visit: (a: Prop) => void): void {
    "use inline";
    for (const id of this.propsInTree()) {
      visit(Prop.fromRaw(this, id));
    }
  }

  everyTypeParam(visit: (a: TypeParam) => void): void {
    "use inline";
    for (const id of this.typeParamsInTree()) {
      visit(TypeParam.fromRaw(this, id));
    }
  }

  everyVarDecl(visit: (a: VarDecl) => void): void {
    "use inline";
    for (const id of this.varDeclsInTree()) {
      visit(VarDecl.fromRaw(this, id));
    }
  }

  /** `kind` is `Call` or `Dot`. */
  byName(kind: ExprTag): Pinned<ByName> {
    if (kind === ExprTag.Call) {
      return (this.lazy.byKind.callsByName ??= ByName.fromCalls(this));
    }
    return (this.lazy.byKind.membersByName ??= ByName.fromMembers(this));
  }

  /** `by_name`, if it's already been built. */
  byNameIfMade(kind: ExprTag): Pinned<ByName> | null {
    "use inline";
    if (kind === ExprTag.Call) {
      return this.lazy.byKind.callsByName;
    }
    return this.lazy.byKind.membersByName;
  }

  /** The `ByName::OTHERS` group of the `Call`s or `Dot`s, in `exprs_of` order, found without grouping the rest. */
  others(kind: ExprTag): Lasting<u32[]> {
    const text = this.hir.text;
    if (kind === ExprTag.Call) {
      if (this.lazy.byKind.otherCalls === null) {
        const all = this.exprsOf(ExprTag.Call);
        const otherCalls = pinned(new Vec<u32>());
        for (const item of all) {
          const callee = groupedExpr(this, item).callee();
          const expr = callee !== null ? callee.tryRaw() : null;
          const exprKind = expr !== null ? expr.kind : null;
          if (exprKind !== null && exprKind.kind === ExprKindTag.Dot) {
            const x = callee !== null ? callee.memberNameStart() : null;
            if (!(x !== null && x < text.length && text[x] === ch("#"))) continue;
          } else if (exprKind !== null && exprKind.kind === ExprKindTag.Ident) {
            continue;
          }
          otherCalls.push(item);
        }
        this.lazy.byKind.otherCalls = otherCalls;
      }
      return this.lazy.byKind.otherCalls.all();
    }
    if (this.lazy.byKind.otherMembers === null) {
      const f = (): Pinned<Vec<u32>> => {
        if (!containsChar(text, ch("#"))) return new Vec<u32>();
        const all = this.exprsOf(ExprTag.Dot);
        const vec = pinned(new Vec<u32>());
        for (const item of all) {
          const exprKind = item < this.hir.exprs.length ? this.hir.exprs[item].kind : null;
          if (exprKind !== null && exprKind.kind === ExprKindTag.Dot) {
            const pos = this.hir.namePos(item);
            if (!(pos < text.length && text[pos] === ch("#"))) continue;
          }
          vec.push(item);
        }
        return vec;
      };
      this.lazy.byKind.otherMembers = f();
    }
    return this.lazy.byKind.otherMembers.all();
  }

  /**
   * True if one of these groups of `Call`s or `Dot`s may be non-empty, determined without grouping them. Grouping is
   * deferred until the rule has agreed to start. `may_have_names` means the file may contain one of these groups'
   * names. If not, only their `OTHERS` group can be non-empty.
   */
  mayHaveNamed(kind: ExprTag, groups: [u64, u64, u64, u64], mayHaveNames: boolean): boolean {
    "use noinline";
    const byName = this.byNameIfMade(kind);
    if (byName !== null) return byName.hasAnyOf(groups);
    if (byName === null && mayHaveNames) return this.exprsOf(kind).length !== 0;
    return this.others(kind).length !== 0;
  }

  /** The `Call`s or `Dot`s in these groups, in `exprs_of` order. Put the list back into `spare` afterwards. */
  named(kind: ExprTag, groups: [u64, u64, u64, u64], mayHaveNames: boolean): Vec<u32> {
    "use noinline";
    const found = pinned(this.lazy.byKind.spare.taken());
    const byName = mayHaveNames ? this.byName(kind) : this.byNameIfMade(kind);
    if (byName !== null) {
      byName.find(groups, this.exprsOf(kind), found);
    } else {
      found.length = 0;
      found.add(this.others(kind));
    }
    return found.moved();
  }

  /** True if the file may contain one of the names that `on` selects `Call`s or `Dot`s by. */
  mayHaveNamesOf(on: Pinned<On>): boolean {
    "use inline";
    const bits = on.getMentions();
    return bits === null || bits.some(x => mentionsBit(this, x));
  }

  everyExprOf(tags: Lasting<ExprTag[]>, visit: (a: AstExprExpr) => void): void {
    "use inline";
    for (const tag of tags) {
      for (const item of this.exprsOf(tag)) {
        visit(groupedExpr(this, item));
      }
    }
  }

  everyStmtOf(tags: Lasting<StmtTag[]>, visit: (a: StmtStmt) => void): void {
    "use inline";
    for (const tag of tags) {
      for (const item of this.stmtsOf(tag)) {
        visit(StmtStmt.fromRaw(this, item));
      }
    }
  }

  everyTypeOf(tags: Lasting<TypeTag[]>, visit: (a: AstTyTypeNode) => void): void {
    "use inline";
    for (const tag of tags) {
      for (const item of this.typesOf(tag)) {
        visit(AstTyTypeNode.fromRaw(this, item));
      }
    }
  }

  /** Calls `visit` with every node of the kinds in `tags`, sort by sort, along with its `NodeTags::index_of`. */
  everyNodeOf(tags: Wide, visit: (a: Node, b: u32) => void): void {
    for (const tag of EXPR_TAGS) {
      const kind = nodeTagsFromHirExprTag(tag);
      if (nodeTagsIntersects(tags, kind)) {
        for (const item of this.exprsOf(tag)) {
          visit({ kind: NodeKind.Expr, value: groupedExpr(this, item) }, nodeTagsFirstIndex(kind));
        }
      }
    }
    for (const tag of STMT_TAG_ALL) {
      const kind = nodeTagsFromStmtStmtTag(tag);
      if (nodeTagsIntersects(tags, kind)) {
        for (const item of this.stmtsOf(tag)) {
          visit({ kind: NodeKind.Stmt, value: StmtStmt.fromRaw(this, item) }, nodeTagsFirstIndex(kind));
        }
      }
    }
    for (const tag of TYPE_TAG_ALL) {
      const kind = nodeTagsFromTyTypeTag(tag);
      if (nodeTagsIntersects(tags, kind)) {
        for (const item of this.typesOf(tag)) {
          visit({ kind: NodeKind.Type, value: AstTyTypeNode.fromRaw(this, item) }, nodeTagsFirstIndex(kind));
        }
      }
    }
    if (nodeTagsIntersects(tags, NODE_TAGS_PAT)) {
      for (const tag of [PAT_TAG_ALL[0], PAT_TAG_ALL[1], PAT_TAG_ALL[2], PAT_TAG_ALL[3]] as const) {
        for (const item of this.patsOf(tag)) {
          visit({ kind: NodeKind.Pat, value: AstPatPat.fromRaw(this, item) }, nodeTagsFirstIndex(NODE_TAGS_PAT));
        }
      }
    }
    if (nodeTagsIntersects(tags, NODE_TAGS_FUNC)) {
      this.everyFunc(it => {
        visit({ kind: NodeKind.Func, value: it }, nodeTagsFirstIndex(NODE_TAGS_FUNC));
      });
    }
    if (nodeTagsIntersects(tags, NODE_TAGS_CLASS)) {
      this.everyClass(it => {
        visit({ kind: NodeKind.Class, value: it }, nodeTagsFirstIndex(NODE_TAGS_CLASS));
      });
    }
    if (nodeTagsIntersects(tags, NODE_TAGS_MEMBER)) {
      this.everyMember(it => {
        visit({ kind: NodeKind.Member, value: it }, nodeTagsFirstIndex(NODE_TAGS_MEMBER));
      });
    }
    if (nodeTagsIntersects(tags, NODE_TAGS_PROP)) {
      this.everyProp(it => {
        visit({ kind: NodeKind.Prop, value: it }, nodeTagsFirstIndex(NODE_TAGS_PROP));
      });
    }
    if (nodeTagsIntersects(tags, NODE_TAGS_PARAM)) {
      this.everyParam(it => {
        visit({ kind: NodeKind.Param, value: it }, nodeTagsFirstIndex(NODE_TAGS_PARAM));
      });
    }
    if (nodeTagsIntersects(tags, NODE_TAGS_TYPE_PARAM)) {
      this.everyTypeParam(it => {
        visit({ kind: NodeKind.TypeParam, value: it }, nodeTagsFirstIndex(NODE_TAGS_TYPE_PARAM));
      });
    }
    if (nodeTagsIntersects(tags, NODE_TAGS_VAR_DECL)) {
      this.everyVarDecl(it => {
        visit({ kind: NodeKind.VarDecl, value: it }, nodeTagsFirstIndex(NODE_TAGS_VAR_DECL));
      });
    }
    if (nodeTagsIntersects(tags, NODE_TAGS_CASE)) {
      this.everyCase(it => {
        visit({ kind: NodeKind.Case, value: it }, nodeTagsFirstIndex(NODE_TAGS_CASE));
      });
    }
    if (nodeTagsIntersects(tags, NODE_TAGS_ENUM_MEMBER)) {
      this.everyEnumMember(it => {
        visit({ kind: NodeKind.EnumMember, value: it }, nodeTagsFirstIndex(NODE_TAGS_ENUM_MEMBER));
      });
    }
    if (nodeTagsIntersects(tags, NODE_TAGS_IMPORT_SPEC)) {
      this.everyImportSpec(it => {
        visit({ kind: NodeKind.ImportSpec, value: it }, nodeTagsFirstIndex(NODE_TAGS_IMPORT_SPEC));
      });
    }
    if (nodeTagsIntersects(tags, NODE_TAGS_EXPORT_SPEC)) {
      this.everyExportSpec(it => {
        visit({ kind: NodeKind.ExportSpec, value: it }, nodeTagsFirstIndex(NODE_TAGS_EXPORT_SPEC));
      });
    }
    if (nodeTagsIntersects(tags, NODE_TAGS_TUPLE_ELEM)) {
      this.everyTupleElem(it => {
        visit({ kind: NodeKind.TupleElem, value: it }, nodeTagsFirstIndex(NODE_TAGS_TUPLE_ELEM));
      });
    }
    if (nodeTagsIntersects(tags, NODE_TAGS_PAT_PROP)) {
      this.everyPatProp(it => {
        visit({ kind: NodeKind.PatProp, value: it }, nodeTagsFirstIndex(NODE_TAGS_PAT_PROP));
      });
    }
    if (nodeTagsIntersects(tags, NODE_TAGS_PAT_ELEM)) {
      this.everyPatElem(it => {
        visit({ kind: NodeKind.PatElem, value: it }, nodeTagsFirstIndex(NODE_TAGS_PAT_ELEM));
      });
    }
    if (nodeTagsIntersects(tags, NODE_TAGS_FILE)) {
      visit({ kind: NodeKind.File, value: this }, nodeTagsFirstIndex(NODE_TAGS_FILE));
    }
  }

  everyTupleElem(visit: (a: TupleElem) => void): void {
    const end = this.hir.tupleElems.length;
    for (let i = 0; i < end; i++) {
      const it = TupleElem.fromRaw(this, i);
      if (typeInTree(this, it.ty().id) !== null) visit(it);
    }
  }

  everyPatProp(visit: (a: PatProp) => void): void {
    const end = this.hir.patProps.length;
    for (let i = 0; i < end; i++) {
      const it = PatProp.fromRaw(this, i);
      if (patInTree(this, it.value().id) !== null) visit(it);
    }
  }

  everyPatElem(visit: (a: PatElem) => void): void {
    const end = this.hir.patElems.length;
    for (let i = 0; i < end; i++) {
      const it = PatElem.fromRaw(this, i);
      const pat = it.pat();
      if (pat === null || patInTree(this, pat.id) !== null) visit(it);
    }
  }
}

/**
 * A file's `Call`s or `Dot`s by name. Each is in exactly one group:
 * - `0..NAME_CLASSES`: by the [`name_class`] of a non-private `Dot`'s name. The `Dot` is the expression itself or its
 *   callee.
 * - `FUNCTIONS..OTHERS`: a `Call` of an identifier, by the identifier's class, two classes to a group.
 * - `OTHERS`: everything else.
 */
class ByName implements Value {
  constructor(
    /** Each one's group, in the order of the list of all of them (`File::exprs_of`). */
    readonly groups: Inline<Pinned<Buf>>,
    /** Indexes into that list, group by group, ascending within each. */
    readonly listIndexes: Inline<Pinned<Vec<u32>>>,
    /** For each non-empty group: its start in `list_indexes`, and its size. */
    readonly starts: Inline<Lasting<u32[]>, 193>,
    readonly counts: Inline<Lasting<u32[]>, 193>,
    /** One bit per non-empty group. */
    public present: [u64, u64, u64, u64],
  ) {}

  /** `groups` has each one's group. */
  static new(groups: Pinned<Buf>): Pinned<ByName> {
    const it: Pinned<ByName> = new ByName(
      groups.moved(),
      scrapOfWords().filled(groups.length, 0),
      filled193U32(0).slice(),
      filled193U32(0).slice(),
      [0n, 0n, 0n, 0n],
    );
    const { listIndexes, starts, counts } = it;
    for (const group of groups.bytes()) {
      if (group < 193) {
        counts[group] = (counts[group] + 1) >>> 0;
        const at = Math.trunc(group / 64);
        it.present = with4(it.present, at, at4(it.present, at) | wrapU64(1n << u64(group % 64)));
      }
    }
    // A file has few of the groups, so only the non-empty ones are touched. Each is filled from its end.
    let end: u32 = 0;
    for (let word = 0; word < 4; word++) {
      eachBit(at4(it.present, word), (bit: usize): void => {
        end = (end + counts[64 * word + bit]) >>> 0;
        starts[64 * word + bit] = end;
      });
    }
    for (let i = groups.length - 1; i >= 0; i--) {
      const group = groups.room[i];
      if (group < 193) {
        starts[group] = (starts[group] - 1) >>> 0;
        listIndexes.room[starts[group]] = i;
      }
    }
    return it;
  }

  static fromCalls(file: File): Pinned<ByName> {
    const classes = pinned(Classes.new(file));
    const hir = file.hir;
    const all = file.exprsOf(ExprTag.Call);
    const buf = pinned(new Buf());
    buf.reserve(all.length);
    for (const item of all) {
      const exprKind = item < hir.exprs.length ? hir.exprs[item].kind : null;
      const callee =
        exprKind !== null && exprKind.kind === ExprKindTag.Call
          ? exprKind.value < hir.calls.length
            ? hir.calls[exprKind.value]
            : null
          : null;
      const callee2 = callee !== null ? unwrapJsdocCasts(file, callee.callee) : null;
      const expr = callee2 !== null ? (callee2 < hir.exprs.length ? hir.exprs[callee2] : null) : null;
      const exprKind2 = expr !== null ? expr.kind : null;
      const x =
        exprKind2 !== null && exprKind2.kind === ExprKindTag.Dot
          ? classes.memberGroup(exprKind2.name, hir.namePos(callee2 ?? 0))
          : exprKind2 !== null && exprKind2.kind === ExprKindTag.Ident
            ? BY_NAME_FUNCTIONS + (classes.of(exprKind2.value) % (0 + Math.trunc(NAME_CLASSES / 2)))
            : BY_NAME_OTHERS;
      buf.push(x);
    }
    return ByName.new(buf);
  }

  static fromMembers(file: File): Pinned<ByName> {
    const classes = pinned(Classes.new(file));
    const all = file.exprsOf(ExprTag.Dot);
    const buf = pinned(new Buf());
    buf.reserve(all.length);
    for (const item of all) {
      const exprKind = item < file.hir.exprs.length ? file.hir.exprs[item].kind : null;
      const x =
        exprKind !== null && exprKind.kind === ExprKindTag.Dot
          ? classes.memberGroup(exprKind.name, file.hir.namePos(item))
          : BY_NAME_OTHERS;
      buf.push(x);
    }
    return ByName.new(buf);
  }

  hasAnyOf(this: Pinned<ByName>, groups: [u64, u64, u64, u64]): boolean {
    "use noinline";
    const all: Lasting<u64[]> = [groups[0], groups[1], groups[2], groups[3]];
    const all2: Lasting<u64[]> = [this.present[0], this.present[1], this.present[2], this.present[3]];
    let sum: u64 = 0n;
    for (let i = 0; i < 4; i++) {
      sum |= all[i] & all2[i];
    }
    return sum !== 0n;
  }

  /**
   * Replaces `found` with the items of `all` (the list that was grouped) that are in one of `groups`, in `all`'s
   * order.
   */
  find(this: Pinned<ByName>, groups: [u64, u64, u64, u64], all: Lasting<u32[]>, found: Pinned<Vec<u32>>): void {
    found.length = 0;
    let count: i32 = 0;
    let total: usize = 0;
    const all2: Lasting<u64[]> = [groups[0], groups[1], groups[2], groups[3]];
    const all3: Lasting<u64[]> = [this.present[0], this.present[1], this.present[2], this.present[3]];
    for (let word = 0; word < 4; word++) {
      const wanted = all2[word];
      const present = all3[word];
      eachBit(wanted & present, bit => {
        count = (count + 1) | 0;
        total += this.counts[64 * word + bit];
      });
    }
    // With this many, scanning the whole list is cheaper than sorting the matches.
    if (count > 1 && 4 * total > all.length) {
      const count2 = Math.min(all.length, this.groups.length);
      for (let i = 0; i < count2; i++) {
        const item = all[i];
        const group = this.groups.room[i];
        if (((at4(groups, Math.trunc(group / 64)) >> u64(group % 64)) & 1n) === 0n) continue;
        found.push(item);
      }
      return;
    }
    const all4: Lasting<u64[]> = [groups[0], groups[1], groups[2], groups[3]];
    const all5: Lasting<u64[]> = [this.present[0], this.present[1], this.present[2], this.present[3]];
    for (let word = 0; word < 4; word++) {
      const wanted = all4[word];
      const present = all5[word];
      eachBit(wanted & present, bit => {
        const start = this.starts[64 * word + bit];
        const count = this.counts[64 * word + bit];
        const to = (start + count) >>> 0;
        const groupIndexes = start <= to && to <= this.listIndexes.length ? subarray(this.listIndexes.room, start, to) : null;
        const all: Lasting<u32[]> = groupIndexes !== null ? groupIndexes : [];
        for (const listIndex of all) {
          found.push(listIndex);
        }
      });
    }
    if (count > 1) sortPart(found.room, 0, found.length, (x, y) => orderOf(x, y));
    const foundAll = found.all();
    for (let i = 0; i < foundAll.length; i++) {
      const at = foundAll[i];
      foundAll[i] = at < all.length ? all[at] : 0xffffffff;
    }
  }
}

/** The classes of a file's names. */
class Classes implements Value {
  constructor(
    readonly file: File,
    /** Indexed by atom, for the names that the file numbers itself, starting at 0. `UNKNOWN` if not computed yet. */
    readonly known: Inline<Pinned<Buf>>,
    /** The classes of all other names. */
    readonly others: Inline<Pinned<HashMap<u32, u8, typeof OfU32, Buf>>>,
  ) {}

  of(this: Pinned<Classes>, name: SemaAtom): u8 {
    "use inline";
    if (name < this.known.length) {
      const class_ = this.known.room[name];
      if (class_ !== CLASSES_UNKNOWN) return class_;
    }
    return this.learn(name);
  }

  static new(file: File): Classes {
    "use inline";
    return new Classes(file, new Buf(), HashMap.default2_3(OfU32));
  }

  learn(this: Pinned<Classes>, name: SemaAtom): u8 {
    "use noinline";
    const file = this.file;
    const class_ = (): u8 => nameClass(astName(file, name).bytes()) & 255;
    if (file.texts.spanOf(name) === null) {
      const entry = this.others.entry(name);
      let x: Aim<u8>;
      if (entry.kind === EntryKind.Occupied) {
        const it = entry.value;
        const at = it.at;
        x = new ToPlace<u8>(
          () => it.rows.values.room[at],
          x2 => {
            it.rows.values.room[at] = x2;
          },
        );
      } else {
        const it = entry.value;
        const at = it.rows.add(it.hash, it.key, class_());
        x = new ToPlace<u8>(
          () => it.rows.values.room[at],
          x2 => {
            it.rows.values.room[at] = x2;
          },
        );
      }
      return aimed<u8>(x);
    }
    if (this.known.length <= name) this.known.resize(name + 1, CLASSES_UNKNOWN);
    const next = class_();
    this.known.room[name] = next;
    return this.known.room[name];
  }

  /** The group of a `Dot` with this name, whose name starts at `pos`. */
  memberGroup(this: Pinned<Classes>, name: SemaAtom, pos: u32): u8 {
    "use inline";
    if (pos < this.file.hir.text.length && this.file.hir.text[pos] === ch("#")) return BY_NAME_OTHERS;
    return this.of(name);
  }
}

const CLASSES_UNKNOWN: u8 = 255;

const BY_NAME_FUNCTIONS: usize = NAME_CLASSES;

const BY_NAME_OTHERS: usize = 192;

/**
 * A file's expressions, statements, types and patterns by kind. Each is grouped the first time a rule listens for one.
 * Nodes that aren't part of the tree, which the parser leaves behind where it backtracked, are skipped, and so are
 * nodes synthesized from JSDoc comments.
 */
export class ByKind implements Value {
  constructor(
    public exprs: Pinned<Exprs> | null,
    public stmts: Pinned<Grouped<32>> | null,
    public types: Pinned<Grouped<28>> | null,
    public pats: Grouped5 | null,
    /** `Grouped::present` for these three, which can be known before they're grouped. */
    public presentStmts: u64 | null,
    public presentTypes: u64 | null,
    public presentPats: u64 | null,
    /** The `ExprTag::Binary` and `ExprTag::Unary` expressions by operator. */
    public binaries: Pinned<Grouped<27>> | null,
    public unaries: Pinned<Grouped<12>> | null,
    public callsByName: Pinned<ByName> | null,
    public membersByName: Pinned<ByName> | null,
    /** Each one's `ByName::OTHERS` group, for a file where no other group is needed. */
    public otherCalls: Pinned<Vec<u32>> | null,
    public otherMembers: Pinned<Vec<u32>> | null,
    /** A list that `File::named` filled and that's no longer in use, kept for reuse. */
    readonly spare: Inline<Pinned<Vec<u32>>>,
    public fns: Pinned<Vec<u32>> | null,
    public classes: Pinned<Vec<u32>> | null,
    public members: Pinned<Vec<u32>> | null,
    public props: Pinned<Vec<u32>> | null,
    public params: Pinned<Vec<u32>> | null,
    public typeParams: Pinned<Vec<u32>> | null,
    public varDecls: Pinned<Vec<u32>> | null,
    public cases: Pinned<Vec<u32>> | null,
    public enumMembers: Pinned<Vec<u32>> | null,
    public importSpecs: Pinned<Vec<u32>> | null,
    public exportSpecs: Pinned<Vec<u32>> | null,
    readonly nearbyLine: Inline<Pinned<NearbyLine>>,
    public stringLiterals: Pinned<Vec<RawLiteral>> | null,
    public numberLiterals: Pinned<Vec<RawLiteral>> | null,
  ) {}

  static default(): ByKind {
    "use inline";
    return new ByKind(
      /* exprs */ null,
      /* stmts */ null,
      /* types */ null,
      /* pats */ null,
      /* presentStmts */ null,
      /* presentTypes */ null,
      /* presentPats */ null,
      /* binaries */ null,
      /* unaries */ null,
      /* callsByName */ null,
      /* membersByName */ null,
      /* otherCalls */ null,
      /* otherMembers */ null,
      /* spare */ new Vec<u32>(),
      /* fns */ null,
      /* classes */ null,
      /* members */ null,
      /* props */ null,
      /* params */ null,
      /* typeParams */ null,
      /* varDecls */ null,
      /* cases */ null,
      /* enumMembers */ null,
      /* importSpecs */ null,
      /* exportSpecs */ null,
      NearbyLine.default(),
      /* stringLiterals */ null,
      /* numberLiterals */ null,
    );
  }
}

/** The arguments for starting a rule on a file. */
export class Start implements Value {
  constructor(
    readonly file: File,
    readonly rule: u16,
    readonly severity: Severity,
  ) {}
}

/** Calls `visit` with the index of each set bit, lowest first. */
export function eachBit(bits: u64, visit: (a: usize) => void): void {
  "use inline";
  while (bits !== 0n) {
    visit(ctz64(bits));
    bits &= wrapU64(bits - 1n);
  }
}

/**
 * True if `file` has anything that a rule with `on` is called with. Where this is inlined, `on` is a constant or
 * partly constant.
 */
export function hasAnyOf(file: File, on: Pinned<On>): boolean {
  "use noinline";
  const always = ON_SYMBOLS | ON_STRING_LITERALS | ON_NUMBER_LITERALS;
  if (on.hasLater() || on.has(always) || !nodeTagsIsEmpty(on.nodes)) return true;
  if (on.exprs !== 0n && (file.presentExprs() & on.exprs) !== 0n) return true;
  if (on.binaries !== 0n && (file.presentBinaries() & on.binaries) !== 0n) return true;
  if (on.unaries !== 0n && (file.presentUnaries() & on.unaries) !== 0n) return true;
  if (on.stmts !== 0n && (file.presentStmts() & on.stmts) !== 0n) return true;
  if (on.types !== 0n && (file.presentTypes() & on.types) !== 0n) return true;
  if (on.pats !== 0n && (file.presentPats() & on.pats) !== 0n) return true;
  const calls = on.callNameGroups();
  const members = on.memberNameGroups();
  const mayHaveNames = (calls[3] | members[3]) !== 0n && file.mayHaveNamesOf(on);
  if (calls[3] !== 0n && file.mayHaveNamed(ExprTag.Call, calls, mayHaveNames)) return true;
  if (members[3] !== 0n && file.mayHaveNamed(ExprTag.Dot, members, mayHaveNames)) return true;
  if (on.has(ON_OPTIONAL_CHAINS) && file.presentChained() !== 0n) return true;
  // This helps where `on` isn't a constant: most rules listen to none of these.
  if (
    on.has(
      ON_FUNCS |
        ON_CLASSES |
        ON_MEMBERS |
        ON_PROPS |
        ON_PARAMS |
        ON_TYPE_PARAMS |
        ON_VAR_DECLS |
        ON_CASES |
        ON_ENUM_MEMBERS |
        ON_IMPORT_SPECS |
        ON_EXPORT_SPECS,
    )
  ) {
    if (on.has(ON_FUNCS) && file.hir.fns.length !== 0) return true;
    if (on.has(ON_CLASSES) && file.hir.classes.length !== 0) return true;
    if (on.has(ON_MEMBERS) && file.hir.members.length !== 0) return true;
    if (on.has(ON_PROPS) && file.hir.props.length !== 0) return true;
    if (on.has(ON_PARAMS) && file.hir.params.length !== 0) return true;
    if (on.has(ON_TYPE_PARAMS) && file.hir.typeParams.length !== 0) return true;
    if (on.has(ON_VAR_DECLS) && file.hir.varDecls.length !== 0) return true;
    if (on.has(ON_CASES) && file.hir.cases.length !== 0) return true;
    if (on.has(ON_ENUM_MEMBERS) && file.hir.enumMembers.length !== 0) return true;
    if (on.has(ON_IMPORT_SPECS) && file.hir.importSpecs.length !== 0) return true;
    if (on.has(ON_EXPORT_SPECS) && file.hir.exportSpecs.length !== 0) return true;
  }
  return false;
}

/** The kinds that can be part of an optional chain. */
export const CHAINED: [ExprTag, ExprTag, ExprTag] = [ExprTag.Dot, ExprTag.Index, ExprTag.Call];

/** A rule running on a file, after `callUnordered`. */
export abstract class RuleRun {
  constructor(
    /** The parts of the rule's `ON` that are still to be called. */
    readonly enter: Wide,
    readonly exit: Wide,
    readonly finishes: boolean,
  ) {}

  abstract onEnter(node: Node): void;
  abstract onExit(node: Node): void;
  abstract finish(): void;
}

/** A rule with its options. */
export abstract class RuleInstance {
  constructor(
    readonly entry: RuleEntry,
    readonly number: u16,
  ) {}

  /** Calls all that does not depend on the order of the walk. `null`: nothing is left to be called. */
  abstract start(start: Start): RuleRun | null;
}

/** A rule's entry in the lookup by name. */
export abstract class RuleEntry {
  constructor(
    readonly meta: Pinned<Meta>,
    readonly on: Pinned<On>,
    /** Throws for options that match the schema and are wrong all the same. */
    readonly validate: ((options: Lasting<Json[]>) => void) | null,
  ) {}

  abstract build(number: u16, options: Lasting<Json[]>): RuleInstance;
}

export function nodesOf(file: File, tags: Wide): Vec<Node> {
  "use noinline";
  const all = pinned(new Vec<Node>());
  file.everyNodeOf(tags, (node, given) => {
    all.push(node);
  });
  return all.moved();
}

/** The rules that listen for each kind of node. */
class ByTag implements Value {
  constructor(
    /** In rule order. */
    readonly registered: Inline<Pinned<Vec<[Wide, u16]>>>,
    /**
     * Indexed by `NodeTags::index_of`: the start of that kind's rules in `listeners`. It has one more entry than there
     * are kinds.
     */
    readonly starts: Inline<Pinned<Vec<u16>>>,
    readonly listeners: Inline<Pinned<Vec<u16>>>,
    public tags: Wide,
  ) {}

  moved(): ByTag {
    return new ByTag(this.registered.moved(), this.starts.moved(), this.listeners.moved(), this.tags);
  }

  static default(): ByTag {
    "use inline";
    return new ByTag(
      /* registered */ new Vec<[Wide, u16]>(),
      /* starts */ new Vec<u16>(),
      /* listeners */ new Vec<u16>(),
      /* tags */ new Wide(0n, 0n),
    );
  }

  finish(this: Pinned<ByTag>): void {
    this.starts.become(vecOf(filled(NODE_TAGS_COUNT + 1, 0)));
    const all = this.registered.all();
    for (const [tags] of all) {
      this.tags = nodeTagsBitor(this.tags, tags);
      let rest = tags.and(new Wide(0xffffffffffffffffn, 0xffffffffffffn));
      const next = (): u32 | null => {
        if (!rest.isZero()) {
          const index = rest.trailingZeros();
          rest = rest.and(rest.sub(new Wide(1n, 0n)));
          return index;
        }
        return null;
      };
      for (let index = next(); index !== null; index = next()) {
        const at = index + 1;
        this.starts.room[at] = (this.starts.room[at] + 1) & 0xffff;
      }
    }
    for (let index = 0; index < NODE_TAGS_COUNT; index++) {
      const at = index + 1;
      this.starts.room[at] = (this.starts.room[at] + this.starts.room[index]) & 0xffff;
    }
    const next = pinned(this.starts.clone());
    this.listeners.become(vecOf(filled(this.starts.room[NODE_TAGS_COUNT], 0)));
    const wides = this.registered.all();
    for (const [tags, rule] of wides) {
      let rest = tags.and(new Wide(0xffffffffffffffffn, 0xffffffffffffn));
      const next2 = (): u32 | null => {
        if (!rest.isZero()) {
          const index = rest.trailingZeros();
          rest = rest.and(rest.sub(new Wide(1n, 0n)));
          return index;
        }
        return null;
      };
      for (let index = next2(); index !== null; index = next2()) {
        this.listeners.room[next.room[index]] = rule;
        next.room[index] = (next.room[index] + 1) & 0xffff;
      }
    }
  }

  /** `kind` is a node's `NodeTags::index_of`. */
  of(this: Pinned<ByTag>, kind: u8): Lasting<u16[]> {
    "use inline";
    return subarray(this.listeners.room, this.starts.room[kind], this.starts.room[kind + 1]);
  }
}

/** Calls the listeners that depend on node order. For `MIXED`, see [`run_rules`]. */
class Walk<MIXED_ extends Exact<boolean>> implements Value {
  constructor(
    readonly running: Lasting<RuleRun[]>,
    /** For each of `running`, if `MIXED`: true if it sees typescript-eslint's scopes. */
    readonly seesEslintScopes: Lasting<boolean[]>,
    readonly enter: Inline<Pinned<ByTag>>,
    readonly exit: Inline<Pinned<ByTag>>,
    readonly mixed: MIXED_,
  ) {}

  /** `kind`, here and below, is `NodeTags::index_of(node)`. */
  withEnter(this: Pinned<Walk<MIXED_>>, node: Node, kind: u8): void {
    for (const rule of this.enter.of(kind)) {
      if (this.mixed) useEslintScopes(nodeFile(node), this.seesEslintScopes[rule]);
      this.running[rule].onEnter(node);
    }
  }

  withExit(this: Pinned<Walk<MIXED_>>, node: Node, kind: u8): void {
    for (const rule of this.exit.of(kind)) {
      if (this.mixed) useEslintScopes(nodeFile(node), this.seesEslintScopes[rule]);
      this.running[rule].onExit(node);
    }
  }
}

/**
 * Sorts nested ranges into walk order: by start, then for equal starts the one that ends later first, then by rank,
 * then by index in the list. Returns each one's index in the low 32 bits.
 *
 * `starts` yields each range's start. `rest` returns the end and rank of the range at an index. Few ranges start
 * together, so the sorted numbers only have the start and the index, and `rest` is only called for those few.
 */
export function inWalkOrder(starts: Lasting<u32[]>, rest: (a: u32) => [u32, u8]): Vec<u64> {
  const count = starts.length;
  const order = pinned(scrapOfLongs().roomy(count));
  for (let i = 0; i < count; i++) {
    const start = starts[i];
    const listIndex: u64 = 0n + u64(i);
    order.push(wrapU64(u64(start) << 32n) | listIndex);
  }
  sortPart(order.room, 0, order.length, (x, y) => orderOf(x, y));
  const together = pinned(new Vec<Wide>());
  let first: usize = 0;
  let previous: u64 = 0xffffffffffffffffn;
  const end = order.length + 1;
  for (let at = 0; at < end; at++) {
    const start: u64 = at < order.length ? order.room[at] >> 32n : 0xffffffffffffffffn;
    if (start === previous) continue;
    if (at - first > 1 && first <= at && at <= order.length) {
      const run = subarray(order.room, first, at);
      together.length = 0;
      for (const item of run) {
        const [end, rank]: [u32, u8] = rest(int(item & 0xffffffffn));
        together.push(Span.new(0, end).sortKey(rank, int(item & 0xffffffffn)));
      }
      sortPart(together.room, 0, together.length, (x, y) => (x.isBelow(y) ? -1 : bitOf(y.isBelow(x))));
      const wides = together.all();
      const count = Math.min(run.length, wides.length);
      for (let i = 0; i < count; i++) {
        const sorted = wides[i];
        run[i] = wrapU64(previous << 32n) | u64(int(sorted.low & 0xffffffffn));
      }
    }
    first = at;
    previous = start as u64;
  }
  return order.moved();
}

/**
 * Enters and leaves the nodes that have listeners, without walking the tree. A file's nodes nest, so their spans
 * determine the order. Only nodes of the kinds with listeners are collected, from the vectors they're stored in, and
 * sorted. The cost depends on how many of those there are, not on the size of the file.
 */
function walkListened<MIXED_ extends boolean>(file: File, walk: Pinned<Walk<MIXED_>>): void {
  const found = pinned(new Vec<Found>());
  file.everyNodeOf(nodeTagsBitor(walk.enter.tags, walk.exit.tags), (node, kind) => {
    const span = nodeSpan(node);
    found.push(new Found(span.start, span.end, rank(node), kind & 255, node));
  });
  const order: Pinned<Vec<u64>> = inWalkOrder(mappedList<Found, u32>(found.all(), item => item.start).all(), at => {
    if (at < found.length) {
      const it = found.room[at];
      return [it.end, it.rank];
    }
    return [0, 0];
  });
  // The nodes that have been entered but not left, each with its end and kind.
  const open = pinned(new Vec<[u32, u8, Node]>());
  for (const it of order.all()) {
    const at = int(it & 0xffffffffn);
    if (at >= found.length) continue;
    const item = found.room[at];
    while (open.length > 0) {
      const end = open.room[open.length - 1][0];
      const kind = open.room[open.length - 1][1];
      const node = open.room[open.length - 1][2];
      if (end > item.start) break;
      if (node.kind === NodeKind.File) break;
      if (open.length > 0) open.pop();
      walk.withExit(node, kind);
    }
    walk.withEnter(item.node, item.kind);
    open.push([item.end, item.kind, item.node]);
  }
  while (open.length > 0) {
    const [, kind, node] = open.pop();
    walk.withExit(node, kind);
  }
}

class Found implements Value {
  constructor(
    readonly start: u32,
    readonly end: u32,
    /** Of two nodes with the same span, the one with the lower rank contains the other. */
    readonly rank: u8,
    /** `NodeTags::index_of(node)` */
    readonly kind: u8,
    readonly node: Node,
  ) {}
}

function rank(node: Node): u8 {
  return RANK_TABLE[node.kind];
}

export const EXPR_TAGS: Lasting<ExprTag[]> = [
  ExprTag.Missing,
  ExprTag.Ident,
  ExprTag.PrivateIdentifier,
  ExprTag.This,
  ExprTag.Super,
  ExprTag.Null,
  ExprTag.True,
  ExprTag.False,
  ExprTag.Number,
  ExprTag.String,
  ExprTag.BigInt,
  ExprTag.Regex,
  ExprTag.Template,
  ExprTag.TaggedTemplate,
  ExprTag.Array,
  ExprTag.Object,
  ExprTag.Fn,
  ExprTag.Class,
  ExprTag.Dot,
  ExprTag.Index,
  ExprTag.Call,
  ExprTag.New,
  ExprTag.Unary,
  ExprTag.Binary,
  ExprTag.Assign,
  ExprTag.Cond,
  ExprTag.Spread,
  ExprTag.Await,
  ExprTag.Yield,
  ExprTag.As,
  ExprTag.Satisfies,
  ExprTag.AsConst,
  ExprTag.NonNull,
  ExprTag.Instantiation,
  ExprTag.Jsx,
  ExprTag.ImportCall,
  ExprTag.ImportMeta,
  ExprTag.NewTarget,
];

/** A rule that is enabled for a file. */
export class Enabled implements Value {
  constructor(
    readonly rule: RuleInstance,
    readonly severity: Severity,
    /** Not used here. It's the caller's own index for the rule. */
    readonly place: u32,
  ) {}

  withSeverity(value: Severity): Enabled {
    "use inline";
    return new Enabled(this.rule, value, this.place);
  }
}

/**
 * Runs `rules` on `file`. Returns their reports unsorted: see [`sorted`]. `Diagnostic::rule` is an index into `rules`.
 *
 * `wants_fixes` is true if the fixes and suggestions are going to be read.
 */
export function run(file: File, rules: Lasting<Enabled[]>, wantsFixes: boolean): Records<Diagnostic> {
  file.sink.wantsFixes = wantsFixes;
  file.sink.thrown = null;
  if (file.language.rulesMissingInOxlint.length === 0) {
    runRules(file, rules, false);
  } else {
    runRules(file, rules, true);
  }
  return file.sink.diagnostics.taken().moved();
}

/**
 * The indexes into `diagnostics`, sorted by position.
 *
 * `when` is for a tool that runs its rules differently from ESLint. It has an entry per rule that overrides what the
 * rule and its reports specify. If it's empty, those apply.
 */
export function runnerSorted(diagnostics: Lasting<Diagnostic[]>, when: Lasting<When[]>): Vec<u32> {
  // Each one's start, with its index in the list in the low 32 bits.
  const count = diagnostics.length;
  const order = pinned(scrapOfLongs().roomy(count));
  for (let i = 0; i < count; i++) {
    const at: u64 = 0n + u64(i);
    order.push(wrapU64(u64(diagnostics[i].span.start) << 32n) | at);
  }
  sortPart(order.room, 0, order.length, (x, y) => orderOf(x, y));
  const sameStart = pinned(new Vec<Wide>());
  const iterator: Pinned<ChunkByMut<u64>> = new ChunkByMut<u64>(order.all(), (a, b) => a >> 32n === b >> 32n);
  for (let tied = iterator.next(); tied !== null; tied = iterator.next()) {
    if (tied.length < 2) continue;
    sameStart.length = 0;
    for (const item of tied) {
      const f = (given: u64): Wide | null => {
        const at = int(given & 0xffffffffn);
        if (at >= diagnostics.length) return null;
        const it = diagnostics[at];
        // ESLint sorts only by line and column, which leaves reports that start at the same position in the order they were
        // made: first listeners called on entering a node, outer node first, then listeners called on leaving, inner node
        // first, then reports made when the program ends, rule by rule. 51 bits.
        // The node is the reported span unless the report specifies another. A node that starts earlier is entered
        // before all nodes that start here, and left after them.
        const details = it.details;
        const named = details !== null ? details.listenedOn : null;
        const node = named !== null && when.length === 0 ? named : it.span;
        const isOuter = u64(bitOf(node.start < it.span.start));
        const end = u64(node.end);
        const rule = u64(it.rule);
        // There are fewer than 1 << 15 rules.
        const longerFirst: u64 = wrapU64(wrapU64(0xffffffffn - end) << 16n) | rule;
        const at2 = it.rule;
        const x = at2 < when.length ? when[at2] : it.when;
        let x2: u64;
        switch (x) {
          case When.Once:
            x2 = wrapU64(rule << 32n);
            break;
          case When.Entering:
            x2 = wrapU64((2n - isOuter) << 48n) | longerFirst;
            break;
          case When.EnteringBySelector:
            x2 = 0x2000000000000n | longerFirst | 0x8000n;
            break;
          case When.EnteringShorterFirst:
            x2 = 0x2000000000000n | wrapU64(end << 16n) | rule;
            break;
          case When.Leaving:
            x2 = wrapU64((3n + isOuter) << 48n) | wrapU64(end << 16n) | rule;
            break;
          case When.LeavingCodePath:
            x2 = 0x3000000000000n | wrapU64(end << 16n) | 0x8000n | rule;
            break;
          case When.AtTheEnd:
            x2 = 0x5000000000000n | wrapU64(rule << 32n) | end;
            break;
          default:
            x2 = 0x6000000000000n | longerFirst;
            break;
        }
        return new Wide(x2, 0n).shl(32).or(new Wide(u64(int(given & 0xffffffffn)), 0n));
      };
      const wide = f(item);
      if (wide === null) continue;
      sameStart.push(wide);
    }
    sortPart(sameStart.room, 0, sameStart.length, (x, y) => (x.isBelow(y) ? -1 : bitOf(y.isBelow(x))));
    const wides = sameStart.all();
    const count = Math.min(tied.length, wides.length);
    for (let i = 0; i < count; i++) {
      const sorted = wides[i];
      tied[i] = u64(int(sorted.low & 0xffffffffn));
    }
  }
  return mappedList<u64, u32>(order.all(), item => int(item & 0xffffffffn)).moved();
}

/**
 * The rows of [`On::ROWS`] that `file` has something for. `is_sort_needed(sort)` returns true if any row of
 * `On::KINDS[sort]` matters, and a sort's nodes are only grouped in that case. `needs_chains` is the same for the
 * optional chains row.
 */
function rowsOf(file: File, isSortNeeded: (a: usize) => boolean, needsChains: boolean): Lasting<u64[]> {
  const rows = filled3U64(0n);
  const add = (first: usize, bits: u64): void => {
    // `bits` covers the rows from `first` on.
    rows[Math.trunc(first / 64)] |= wrapU64(bits << u64(first % 64));
    if (!(first % 64 === 0) && 0 + Math.trunc(first / 64) + 1 < 3) {
      rows[Math.trunc(first / 64) + 1] |= bits >> u64(64 - (first % 64));
      return;
    }
  };
  add(ON_ALWAYS, 1n);
  if (isSortNeeded(0)) add(ON_KINDS[0][0], file.presentExprs());
  if (isSortNeeded(1)) add(ON_KINDS[1][0], file.presentBinaries());
  if (isSortNeeded(2)) add(ON_KINDS[2][0], file.presentUnaries());
  if (isSortNeeded(3)) add(ON_KINDS[3][0], file.presentStmts());
  if (isSortNeeded(4)) add(ON_KINDS[4][0], file.presentTypes());
  if (isSortNeeded(5)) add(ON_KINDS[5][0], file.presentPats());
  add(ON_SORTS, u64(bitOf(needsChains && file.presentChained() !== 0n)));
  add(ON_SORTS + 1, u64(bitOf(file.hir.fns.length !== 0)));
  add(ON_SORTS + 2, u64(bitOf(file.hir.classes.length !== 0)));
  add(ON_SORTS + 3, u64(bitOf(file.hir.members.length !== 0)));
  add(ON_SORTS + 4, u64(bitOf(file.hir.props.length !== 0)));
  add(ON_SORTS + 5, u64(bitOf(file.hir.params.length !== 0)));
  add(ON_SORTS + 6, u64(bitOf(file.hir.typeParams.length !== 0)));
  add(ON_SORTS + 7, u64(bitOf(file.hir.varDecls.length !== 0)));
  add(ON_SORTS + 8, u64(bitOf(file.hir.cases.length !== 0)));
  add(ON_SORTS + 9, u64(bitOf(file.hir.enumMembers.length !== 0)));
  add(ON_SORTS + 10, u64(bitOf(file.hir.importSpecs.length !== 0)));
  // After `optional_chains`, in the order of `On`'s bits.
  add(ON_SORTS + 11, u64(bitOf(file.hir.exportSpecs.length !== 0)));
  return copied3U64(rows);
}

/** Calls `visit` with the index of each row in `rows`. */
function eachRow(rows: Lasting<u64[]>, visit: (a: usize) => void): void {
  "use inline";
  for (let word = 0; word < 3; word++) {
    const bits = rows[word];
    eachBit(bits, bit => {
      visit(64 * word + bit);
    });
  }
}

/** The rules in `enabled` that `file` has something for. None of the others would be started. */
export function listening(file: File, enabled: Lasting<u64[]>): Lasting<u64[]> {
  const all = copied24U64(RULE_BITS_EMPTY);
  if (isSameList(enabled, all, (x, y) => x === y)) return copied24U64(all);
  // This checks every word of a row, even those without an enabled rule. The word count is a constant, so there's no
  // loop.
  const row = rulesLISTENS()[ON_SORTS];
  let sum: u64 = 0n;
  for (let i = 0; i < 24; i++) {
    sum |= enabled[i] & row[i];
  }
  const rows = rowsOf(
    file,
    sort => {
      const row = rulesLISTENSTOKINDS()[sort];
      let sum: u64 = 0n;
      for (let i = 0; i < 24; i++) {
        sum |= enabled[i] & row[i];
      }
      return sum !== 0n;
    },
    sum !== 0n,
  );
  eachRow(rows, row => {
    const listens = rulesLISTENS();
    if (row < 150) {
      const listensRow = listens[row];
      for (let i = 0; i < 24; i++) {
        const from = listensRow[i];
        all[i] |= from;
      }
      return;
    }
  });
  for (let i = 0; i < 24; i++) {
    const from = enabled[i];
    all[i] &= from;
  }
  return copied24U64(all);
}

/**
 * [`RuleSet::LISTENS`] for a config's rules. In a row, a rule's bit is its position among them, so a row is only as
 * long as the number of rules, and the results come out in their order.
 */
export class Listeners implements Value {
  constructor(
    /** Number of words per row. */
    readonly words: usize,
    /** All rows, one after the other. */
    readonly rows: Lasting<u64[]>,
    /** For each of `On::KINDS`: true if one of its rows has a rule. */
    readonly neededSorts: Inline<Lasting<boolean[]>, 6>,
    readonly needsChains: boolean,
  ) {}

  moved(): Listeners {
    return new Listeners(this.words, this.rows, this.neededSorts.slice(), this.needsChains);
  }

  clone(this: Pinned<Listeners>): Listeners {
    return new Listeners(this.words, this.rows.slice(), this.neededSorts.slice(), this.needsChains);
  }

  /** `numbers` has the rules' numbers in `S`, in the config's order. A number can appear several times. */
  static new(numbers: Lasting<u16[]>): Listeners {
    const words = divCeil(numbers.length, 64);
    // The last position with each number, and for each position the previous one with the same number.
    const last = pinned(vecOf(filled<usize | null>(NUMBERS, null)));
    const before = pinned(vecOf(filled<usize | null>(numbers.length, null)));
    const on = copied24U64(RULE_BITS_EMPTY);
    for (let position = 0; position < numbers.length; position++) {
      const number = numbers[position];
      if (number < last.length) {
        const old = last.room[number];
        last.room[number] = position as usize | null;
        before.room[position] = old;
        ruleBitsInsert(on, number);
      }
    }
    const rows = vecOf(filled(words * ON_ROWS, 0n)).all();
    const all = rulesLISTENS();
    for (let row = 0; row < 150; row++) {
      const fullRow = all[row];
      for (let word = 0; word < 24; word++) {
        const listening = fullRow[word];
        const on2 = on[word];
        eachBit(listening & on2, bit => {
          let next: usize | null = last.room[64 * word + bit];
          for (;;) {
            if (next === null) break;
            rows[row * words + Math.trunc(next / 64)] |= wrapU64(1n << u64(next % 64));
            next = before.room[next];
          }
        });
      }
    }
    const [first, end] = ON_KINDS[0];
    const from = first * words;
    const to = end * words;
    const anyFrom2 = anyFrom(from, to, i => rows[i] !== 0n);
    const [first2, end2] = ON_KINDS[1];
    const from2 = first2 * words;
    const to2 = end2 * words;
    const anyFrom3 = anyFrom(from2, to2, i => rows[i] !== 0n);
    const [first3, end3] = ON_KINDS[2];
    const from3 = first3 * words;
    const to3 = end3 * words;
    const anyFrom4 = anyFrom(from3, to3, i => rows[i] !== 0n);
    const [first4, end4] = ON_KINDS[3];
    const from4 = first4 * words;
    const to4 = end4 * words;
    const anyFrom5 = anyFrom(from4, to4, i => rows[i] !== 0n);
    const [first5, end5] = ON_KINDS[4];
    const from5 = first5 * words;
    const to5 = end5 * words;
    const anyFrom6 = anyFrom(from5, to5, i => rows[i] !== 0n);
    const [first6, end6] = ON_KINDS[5];
    const from6 = first6 * words;
    const to6 = end6 * words;
    const anyFrom7 = anyFrom(from6, to6, i => rows[i] !== 0n);
    const first7 = ON_SORTS as usize;
    const end7 = ON_SORTS + 1;
    const from7 = first7 * words;
    const to7 = end7 * words;
    return new Listeners(
      words,
      rows,
      /* neededSorts */ [anyFrom2, anyFrom3, anyFrom4, anyFrom5, anyFrom6, anyFrom7],
      /* needsChains */ anyFrom(from7, to7, i => rows[i] !== 0n),
    );
  }

  /** The positions of the rules that `file` has something for. None of the others would be started. */
  of(this: Pinned<Listeners>, file: File): Vec<u64> {
    if (this.words === 0) return new Vec<u64>(128);
    const rows = rowsOf(file, sort => this.neededSorts[sort], this.needsChains);
    switch (this.words) {
      case 1:
        return this.joined(rows);
      case 2:
        return this.joined2(rows);
      case 3:
        return this.joined3(rows);
      case 4:
        return this.joined4(rows);
      default: {
        const words = this.words;
        const all = pinned(vecOf(filled(words, 0n)));
        eachRow(rows, row => {
          const from = row * words;
          const to = (row + 1) * words;
          const row2 = from <= to && to <= this.rows.length ? subarray(this.rows, from, to) : null;
          const all2 = all.all();
          const all3: Lasting<u64[]> = row2 !== null ? row2 : [];
          const count = Math.min(all2.length, all3.length);
          for (let i = 0; i < count; i++) {
            const from2 = all3[i];
            all2[i] |= from2;
          }
        });
        return all.moved();
      }
    }
  }

  /** The union of the rows in `rows`, where a row has `WORDS` words. */
  joined(this: Pinned<Listeners>, rows: Lasting<u64[]>): Vec<u64> {
    const length = this.rows.length;
    const units = this.rows;
    const count = Math.trunc(length / 1);
    const all = pinned(new Vec<Lasting<u64[]>>());
    all.reserve(count);
    for (let i = 0; i < count; i++) {
      all.push(subarray(units, i * 1, (i + 1) * 1).slice());
    }
    const allRows = all.all();
    const filled1U642 = filled1U64(0n);
    eachRow(rows, row => {
      if (row < allRows.length) {
        const allRowsRow = allRows[row];
        for (let i = 0; i < 1; i++) {
          const allRowsRowFrom = allRowsRow[i];
          filled1U642[i] |= allRowsRowFrom;
        }
        return;
      }
    });
    return vecCopied<u64>(filled1U642, 128);
  }

  /** The union of the rows in `rows`, where a row has `WORDS` words. */
  joined2(this: Pinned<Listeners>, rows: Lasting<u64[]>): Vec<u64> {
    const length = this.rows.length;
    const units = this.rows;
    const count = Math.trunc(length / 2);
    const all: Lasting<u64[]> = [0n, 0n];
    eachRow(rows, row => {
      if (row < count) {
        const row2: [u64, u64] = [units[row * 2], units[row * 2 + 1]];
        const all2: Lasting<u64[]> = [row2[0], row2[1]];
        for (let i = 0; i < 2; i++) {
          const from2 = all2[i];
          all[i] |= from2;
        }
        return;
      }
    });
    return vecCopied<u64>(all, 128);
  }

  /** The union of the rows in `rows`, where a row has `WORDS` words. */
  joined3(this: Pinned<Listeners>, rows: Lasting<u64[]>): Vec<u64> {
    const length = this.rows.length;
    const units = this.rows;
    const count = Math.trunc(length / 3);
    const all = pinned(new Vec<Lasting<u64[]>>());
    all.reserve(count);
    for (let i = 0; i < count; i++) {
      all.push(subarray(units, i * 3, (i + 1) * 3).slice());
    }
    const allRows = all.all();
    const filled3U642 = filled3U64(0n);
    eachRow(rows, row => {
      if (row < allRows.length) {
        const allRowsRow = allRows[row];
        for (let i = 0; i < 3; i++) {
          const allRowsRowFrom = allRowsRow[i];
          filled3U642[i] |= allRowsRowFrom;
        }
        return;
      }
    });
    return vecCopied<u64>(filled3U642, 128);
  }

  /** The union of the rows in `rows`, where a row has `WORDS` words. */
  joined4(this: Pinned<Listeners>, rows: Lasting<u64[]>): Vec<u64> {
    const length = this.rows.length;
    const units = this.rows;
    const count = Math.trunc(length / 4);
    const all: Lasting<u64[]> = [0n, 0n, 0n, 0n];
    eachRow(rows, row => {
      if (row < count) {
        const row2: [u64, u64, u64, u64] = [units[row * 4], units[row * 4 + 1], units[row * 4 + 2], units[row * 4 + 3]];
        const all2: Lasting<u64[]> = [row2[0], row2[1], row2[2], row2[3]];
        for (let i = 0; i < 4; i++) {
          const from2 = all2[i];
          all[i] |= from2;
        }
        return;
      }
    });
    return vecCopied<u64>(all, 128);
  }
}

/**
 * `MIXED` means that, with an oxlint config, some of the rules are ones that oxlint lacks. Those see
 * typescript-eslint's scopes and the others see oxc's, so the file is told [which](File::use_eslint_scopes) before
 * each rule is called.
 */
function runRules<MIXED_ extends Exact<boolean>>(file: File, rules: Lasting<Enabled[]>, mixed: MIXED_): void {
  const running = pinned(roomy<RuleRun>(rules.length));
  const seesEslintScopes = pinned(new Vec<boolean>());
  for (let i = 0; i < rules.length; i++) {
    const enabled = rules[i];
    if (enabled.severity === Severity.Off) continue;
    let usesEslintScopes: boolean = mixed;
    if (usesEslintScopes) {
      const lacking = file.language.rulesMissingInOxlint;
      const { meta } = enabled.rule.entry;
      usesEslintScopes = lacking.all().some(x => x.plugin === meta.plugin && x.name === meta.name);
    }
    if (mixed) useEslintScopes(file, usesEslintScopes);
    const run = enabled.rule.start(new Start(file, i & 0xffff, enabled.severity));
    if (run !== null) {
      running.push(run);
      if (mixed) seesEslintScopes.push(usesEslintScopes);
    }
  }
  const enter = pinned(ByTag.default());
  const exit = pinned(ByTag.default());
  const all = running.all();
  for (let i = 0; i < all.length; i++) {
    const { enter: entered, exit: left } = all[i];
    if (!nodeTagsIsEmpty(entered)) enter.registered.push([entered, i & 0xffff]);
    if (!nodeTagsIsEmpty(left)) exit.registered.push([left, i & 0xffff]);
  }
  if (enter.registered.length !== 0 || exit.registered.length !== 0) {
    enter.finish();
    exit.finish();
    const listeners = pinned(new Walk<MIXED_>(running.all(), seesEslintScopes.all(), enter.moved(), exit.moved(), mixed));
    walkListened(file, listeners);
  }
  const runss = running.all();
  for (let i = 0; i < runss.length; i++) {
    if (mixed) useEslintScopes(file, seesEslintScopes.room[i]);
    runss[i].finish();
  }
  if (mixed) {
    useEslintScopes(file, false);
  }
}

class Room193U32 implements Value {
  constructor(readonly all: Inline<Lasting<u32[]>, 193>) {}
}

class Room257U32 implements Value {
  constructor(readonly all: Inline<Lasting<u32[]>, 257>) {}
}

class Room27U32 implements Value {
  constructor(readonly all: Inline<Lasting<u32[]>, 27>) {}
}

class Room28U32 implements Value {
  constructor(readonly all: Inline<Lasting<u32[]>, 28>) {}
}

class Room32U32 implements Value {
  constructor(readonly all: Inline<Lasting<u32[]>, 32>) {}
}

class Room77U32 implements Value {
  constructor(readonly all: Inline<Lasting<u32[]>, 77>) {}
}
