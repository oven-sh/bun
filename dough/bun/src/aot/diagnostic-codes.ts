"use on demand";
"use among threads";
import { Buf } from "../../rust/buf.ts";
import type { Bytes } from "../../rust/bytes.ts";
import { pinned } from "../../rust/vec.ts";
import type { Severity } from "./diagnostics/shared.ts";
import { format, format_VecU8 } from "../sema/messages.ts";

const NUMBER_TABLE: Inline<Lasting<u32[]>, 81> = [
  100050, 100051, 100053, 100054, 100055, 100060, 100061, 100076, 100078, 100079, 100080, 100081, 100082, 100084, 100085, 100091, 100092,
  100093, 100090, 100086, 100089, 100094, 100095, 100096, 100097, 100099, 100073, 100088, 100098, 100087, 100100, 100101, 100102, 100103,
  100104, 100105, 100106, 100112, 100108, 100110, 100111, 100113, 100114, 100150, 100151, 100152, 100153, 100154, 100155, 100156, 100157,
  100158, 100159, 100160, 100161, 100162, 100163, 100164, 100179, 100166, 100167, 100168, 100169, 100172, 100173, 100174, 100175, 100176,
  100178, 100177, 100165, 100200, 100201, 100202, 100301, 100302, 100305, 100307, 100308, 100501, 100515,
];

const SEVERITY_TABLE: Inline<Lasting<Severity[]>, 81> = [
  0 as Severity,
  0 as Severity,
  0 as Severity,
  0 as Severity,
  0 as Severity,
  0 as Severity,
  0 as Severity,
  1 as Severity,
  1 as Severity,
  1 as Severity,
  1 as Severity,
  1 as Severity,
  1 as Severity,
  1 as Severity,
  0 as Severity,
  1 as Severity,
  1 as Severity,
  1 as Severity,
  0 as Severity,
  1 as Severity,
  1 as Severity,
  1 as Severity,
  1 as Severity,
  1 as Severity,
  1 as Severity,
  1 as Severity,
  1 as Severity,
  2 as Severity,
  1 as Severity,
  1 as Severity,
  0 as Severity,
  0 as Severity,
  0 as Severity,
  0 as Severity,
  0 as Severity,
  0 as Severity,
  0 as Severity,
  2 as Severity,
  2 as Severity,
  2 as Severity,
  2 as Severity,
  0 as Severity,
  0 as Severity,
  0 as Severity,
  0 as Severity,
  0 as Severity,
  0 as Severity,
  0 as Severity,
  0 as Severity,
  0 as Severity,
  0 as Severity,
  0 as Severity,
  0 as Severity,
  0 as Severity,
  0 as Severity,
  0 as Severity,
  0 as Severity,
  0 as Severity,
  1 as Severity,
  2 as Severity,
  2 as Severity,
  2 as Severity,
  1 as Severity,
  1 as Severity,
  1 as Severity,
  1 as Severity,
  1 as Severity,
  2 as Severity,
  2 as Severity,
  1 as Severity,
  1 as Severity,
  0 as Severity,
  0 as Severity,
  0 as Severity,
  0 as Severity,
  1 as Severity,
  0 as Severity,
  0 as Severity,
  1 as Severity,
  0 as Severity,
  0 as Severity,
];

export const enum CodesCode {
  UnsupportedOption,
  MacroArgumentNotConstant,
  MacrosDisabled,
  EmbeddedFileNameCollision,
  ProgramTooLarge,
  FileNestedTooDeeply,
  OutputNotWritten,
  ShadowRealmIsAbsent,
  ModulesLoadAgainUncompiled,
  EveryFileMayLoadAgain,
  LoaderFunctionNotAsked,
  WorkerFileNotCompiled,
  WorkerStartedFromUnknownValue,
  WorkerTextNotCompiled,
  FolderNamedAsParentIsSpelled,
  DeletionFromModuleCacheDoesNothing,
  EntryStoredInModuleCacheIsNotAsked,
  ModuleCacheIsHandedOn,
  FunctionSourceReparseMismatch,
  WorkerFilesGoByOnePath,
  FilesLeftOutByPattern,
  ModuleMayBeNamedAtRunTime,
  FoldersOfResolveAreNotRead,
  MadeRequireGoesOutOfSight,
  SearchGoesOnAboveListedFolder,
  ResolvedFileNotEmbedded,
  IgnoreCommentSilencesNothing,
  DataFilesFoundByPattern,
  UnembeddedFileRead,
  EmbeddedFileUnreachable,
  FeatureArgumentCount,
  FeatureArgumentNotString,
  FeatureFlagNotAscii,
  FeatureOutsideCondition,
  FeatureImportedTwice,
  UnknownBundleExport,
  ImportStatementInCommonJs,
  CommonJsBecauseModule,
  CommonJsBecauseExports,
  CommonJsBecauseWith,
  TryRequireInstead,
  MacroInExportStar,
  MacroInExportFrom,
  ModuleNotFound,
  PackageNotFound,
  BuiltinModuleNotFound,
  PackagePathNotExported,
  PackageImportNotDefined,
  InvalidModuleSpecifier,
  InvalidPackageTarget,
  InvalidPackageConfiguration,
  UnsupportedDirectoryImport,
  QueryStringInSpecifier,
  EntryPointNotFound,
  EntryPointIsBuiltinModule,
  EntryPointIsExternal,
  FileIsNotAProgram,
  DataFileIsRefused,
  FilesTakenByType,
  FileEmbeddedImplicitly,
  WorkerFileFoundByName,
  WorkerFilesFoundByName,
  WorkerFileIsRefused,
  NamedPathNotEmbedded,
  PathNeededOnDisk,
  SearchMissesPackageJson,
  FolderListedInPart,
  NamedFilesEmbedded,
  TextOfCodeEmbedded,
  RequiredTypeIsNotRead,
  FileBehindAssetSymlink,
  ExportNotFound,
  AmbiguousExport,
  ProgramLimitExceeded,
  NestedTooDeeply,
  FunctionIntrospection,
  InvalidRuntimeSource,
  InvalidRegExp,
  DependencyHasTypeErrors,
  LibraryFileHasTopLevelCode,
  InvalidRegExpFlags,
}

export function codeNumber(self: CodesCode): u32 {
  return NUMBER_TABLE[self];
}

export function codeSeverity(self: CodesCode): Severity {
  return SEVERITY_TABLE[self];
}

function codeTemplate(self: CodesCode): string {
  switch (self) {
    case CodesCode.UnsupportedOption:
      return "--aot does not support {0}";
    case CodesCode.MacroArgumentNotConstant:
      return "This macro argument isn't known at build time";
    case CodesCode.MacrosDisabled:
      return "Macros are disabled";
    case CodesCode.EmbeddedFileNameCollision:
      return 'Two files with different contents would be embedded as "{0}": "{1}" and "{2}"';
    case CodesCode.ProgramTooLarge:
      return "The program is too large to compile: its IR is {0} bytes, and the limit is 4 GB";
    case CodesCode.FileNestedTooDeeply:
      return 'The code in "{0}" is nested too deeply to be compiled';
    case CodesCode.OutputNotWritten:
      return 'Cannot write "{0}": {1}';
    case CodesCode.ShadowRealmIsAbsent:
      return "ShadowRealm is not available in a compiled program, so this throws a ReferenceError if it runs";
    case CodesCode.ModulesLoadAgainUncompiled:
      return "Modules that load again after resetModules() run from source, not as compiled code. The tests still pass, but from then on they don't test the compiled code";
    case CodesCode.EveryFileMayLoadAgain:
      return "{0}. After that, any file in this test run may load again, so the whole run is compiled to allow that, unlike an executable. The tests still pass, but they don't test the code that ships";
    case CodesCode.LoaderFunctionNotAsked:
      return "A compiled program calls {0} only for paths that are computed at run time. Every import, and every require() of a constant path, is resolved at build time without calling it. If the program depends on this hook, build it with --no-aot";
    case CodesCode.WorkerFileNotCompiled:
      return 'This Worker may start from a file that isn\'t compiled into the executable, and then it fails to load: {0}. Add the file as an entry point, or write its path as new URL("./file", import.meta.url)';
    case CodesCode.WorkerStartedFromUnknownValue:
      return "The build can't tell which file this Worker starts from. If that file isn't an entry point, the Worker fails to load{0}";
    case CodesCode.WorkerTextNotCompiled:
      return 'This Worker may start from code in a text: a data: or blob: URL, or the text of a Worker with eval: true. That code isn\'t compiled, so it runs in the interpreter. To compile it, move it to a file and write the path as new URL("./file", import.meta.url)';
    case CodesCode.FolderNamedAsParentIsSpelled:
      return 'Two files would have the path "{0}" in the executable: "{1}" and "{2}". In the executable, a folder above the entry point\'s folder is named "_.._", so no other folder at that level can have that name';
    case CodesCode.DeletionFromModuleCacheDoesNothing:
      return "A compiled module that has run doesn't run again. Deleting it from require.cache does nothing in an executable, and the next require() returns the same exports";
    case CodesCode.EntryStoredInModuleCacheIsNotAsked:
      return "require.cache doesn't list compiled modules. In an executable, require() ignores an entry stored under a compiled module's path: it runs the compiled file and returns that file's exports";
    case CodesCode.ModuleCacheIsHandedOn:
      return "require.cache is passed here to code that the build can't analyze. In an executable, require.cache doesn't list compiled modules: deleting or adding an entry changes nothing, and require() returns the same exports";
    case CodesCode.FunctionSourceReparseMismatch:
      return "Internal compiler error: the source text kept for a function doesn't parse back to the same syntax tree: {0}. This is a bug in Bun";
    case CodesCode.WorkerFilesGoByOnePath:
      return 'Two files end up at the same path "{0}" in the executable: "{1}" and "{2}". A ".." above the executable\'s root is dropped, so the two can\'t be told apart, and a Worker that starts from either fails to load. Pass both files to the build as entry points';
    case CodesCode.FilesLeftOutByPattern:
      return "The executable doesn't embed {0}, which this path may name. {1}";
    case CodesCode.ModuleMayBeNamedAtRunTime:
      return "This call may load a module, and the build can't work out its name. If it names code that isn't in the executable, the call throws at run time. Import the module by its name to keep it, or build with --aot-allow-code-from-disk";
    case CodesCode.FoldersOfResolveAreNotRead:
      return "The build can't work out which folders this call searches, so the modules in them may not be in the executable. At run time, the call may then find a module of the same name in a parent folder, or none. Write the list of folders in the call itself, each as a path built from __dirname or import.meta.dirname";
    case CodesCode.MadeRequireGoesOutOfSight:
      return "The build can't follow every call of the require() function created here. If a call names code that isn't in the executable, or names a compiled file by a path that the build doesn't know, it throws at run time. Create it for the file's own path or URL, keep it in a const and call it by that name, pass the file to bun compile as another entry point, or build with --aot-allow-code-from-disk to load code that isn't in the executable";
    case CodesCode.SearchGoesOnAboveListedFolder:
      return "One of the folders that this call searches doesn't exist or doesn't contain the module, so the search continues in its parent folders and finds {0}. In an executable the search doesn't continue above a listed folder, so the call may find another module of the same name, or none. List the folder that contains the module";
    case CodesCode.ResolvedFileNotEmbedded:
      return "This path names {0}, which isn't in the executable, so the call throws at run time. Pass the file to bun compile as another entry point";
    case CodesCode.IgnoreCommentSilencesNothing:
      return "This ignore comment has no effect: {0}";
    case CodesCode.DataFilesFoundByPattern:
      return "This path isn't a constant, so the executable embeds every file that it may name. These files aren't code: {0}";
    case CodesCode.UnembeddedFileRead:
      return 'This reads "{0}", but the executable has no file at that path. Embed it with --asset {0}';
    case CodesCode.EmbeddedFileUnreachable:
      return "This reads \"{0}\", which is in the executable, but this path doesn't reach it: a path built from import.meta, or from __dirname with --obfuscate, can go up at most one folder above the executable's root. Pass a higher --root";
    case CodesCode.FeatureArgumentCount:
      return "feature() requires exactly one string argument";
    case CodesCode.FeatureArgumentNotString:
      return "feature() argument must be a string literal";
    case CodesCode.FeatureFlagNotAscii:
      return "feature() flag name must be an ASCII string";
    case CodesCode.FeatureOutsideCondition:
      return 'feature() from "bun:bundle" can only be used directly in an if statement or ternary condition';
    case CodesCode.FeatureImportedTwice:
      return '`feature` from "bun:bundle" may only be imported once';
    case CodesCode.UnknownBundleExport:
      return '"bun:bundle" has no export named "{0}"';
    case CodesCode.ImportStatementInCommonJs:
      return "Cannot use import statement with CommonJS-only features";
    case CodesCode.CommonJsBecauseModule:
    case CodesCode.CommonJsBecauseExports:
      return "This file is CommonJS because '{0}' was used";
    case CodesCode.CommonJsBecauseWith:
      return 'This file is CommonJS because a "with" statement is used';
    case CodesCode.TryRequireInstead:
      return "Try require({0}) instead";
    case CodesCode.MacroInExportStar:
      return 'An "export * from" statement cannot import a macro';
    case CodesCode.MacroInExportFrom:
      return 'An "export {...} from" statement cannot import a macro';
    case CodesCode.ModuleNotFound:
      return 'Could not resolve: "{0}"';
    case CodesCode.PackageNotFound:
      return 'Could not resolve: "{0}". Maybe you need to "bun install"?';
    case CodesCode.BuiltinModuleNotFound:
      return "No such built-in module: {0}";
    case CodesCode.PackagePathNotExported:
      return 'The path "{0}" is not exported by its package';
    case CodesCode.PackageImportNotDefined:
      return 'The import "{0}" is not defined in the "imports" of the enclosing package.json';
    case CodesCode.InvalidModuleSpecifier:
      return '"{0}" is not a valid module specifier';
    case CodesCode.InvalidPackageTarget:
      return 'The package target for "{0}" is not valid';
    case CodesCode.InvalidPackageConfiguration:
      return 'The package.json that "{0}" resolves through is not valid';
    case CodesCode.UnsupportedDirectoryImport:
      return '"{0}" is a directory, which cannot be imported';
    case CodesCode.QueryStringInSpecifier:
      return 'bun compile can\'t load "{0}": a query string is only supported on an import of code, not in require(), on a data file, or as ?raw or ?url. Remove the query. With bun run --aot, --aot-allow-code-from-disk loads it the way bun run does';
    case CodesCode.EntryPointNotFound:
      return 'Entry point "{0}" was not found';
    case CodesCode.EntryPointIsBuiltinModule:
      return 'Cannot use "{0}" as an entry point: it resolves to a builtin module';
    case CodesCode.EntryPointIsExternal:
      return 'The entry point "{0}" cannot be marked as external';
    case CodesCode.FileIsNotAProgram:
      return '"{0}" was loaded as JavaScript because no loader is set for its file type, but it isn\'t valid JavaScript: {1}';
    case CodesCode.DataFileIsRefused:
      return '"{0}" could not be parsed as {1}: {2}';
    case CodesCode.FilesTakenByType:
      return 'The executable embeds {0} for this path. The path names no folder, and `type: "{1}"` accepts files of any kind: {2}. Include the folder or the extension in the path to embed fewer files';
    case CodesCode.FileEmbeddedImplicitly:
      return 'The executable embeds "{0}" because this reads it';
    case CodesCode.WorkerFileFoundByName:
      return 'The executable includes "{0}", which is named here, because a Worker may start from it';
    case CodesCode.WorkerFilesFoundByName:
      return "The build can't tell which file each Worker starts from, so the executable includes these files that the program names: {0}";
    case CodesCode.WorkerFileIsRefused:
      return '"{0}" is compiled only because a Worker may start from it, and it can\'t be compiled: {1}. A Worker that loads it fails';
    case CodesCode.NamedPathNotEmbedded:
      return 'This passes "{0}" on to other code, but once the executable is moved, there is nothing at that path. Embed it with --asset {0}, or ship it next to the executable and find it through process.execPath';
    case CodesCode.PathNeededOnDisk:
      return 'This looks for "{0}" on disk, and once the executable is moved, there is nothing there. Ship it next to the executable and find it through process.execPath';
    case CodesCode.SearchMissesPackageJson:
      return 'This passes "{0}" on to other code, and the executable doesn\'t contain the nearest package.json above that path. Once the executable is moved, a search from there finds a different package.json, or none';
    case CodesCode.FolderListedInPart:
      return 'This passes "{0}" on to code that may list its contents, but the executable contains only some of its files. Once the executable is moved, the listing is shorter. Embed the folder with --asset {0}';
    case CodesCode.NamedFilesEmbedded:
      return "The executable embeds the files that this path refers to: {0}";
    case CodesCode.TextOfCodeEmbedded:
      return 'The executable embeds the text of "{0}" ({1} bytes) because this reads it';
    case CodesCode.RequiredTypeIsNotRead:
      return 'The build can\'t work out the type that these options specify, so this require() loads the file according to its extension. Write the type as a literal, as in require("./a.json", { type: "file" })';
    case CodesCode.FileBehindAssetSymlink:
      return 'This reads "{0}", but the executable has no file at that path: --asset doesn\'t follow symlinks inside a folder. Embed it with --asset {1}';
    case CodesCode.ExportNotFound:
      return 'No matching export in "{0}" for import "{1}"';
    case CodesCode.AmbiguousExport:
      return 'Ambiguous import "{0}" has multiple matching exports';
    case CodesCode.ProgramLimitExceeded:
      return "The program is too large to compile: {0} is limited to {1}, and it needs {2}";
    case CodesCode.NestedTooDeeply:
      return "This code is nested more than {0} levels deep.";
    case CodesCode.FunctionIntrospection:
      return "'{0}' is always null on a compiled function.";
    case CodesCode.InvalidRuntimeSource:
      return "Internal compiler error: Bun's built-in source code could not be compiled: {0}. This is a bug in Bun";
    case CodesCode.InvalidRegExp:
      return "{0}";
    case CodesCode.DependencyHasTypeErrors:
      return 'The package "{0}" has {1} in its compiled TypeScript. They don\'t stop your build. To list them, run bun check --aot --all';
    case CodesCode.LibraryFileHasTopLevelCode:
      return "A library file can only declare functions and types";
    default:
      return 'Invalid flags "{0}" in regular expression';
  }
}

export function codeMessage(self: CodesCode, arguments_: Lasting<Bytes[]>): Buf {
  "use inline";
  const out = pinned(new Buf());
  format(out, codeTemplate(self), arguments_);
  return out.moved();
}

export function codeMessage_VecU8(self: CodesCode, arguments_: Lasting<Pinned<Buf>[]>): Buf {
  "use inline";
  const out = pinned(new Buf());
  format_VecU8(out, codeTemplate(self), arguments_);
  return out.moved();
}
