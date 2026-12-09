"use on demand";
"use among threads";
import { concat, orderOfBytes, stripPrefixBytes } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, cut, isText, startsWithText } from "../../../../rust/bytes.ts";
import { holdsFor, orderOf } from "../../../../rust/core.ts";
import { ThrownUsize } from "../../../../rust/lists.ts";
import { Records } from "../../../../rust/records.ts";
import { Vec, filled, pinned, searchBy, vecOf } from "../../../../rust/vec.ts";
import { ch, letters, subarray } from "dough";
import { immutableLastIndexOfChar } from "../../../bun-core/string/immutable.ts";
import { cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import { type SemaAtom, export_equals } from "../../atom.ts";
import { SYM_FLAGS_VALUE } from "../../bind/index.ts";
import { DiagnosticClass } from "../../check/aot/diagnostic-class.ts";
import { Effect, FileOrigin, effectOf } from "../../check/aot/diagnostic-effect.ts";
import { DiagnosticSubjectKind } from "../../check/aot/diagnostic-subject.ts";
import type { MessageChain } from "../../check/explain.ts";
import { Requested } from "../../check/index.ts";
import { BuildDiagnostic, type BunTypes, BunTypesKind, type WithoutBunTypes } from "../compile.ts";
import { UncachedDisk, fromNative } from "../host.ts";
import { type Diagnostic, sortAndDeduplicate } from "../index.ts";
import { FileKind, fileInIsInCopiedFactory, fileInIsInJsdoc, fileInIsInKnownEvaluation } from "../../hir.ts";
import { ImportSpecifierKind, equalsImportSpecifier } from "../../import-sites.ts";
import { Category } from "../../messages.ts";
import type { FileId, Files, Sym } from "../../program.ts";
import {
  type CodeAnswer,
  CodeAnswerKind,
  ComputedTargetsKind,
  FileRole,
  filesCompiled,
  filesIsCompiled,
  filesRole,
} from "../../program/code-graph.ts";
import { filesModuleOptions } from "../../program/projects.ts";
import { ReadingWithoutKeeping } from "../../program/retire.ts";
import { isRelative, isSamePath, join } from "../../resolve.ts";
import type { CodeHost } from "../../resolve/code-host.ts";

export function computeOrigins(files: Files, host: CodeHost, projectOrigin: FileOrigin): Vec<FileOrigin> {
  const end = files.modules.length;
  const origins = pinned(new Vec<FileOrigin>());
  origins.reserve(end);
  for (let i = 0; i < end; i++) origins.push(originOf(files, host, i >>> 0, projectOrigin, false));
  const compiledFiles = files.codeGraph.compiledFiles;
  const texts = pinned(new Vec<u32>());
  for (const compiledFile of compiledFiles) {
    if (origins.room[compiledFile] !== FileOrigin.EvaluatedText) continue;
    texts.push(compiledFile);
  }
  if (texts.length === 0) return origins.moved();
  // Text that the program also loads as code counts as code. Files that only text loads are there for its sake.
  const entryPoints = files.codeGraph.entryPoints;
  const entryPoints2 = pinned(new Vec<u32>());
  for (const entryPoint of entryPoints) {
    if (origins.room[entryPoint] === FileOrigin.EvaluatedText) continue;
    entryPoints2.push(entryPoint);
  }
  const isLoadedByProgram = pinned(findFilesLoadedFrom(files, entryPoints2));
  const isLoadedByTexts = pinned(findFilesLoadedFrom(files, texts));
  for (const file of files.codeGraph.compiledFiles) {
    const item = isLoadedByProgram.room[file];
    const isLoadedByText = isLoadedByTexts.room[file];
    let fileOrigin: FileOrigin;
    if (item && isLoadedByText) fileOrigin = originOf(files, host, file, projectOrigin, true);
    else if (!item && isLoadedByText) fileOrigin = FileOrigin.EvaluatedText;
    else continue;
    origins.room[file] = fileOrigin;
  }
  return origins.moved();
}

function findFilesLoadedFrom(files: Files, left: Pinned<Vec<FileId>>): Vec<boolean> {
  const isLoaded = pinned(vecOf(filled(files.modules.length, false)));
  while (left.length > 0) {
    const file = left.pop();
    const old = isLoaded.room[file];
    isLoaded.room[file] = true;
    if (old) continue;
    const compiledModule = filesCompiled(files, file);
    const answers: Lasting<CodeAnswer[]> = compiledModule !== null ? compiledModule.codeAnswers : [];
    for (const answer of answers) {
      if (answer.kind === CodeAnswerKind.File) {
        const target = answer.value;
        left.push(target);
      } else if (answer.kind === CodeAnswerKind.Computed && answer.value.kind === ComputedTargetsKind.Modules) {
        const files = answer.value.files;
        left.add(files);
      }
    }
  }
  return isLoaded.moved();
}

function originOf(files: Files, host: CodeHost, file: FileId, projectOrigin: FileOrigin, isLoadedByProgramAndText: boolean): FileOrigin {
  switch (projectOrigin) {
    case FileOrigin.Runtime:
      return FileOrigin.Runtime;
    default:
      break;
  }
  const name = files.module(file).path.pretty;
  if (!isLoadedByProgramAndText && filesIsCompiled(files, file) && host.isEvaluatedText(name)) return FileOrigin.EvaluatedText;
  const isDependency = files.module(file).isFromExternalLibrary || (projectOrigin as FileOrigin) === FileOrigin.DependencySource;
  const role2 = filesRole(files, file);
  if (role2 === FileRole.TypesOnly) return FileOrigin.Declarations;
  if (role2 === FileRole.Checked && isDependency) return FileOrigin.DependencySource;
  if (role2 === FileRole.Checked && !isDependency && (projectOrigin as FileOrigin) === FileOrigin.TestedSource)
    return FileOrigin.TestedSource;
  if (role2 === FileRole.Checked && !isDependency) return FileOrigin.ProgramSource;
  if (role2 === FileRole.Inferred && isDependency) return FileOrigin.DependencyJavaScript;
  return FileOrigin.ProgramJavaScript;
}

export function canLoseTrust(origin: FileOrigin): boolean {
  return effectOf(origin, DiagnosticClass.EarlyError, Category.Error) === Effect.WithdrawsTrust;
}

export function requestedDiagnostics(origin: FileOrigin, looksForTypeErrors: boolean): Requested {
  if (looksForTypeErrors) {
    const effect = effectOf(origin, DiagnosticClass.Semantic, Category.Error);
    if (effect === Effect.StopsBuild || effect === Effect.Warns) return Requested.All;
  }
  const effect = effectOf(origin, DiagnosticClass.EarlyError, Category.Error);
  if (effect === Effect.StopsBuild || effect === Effect.Warns || effect === Effect.WithdrawsTrust) return Requested.EarlyErrors;
  return Requested.Types;
}

export class ProgramOrigins implements Value {
  constructor(
    readonly files: Files | null,
    public origins: Lasting<FileOrigin[]>,
    readonly projectOrigin: FileOrigin,
    readonly bunTypes: BunTypes,
    readonly hasConfigurationFile: boolean,
  ) {}

  originOf(this: Pinned<ProgramOrigins>, diagnostic: Pinned<Diagnostic>): FileOrigin {
    "use inline";
    const file = diagnostic.file;
    if (file !== null) return this.origins[file];
    if (file === null && this.projectOrigin === FileOrigin.TestedSource) return FileOrigin.NoFile;
    return this.projectOrigin;
  }

  isForLackOfBunTypes(this: Pinned<ProgramOrigins>, origin: FileOrigin, diagnostic: Pinned<Diagnostic>): boolean {
    const bunTypes = this.bunTypes;
    let missing: WithoutBunTypes | null;
    switch (bunTypes.kind) {
      case BunTypesKind.Installed:
        return false;
      case BunTypesKind.InstalledAndNotNamed:
      case BunTypesKind.Brought:
        missing = null;
        break;
      case BunTypesKind.Missing:
        missing = bunTypes.value;
        break;
    }
    const code = diagnostic.code;
    if (origin !== FileOrigin.ProgramSource && (origin as FileOrigin) !== FileOrigin.TestedSource) return false;
    if (missing !== null && hadDeclarationWithBunTypes(missing, diagnostic)) return true;
    if (
      code === UNKNOWN_MODULE_CODES[0] ||
      code === UNKNOWN_MODULE_CODES[1] ||
      code === UNKNOWN_MODULE_CODES[2] ||
      code === UNKNOWN_MODULE_CODES[3]
    ) {
      const subject = diagnostic.subject;
      if (subject.kind === DiagnosticSubjectKind.ModuleSpecifier) {
        const specifier = subject.value;
        return this.isImportThatTheBuildLoads(diagnostic, specifier);
      }
      return false;
    }
    if (
      code === UNKNOWN_MEMBER_CODES[0] ||
      code === UNKNOWN_MEMBER_CODES[1] ||
      code === UNKNOWN_MEMBER_CODES[2] ||
      code === UNKNOWN_MEMBER_CODES[3] ||
      code === UNKNOWN_MEMBER_CODES[4] ||
      code === UNKNOWN_MEMBER_CODES[5]
    ) {
      const subject = diagnostic.subject;
      if (missing !== null && subject.kind === DiagnosticSubjectKind.MemberContainer) {
        const container = subject.value;
        const sym = missing.incompleteContainers[0];
        const sym2 = missing.incompleteContainers[1];
        const sym3 = missing.incompleteContainers[2];
        const sym4 = missing.incompleteContainers[3];
        return (
          (container === null || sym === null ? container === null && sym === null : container.equals(sym)) ||
          (container === null || sym2 === null ? container === null && sym2 === null : container.equals(sym2)) ||
          (container === null || sym3 === null ? container === null && sym3 === null : container.equals(sym3)) ||
          (container === null || sym4 === null ? container === null && sym4 === null : container.equals(sym4)) ||
          this.isDeclaredInPlaceOfBunTypes(container) ||
          this.isDeclaredForBrowsers(container)
        );
      }
      return false;
    }
    if (diagnostic.class_ === DiagnosticClass.Style) return !this.hasConfigurationFile;
    return code === USES_OF_WHAT_HAS_NO_DECLARATION_CODES[0] || code === USES_OF_WHAT_HAS_NO_DECLARATION_CODES[1];
  }

  isAboutNameStoredBesideModuleExports(this: Pinned<ProgramOrigins>, diagnostic: Pinned<Diagnostic>): boolean {
    const files = this.files;
    const subject = diagnostic.subject;
    if (!(files !== null && subject.kind === DiagnosticSubjectKind.MemberContainer)) return false;
    const container = subject.value;
    const name =
      diagnostic.code === 2305
        ? 1 < diagnostic.args.length
          ? diagnostic.args[1]
          : null
        : diagnostic.code === 2339
          ? diagnostic.args.length > 0
            ? diagnostic.args[0]
            : null
          : null;
    const name2 = name !== null ? files.atoms.lookup(name) : null;
    if (name2 === null) return false;
    if (!files.hir(container.file).isJs || !files.module(container.file).isModule()) return false;
    const module = files.fileSymbol(container.file);
    return name2 !== export_equals && files.export(module, export_equals) !== null && files.export(module, name2) !== null;
  }

  isInKnownEvaluation(this: Pinned<ProgramOrigins>, diagnostic: Pinned<Diagnostic>): boolean {
    const files = this.files;
    const file = diagnostic.file;
    if (!(files !== null && file !== null)) return false;
    const hir = files.hir(file);
    return (
      !diagnostic.hasUndefinedRange && (fileInIsInKnownEvaluation(hir, diagnostic.start) || fileInIsInCopiedFactory(hir, diagnostic.start))
    );
  }

  isInJsdocComment(this: Pinned<ProgramOrigins>, diagnostic: Pinned<Diagnostic>): boolean {
    const files = this.files;
    const file = diagnostic.file;
    if (!(files !== null && file !== null)) return false;
    return !diagnostic.hasUndefinedRange && fileInIsInJsdoc(files.hir(file), diagnostic.start);
  }

  isDeclaredInPlaceOfBunTypes(this: Pinned<ProgramOrigins>, container: Sym): boolean {
    const files = this.files;
    return files !== null && files.isOfLastResort(container.file);
  }

  isDeclaredForBrowsers(this: Pinned<ProgramOrigins>, container: Sym): boolean {
    const files = this.files;
    if (files === null) return false;
    const path = files.module(container.file).path.pretty;
    const name = stripPrefixBytes(path, files.options.libDir.bytes());
    return name !== null && (startsWithText(name, "/lib.dom.") || startsWithText(name, "/lib.webworker."));
  }

  isFromOptionTheFileDoesNotHave(this: Pinned<ProgramOrigins>, diagnostic: Pinned<Diagnostic>): boolean {
    const files = this.files;
    const file = diagnostic.file;
    if (!(files !== null && file !== null)) return false;
    const options = filesModuleOptions(files, file);
    return !options.exactOptionalPropertyTypes && isAboutExactOptionalProperty(diagnostic.code, diagnostic.messageChain.all());
  }

  comesOfRunningAScriptAsAModule(this: Pinned<ProgramOrigins>, diagnostic: Pinned<Diagnostic>): boolean {
    const files = this.files;
    const file = diagnostic.file;
    if (!(files !== null && file !== null)) return false;
    const hir = files.hir(file);
    if (!hir.isScriptForProject || diagnostic.hasUndefinedRange) return false;
    if (diagnostic.code === AUGMENTATION_OF_UNKNOWN_MODULE_CODE || diagnostic.code === UMD_GLOBAL_IN_MODULE_CODE) return true;
    const code = diagnostic.code;
    if (code === THIS_IS_UNDEFINED_CODES[0] || code === THIS_IS_UNDEFINED_CODES[1]) {
      const { start: from, end: to } = diagnostic;
      const all = cowDeref_U8s(hir.text);
      return from <= to && to <= all.length && isText(cut(all, from, to), "this");
    }
    if (diagnostic.code === USED_BEFORE_ASSIGNED_CODE) {
      const f = (): SemaAtom | null => {
        if (diagnostic.args.length === 0) return null;
        return files.atoms.lookup(diagnostic.args[0]);
      };
      const atom = f();
      const sym = atom !== null ? files.global(atom, SYM_FLAGS_VALUE) : null;
      return sym !== null && files.hir(sym.file).kind === FileKind.Declaration;
    }
    return false;
  }

  isImportOfFileWrittenSinceTheLoad(this: Pinned<ProgramOrigins>, diagnostic: Pinned<Diagnostic>): boolean {
    const files = this.files;
    const { file, subject: x } = diagnostic;
    if (!(files !== null && file !== null && x.kind === DiagnosticSubjectKind.ModuleSpecifier)) return false;
    const specifier = x.value;
    const filesSpecifier = files.atoms.bytes(specifier);
    const code = diagnostic.code;
    if (
      !(
        code === UNKNOWN_MODULE_CODES[0] ||
        code === UNKNOWN_MODULE_CODES[1] ||
        code === UNKNOWN_MODULE_CODES[2] ||
        code === UNKNOWN_MODULE_CODES[3]
      ) ||
      !isRelative(filesSpecifier)
    )
      return false;
    const importer = files.module(file).path.pretty;
    const folder = cut(importer, 0, immutableLastIndexOfChar(importer, ch("/")) ?? 0);
    const path = pinned(join(folder, filesSpecifier));
    const disk = UncachedDisk.new(importer);
    return ENDINGS_OF_A_RELATIVE_IMPORT.some(x => disk.isFile(concat(path.bytes(), x).bytes()));
  }

  isUnreadableFileThatNoCodeRefersTo(this: Pinned<ProgramOrigins>, diagnostic: Pinned<Diagnostic>): boolean {
    const files = this.files;
    const diagnosticFile = diagnostic.file;
    if (!(files !== null && diagnosticFile === null && diagnostic.code === UNREADABLE_FILE_CODE && diagnostic.args.length > 0))
      return false;
    const path = diagnostic.args[0];
    const file = files.byPath.get(fromNative(path).bytes());
    if (file === null) return false;
    const module = files.module(file);
    const isNamedByConfiguration = files.options.fileSpecs.all().some(([, named]) => {
      return isSamePath(named.bytes(), module.path.pretty, files.isCaseSensitive);
    });
    return !isNamedByConfiguration && !module.isLib && !module.isFromExternalLibrary && !files.isReachedFromCode(file);
  }

  isImportThatTheBuildLoads(this: Pinned<ProgramOrigins>, diagnostic: Pinned<Diagnostic>, specifier: SemaAtom): boolean {
    const files = this.files;
    const file = diagnostic.file;
    if (!(files !== null && file !== null)) return false;
    const compiled = filesCompiled(files, file);
    if (compiled === null) return false;
    const all = compiled.analysis.importSites;
    const codeAnswers = compiled.codeAnswers;
    const count = Math.min(all.length, codeAnswers.length);
    const vec = pinned(new Vec<CodeAnswer>());
    for (let i = 0; i < count; i++) {
      const site = all[i];
      const codeAnswer = codeAnswers[i];
      if (!equalsImportSpecifier(site.specifier, { kind: ImportSpecifierKind.Constant, value: specifier })) continue;
      vec.push(codeAnswer);
    }
    let answers = vec.all();
    if (answers.length === 0) {
      const all = cowDeref_U8s(files.hir(file).text);
      const at = diagnostic.start;
      const first = at < all.length ? all[at] : null;
      const namesModule = first !== null && (first === 34 || first === 39);
      return namesModule && diagnostic.code === UNTYPED_MODULE_CODE;
    }
    let found: boolean = false;
    for (;;) {
      const left = answers;
      if (left.length === 0) break;
      answers = subarray(left, 1);
      const answer = left[0];
      if (!(answer.kind === CodeAnswerKind.Erased || answer.kind === CodeAnswerKind.Computed || answer.kind === CodeAnswerKind.NotFound)) {
        found = true;
        break;
      }
    }
    return found;
  }

  applyEffects(this: Pinned<ProgramOrigins>, diagnostics: Pinned<Records<Diagnostic>>): Records<BuildDiagnostic> {
    return this.applyEffectsToCheck(diagnostics, false);
  }

  /**
   * With `keepsDependencyErrors`, a type error in the source of a dependency is returned with `Effect.WithdrawsTrust`.
   * It passes the filters that an error in the program's own files passes. Nothing is demoted for it.
   */
  applyEffectsToCheck(
    this: Pinned<ProgramOrigins>,
    diagnostics: Pinned<Records<Diagnostic>>,
    keepsDependencyErrors: boolean,
  ): Records<BuildDiagnostic> {
    using reading = pinned(ReadingWithoutKeeping.begin());
    sortAndDeduplicate(diagnostics);
    const all = diagnostics.all();
    const records = pinned(new Records<BuildDiagnostic>());
    for (const item of all) {
      const f = (diagnostic: Pinned<Diagnostic>): Pinned<BuildDiagnostic> | null => {
        if (this.isInKnownEvaluation(diagnostic)) return null;
        const origin = this.originOf(diagnostic);
        if (diagnostic.class_ === DiagnosticClass.EarlyError) diagnostic.category = Category.Error as Category;
        const isForLackOfBunTypes = this.isForLackOfBunTypes(origin, diagnostic);
        const namesMissingTypeLibrary = this.bunTypes.kind !== BunTypesKind.Installed && diagnostic.code === UNKNOWN_TYPE_LIBRARY_CODE;
        const effectByOrigin = effectOf(origin, diagnostic.class_, diagnostic.category);
        const isKeptForDependency =
          keepsDependencyErrors &&
          origin === FileOrigin.DependencySource &&
          effectByOrigin === Effect.WithdrawsTrust &&
          diagnostic.file !== null;
        const effect2 = isKeptForDependency ? Effect.StopsBuild : effectByOrigin;
        let effect: Effect;
        switch (effect2) {
          case Effect.Dropped:
            // The checker gave up, but the program has no error: the body keeps its declared types.
            return null;
          case Effect.StopsBuild:
            if (this.isInJsdocComment(diagnostic)) return null;
            if (this.isFromOptionTheFileDoesNotHave(diagnostic)) return null;
            if (this.isAboutNameStoredBesideModuleExports(diagnostic)) return null;
            if (diagnostic.code === BODY_TOO_LARGE_FOR_FLOW_ANALYSIS_CODE) return null;
            if (this.comesOfRunningAScriptAsAModule(diagnostic)) return null;
            if (this.isImportOfFileWrittenSinceTheLoad(diagnostic)) return null;
            if (diagnostic.code === UNUSED_EXPECT_ERROR_CODE) {
              effect = Effect.Warns;
              break;
            }
            if (this.isUnreadableFileThatNoCodeRefersTo(diagnostic)) {
              effect = Effect.Warns;
              break;
            }
            if (isForLackOfBunTypes) return null;
            if (namesMissingTypeLibrary && (this.bunTypes as BunTypes).kind !== BunTypesKind.InstalledAndNotNamed) {
              effect = Effect.Warns;
              break;
            }
            if (
              diagnostic.file === null &&
              this.projectOrigin === FileOrigin.TestedSource &&
              diagnostic.class_ !== DiagnosticClass.EarlyError
            ) {
              effect = Effect.Warns;
              break;
            }
            effect = effect2;
            break;
          case Effect.Warns:
            if (this.isInJsdocComment(diagnostic)) return null;
            if (this.isFromOptionTheFileDoesNotHave(diagnostic)) return null;
            if (this.isAboutNameStoredBesideModuleExports(diagnostic)) return null;
            if (diagnostic.code === BODY_TOO_LARGE_FOR_FLOW_ANALYSIS_CODE) return null;
            if (this.comesOfRunningAScriptAsAModule(diagnostic)) return null;
            if (this.isImportOfFileWrittenSinceTheLoad(diagnostic)) return null;
            if (origin === FileOrigin.TestedSource && isForLackOfBunTypes) return null;
            effect = effect2;
            break;
          case Effect.WithdrawsTrust:
            if (this.isFromOptionTheFileDoesNotHave(diagnostic)) return null;
            if (this.isAboutNameStoredBesideModuleExports(diagnostic)) return null;
            if (diagnostic.file === null) {
              effect = Effect.InternalError;
              break;
            }
            if (diagnostic.class_ !== DiagnosticClass.EarlyError) return null;
            effect = effect2;
            break;
          default:
            effect = effect2;
            break;
        }
        const effect4 = isKeptForDependency ? Effect.WithdrawsTrust : effect;
        return new BuildDiagnostic(diagnostic.moved(), effect4);
      };
      const buildDiagnostic = f(item);
      if (buildDiagnostic === null) continue;
      records.push(buildDiagnostic);
    }
    return records.moved();
  }
}

const UNKNOWN_MODULE_CODES: [u32, u32, u32, u32] = [2307, 2792, 2882, 7016];

const ENDINGS_OF_A_RELATIVE_IMPORT: Lasting<Bytes[]> = [
  NOTHING,
  letters(".ts"),
  letters(".tsx"),
  letters(".d.ts"),
  letters(".mts"),
  letters(".cts"),
  letters("/index.ts"),
  letters("/index.tsx"),
  letters("/index.d.ts"),
  letters(".json"),
];

const UNTYPED_MODULE_CODE: u32 = 7016;
const AUGMENTATION_OF_UNKNOWN_MODULE_CODE: u32 = 2664;
const UMD_GLOBAL_IN_MODULE_CODE: u32 = 2686;
const THIS_IS_UNDEFINED_CODES: [u32, u32] = [2407, 2532];
const USED_BEFORE_ASSIGNED_CODE: u32 = 2454;
const USES_OF_WHAT_HAS_NO_DECLARATION_CODES: [u32, u32] = [2347, 2709];
const UNKNOWN_TYPE_LIBRARY_CODE: u32 = 2688;
const UNREADABLE_FILE_CODE: u32 = 5083;
const UNUSED_EXPECT_ERROR_CODE: u32 = 2578;
const BODY_TOO_LARGE_FOR_FLOW_ANALYSIS_CODE: u32 = 2563;
const EXACT_OPTIONAL_PROPERTY_CODES: [u32, u32, u32] = [2375, 2379, 2412];
const UNKNOWN_MEMBER_CODES: Lasting<u32[]> = [2305, 2339, 2551, 2614, 2694, 2724];

const UNKNOWN_NAME_CODES: Lasting<u32[]> = [
  0x900, 2311, 2318, 2468, 2503, 2550, 2552, 2580, 2581, 2582, 2583, 2584, 2585, 2591, 2592, 2593, 2662, 2663, 2812, 2833, 2867, 2868, 2874,
  2879, 18004,
];

const DECLARATION_OF_ANOTHER_KIND_CODES: [u32, u32] = [2315, 2749];

/**
 * True if the error says that a name is not found. Which of these codes it has depends on what else is in scope to suggest
 * ("Did you mean ..") or to advise ("install the types for ..").
 */
export function saysThatNameIsNotFound(code: u32): boolean {
  "use inline";
  // 2550 and 2812 are about a member. 2693 and 2708: the name is only a type or a namespace, not a value.
  return code === 2693 || code === 2708 || (!(code === 2550 || code === 2812) && UNKNOWN_NAME_CODES.includes(code));
}

function isAboutExactOptionalProperty(code: u32, chain: Lasting<MessageChain[]>): boolean {
  "use inline";
  return (
    code === EXACT_OPTIONAL_PROPERTY_CODES[0] ||
    code === EXACT_OPTIONAL_PROPERTY_CODES[1] ||
    code === EXACT_OPTIONAL_PROPERTY_CODES[2] ||
    chain.some(x => isAboutExactOptionalProperty(x.code, x.messageChain.all()))
  );
}

function hadDeclarationWithBunTypes(missing: WithoutBunTypes, diagnostic: Pinned<Diagnostic>): boolean {
  const errors = missing.errorsWithBunTypes;
  if (errors === null) return false;
  const code = diagnostic.code;
  const holds =
    UNKNOWN_NAME_CODES.includes(code) ||
    holdsFor(
      diagnostic.code,
      code =>
        code === UNKNOWN_MEMBER_CODES[0] ||
        code === UNKNOWN_MEMBER_CODES[1] ||
        code === UNKNOWN_MEMBER_CODES[2] ||
        code === UNKNOWN_MEMBER_CODES[3] ||
        code === UNKNOWN_MEMBER_CODES[4] ||
        code === UNKNOWN_MEMBER_CODES[5],
    );
  const lacksDeclaration =
    holds || diagnostic.code === DECLARATION_OF_ANOTHER_KIND_CODES[0] || diagnostic.code === DECLARATION_OF_ANOTHER_KIND_CODES[1];
  const place = diagnostic.start;
  return (
    lacksDeclaration &&
    diagnostic.file !== null &&
    searchBy(errors.all(), ([path, start]) => {
      return orderOfBytes(path.bytes(), diagnostic.path.bytes()) || orderOf(start, place);
    }) instanceof ThrownUsize
  );
}
