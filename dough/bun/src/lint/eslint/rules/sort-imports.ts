"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import type { Bytes } from "../../../../rust/bytes.ts";
import { orderOf } from "../../../../rust/core.ts";
import { allFrom, at4, with4 } from "../../../../rust/lists.ts";
import { Vec, mappedList, pinned } from "../../../../rust/vec.ts";
import { bitOf, int } from "dough";
import { ImportSpec } from "../../../ahead.ts";
import { orderUtf16 } from "../../../bun-core/string/immutable.ts";
import { mergeSortSliceBy, sortSliceByKey } from "../../../collections/index-sort.ts";
import { u32Cmp } from "../../../common/answers.ts";
import type { Import } from "../../ast/decl.ts";
import { type Iter, body, slice } from "../../ast/index.ts";
import type { Ident } from "../../ast/name.ts";
import { Stmt, StmtTag } from "../../ast/stmt.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerReplace } from "../../fix.ts";
import { objectBoolOr, objectStrings, optionsObject } from "../../options.ts";
import { Fixable, Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { lineOf } from "../../source.ts";
import type { Span } from "../../span.ts";
import { commentsAfter, commentsBefore } from "../../tokens/index.ts";
import { toLowerCase } from "../../utils/text.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import type { Json } from "../../../sema/json.ts";

/** Enforce sorted `import` declarations within modules. */
export class SortImports implements Value {
  constructor(
    readonly ignoreCase: boolean,
    readonly ignoreDeclarationSort: boolean,
    readonly ignoreMemberSort: boolean,
    readonly allowSeparatedGroups: boolean,
    /** The position of each `Syntax` in `memberSyntaxSortOrder`. */
    readonly rank: [usize, usize, usize, usize],
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.eslint("sort-imports", Kind.Suggestion).withFixable(Fixable.Code);
  }

  static get ON(): Pinned<On> {
    return On.new().withStmts([StmtTag.Import]).finish();
  }

  compare(a: Bytes, b: Bytes): int {
    if (this.ignoreCase) return orderUtf16(cowDeref_U8s(toLowerCase(a)), cowDeref_U8s(toLowerCase(b)));
    return orderUtf16(a, b);
  }

  /** `specifiers.sort((a, b) => name(a) > name(b) ? 1 : -1)`: if two have the same name, the later one ends up first. */
  sort(specifiers: Lasting<ImportSpec[]>): void {
    const sorted = pinned(new Vec<[Cow<Bytes, Pinned<Buf>>, ImportSpec]>());
    sorted.reserve(specifiers.length);
    for (let i = specifiers.length - 1; i >= 0; i--) {
      const it = specifiers[i];
      const name = it.local().bytes();
      sorted.push([this.ignoreCase ? toLowerCase(name) : { kind: CowKind.Borrowed, value: name }, it]);
    }
    mergeSortSliceBy<[Cow<Bytes, Pinned<Buf>>, ImportSpec]>(sorted.all(), (a, b) => orderUtf16(cowDeref_U8s(a[0]), cowDeref_U8s(b[0])));
    const cows = sorted.all();
    const count = Math.min(specifiers.length, cows.length);
    for (let i = 0; i < count; i++) {
      const next = cows[i][1];
      specifiers[i] = next;
    }
  }

  /** Checks the order of the import declaration `statement` relative to the previous one. */
  checkDeclaration(statement: Stmt, cx: Pinned<Cx<SortImports, [Previous | null, u32]>>): void {
    const import_ = statement.asImport();
    if (import_ === null) return;
    if (import_.span().start >= cx.state[1]) return;
    const syntax = usedMemberSyntax(import_);
    const firstLocalMemberName = getFirstLocalMemberName(import_);
    const this_ = new Previous(syntax, firstLocalMemberName, import_.span().end);
    const previous = cx.state[0];
    cx.state = [this_, cx.state[1]];
    if (previous === null) return;
    if (this.allowSeparatedGroups && lineOf(cx.base.file, import_.span().start) > (lineOf(cx.base.file, previous.end) + 1) >>> 0) return;
    const previousSyntax = previous.syntax;
    if (syntax !== previousSyntax) {
      if (at4(this.rank, syntax) < at4(this.rank, previousSyntax)) {
        const name = cx.base.file.language.isOxlint ? syntaxCapitalizedName : syntaxName;
        cx.report(statement, UNEXPECTED_SYNTAX_ORDER).data("syntaxA", name(syntax)).data("syntaxB", name(previousSyntax)).drop();
        return;
      }
      return;
    }
    if (firstLocalMemberName !== null) {
      const previousName = previous.firstLocalMemberName;
      if (previousName !== null && this.compare(firstLocalMemberName, previousName) === -1) {
        cx.report(statement, SORT_IMPORTS_ALPHABETICALLY).drop();
      }
    }
  }

  static new(options: Lasting<Json[]>): SortImports {
    const options2 = optionsObject(options, 0);
    let rank: [usize, usize, usize, usize] = [0, 1, 2, 3];
    const all = objectStrings(options2, "memberSyntaxSortOrder").all();
    for (let position = 0; position < all.length; position++) {
      const name = all[position];
      let syntax: Syntax | null = null;
      for (const item of [SYNTAX_ALL[0], SYNTAX_ALL[1], SYNTAX_ALL[2], SYNTAX_ALL[3]] as const) {
        if (syntaxName(item) === name) {
          syntax = item;
          break;
        }
      }
      if (syntax !== null) rank = with4(rank, syntax, position);
    }
    return new SortImports(
      /* ignoreCase */ objectBoolOr(options2, "ignoreCase", false),
      /* ignoreDeclarationSort */ objectBoolOr(options2, "ignoreDeclarationSort", false),
      /* ignoreMemberSort */ objectBoolOr(options2, "ignoreMemberSort", false),
      /* allowSeparatedGroups */ objectBoolOr(options2, "allowSeparatedGroups", false),
      rank,
    );
  }

  narrow(given: File): On {
    let on: Pinned<On> = On.new();
    if (!this.ignoreDeclarationSort) on = on.finish();
    if (!this.ignoreMemberSort) on = on.withStmts([StmtTag.Import]);
    return on.copy();
  }

  start(file: File): [Previous | null, u32] | null {
    if (!file.hasStmts([StmtTag.Import])) return null;
    // oxlint stops at the first statement that isn't an import declaration.
    const iterator: Pinned<Iter<Stmt>> = body(file).iter();
    let end: u32;
    if (file.language.isOxlint) {
      let sum: Stmt | null = null;
      let skips = true;
      for (let next: Stmt | null = iterator.next(Stmt); next !== null; next = iterator.next(Stmt)) {
        if (skips && next.directive() !== null) continue;
        skips = false;
        if (next.tag() !== StmtTag.Import) break;
        sum = next;
      }
      end = sum !== null ? sum.span().end : 0;
    } else {
      end = 0xffffffff;
    }
    return end > 0 ? [null, end] : null;
  }

  finish(cx: Pinned<Cx<SortImports, [Previous | null, u32]>>): void {
    const file = cx.base.file;
    const start = (it: Stmt): u32 => it.spannedSpan().start;
    const list = mappedList<u32, Stmt>(file.stmtsOf(StmtTag.Import), item => Stmt.fromRaw(file, item)).all();
    if (
      allFrom(1, list.length, i => {
        return orderOf(start(list[i - 1]), start(list[i])) <= 0;
      })
    ) {
      for (const item of file.stmtsOf(StmtTag.Import)) {
        const it = Stmt.fromRaw(file, item);
        this.checkDeclaration(it, cx);
      }
      return;
    }
    const sorted = mappedList<u32, Stmt>(file.stmtsOf(StmtTag.Import), item => Stmt.fromRaw(file, item));
    sortSliceByKey(sorted.all(), start, u32Cmp);
    for (const item of sorted.all()) this.checkDeclaration(item, cx);
  }

  onStmt(statement: Stmt, cx: Pinned<Cx<SortImports, [Previous | null, u32]>>): void {
    const import_ = statement.asImport();
    if (import_ === null) return;
    if (import_.span().start >= cx.state[1]) return;
    const specifiers = import_.named();
    const rest = pinned(specifiers.iter());
    const importSpec = rest.next(ImportSpec);
    const before = importSpec !== null ? importSpec.local().bytes() : null;
    if (before === null) return;
    let before2 = before;
    let found: ImportSpec | null = null;
    for (let specifier = rest.next(ImportSpec); specifier !== null; specifier = rest.next(ImportSpec)) {
      const name = specifier.local().bytes();
      const old = before2;
      before2 = name;
      if (this.compare(old, name) === 1) {
        found = specifier;
        break;
      }
    }
    const firstUnsorted = found;
    if (firstUnsorted === null) return;
    const gone = pinned(
      cx
        .report(firstUnsorted, SORT_MEMBERS_ALPHABETICALLY)
        .data("memberName", firstUnsorted.local())
        .fix((fixer: File): Pinned<Fix> | null => {
          const found = specifiers.some(
            ImportSpec,
            specifier => commentsBefore(fixer, specifier).sizeHint()[0] > 0 || commentsAfter(fixer, specifier).sizeHint()[0] > 0,
          );
          if (found) return null;
          const original = specifiers.collect(ImportSpec);
          const sorted = pinned(original.clone());
          this.sort(sorted.all());
          // The text between the specifiers stays where it is.
          const text = pinned(new Buf());
          const importSpecs = sorted.all();
          for (let i = 0; i < importSpecs.length; i++) {
            const specifier = importSpecs[i];
            text.add(specifier.text());
            const at = i + 1;
            if (i < original.length && at < original.length) {
              const this_ = original.room[i];
              const next = original.room[at];
              text.add(slice(fixer, this_.spannedSpan().between(next.spannedSpan())));
            }
          }
          if (original.length === 0) return null;
          if (original.length === 0) return null;
          return fixerReplace<Span, Pinned<Buf>>(
            fixer,
            original.room[0].spannedSpan().to(original.room[original.length - 1].spannedSpan()),
            text,
          );
        }),
    );
    gone.drop();
  }
}

const SORT_IMPORTS_ALPHABETICALLY: Message = Message.new("sortImportsAlphabetically", "Imports should be sorted alphabetically.");

const SORT_MEMBERS_ALPHABETICALLY: Message = Message.new(
  "sortMembersAlphabetically",
  "Member '{{memberName}}' of the import declaration should be sorted alphabetically.",
);

const UNEXPECTED_SYNTAX_ORDER: Message = Message.new("unexpectedSyntaxOrder", "Expected '{{syntaxA}}' syntax before '{{syntaxB}}' syntax.");

const enum Syntax {
  /** `import "m"` */
  None,
  /** `import * as a from "m"` */
  All,
  /** `import { a, b } from "m"` */
  Multiple,
  /** `import { a } from "m"` */
  Single,
}

const SYNTAX_ALL: [Syntax, Syntax, Syntax, Syntax] = [Syntax.None, Syntax.All, Syntax.Multiple, Syntax.Single];

function syntaxName(self: Syntax): string {
  "use inline";
  switch (self) {
    case Syntax.None:
      return "none";
    case Syntax.All:
      return "all";
    case Syntax.Multiple:
      return "multiple";
    default:
      return "single";
  }
}

/** The name as oxlint prints it. */
function syntaxCapitalizedName(self: Syntax): string {
  "use inline";
  switch (self) {
    case Syntax.None:
      return "None";
    case Syntax.All:
      return "All";
    case Syntax.Multiple:
      return "Multiple";
    default:
      return "Single";
  }
}

/** ESLint's `usedMemberSyntax` */
function usedMemberSyntax(import_: Import): Syntax {
  const hasDefault = import_.default() !== null;
  const hasNamespace = import_.namespace() !== null;
  const x = bitOf(hasDefault) + bitOf(hasNamespace) + import_.named().getLen(ImportSpec);
  if (x === 0) return Syntax.None;
  if (hasNamespace && !hasDefault) return Syntax.All;
  if (x === 1) return Syntax.Single;
  return Syntax.Multiple;
}

/** ESLint's `getFirstLocalMemberName` */
function getFirstLocalMemberName(import_: Import): Bytes | null {
  const namespace = import_.default() ?? import_.namespace();
  let first: Ident | null;
  if (namespace !== null) {
    first = namespace;
  } else {
    const named = import_.named().first(ImportSpec);
    first = named !== null ? named.local() : null;
  }
  return first !== null ? first.bytes() : null;
}

/** The parts of the previous import declaration that are compared. */
export class Previous implements Value {
  constructor(
    readonly syntax: Syntax,
    readonly firstLocalMemberName: Bytes | null,
    readonly end: u32,
  ) {}
}
