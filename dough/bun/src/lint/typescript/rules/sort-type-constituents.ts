"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { type Bytes, isText } from "../../../../rust/bytes.ts";
import { orderOf, unreachable } from "../../../../rust/core.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { ch, int, letters } from "dough";
import { orderUtf16 } from "../../../bun-core/string/immutable.ts";
import { localeCompareNumericBase } from "../../../bun-core/string/immutable/icu-collation.ts";
import { mergeSortSliceBy } from "../../../collections/index-sort.ts";
import type { Alias } from "../../ast/decl.ts";
import type { Iter, List } from "../../ast/index.ts";
import { StmtKindTag } from "../../ast/stmt.ts";
import { TypeKindTag, TypeNode, TypeTag } from "../../ast/ty.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx, Report } from "../../context.ts";
import { type Fix, fixerReplace2 } from "../../fix.ts";
import { filled12U32 } from "../../members.ts";
import { objectBoolOr, objectGet, optionsObject } from "../../options.ts";
import { Fixable, Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { commentsAfter_TyTypeNode, commentsBefore_TyTypeNode } from "../../tokens/index.ts";
import { typeNodeRequiresParentheses } from "../../utils/ts-utils/misc.ts";
import { Keyword } from "../../../sema/hir.ts";
import { type Json, jsonAsArray, jsonAsStr } from "../../../sema/json.ts";

const enum Group {
  Conditional,
  Function,
  Import,
  Intersection,
  Keyword,
  Nullish,
  Literal,
  Named,
  Object,
  Operator,
  Tuple,
  Union,
}

const GROUP_DEFAULT_ORDER: Lasting<Group[]> = [
  Group.Named,
  Group.Keyword,
  Group.Operator,
  Group.Literal,
  Group.Function,
  Group.Import,
  Group.Conditional,
  Group.Object,
  Group.Tuple,
  Group.Intersection,
  Group.Union,
  Group.Nullish,
];

const SORT_TYPE_CONSTITUENTS_GROUP_DEFAULT_ORDER_AT_HAND: Inline<Lasting<Group[]>, 12> = GROUP_DEFAULT_ORDER.slice();

/** Enforce constituents of a type union/intersection to be sorted alphabetically. */
export class SortTypeConstituents implements Value {
  constructor(
    readonly isCaseSensitive: boolean,
    readonly checksIntersections: boolean,
    readonly checksUnions: boolean,
    /** Each `Group`'s index in `groupOrder`, or `u32::MAX` if it isn't listed. */
    readonly positions: Inline<Lasting<u32[]>, 12>,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.typescript("sort-type-constituents", Kind.Suggestion).withFixable(Fixable.Code).getHasSuggestions().deprecated();
  }

  static get ON(): Pinned<On> {
    return On.new().withTypes([TypeTag.Intersection, TypeTag.Union]);
  }

  position(this: Pinned<SortTypeConstituents>, ty: TypeNode): u32 {
    "use inline";
    const group = groupOf(ty);
    return group !== null ? this.positions[group] : 0xffffffff;
  }

  compare(this: Pinned<SortTypeConstituents>, a: TypeNode, b: TypeNode): int {
    const order = orderOf(this.position(a), this.position(b));
    if (order !== 0) return order;
    const a2 = a.text();
    const b2 = b.text();
    if (this.isCaseSensitive) return orderUtf16(a2, b2);
    const order2 = localeCompareNumericBase(a2, b2);
    return order2 !== 0 ? order2 : orderUtf16(a2, b2);
  }

  check(this: Pinned<SortTypeConstituents>, ty: TypeNode, cx: Pinned<Cx<Pinned<SortTypeConstituents>>>): void {
    const kind = ty.kind();
    let types: List<TypeNode>;
    let isIntersection: boolean;
    if (kind.kind === TypeKindTag.Union) {
      types = kind.value;
      isIntersection = false;
    } else if (kind.kind === TypeKindTag.Intersection) {
      types = kind.value;
      isIntersection = true;
    } else {
      return;
    }
    const types2 = types;
    const isIntersection22 = isIntersection;
    // A stable sort is a no-op if no constituent is greater than the next.
    const iterator: Pinned<Iter<TypeNode>> = types2.iter();
    const iterator2: Pinned<Iter<TypeNode>> = types2.iter();
    const all = pinned(new Vec<TypeNode>());
    let count = 0;
    for (let next: TypeNode | null = iterator.next(TypeNode); next !== null; next = iterator.next(TypeNode)) {
      if (!(count++ >= 1)) continue;
      all.push(next);
    }
    const typeNodes = all.all();
    let found: boolean = true;
    let count2 = 0;
    for (let next: TypeNode | null = iterator2.next(TypeNode); next !== null; next = iterator2.next(TypeNode)) {
      if (count2 >= typeNodes.length) break;
      const i = count2++;
      if (this.compare(next, typeNodes[i]) === 1) {
        found = false;
        break;
      }
    }
    if (found) return;
    const parent = ty.parent();
    let alias: Alias | null;
    if (parent.kind === NodeKind.Stmt) {
      const parent2 = parent.value;
      const kind = parent2.kind();
      if (kind.kind === StmtKindTag.TypeAlias) alias = kind.value;
      else alias = null;
    } else {
      alias = null;
    }
    const report2: Pinned<Report> =
      alias !== null ? pinned(cx.report(ty, NOT_SORTED_NAMED).data("name", alias.getName())) : pinned(cx.report(ty, NOT_SORTED));
    const report = pinned(report2.data("type", isIntersection22 ? "Intersection" : "Union"));
    let reportLives = true;
    try {
      const fix = (fixer: File): Pinned<Fix> => {
        const sorted = types2.collect(TypeNode);
        mergeSortSliceBy(sorted.all(), (a, b) => this.compare(a, b));
        const replacement = pinned(new Buf());
        const typeNodes = sorted.all();
        for (let i = 0; i < typeNodes.length; i++) {
          const constituent = typeNodes[i];
          if (i > 0) replacement.add(isIntersection22 ? letters(" & ") : letters(" | "));
          const text = constituent.text();
          const needsParentheses =
            typeNodeRequiresParentheses(constituent, text) || (isIntersection22 && constituent.tag() === TypeTag.Union);
          if (needsParentheses) replacement.push(ch("("));
          replacement.add(text);
          if (needsParentheses) replacement.push(ch(")"));
        }
        return fixerReplace2<TypeNode, Pinned<Buf>>(fixer, ty, replacement);
      };
      const file = cx.base.file;
      if (
        types2.some(
          TypeNode,
          it => commentsBefore_TyTypeNode(file, it).sizeHint()[0] + commentsAfter_TyTypeNode(file, it).sizeHint()[0] > 0,
        )
      ) {
        reportLives = false;
        report.suggest(SUGGEST_FIX, fix).drop();
        return;
      }
      reportLives = false;
      report.fix(fix).drop();
      return;
    } finally {
      if (reportLives) report.drop();
    }
  }

  static new(options: Lasting<Json[]>): SortTypeConstituents {
    const object = optionsObject(options, 0);
    const positions = filled12U32(0xffffffff);
    const json = objectGet(object, "groupOrder");
    const names = json !== null ? jsonAsArray(json) : null;
    if (names !== null) {
      for (let at = 0; at < names.length; at++) {
        const name = names[at];
        const str = jsonAsStr(name);
        const group = str !== null ? groupNamed(str) : null;
        if (group !== null) positions[group] = Math.min(positions[group], at >>> 0);
      }
    } else {
      for (let at = 0; at < 12; at++) {
        const group = SORT_TYPE_CONSTITUENTS_GROUP_DEFAULT_ORDER_AT_HAND[at];
        positions[group] = Math.min(positions[group], at >>> 0);
      }
    }
    return new SortTypeConstituents(
      /* isCaseSensitive */ objectBoolOr(object, "caseSensitive", false),
      /* checksIntersections */ objectBoolOr(object, "checkIntersections", true),
      /* checksUnions */ objectBoolOr(object, "checkUnions", true),
      positions.slice(),
    );
  }

  narrow(this: Pinned<SortTypeConstituents>, given: File): On {
    let on: Pinned<On> = On.new();
    if (this.checksIntersections) on = on.withTypes([TypeTag.Intersection]);
    if (this.checksUnions) on = on.withTypes([TypeTag.Union]);
    return on.copy();
  }

  onTy(this: Pinned<SortTypeConstituents>, ty: TypeNode, cx: Pinned<Cx<Pinned<SortTypeConstituents>>>): void {
    this.check(ty, cx);
  }

  start(this: Pinned<SortTypeConstituents>, given: File): true | null {
    return true;
  }
}

const NOT_SORTED: Message = Message.new("notSorted", "{{type}} type constituents must be sorted.");
const NOT_SORTED_NAMED: Message = Message.new("notSortedNamed", "{{type}} type {{name}} constituents must be sorted.");
const SUGGEST_FIX: Message = Message.new("suggestFix", "Sort constituents of type (removes all comments).");

function groupNamed(name: Bytes): Group | null {
  if (isText(name, "conditional")) return Group.Conditional;
  if (isText(name, "function")) return Group.Function;
  if (isText(name, "import")) return Group.Import;
  if (isText(name, "intersection")) return Group.Intersection;
  if (isText(name, "keyword")) return Group.Keyword;
  if (isText(name, "nullish")) return Group.Nullish;
  if (isText(name, "literal")) return Group.Literal;
  if (isText(name, "named")) return Group.Named;
  if (isText(name, "object")) return Group.Object;
  if (isText(name, "operator")) return Group.Operator;
  if (isText(name, "tuple")) return Group.Tuple;
  if (isText(name, "union")) return Group.Union;
  return null;
}

/** Upstream's `getGroup`. */
function groupOf(ty: TypeNode): Group | null {
  const kind = ty.kind();
  let group: Group;
  switch (kind.kind) {
    case TypeKindTag.Cond:
      group = Group.Conditional;
      break;
    case TypeKindTag.Fn:
      group = Group.Function;
      break;
    case TypeKindTag.Import:
      if (!kind.isTypeof) {
        group = Group.Import;
        break;
      }
      if (kind.isTypeof as boolean) {
        group = Group.Operator;
        break;
      }
      unreachable();
    case TypeKindTag.Intersection:
      group = Group.Intersection;
      break;
    case TypeKindTag.Keyword:
      if (kind.value === Keyword.Null || kind.value === Keyword.Undefined || kind.value === Keyword.Void) {
        group = Group.Nullish;
        break;
      }
      group = Group.Keyword;
      break;
    case TypeKindTag.StringLit:
    case TypeKindTag.NumberLit:
    case TypeKindTag.BigIntLit:
    case TypeKindTag.BoolLit:
    case TypeKindTag.Template:
      group = Group.Literal;
      break;
    case TypeKindTag.Array:
    case TypeKindTag.IndexedAccess:
    case TypeKindTag.Infer:
    case TypeKindTag.Ref:
      group = Group.Named;
      break;
    case TypeKindTag.Mapped:
    case TypeKindTag.Object:
      group = Group.Object;
      break;
    case TypeKindTag.Keyof:
      group = Group.Operator;
      break;
    case TypeKindTag.Readonly:
      group = Group.Operator;
      break;
    case TypeKindTag.UniqueSymbol:
      group = Group.Operator;
      break;
    case TypeKindTag.Unique:
      group = Group.Operator;
      break;
    case TypeKindTag.Typeof:
      group = Group.Operator;
      break;
    case TypeKindTag.Tuple:
      group = Group.Tuple;
      break;
    case TypeKindTag.Union:
      group = Group.Union;
      break;
    case TypeKindTag.Error:
    case TypeKindTag.Heritage:
    case TypeKindTag.Predicate:
      return null;
  }
  return group;
}
