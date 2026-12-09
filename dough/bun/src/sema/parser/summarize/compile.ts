"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import type { Bytes } from "../../../../rust/bytes.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import { AtomInternerAsIntern, type Interner } from "../../atom.ts";
import { DiagnosticClass } from "../../check/aot/diagnostic-class.ts";
import type { ExprId } from "../../hir.ts";
import type { FileInGrowable, FileInInArena } from "../../node.ts";
import { Scratch } from "../index.ts";
import { type AppendedExpression, runAppended } from "../parser/index.ts";
import { JsDoc, ParseSettings, SCRATCH, parseIntoArena } from "../summarize.ts";
import { Dialect, type ScriptKind, scriptKindFromFileName, scriptKindIsJavascript } from "../../resolve.ts";
import type { Session } from "../../session.ts";

export class CompileParseOptions implements Value {
  constructor(
    public path: Bytes,
    readonly scriptKind: ScriptKind | null,
    readonly experimentalDecorators: boolean,
    readonly everyFileIsAModule: boolean,
    readonly readsJsdoc: boolean,
    /** The octal forms of JavaScript are accepted in TypeScript, as `bun run` does. */
    readonly acceptsLegacyOctal: boolean,
    readonly ignoresPureComments: boolean,
  ) {}
}

export function hasReportedError(file: FileInGrowable, compiles: boolean): boolean {
  "use inline";
  if (compiles) return file.diagnostics.all().some(x => x.class_ === DiagnosticClass.EarlyError);
  return file.diagnostics.length !== 0;
}

/**
 * Parses `expressions`, which are in the text of `file`, and adds their nodes to `file`. Returns the first
 * node of each and the expression, and `null` for what isn't a single expression of JavaScript that `accepts` takes.
 */
export function parseAppendedExpressions(
  file: FileInGrowable,
  expressions: Lasting<AppendedExpression[]>,
  atoms: Pinned<Interner>,
  accepts: (a: FileInGrowable, b: usize, c: ExprId) => boolean,
): [FileInGrowable, Pinned<Vec<[ExprId, ExprId] | null>>] {
  const text = file.text;
  const text2: Cow<Bytes, Pinned<Buf>> = text.kind === CowKind.Borrowed
    ? { kind: CowKind.Borrowed, value: text.value }
    : { kind: CowKind.Owned, value: pinned(Buf.of(text.value.bytes())) };
  const localkey = SCRATCH();
  const all = localkey.value;
  if (all[0] === null) all[0] = pinned(Scratch.default());
  const scratch = all[0]!;
  return runAppended(cowDeref_U8s(text2), file, expressions, new AtomInternerAsIntern(atoms), scratch, accepts);
}

export function parseForCompile(options: Pinned<CompileParseOptions>, text: Bytes, atoms: Pinned<Interner>): Pinned<FileInInArena> {
  return parseForCompileIn([true, atoms.session], options, text, atoms);
}

export function parseForCompileIn(
  memory: [true, Pinned<Session>],
  options: Pinned<CompileParseOptions>,
  text: Bytes,
  atoms: Pinned<Interner>,
): Pinned<FileInInArena> {
  const scriptKind = options.scriptKind ?? scriptKindFromFileName(options.path);
  const dialect =
    scriptKind !== null && scriptKindIsJavascript(scriptKind)
      ? new Dialect(
          /* typescript5 */ false,
          /* ecmascript */ true,
          /* babel */ false,
          /* script */ false,
          /* flow */ false,
          /* oxc */ false,
          /* oxcNames */ false,
          /* moduleOrScript */ false,
        )
      : Dialect.default();
  const how = pinned(
    new ParseSettings(
      dialect,
      options.path,
      options.scriptKind,
      options.experimentalDecorators,
      options.everyFileIsAModule,
      options.readsJsdoc ? JsDoc.Read : JsDoc.Ignored,
      /* attachComments */ false,
      /* compiles */ true,
      /* readsAsBunRun */ true,
      options.acceptsLegacyOctal,
      options.ignoresPureComments,
      /* skipsFunctionBlocks */ false,
      /* readsModuleStatementsAlone */ false,
      /* dropsComments */ false,
    ),
  );
  const localkey = SCRATCH();
  const all = localkey.value;
  if (all[0] === null) all[0] = pinned(Scratch.default());
  const scratch = all[0]!;
  return parseIntoArena(scratch, how, memory, text, new AtomInternerAsIntern(atoms));
}
