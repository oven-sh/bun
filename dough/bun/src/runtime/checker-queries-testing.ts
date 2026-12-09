"use on demand";
import { Buf, stripPrefixBytes } from "../../rust/buf.ts";
import { type Bytes, endsWithText } from "../../rust/bytes.ts";
import { caught, unreachable } from "../../rust/core.ts";
import { formatted } from "../../rust/formatting.ts";
import { asUtf8 } from "../../rust/highway.ts";
import { boxed } from "../../rust/pointers.ts";
import { pinned } from "../../rust/vec.ts";
import { ch } from "dough";
import { LimitValues } from "../aot/statistics/limit-values.ts";
import { bunAotNameValuesOfUnlinkedFiles } from "../aot/interface/linked.ts";
import { type JsError, ThrownJsError } from "../bun-core/global.ts";
import { LimitId } from "../codegen/aot-schema-interface.ts";
import { jsGlobalObjectThrow } from "../jsc/jsglobal-object.ts";
import { bunVm } from "../model/jsc/js-global-object.ts";
import { BUNDLED } from "./cli/typescript-libs.ts";
import {
  DiskWithBuiltinModules,
  DiskWithBuiltinModulesAsCodeHost,
  DiskWithBuiltinModulesAsHost,
  foldOptionsForCompile,
} from "./code-resolver-testing.ts";
import { dropDiskWithBuiltinModules } from "./members.ts";
import { Interner } from "../sema/atom.ts";
import { BuiltinTypePath, BuiltinTypeSymbols, Denotation } from "../sema/check/aot/builtin-types.ts";
import { diagnosticClassFmt } from "../sema/check/aot/diagnostic-class.ts";
import { FileOrigin, effectFmt } from "../sema/check/aot/diagnostic-effect.ts";
import type { Queries } from "../sema/check/aot/inferred-from-use.ts";
import { QueryInputs, withQueries } from "../sema/check/aot/queries.ts";
import { writeQueries } from "../sema/check/aot/query-writer.ts";
import type { Checker } from "../sema/check/flow.ts";
import {
  type BuildDiagnostic,
  CompileRequest,
  EntryPointsKind,
  type LoadFailure,
  type LoadedProgram,
  ThrownLoadFailure,
} from "../sema/driver/compile.ts";
import { checkAndLower } from "../sema/driver/compile/check.ts";
import { loadProgram } from "../sema/driver/compile/load.ts";
import { decideRoles } from "../sema/driver/compile/roles.ts";
import { fromNative } from "../sema/driver/host.ts";
import { LibsKind } from "../sema/driver/index.ts";
import { FoldInputs } from "../sema/fold/define-trie.ts";
import type { FileId, Files } from "../sema/program.ts";
import { parentDirectory } from "../sema/resolve.ts";
import { AOT_CONDITION, CodeOptions } from "../sema/resolve/code/options.ts";
import { Session } from "../sema/session.ts";

function globalTypePath(class_: u32, typeName: u32, names: Lasting<string[]>, denotation: Denotation): BuiltinTypePath {
  return new BuiltinTypePath(class_, typeName, /* module */ null, names, denotation);
}

const TYPE_PATHS: Lasting<BuiltinTypePath[]> = [
  globalTypePath(0, 0, ["Map"], Denotation.Exact),
  globalTypePath(0, 1, ["ReadonlyMap"], Denotation.View),
  globalTypePath(1, 0, ["Set"], Denotation.Exact),
  globalTypePath(1, 1, ["ReadonlySet"], Denotation.View),
  globalTypePath(2, 0, ["Promise"], Denotation.Exact),
  globalTypePath(2, 1, ["PromiseLike"], Denotation.View),
  globalTypePath(3, 0, ["Error"], Denotation.Exact),
  globalTypePath(4, 0, ["RegExp"], Denotation.Exact),
  globalTypePath(5, 0, ["Date"], Denotation.Exact),
  globalTypePath(6, 0, ["Request"], Denotation.Exact),
  globalTypePath(7, 0, ["Intl", "DateTimeFormat"], Denotation.Exact),
];

function writeDiagnostic(reported: Pinned<BuildDiagnostic>, files: Files, root: Bytes, out: Pinned<Buf>): void {
  const diagnostic = reported.diagnostic;
  const file = diagnostic.file;
  if (file !== null) {
    const name = files.module(file).path.pretty;
    out.add(stripPrefixBytes(name, root) ?? name);
    out.addText(`:${diagnostic.line}`);
  } else {
    out.addShort(0x303a2dn, 3);
  }
  const class_ = diagnostic.class_;
  const effect = reported.effect;
  const answer = ` diagnostic TS${diagnostic.code} = ${formatted(f => diagnosticClassFmt(class_, f))} ${formatted(f => effectFmt(effect, f))}\n`;
  out.addText(answer);
}

function throwLoadFailure(failure: LoadFailure): JsError {
  "use inline";
  if (failure.diagnostics.length > 0) {
    const reported = failure.diagnostics.room[0];
    const text = reported.diagnostic.text.bytes();
    return jsGlobalObjectThrow(asUtf8(text));
  }
  return jsGlobalObjectThrow("cannot resolve the entry point");
}

export function describeCheckerQueries(entryPoint: Bytes, threads: i32 | null): Pinned<Buf> | null {
  "use tool";
  const session = pinned(Session.new());
  try {
    const x = threads ?? 0;
    const requestedThreads = x >= 0 ? x : 0;
    // Bun's resolver reads an entry point as it is written, so it stays a native path.
    const entryPoints = pinned(Buf.of(entryPoint));
    const entryPath = pinned(fromNative(entryPoint));
    const directory = parentDirectory(entryPath.bytes());
    const conditions = pinned(Buf.of(AOT_CONDITION));
    const host = DiskWithBuiltinModules.new(bunVm(), requestedThreads, directory, [conditions]);
    try {
      const threads = host.threads();
      const threads2 = threads !== 0 ? threads : 1;
      const limits = LimitValues.forHost();
      // Printed paths are the loader's, which are real paths.
      const root = pinned(host.realpath(directory));
      const code = pinned(CodeOptions.bunRun(root.bytes()));
      if (!endsWithText(root.bytes(), "/")) root.push(ch("/"));
      const foldOptions = foldOptionsForCompile();
      const fold = pinned(FoldInputs.new(foldOptions));
      const atoms = Interner.newIn(session);
      const request: Pinned<CompileRequest> = new CompileRequest(
        { kind: EntryPointsKind.Written, value: [entryPoints] },
        code,
        fold,
        atoms,
        { kind: LibsKind.Bundled, value: BUNDLED },
        /* projectOrigin */ FileOrigin.NoFile,
        threads2,
        /* progress */ null,
        /* leftOutBodies */ null,
        /* discardsFirstVisits */ false,
        /* order */ 1,
      );
      const result = caught(
        (): Pinned<LoadedProgram> =>
          loadProgram(session, new DiskWithBuiltinModulesAsCodeHost(boxed<DiskWithBuiltinModules>(host)), request),
        ThrownLoadFailure,
      );
      if (result instanceof ThrownLoadFailure) {
        const failure = result.error;
        throw new ThrownJsError(throwLoadFailure(failure));
      }
      const loaded = result as Pinned<LoadedProgram>;
      using loaded3: Pinned<LoadedProgram> = loaded;
      const files = loaded.files;
      const filesToLower = files.codeGraph.compiledFiles;
      const roles = pinned(decideRoles(loaded, new DiskWithBuiltinModulesAsHost(boxed(host)), request, filesToLower));
      const builtinTypes = pinned(BuiltinTypeSymbols.compute(files, TYPE_PATHS, () => []));
      const namedValues = bunAotNameValuesOfUnlinkedFiles(files);
      const inputs = pinned(
        new QueryInputs(
          roles.roles.all(),
          /* checkedElsewhere */ [],
          builtinTypes,
          namedValues,
          /* aliasMentions */ null,
          limits.get(LimitId.MaxInferenceNodes),
          limits.forQueries(),
        ),
      );
      const checked = pinned(
        checkAndLower(
          loaded,
          new DiskWithBuiltinModulesAsHost(boxed(host)),
          request,
          roles,
          filesToLower,
          (checker: Checker, file: FileId): Pinned<Buf> | null => {
            const out = pinned(new Buf());
            withQueries(checker, file, inputs, (queries: Pinned<Queries>): void => {
              writeQueries(queries, root.bytes(), out);
            });
            return out;
          },
        ),
      );
      const description = pinned(new Buf());
      const all = checked.lowered.all();
      for (const [, text] of all) description.add(text.bytes());
      const buildDiagnostics = loaded.diagnostics.all();
      const rolesBuildDiagnostics = roles.diagnostics.all();
      const checkedBuildDiagnostics = checked.diagnostics.all();
      for (const buildDiagnostic of buildDiagnostics) writeDiagnostic(buildDiagnostic, files, root.bytes(), description);
      for (const rolesBuildDiagnostic of rolesBuildDiagnostics) writeDiagnostic(rolesBuildDiagnostic, files, root.bytes(), description);
      for (const checkedBuildDiagnostic of checkedBuildDiagnostics) {
        writeDiagnostic(checkedBuildDiagnostic, files, root.bytes(), description);
      }
      return description;
    } finally {
      dropDiskWithBuiltinModules(host);
    }
  } finally {
    session.drop();
  }
  unreachable();
}
