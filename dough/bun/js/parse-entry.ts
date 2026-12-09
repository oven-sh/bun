import { fixedOf } from "dough";
import { NOTHING } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { BytesMap, IntMap } from "../rust/maps.ts";
import { Failure, ThrownFailure, attemptFailure } from "./base/failure.ts";
import { Log } from "./base/log.ts";
import { checkLength } from "./by-hand.ts";
import { T } from "./ast-lexer-tables.ts";
import { Stmt, StmtTag } from "./ast-stmt.ts";
import { ModuleType } from "./options-types-bundle-enums.ts";
import { Pragma } from "./options-types-jsx.ts";
import { ImportKind, Source } from "./ast.ts";
import { Loader, loaderIsJsx, loaderIsTypescript } from "./ast-loader.ts";
import { Lexer, loc } from "./parser-lexer.ts";
import { step } from "./parser-lexer-2.ts";
import { next } from "./parser-lexer-3.ts";
import { initWithoutReading } from "./parser-lexer-4.ts";
import { ALLOW_UNRESOLVED_DEFAULT, Features, OutputFormat } from "./parser-parser.ts";
import type { AllowUnresolved } from "./parser-parser.ts";
import { ParsePassSymbolUse, ParseStatementOptions, ScanPassResult, StatementScope, lexicalDeclDefault } from "./parser-parser-2.ts";
import { parseStmtsUpTo } from "./parser-parse-2.ts";
import { P } from "./parser-p.ts";
import { addImportRecord } from "./parser-p-8.ts";
import { pInit } from "./parser-p-12.ts";
import { parserParse } from "./parse-entry-2.ts";
import { ExportsKind, NamedImport } from "./ast-nodes.ts";
import { Define } from "./parser.ts";
import type { ParseResult } from "./parser.ts";
import {
  IMPORT_RECORD_FLAGS_CALLS_RUNTIME_RE_EXPORT_FN,
  IMPORT_RECORD_FLAGS_IS_UNUSED,
  IMPORT_RECORD_FLAGS_WAS_ORIGINALLY_BARE_IMPORT,
  NO_STMTS,
} from "./tables.ts";

export class Parser implements Value {
  constructor(
    readonly options: ParserOptions,
    readonly lexer: Lexer,
    /**
     * Raw pointer alias of `lexer.log`. Rust
     * cannot hold two live `&'a mut Log`, so both the parser- and lexer-side
     * handles are `NonNull` and dereferenced at use sites (see `log_mut` /
     * `Lexer::log()`). The pointee outlives `'a` (see `init`).
     */
    readonly log: Log,
    readonly source: Source,
    readonly define: Define,
    /** `log.errors` before the priming `lexer.next()` in `init`. */
    readonly origErrorCount: u32,
  ) {}
}

export class ParserOptions implements Value {
  constructor(
    public jsx: Pragma,
    public ts: boolean,
    public keepNames: boolean,
    public ignoreDceAnnotations: boolean,
    /**
     * Keeps every directive in its original position and with its original text, and keeps
     * `"use asm"`. The string that starts a block is kept the same way. Otherwise a directive
     * has its string value, an escaped spelling of `"use strict"` is dropped, and the prologue
     * of the file moves to `Ast.directives`.
     */
    public keepDirectives: boolean,
    public preserveUnusedImportsTs: boolean,
    public useDefineForClassFields: boolean,
    public suppressWarningsAboutWeirdCode: boolean,
    public features: Features,
    public treeShaking: boolean,
    public bundle: boolean,
    public codeSplitting: boolean,
    public packageVersion: Bytes,
    public macroRemap: BytesMap<BytesMap<Bytes>> | null,
    public warnAboutUnbundledModules: boolean,
    public allowUnresolved: AllowUnresolved,
    public moduleType: ModuleType,
    /** The source is one of JavaScriptCore's builtins: `@name` is a name. */
    public jscBuiltinSyntax: boolean,
    public outputFormat: OutputFormat,
    public transformOnly: boolean,
    /** Used for inlining the state of import.meta.main during visiting */
    public importMetaMainValue: boolean | null,
    public lowerImportMetaMainForNodeJs: boolean,
    /**
     * REPL mode: transforms code for interactive evaluation
     * - Wraps lone object literals `{...}` in parentheses
     * - Hoists variable declarations for REPL persistence
     * - Wraps last expression in { value: expr } for result capture
     * - Wraps code with await in async IIFE
     */
    public replMode: boolean,
    /** Lower `toml_datetime`-tagged strings in a lazy-export AST to `Temporal.*.from` calls. */
    public lowerTomlDatetimes: boolean,
    /**
     * A bundle entry point: its own output is needed, so a `module.exports = require(...)`-only file stays a real
     * module rather than becoming a redirect to what it re-exports.
     */
    public isEntryPoint: boolean,
  ) {}

  runtimeMergeAdjacentExpressionStatements(): boolean {
    return this.bundle && !this.features.isLibrary;
  }

  static init(jsx: Pragma, loader: Loader): ParserOptions {
    const opts = new ParserOptions(
      jsx,
      loaderIsTypescript(loader),
      true,
      false,
      false,
      false,
      true,
      true,
      Features.initial(),
      false,
      false,
      false,
      NOTHING,
      null,
      true,
      ALLOW_UNRESOLVED_DEFAULT,
      ModuleType.Unknown,
      false,
      OutputFormat.Esm,
      false,
      null,
      false,
      false,
      loader === Loader.Toml,
      false,
    );
    opts.jsx.parse = loaderIsJsx(loader);
    return opts;
  }
}

export class ParsedForCache implements Value {
  constructor(
    readonly exportsKind: ExportsKind,
    readonly usesTestApi: boolean,
    readonly importsVitest: boolean,
  ) {}
}

export function init(options: Own<ParserOptions>, log: Log, source: Source, define: Define): Parser {
  checkLength(source, log);
  const origErrorCount = log.errors;
  const lexer = initWithoutReading(log, source);
  // Must be set before the priming `next()` so leading comments are seen.
  lexer.trackComments = options.features.minifyIdentifiers;
  lexer.jscBuiltinSyntax = options.jscBuiltinSyntax;
  step(lexer);
  next(lexer);
  // Copy the lexer's `NonNull<Log>` so both handles share one provenance
  // chain (the `&'a mut Log` was consumed by `Lexer::init`).
  const logPtr = lexer.log;
  return new Parser(options, lexer, logPtr, source, define, origErrorCount);
}

export function parse(parser: Own<Parser>): ParseResult {
  return parserParse(parser.options.ts, parser);
}

/**
 * Bundler-only scan pass (see `bundler/cache.rs`). Never reached from
 * `bun run`, so keep the `_scan_imports` monomorphizations out of the hot
 * `.text` between the lexer and the live `_parse` bodies.
 */
export function scanImports(parser: Own<Parser>, scanPass: ScanPassResult): void {
  "use cold";
  if (parser.options.ts) {
    parserScanImports(true, parser, scanPass);
    return;
  }
  parserScanImports(false, parser, scanPass);
}

export function parserScanImports(ts: boolean, parser: Own<Parser>, scanPass: ScanPassResult): void {
  "use cold";
  const p = pInit(ts, true, parser.log, parser.source, parser.define, parser.lexer, parser.options);
  // `p` holds the result's containers while it scans.
  const old = scanPass.importRecords;
  scanPass.importRecords = [];
  p.importRecords = old;
  const old2 = scanPass.namedImports;
  scanPass.namedImports = new IntMap<NamedImport>();
  p.namedImports = old2;
  if (ts) {
    const old3 = scanPass.usedSymbols;
    scanPass.usedSymbols = new BytesMap<ParsePassSymbolUse>();
    p.parsePassSymbolUses = old3;
  }
  const result = attemptFailure(() => scanImportsWith(p));
  scanPass.importRecords = p.importRecords.splice(0);
  const old3 = p.namedImports;
  p.namedImports = new IntMap<NamedImport>();
  scanPass.namedImports = old3;
  const old4 = p.parsePassSymbolUses;
  p.parsePassSymbolUses = null;
  if (old4 !== null) scanPass.usedSymbols = old4;
  if (result instanceof ThrownFailure) throw new ThrownFailure(result.error);
}

function scanImportsWith(p: P): void {
  "use cold";
  // The problem with our scan pass approach is type-only imports.
  // We don't have accurate symbol counts.
  // So we don't have a good way to distinguish between a type-only import and not.
  if (p.typescript) {
    // Pre-size the name-keyed usage map so the scan pass doesn't
    // re-hash it one identifier reference at a time (≈ one tracked
    // symbol per 16 source bytes). `ensure_total_capacity` is a no-op
    // when the map already retains enough capacity from a prior file.
  }
  // Parse the file in the first pass, but do not bind symbols
  const opts = new ParseStatementOptions(null, lexicalDeclDefault(), StatementScope.Module, false, false, false, false, false, true);
  // Parsing seems to take around 2x as much time as visiting.
  // Which makes sense.
  // June 4: "Parsing took: 18028000"
  // June 4: "Rest of this took: 8003000"
  const stmtsUpTo = attemptFailure(() => parseStmtsUpTo(p, T.TEndOfFile, opts));
  if (stmtsUpTo instanceof ThrownFailure) {
    const e = stmtsUpTo.error;
    if (e === Failure.StackOverflow) {
      // The lexer location won't be totally accurate, but it's kind of helpful.
      p.log.errorAt(p.source, loc(p.lexer), "Maximum call stack size exceeded");
      return;
    }
    throw new ThrownFailure(e);
  }
  //
  if (p.typescript) {
    for (let i = 0; i < p.importRecords.length; i++) {
      const importRecord = p.importRecords[i];
      // Mark everything as unused
      // Except:
      // - export * as ns from 'foo';
      // - export * from 'foo';
      // - import 'foo';
      // - import("foo")
      // - require("foo")
      const newUnused =
        (importRecord.flags & IMPORT_RECORD_FLAGS_IS_UNUSED) !== 0 ||
        (importRecord.kind === ImportKind.Stmt &&
          (importRecord.flags & IMPORT_RECORD_FLAGS_WAS_ORIGINALLY_BARE_IMPORT) === 0 &&
          (importRecord.flags & IMPORT_RECORD_FLAGS_CALLS_RUNTIME_RE_EXPORT_FN) === 0);
      importRecord.flags = newUnused
        ? importRecord.flags | IMPORT_RECORD_FLAGS_IS_UNUSED
        : importRecord.flags & ~IMPORT_RECORD_FLAGS_IS_UNUSED;
    }
    const importRecords = p.importRecords;
    const end = p.parsePassSymbolUses!.size;
    for (let i = 0; i < end; i++)
      if (p.parsePassSymbolUses!.values[i].used)
        importRecords[p.parsePassSymbolUses!.values[i].importRecordIndex].flags &= ~IMPORT_RECORD_FLAGS_IS_UNUSED;
  }
  // Symbol use counts are unavailable
  // So we say "did we parse any JSX?"
  // if yes, just automatically add the import so that .bun knows to include the file.
  if (p.options.jsx.parse && p.needsJsxImport) {
    // `add_import_record` requires `&'a [u8]`, but borrowing
    // `p.options` would conflict with `&mut p`, so copy into the arena.
    const importSource = p.options.jsx.getImportSource();
    const classicImportSource = p.options.jsx.classicImportSource;
    addImportRecord(p, ImportKind.Require, 0, importSource);
    // Ensure we have both classic and automatic
    // This is to handle cases where they use fragments in the automatic runtime
    addImportRecord(p, ImportKind.Require, 0, classicImportSource);
  }
}

/**
 * Takes the directive prologue off the front of a module's statements. The prologue is data on
 * the AST (`Ast.directives`), and what prints it prints it ahead of the statements it adds.
 * A legal comment inside the prologue stays with the statements.
 */
export function splitDirectivePrologue(stmts: Fixed<Stmt>): [Fixed<Stmt>, Fixed<Stmt>] {
  let prologueLen: usize = 0;
  let directiveCount: usize = 0;
  for (let i = 0; i < stmts.length; i++) {
    const stmt = stmts[i];
    const data = stmt.data;
    if (data.kind === StmtTag.SDirective) {
      directiveCount++;
      prologueLen = i + 1;
    } else if (data.kind !== StmtTag.SComment) {
      break;
    }
  }
  if (prologueLen === directiveCount)
    return prologueLen === 0 ? [NO_STMTS, stmts] : [fixedOf(stmts, 0, prologueLen), fixedOf(stmts, prologueLen)];
  const directives: Stmt[] = [];
  let keptFrom: usize = prologueLen;
  for (let i = prologueLen - 1; i >= 0; i--) {
    const data = stmts[i].data;
    if (data.kind === StmtTag.SComment) {
      keptFrom--;
      stmts[keptFrom] = stmts[i];
    } else {
      directives.push(stmts[i]);
    }
  }
  directives.reverse();
  return [fixedOf(directives), fixedOf(stmts, keptFrom)];
}
