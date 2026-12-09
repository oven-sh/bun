"use on demand";
"use among threads";
import type { Bytes } from "../../../rust/bytes.ts";
import { orderOf } from "../../../rust/core.ts";
import { Formatter } from "../../../rust/formatting.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { isUtf8 } from "../../../simd/utf8.ts";
import { letters, subarray } from "dough";
import { contains } from "../../bun-core/string/immutable.ts";
import { ScannerStopsBuffer } from "../../model/highway.ts";
import type { Intern } from "../atom.ts";
import { type Diagnostic, DiagnosticKind, LEFT_OUT } from "../hir.ts";
import type { FileInGrowable } from "../node.ts";
import { HtmlOpens } from "./lexer.ts";
import { type FileAtoms, Names } from "./names.ts";
import { Ahead } from "./parser/ahead.ts";
import { Declared } from "./parser/declared.ts";
import { FirstParse, Stacks, run } from "./parser/index.ts";
import { guessWhatCheckerReads, readByChecker, tagsIn } from "./parser/jsdoc.ts";
import { Dialect } from "../resolve.ts";
import { CommentTracker } from "./parser/comments.ts";

const FMT_TABLE_6: Inline<Lasting<usize[]>, 18> = [0, 7, 16, 25, 33, 41, 54, 74, 89, 103, 118, 132, 145, 164, 168, 173, 187, 198];

export function rejectionFmt(self: Rejection, f: Formatter): true | null {
  "use inline";
  f.add(
    "Syntax Reported TooLarge TooDeep NotUtf8 Unterminated UnexpectedCharacter ConflictMarker InvalidEscape EscapedKeyword UnusualNumber UnusualRegex UnusualPrivateName Jsx Json AwaitInScript Decorators Unsupported"
      .slice(FMT_TABLE_6[self])
      .split(" ")[0],
  );
  return true;
}

/** Why the parser rejected a text. */
export const enum Rejection {
  /** A token the grammar doesn't allow at its position. In a speculative parse this only ends the speculation. */
  Syntax,
  /** The grammar accepts the text, but TypeScript reports an error about it while parsing. */
  Reported,
  TooLarge,
  TooDeep,
  NotUtf8,
  Unterminated,
  UnexpectedCharacter,
  ConflictMarker,
  InvalidEscape,
  EscapedKeyword,
  UnusualNumber,
  UnusualRegex,
  UnusualPrivateName,
  /** Not implemented yet. */
  Jsx,
  Json,
  AwaitInScript,
  Decorators,
  Unsupported,
}

/** True if the scanner hit something that isn't a token. */
export function rejectionIsScannerError(self: Rejection): boolean {
  switch (self) {
    case Rejection.NotUtf8:
    case Rejection.Unterminated:
    case Rejection.UnexpectedCharacter:
    case Rejection.ConflictMarker:
    case Rejection.InvalidEscape:
    case Rejection.EscapedKeyword:
    case Rejection.UnusualNumber:
    case Rejection.UnusualRegex:
    case Rejection.UnusualPrivateName:
      return true;
    default:
      return false;
  }
}

/** Every reason, indexed by its discriminant. */
export const REJECTION_ALL: Lasting<Rejection[]> = [
  Rejection.Syntax,
  Rejection.Reported,
  Rejection.TooLarge,
  Rejection.TooDeep,
  Rejection.NotUtf8,
  Rejection.Unterminated,
  Rejection.UnexpectedCharacter,
  Rejection.ConflictMarker,
  Rejection.InvalidEscape,
  Rejection.EscapedKeyword,
  Rejection.UnusualNumber,
  Rejection.UnusualRegex,
  Rejection.UnusualPrivateName,
  Rejection.Jsx,
  Rejection.Json,
  Rejection.AwaitInScript,
  Rejection.Decorators,
  Rejection.Unsupported,
];

/** A refusal and where it came from. */
export class Rejected implements Value {
  constructor(
    readonly why: Rejection,
    /** The position in the text. */
    readonly at: u32,
    /** The end of the last scanned token. */
    readonly after: u32,
  ) {}

  static new(why: Rejection): Rejected {
    return new Rejected(why, 0, 0);
  }
}

/** Parser options. */
export class Options implements Value {
  constructor(
    /** `.d.ts` and the like. */
    public isDeclarationFile: boolean,
    /** JSX is part of the grammar and `<T>e` isn't. */
    readonly isJsx: boolean,
    /** `.js`, `.jsx`, `.mjs`, `.cjs` */
    readonly isJavascript: boolean,
    /** `.json`: `parseJSONText`. Set together with `isJavascript` and `isJsx`, as in `initializeState`. */
    readonly isJson: boolean,
    /** The top level isn't an await context. */
    public awaitIsAName: boolean,
    /**
     * For oxc, in a file whose name doesn't tell whether it's a module or a script. Until something marks it as a
     * module, a top-level `await` is a name unless a word or a literal follows it.
     */
    readonly isModuleOrScript: boolean,
    /** Report syntax errors and continue after them, like TypeScript's parser. */
    readonly recovers: boolean,
    /**
     * Read JSDoc tags the way TypeScript's parser does. In a JavaScript file they become types, casts and
     * declarations. In a TypeScript file only the tags the checker looks at are read. Only `parse` supports this,
     * for TypeScript's dialect and for JavaScript parsed with `compiles`.
     */
    readonly readsJsdoc: boolean,
    readonly dialect: Dialect,
    /** Parse only this part of the text. */
    readonly part: Part | null,
    /**
     * Records what a formatter needs to attach comments to nodes: `enclosingNode`, `precedingNode` and
     * `followingNode` of `hir::Comment`, and the HTML-like comments of a script.
     */
    readonly attachComments: boolean,
    /** Parsing for `bun compile`. */
    readonly compiles: boolean,
    /** The lexer reads text as `bun run` does. `compiles` implies it. */
    readonly readsAsBunRun: boolean,
    /** With `compiles`, in TypeScript that is read as `bun run` reads it: in a test run, or in a file whose name names no language. The octal forms of JavaScript are accepted. */
    readonly acceptsLegacyOctal: boolean,
    /** With `compiles`: the engine gets the text as it is written, so a comment says of no call that it is pure. */
    readonly ignoresPureComments: boolean,
    /** Functions have empty bodies wherever `parser/skipped_blocks.rs` can step over their blocks. */
    readonly skipsFunctionBlocks: boolean,
    /**
     * Of a TypeScript module only the `import` and `export` statements in front of the others are parsed. A text whose
     * other statements may name a file, or declare what other files see, is rejected (`parser/skipped_blocks.rs`).
     */
    public readsModuleStatementsAlone: boolean,
  ) {}

  copy(): Options {
    return new Options(
      this.isDeclarationFile,
      this.isJsx,
      this.isJavascript,
      this.isJson,
      this.awaitIsAName,
      this.isModuleOrScript,
      this.recovers,
      this.readsJsdoc,
      this.dialect,
      this.part,
      this.attachComments,
      this.compiles,
      this.readsAsBunRun,
      this.acceptsLegacyOctal,
      this.ignoresPureComments,
      this.skipsFunctionBlocks,
      this.readsModuleStatementsAlone,
    );
  }
}

/**
 * A part of a text, parsed like acorn's `parseExpressionAt`: whatever follows it isn't checked, and only one token of
 * it is scanned. The resulting file has one statement.
 */
export class Part implements Value {
  constructor(
    readonly goal: Goal,
    /** Where it starts. */
    readonly from: u32,
    /** Where the parser treats the text as ending. */
    readonly until: u32,
  ) {}
}

/** What a `Part` is parsed as. */
export const enum Goal {
  /** `parseExpression`: an expression statement. */
  Expression,
  /** `var`, `let` or `const` with its declarations, with or without a trailing `;`. */
  Declaration,
  /** `parseType`: the type of an unnamed type alias. */
  Type,
}

/** What a thread reuses from one file to the next: the name caches and every list's allocation. */
export class Scratch implements Value {
  /** Only for the room of its lists */
  readonly comments: Inline<Pinned<CommentTracker>> = CommentTracker.default();

  constructor(
    readonly names: Inline<Pinned<Names>>,
    readonly stops: Inline<Pinned<ScannerStopsBuffer>>,
    readonly stacks: Inline<Pinned<Stacks>>,
    readonly declared: Inline<Pinned<Declared>>,
    /**
     * A file that's no longer needed. The next file reuses its lists and its box. It's boxed because a `FileBuilder`
     * is large and gets moved around a lot.
     */
    public recycled: FileInGrowable | null,
    /** The result of `parser::jsdoc::readByChecker` while a TypeScript file is parsed a second time. Otherwise 0. */
    public jsdocWanted: u8,
    /** For the next parse. */
    readonly ahead: Inline<Pinned<Ahead>>,
    /** From the last parsed text. */
    readonly htmlOpens: Inline<Pinned<HtmlOpens>>,
    /** True if the last parsed text has a top-level `await` and every one of them could be a name: `await (a)`. */
    public hasOnlyAmbiguousAwaits: boolean,
    /** For the next parse. */
    readonly firstParse: Inline<Pinned<FirstParse>>,
    /** From the last first parse. */
    readonly recordedFirstParse: Inline<Pinned<FirstParse>>,
  ) {}

  static default(): Scratch {
    "use inline";
    return new Scratch(
      Names.default(),
      ScannerStopsBuffer.default(),
      Stacks.default(),
      Declared.default(),
      /* recycled */ null,
      /* jsdocWanted */ 0,
      Ahead.default(),
      HtmlOpens.default(),
      /* hasOnlyAmbiguousAwaits */ false,
      FirstParse.default(),
      /* recordedFirstParse */ FirstParse.default(),
    );
  }

  /** Keeps `file` so the next file can reuse its lists. */
  recycle(this: Pinned<Scratch>, file: FileInGrowable): void {
    this.recycled = file;
  }

  /**
   * Returns an error the parser reported in the last rejected text (`len` bytes long) before it gave up, if any:
   * either the first in the text or the first reported.
   */
  errorBeforeRejection(this: Pinned<Scratch>, isFirstInText: boolean, len: usize): Pinned<Diagnostic> | null {
    const recycled = this.recycled;
    const all: Lasting<FileInGrowable[]> = recycled !== null ? [recycled] : [];
    // Once it gives up, the parser is at the end of the text, so errors reported there don't count.
    const vec = pinned(new Vec<Pinned<Diagnostic>>());
    for (const part of all) {
      for (const diagnostic of part.diagnostics.all()) vec.push(diagnostic);
    }
    let left = vec.all();
    if (isFirstInText) {
      let best: Pinned<Diagnostic> | null = null;
      let top: u32 | null = null;
      for (;;) {
        const left2 = left;
        if (left2.length === 0) break;
        left = subarray(left2, 1);
        const it = left2[0];
        if (!(it.kind === DiagnosticKind.Parse && it.start < len)) continue;
        const key = it.start;
        if (top === null || orderOf(key, top) < 0) {
          best = it;
          top = key;
        }
      }
      return best;
    }
    let found: Pinned<Diagnostic> | null = null;
    for (;;) {
      const left2 = left;
      if (left2.length === 0) break;
      left = subarray(left2, 1);
      const it = left2[0];
      if (!(it.kind === DiagnosticKind.Parse && it.start < len)) continue;
      found = it;
      break;
    }
    return found;
  }

  /** Returns the atoms of the file that `parseWithOwnAtoms` parsed last. `text` is that file's text. */
  atoms(this: Pinned<Scratch>, text: Bytes): FileAtoms {
    return this.names.fileAtoms(text);
  }
}

/** The result of `parse`. */
export class Parsed implements Value {
  constructor(
    readonly file: FileInGrowable,
    /** True if a top-level `await` was parsed as a keyword. */
    readonly hasTopLevelAwait: boolean,
    /** True if `await` is a name somewhere outside every function, as in `var await`. */
    readonly namesAwaitAtTopLevel: boolean,
    /**
     * The end of the last token of `Options.part` (or of the text), and the end of the token after it, which is the
     * last one scanned.
     */
    readonly end: [u32, u32],
    /** `jsdoc::tagsIn` the comments that were dropped and in the first so many of the others. */
    readonly tagsInFirstComments: [u8, usize],
  ) {}

  readByChecker(text: Bytes, isDeclarationFile: boolean): u8 {
    const [found, first] = this.tagsInFirstComments;
    return readByChecker(
      text,
      found | tagsIn(text, subarray(this.file.comments.room, first, this.file.comments.length)),
      isDeclarationFile,
    );
  }
}

/** Parses `text` into HIR. Names are interned in `atoms`. */
export function parse(text: Bytes, options: Pinned<Options>, atoms: Intern, scratch: Pinned<Scratch>): Parsed | ThrownSemaParserRejected {
  const isDeclarationFile = options.isDeclarationFile;
  // Which comments of a TypeScript file get read depends on all of its comments. The text says which it will most likely
  // be, and the comments that the parse has found say whether that was right.
  if (options.readsJsdoc && !options.isJavascript && !options.skipsFunctionBlocks) {
    const guessed = guessWhatCheckerReads(text, isDeclarationFile);
    if (guessed !== 0) {
      scratch.jsdocWanted = guessed;
      const parsed = run(text, options, atoms, scratch);
      scratch.jsdocWanted = 0;
      if (!(parsed instanceof ThrownSemaParserRejected)) {
        if (parsed.readByChecker(text, isDeclarationFile) === guessed) return parsed;
        scratch.recycle(parsed.file);
      }
    }
  }
  const parsed = run(text, options, atoms, scratch);
  if (parsed instanceof ThrownSemaParserRejected) return parsed;
  // Nobody reads the comments of a tree of which something was left out.
  const isLeftOut = (parsed.file.rareSyntax & LEFT_OUT) !== 0;
  if (!options.readsJsdoc || options.isJavascript || isLeftOut) return parsed;
  const wanted = parsed.readByChecker(text, isDeclarationFile);
  if (wanted === 0) return parsed;
  scratch.recycle(parsed.file);
  scratch.jsdocWanted = wanted;
  const parsed2 = run(text, options, atoms, scratch);
  scratch.jsdocWanted = 0;
  if (parsed2 instanceof ThrownSemaParserRejected) return parsed2;
  return parsed2;
}

/** Parses `text` into HIR with file-local atoms. `Scratch.atoms` resolves them until the next file is parsed. */
export function parseWithOwnAtoms(text: Bytes, options: Pinned<Options>, scratch: Pinned<Scratch>): Parsed | ThrownSemaParserRejected {
  "use inline";
  const result = run(text, options, null, scratch);
  if (result instanceof ThrownSemaParserRejected) return result;
  return result;
}

/** True if parsing `text` as TypeScript reports "File appears to be binary." */
export function appearsToBeBinary(text: Bytes, isJsx: boolean): boolean {
  // The scanner reports it only at bytes that aren't UTF-8 and at U+FFFD.
  const hasReplacementCharacter = contains(text, letters("\xef\xbf\xbd"));
  if (!hasReplacementCharacter && isUtf8(text)) return false;
  const options = pinned(
    new Options(
      /* isDeclarationFile */ false,
      isJsx,
      /* isJavascript */ false,
      /* isJson */ false,
      /* awaitIsAName */ false,
      /* isModuleOrScript */ false,
      /* recovers */ true,
      /* readsJsdoc */ false,
      Dialect.default(),
      /* part */ null,
      /* attachComments */ false,
      /* compiles */ true,
      /* readsAsBunRun */ false,
      /* acceptsLegacyOctal */ false,
      /* ignoresPureComments */ false,
      /* skipsFunctionBlocks */ false,
      /* readsModuleStatementsAlone */ false,
    ),
  );
  const parsed = parseWithOwnAtoms(text, options, pinned(Scratch.default()));
  if (parsed instanceof ThrownSemaParserRejected) return false;
  return parsed.file.diagnostics.all().some(x => x.code === FILE_APPEARS_TO_BE_BINARY);
}

const FILE_APPEARS_TO_BE_BINARY: u32 = 1490;

export class ThrownSemaParserRejected implements Value {
  constructor(readonly error: Rejected) {}
}

// From src/sema/parser/lib.rs:
// It's a recursive descent parser structured like TypeScript's own (parser.go of typescript-go, Copyright Microsoft
// Corporation, Apache License 2.0). Comments cite the function each piece of code corresponds to. It looks ahead and
// parses speculatively in the same places as that parser, so both resolve every ambiguity the same way.
