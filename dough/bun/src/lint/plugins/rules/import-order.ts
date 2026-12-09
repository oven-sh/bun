"use on demand";
"use among threads";
import { Buf, concat } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesNear, cut, endsWithText, isSame, isText, startsWithText } from "../../../../rust/bytes.ts";
import { isSomeAnd, orderOf, unreachable } from "../../../../rust/core.ts";
import { numberMax, orderOfTexts } from "../../../../rust/formatting.ts";
import { orderOfFloats } from "../../../../rust/integers.ts";
import { anyFrom } from "../../../../rust/lists.ts";
import { Records, reverseRecords } from "../../../../rust/records.ts";
import { Vec, filled, partitionPoint, pinned, reversePart, roomy, vecOf } from "../../../../rust/vec.ts";
import { bitOf, ch, floatOf, int, letters, rawEquals, subarray, u64, wrapU64 } from "dough";
import { immutableCountChar, orderUtf16, split } from "../../../bun-core/string/immutable.ts";
import { isAllJsWhitespace, trimJsWhitespaceEnd } from "../../../bun-core/string/immutable/whitespace.ts";
import { mergeSortIndices, sortSliceByKey2 } from "../../../collections/index-sort.ts";
import { u32AndU32AndBoolCmpOrd2, u32Cmp } from "../../../common/answers.ts";
import { OfBytesAndImportOrderImportKind, OfU32AndU32AndBoolean3 } from "../../../common/manuals.ts";
import { ownNext } from "../../../common/traits.ts";
import { ExportSpec, ImportEqualsTargetKind, ImportSpec, type Key, KeyKindTag, Prop } from "../../ast/decl.ts";
import { Expr, ExprKindTag } from "../../ast/expr.ts";
import { type Iter, type List, body, ident, slice as astSlice } from "../../ast/index.ts";
import type { Ident, Name as AstNameName } from "../../ast/name.ts";
import { nodeSpan } from "../../ast/node.ts";
import { PatKindTag, PatProp, PatTag } from "../../ast/pat.ts";
import { Stmt, StmtKindTag, StmtTag, VarDecl } from "../../ast/stmt.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerHasDirectiveOrDocBefore, fixerInsertAfter, fixerRemove, fixerReplace } from "../../fix.ts";
import type { Minimatch } from "../../glob.ts";
import { collectSortedByKey3 } from "../../index.ts";
import { Parser } from "../../language.ts";
import { global } from "../../linter/globals/index.ts";
import {
  objectArray,
  objectBool,
  objectBoolOr,
  objectGet,
  objectHas,
  objectObject,
  objectOf,
  objectStr,
  optionsObject,
} from "../../options.ts";
import { globForPathGroup, globMatches } from "../import-minimatch.ts";
import { ImportType, ImportTypes, importTypeNamed } from "../import-type.ts";
import { Fixable, Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import { type File, groupedExpr } from "../../runner.ts";
import { ScopeKind, nodeScope } from "../../semantic/index.ts";
import { lineOf, lineSpan, lineText } from "../../source.ts";
import { Span } from "../../span.ts";
import { TokenKind, type TokensToken, lastToken_SpanSpan, tokenAfter, tokenBefore, tokensAfter, tokensBefore } from "../../tokens/index.ts";
import { arraySortBy } from "../../utils/array.ts";
import { continuesStatement } from "../../utils/ast-utils.ts";
import { toLowerCase } from "../../utils/text.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import { ChunkByMut } from "../../../model/core/slice/iter.ts";
import { type FxHasher } from "../../../model/rustc-hash.ts";
import { HashMap } from "../../../model/std/collections/hash/map.ts";
import { Chain, ExprTag, FLAGS_TYPE_ONLY, type Name as SemaHirName, PropKind } from "../../../sema/hir.ts";
import { type Json, jsonAsArray, jsonAsStr } from "../../../sema/json.ts";

function filled10U32(x: u32): Lasting<u32[]> {
  "use inline";
  return pinned(new Room10U32(new Array<u32>(10).fill(x))).all;
}

export function importKindEq(self: ImportKind, other: ImportKind): boolean {
  return self === other;
}

/** Enforce a convention in module import order. */
export class Order implements Value {
  constructor(
    readonly newlinesBetween: Newlines,
    readonly newlinesBetweenTypes: Newlines,
    /** `pathGroupsExcludedImportTypes`, with one bit per `ImportType`. */
    readonly excluded: u16,
    /** `sortTypesGroup`, if `type` is one of the groups. */
    readonly sortsTypesGroup: boolean,
    readonly consolidatesIslands: boolean,
    readonly named: Named,
    readonly alphabetize: Alphabetize,
    readonly distinctGroup: boolean,
    readonly warnOnUnassignedImports: boolean,
    /** The rank of every `ImportType` except the last. */
    readonly groups: Inline<Lasting<number[]>, 9>,
    readonly isTypeInGroups: boolean,
    readonly pathGroups: Inline<Pinned<Vec<PathGroup>>>,
    readonly maxPosition: number,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.Import, "order", Kind.Suggestion).withFixable(Fixable.Code).getNeedsModules().reportsAtTheEnd();
  }

  static get ON(): Pinned<On> {
    return On.new().finish().varDecls().withStmts([StmtTag.ExportNamed]);
  }

  static new(options: Lasting<Json[]>): Order {
    const options2 = optionsObject(options, 0);
    const newlinesBetween = newlinesOf(objectStr(options2, "newlines-between")) ?? Newlines.Ignore;
    const has2 = objectHas(options2, "groups");
    let configuredGroups: Pinned<Vec<Pinned<Vec<ImportType>>>>;
    if (has2) {
      const all = objectArray(options2, "groups");
      const vec = pinned(new Vec<Pinned<Vec<ImportType>>>());
      vec.reserve(all.length);
      for (const item of all) {
        const jsons = jsonAsArray(item);
        const items: Lasting<Json[]> = jsons !== null ? jsons : [item];
        const vec2 = pinned(new Vec<ImportType>());
        for (const item of items) {
          const name = jsonAsStr(item);
          if (name === null) continue;
          const importType = importTypeNamed(name);
          if (importType === null) continue;
          vec2.push(importType);
        }
        vec.push(vec2);
      }
      configuredGroups = vec;
    } else {
      configuredGroups = vecOf([
        vecOf([ImportType.Builtin]),
        vecOf([ImportType.External]),
        vecOf([ImportType.Parent]),
        vecOf([ImportType.Sibling]),
        vecOf([ImportType.Index]),
      ]);
    }
    const groups = filled(9, floatOf(0x7ff8000000000000n));
    const all = configuredGroups.all();
    for (let index = 0; index < all.length; index++) {
      const group = all[index];
      for (const it of group.all()) if (it < 9) groups[it] = index * 2;
    }
    const x = groups[8];
    const isTypeInGroups = rawEquals(x, x);
    for (let i = 0; i < 9; i++) {
      const group = groups[i];
      if (rawEquals(group, group)) continue;
      groups[i] = configuredGroups.length * 2;
    }
    const excludedOption = objectGet(options2, "pathGroupsExcludedImportTypes");
    let excluded: Pinned<Vec<ImportType>>;
    if (excludedOption !== null) {
      // `convertGroupsToRanks`
      const jsons = jsonAsArray(excludedOption);
      const items: Lasting<Json[]> = jsons !== null ? jsons : [excludedOption];
      const vec = pinned(new Vec<ImportType>());
      for (const item of items) {
        const name = jsonAsStr(item);
        if (name === null) continue;
        const importType = importTypeNamed(name);
        if (importType === null) continue;
        vec.push(importType);
      }
      excluded = vec;
    } else {
      excluded = vecOf([ImportType.Builtin, ImportType.External, ImportType.Object]);
    }
    const named = objectObject(options2, "named");
    const alphabetize = objectObject(options2, "alphabetize");
    const groupsOf = pathGroupsOf(objectArray(options2, "pathGroups"));
    const [pathGroups, maxPosition] = groupsOf;
    const newlinesBetweenTypes = newlinesOf(objectStr(options2, "newlines-between-types")) ?? newlinesBetween;
    const importTypes = excluded.all();
    let sum: u16 = 0;
    for (const importType of importTypes) sum |= (1 << importType) & 0xffff;
    const sortsTypesGroup = isTypeInGroups && objectBoolOr(options2, "sortTypesGroup", false);
    const consolidatesIslands = objectStr(options2, "consolidateIslands") === "inside-groups";
    const key = "import";
    const import_ = objectBool(options2, "named") ?? objectBool(named, key) ?? objectBool(named, "enabled") ?? false;
    const key2 = "export";
    const export_ = objectBool(options2, "named") ?? objectBool(named, key2) ?? objectBool(named, "enabled") ?? false;
    const key3 = "require";
    const require = objectBool(options2, "named") ?? objectBool(named, key3) ?? objectBool(named, "enabled") ?? false;
    const key4 = "cjsExports";
    const cjsExports = objectBool(options2, "named") ?? objectBool(named, key4) ?? objectBool(named, "enabled") ?? false;
    const namedStr = objectStr(named, "types");
    return new Order(
      newlinesBetween,
      newlinesBetweenTypes,
      /* excluded */ sum,
      sortsTypesGroup,
      consolidatesIslands,
      new Named(
        import_,
        export_,
        require,
        cjsExports,
        namedStr !== null && namedStr === "types-first"
          ? NamedTypes.First
          : namedStr !== null && namedStr === "types-last"
            ? NamedTypes.Last
            : NamedTypes.Mixed,
      ),
      new Alphabetize(
        directionOf(objectStr(alphabetize, "order")),
        directionOf(objectStr(alphabetize, "orderImportKind")),
        objectBoolOr(alphabetize, "caseInsensitive", false),
      ),
      /* distinctGroup */ objectBoolOr(options2, "distinctGroup", true),
      /* warnOnUnassignedImports */ objectBoolOr(options2, "warnOnUnassignedImports", false),
      groups.slice(),
      isTypeInGroups,
      pathGroups.moved(),
      maxPosition,
    );
  }

  narrow(this: Pinned<Order>, file: File): On {
    let on: Pinned<On> = On.new();
    const hasExports = this.named.cjsExports && file.hasExprs([ExprTag.Assign]);
    if (hasExports || file.hasStmtsStmtStmtTagAndStmtStmtTag([StmtTag.Import, StmtTag.ImportEquals]) || file.hasExprs([ExprTag.Call]))
      on = on.finish();
    if (this.named.require) on = on.varDecls();
    if (this.named.export_) on = on.withStmts([StmtTag.ExportNamed]);
    return on.copy();
  }

  onStmt(this: Pinned<Order>, statement: Stmt, cx: Pinned<Cx<Pinned<Order>>>): void {
    this.checkNamesOfExport(statement, cx);
  }

  onVarDecl(this: Pinned<Order>, declaration: VarDecl, cx: Pinned<Cx<Pinned<Order>>>): void {
    this.checkNamesOfRequire(declaration, cx);
  }

  finish(this: Pinned<Order>, cx: Pinned<Cx<Pinned<Order>>>): void {
    this.check(cx);
  }

  static kindOf(cx: Pinned<Cx<Pinned<Order>>>, isType: boolean): ImportKind {
    "use inline";
    if (cx.base.file.language.parser === Parser.Espree) return ImportKind.Undefined;
    if (isType) return ImportKind.Type;
    return ImportKind.Value;
  }

  /** `computeRank`. Returns `null` if the import isn't registered. */
  rankOf(this: Pinned<Order>, value: Bytes, entryType: EntryType, isTypeOnly: boolean, types: Pinned<ImportTypes>): number | null {
    const isInTypeGroup = isTypeOnly && this.isTypeInGroups;
    const importType =
      entryType === EntryType.ImportObject
        ? ImportType.Object
        : isInTypeGroup && !this.sortsTypesGroup
          ? ImportType.Type
          : types.ofName(value, (entryType as EntryType) === EntryType.Require);
    const hasPathRank =
      (this.excluded & ((1 << importType) & 0xffff)) === 0 && !(isInTypeGroup && (this.excluded & ((1 << ImportType.Type) & 0xffff)) !== 0);
    let pathGroupRank: number | null;
    if (hasPathRank) {
      const f = (): number | null => {
        const group = this.pathGroups.all().find(item => globMatches(item.glob, value)) ?? null;
        if (group === null) return null;
        const at = group.group;
        if (at >= 9) return null;
        return this.groups[at] + group.position / this.maxPosition;
      };
      pathGroupRank = f();
    } else {
      pathGroupRank = null;
    }
    const x = pathGroupRank ?? (importType < 9 ? this.groups[importType] : null);
    if (x === null) return null;
    let rank = x;
    if (isTypeOnly && this.sortsTypesGroup) rank = this.groups[8] + rank / 10;
    if (entryType === EntryType.Require) rank += 100;
    return rank !== -1 ? rank : null;
  }

  check(this: Pinned<Order>, cx: Pinned<Cx<Pinned<Order>>>): void {
    const file = cx.base.file;
    if (this.named.cjsExports) this.checkCjsExports(cx);
    const types = ImportTypes.of(file);
    if (types === null) return;
    this.checkBlock(body(file), true, types, cx);
    for (const item of file.stmtsOf(StmtTag.Module)) {
      const statement = Stmt.fromRaw(file, item);
      const kind = statement.kind();
      if (kind.kind === StmtKindTag.Module) {
        const module = kind.value;
        this.checkBlock(module.innermost().body(), false, types, cx);
      }
    }
  }

  /** Checks the imports of a `Program` or a `TSModuleBlock`. */
  checkBlock(this: Pinned<Order>, body: List<Stmt>, isProgram: boolean, types: Pinned<ImportTypes>, cx: Pinned<Cx<Pinned<Order>>>): void {
    const file = cx.base.file;
    const imported = pinned(new Records<Entry>());
    let count = 0;
    for (const statement of body.each(Stmt)) {
      const i = count++;
      const root = statement.span();
      const register = ([node, whole]: [Span, Span], name: Bytes, entryType: EntryType, kind: ImportKind): void => {
        // `whole`: the span that decides whether the entry is multiline.
        const value = entryType === EntryType.ImportObject ? NOTHING : name;
        const rank = this.rankOf(value, entryType, kind === ImportKind.Type, types);
        if (rank !== null) {
          imported.push(
            new Entry(
              node,
              root,
              /* index */ i,
              { kind: CowKind.Borrowed, value },
              { kind: CowKind.Borrowed, value: name },
              /* alias */ null,
              entryType,
              kind,
              /* isTypeExport */ false,
              rank,
              /* isMultiline */ lineOf(file, whole.start) !== lineOf(file, whole.end),
            ),
          );
          return;
        }
      };
      const kind = statement.kind();
      switch (kind.kind) {
        case StmtKindTag.Import: {
          const import_ = kind.value;
          if (canBeCrossed(statement) || this.warnOnUnassignedImports) {
            const name = import_.spec().bytes();
            register([root, root], name, EntryType.Import, Order.kindOf(cx, import_.isTypeOnly()));
            if (this.named.import_) {
              const all = pinned(new Records<Entry>());
              for (const it of import_.named().each(ImportSpec)) {
                const alias = it.isRenamed() ? it.local().bytes() : null;
                const kind = Order.kindOf(cx, it.isTypeOnly());
                all.push(this.namedEntry(it.span(), [importOrderNameOf(it.imported()), alias], EntryType.Import, kind));
              }
              this.checkNames(all, cx);
            }
            continue;
          }
          break;
        }
        case StmtKindTag.ImportEquals: {
          const import_ = kind.value;
          if (!statement.isExported()) {
            const kind = Order.kindOf(cx, (import_.flags() & FLAGS_TYPE_ONLY) !== 0);
            const target = import_.target();
            switch (target.kind) {
              case ImportEqualsTargetKind.Require:
                if (target.value !== null) {
                  const name = target.value;
                  register([root, root], name.bytes(), EntryType.Import, kind);
                  break;
                }
                if (target.value === null) break;
                unreachable();
              case ImportEqualsTargetKind.Entity: {
                const entity = target.value;
                const entityFile = entity.file;
                const [from2, to]: [usize, usize] = entity.names.range();
                const names: Lasting<SemaHirName[]> =
                  from2 <= to && to <= entityFile.hir.names.length ? subarray(entityFile.hir.names, from2, to) : [];
                let first: Ident | null = null;
                for (const name of names) {
                  first = ident(entityFile, name.text, name.pos());
                  break;
                }
                const file2 = entity.file;
                const [from3, to2]: [usize, usize] = entity.names.range();
                const names2: Lasting<SemaHirName[]> =
                  from3 <= to2 && to2 <= file2.hir.names.length ? subarray(file2.hir.names, from3, to2) : [];
                let last: Ident | null = null;
                for (let i2 = names2.length - 1; i2 >= 0; i2--) {
                  const name = names2[i2];
                  last = ident(file2, name.text, name.pos());
                  break;
                }
                if (first !== null && last !== null) {
                  const entity = astSlice(file, Span.new(first.start, last.span().end));
                  register([root, root], entity, EntryType.ImportObject, kind);
                }
                break;
              }
            }
            continue;
          }
          break;
        }
        case StmtKindTag.Var: {
          const declarations = kind.value;
          if (isProgram && !statement.isExported()) {
            for (const declaration of declarations.each(VarDecl)) {
              const init = declaration.init();
              if (init === null) continue;
              const staticRequire = staticRequireIn(init);
              if (staticRequire !== null) {
                const [call, name] = staticRequire;
                // `importNode.parent.parent.type === "VariableDeclaration"`
                const whole = call.eq2(init) ? root : call.span();
                register([call.span(), whole], name.bytes(), EntryType.Require, ImportKind.Undefined);
              }
            }
            continue;
          }
          break;
        }
      }
    }
    if (imported.length === 0) return;
    if (this.newlinesBetween !== Newlines.Ignore || this.newlinesBetweenTypes !== Newlines.Ignore) this.checkNewlines(imported.all(), cx);
    if (this.alphabetize.order !== Direction.Ignore) this.withAlphabetize(imported.all());
    this.reportOutOfOrder(imported, Category.Import, body, cx);
  }

  /** `makeNewlinesBetweenReport` */
  checkNewlines(this: Pinned<Order>, imported: Lasting<Entry[]>, cx: Pinned<Cx<Pinned<Order>>>): void {
    const file = cx.base.file;
    const sortsTypes = this.sortsTypesGroup;
    const consolidates =
      this.consolidatesIslands &&
      (this.newlinesBetween === Newlines.AlwaysAndInsideGroups || this.newlinesBetweenTypes === Newlines.AlwaysAndInsideGroups);
    const count = Math.min(imported.length, imported.length - 1);
    for (let i = 0; i < count; i++) {
      const previous = imported[i];
      const current = imported[1 + i];
      const from = (lineOf(file, previous.node.end) + 1) >>> 0;
      const to = lineOf(file, current.node.start);
      const hasEmptyLines = anyFrom(from, to, i2 => isAllJsWhitespace(lineText(file, i2)));
      const isStartOfDistinctGroup = current.rank - 1 >= previous.rank;
      const isTypeOnly = current.importKind === ImportKind.Type;
      const isNextToOtherKind = isTypeOnly !== (previous.importKind === ImportKind.Type) && sortsTypes;
      const isTypeOnly2 = isTypeOnly && sortsTypes;
      const isEitherMultiline = previous.isMultiline || current.isMultiline;
      // If the two options conflict, `consolidateIslands` wins.
      const it = this.newlinesBetween;
      const between = it === Newlines.Never && sortsTypes && consolidates && isEitherMultiline ? Newlines.AlwaysAndInsideGroups : it;
      const newlinesBetweenTypes = this.newlinesBetweenTypes;
      const betweenTypes =
        newlinesBetweenTypes === Newlines.Never && sortsTypes && consolidates && (isNextToOtherKind || isEitherMultiline)
          ? Newlines.AlwaysAndInsideGroups
          : newlinesBetweenTypes;
      const own = isTypeOnly2 ? betweenTypes : between;
      if (own === Newlines.Ignore) continue;
      const applies = isTypeOnly2 || isNextToOtherKind ? betweenTypes : between;
      const isInSameGroup = this.distinctGroup ? current.rank === previous.rank : !isStartOfDistinctGroup;
      let isReported: boolean = true;
      if (applies === Newlines.Always || applies === Newlines.AlwaysAndInsideGroups) {
        if (current.rank !== previous.rank && !hasEmptyLines) {
          if (this.distinctGroup || isStartOfDistinctGroup) {
            const message = EMPTY_LINE_BETWEEN_GROUPS;
            const end = endWithComments(file, previous.root);
            cx.report(previous.node, message)
              .fix(fixer => pinned(fixerInsertAfter(fixer, Span.empty(end), "\n")))
              .drop();
          } else {
            isReported = false;
          }
        } else if (hasEmptyLines && applies !== Newlines.AlwaysAndInsideGroups && isInSameGroup) {
          const message = NO_EMPTY_LINE_WITHIN_GROUP;
          const start = endOfLineWithComments(file, previous.root);
          const end = startOfLineWithComments(file, current.root);
          const isBlank = start <= end && isAllJsWhitespace(slice(file.hir.text, start, end));
          cx.report(previous.node, message)
            .fix(fixer => (isBlank ? pinned(fixerRemove(fixer, Span.new(start, end))) : null))
            .drop();
        } else {
          isReported = false;
        }
      } else if (hasEmptyLines && (!sortsTypes || !isNextToOtherKind || betweenTypes === Newlines.Never)) {
        const message = NO_EMPTY_LINE_BETWEEN_GROUPS;
        const start = endOfLineWithComments(file, previous.root);
        const end = startOfLineWithComments(file, current.root);
        const isBlank = start <= end && isAllJsWhitespace(slice(file.hir.text, start, end));
        cx.report(previous.node, message)
          .fix(fixer => (isBlank ? pinned(fixerRemove(fixer, Span.new(start, end))) : null))
          .drop();
      } else {
        isReported = false;
      }
      if (isReported || !consolidates) continue;
      if (!hasEmptyLines && current.isMultiline) {
        const message = EMPTY_LINE_BEFORE_MULTILINE;
        const end = endWithComments(file, previous.root);
        cx.report(previous.node, message)
          .fix(fixer => pinned(fixerInsertAfter(fixer, Span.empty(end), "\n")))
          .drop();
      } else if (!hasEmptyLines && previous.isMultiline) {
        const message = EMPTY_LINE_AFTER_MULTILINE;
        const end = endWithComments(file, previous.root);
        cx.report(previous.node, message)
          .fix(fixer => pinned(fixerInsertAfter(fixer, Span.empty(end), "\n")))
          .drop();
      } else if (hasEmptyLines && !isEitherMultiline && isInSameGroup) {
        const message = NO_EMPTY_LINES_BETWEEN_SINGLE_LINES;
        const start = endOfLineWithComments(file, previous.root);
        const end = startOfLineWithComments(file, current.root);
        const isBlank = start <= end && isAllJsWhitespace(slice(file.hir.text, start, end));
        cx.report(previous.node, message)
          .fix(fixer => (isBlank ? pinned(fixerRemove(fixer, Span.new(start, end))) : null))
          .drop();
      }
    }
  }

  start(this: Pinned<Order>, given: File): true | null {
    return true;
  }

  /** `getSorter`. It isn't a consistent ordering when one name starts with `./` and the other with `../`. */
  compare(this: Pinned<Order>, a: [Bytes, ImportKind], b: [Bytes, ImportKind]): int {
    const segmentsA = split(a[0], letters("/"));
    const segmentsB = split(b[0], letters("/"));
    let isFirst: boolean = true;
    let byName: int;
    for (;;) {
      const it = segmentsA.next();
      const y = segmentsB.next();
      if (
        it !== null &&
        y !== null &&
        isFirst &&
        ((it.length === 1 && it[0] === ch(".")) || isText(it, "..")) &&
        ((y.length === 1 && y[0] === ch(".")) || isText(y, "..")) &&
        !isSame(it, y)
      ) {
        // Compare by number of segments.
        const segmentCountA = immutableCountChar(a[0], ch("/"));
        const segmentCountB = immutableCountChar(b[0], ch("/"));
        if (segmentCountA === 0 && segmentCountB === 0) byName = orderUtf16(a[0], b[0]);
        else byName = orderOf(segmentCountA, segmentCountB);
        break;
      }
      if (it !== null && y !== null) {
        const unequal = orderUtf16(it, y);
        if (unequal === 0) {
          isFirst = false;
        } else {
          byName = unequal;
          break;
        }
      } else {
        if (it === null && y === null) {
          byName = 0;
          break;
        }
        if (it === null && y !== null) {
          byName = -1;
          break;
        }
        byName = 1;
        break;
      }
    }
    // "type" sorts before "value", and a missing kind counts as "value".
    const direction = this.alphabetize.order;
    const order = direction === Direction.Desc ? 0 - byName : byName;
    if (order !== 0) return order;
    const direction2 = this.alphabetize.orderImportKind;
    if (direction2 === Direction.Ignore) return 0;
    const x = a[1] !== ImportKind.Type;
    const x2 = b[1] !== ImportKind.Type;
    const ordering = bitOf(x) - bitOf(x2);
    return (direction2 as Direction) === Direction.Desc ? 0 - ordering : ordering;
  }

  /** `mutateRanksToAlphabetize` */
  withAlphabetize(this: Pinned<Order>, imported: Lasting<Entry[]>): void {
    let normalized: Pinned<Vec<Cow<Bytes, Pinned<Buf>>>>;
    if (this.alphabetize.caseInsensitive) {
      const all = pinned(new Vec<Cow<Bytes, Pinned<Buf>>>());
      all.reserve(imported.length);
      for (const item of imported) all.push(toLowerCase(cowDeref_U8s(item.value)));
      normalized = all;
    } else {
      const all = pinned(new Vec<Cow<Bytes, Pinned<Buf>>>());
      all.reserve(imported.length);
      for (const item of imported) all.push({ kind: CowKind.Borrowed, value: cowDeref_U8s(item.value) });
      normalized = all;
    }
    const normalized2 = normalized;
    const end = imported.length;
    const order = pinned(new Vec<u32>());
    order.reserve(end);
    for (let item = 0; item < end; item++) order.push(item);
    mergeSortIndices(order.all(), (a, b) => {
      const f = (at: u32): [Pinned<Entry>, Bytes] | null => {
        if (at >= imported.length) return null;
        if (at >= normalized2.length) return null;
        return [imported[at], cowDeref_U8s(normalized2.room[at])];
      };
      const a2 = f(a);
      const x = a2 !== null ? a2[0].rank : 0;
      const f2 = (at: u32): [Pinned<Entry>, Bytes] | null => {
        if (at >= imported.length) return null;
        if (at >= normalized2.length) return null;
        return [imported[at], cowDeref_U8s(normalized2.room[at])];
      };
      const entry = f2(b);
      return orderOfFloats(x, entry !== null ? entry[0].rank : 0) ?? 0;
    });
    const isBefore = (a: u32, b: u32): boolean => {
      const f = (at: u32): [Pinned<Entry>, Bytes] | null => {
        if (at >= imported.length) return null;
        if (at >= normalized2.length) return null;
        return [imported[at], cowDeref_U8s(normalized2.room[at])];
      };
      const a2 = f(a);
      const f2 = (at: u32): [Pinned<Entry>, Bytes] | null => {
        if (at >= imported.length) return null;
        if (at >= normalized2.length) return null;
        return [imported[at], cowDeref_U8s(normalized2.room[at])];
      };
      const b2 = f2(b);
      if (a2 !== null && b2 !== null) return this.compare([a2[1], a2[0].importKind], [b2[1], b2[0].importKind]) === -1;
      return false;
    };
    // Sort each group exactly like `Array.prototype.sort`, because the result of an inconsistent ordering
    // depends on the algorithm.
    const iterator: Pinned<ChunkByMut<u32>> = new ChunkByMut<u32>(order.all(), (a, b) => {
      const f = (at: u32): [Pinned<Entry>, Bytes] | null => {
        if (at >= imported.length) return null;
        if (at >= normalized2.length) return null;
        return [imported[at], cowDeref_U8s(normalized2.room[at])];
      };
      const a2 = f(a);
      const x = a2 !== null ? a2[0].rank : 0;
      const f2 = (at: u32): [Pinned<Entry>, Bytes] | null => {
        if (at >= imported.length) return null;
        if (at >= normalized2.length) return null;
        return [imported[at], cowDeref_U8s(normalized2.room[at])];
      };
      const entry = f2(b);
      return x === (entry !== null ? entry[0].rank : 0);
    });
    for (let group = iterator.next(); group !== null; group = iterator.next()) {
      if (group.length <= 1) continue;
      arraySortBy(group, isBefore);
    }
    // Entries with the same name and kind all get the rank of the last one.
    const ranks = pinned(
      HashMap.default2<[Bytes, ImportKind], number, typeof OfBytesAndImportOrderImportKind>(OfBytesAndImportOrderImportKind),
    );
    const all = order.all();
    let count = 0;
    for (const newRank of all) {
      if (newRank >= imported.length) continue;
      const i = count++;
      const it = imported[newRank];
      ranks.insert([cowDeref_U8s(it.value), it.importKind], Math.trunc(+it.rank) + i);
    }
    const ranks2 = pinned(new Vec<number>());
    ranks2.reserve(imported.length);
    for (const item of imported) {
      const k = cowDeref_U8s(item.value);
      const k2 = item.importKind;
      const known = ranks.get([k, k2]);
      ranks2.push(known ?? item.rank);
    }
    const all2 = ranks2.all();
    const count2 = Math.min(imported.length, all2.length);
    for (let i = 0; i < count2; i++) {
      const it = imported[i];
      const rank = all2[i];
      it.rank = rank;
    }
  }

  /**
   * `makeOutOfOrderReport`. `body`: the block, if whole statements are being moved, since those can't cross every
   * statement.
   */
  reportOutOfOrder(
    this: Pinned<Order>,
    imported: Pinned<Records<Entry>>,
    category: Category,
    body: List<Stmt> | null,
    cx: Pinned<Cx<Pinned<Order>>>,
  ): void {
    const all = imported.all();
    const vec = pinned(new Vec<number>());
    vec.reserve(all.length);
    for (const item of all) vec.push(item.rank);
    let ranks = vec;
    let outOfOrder: Pinned<Vec<usize>> = findOutOfOrder(ranks.all());
    if (outOfOrder.length === 0) return;
    // Pick the direction that produces fewer reports.
    const ranksAll = ranks.all();
    const reversed = pinned(new Vec<number>());
    reversed.reserve(ranksAll.length);
    for (let i = ranksAll.length - 1; i >= 0; i--) reversed.push(-ranksAll[i]);
    const reversedOutOfOrder = pinned(findOutOfOrder(reversed.all()));
    const isReversed = reversedOutOfOrder.length < outOfOrder.length;
    if (isReversed) {
      reverseRecords(imported.room, 0, imported.length);
      ranks = reversed;
      outOfOrder = reversedOutOfOrder;
    }
    // For each statement, the number of statements before it that can't be crossed.
    let x: Pinned<Vec<u32>>;
    if (body !== null) {
      const iterator: Pinned<Iter<Stmt>> = body.iter();
      const vec = pinned(new Vec<u32>());
      for (const item of [0] as const) vec.push(item);
      let state: u32 = 0;
      for (let it: Stmt | null = iterator.next(Stmt); it !== null; it = iterator.next(Stmt)) {
        const more = bitOf(!canBeCrossed(it));
        state = (state + more) >>> 0;
        vec.push(state);
      }
      x = vec;
    } else {
      x = new Vec<u32>();
    }
    const uncrossable = x;
    // `canReorderItems`, which sorts the two indices as strings.
    const canReorder = (first: usize, second: usize): boolean => {
      let from: usize;
      let to: usize;
      if (orderOfTexts(String(first), String(second)) <= 0) {
        from = first;
        to = second + 1;
      } else {
        from = second;
        to = first + 1;
      }
      return (
        from >= to ||
        (from < uncrossable.length ? uncrossable.room[from] : null) === (to < uncrossable.length ? uncrossable.room[to] : null)
      );
    };
    // The running maximum rank. It's sorted, so a binary search finds the first entry that ranks above a given one.
    const all2 = ranks.all();
    const highest = pinned(new Vec<number>());
    let state = floatOf(0xfff0000000000000n);
    for (const item of all2) {
      state = numberMax(+state, +item);
      highest.push(state);
    }
    for (const second of outOfOrder.all()) {
      if (second >= ranks.length) continue;
      const rank = ranks.room[second];
      const first = partitionPoint(highest.room, 0, highest.length, it => it <= rank);
      Order.reportPair(imported.all(), [first, second], isReversed, category, canReorder, cx);
    }
  }

  /** `fixOutOfOrder` */
  static reportPair(
    imported: Lasting<Entry[]>,
    given: [usize, usize],
    isAfter: boolean,
    category: Category,
    canReorder: (a: usize, b: usize) => boolean,
    cx: Pinned<Cx<Pinned<Order>>>,
  ): void {
    const [first, second] = given;
    const cow = first < imported.length ? imported[first].displayName : null;
    const cow2 = second < imported.length ? imported[second].displayName : null;
    if (cow === null || cow2 === null ? cow === null && cow2 === null : isSame(cowDeref_U8s(cow), cowDeref_U8s(cow2))) {
      for (const at of [first, second] as const) {
        if (at < imported.length) {
          const it = imported[at];
          const alias = it.alias;
          if (alias !== null) {
            it.displayName = { kind: CowKind.Owned, value: pinned(concat(cowDeref_U8s(it.displayName), letters(" as "), alias)) } as Cow<
              Bytes,
              Pinned<Buf>
            >;
          }
        }
      }
    }
    if (!(first < imported.length && second < imported.length)) return;
    const importedFirst = imported[first];
    const importedSecond = imported[second];
    const file = cx.base.file;
    const text = cx.base.file.hir.text;
    const report2 = pinned(cx.report(importedSecond.node, OUT_OF_ORDER));
    const displayName = importedSecond.displayName;
    const displayNameCow: Cow<Bytes, Pinned<Buf>> = displayName.kind === CowKind.Borrowed
      ? { kind: CowKind.Borrowed, value: displayName.value }
      : { kind: CowKind.Owned, value: pinned(Buf.of(displayName.value.bytes())) };
    const x = pinned(
      report2
        .data("second", displayNameCow)
        .data("secondKind", descriptionOf(importedSecond))
        .data("order", isAfter ? "after" : "before")
        .data("firstKind", descriptionOf(importedFirst)),
    );
    const importedFirstDisplayName = importedFirst.displayName;
    const importedFirstDisplayNameCow: Cow<Bytes, Pinned<Buf>> = importedFirstDisplayName.kind === CowKind.Borrowed
      ? { kind: CowKind.Borrowed, value: importedFirstDisplayName.value }
      : { kind: CowKind.Owned, value: pinned(Buf.of(importedFirstDisplayName.value.bytes())) };
    const report = pinned(x.data("first", importedFirstDisplayNameCow));
    let reportLives = true;
    try {
      if (category === Category.Named) {
        // Upstream checks the names when it enters the declaration.
        reportLives = false;
        const report2 = pinned(report.onExit(false));
        let report2Lives = true;
        try {
          const f = (it: Pinned<Entry>): [u32, u32] | null => {
            // `findSpecifierStart`, `findSpecifierEnd`
            const before = tokenBefore(file, it.node);
            if (before === null) return null;
            const end = before.raw.end;
            const after = tokenAfter(file, it.node);
            if (after === null) return null;
            return [end, after.raw.start];
          };
          const importedFirstF = f(importedFirst);
          const f2 = (it: Pinned<Entry>): [u32, u32] | null => {
            const before = tokenBefore(file, it.node);
            if (before === null) return null;
            const end = before.raw.end;
            const after = tokenAfter(file, it.node);
            if (after === null) return null;
            return [end, after.raw.start];
          };
          const f22 = f2(importedSecond);
          if (!(importedFirstF !== null && f22 !== null)) return;
          const [firstStart, firstEnd] = importedFirstF;
          const [secondStart, secondEnd] = f22;
          const firstCode = slice(text, firstStart, importedFirst.node.end);
          const firstTrivia = slice(text, importedFirst.node.end, firstEnd);
          const secondCode = slice(text, secondStart, importedSecond.node.end);
          const secondTrivia = slice(text, importedSecond.node.end, secondEnd);
          report2Lives = false;
          const gone = pinned(
            report2.fix((fixer: File): Pinned<Fix> => {
              if (!isAfter) {
                const trimmed = trimJsWhitespaceEnd(secondTrivia);
                const gap = slice(text, firstEnd, Math.max(secondStart - 1, 0));
                const blanks = trimmed.length <= secondTrivia.length ? cut(secondTrivia, trimmed.length) : NOTHING;
                const moved = pinned(concat(secondCode, letters(","), trimmed, firstCode, firstTrivia, gap, blanks));
                return fixerReplace<Span, Pinned<Buf>>(fixer, Span.new(firstStart, secondEnd), moved);
              }
              const trimmed = trimJsWhitespaceEnd(firstTrivia);
              const gap = slice(text, (secondEnd + 1) >>> 0, firstStart);
              const blanks = trimmed.length <= firstTrivia.length ? cut(firstTrivia, trimmed.length) : NOTHING;
              const moved = pinned(concat(gap, firstCode, letters(","), trimmed, secondCode, blanks));
              return fixerReplace<Span, Pinned<Buf>>(fixer, Span.new(secondStart, firstEnd), moved);
            }),
          );
          gone.drop();
          return;
        } finally {
          if (report2Lives) report2.drop();
        }
      }
      if ((category as Category) !== Category.Exports && !canReorder(importedFirst.index, importedSecond.index)) return;
      reportLives = false;
      const gone = pinned(
        report.fix((fixer: File): Pinned<Fix> | null => {
          // The fix doesn't move the comment lines above a declaration, so a directive or doc comment would end up
          // above other code.
          if (
            fixerHasDirectiveOrDocBefore(fixer, importedSecond.root) ||
            (!isAfter && fixerHasDirectiveOrDocBefore(fixer, importedFirst.root))
          )
            return null;
          // After the move, a different statement precedes the code that follows. Bail out if that code would
          // continue it.
          let previous: TokensToken | null;
          let next: TokensToken | null;
          if (!isAfter) {
            previous = tokenBefore(file, importedSecond.root);
            next = tokenAfter(file, importedSecond.root);
          } else {
            previous = lastToken_SpanSpan(file, importedSecond.root);
            next = tokenAfter(file, importedFirst.root);
          }
          if (previous !== null && next !== null && continuesStatement(file, previous, next)) return null;
          const firstStart = startOfLineWithComments(file, importedFirst.root);
          const firstEnd = endOfLineWithComments(file, importedFirst.root);
          const secondStart = startOfLineWithComments(file, importedSecond.root);
          const secondEnd = endOfLineWithComments(file, importedSecond.root);
          const moved = substring(text, secondStart, secondEnd);
          const lineBreak = endsWithText(moved, "\n") ? NOTHING : letters("\n");
          const bytes: [[u32, u32], [Bytes, Bytes, Bytes]] = !isAfter
            ? [
                [firstStart, secondEnd],
                [moved, lineBreak, substring(text, firstStart, secondStart)],
              ]
            : [
                [secondStart, firstEnd],
                [substring(text, secondEnd, firstEnd), moved, lineBreak],
              ];
          const start = bytes[0][0];
          const end = bytes[0][1];
          const replacement: [Bytes, Bytes, Bytes] = bytes[1];
          if (start <= end) {
            const x = Span.new(start, end);
            const all = pinned(new Buf());
            for (const item of [replacement[0], replacement[1], replacement[2]] as const) all.add(item);
            return fixerReplace<Span, Pinned<Buf>>(fixer, x, all);
          }
          return null;
        }),
      );
      gone.drop();
      return;
    } finally {
      if (reportLives) report.drop();
    }
  }

  /** Builds one element of the list passed to `makeNamedOrderReport`. */
  namedEntry(this: Pinned<Order>, node: Span, given: [Bytes, Bytes | null], entryType: EntryType, kind: ImportKind): Entry {
    const [name, alias] = given;
    const isType = kind === ImportKind.Type;
    const cow: Cow<Bytes, Pinned<Buf>> = { kind: CowKind.Owned, value: pinned(concat(name, letters(":"), alias ?? NOTHING)) } as Cow<
      Bytes,
      Pinned<Buf>
    >;
    const displayName: Cow<Bytes, Pinned<Buf>> = { kind: CowKind.Borrowed, value: name };
    const importKind = entryType === EntryType.Import ? kind : ImportKind.Undefined;
    const isTypeExport = (entryType as EntryType) === EntryType.Export && isType;
    const types = this.named.types;
    let rank: number;
    switch (types) {
      case NamedTypes.Mixed:
        rank = 0;
        break;
      case NamedTypes.First:
        rank = bitOf(!isType);
        break;
      default:
        rank = bitOf(isType);
        break;
    }
    return new Entry(
      node,
      /* root */ node,
      /* index */ 0,
      /* value */ cow,
      displayName,
      alias,
      entryType,
      importKind,
      isTypeExport,
      rank,
      /* isMultiline */ false,
    );
  }

  /** `makeNamedOrderReport` */
  checkNames(this: Pinned<Order>, names: Pinned<Records<Entry>>, cx: Pinned<Cx<Pinned<Order>>>): void {
    "use inline";
    if (names.length > 1) {
      if (this.alphabetize.order !== Direction.Ignore) this.withAlphabetize(names.all());
      this.reportOutOfOrder(names, Category.Named, null, cx);
    }
  }

  /** `const { b, a } = require("c")` */
  checkNamesOfRequire(this: Pinned<Order>, declaration: VarDecl, cx: Pinned<Cx<Pinned<Order>>>): void {
    const kind = declaration.pat().kind();
    if (kind.kind !== PatKindTag.Object) return;
    const properties = kind.value;
    const init = declaration.init();
    if (!(init !== null && isRequireExpression(init))) return;
    const names = pinned(new Records<Entry>());
    let found: boolean = true;
    for (const property of properties.each(PatProp)) {
      const f = (it: PatProp): Pinned<Entry> | null => {
        const key = it.key();
        if (!(key !== null && it.default() === null)) return null;
        const name = identifierOf(key);
        if (name === null) return null;
        const kind = it.value().kind();
        if (kind.kind !== PatKindTag.Ident) return null;
        const value = kind.value;
        const alias = !it.isShorthand() ? value.bytes() : null;
        return this.namedEntry(it.span(), [name, alias], EntryType.Require, ImportKind.Undefined);
      };
      const entry = f(property);
      if (entry !== null) names.push(entry);
      if (entry === null) {
        found = false;
        break;
      }
    }
    if (found) this.checkNames(names, cx);
  }

  /** `export { b, a }` */
  checkNamesOfExport(this: Pinned<Order>, statement: Stmt, cx: Pinned<Cx<Pinned<Order>>>): void {
    const kind = statement.kind();
    if (kind.kind !== StmtKindTag.ExportNamed) return;
    const export_ = kind.value;
    const all = pinned(new Records<Entry>());
    for (const it of export_.items().each(ExportSpec)) {
      const alias = it.isRenamed() && !it.exported().isString() ? it.exported().bytes() : null;
      const kind = Order.kindOf(cx, it.isTypeOnly());
      all.push(this.namedEntry(it.span(), [importOrderNameOf(it.local()), alias], EntryType.Export, kind));
    }
    this.checkNames(all, cx);
  }

  /** `module.exports = { b, a }`, and `exports.b = ..; exports.a = ..`. */
  checkCjsExports(this: Pinned<Order>, cx: Pinned<Cx<Pinned<Order>>>): void {
    const file = cx.base.file;
    const blocks = pinned(
      HashMap.default2<[u32, u32, boolean], Pinned<Records<Entry>>, typeof OfU32AndU32AndBoolean3>(OfU32AndU32AndBoolean3),
    );
    for (const item of file.exprsOf(ExprTag.Assign)) {
      const e = groupedExpr(file, item);
      const kind = e.kind();
      const parent = e.parent();
      if (!(kind.kind === ExprKindTag.Assign && parent.kind === NodeKind.Stmt)) continue;
      const { target, value } = kind;
      const statement = parent.value;
      if (statement.tag() !== StmtTag.Expr) continue;
      if (isCjsExports(target)) {
        const kind = value.kind();
        if (kind.kind !== ExprKindTag.Object) continue;
        const properties = kind.value;
        const names = pinned(new Records<Entry>());
        let found: boolean = true;
        for (const property of properties.each(Prop)) {
          const f = (it: Prop): Pinned<Entry> | null => {
            const key = it.key();
            if (key === null) return null;
            const name = identifierOf(key);
            if (name === null) return null;
            const expr = it.value();
            if (expr === null) return null;
            const value = expr.asIdent();
            if (value === null) return null;
            const alias = it.kind() !== PropKind.Shorthand ? value.bytes() : null;
            return this.namedEntry(it.span(), [name, alias], EntryType.Export, ImportKind.Undefined);
          };
          const entry = f(property);
          if (entry !== null) names.push(entry);
          if (entry === null) {
            found = false;
            break;
          }
        }
        if (found) this.checkNames(names, cx);
      } else {
        const name = namedCjsExport(target);
        if (name !== null) {
          const block = statement.parent();
          const key = nodeSpan(block).start;
          const key2 = nodeSpan(block).end;
          const blockKey = block.kind === NodeKind.Case;
          const entrys = blocks.getOrInsertWith([key, key2, blockKey], () => new Records<Entry>());
          entrys.push(
            new Entry(
              /* node */ e.span(),
              rootOf(statement),
              /* index */ 0,
              { kind: CowKind.Owned, value: pinned(name.clone()) },
              { kind: CowKind.Owned, value: name },
              /* alias */ null,
              EntryType.Export,
              ImportKind.Undefined,
              /* isTypeExport */ false,
              /* rank */ 0,
              /* isMultiline */ false,
            ),
          );
        }
      }
    }
    if (this.alphabetize.order === Direction.Ignore) return;
    const list = pinned(
      collectSortedByKey3<
        [[u32, u32, boolean], Pinned<Records<Entry>>],
        [u32, u32, boolean],
        Pinned<HashMap<[u32, u32, boolean], Pinned<Records<Entry>>, typeof OfU32AndU32AndBoolean3>>,
        [u32, u32, boolean],
        Pinned<Records<Entry>>
      >(blocks, it => it[0], ownNext, u32AndU32AndBoolCmpOrd2),
    );
    const entrys = list.all();
    for (const [, exported] of entrys) {
      sortSliceByKey2(exported.all(), (it: Pinned<Entry>): u32 => it.node.start, u32Cmp);
      this.withAlphabetize(exported.all());
      this.reportOutOfOrder(exported, Category.Exports, null, cx);
    }
  }
}

const enum Newlines {
  Ignore,
  Always,
  AlwaysAndInsideGroups,
  Never,
}

const enum Direction {
  Ignore,
  Asc,
  Desc,
}

class Alphabetize implements Value {
  constructor(
    readonly order: Direction,
    readonly orderImportKind: Direction,
    readonly caseInsensitive: boolean,
  ) {}
}

const enum NamedTypes {
  Mixed,
  First,
  Last,
}

class Named implements Value {
  constructor(
    readonly import_: boolean,
    readonly export_: boolean,
    readonly require: boolean,
    readonly cjsExports: boolean,
    readonly types: NamedTypes,
  ) {}
}

class PathGroup implements Value {
  constructor(
    readonly glob: Minimatch,
    readonly group: ImportType,
    readonly position: number,
  ) {}

  withPosition(value: number): PathGroup {
    "use inline";
    return new PathGroup(this.glob, this.group, value);
  }
}

export function importKindHash_75(self: ImportKind, state: Pinned<FxHasher>): void {
  state.writeIsize(self);
}

/** `importKind` or `exportKind`. espree has neither. */
export const enum ImportKind {
  Undefined,
  Value,
  Type,
}

/** An entry's `type`. */
const enum EntryType {
  Import,
  /** `import a = b.c` */
  ImportObject,
  Require,
  Export,
}

const enum Category {
  Named,
  Import,
  Exports,
}

class Entry implements Value {
  constructor(
    /** The span to report. */
    public node: Span,
    /** `findRootNode(node)` */
    public root: Span,
    /** The root's index in its block. */
    public index: usize,
    public value: Cow<Bytes, Pinned<Buf>>,
    public displayName: Cow<Bytes, Pinned<Buf>>,
    public alias: Bytes | null,
    public entryType: EntryType,
    /** `node.importKind` */
    public importKind: ImportKind,
    /** `node.exportKind === "type"` */
    public isTypeExport: boolean,
    public rank: number,
    public isMultiline: boolean,
  ) {}

  moved(): Entry {
    return new Entry(
      this.node,
      this.root,
      this.index,
      this.value,
      this.displayName,
      this.alias,
      this.entryType,
      this.importKind,
      this.isTypeExport,
      this.rank,
      this.isMultiline,
    );
  }

  become(this: Pinned<Entry>, other: Entry): void {
    this.node = other.node;
    this.root = other.root;
    this.index = other.index;
    this.value = other.value;
    this.displayName = other.displayName;
    this.alias = other.alias;
    this.entryType = other.entryType;
    this.importKind = other.importKind;
    this.isTypeExport = other.isTypeExport;
    this.rank = other.rank;
    this.isMultiline = other.isMultiline;
  }
}

const OUT_OF_ORDER: Message = Message.new("", "`{{second}}` {{secondKind}} should occur {{order}} {{firstKind}} of `{{first}}`");

const EMPTY_LINE_BETWEEN_GROUPS: Message = Message.new("", "There should be at least one empty line between import groups");

const NO_EMPTY_LINE_WITHIN_GROUP: Message = Message.new("", "There should be no empty line within import group");

const NO_EMPTY_LINE_BETWEEN_GROUPS: Message = Message.new("", "There should be no empty line between import groups");

const EMPTY_LINE_BEFORE_MULTILINE: Message = Message.new(
  "",
  "There should be at least one empty line between this import and the multi-line import that follows it",
);

const EMPTY_LINE_AFTER_MULTILINE: Message = Message.new(
  "",
  "There should be at least one empty line between this multi-line import and the import that follows it",
);

const NO_EMPTY_LINES_BETWEEN_SINGLE_LINES: Message = Message.new(
  "",
  "There should be no empty lines between this single-line import and the single-line import that follows it",
);

function newlinesOf(setting: string | null): Newlines | null {
  "use inline";
  if (setting === null) return null;
  return setting === "always"
    ? Newlines.Always
    : setting === "always-and-inside-groups"
      ? Newlines.AlwaysAndInsideGroups
      : setting === "never"
        ? Newlines.Never
        : Newlines.Ignore;
}

function directionOf(setting: string | null): Direction {
  "use inline";
  if (setting !== null && setting === "asc") return Direction.Asc;
  if (setting !== null && setting === "desc") return Direction.Desc;
  return Direction.Ignore;
}

/** `convertPathGroupsForRanks` */
function pathGroupsOf(pathGroupOptions: Lasting<Json[]>): [Pinned<Vec<PathGroup>>, number] {
  const after = filled10U32(0);
  const before = filled10U32(0);
  const groups = pinned(roomy<PathGroup>(pathGroupOptions.length));
  for (const it of pathGroupOptions) {
    const optionsObject = objectOf(it);
    const str2 = objectStr(optionsObject, "group");
    const group = str2 !== null ? importTypeNamed(bytesNear(str2)) : null;
    if (group === null) continue;
    const str3 = objectStr(optionsObject, "position");
    let position: number;
    if (str3 !== null && str3 === "after") {
      after[group] = (after[group] + 1) >>> 0;
      position = after[group];
    } else if (str3 !== null && str3 === "before") {
      // The number of groups after this one isn't known yet, so this is fixed up below.
      before[group] = (before[group] + 1) >>> 0;
      position = -(before[group] as number);
    } else {
      position = 0;
    }
    groups.push(new PathGroup(globForPathGroup(optionsObject), group, position));
  }
  const all = groups.all();
  for (let i = 0; i < all.length; i++) {
    if (!(all[i].position < 0)) continue;
    all[i] = all[i].withPosition(-((before[all[i].group] as number) + 1 + all[i].position));
  }
  let best: u32 | null = null;
  let top: u32 | null = null;
  for (const item of after) {
    if (top === null || orderOf(item, top) >= 0) {
      best = item;
      top = item;
    }
  }
  for (const item of before) {
    if (top === null || orderOf(item, top) >= 0) {
      best = item;
      top = item;
    }
  }
  const longest = best ?? 0;
  let maxPosition: u64 = 10n;
  while (maxPosition < u64(longest)) maxPosition = wrapU64(maxPosition * 10n);
  return [groups, Number(maxPosition)];
}

/** A `Literal` */
function isLiteral(e: Expr): boolean {
  switch (e.kind().kind) {
    case ExprKindTag.String:
    case ExprKindTag.Number:
    case ExprKindTag.True:
    case ExprKindTag.False:
    case ExprKindTag.Null:
    case ExprKindTag.Regex:
    case ExprKindTag.BigInt:
      return true;
    default:
      return false;
  }
}

function isRequireExpression(e: Expr): boolean {
  const kind = e.kind();
  if (kind.kind === ExprKindTag.Call) {
    const call = kind.value;
    if (!(
      e.chain() === Chain.No &&
      isSomeAnd(call.callee().asIdent(), ident => isText(ident.bytes(), "require")) &&
      call.args().getLen(Expr) === 1
    ))
      return false;
    const args = call.args().first(Expr);
    return args !== null && isLiteral(args);
  }
  return false;
}

/**
 * Returns the `require("a")` for which `getRequireBlock` finds the statement that contains `init`, with its argument:
 * `require("a")`, `require("a").b.c`, `require("a")()`.
 */
function staticRequireIn(init: Expr): [Expr, AstNameName] | null {
  let e = init;
  for (;;) {
    if (e.chain() !== Chain.No) return null;
    const kind = e.kind();
    let expr: Expr;
    if (kind.kind === ExprKindTag.Call) {
      const call = kind.value;
      const args = call.args().first(Expr);
      const exprKind = args !== null ? args.kind() : null;
      if (exprKind !== null && exprKind.kind === ExprKindTag.String) {
        const name = exprKind.value;
        if (isRequireExpression(e)) return [e, name];
      }
      expr = call.callee();
    } else if (kind.kind === ExprKindTag.Dot || kind.kind === ExprKindTag.Index) {
      expr = kind.obj;
    } else {
      return null;
    }
    e = expr;
  }
}

/** `canCrossNodeWhileReorder` */
function canBeCrossed(statement: Stmt): boolean {
  const kind = statement.kind();
  switch (kind.kind) {
    case StmtKindTag.Import: {
      const import_ = kind.value;
      return import_.default() !== null || import_.namespace() !== null || !import_.named().isEmpty(ImportSpec);
    }
    case StmtKindTag.ImportEquals: {
      const import_ = kind.value;
      // With an `export` in front it's inside an `ExportNamedDeclaration`.
      return !statement.isExported() && import_.target().kind === ImportEqualsTargetKind.Require;
    }
    case StmtKindTag.Var: {
      const declarations = kind.value;
      if (declarations.getLen(VarDecl) === 1 && !statement.isExported()) {
        const varDecl = declarations.first(VarDecl);
        if (varDecl === null) return false;
        const f = (it: VarDecl): [VarDecl, Expr] | null => {
          const init = it.init();
          if (init === null) return null;
          return [it, init];
        };
        const varDeclF = f(varDecl);
        if (varDeclF === null) return false;
        const [declaration, init] = varDeclF;
        const tag = declaration.pat().tag();
        if (!(tag === PatTag.Ident || tag === PatTag.Object)) return false;
        if (isRequireExpression(init)) return true;
        const kind = init.kind();
        if (kind.kind === ExprKindTag.Call && init.chain() === Chain.No) {
          const call = kind.value;
          const callKind = call.callee().kind();
          if (callKind.kind === ExprKindTag.Dot || callKind.kind === ExprKindTag.Index) return isRequireExpression(callKind.obj);
          return false;
        }
        return false;
      }
      break;
    }
  }
  return false;
}

/** `text.slice(from, to)` */
function slice(text: Bytes, from: u32, to: u32): Bytes {
  "use inline";
  return from <= to && to <= text.length ? cut(text, from, to) : NOTHING;
}

/** `text.substring(from, to)` */
function substring(text: Bytes, from: u32, to: u32): Bytes {
  "use inline";
  return slice(text, Math.min(from, to), Math.max(from, to));
}

/** `commentOnSameLineAs` */
function isCommentOnLine(file: File, token: TokensToken, line: u32): boolean {
  "use inline";
  const kind = token.raw.kind;
  return (
    (kind === TokenKind.Line || kind === TokenKind.Block) && lineOf(file, token.raw.start) === line && lineOf(file, token.raw.end) === line
  );
}

/** Returns the end of the last comment that follows `root` on its last line. */
function endWithComments(file: File, root: Span): u32 {
  const line = lineOf(file, root.end);
  const iterator = pinned(tokensAfter(file, root).withComments());
  let sum: TokensToken | null = null;
  let count = 0;
  while (count < 100) {
    const next = iterator.next();
    if (next === null) break;
    count++;
    if (!isCommentOnLine(file, next, line)) break;
    sum = next;
  }
  return sum !== null ? sum.raw.end : root.end;
}

/** `findEndOfLineWithComments` */
function endOfLineWithComments(file: File, root: Span): u32 {
  let end: u32 = endWithComments(file, root);
  for (;;) {
    if (end < file.hir.text.length && file.hir.text[end] === 10) return (end + 1) >>> 0;
    if (end < file.hir.text.length && (file.hir.text[end] === ch(" ") || file.hir.text[end] === 9 || file.hir.text[end] === 13)) {
      end = (end + 1) >>> 0;
    } else {
      return end;
    }
  }
}

/** `findStartOfLineWithComments` */
function startOfLineWithComments(file: File, root: Span): u32 {
  const line = lineOf(file, root.end);
  const iterator = pinned(tokensBefore(file, root).withComments());
  let sum: TokensToken | null = null;
  let count = 0;
  while (count < 100) {
    const next = iterator.next();
    if (next === null) break;
    count++;
    if (!isCommentOnLine(file, next, line)) break;
    sum = next;
  }
  let start: u32 = sum !== null ? sum.raw.start : root.start;
  // Upstream never looks at the first character of the text.
  const first = (lineSpan(file, 1).start + 1) >>> 0;
  while (start > first) {
    const at = start - 1;
    if (!(at < file.hir.text.length && (file.hir.text[at] === 32 || file.hir.text[at] === 9))) break;
    start = (start - 1) >>> 0;
  }
  return start;
}

/** `findOutOfOrder`, returning indices. */
function findOutOfOrder(ranks: Lasting<number[]>): Vec<usize> {
  let max: number = ranks.length > 0 ? ranks[0] : 0;
  const all = pinned(new Vec<usize>());
  for (let i = 0; i < ranks.length; i++) {
    const rank = ranks[i];
    const isLower = rank < max;
    max = numberMax(+max, +rank);
    if (!isLower) continue;
    all.push(i);
  }
  return all.moved();
}

/** `makeImportDescription` */
function descriptionOf(entry: Pinned<Entry>): string {
  const { entryType: x, importKind: x2 } = entry;
  if (x === EntryType.Export && entry.isTypeExport) return "type export";
  if (x === EntryType.Export && !entry.isTypeExport) return "export";
  if (x2 === ImportKind.Type) return "type import";
  return "import";
}

/** The `name` of a name inside an import's or export's braces. A quoted one is a `Literal`, which has no `name`. */
function importOrderNameOf(name: Ident): Bytes {
  if (name.isString()) return letters("undefined");
  return name.bytes();
}

/** The `name` of a key that's an `Identifier`, in brackets or not. */
function identifierOf(key: Key): Bytes | null {
  const kind = key.kind;
  if (kind.kind === KeyKindTag.Ident) return kind.value.bytes();
  if (kind.kind === KeyKindTag.Computed) {
    const ident = kind.value.asIdent();
    if (ident === null) return null;
    return ident.bytes();
  }
  return null;
}

/** Returns the object and the property name of a `MemberExpression` whose `property` is an `Identifier`. */
function memberOf(e: Expr): [Expr, Bytes] | null {
  const kind = e.kind();
  if (kind.kind === ExprKindTag.Dot) {
    const { obj, name } = kind;
    if (!startsWithText(name.bytes(), "#")) return [obj, name.bytes()];
  }
  if (kind.kind === ExprKindTag.Index) {
    const obj = kind.obj;
    const ident = kind.index.asIdent();
    if (ident === null) return null;
    return [obj, ident.bytes()];
  }
  return null;
}

/** `isCJSExports` */
function isCjsExports(e: Expr): boolean {
  const member = memberOf(e);
  const name2 = e.asIdent();
  let name: string;
  done: {
    if (member !== null && isText(member[1], "exports")) {
      const object = member[0];
      const ident = object.asIdent();
      if (ident !== null && isText(ident.bytes(), "module")) {
        name = "module";
        break done;
      }
    }
    if (member === null && name2 !== null && isText(name2.bytes(), "exports")) name = "exports";
    else return false;
  }
  const scope = nodeScope({ kind: NodeKind.Expr, value: e });
  return scope.get(name) === null && !(scope.kind() === ScopeKind.Global && global(e.file, bytesNear(name)) !== null);
}

/** `getNamedCJSExports`, joined. */
function namedCjsExport(target: Expr): Pinned<Buf> | null {
  const names = pinned(new Vec<Bytes>());
  let root = target;
  let parent: Expr | null = null;
  for (;;) {
    const tag = root.tag();
    if (!(tag === ExprTag.Dot || tag === ExprTag.Index)) break;
    const member = memberOf(root);
    if (member === null) return null;
    const [object, name] = member;
    names.push(name);
    parent = root;
    root = object;
  }
  if (!isCjsExports(root)) {
    if (!(parent !== null && isCjsExports(parent))) return null;
    if (names.length > 0) names.pop();
  }
  reversePart(names.room, 0, names.length);
  if (names.length !== 0) {
    const all = pinned(new Buf());
    let isFirst = true;
    for (const name of names.all()) {
      if (!isFirst) all.push(ch("."));
      isFirst = false;
      all.add(name);
    }
    return all;
  }
  return null;
}

/** `findRootNode` for a node inside `statement`. */
function rootOf(statement: Stmt): Span {
  // An `if` and a `switch` have no `body`.
  for (;;) {
    const parent = statement.parent();
    if (parent.kind === NodeKind.Stmt && parent.value.tag() === StmtTag.If) {
      statement = parent.value;
    } else if (parent.kind === NodeKind.Case) {
      const case_ = parent.value;
      const parent2 = case_.parent();
      if (parent2.kind === NodeKind.Stmt) statement = parent2.value;
      else break;
    } else {
      break;
    }
  }
  return statement.span();
}

class Room10U32 implements Value {
  constructor(readonly all: Inline<Lasting<u32[]>, 10>) {}
}
