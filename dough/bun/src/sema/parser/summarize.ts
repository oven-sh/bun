"use on demand";
"use among threads";
import { Buf } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, cut, endsWith, endsWithText } from "../../../rust/bytes.ts";
import { eqIgnoreAsciiCase } from "../../../rust/formatting.ts";
import { type One, boxed, oneOf } from "../../../rust/pointers.ts";
import { Records, recordsOf, recordsOver } from "../../../rust/records.ts";
import { pinned } from "../../../rust/vec.ts";
import { Relaxed, copyOver, letters, u64 } from "dough";
import { ThrownFmtFailure, shelves } from "../../ahead.ts";
import { contains } from "../../bun-core/string/immutable.ts";
import { type Cow, CowKind } from "../../model/alloc/borrow.ts";
import { ScannerStopsBuffer } from "../../model/highway.ts";
import { LocalKey3 } from "../../model/std/thread/local.ts";
import { AtomInternerAsIntern, type Intern, type Interner } from "../atom.ts";
import {
  Diagnostic,
  DiagnosticKind,
  type ExprKind,
  ExprKindTag,
  FileKind,
  IMPORT_META,
  type Import,
  type ImportEquals,
  StmtKindTag,
  fileInClear,
  fileInDefault,
  fileInExpect,
  fileInHasParseOrGrammarDiagnostics,
  fileInLend,
  fileInMoveToArena,
} from "../hir.ts";
import { validateJson } from "../json.ts";
import { FileInGrowable, type FileInInArena } from "../node.ts";
import {
  Options,
  type Parsed,
  Part,
  type Rejected,
  Rejection,
  Scratch,
  ThrownSemaParserRejected,
  parse,
  parseWithOwnAtoms,
  rejectionIsScannerError,
} from "./index.ts";
import { type FileAtoms, FileAtomsAsIntern } from "./names.ts";
import { hasReportedError } from "./summarize/compile.ts";
import { Dialect, ScriptKind, isDeclarationFileName, scriptKindFromFileName, scriptKindIsJavascript } from "../resolve.ts";
import type { Session } from "../session.ts";
import { PARSE_FILE_MJS_ETC, PARSE_FILE_TABLE } from "../tables.ts";
import { FirstParse, FirstParseStage } from "./parser/index.ts";

const MAY_PARSE_DIFFERENTLY_AS_SCRIPT_TABLE: Lasting<Bytes[]> = [letters("await"), letters("<!--"), letters("-->"), letters("\\u")];

const PARSE_FILE_AS_TABLE: Lasting<Bytes[]> = [letters(".mts"), letters(".cts"), letters(".mjs"), letters(".cjs")];

let SUMMARIZE_SCRATCH_HERE: PerThread<Pinned<LocalKey3<Lasting<(Pinned<Scratch> | null)[]>, 2>> | null> = null;

export function SCRATCH(): Pinned<LocalKey3<Lasting<(Pinned<Scratch> | null)[]>, 2>> {
  return (SUMMARIZE_SCRATCH_HERE ??= pinned(new LocalKey3<Lasting<(Pinned<Scratch> | null)[]>, 2>(__RUST_STD_INTERNAL_INIT().slice())));
}

/** Takes the caches from the calling thread. */
export function threadCachesTake(): Lasting<(Pinned<Scratch> | null)[]> {
  "use inline";
  return threadCachesInstall([null, null]);
}

/** Installs the caches on the calling thread. Returns the previous ones. */
function threadCachesInstall(self: Lasting<(Pinned<Scratch> | null)[]>): Lasting<(Pinned<Scratch> | null)[]> {
  "use inline";
  const localkey = SCRATCH();
  const old = localkey.value.slice();
  copyOver(localkey.value, 0, self);
  return old;
}

/** Takes one of the `SCRATCH` entries. Its slot stays empty until `returnScratch`. */
function takeScratch(): Pinned<Scratch> {
  const localkey = SCRATCH();
  const all = localkey.value;
  let taken: Pinned<Scratch> | null = null;
  for (let i = 0; i < 2; i++) {
    const old = all[i];
    all[i] = null;
    if (old !== null) {
      taken = old;
      break;
    }
  }
  return taken ?? pinned(Scratch.default());
}

function returnScratch(scratch: Pinned<Scratch>): void {
  const localkey = SCRATCH();
  const all = localkey.value;
  let free: One<Pinned<Scratch> | null> | null = null;
  for (let i = 0; i < 2; i++) {
    if (all[i] === null) {
      free = oneOf(all, i);
      break;
    }
  }
  if (free !== null) free[0] = scratch;
}

function __RUST_STD_INTERNAL_INIT(): Lasting<(Pinned<Scratch> | null)[]> {
  return [null, null];
}

/** For a parse that may begin while the thread is in another. */
function withScratch(then: (a: Pinned<Scratch>) => Pinned<FileInInArena>): Pinned<FileInInArena> {
  "use inline";
  const scratch = takeScratch();
  const result = then(scratch);
  returnScratch(scratch);
  return result;
}

/** How many parses succeeded, and how many texts the parser without recovery rejected, by reason. */
class Counts implements Value {
  readonly parsedAt: Inline<Lasting<u64[]>, 1>;

  get parsed(): u64 {
    return this.parsedAt[0];
  }

  set parsed(x: u64) {
    this.parsedAt[0] = x;
  }

  constructor(
    parsed: u64,
    readonly refused: Inline<Lasting<u64[]>, 18>,
  ) {
    this.parsedAt = [parsed];
  }
}

export const COUNTS: Pinned<Counts> = new Counts(0n, new Array<u64>(18).fill(0n));

/** `Options.readsJsdoc` */
export const enum JsDoc {
  Read,
  Ignored,
}

/** How to parse a file. */
export class ParseSettings implements Value {
  constructor(
    readonly dialect: Dialect,
    public path: Bytes,
    readonly scriptKind: ScriptKind | null,
    readonly experimentalDecorators: boolean,
    readonly everyFileIsAModule: boolean,
    readonly jsdoc: JsDoc,
    /** `Options.attachComments` */
    readonly attachComments: boolean,
    /** `Options.compiles` */
    readonly compiles: boolean,
    /** `Options.readsAsBunRun` */
    readonly readsAsBunRun: boolean,
    /** `Options.acceptsLegacyOctal` */
    readonly acceptsLegacyOctal: boolean,
    /** `Options.ignoresPureComments` */
    readonly ignoresPureComments: boolean,
    /** `Options.skipsFunctionBlocks` */
    readonly skipsFunctionBlocks: boolean,
    /** `Options.readsModuleStatementsAlone` */
    readonly readsModuleStatementsAlone: boolean,
    /** `Options.dropsComments` */
    readonly dropsComments: boolean,
  ) {}
}

/** True if `path` ends in `.json` and no `scriptKind` overrides that. */
function isJson(path: Bytes, scriptKind: ScriptKind | null): boolean {
  "use inline";
  return scriptKind === null && path.length >= 5 && eqIgnoreAsciiCase(cut(path, path.length - 5), letters(".json"));
}

/**
 * Position of the error in a text that both parsers rejected. The parser without recovery rejected it for `why` at
 * `at`, after the token that ends at `after`. The recovering parser gave up at `recoveryPos`.
 */
function refusalPosition(text: Bytes, given: [Rejection, u32, u32], recoveryPos: u32): u32 {
  const [why, at, after] = given;
  if (rejectionIsScannerError(why)) {
    // The invalid token starts after the whitespace that follows the last token.
    const rest = after <= text.length ? cut(text, after) : NOTHING;
    // A construct that TypeScript only reports is noticed after all of it is read, so `at` is too late.
    let count = 0;
    for (const item of rest) {
      if (!(item === 32 || item === 9 || item === 10 || item === 13)) break;
      count++;
    }
    return (after + (count >>> 0)) >>> 0;
  }
  if (why === Rejection.Reported) return recoveryPos;
  return at;
}

/** True if `text` contains something that a script may parse differently from a module. */
function mayParseDifferentlyAsScript(text: Bytes): boolean {
  "use inline";
  // `\u` is listed because an `await` written with an escape is a name in a script.
  return MAY_PARSE_DIFFERENTLY_AS_SCRIPT_TABLE.some(x => contains(text, x));
}

/**
 * Parses `text` and returns the file as the parser built it. Without `atoms`, the file gets its
 * own atoms, which are stored in `scratch`.
 */
function parseFile(scratch: Pinned<Scratch>, how: Pinned<ParseSettings>, text: Bytes, atoms: Intern | null): FileInGrowable {
  // This is a different text than the last one, possibly at the same address.
  scratch.stops.forget();
  const asScript = pinned(
    new ParseSettings(
      new Dialect(
        how.dialect.typescript5,
        how.dialect.ecmascript,
        how.dialect.babel,
        /* script */ true,
        how.dialect.flow,
        how.dialect.oxc,
        how.dialect.oxcNames,
        how.dialect.moduleOrScript,
      ),
      how.path,
      how.scriptKind,
      how.experimentalDecorators,
      /* everyFileIsAModule */ false,
      how.jsdoc,
      how.attachComments,
      how.compiles,
      how.readsAsBunRun,
      how.acceptsLegacyOctal,
      how.ignoresPureComments,
      how.skipsFunctionBlocks,
      how.readsModuleStatementsAlone,
      how.dropsComments,
    ),
  );
  // oxc treats it as a script no matter what's in it, and recovers from the error about a
  // top-level `await` expression.
  const isScriptByName = how.dialect.oxc && PARSE_FILE_TABLE.some(x => endsWith(how.path, x));
  if (isScriptByName && !how.dialect.script) return parseFileAs(scratch, asScript, text, atoms, false);
  let file = parseFileAs(scratch, how, text, atoms, false);
  const wasRejected = file.hasErrors || file.hasParseDiagnostics;
  const htmlOpens = pinned(scratch.htmlOpens.copy());
  const hasOnlyAmbiguousAwaits = scratch.hasOnlyAmbiguousAwaits;
  const mayBeScript = htmlOpens.first !== null || hasOnlyAmbiguousAwaits;
  if (how.dialect.moduleOrScript && !how.dialect.oxc && !how.dialect.script) {
    const isModule = file.hasModuleSyntax || (file.rareSyntax & IMPORT_META) !== 0;
    const isSameInAScript = wasRejected ? !mayParseDifferentlyAsScript(text) : htmlOpens.first === null;
    if (isModule || isSameInAScript) return file;
    scratch.recycle(file);
    const script = parseFileAs(scratch, asScript, text, atoms, true);
    if (!(script.hasErrors || script.hasParseDiagnostics) && !script.hasModuleSyntax) return script;
    scratch.recycle(script);
    return parseFileAs(scratch, how, text, atoms, false);
  }
  if (!how.dialect.oxc || how.dialect.script || (!wasRejected && !mayBeScript)) return file;
  // For oxc a file is a script unless something in it makes it a module. Only the constructs
  // checked above parse differently in a script.
  const isModuleByName = PARSE_FILE_MJS_ETC.some(x => endsWith(how.path, x));
  const hasImportMeta = file.exprs.all().some(x => {
    return x.kind.kind === ExprKindTag.ImportMeta;
  });
  // TypeScript doesn't count `export as namespace` as module syntax.
  let isModule2: boolean = isModuleByName || file.hasModuleSyntax || hasImportMeta;
  if (!isModule2) {
    isModule2 = file.stmts.all().some(x => {
      return x.kind.kind === StmtKindTag.ExportAsNamespace;
    });
  }
  if (wasRejected && (isModule2 || !mayParseDifferentlyAsScript(text))) return file;
  // `a <!--b`, which every other parser reads as `a < !--b`.
  if (isModule2) {
    const htmlCommentPos = isModuleByName ? htmlOpens.firstOnItsLine : htmlOpens.first;
    if (htmlCommentPos !== null) {
      const error = pinned(Diagnostic.new(DiagnosticKind.Parse, [htmlCommentPos, (htmlCommentPos + 4) >>> 0], 1109, []));
      const base = fileInDefault();
      file = new FileInGrowable(
        base.exprs.moved(),
        base.stmts.moved(),
        base.types.moved(),
        base.fns.moved(),
        base.members.moved(),
        FileKind.Tsx,
        file.isJs,
        file.isFlow,
        base.checkDirective,
        base.isForcedModule,
        base.isScriptForProject,
        base.isScriptWithCode,
        base.runsBesideLoader,
        base.unknownImportsOfTexts.moved(),
        base.importedRequires.moved(),
        base.placesOfImportedRequires.moved(),
        base.importedConstants.moved(),
        base.textsOfDataFiles.moved(),
        base.importedFileChangers.moved(),
        base.textsOfOtherFiles.moved(),
        base.exportsThatOthersTouch.moved(),
        base.textsWrittenByLoader.moved(),
        base.functionsWrittenByLoader.moved(),
        base.replacedEvaluations.moved(),
        base.knownEvaluations.moved(),
        base.settledEvals.moved(),
        base.copiedFactories.moved(),
        base.hasModuleSyntax,
        /* hasErrors */ true,
        base.ranOutOfStack,
        base.decorators.moved(),
        base.legacyDecorators,
        base.mayBindAParameterTwice,
        base.rareSyntax,
        /* diagnostics */ recordsOver<Diagnostic>(recordsOf<Diagnostic>([error])),
        /* hasParseDiagnostics */ true,
        base.syntaxErrors,
        /* errorPos */ htmlCommentPos,
        /* sourceLen */ text.length >>> 0,
        base.text,
        base.body,
        base.references.moved(),
        base.commentDirectives.moved(),
        base.ignoreComments.moved(),
        base.comments.moved(),
        base.mentioned.moved(),
        base.withBodies.moved(),
        base.detachedSemicolons.moved(),
        base.bodyStarts.moved(),
        base.afterSkipped.moved(),
        base.modifiersOfParams.moved(),
        base.modifiersOfStmts.moved(),
        base.modifiersOfProps.moved(),
        base.unclosedLiterals.moved(),
        base.strayDecorators.moved(),
        base.specifierUses.moved(),
        base.deferredImportCalls.moved(),
        base.importCallTypeArgs.moved(),
        base.importAttributes.moved(),
        base.specifierExpressions.moved(),
        base.exportsFromExpressions.moved(),
        base.parens.moved(),
        base.nonNullEnds.moved(),
        base.farNames.moved(),
        base.taggedTemplates.moved(),
        base.jsxExpressions.moved(),
        base.jsxPragmas.copy(),
        base.jsdocComments.moved(),
        base.jsdocAsterisks.moved(),
        base.jsdocHosts.moved(),
        base.jsdocTypes.moved(),
        base.jsdocModifiers.moved(),
        base.jsdocMemberComments.moved(),
        base.jsdocParamErrors.moved(),
        base.functionsWithParamTags.moved(),
        base.unmatchedAugmentsTags.moved(),
        base.ids.moved(),
        base.numbers.moved(),
        base.pats.moved(),
        base.patProps.moved(),
        base.patElems.moved(),
        base.params.moved(),
        base.typeParams.moved(),
        base.classes.moved(),
        base.interfaces.moved(),
        base.aliases.moved(),
        base.enums.moved(),
        base.enumMembers.moved(),
        base.modules.moved(),
        base.props.moved(),
        base.varDecls.moved(),
        base.calls.moved(),
        base.cases.moved(),
        base.jsx.moved(),
        base.imports.moved(),
        base.importSpecs.moved(),
        base.importEquals.moved(),
        base.exports.moved(),
        base.exportSpecs.moved(),
        base.tupleElems.moved(),
        base.mapped.moved(),
        base.modifiers.moved(),
        base.names.moved(),
        base.bases.slice(),
        base.lazy.moved(),
        base.keywordIdentifierPositions.moved(),
        base.exprFlags.moved(),
        base.templateParts.moved(),
        base.templatePartStarts.moved(),
        base.jsxAttributeTexts.moved(),
        base.exportStarAttributes.moved(),
        base.bigintNames.moved(),
        base.isStrict,
        base.isStrictBySyntax,
      );
    }
    return file;
  }
  scratch.recycle(file);
  const script = parseFileAs(scratch, asScript, text, atoms, true);
  // `<!--` makes it a script even if the script doesn't parse. `await (a)` is a call in a script,
  // and `await a` makes it a module. If nothing makes it a module, oxc has parsed `await` as a
  // name and reports the errors of that parse: `await /a/;`.
  const isScript =
    !(script.hasErrors || script.hasParseDiagnostics) || (!wasRejected && htmlOpens.first !== null) || hasOnlyAmbiguousAwaits;
  if (isScript && !script.hasModuleSyntax) return script;
  // A file's own atoms are those of the last parse, so parse it again.
  scratch.recycle(script);
  return parseFileAs(scratch, how, text, atoms, false);
}

/** `parseFile` for exactly `how.dialect`. `rejectsTopLevelAwait`: a top-level `await` expression is an error. */
function parseFileAs(
  scratch: Pinned<Scratch>,
  how: Pinned<ParseSettings>,
  text: Bytes,
  atoms: Intern | null,
  rejectsTopLevelAwait: boolean,
): FileInGrowable {
  const { dialect, path } = how;
  const byName = how.scriptKind === null;
  const scriptKind = how.scriptKind ?? scriptKindFromFileName(path);
  const isJs = scriptKind !== null && scriptKindIsJavascript(scriptKind);
  const json = isJson(path, how.scriptKind);
  const isEcmascript = dialect.ecmascript && isJs;
  const everyFileIsAModule = isEcmascript ? !dialect.script : how.everyFileIsAModule;
  // `flow-parser` treats `await` as a name outside an async function, even in a module.
  const options = pinned(
    new Options(
      byName && isDeclarationFileName(path),
      isJs || json || scriptKind === ScriptKind.Tsx,
      /* isJavascript */ isJs || json,
      json,
      /* awaitIsAName */ json || ((isEcmascript || dialect.oxc) && dialect.script) || (isEcmascript && dialect.flow && !dialect.babel),
      dialect.oxc && !dialect.script && !PARSE_FILE_MJS_ETC.some(x => endsWith(path, x)),
      /* recovers */ false,
      how.jsdoc === JsDoc.Read,
      dialect,
      /* part */ null,
      how.attachComments,
      how.compiles,
      how.readsAsBunRun,
      how.compiles && !isJs && !json && (how.acceptsLegacyOctal || scriptKindFromFileName(path) === null),
      how.ignoresPureComments,
      how.skipsFunctionBlocks,
      how.readsModuleStatementsAlone,
    ),
  );
  // The language reads `await` as a name at the top of a CommonJS file. A file that has the operator there and no such name keeps it.
  const mayNameAwait = (how.compiles as boolean) && isJs && endsWithText(path, ".cjs");
  const attempt = (options: Pinned<Options>, scratch: Pinned<Scratch>): FileInGrowable | ThrownSemaParserRejectionAndU32AndU32 => {
    const options2 = pinned(options.copy());
    // `parseSourceFileWorker`
    if (
      options2.recovers &&
      !rejectsTopLevelAwait &&
      dialect.equals(Dialect.default()) &&
      !how.compiles &&
      !how.readsAsBunRun &&
      !options2.isDeclarationFile &&
      !options2.awaitIsAName &&
      contains(text, letters("await"))
    ) {
      const outsideAwaitContext = pinned(
        new Options(
          options2.isDeclarationFile,
          options2.isJsx,
          options2.isJavascript,
          options2.isJson,
          /* awaitIsAName */ true,
          options2.isModuleOrScript,
          options2.recovers,
          options2.readsJsdoc,
          options2.dialect,
          options2.part,
          options2.attachComments,
          options2.compiles,
          options2.readsAsBunRun,
          options2.acceptsLegacyOctal,
          options2.ignoresPureComments,
          options2.skipsFunctionBlocks,
          options2.readsModuleStatementsAlone,
        ),
      );
      scratch.firstParse.stage = FirstParseStage.Recorded as FirstParseStage;
      let e: ThrownSemaParserRejected;
      let result: Parsed | ThrownSemaParserRejected;
      tried: {
        failed: {
          const options = pinned(outsideAwaitContext.copy());
          if (atoms !== null) {
            const textParse = parse(text, options, atoms, scratch);
            if (textParse instanceof ThrownSemaParserRejected) {
              e = textParse;
              break failed;
            }
            result = textParse;
          } else {
            const withOwnAtoms = parseWithOwnAtoms(text, options, scratch);
            if (withOwnAtoms instanceof ThrownSemaParserRejected) {
              e = withOwnAtoms;
              break failed;
            }
            result = withOwnAtoms;
          }
          break tried;
        }
        result = e;
      }
      const first: Parsed | ThrownSemaParserRejected = result;
      scratch.firstParse.become(FirstParse.default());
      let e2: ThrownSemaParserRejected;
      if (first instanceof ThrownSemaParserRejected) {
        e2 = first;
        const it = e2.error;
        return new ThrownSemaParserRejectionAndU32AndU32([it.why, it.at, it.after]);
      }
      const firstFile = first.file;
      let isModule2: boolean = everyFileIsAModule || firstFile.hasModuleSyntax || PARSE_FILE_AS_TABLE.some(x => endsWith(path, x));
      if (!isModule2) {
        isModule2 = firstFile.exprs.all().some(x => {
          return x.kind.kind === ExprKindTag.ImportMeta;
        });
      }
      // `reparseTopLevelAwait` parses the statements that have an `await` as a name.
      const hasAwaitIdentifier = scratch.recordedFirstParse.spans.length !== 0;
      if (!isModule2 || !hasAwaitIdentifier) return firstFile;
      scratch.recycle(firstFile);
      const old = pinned(scratch.recordedFirstParse.moved());
      scratch.recordedFirstParse.become(FirstParse.default());
      scratch.firstParse.become(old);
      scratch.firstParse.stage = FirstParseStage.Reparsed;
      let e3: ThrownSemaParserRejected;
      let parsed: Parsed | ThrownSemaParserRejected;
      tried3: {
        failed3: {
          const options = pinned(options2.copy());
          if (atoms !== null) {
            const textParse = parse(text, options, atoms, scratch);
            if (textParse instanceof ThrownSemaParserRejected) {
              e3 = textParse;
              break failed3;
            }
            parsed = textParse;
          } else {
            const withOwnAtoms = parseWithOwnAtoms(text, options, scratch);
            if (withOwnAtoms instanceof ThrownSemaParserRejected) {
              e3 = withOwnAtoms;
              break failed3;
            }
            parsed = withOwnAtoms;
          }
          break tried3;
        }
        parsed = e3;
      }
      const second = parsed;
      scratch.firstParse.become(FirstParse.default());
      let e4: ThrownSemaParserRejected;
      if (second instanceof ThrownSemaParserRejected) {
        e4 = second;
        const it = e4.error;
        return new ThrownSemaParserRejectionAndU32AndU32([it.why, it.at, it.after]);
      }
      return second.file;
    }
    let e: ThrownSemaParserRejected;
    let result: Parsed | ThrownSemaParserRejected;
    tried: {
      failed: {
        const options = pinned(options2.copy());
        if (atoms !== null) {
          const textParse = parse(text, options, atoms, scratch);
          if (textParse instanceof ThrownSemaParserRejected) {
            e = textParse;
            break failed;
          }
          result = textParse;
        } else {
          const withOwnAtoms = parseWithOwnAtoms(text, options, scratch);
          if (withOwnAtoms instanceof ThrownSemaParserRejected) {
            e = withOwnAtoms;
            break failed;
          }
          result = withOwnAtoms;
        }
        break tried;
      }
      result = e;
    }
    const first: Parsed | ThrownSemaParserRejected = result;
    if (mayNameAwait && (!(first instanceof ThrownSemaParserRejected) ? first.namesAwaitAtTopLevel : true)) {
      const withName = pinned(
        new Options(
          options2.isDeclarationFile,
          options2.isJsx,
          options2.isJavascript,
          options2.isJson,
          /* awaitIsAName */ true,
          options2.isModuleOrScript,
          options2.recovers,
          options2.readsJsdoc,
          options2.dialect,
          options2.part,
          options2.attachComments,
          options2.compiles,
          options2.readsAsBunRun,
          options2.acceptsLegacyOctal,
          options2.ignoresPureComments,
          options2.skipsFunctionBlocks,
          options2.readsModuleStatementsAlone,
        ),
      );
      if (!(first instanceof ThrownSemaParserRejected)) {
        scratch.recycle(first.file);
      }
      let e: ThrownSemaParserRejected;
      let parsed: Parsed | ThrownSemaParserRejected;
      tried2: {
        failed2: {
          const options = pinned(withName.copy());
          if (atoms !== null) {
            const textParse = parse(text, options, atoms, scratch);
            if (textParse instanceof ThrownSemaParserRejected) {
              e = textParse;
              break failed2;
            }
            parsed = textParse;
          } else {
            const withOwnAtoms = parseWithOwnAtoms(text, options, scratch);
            if (withOwnAtoms instanceof ThrownSemaParserRejected) {
              e = withOwnAtoms;
              break failed2;
            }
            parsed = withOwnAtoms;
          }
          break tried2;
        }
        parsed = e;
      }
      const parsed2 = parsed;
      if (!(parsed2 instanceof ThrownSemaParserRejected)) {
        return parsed2.file;
      }
      let e2: ThrownSemaParserRejected;
      failed3: {
        const options = pinned(options2.copy());
        let parsed: Parsed;
        if (atoms !== null) {
          const textParse = parse(text, options, atoms, scratch);
          if (textParse instanceof ThrownSemaParserRejected) {
            e2 = textParse;
            break failed3;
          }
          parsed = textParse;
        } else {
          const withOwnAtoms = parseWithOwnAtoms(text, options, scratch);
          if (withOwnAtoms instanceof ThrownSemaParserRejected) {
            e2 = withOwnAtoms;
            break failed3;
          }
          parsed = withOwnAtoms;
        }
        return parsed.file;
      }
      const it = e2.error;
      return new ThrownSemaParserRejectionAndU32AndU32([it.why, it.at, it.after]);
    }
    let e2: ThrownSemaParserRejected;
    if (first instanceof ThrownSemaParserRejected) {
      e2 = first;
      const it = e2.error;
      return new ThrownSemaParserRejectionAndU32AndU32([it.why, it.at, it.after]);
    }
    if (rejectsTopLevelAwait && first.hasTopLevelAwait) {
      scratch.recycle(first.file);
      return new ThrownSemaParserRejectionAndU32AndU32([Rejection.Reported, 0, 0]);
    }
    // `reparseTopLevelAwait` can reparse these statements together with another one that has an `await`.
    if (
      first.hasTopLevelAwait &&
      !rejectsTopLevelAwait &&
      dialect.equals(Dialect.default()) &&
      !how.compiles &&
      !how.readsAsBunRun &&
      !options2.isDeclarationFile &&
      !options2.awaitIsAName
    ) {
      const file = first.file;
      const all = file.modules.all();
      const importEqualss: Lasting<ImportEquals[]> = file.importEquals.all();
      const imports: Lasting<Import[]> = file.imports.all();
      let found: boolean = false;
      outer: {
        {
          for (const item of all) {
            const it = item.stmt;
            let x: [u32, u32] | null;
            if (it < file.stmts.length) {
              const stmt = file.stmts.room[it];
              x = [stmt.start, stmt.loc.end];
            } else {
              x = null;
            }
            const x2 = x;
            if (x2 === null) continue;
            const from = x2[0];
            const to = x2[1];
            const text2 = from <= to && to <= text.length ? cut(text, from, to) : null;
            if (contains(text2 ?? NOTHING, letters("await"))) {
              found = true;
              break outer;
            }
          }
          for (const item of importEqualss) {
            const it = item.stmt;
            let x: [u32, u32] | null;
            if (it < file.stmts.length) {
              const stmt = file.stmts.room[it];
              x = [stmt.start, stmt.loc.end];
            } else {
              x = null;
            }
            const x2 = x;
            if (x2 === null) continue;
            const from = x2[0];
            const to = x2[1];
            const text2 = from <= to && to <= text.length ? cut(text, from, to) : null;
            if (contains(text2 ?? NOTHING, letters("await"))) {
              found = true;
              break outer;
            }
          }
        }
        for (const import2 of imports) {
          const text2: Bytes | null =
            import2.clauseStart <= import2.clauseEnd && import2.clauseEnd <= text.length
              ? cut(text, import2.clauseStart, import2.clauseEnd)
              : null;
          if (contains(text2 ?? NOTHING, letters("await"))) {
            found = true;
            break outer;
          }
        }
      }
      if (found) {
        scratch.recycle(first.file);
        return new ThrownSemaParserRejectionAndU32AndU32([Rejection.Unsupported, 0, 0]);
      }
    }
    // `parseSourceFileWorker`: only a file with an `ExternalModuleIndicator` has an [Await]
    // context at its top level.
    let parseAgain: boolean =
      (first.hasTopLevelAwait as boolean) &&
      !everyFileIsAModule &&
      !first.file.hasModuleSyntax &&
      (dialect.script || !PARSE_FILE_AS_TABLE.some(x => endsWith(path, x)));
    if (parseAgain) {
      parseAgain = !first.file.exprs.all().some(x => {
        return (x.kind as ExprKind).kind === ExprKindTag.ImportMeta;
      });
    }
    if (!parseAgain) return first.file;
    scratch.recycle(first.file);
    options2.awaitIsAName = true;
    let e3: ThrownSemaParserRejected;
    let parsed: Parsed | ThrownSemaParserRejected;
    tried3: {
      failed3: {
        const options = pinned(options2.copy());
        if (atoms !== null) {
          const textParse = parse(text, options, atoms, scratch);
          if (textParse instanceof ThrownSemaParserRejected) {
            e3 = textParse;
            break failed3;
          }
          parsed = textParse;
        } else {
          const withOwnAtoms = parseWithOwnAtoms(text, options, scratch);
          if (withOwnAtoms instanceof ThrownSemaParserRejected) {
            e3 = withOwnAtoms;
            break failed3;
          }
          parsed = withOwnAtoms;
        }
        break tried3;
      }
      parsed = e3;
    }
    const second = parsed;
    let e4: ThrownSemaParserRejected;
    if (second instanceof ThrownSemaParserRejected) {
      e4 = second;
      const it = e4.error;
      return new ThrownSemaParserRejectionAndU32AndU32([it.why, it.at, it.after]);
    }
    return second.file;
  };
  const isFlow = dialect.flow && isJs;
  let e: ThrownSemaParserRejectionAndU32AndU32;
  let result: FileInGrowable | ThrownSemaParserRejectionAndU32AndU32;
  tried: {
    failed: {
      const optionsAttempt = attempt(options, scratch);
      let e2: ThrownSemaParserRejectionAndU32AndU32;
      if (optionsAttempt instanceof ThrownSemaParserRejectionAndU32AndU32) {
        e2 = optionsAttempt;
        const f = (rejection: [Rejection, u32, u32]): FileInGrowable | ThrownSemaParserRejectionAndU32AndU32 => {
          // The caller parses the file whole.
          if (how.skipsFunctionBlocks) return new ThrownSemaParserRejectionAndU32AndU32(rejection);
          const old = Relaxed.add(COUNTS.refused, rejection[0], 1n);
          // No parser recovers from an error in Flow.
          if (isFlow) return new ThrownSemaParserRejectionAndU32AndU32(rejection);
          const general = pinned(
            new Options(
              options.isDeclarationFile,
              options.isJsx,
              options.isJavascript,
              options.isJson,
              options.awaitIsAName,
              options.isModuleOrScript,
              /* recovers */ true,
              options.readsJsdoc,
              options.dialect,
              options.part,
              options.attachComments,
              options.compiles,
              options.readsAsBunRun,
              options.acceptsLegacyOctal,
              options.ignoresPureComments,
              options.skipsFunctionBlocks,
              options.readsModuleStatementsAlone,
            ),
          );
          const file = attempt(general, scratch);
          let e: ThrownSemaParserRejectionAndU32AndU32;
          if (file instanceof ThrownSemaParserRejectionAndU32AndU32) {
            e = file;
            return new ThrownSemaParserRejectionAndU32AndU32([rejection[0], refusalPosition(text, rejection, e.error[1]), 0]);
          }
          // TypeScript's parser accepts `var;`, `class {}` and `catch (a = 1)` and leaves them to its
          // checker. acorn and Babel reject them, and only the parser without recovery knows that.
          const hasError = hasReportedError(file, how.compiles);
          if (!isEcmascript || !(rejection[0] === Rejection.Syntax || rejection[0] === Rejection.Reported) || hasError) return file;
          // A malformed JSDoc comment is rejected too, and says nothing about the code.
          const withoutJsdoc = pinned(
            new Options(
              options.isDeclarationFile,
              options.isJsx,
              options.isJavascript,
              options.isJson,
              options.awaitIsAName,
              options.isModuleOrScript,
              options.recovers,
              /* readsJsdoc */ false,
              options.dialect,
              options.part,
              options.attachComments,
              options.compiles,
              options.readsAsBunRun,
              options.acceptsLegacyOctal,
              options.ignoresPureComments,
              options.skipsFunctionBlocks,
              options.readsModuleStatementsAlone,
            ),
          );
          const code = (options.readsJsdoc as boolean)
            ? attempt(withoutJsdoc, scratch)
            : new ThrownSemaParserRejectionAndU32AndU32(rejection);
          const code2: FileInGrowable | ThrownSemaParserRejectionAndU32AndU32 = code;
          if (code2 instanceof ThrownSemaParserRejectionAndU32AndU32) {
            const rejection: [Rejection, u32, u32] = code2.error;
            const why = rejection[0];
            const rejection2 = why as Rejection;
            if (rejection2 === Rejection.Syntax || rejection2 === Rejection.Reported) {
              scratch.recycle(file);
              return new ThrownSemaParserRejectionAndU32AndU32(rejection);
            }
          }
          if (code2 instanceof ThrownSemaParserRejectionAndU32AndU32) return file;
          scratch.recycle(code2);
          return file;
        };
        const f2 = f(e2.error);
        if (f2 instanceof ThrownSemaParserRejectionAndU32AndU32) {
          e = f2;
          break failed;
        }
        result = f2;
      } else {
        result = optionsAttempt;
      }
      break tried;
    }
    result = e;
  }
  const parsed: FileInGrowable | ThrownSemaParserRejectionAndU32AndU32 = result;
  if (parsed instanceof ThrownSemaParserRejectionAndU32AndU32) {
    const why = parsed.error[0];
    const at = parsed.error[1];
    // Nothing looks at the file any further. Its first error is the only thing reported.
    const isTooDeep = (why as Rejection) === Rejection.TooDeep;
    const isFirstInText = dialect.equals(Dialect.default());
    const scratchError = scratch.errorBeforeRejection(isFirstInText, text.length);
    const error = scratchError !== null ? pinned(scratchError.clone()) : pinned(Diagnostic.new(DiagnosticKind.Parse, [at, 0], 1128, []));
    const old = scratch.recycled;
    scratch.recycled = null;
    let file: FileInGrowable = old ?? fileInDefault();
    // The comments the lexer got past. oxlint looks for `@flow` in the first one.
    const hasParseDiagnostics = !isTooDeep;
    const errorPos = error.start;
    const sourceLen = text.length >>> 0;
    const x = isTooDeep ? pinned(new Records<Diagnostic>()) : pinned(recordsOver(recordsOf<Diagnostic>([error])));
    const fileX = pinned(file.comments.taken());
    const base = fileInDefault();
    file = new FileInGrowable(
      base.exprs.moved(),
      base.stmts.moved(),
      base.types.moved(),
      base.fns.moved(),
      base.members.moved(),
      FileKind.Tsx,
      isJs,
      isFlow,
      base.checkDirective,
      base.isForcedModule,
      base.isScriptForProject,
      base.isScriptWithCode,
      base.runsBesideLoader,
      base.unknownImportsOfTexts.moved(),
      base.importedRequires.moved(),
      base.placesOfImportedRequires.moved(),
      base.importedConstants.moved(),
      base.textsOfDataFiles.moved(),
      base.importedFileChangers.moved(),
      base.textsOfOtherFiles.moved(),
      base.exportsThatOthersTouch.moved(),
      base.textsWrittenByLoader.moved(),
      base.functionsWrittenByLoader.moved(),
      base.replacedEvaluations.moved(),
      base.knownEvaluations.moved(),
      base.settledEvals.moved(),
      base.copiedFactories.moved(),
      base.hasModuleSyntax,
      /* hasErrors */ true,
      /* ranOutOfStack */ isTooDeep,
      base.decorators.moved(),
      base.legacyDecorators,
      base.mayBindAParameterTwice,
      base.rareSyntax,
      /* diagnostics */ x.moved(),
      hasParseDiagnostics,
      base.syntaxErrors,
      errorPos,
      sourceLen,
      base.text,
      base.body,
      base.references.moved(),
      base.commentDirectives.moved(),
      base.ignoreComments.moved(),
      /* comments */ fileX.moved(),
      base.mentioned.moved(),
      base.withBodies.moved(),
      base.detachedSemicolons.moved(),
      base.bodyStarts.moved(),
      base.afterSkipped.moved(),
      base.modifiersOfParams.moved(),
      base.modifiersOfStmts.moved(),
      base.modifiersOfProps.moved(),
      base.unclosedLiterals.moved(),
      base.strayDecorators.moved(),
      base.specifierUses.moved(),
      base.deferredImportCalls.moved(),
      base.importCallTypeArgs.moved(),
      base.importAttributes.moved(),
      base.specifierExpressions.moved(),
      base.exportsFromExpressions.moved(),
      base.parens.moved(),
      base.nonNullEnds.moved(),
      base.farNames.moved(),
      base.taggedTemplates.moved(),
      base.jsxExpressions.moved(),
      base.jsxPragmas.copy(),
      base.jsdocComments.moved(),
      base.jsdocAsterisks.moved(),
      base.jsdocHosts.moved(),
      base.jsdocTypes.moved(),
      base.jsdocModifiers.moved(),
      base.jsdocMemberComments.moved(),
      base.jsdocParamErrors.moved(),
      base.functionsWithParamTags.moved(),
      base.unmatchedAugmentsTags.moved(),
      base.ids.moved(),
      base.numbers.moved(),
      base.pats.moved(),
      base.patProps.moved(),
      base.patElems.moved(),
      base.params.moved(),
      base.typeParams.moved(),
      base.classes.moved(),
      base.interfaces.moved(),
      base.aliases.moved(),
      base.enums.moved(),
      base.enumMembers.moved(),
      base.modules.moved(),
      base.props.moved(),
      base.varDecls.moved(),
      base.calls.moved(),
      base.cases.moved(),
      base.jsx.moved(),
      base.imports.moved(),
      base.importSpecs.moved(),
      base.importEquals.moved(),
      base.exports.moved(),
      base.exportSpecs.moved(),
      base.tupleElems.moved(),
      base.mapped.moved(),
      base.modifiers.moved(),
      base.names.moved(),
      base.bases.slice(),
      base.lazy.moved(),
      base.keywordIdentifierPositions.moved(),
      base.exprFlags.moved(),
      base.templateParts.moved(),
      base.templatePartStarts.moved(),
      base.jsxAttributeTexts.moved(),
      base.exportStarAttributes.moved(),
      base.bigintNames.moved(),
      base.isStrict,
      base.isStrictBySyntax,
    );
    return file;
  }
  const file: FileInGrowable = parsed;
  const old = Relaxed.add(COUNTS.parsedAt, 0, 1n);
  file.legacyDecorators = how.experimentalDecorators;
  return file;
}

/** `parseFile`, then copies every list into the arena at its final size. */
export function parseIntoArena(
  scratch: Pinned<Scratch>,
  how: Pinned<ParseSettings>,
  memory: [true, Pinned<Session>],
  text: Bytes,
  atoms: Intern,
): Pinned<FileInInArena> {
  const borrower = scratch.recycled ?? fileInDefault();
  fileInClear(borrower);
  scratch.recycle(borrower);
  shelves().lendToParser(borrower, text.length, isDeclarationFileName(how.path));
  let file = parseFile(scratch, how, text, atoms);
  if (how.dropsComments) file.comments.length = 0;
  const inArena = summaryIntoArena({ kind: SummaryKind.InPlace, value: file }, memory);
  shelves().endLoansToParser(borrower);
  if (inArena.kind === FileKind.Json) validateJson(inArena, text);
  // Don't keep a very large file's capacity around for every later file.
  if (text.length >= 0x400000) file = fileInDefault();
  scratch.recycle(file);
  return inArena;
}

/**
 * Parses the file `text` at `path` into the type checker's input. Its lists live in `arena`, which
 * must be the calling thread's arena in `atoms`' session. `scriptKind`: see `Host.scriptKind`.
 */
export function summarize(
  path: Bytes,
  scriptKind: ScriptKind | null,
  text: Bytes,
  atoms: Pinned<Interner>,
  experimentalDecorators: boolean,
  everyFileIsAModule: boolean,
  readsAsBunRun: boolean,
): Pinned<FileInInArena> {
  "use inline";
  return summarizeForChecker(path, scriptKind, text, atoms, [experimentalDecorators, everyFileIsAModule, readsAsBunRun, false]);
}

/** `summarize` without `hir::File.comments`. */
export function summarizeWithoutComments(
  path: Bytes,
  scriptKind: ScriptKind | null,
  text: Bytes,
  atoms: Pinned<Interner>,
  experimentalDecorators: boolean,
  everyFileIsAModule: boolean,
  readsAsBunRun: boolean,
): Pinned<FileInInArena> {
  "use inline";
  return summarizeForChecker(path, scriptKind, text, atoms, [experimentalDecorators, everyFileIsAModule, readsAsBunRun, true]);
}

function summarizeForChecker(
  path: Bytes,
  scriptKind: ScriptKind | null,
  text: Bytes,
  atoms: Pinned<Interner>,
  given: [boolean, boolean, boolean, boolean],
): Pinned<FileInInArena> {
  const [experimentalDecorators, everyFileIsAModule, readsAsBunRun, dropsComments] = given;
  const how = pinned(
    new ParseSettings(
      Dialect.default(),
      path,
      scriptKind,
      experimentalDecorators,
      everyFileIsAModule,
      JsDoc.Read,
      /* attachComments */ false,
      /* compiles */ false,
      readsAsBunRun,
      /* acceptsLegacyOctal */ false,
      /* ignoresPureComments */ false,
      /* skipsFunctionBlocks */ false,
      /* readsModuleStatementsAlone */ false,
      dropsComments,
    ),
  );
  return withScratch(scratch => parseIntoArena(scratch, how, [true, atoms.session], text, new AtomInternerAsIntern(atoms)));
}

/** `summarize` for a caller that reads of a TypeScript file only which files it names and whether it is a module: the tree holds the `import` and `export` statements in front alone, or else the functions have empty bodies wherever their blocks could be stepped over. */
export function summarizeTopLevel(
  path: Bytes,
  scriptKind: ScriptKind | null,
  text: Bytes,
  atoms: Pinned<Interner>,
  experimentalDecorators: boolean,
  everyFileIsAModule: boolean,
  readsAsBunRun: boolean,
): Pinned<FileInInArena> | null {
  const kind = scriptKind ?? scriptKindFromFileName(path);
  if (kind === null) return null;
  if (scriptKindIsJavascript(kind) || isJson(path, scriptKind) || isDeclarationFileName(path)) return null;
  const how = pinned(
    new ParseSettings(
      Dialect.default(),
      path,
      scriptKind,
      experimentalDecorators,
      everyFileIsAModule,
      JsDoc.Read,
      /* attachComments */ false,
      /* compiles */ false,
      readsAsBunRun,
      /* acceptsLegacyOctal */ false,
      /* ignoresPureComments */ false,
      /* skipsFunctionBlocks */ true,
      /* readsModuleStatementsAlone */ true,
      /* dropsComments */ false,
    ),
  );
  const localkey = SCRATCH();
  const all = localkey.value;
  if (all[0] === null) all[0] = pinned(Scratch.default());
  const scratch = all[0]!;
  const file = parseIntoArena(scratch, how, [true, atoms.session], text, new AtomInternerAsIntern(atoms));
  const isSound = !file.hasErrors && !file.hasParseDiagnostics && !fileInHasParseOrGrammarDiagnostics(file);
  return isSound ? file : null;
}

/** `summarize` for a tool that follows a parser other than `tsc`'s and doesn't read types from JSDoc comments. */
export function summarizeAs(
  dialect: Dialect,
  path: Bytes,
  scriptKind: ScriptKind | null,
  text: Bytes,
  atoms: Pinned<Interner>,
  experimentalDecorators: boolean,
  everyFileIsAModule: boolean,
): Pinned<FileInInArena> {
  "use inline";
  return summarizeIn(
    dialect,
    [true, atoms.session],
    path,
    scriptKind,
    text,
    new AtomInternerAsIntern(atoms),
    experimentalDecorators,
    everyFileIsAModule,
  );
}

/**
 * `summarizeAs` with names that outlive the file. `atoms` can belong to a different session
 * than the one in `memory`, which owns the arena and is dropped with the file.
 */
function summarizeIn(
  dialect: Dialect,
  memory: [true, Pinned<Session>],
  path: Bytes,
  scriptKind: ScriptKind | null,
  text: Bytes,
  atoms: Intern,
  experimentalDecorators: boolean,
  everyFileIsAModule: boolean,
): Pinned<FileInInArena> {
  const how = pinned(
    new ParseSettings(
      dialect,
      path,
      scriptKind,
      experimentalDecorators,
      everyFileIsAModule,
      JsDoc.Ignored,
      /* attachComments */ false,
      /* compiles */ false,
      /* readsAsBunRun */ false,
      /* acceptsLegacyOctal */ false,
      /* ignoresPureComments */ false,
      /* skipsFunctionBlocks */ false,
      /* readsModuleStatementsAlone */ false,
      /* dropsComments */ false,
    ),
  );
  const localkey = SCRATCH();
  const all = localkey.value;
  if (all[0] === null) all[0] = pinned(Scratch.default());
  return parseIntoArena(all[0]!, how, memory, text, atoms);
}

/** The file that `withSummaryInPlace` passes to its callback. */
export const enum SummaryKind {
  /** Still in the parser's buffers. It doesn't hold its text, and `File.finishNodes` hasn't run. */
  InPlace,
  InArena,
}
export type Summary =
  | { readonly kind: SummaryKind.InPlace; readonly value: FileInGrowable }
  | { readonly kind: SummaryKind.InArena; readonly value: Pinned<FileInInArena> };

/** Returns the finished file, like the one `withSummary` passes to its callback. */
export function summaryIntoArena(self: Summary, given: [true, Pinned<Session>]): Pinned<FileInInArena> {
  const session = given[1];
  if (self.kind === SummaryKind.InArena) return self.value;
  const file = self.value;
  const inArena = fileInMoveToArena(file, session);
  inArena.finishNodes();
  return inArena;
}

/**
 * `summarizeIn` for a caller that's done with each file before it parses the next. Calls `then`
 * with the file, which holds `text`, and with the interner of its atoms. The atoms are the file's
 * own and mean nothing in another file, except that a JSON file uses `atoms`.
 *
 * The node lists stay in the parser's buffers. Little else is allocated in `arena`.
 */
export function withSummary(
  dialect: Dialect,
  given: [true, Pinned<Session>],
  path: Bytes,
  scriptKind: ScriptKind | null,
  text: Bytes,
  atoms: Intern,
  experimentalDecorators: boolean,
  everyFileIsAModule: boolean,
  then: (a: Pinned<FileInInArena>, b: Intern) => void,
): void {
  const session = given[1];
  withSummaryInPlace_UnitFn(
    dialect,
    [true, session],
    path,
    scriptKind,
    text,
    atoms,
    experimentalDecorators,
    everyFileIsAModule,
    false,
    (file, atoms2) => {
      if (file.kind === SummaryKind.InArena) {
        const file2 = file.value;
        file2.text = { kind: CowKind.Borrowed, value: text } as Cow<Bytes, Pinned<Buf>>;
        then(file2, atoms2);
        return;
      }
      const file2 = file.value;
      const file3 = pinned(fileInLend(file2, session));
      file3.finishNodes();
      file3.text = { kind: CowKind.Borrowed, value: text } as Cow<Bytes, Pinned<Buf>>;
      then(file3, atoms2);
    },
  );
}

/** `withSummary` for a caller that can read the file from the parser's buffers, which saves copying its lists. */
export function withSummaryInPlace<R>(
  dialect: Dialect,
  memory: [true, Pinned<Session>],
  path: Bytes,
  scriptKind: ScriptKind | null,
  text: Bytes,
  atoms: Intern,
  experimentalDecorators: boolean,
  everyFileIsAModule: boolean,
  attachComments: boolean,
  then: (a: Summary, b: Intern) => R,
): R {
  const how = pinned(
    new ParseSettings(
      dialect,
      path,
      scriptKind,
      experimentalDecorators,
      everyFileIsAModule,
      JsDoc.Ignored,
      attachComments,
      /* compiles */ false,
      /* readsAsBunRun */ false,
      /* acceptsLegacyOctal */ false,
      /* ignoresPureComments */ false,
      /* skipsFunctionBlocks */ false,
      /* readsModuleStatementsAlone */ false,
      /* dropsComments */ false,
    ),
  );
  // `then` may parse another text.
  const scratch = takeScratch();
  // JSON is validated once it's in the arena.
  if (isJson(path, scriptKind)) {
    const file = parseIntoArena(scratch, how, memory, text, atoms);
    returnScratch(scratch);
    return then({ kind: SummaryKind.InArena, value: file }, atoms);
  }
  fileInExpect((scratch.recycled ??= fileInDefault()), text.length);
  let file = parseFile(scratch, how, text, null);
  const result = then({ kind: SummaryKind.InPlace, value: file }, new FileAtomsAsIntern(boxed<FileAtoms>(scratch.atoms(text))));
  // Don't keep a very large file's capacity around for every later file.
  if (text.length >= 0x400000) file = fileInDefault();
  scratch.recycle(file);
  returnScratch(scratch);
  return result;
}

/** `withSummary` for a caller that can read the file from the parser's buffers, which saves copying its lists. */
export function withSummaryInPlace_ResultVecU8AndOptionU32FmtFailureFn(
  dialect: Dialect,
  memory: [true, Pinned<Session>],
  path: Bytes,
  scriptKind: ScriptKind | null,
  text: Bytes,
  atoms: Intern,
  experimentalDecorators: boolean,
  everyFileIsAModule: boolean,
  attachComments: boolean,
  then: (a: Summary, b: Intern) => [Pinned<Buf>, u32 | null],
): [Pinned<Buf>, u32 | null] {
  const how = pinned(
    new ParseSettings(
      dialect,
      path,
      scriptKind,
      experimentalDecorators,
      everyFileIsAModule,
      JsDoc.Ignored,
      attachComments,
      /* compiles */ false,
      /* readsAsBunRun */ false,
      /* acceptsLegacyOctal */ false,
      /* ignoresPureComments */ false,
      /* skipsFunctionBlocks */ false,
      /* readsModuleStatementsAlone */ false,
      /* dropsComments */ false,
    ),
  );
  // `then` may parse another text.
  const scratch = takeScratch();
  // JSON is validated once it's in the arena.
  if (isJson(path, scriptKind)) {
    const file = parseIntoArena(scratch, how, memory, text, atoms);
    returnScratch(scratch);
    return then({ kind: SummaryKind.InArena, value: file }, atoms);
  }
  fileInExpect((scratch.recycled ??= fileInDefault()), text.length);
  let file = parseFile(scratch, how, text, null);
  let result: [Pinned<Buf>, u32 | null] | ThrownFmtFailure;
  try {
    result = then({ kind: SummaryKind.InPlace, value: file }, new FileAtomsAsIntern(boxed<FileAtoms>(scratch.atoms(text))));
  } catch (e) {
    if (!(e instanceof ThrownFmtFailure)) throw e;
    result = e;
  }
  // Don't keep a very large file's capacity around for every later file.
  if (text.length >= 0x400000) file = fileInDefault();
  scratch.recycle(file);
  returnScratch(scratch);
  if (result instanceof ThrownFmtFailure) throw result;
  return result;
}

/** `withSummary` for a caller that can read the file from the parser's buffers, which saves copying its lists. */
export function withSummaryInPlace_UnitFn(
  dialect: Dialect,
  memory: [true, Pinned<Session>],
  path: Bytes,
  scriptKind: ScriptKind | null,
  text: Bytes,
  atoms: Intern,
  experimentalDecorators: boolean,
  everyFileIsAModule: boolean,
  attachComments: boolean,
  then: (a: Summary, b: Intern) => void,
): void {
  const how = pinned(
    new ParseSettings(
      dialect,
      path,
      scriptKind,
      experimentalDecorators,
      everyFileIsAModule,
      JsDoc.Ignored,
      attachComments,
      /* compiles */ false,
      /* readsAsBunRun */ false,
      /* acceptsLegacyOctal */ false,
      /* ignoresPureComments */ false,
      /* skipsFunctionBlocks */ false,
      /* readsModuleStatementsAlone */ false,
      /* dropsComments */ false,
    ),
  );
  // `then` may parse another text.
  const scratch = takeScratch();
  // JSON is validated once it's in the arena.
  if (isJson(path, scriptKind)) {
    const file = parseIntoArena(scratch, how, memory, text, atoms);
    returnScratch(scratch);
    then({ kind: SummaryKind.InArena, value: file }, atoms);
    return;
  }
  fileInExpect((scratch.recycled ??= fileInDefault()), text.length);
  let file: FileInGrowable = parseFile(scratch, how, text, null);
  then({ kind: SummaryKind.InPlace, value: file }, new FileAtomsAsIntern(boxed<FileAtoms>(scratch.atoms(text))));
  // Don't keep a very large file's capacity around for every later file.
  if (text.length >= 0x400000) file = fileInDefault();
  scratch.recycle(file);
  returnScratch(scratch);
}

/** Why a part can't be parsed. */
class PartError implements Value {
  constructor(
    /** Position of the first error in the whole text. */
    readonly at: u32,
    readonly isTooDeep: boolean,
  ) {}

  static of(rejection: Rejected, at: u32): PartError {
    return new PartError(at, rejection.why === Rejection.TooDeep);
  }
}

/** Parses the parts of one text: see `Part`. What the scanner needs to know about the whole text is computed once. */
export class Parts implements Value {
  constructor(
    readonly text: Bytes,
    public scratch: Pinned<Scratch> | null,
    /** Swapped in for `scratch.stops` while parsing the text of one part. */
    readonly partStops: Inline<Pinned<ScannerStopsBuffer>>,
  ) {}

  static of(text: Bytes): Parts {
    "use inline";
    const scratch = takeScratch();
    // This is a different text than the last one, possibly at the same address.
    scratch.stops.forget();
    return new Parts(text, scratch, ScannerStopsBuffer.default());
  }

  /**
   * Calls `then` with the file, which has one statement, the interner of its atoms, the file's text, and the end of
   * `part`'s last token in that text. The text starts where the part starts and ends with the token after the part,
   * so a search in the file's text doesn't scan everything around the part. There's no JSX, `await` is a keyword,
   * and there's no error recovery.
   */
  parse(
    this: Pinned<Parts>,
    dialect: Dialect,
    isJavascript: boolean,
    part: Part,
    then: (a: Summary, b: Intern, c: Bytes, d: u32) => boolean,
  ): boolean | ThrownSummarizePartError {
    const text = this.text;
    if (this.scratch === null) this.scratch = Scratch.default();
    const scratch = this.scratch;
    // Find where the part ends.
    const whole = pinned(
      new Options(
        /* isDeclarationFile */ false,
        /* isJsx */ false,
        isJavascript,
        /* isJson */ false,
        /* awaitIsAName */ false,
        /* isModuleOrScript */ false,
        /* recovers */ false,
        /* readsJsdoc */ false,
        dialect,
        new Part(part.goal, part.from, part.until),
        /* attachComments */ true,
        /* compiles */ false,
        /* readsAsBunRun */ false,
        /* acceptsLegacyOctal */ false,
        /* ignoresPureComments */ false,
        /* skipsFunctionBlocks */ false,
        /* readsModuleStatementsAlone */ false,
      ),
    );
    const withOwnAtoms = parseWithOwnAtoms(text, whole, scratch);
    let e: ThrownSemaParserRejected;
    let found: Parsed;
    if (withOwnAtoms instanceof ThrownSemaParserRejected) {
      e = withOwnAtoms;
      const rejection = e.error;
      if (!rejectionIsScannerError(rejection.why)) return new ThrownSummarizePartError(PartError.of(rejection, rejection.at));
      // What follows a part doesn't have to be a valid token. If it isn't, end the text before it.
      let e2: ThrownSemaParserRejected;
      const ownAtoms = parseWithOwnAtoms(
        text,
        new Options(
          /* isDeclarationFile */ false,
          /* isJsx */ false,
          isJavascript,
          /* isJson */ false,
          /* awaitIsAName */ false,
          /* isModuleOrScript */ false,
          /* recovers */ false,
          /* readsJsdoc */ false,
          dialect,
          new Part(part.goal, part.from, rejection.after),
          /* attachComments */ true,
          /* compiles */ false,
          /* readsAsBunRun */ false,
          /* acceptsLegacyOctal */ false,
          /* ignoresPureComments */ false,
          /* skipsFunctionBlocks */ false,
          /* readsModuleStatementsAlone */ false,
        ),
        scratch,
      );
      if (ownAtoms instanceof ThrownSemaParserRejected) {
        e2 = ownAtoms;
        return new ThrownSummarizePartError(PartError.of(e2.error, rejection.after));
      }
      found = ownAtoms;
    } else {
      found = withOwnAtoms;
    }
    const until = found.end[1];
    scratch.recycle(found.file);
    const code = part.from <= until && until <= text.length ? cut(text, part.from, until) : NOTHING;
    scratch.stops.swapWith(this.partStops);
    scratch.stops.forget();
    let parsed: Parsed | ThrownSemaParserRejected;
    {
      const withOwnAtoms = parseWithOwnAtoms(
        code,
        new Options(
          /* isDeclarationFile */ false,
          /* isJsx */ false,
          isJavascript,
          /* isJson */ false,
          /* awaitIsAName */ false,
          /* isModuleOrScript */ false,
          /* recovers */ false,
          /* readsJsdoc */ false,
          dialect,
          new Part(part.goal, 0, code.length >>> 0),
          /* attachComments */ true,
          /* compiles */ false,
          /* readsAsBunRun */ false,
          /* acceptsLegacyOctal */ false,
          /* ignoresPureComments */ false,
          /* skipsFunctionBlocks */ false,
          /* readsModuleStatementsAlone */ false,
        ),
        scratch,
      );
      parsed = withOwnAtoms;
    }
    scratch.stops.swapWith(this.partStops);
    let e2: ThrownSemaParserRejected;
    if (parsed instanceof ThrownSemaParserRejected) {
      e2 = parsed;
      const rejection = e2.error;
      return new ThrownSummarizePartError(PartError.of(rejection, (part.from + rejection.at) >>> 0));
    }
    const holds = then(
      { kind: SummaryKind.InPlace, value: parsed.file },
      new FileAtomsAsIntern(boxed(scratch.atoms(code))),
      code,
      parsed.end[0],
    );
    scratch.recycle(parsed.file);
    return holds;
  }

  drop(this: Pinned<Parts>): void {
    "use inline";
    const scratch = this.scratch;
    this.scratch = null;
    if (scratch !== null) returnScratch(scratch);
  }

  [Symbol.dispose](this: Pinned<Parts>): void {
    "use inline";
    this.drop();
  }
}

class ThrownSemaParserRejectionAndU32AndU32 implements Value {
  constructor(readonly error: [Rejection, u32, u32]) {}
}

export class ThrownSummarizePartError implements Value {
  constructor(readonly error: PartError) {}
}
