"use on demand";
"use among threads";
import { fourBytes, oneByte, zeros } from "../../../rust/buf.ts";
import {
  type Bytes,
  NOTHING,
  cut,
  endsWithText,
  isAsciiAlphanumeric,
  isAsciiDigit,
  isText,
  kept,
  startsWithText,
} from "../../../rust/bytes.ts";
import { orderOf, unreachable } from "../../../rust/core.ts";
import { ThrownUsize, allFrom } from "../../../rust/lists.ts";
import { Scrap } from "../../../rust/scraps.ts";
import { Vec, pinned, searchBy, sortPart } from "../../../rust/vec.ts";
import { Wide } from "../../../rust/wide.ts";
import { bitOf, ch, int, letters, subarray, u64, wrapU64 } from "dough";
import { hasBom, isModule } from "../../ahead.ts";
import { contains, containsChar, indexOf, indexOfAny, indexOfCharUsize } from "../../bun-core/string/immutable.ts";
import { findJsLineBreak } from "../../bun-core/string/immutable/whitespace.ts";
import {
  charAndSize,
  isIdentifierStart,
  peekUnicodeEscape,
  scanIdentifierParts,
  startsWithLineBreak,
} from "../../bun-core/string/index.ts";
import { Parser, SourceType } from "../language.ts";
import type { File } from "../runner.ts";
import { RawToken, TokenKind, skipTrivia, skipTriviaBack } from "./index.ts";
import { sourceType } from "../utils/oxlint.ts";
import { type ScannerStops, ScannerStopsBuffer, stopsNext, stopsRun } from "../../model/highway.ts";
import { KNOWN_this, atomIsSome } from "../../sema/atom.ts";
import {
  BinOp,
  type Expr,
  type ExprId,
  ExprKindTag,
  FLAGS_PRIVATE,
  FLAGS_PROTECTED,
  FLAGS_PUBLIC,
  FLAGS_STATIC,
  type Flags,
  type IdList,
  MemberKind,
  ModifierKindTag,
  type Name,
  NameKind,
  PatKindTag,
  PropKeyKind,
  StmtKindTag,
  type TypeNodeId,
  TypeNodeKindTag,
  VarKind,
  modifierText,
} from "../../sema/hir.ts";

let keptRawToken: PerThread<Pinned<Scrap<RawToken>> | null> = null;
const scrapOfRawToken = (): Pinned<Scrap<RawToken>> => (keptRawToken ??= pinned(new Scrap<RawToken>()));

const enum Word {
  Name,
  Reserved,
  /** Not reserved in ES5 and earlier. */
  ReservedSinceEs6,
  /** Reserved, but not a JavaScript keyword. */
  Enum,
  Null,
  Boolean,
  /** Reserved in strict mode. espree always treats it as a keyword. */
  StrictAndEspree,
  /** Reserved in strict mode. */
  Strict,
}

/** Indexed by `hash`: the word's bytes as two little-endian numbers, and its kind. */
const WORD_BY_HASH: Lasting<[u64, u64, Word][]> = [
  [0n, 0n, Word.Name],
  [0x6b61657262n, 0n, Word.Reserved],
  [0x65736c6166n, 0n, Word.Boolean],
  [0n, 0n, Word.Name],
  [0n, 0n, Word.Name],
  [0x74726f707865n, 0n, Word.ReservedSinceEs6],
  [0x73646e65747865n, 0n, Word.ReservedSinceEs6],
  [26217n, 0n, Word.Reserved],
  [0n, 0n, Word.Name],
  [0n, 0n, Word.Name],
  [0n, 0n, Word.Name],
  [0n, 0n, Word.Name],
  [0n, 0n, Word.Name],
  [0x63696c627570n, 0n, Word.Strict],
  [0n, 0n, Word.Name],
  [0n, 0n, Word.Name],
  [0n, 0n, Word.Name],
  [0n, 0n, Word.Name],
  [0n, 0n, Word.Name],
  [0n, 0n, Word.Name],
  [0x68746977n, 0n, Word.Reserved],
  [0n, 0n, Word.Name],
  [0n, 0n, Word.Name],
  [0n, 0n, Word.Name],
  [0n, 0n, Word.Name],
  [0n, 0n, Word.Name],
  [0x656c696877n, 0n, Word.Reserved],
  [0x74736e6f63n, 0n, Word.ReservedSinceEs6],
  [0n, 0n, Word.Name],
  [0x65746176697270n, 0n, Word.Strict],
  [0x65756e69746e6f63n, 0n, Word.Reserved],
  [0x65746365746f7270n, 100n, Word.Strict],
  [0n, 0n, Word.Name],
  [0x6e6f6974636e7566n, 0n, Word.Reserved],
  [0n, 0n, Word.Name],
  [28516n, 0n, Word.Reserved],
  [0x686374697773n, 0n, Word.Reserved],
  [0x666f65707974n, 0n, Word.Reserved],
  [0n, 0n, Word.Name],
  [0n, 0n, Word.Name],
  [0n, 0n, Word.Name],
  [0n, 0n, Word.Name],
  [0x7373616c63n, 0n, Word.ReservedSinceEs6],
  [0x646c656979n, 0n, Word.StrictAndEspree],
  [0n, 0n, Word.Name],
  [0x7265707573n, 0n, Word.ReservedSinceEs6],
  [0x74656cn, 0n, Word.StrictAndEspree],
  [0n, 0n, Word.Name],
  [0x726176n, 0n, Word.Reserved],
  [0n, 0n, Word.Name],
  [0n, 0n, Word.Name],
  [0x636974617473n, 0n, Word.StrictAndEspree],
  [0n, 0n, Word.Name],
  [0x6d756e65n, 0n, Word.Enum],
  [0n, 0n, Word.Name],
  [0n, 0n, Word.Name],
  [0n, 0n, Word.Name],
  [0n, 0n, Word.Name],
  [0x726f66n, 0n, Word.Reserved],
  [0n, 0n, Word.Name],
  [0n, 0n, Word.Name],
  [0n, 0n, Word.Name],
  [0n, 0n, Word.Name],
  [0x65736c65n, 0n, Word.Reserved],
  [0n, 0n, Word.Name],
  [0n, 0n, Word.Name],
  [0n, 0n, Word.Name],
  [0n, 0n, Word.Name],
  [0x77656en, 0n, Word.Reserved],
  [0x797274n, 0n, Word.Reserved],
  [0x65757274n, 0n, Word.Boolean],
  [0n, 0n, Word.Name],
  [0n, 0n, Word.Name],
  [0n, 0n, Word.Name],
  [0n, 0n, Word.Name],
  [0n, 0n, Word.Name],
  [0n, 0n, Word.Name],
  [0n, 0n, Word.Name],
  [0n, 0n, Word.Name],
  [0n, 0n, Word.Name],
  [0n, 0n, Word.Name],
  [0n, 0n, Word.Name],
  [0n, 0n, Word.Name],
  [0n, 0n, Word.Name],
  [0n, 0n, Word.Name],
  [0n, 0n, Word.Name],
  [0n, 0n, Word.Name],
  [0n, 0n, Word.Name],
  [0n, 0n, Word.Name],
  [0x6574656c6564n, 0n, Word.Reserved],
  [0x746c7561666564n, 0n, Word.Reserved],
  [0x7265676775626564n, 0n, Word.Reserved],
  [0x796c6c616e6966n, 0n, Word.Reserved],
  [0n, 0n, Word.Name],
  [0n, 0n, Word.Name],
  [28265n, 0n, Word.Reserved],
  [0x65736163n, 0n, Word.Reserved],
  [0x6863746163n, 0n, Word.Reserved],
  [0n, 0n, Word.Name],
  [0n, 0n, Word.Name],
  [0n, 0n, Word.Name],
  [0n, 0n, Word.Name],
  [0x6361667265746e69n, 101n, Word.Strict],
  [0x65636e6174736e69n, 26223n, Word.Reserved],
  [0x74726f706d69n, 0n, Word.ReservedSinceEs6],
  [0n, 0n, Word.Name],
  [0n, 0n, Word.Name],
  [0x64696f76n, 0n, Word.Reserved],
  [0x6e656d656c706d69n, 29556n, Word.Strict],
  [0n, 0n, Word.Name],
  [0n, 0n, Word.Name],
  [0n, 0n, Word.Name],
  [0n, 0n, Word.Name],
  [0n, 0n, Word.Name],
  [0x6567616b636170n, 0n, Word.Strict],
  [0x6e7275746572n, 0n, Word.Reserved],
  [0n, 0n, Word.Name],
  [0x6c6c756en, 0n, Word.Null],
  [0n, 0n, Word.Name],
  [0n, 0n, Word.Name],
  [0x73696874n, 0n, Word.Reserved],
  [0x776f726874n, 0n, Word.Reserved],
  [0n, 0n, Word.Name],
  [0n, 0n, Word.Name],
  [0n, 0n, Word.Name],
  [0n, 0n, Word.Name],
  [0n, 0n, Word.Name],
  [0n, 0n, Word.Name],
];

const WORD_BY_HASH_AT_HAND: Inline<Lasting<[u64, u64, Word][]>, 128> = WORD_BY_HASH.slice();

function equalsDialect(dialect: Dialect, dialect2: Dialect): boolean {
  switch (dialect.kind) {
    case DialectKind.Espree:
      return dialect2.kind === DialectKind.Espree && dialect.isEs5 === dialect2.isEs5;
    case DialectKind.TypeScript:
      return dialect2.kind === DialectKind.TypeScript;
    case DialectKind.Oxc:
      return dialect2.kind === DialectKind.Oxc;
  }
}

/** The parsers agree on where every token is. They disagree on the type of some words. */
const enum DialectKind {
  /**
   * JavaScript files, unless the config selects `@typescript-eslint/parser`: espree, ESLint's default parser.
   * - `static`, `let` and `yield` are a `Keyword` everywhere, even as a property name. Up to ES5 only `static` is.
   * - Every name in a JSX tag is a `JSXIdentifier`.
   * - Unless the file is a module, `<!--` starts a comment, and so does `-->` at the start of a line.
   */
  Espree,
  /**
   * All other files: typescript-estree.
   * - `implements`, `interface`, `let`, `package`, `private`, `protected`, `public`, `static` and `yield` are a
   *   `Keyword` where they act as one and an `Identifier` where they're a name.
   * - In a JSX tag `this` is a `Keyword`, and both names in `a:b` are an `Identifier`.
   * - Anywhere inside a JSX element, the `a` and `b` of the expression `a.b` are a `JSXIdentifier`.
   * - A `#!` with nothing after it on its line isn't a comment.
   */
  TypeScript,
  /**
   * Every file linted with an oxlint config, whatever its language: what oxlint passes to a plugin.
   * - `static`, `let` and `yield` are a `Keyword` everywhere, as in espree.
   * - `implements`, `interface`, `package`, `private`, `protected` and `public` are a `Keyword` where they act as
   *   one, as in typescript-estree.
   * - Every name in a JSX tag is a `JSXIdentifier`, except that a `this` at the start of a tag is a `Keyword`.
   */
  Oxc,
}
type Dialect =
  | { readonly kind: DialectKind.Espree; readonly isEs5: boolean }
  | { readonly kind: DialectKind.TypeScript }
  | { readonly kind: DialectKind.Oxc };

/** Ascending positions that are also queried in ascending order. */
class Positions implements Value {
  constructor(
    readonly list: Inline<Pinned<Vec<u32>>>,
    public next: usize,
  ) {}

  moved(): Positions {
    return new Positions(this.list.moved(), this.next);
  }

  static default(): Positions {
    return new Positions(new Vec<u32>(), 0);
  }

  push(this: Pinned<Positions>, at: u32): void {
    this.list.push(at);
  }

  sort(this: Pinned<Positions>): void {
    if (!allFrom(1, this.list.length, i => this.list.room[i - 1] <= this.list.room[i])) {
      sortPart(this.list.room, 0, this.list.length, (x, y) => orderOf(x, y));
    }
  }

  has(this: Pinned<Positions>, at: usize): boolean {
    "use inline";
    for (;;) {
      const at2 = this.next;
      if (at2 >= this.list.length) break;
      const next = this.list.room[at2];
      if (next >= at) return next === at;
      this.next++;
    }
    return false;
  }
}

/** Positions where the text alone is ambiguous. */
class Marks implements Value {
  constructor(
    /** The start and end of each regular expression. */
    readonly regexes: Inline<Pinned<Vec<[u32, u32]>>>,
    public nextRegex: usize,
    /** The `<` of each JSX element and fragment. */
    readonly elements: Inline<Pinned<Positions>>,
    /**
     * The operators `<<`, `>>`, `>>>`, `>=`, `<<=`, `>>=` and `>>>=`. Any other `<` or `>` followed by one of these
     * characters is its own token.
     */
    readonly shifts: Inline<Pinned<Positions>>,
    /**
     * Reserved words used as a name: of a property or member, or in an import or export. Those after a `.` aren't
     * listed.
     */
    readonly names: Inline<Pinned<Positions>>,
    /** [`Dialect.TypeScript`]: words that are reserved only in strict mode, where they act as a keyword. */
    readonly keywords: Inline<Pinned<Positions>>,
    /** `Dialect.TypeScript`, in a file with JSX: the `a` and `b` of each `a.b`. */
    readonly accesses: Inline<Pinned<Positions>>,
  ) {}

  moved(): Marks {
    return new Marks(
      this.regexes.moved(),
      this.nextRegex,
      this.elements.moved(),
      this.shifts.moved(),
      this.names.moved(),
      this.keywords.moved(),
      this.accesses.moved(),
    );
  }

  static default(): Marks {
    "use inline";
    return new Marks(
      /* regexes */ new Vec<[u32, u32]>(),
      /* nextRegex */ 0,
      /* elements */ Positions.default(),
      /* shifts */ Positions.default(),
      /* names */ Positions.default(),
      /* keywords */ Positions.default(),
      /* accesses */ Positions.default(),
    );
  }

  static new(file: File, stops: ScannerStops, dialect: Dialect): Marks {
    const hir = file.hir;
    const text = file.hir.text;
    const isTypescript = dialect.kind !== DialectKind.Espree;
    const marksAccesses = dialect.kind === DialectKind.TypeScript && hir.jsx.length !== 0;
    const marks = pinned(Marks.default());
    const all = hir.exprs;
    const count = all.length;
    for (let i = 0; i < count; i++) {
      const e = all[i];
      const kind = e.kind;
      let operand: ExprId;
      arm: {
        switch (kind.kind) {
          case ExprKindTag.Regex:
            marks.regexes.push([e.pos, e.end]);
            continue;
          case ExprKindTag.Jsx:
            marks.elements.push(e.pos);
            continue;
          case ExprKindTag.Binary:
            if (kind.op === BinOp.Shl || kind.op === BinOp.Shr || kind.op === BinOp.UShr || kind.op === BinOp.Ge) {
              operand = kind.left;
              break arm;
            }
            break;
          case ExprKindTag.Assign:
            if (
              kind.op !== 255 &&
              ((kind.op as BinOp) === BinOp.Shl || (kind.op as BinOp) === BinOp.Shr || (kind.op as BinOp) === BinOp.UShr)
            ) {
              operand = kind.target;
              break arm;
            }
            break;
          case ExprKindTag.AsConst:
            marks.asConst(text, e);
            continue;
          case ExprKindTag.Yield:
            if (isTypescript) {
              marks.keywords.push(e.pos);
              continue;
            }
            break;
          case ExprKindTag.Dot: {
            const obj = kind.obj;
            if (marksAccesses) {
              marks.accesses.push(hir.namePos(i));
              if (obj < hir.exprs.length) {
                const obj2 = hir.exprs[obj];
                if (obj2.kind.kind === ExprKindTag.Ident) {
                  const at = skipTrivia(text, obj2.end);
                  if (!(at < text.length && text[at] === ch(")"))) marks.accesses.push(obj2.pos);
                }
              }
              continue;
            }
            break;
          }
        }
        continue;
      }
      marks.shifts.push(operatorAfter(text, operand < hir.exprs.length ? hir.exprs[operand].end : 0));
    }
    for (const prop of hir.props) {
      if (prop.nameKind === NameKind.Identifier && prop.key.kind === PropKeyKind.Name) marks.withName(text, stops, prop.pos);
    }
    for (const member of hir.members) {
      const kind = member.kind;
      if (kind === MemberKind.Property || kind === MemberKind.Method || kind === MemberKind.Getter || kind === MemberKind.Setter) {
        marks.withName(text, stops, member.namePos);
      } else if (member.kind === MemberKind.StaticBlock && isTypescript) {
        marks.keywords.push(member.start);
      }
    }
    for (const prop of hir.patProps) marks.withName(text, stops, prop.keyPos);
    for (const member of hir.enumMembers) marks.withName(text, stops, member.pos);
    for (const spec of hir.importSpecs) marks.withName(text, stops, spec.importedPos);
    for (const spec of hir.exportSpecs) {
      marks.withName(text, stops, spec.localPos);
      marks.withName(text, stops, spec.pos);
    }
    for (const stmt of hir.stmts) {
      const kind = stmt.kind;
      if (kind.kind === StmtKindTag.ExportStar) {
        const { alias, aliasPos } = kind;
        if (atomIsSome(alias)) marks.withName(text, stops, aliasPos);
      }
    }
    if (isTypescript) {
      marks.typescriptNames(file, stops);
      marks.strictModeKeywords(file);
    }
    if (marksAccesses) marks.accessesInTypes(file);
    if (
      !allFrom(1, marks.regexes.length, i => {
        const regexe = marks.regexes.room[i - 1];
        const marksRegexe = marks.regexes.room[i];
        const x = regexe[0];
        const marksRegexeX = marksRegexe[0];
        const regexeX = regexe[1];
        const x2 = marksRegexe[1];
        return (orderOf(x, marksRegexeX) || orderOf(regexeX, x2)) <= 0;
      })
    ) {
      sortPart(marks.regexes.room, 0, marks.regexes.length, (x, y) => {
        const x2 = x[0];
        const x3 = y[0];
        const x4 = x[1];
        const x5 = y[1];
        return orderOf(x2, x3) || orderOf(x4, x5);
      });
    }
    const positionss: Lasting<Pinned<Positions>[]> = [marks.elements, marks.shifts, marks.names, marks.keywords, marks.accesses];
    for (const list of positionss) list.sort();
    return marks.moved();
  }

  /** Marks the name at `at` if it's a reserved word. */
  withName(this: Pinned<Marks>, text: Bytes, stops: ScannerStops, at: u32): void {
    const len = stopsRun(stops.afterName, at);
    const word = wordFromChunk(Chunk.at(text, at), len);
    if (!(word === Word.Name || word === Word.Strict || word === Word.StrictAndEspree)) this.names.push(at);
  }

  /** `A.B` in a type isn't an expression, with two exceptions. */
  accessesInTypes(this: Pinned<Marks>, file: File): void {
    const hir = file.hir;
    // Only the HIR treats the operand of `typeof a.b` as an expression.
    const operands = pinned(new Vec<u32>());
    for (const ty of hir.types) {
      const kind = ty.kind;
      if (kind.kind === TypeNodeKindTag.Typeof) {
        const [from, to]: [usize, usize] = kind.name.range();
        const names: Lasting<Name[]> = from <= to && to <= hir.names.length ? subarray(hir.names, from, to) : [];
        for (const name of names) operands.push(name.pos());
      }
    }
    if (operands.length !== 0) {
      sortPart(operands.room, 0, operands.length, (x, y) => orderOf(x, y));
      this.accesses.list.retain(at => searchBy(operands.all(), x => orderOf(x, at)) instanceof ThrownUsize);
    }
    // TypeScript parses a class's `implements` and an interface's `extends` entries as expressions.
    const interfaces = hir.interfaces;
    for (const classe of hir.classes) {
      const idLists: Lasting<IdList<TypeNodeId>[]> = [classe.implements_, classe.otherImplements];
      for (const list of idLists) {
        const [from, to]: [usize, usize] = list.range();
        const all: Lasting<u32[]> = from <= to && to <= hir.ids.length ? subarray(hir.ids, from, to) : [];
        for (const ty of all) {
          const typeNodeKind = ty < hir.types.length ? hir.types[ty].kind : null;
          if (typeNodeKind !== null && typeNodeKind.kind === TypeNodeKindTag.Ref) {
            const name = typeNodeKind.name;
            if (name.len > 1) {
              const [from2, to]: [usize, usize] = name.range();
              const names: Lasting<Name[]> = from2 <= to && to <= hir.names.length ? subarray(hir.names, from2, to) : [];
              for (const name of names) this.accesses.list.push(name.pos());
            }
          }
        }
      }
    }
    for (const part of interfaces) {
      const idLists: Lasting<IdList<TypeNodeId>[]> = [part.extends_, part.otherHeritage];
      for (const list of idLists) {
        const [from, to]: [usize, usize] = list.range();
        const all: Lasting<u32[]> = from <= to && to <= hir.ids.length ? subarray(hir.ids, from, to) : [];
        for (const ty of all) {
          const typeNodeKind = ty < hir.types.length ? hir.types[ty].kind : null;
          if (typeNodeKind !== null && typeNodeKind.kind === TypeNodeKindTag.Ref) {
            const name = typeNodeKind.name;
            if (name.len > 1) {
              const [from2, to]: [usize, usize] = name.range();
              const names: Lasting<Name[]> = from2 <= to && to <= hir.names.length ? subarray(hir.names, from2, to) : [];
              for (const name of names) this.accesses.list.push(name.pos());
            }
          }
        }
      }
    }
  }

  typescriptNames(this: Pinned<Marks>, file: File, stops: ScannerStops): void {
    const hir = file.hir;
    const text = file.hir.text;
    for (const elem of hir.tupleElems) {
      if (atomIsSome(elem.name)) {
        const start = elem.hasDots ? skipTrivia(text, (elem.start + 3) >>> 0) : elem.start;
        this.withName(text, stops, start);
      }
    }
    for (const pat of hir.pats) {
      // `function f(this: T) {}`
      const kind = pat.kind;
      if (kind.kind === PatKindTag.Ident && kind.value === KNOWN_this) this.names.push(pat.pos);
    }
    for (const name of hir.names) {
      // `typeof this.a`
      if (name.text === KNOWN_this && !name.isQualified()) this.names.push(name.pos());
    }
  }

  /** The `const` in `a as const` and `<const>a` is a type name. A JSDoc cast's `const` is in a comment. */
  asConst(this: Pinned<Marks>, text: Bytes, e: Expr): void {
    const all: Lasting<u32[]> = [skipTrivia(text, (e.pos + 1) >>> 0), Math.max(e.end - 5, 0)];
    for (const at of all) if (at <= text.length && startsWithText(cut(text, at), "const")) this.names.push(at);
  }

  strictModeKeywords(this: Pinned<Marks>, file: File): void {
    const hir = file.hir;
    const text = file.hir.text;
    for (const modifier of hir.modifiers) {
      const kind = modifier.kind;
      if (kind.kind === ModifierKindTag.Keyword) {
        const flag = kind.value;
        if ((WORDS & flag) >>> 0 === flag) {
          const at = (modifier.pos + (modifierText(flag).length >>> 0)) >>> 0;
          const flagModifierText = modifierText(flag);
          if (at <= text.length && endsWithText(cut(text, 0, at), flagModifierText))
            this.keywords.push((at - (flagModifierText.length >>> 0)) >>> 0);
        }
      }
    }
    for (const decl of hir.varDecls) {
      if (decl.kind === VarKind.Let) {
        const at = decl.loc.pos;
        if (at <= text.length && endsWithText(cut(text, 0, at), "let")) this.keywords.push((at - (3 >>> 0)) >>> 0);
      }
    }
    for (const interface_ of hir.interfaces) {
      const at = skipTriviaBack(text, interface_.namePos);
      if (at <= text.length && endsWithText(cut(text, 0, at), "interface")) this.keywords.push((at - (9 >>> 0)) >>> 0);
    }
    for (const classe of hir.classes) {
      const at = classe.implements_.start;
      const first = at < hir.ids.length && !classe.implements_.isEmpty() ? hir.ids[at] : null;
      const first2 = first !== null ? (first < hir.types.length ? hir.types[first] : null) : null;
      if (first2 !== null) {
        const at = skipTriviaBack(text, first2.pos);
        if (at <= text.length && endsWithText(cut(text, 0, at), "implements")) this.keywords.push((at - (10 >>> 0)) >>> 0);
      }
    }
  }

  /** Returns the end of the regular expression that starts at `at`. */
  regexEnd(this: Pinned<Marks>, at: usize): usize | null {
    "use inline";
    for (;;) {
      const at2 = this.nextRegex;
      if (at2 >= this.regexes.length) break;
      const start = this.regexes.room[at2][0];
      const end = this.regexes.room[at2][1];
      if (start >= at) return start === at && end > start ? end : null;
      this.nextRegex++;
    }
    return null;
  }
}

/** Returns the start of the operator after an operand that ends at `at`, skipping the operand's closing parentheses. */
function operatorAfter(text: Bytes, at: u32): u32 {
  "use inline";
  for (;;) {
    at = skipTrivia(text, at);
    if (!(at < text.length && text[at] === ch(")"))) return at;
    at = (at + 1) >>> 0;
  }
}

const WORDS: Flags = FLAGS_STATIC | FLAGS_PRIVATE | FLAGS_PROTECTED | FLAGS_PUBLIC;

/** Returns the position of the first byte at or after `at` that's in `stops`, or the end of `text`. */
function find(text: Bytes, at: usize, stops: Bytes): usize {
  "use inline";
  const rest = at <= text.length ? cut(text, at) : NOTHING;
  const index = indexOfAny(rest, stops);
  return index !== null ? at + index : text.length;
}

/** Returns the end of the line that contains `from`. */
function findLineEnd(text: Bytes, from: usize): usize {
  "use inline";
  const rest = from <= text.length ? cut(text, from) : NOTHING;
  const jsLineBreak = findJsLineBreak(rest);
  return jsLineBreak !== null ? from + jsLineBreak[0] : text.length;
}

/** 16 bytes of the text, for comparing a whole word in one step. */
class Chunk implements Value {
  constructor(
    readonly first: u64,
    readonly second: u64,
  ) {}

  /** Loads the bytes at `at`, zero-padded past the end of the text. */
  static at(text: Bytes, at: usize): Chunk {
    "use inline";
    if (at <= text.length && text.length - at >= 16) {
      const bytes = cut(text, at, at + 16);
      const bytes2 = Wide.load(bytes, 0);
      return new Chunk(bytes2.low, bytes2.high);
    }
    return Chunk.atEnd(text, at);
  }

  static atEnd(text: Bytes, at: usize): Chunk {
    "use cold";
    const rest = at <= text.length ? cut(text, at) : NOTHING;
    const bytes = zeros(16);
    bytes.set(rest);
    const bytes2 = Wide.load(bytes, 0);
    return new Chunk(bytes2.low, bytes2.high);
  }
}

/** A perfect hash: no two words in `ALL` collide. */
function wordHash(first: u8, second: u8, len: usize): usize {
  "use inline";
  return (first * 11 + second * 123 + len) % 128;
}

/** Classifies the first `len` bytes of `chunk`. */
function wordFromChunk(chunk: Chunk, len: usize): Word {
  if (!(len >= 2 && len <= 10)) return Word.Name;
  const low: u64 = len < 8 ? chunk.first & wrapU64(wrapU64(1n << u64(8 * len)) - 1n) : chunk.first;
  const high: u64 = len > 8 ? chunk.second & wrapU64(wrapU64(1n << u64(8 * (len - 8))) - 1n) : 0n;
  const candidate = WORD_BY_HASH_AT_HAND[wordHash(int(low & 255n), int((low >> 8n) & 255n), len)];
  if (candidate[0] === low && candidate[1] === high) return candidate[2];
  return Word.Name;
}

function wordFromBytes(word: Bytes): Word {
  "use inline";
  return wordFromChunk(Chunk.at(word, 0), word.length);
}

/** The context the scanner is currently in, and returns to afterwards. */
const enum Mode {
  Code,
  /** After the `<` of `<a b="c">` or `<a/>`. */
  OpeningTag,
  /** After the `</` of `</a>`. */
  ClosingTag,
  /** Between `<a>` and `</a>`. */
  Children,
}

const enum FrameKindTag {
  /** After the `${` of a template. The `}` continues the template. */
  Substitution,
  /** After a `{` in a JSX tag or among JSX children. The `}` returns there. */
  Container,
  /** Inside a JSX element. The mode is the one around the element. */
  Element,
  /** After the `<` of a JSX tag's type arguments. The `>` returns to the tag. */
  TypeArguments,
}
type FrameKind =
  | { readonly kind: FrameKindTag.Substitution }
  | { readonly kind: FrameKindTag.Container; readonly value: Mode }
  | { readonly kind: FrameKindTag.Element; readonly value: Mode }
  | { readonly kind: FrameKindTag.TypeArguments };

class Frame implements Value {
  constructor(
    readonly kind: FrameKind,
    /** The values of `Scanner.braces` and `Scanner.angles` outside this frame. */
    readonly braces: u32,
    readonly angles: u32,
  ) {}
}

class Scanner implements Value {
  constructor(
    readonly text: Bytes,
    /** Computed from `text`. */
    readonly stops: ScannerStops,
    public at: usize,
    readonly tokens: Inline<Pinned<Vec<RawToken>>>,
    readonly comments: Inline<Pinned<Vec<RawToken>>>,
    readonly marks: Inline<Pinned<Marks>>,
    readonly dialect: Dialect,
    /** True if `<!--` and `-->` start a comment. */
    readonly hasHtmlComments: boolean,
    readonly frames: Inline<Pinned<Vec<Frame>>>,
    /** Number of open `{` in the innermost frame. */
    public braces: u32,
    /** Number of open `<` in the innermost frame, if it's `TypeArguments`. */
    public angles: u32,
    /** Number of open JSX elements. */
    public elements: u32,
  ) {}

  moved(): Scanner {
    return new Scanner(
      this.text,
      this.stops,
      this.at,
      this.tokens.moved(),
      this.comments.moved(),
      this.marks.moved(),
      this.dialect,
      this.hasHtmlComments,
      this.frames.moved(),
      this.braces,
      this.angles,
      this.elements,
    );
  }

  static run(file: File, stops: ScannerStops, dialect: Dialect, marks: Pinned<Marks>): Scanner {
    const text = file.hir.text;
    const scanner = pinned(
      new Scanner(
        text,
        stops,
        /* at */ 0,
        /* tokens */ scrapOfRawToken().roomy(0 + Math.trunc(text.length / 5) + 1, Math.trunc(text.length / 5) + 16),
        /* comments */ new Vec<RawToken>(),
        marks.moved(),
        dialect,
        hasHtmlComments(file),
        /* frames */ new Vec<Frame>(),
        /* braces */ 0,
        /* angles */ 0,
        /* elements */ 0,
      ),
    );
    const start = startOfCode(file);
    if (startsWithText(cut(text, start), "#!")) {
      scanner.at = start;
      scanner.lineComment(TokenKind.Shebang);
      if (scanner.at === start + 2 && dialect.kind === DialectKind.TypeScript) scanner.comments.length = 0;
    }
    let mode = Mode.Code;
    while (scanner.at < text.length) {
      let mode2: Mode;
      switch (mode) {
        case Mode.Code:
          mode2 = scanner.code();
          break;
        case Mode.OpeningTag:
          mode2 = scanner.tag(false);
          break;
        case Mode.ClosingTag:
          mode2 = scanner.tag(true);
          break;
        default:
          mode2 = scanner.children();
          break;
      }
      mode = mode2;
    }
    return scanner.moved();
  }

  /** Adds the token from `start` to `end` and moves to `end`. */
  token(this: Pinned<Scanner>, kind: TokenKind, start: usize, end: usize): void {
    "use inline";
    const end2 = Math.min(end, this.text.length);
    this.tokens.push(new RawToken(start >>> 0, end2 >>> 0, kind));
    this.at = end2;
  }

  /** Adds a `len`-byte punctuator at the current position. */
  punctuator(this: Pinned<Scanner>, len: usize): void {
    "use inline";
    this.token(TokenKind.Punctuator, this.at, this.at + len);
  }

  byte(this: Pinned<Scanner>, at: usize): u8 {
    return at < this.text.length ? this.text[at] : 0;
  }

  enter(this: Pinned<Scanner>, kind: FrameKind): void {
    "use inline";
    this.frames.push(new Frame(kind, this.braces, this.angles));
    this.braces = 0;
    this.angles = 0;
  }

  leave(this: Pinned<Scanner>): void {
    "use inline";
    const frame = this.frames.length > 0 ? this.frames.pop() : null;
    if (frame !== null) {
      this.braces = frame.braces;
      this.angles = frame.angles;
    }
  }

  /** Handles a `}` in code. Returns the mode to switch back to, unless that's code. */
  closeBrace(this: Pinned<Scanner>): Mode | null {
    if (this.braces > 0) {
      this.braces = (this.braces - 1) >>> 0;
      this.punctuator(1);
      return null;
    }
    const frameKind = this.frames.length > 0 ? this.frames.room[this.frames.length - 1].kind : null;
    if (frameKind !== null && frameKind.kind === FrameKindTag.Substitution) {
      this.leave();
      this.template();
      return null;
    }
    if (frameKind !== null && frameKind.kind === FrameKindTag.Container) {
      const mode = frameKind.value;
      this.leave();
      this.punctuator(1);
      return mode;
    }
    this.punctuator(1);
    return null;
  }

  /** Handles the `<` of a JSX element inside `outer`. */
  openElement(this: Pinned<Scanner>, outer: Mode): Mode {
    this.punctuator(1);
    this.enter({ kind: FrameKindTag.Element, value: outer });
    this.elements = (this.elements + 1) >>> 0;
    return Mode.OpeningTag;
  }

  /** Handles a `>` in code that's its own token. Returns the mode to switch back to, unless that's code. */
  closeAngle(this: Pinned<Scanner>): Mode | null {
    this.punctuator(1);
    if (this.angles === 0) return null;
    this.angles = (this.angles - 1) >>> 0;
    if (this.angles === 0) {
      this.leave();
      return Mode.OpeningTag;
    }
    return null;
  }

  /** Scans JavaScript and TypeScript tokens until another mode starts or resumes. */
  code(this: Pinned<Scanner>): Mode {
    const text = this.text;
    for (;;) {
      let from: usize = this.at;
      // The branch predictor mostly guesses right whether zero, one or more whitespace bytes follow a token.
      if (this.byte(from) <= ch(" ")) {
        from++;
        // ASCII whitespace, plus control characters, which aren't part of any token.
        for (;;) {
          if (!(from < text.length && text[from] <= ch(" "))) break;
          from = stopsNext(this.stops.afterBlanks, from + 1);
        }
      }
      if (from >= text.length) {
        this.at = text.length;
        return Mode.Code;
      }
      const first = text[from];
      this.at = from;
      const next = this.byte(from + 1);
      matched: {
        arm: {
          switch (first) {
            case ch("a"):
            case ch("b"):
            case ch("c"):
            case ch("d"):
            case ch("e"):
            case ch("f"):
            case ch("g"):
            case ch("h"):
            case ch("i"):
            case ch("j"):
            case ch("k"):
            case ch("l"):
            case ch("m"):
            case ch("n"):
            case ch("o"):
            case ch("p"):
            case ch("q"):
            case ch("r"):
            case ch("s"):
            case ch("t"):
            case ch("u"):
            case ch("v"):
            case ch("w"):
            case ch("x"):
            case ch("y"):
            case ch("z"):
            case ch("A"):
            case ch("B"):
            case ch("C"):
            case ch("D"):
            case ch("E"):
            case ch("F"):
            case ch("G"):
            case ch("H"):
            case ch("I"):
            case ch("J"):
            case ch("K"):
            case ch("L"):
            case ch("M"):
            case ch("N"):
            case ch("O"):
            case ch("P"):
            case ch("Q"):
            case ch("R"):
            case ch("S"):
            case ch("T"):
            case ch("U"):
            case ch("V"):
            case ch("W"):
            case ch("X"):
            case ch("Y"):
            case ch("Z"):
            case ch("_"):
            case ch("$"):
            case ch("\\"):
              this.word();
              break matched;
            case ch("("):
            case ch(")"):
            case ch("["):
            case ch("]"):
            case ch(";"):
            case ch(","):
            case ch(":"):
            case ch("~"):
            case ch("@"):
              this.punctuator(1);
              break matched;
            case ch("{"):
              this.braces = (this.braces + 1) >>> 0;
              this.punctuator(1);
              break matched;
            case ch("}"): {
              const mode = this.closeBrace();
              if (mode !== null) return mode;
              break matched;
            }
            case ch("."):
              if (isAsciiDigit(next)) {
                this.number();
                break matched;
              }
              this.punctuator(next === ch(".") && this.byte(from + 2) === ch(".") ? 3 : 1);
              break matched;
            case ch("0"):
            case ch("1"):
            case ch("2"):
            case ch("3"):
            case ch("4"):
            case ch("5"):
            case ch("6"):
            case ch("7"):
            case ch("8"):
            case ch("9"):
              this.number();
              break matched;
            case ch('"'):
            case ch("'"):
              this.string(first);
              break matched;
            case ch("`"):
              this.template();
              break matched;
            case ch("="): {
              const x = this.byte(from + 2);
              this.punctuator(next === ch("=") && x === ch("=") ? 3 : next === ch("=") || next === ch(">") ? 2 : 1);
              break matched;
            }
            case ch("!"): {
              const x = this.byte(from + 2);
              this.punctuator(next === ch("=") && x === ch("=") ? 3 : next === ch("=") ? 2 : 1);
              break matched;
            }
            case ch("-"):
              if (next === ch("-") && this.hasHtmlComments && this.isHtmlCloseComment()) {
                this.lineComment(TokenKind.Line);
                break matched;
              }
              break arm;
            case ch("+"):
              break arm;
            case ch("%"):
            case ch("^"):
              this.punctuator(next === ch("=") ? 2 : 1);
              break matched;
            case ch("*"):
            case ch("&"):
            case ch("|"): {
              const x = this.byte(from + 2);
              this.punctuator(next === ch("=") ? 2 : x === ch("=") && next === first ? 3 : next === first ? 2 : 1);
              break matched;
            }
            case ch("?"): {
              const after = this.byte(from + 2);
              this.punctuator(
                next === ch("?") && after === ch("=") ? 3 : next === ch("?") ? 2 : next === ch(".") && !isAsciiDigit(after) ? 2 : 1,
              );
              break matched;
            }
            case ch("/"):
              if (next === ch("/")) {
                this.lineComment(TokenKind.Line);
              } else if (next === ch("*")) {
                this.blockComment();
              } else {
                const end: usize | null = this.marks.regexEnd(from);
                if (end !== null) {
                  this.token(TokenKind.RegularExpression, from, end);
                } else {
                  this.punctuator(next === ch("=") ? 2 : 1);
                }
              }
              break matched;
            case ch("<"):
              if (next === ch("!") && this.hasHtmlComments && startsWithText(cut(text, from), "<!--")) {
                this.lineComment(TokenKind.Line);
                break matched;
              }
              if (this.marks.elements.has(from)) return this.openElement(Mode.Code);
              if (next === ch("<") && this.marks.shifts.has(from)) {
                this.punctuator(this.byte(from + 2) === ch("=") ? 3 : 2);
              } else if (next === ch("=")) {
                this.punctuator(2);
              } else {
                this.angles = (this.angles + bitOf(this.angles > 0)) >>> 0;
                this.punctuator(1);
              }
              break matched;
            case ch(">"):
              if ((next === 62 || next === 61) && this.marks.shifts.has(from)) {
                const count = Math.min(text.length - from, 3);
                let count2 = 0;
                for (let i = 0; i < count; i++) {
                  if (text[from + i] !== ch(">")) break;
                  count2++;
                }
                this.punctuator(count2 + bitOf(this.byte(from + count2) === ch("=")));
              } else {
                const mode: Mode | null = this.closeAngle();
                if (mode !== null) return mode;
              }
              break matched;
            case ch("#"): {
              const end = scanIdentifierParts(text, from + 1);
              this.token(TokenKind.PrivateIdentifier, from, end);
              break matched;
            }
          }
          if (first >= 128) {
            this.nonAscii();
            break matched;
          }
          this.at++;
          break matched;
        }
        this.punctuator(next === first || next === ch("=") ? 2 : 1);
      }
    }
  }

  /** At `--`: true if a `>` follows and no token precedes it on the line. */
  isHtmlCloseComment(this: Pinned<Scanner>): boolean {
    "use cold";
    if (this.tokens.length === 0) return this.byte(this.at + 2) === ch(">");
    const last = this.tokens.room[this.tokens.length - 1];
    let between = cut(this.text, last.end, this.at);
    for (;;) {
      const found = indexOfAny(between, letters("\n\r\xe2"));
      if (found === null) break;
      if (startsWithLineBreak(cut(between, found))) return this.byte(this.at + 2) === ch(">");
      between = cut(between, found + 1);
    }
    return false;
  }

  /** Handles a non-ASCII character: whitespace or the start of an identifier. */
  nonAscii(this: Pinned<Scanner>): void {
    "use cold";
    const [c, size]: [i32, usize] = charAndSize(this.text, this.at);
    if (isIdentifierStart(c >>> 0)) {
      this.word();
      return;
    }
    this.at += Math.max(size, 1);
  }

  /** True if the last token is a `.` or a `?.`. */
  isAfterDot(this: Pinned<Scanner>): boolean {
    "use inline";
    if (this.tokens.length === 0) return false;
    const last = this.tokens.room[this.tokens.length - 1];
    return (last.end - last.start) >>> 0 <= 2 && last.kind === TokenKind.Punctuator && this.byte(Math.max(last.end - 1, 0)) === ch(".");
  }

  /** Scans an identifier or a keyword. */
  word(this: Pinned<Scanner>): void {
    "use inline";
    const { text, at: start } = this;
    const end = stopsNext(this.stops.afterName, start);
    if (end < text.length && (text[end] === 92 || text[end] >= 128) && this.unusualWord(end)) return;
    let kind = TokenKind.Identifier;
    const word = wordFromChunk(Chunk.at(text, start), end - start);
    if (word !== Word.Name) kind = this.wordKind(word);
    if (kind === TokenKind.Identifier && this.elements > 0 && this.marks.accesses.has(start)) kind = TokenKind.JsxIdentifier as TokenKind;
    this.token(kind, start, end);
  }

  /** Returns the token type of the word at the current position. */
  wordKind(this: Pinned<Scanner>, word: Word): TokenKind {
    const dialect = this.dialect;
    let kind: TokenKind;
    matched: {
      switch (word) {
        case Word.Name:
          return TokenKind.Identifier;
        case Word.StrictAndEspree:
          if (dialect.kind === DialectKind.Espree) {
            const isEs = dialect.isEs5;
            const isKeyword = !isEs || this.byte(this.at) === ch("s");
            if (isKeyword) return TokenKind.Keyword;
            return TokenKind.Identifier;
          }
          if (dialect.kind === DialectKind.Oxc) return TokenKind.Keyword;
          if (dialect.kind === DialectKind.TypeScript) break;
          unreachable();
        case Word.Strict:
          if (dialect.kind === DialectKind.Espree) return TokenKind.Identifier;
          if (dialect.kind === DialectKind.Oxc) break;
          if (dialect.kind === DialectKind.TypeScript) break;
          unreachable();
        case Word.Enum:
          if (dialect.kind === DialectKind.Espree) return TokenKind.Identifier;
          kind = TokenKind.Keyword;
          break matched;
        case Word.ReservedSinceEs6:
          if (dialect.kind === DialectKind.Espree && dialect.isEs5) return TokenKind.Identifier;
          kind = TokenKind.Keyword;
          break matched;
        case Word.Null:
          kind = TokenKind.Null;
          break matched;
        case Word.Boolean:
          kind = TokenKind.Boolean;
          break matched;
        default:
          kind = TokenKind.Keyword;
          break matched;
      }
      const isKeyword = this.marks.keywords.has(this.at);
      if (isKeyword) return TokenKind.Keyword;
      return TokenKind.Identifier;
    }
    if (this.marks.names.has(this.at) || this.isAfterDot()) return TokenKind.Identifier;
    return kind;
  }

  /**
   * Scans an identifier that has an escape sequence or a non-ASCII character at `ascii_end`. A reserved word with an
   * escape sequence can only be a name. Returns false and does nothing if that character isn't part of the word,
   * like non-ASCII whitespace.
   */
  unusualWord(this: Pinned<Scanner>, asciiEnd: usize): boolean {
    "use cold";
    const { text, at: start } = this;
    const end = scanIdentifierParts(text, asciiEnd);
    if (end === start) {
      this.at++;
      return true;
    }
    if (end === asciiEnd) return false;
    let kind = TokenKind.Identifier;
    if (this.dialect.kind !== DialectKind.TypeScript && containsChar(cut(text, start, end), ch("\\"))) {
      const word = zeros(8);
      let len: usize = 0;
      let at: usize = start;
      while (at < end && len < 8) {
        const textC = text[at];
        let c: i32;
        let size: usize;
        if (textC === ch("\\")) {
          const unicodeEscape: [i32, usize] = peekUnicodeEscape(text, at) ?? [0, 1];
          c = unicodeEscape[0];
          size = unicodeEscape[1];
        } else {
          c = textC;
          size = 1;
        }
        word[len] = c >= 0 && c <= 255 ? c : 0;
        len += 1;
        at += size;
      }
      const isEs = equalsDialect(this.dialect, { kind: DialectKind.Espree, isEs5: true });
      if (at === end && wordFromBytes(cut(word, 0, len)) === Word.StrictAndEspree && (!isEs || word[0] === ch("s"))) {
        kind = TokenKind.Keyword;
      }
    } else if (this.elements > 0 && this.marks.accesses.has(start)) {
      kind = TokenKind.JsxIdentifier;
    }
    this.token(kind, start, end);
    return true;
  }

  number(this: Pinned<Scanner>): void {
    const { text, at: start } = this;
    let end: usize = start;
    let textCh = text[start] === ch("0");
    if (textCh) {
      switch (this.byte(start + 1)) {
        case 120:
        case 88:
        case 111:
        case 79:
        case 98:
        case 66:
          textCh = true;
          break;
        default:
          textCh = false;
      }
    }
    if (textCh) {
      end += 2;
      for (;;) {
        if (end >= text.length) break;
        const b = text[end];
        if (!(isAsciiAlphanumeric(b) || b === ch("_"))) break;
        end++;
      }
      this.token(TokenKind.Numeric, start, end);
      return;
    }
    let at: usize = end;
    for (;;) {
      if (!(at < text.length && ((text[at] >= 48 && text[at] <= 57) || text[at] === 95))) break;
      at++;
    }
    end = at;
    let isLegacyOctal: boolean = text[start] === ch("0") && end > start + 1;
    if (isLegacyOctal) {
      let found: boolean = true;
      for (let i = start; i < end; i++) {
        const b = text[i];
        let holds: boolean;
        switch (b) {
          case 48:
          case 49:
          case 50:
          case 51:
          case 52:
          case 53:
          case 54:
          case 55:
            holds = true;
            break;
          default:
            holds = false;
        }
        if (!holds) {
          found = false;
          break;
        }
      }
      isLegacyOctal = found;
    }
    if (isLegacyOctal) {
      this.token(TokenKind.Numeric, start, end);
      return;
    }
    if (this.byte(end) === ch(".")) {
      let at: usize = end + 1;
      for (;;) {
        if (!(at < text.length && ((text[at] >= 48 && text[at] <= 57) || text[at] === 95))) break;
        at++;
      }
      end = at;
    }
    const byte = this.byte(end);
    if (byte === 101 || byte === 69) {
      const x = this.byte(end + 1);
      const sign = bitOf(x === 43 || x === 45);
      if (isAsciiDigit(this.byte(end + 1 + sign))) {
        let at: usize = end + 1 + sign;
        for (;;) {
          if (!(at < text.length && ((text[at] >= 48 && text[at] <= 57) || text[at] === 95))) break;
          at++;
        }
        end = at;
      }
    }
    if (this.byte(end) === ch("n")) end++;
    this.token(TokenKind.Numeric, start, end);
  }

  /** `find`, for `stops` that are all in `ScannerStops::in_string`. */
  findInString(this: Pinned<Scanner>, at: usize, stops: Bytes): usize {
    for (;;) {
      at = stopsNext(this.stops.inString, at);
      // Every byte of non-ASCII text is a stop, so fall back to `find`.
      if (at >= this.text.length) return this.text.length;
      if (at < this.text.length) {
        const byte = this.text[at];
        if (byte === stops[0]) return at;
      }
      if (at < this.text.length && this.text[at] >= 128) return find(this.text, at, stops);
      at++;
    }
  }

  /** `find`, for `stops` that are all in `ScannerStops::in_string`. */
  findInString3(this: Pinned<Scanner>, at: usize, stops: Bytes): usize {
    for (;;) {
      at = stopsNext(this.stops.inString, at);
      // Every byte of non-ASCII text is a stop, so fall back to `find`.
      if (at >= this.text.length) return this.text.length;
      if (at < this.text.length) {
        const byte = this.text[at];
        if (byte === stops[0] || byte === stops[1] || byte === stops[2]) return at;
      }
      if (at < this.text.length && this.text[at] >= 128) return find(this.text, at, stops);
      at++;
    }
  }

  /** `find`, for `stops` that are all in `ScannerStops::in_string`. */
  findInString4(this: Pinned<Scanner>, at: usize, stops: Bytes): usize {
    for (;;) {
      at = stopsNext(this.stops.inString, at);
      // Every byte of non-ASCII text is a stop, so fall back to `find`.
      if (at >= this.text.length) return this.text.length;
      if (at < this.text.length) {
        const byte = this.text[at];
        if (byte === stops[0] || byte === stops[1] || byte === stops[2] || byte === stops[3]) return at;
      }
      if (at < this.text.length && this.text[at] >= 128) return find(this.text, at, stops);
      at++;
    }
  }

  string(this: Pinned<Scanner>, quote: u8): void {
    const { text, at: start } = this;
    let end: usize = start + 1;
    for (;;) {
      end = this.findInString4(end, fourBytes(quote, ch("\\"), 10, 13));
      const at = end;
      if (at < text.length && text[at] === ch("\\")) {
        end += startsWithText(cut(text, end + 1), "\r\n") ? 3 : 2;
      } else {
        if (at < text.length) {
          const b = text[at];
          end += bitOf(b === quote);
          break;
        }
        break;
      }
    }
    this.token(TokenKind.String, start, end);
  }

  /** Scans from a `` ` ``, or from the `}` that ends a substitution, to the next `${` or the closing `` ` ``. */
  template(this: Pinned<Scanner>): void {
    const start = this.at;
    let end: usize = start + 1;
    outer: for (;;) {
      end = this.findInString3(end, kept(letters("`\\$"))) + 1;
      switch (this.byte(end - 1)) {
        case ch("\\"):
          end++;
          break;
        case ch("$"):
          if (this.byte(end) === ch("{")) {
            end++;
            this.enter({ kind: FrameKindTag.Substitution });
            break outer;
          }
          break;
        default:
          break outer;
      }
    }
    this.token(TokenKind.Template, start, end);
  }

  comment(this: Pinned<Scanner>, kind: TokenKind, end: usize): void {
    "use inline";
    this.comments.push(new RawToken(this.at >>> 0, end >>> 0, kind));
    this.at = end;
  }

  /** Scans from `//` or `#!` to the end of the line. */
  lineComment(this: Pinned<Scanner>, kind: TokenKind): void {
    this.comment(kind, findLineEnd(this.text, this.at + 2));
  }

  blockComment(this: Pinned<Scanner>): void {
    const rest = cut(this.text, this.at + 2);
    const index = indexOf(rest, letters("*/"));
    const len = index !== null ? index + 2 : rest.length;
    this.comment(TokenKind.Block, this.at + 2 + len);
  }

  /** Skips whitespace and comments. */
  trivia(this: Pinned<Scanner>): void {
    for (;;) {
      const byte = this.byte(this.at);
      switch (byte) {
        case ch(" "):
        case 9:
        case 10:
        case 13:
        case 11:
        case 12:
          this.at++;
          continue;
        case ch("/"):
          if (this.byte(this.at + 1) === ch("/")) {
            this.lineComment(TokenKind.Line);
            continue;
          }
          if (this.byte(this.at + 1) === ch("*")) {
            this.blockComment();
            continue;
          }
          break;
      }
      if (byte >= 128) {
        const [c, size]: [i32, usize] = charAndSize(this.text, this.at);
        if (isIdentifierStart(c >>> 0)) return;
        this.at += Math.max(size, 1);
        continue;
      }
      return;
    }
  }

  /**
   * Scans a JSX tag's tokens after its `<` or `</`, up to its `>` or to something inside it that isn't scanned like
   * a tag.
   */
  tag(this: Pinned<Scanner>, isClosing: boolean): Mode {
    let isAfterSlash: boolean = false;
    for (;;) {
      this.trivia();
      const at = this.at;
      if (at >= this.text.length) return Mode.Code;
      const first = this.text[at];
      matched: {
        switch (first) {
          case ch(">"):
            this.punctuator(1);
            if (!isClosing && !isAfterSlash) return Mode.Children;
            // Only an unfinished element leaves other frames on top of its own.
            while (this.frames.length > 0) {
              const frame = this.frames.room[this.frames.length - 1];
              const kind = frame.kind;
              this.leave();
              if (kind.kind === FrameKindTag.Element) {
                const mode = kind.value;
                this.elements = Math.max(this.elements - 1, 0);
                return mode;
              }
            }
            return Mode.Code;
          case ch("{"):
            this.punctuator(1);
            this.enter({ kind: FrameKindTag.Container, value: Mode.OpeningTag });
            return Mode.Code;
          case ch("<"):
            if (this.marks.elements.has(at)) return this.openElement(Mode.OpeningTag);
            this.punctuator(1);
            this.enter({ kind: FrameKindTag.TypeArguments });
            this.angles = 1;
            return Mode.Code;
          case ch('"'):
          case ch("'"):
            this.token(TokenKind.JsxText, at, this.findInString(at + 1, oneByte(first)) + 1);
            break matched;
        }
        if (
          (first >= ch("a") && first <= ch("z")) ||
          (first >= ch("A") && first <= ch("Z")) ||
          first === ch("_") ||
          first === ch("$") ||
          first === ch("\\") ||
          first >= 128
        ) {
          this.jsxName();
          break matched;
        }
        this.punctuator(1);
      }
      isAfterSlash = first === ch("/");
    }
  }

  /** Scans a name in a JSX tag, which can contain `-`. */
  jsxName(this: Pinned<Scanner>): void {
    const { text, at: start } = this;
    let end: usize = start;
    for (;;) {
      const part = end;
      end = scanIdentifierParts(text, part);
      // Only oxc accepts an escape in such a name, and once its lexer is past a `-`, an escape ends the name.
      if (part > start) {
        const escape = indexOfCharUsize(cut(text, part, end), ch("\\"));
        if (escape !== null) {
          end = part + escape;
          break;
        }
      }
      if (this.byte(end) !== ch("-")) break;
      end++;
    }
    if (end === start) {
      this.at++;
      return;
    }
    const dialect = this.dialect;
    let kind: TokenKind;
    if (dialect.kind === DialectKind.Espree) {
      kind = TokenKind.JsxIdentifier;
    } else {
      done2: {
        if (dialect.kind === DialectKind.TypeScript) {
          const last = this.tokens.length > 0 ? this.tokens.room[this.tokens.length - 1] : null;
          if ((last !== null && this.byte(last.start) === ch(":")) || this.byte(skipTrivia(text, end >>> 0)) === ch(":")) {
            kind = TokenKind.Identifier;
            break done2;
          }
        }
        if (isText(cut(text, start, end), "this") && !this.isAfterDot() && this.isTagName()) kind = TokenKind.Keyword;
        else kind = TokenKind.JsxIdentifier;
      }
    }
    this.token(kind, start, end);
  }

  /** True if the last token is the `<` or `/` that precedes a tag name. */
  isTagName(this: Pinned<Scanner>): boolean {
    if (this.tokens.length === 0) return false;
    const last = this.tokens.room[this.tokens.length - 1];
    const byte = this.byte(last.start);
    return byte === 60 || byte === 47;
  }

  /** Scans the text between JSX tags, up to and including the `{` or `<` that ends it. */
  children(this: Pinned<Scanner>): Mode {
    const { text, at: start } = this;
    const end = find(text, start, letters("{<"));
    if (end > start) this.token(TokenKind.JsxText, start, end);
    if (end < text.length && text[end] === ch("{")) {
      this.punctuator(1);
      this.enter({ kind: FrameKindTag.Container, value: Mode.Children });
      return Mode.Code;
    }
    if (end < text.length) {
      this.punctuator(1);
      this.trivia();
      if (this.byte(this.at) === ch("/")) {
        this.punctuator(1);
        return Mode.ClosingTag;
      }
      this.enter({ kind: FrameKindTag.Element, value: Mode.Children });
      this.elements = (this.elements + 1) >>> 0;
      return Mode.OpeningTag;
    }
    return Mode.Code;
  }
}

/** Returns `file`'s tokens and comments. */
export function scan(file: File): [Pinned<Vec<RawToken>>, Pinned<Vec<RawToken>>] {
  const dialect = dialectForFile(file);
  const stops = pinned(ScannerStopsBuffer.default());
  const stops2 = stops.find(file.hir.text);
  const scanner = pinned(Scanner.run(file, stops2, dialect, Marks.new(file, stops2, dialect)));
  return [scanner.tokens.moved(), scanner.comments.moved()];
}

/** Returns `file`'s comments, or `null` if finding them takes a token scan. */
export function scanComments(file: File): Pinned<Vec<RawToken>> | null {
  const text = file.hir.text;
  if (hasHtmlComments(file) && (contains(text, letters("<!--")) || contains(text, letters("-->")))) return null;
  const listed = file.hir.comments;
  const comments = pinned(scrapOfRawToken().roomy(listed.length + 1));
  const start = startOfCode(file);
  if (startsWithText(cut(text, start), "#!")) {
    const end = findLineEnd(text, start + 2);
    if (end > start + 2 || dialectForFile(file).kind !== DialectKind.TypeScript)
      comments.push(new RawToken(start >>> 0, end >>> 0, TokenKind.Shebang));
  }
  for (const item of listed) {
    const { pos: start, end } = item;
    const at = start + 1;
    comments.push(new RawToken(start, end, at < text.length && text[at] === ch("*") ? TokenKind.Block : TokenKind.Line));
  }
  return comments;
}

/** Skips the byte order mark, which ESLint strips before it looks for a `#!`. */
function startOfCode(file: File): usize {
  "use inline";
  if (hasBom(file)) return 3;
  return 0;
}

/** True if escape sequences in `file`'s names are decoded, as espree and oxlint do. */
export function decodesNames(file: File): boolean {
  return dialectForFile(file).kind !== DialectKind.TypeScript;
}

function hasHtmlComments(file: File): boolean {
  "use inline";
  // oxc allows them in TypeScript too.
  if (file.language.isOxlint) return sourceType(file) !== SourceType.Module;
  return dialectForFile(file).kind !== DialectKind.TypeScript && !isModule(file);
}

function dialectForFile(file: File): Dialect {
  const x = file.isJs && file.language.parser !== Parser.TypeScript;
  if (file.language.isOxlint) return { kind: DialectKind.Oxc };
  if (x) return { kind: DialectKind.Espree, isEs5: file.language.ecmaVersion <= 5 };
  return { kind: DialectKind.TypeScript };
}
