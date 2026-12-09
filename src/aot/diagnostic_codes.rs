use crate::diagnostics::Severity;

macro_rules! diagnostic_codes {
    ($( $section:ident $first:literal ..= $last:literal { $( $name:ident = $number:literal, $severity:ident, $template:literal; )* } )*) => {
        #[derive(Copy, Clone, PartialEq, Eq, Hash, Debug)]
        pub enum Code { $($( $name, )*)* }

        impl Code {
            pub const ALL: &'static [Code] = &[$($( Code::$name, )*)*];

            pub fn number(self) -> u32 {
                match self { $($( Code::$name => $number, )*)* }
            }

            pub fn severity(self) -> Severity {
                match self { $($( Code::$name => Severity::$severity, )*)* }
            }

            pub fn template(self) -> &'static str {
                match self { $($( Code::$name => $template, )*)* }
            }

            #[cfg(test)]
            fn section_range(self) -> (u32, u32) {
                match self { $($( Code::$name => ($first, $last), )*)* }
            }
        }
    };
}

diagnostic_codes! {
    Build 100050..=100099 {
        UnsupportedOption = 100050, Error, "--aot does not support {0}";
        MacroArgumentNotConstant = 100051, Error, "This macro argument isn't known at build time";
        MacrosDisabled = 100053, Error, "Macros are disabled";
        EmbeddedFileNameCollision = 100054, Error, "Two files with different contents would be embedded as \"{0}\": \"{1}\" and \"{2}\"";
        ProgramTooLarge = 100055, Error, "The program is too large to compile: its IR is {0} bytes, and the limit is 4 GB";
        FileNestedTooDeeply = 100060, Error, "The code in \"{0}\" is nested too deeply to be compiled";
        OutputNotWritten = 100061, Error, "Cannot write \"{0}\": {1}";
        ShadowRealmIsAbsent = 100076, Warning, "ShadowRealm is not available in a compiled program, so this throws a ReferenceError if it runs";
        ModulesLoadAgainUncompiled = 100078, Warning, "Modules that load again after resetModules() run from source, not as compiled code. The tests still pass, but from then on they don't test the compiled code";
        EveryFileMayLoadAgain = 100079, Warning, "{0}. After that, any file in this test run may load again, so the whole run is compiled to allow that, unlike an executable. The tests still pass, but they don't test the code that ships";
        LoaderFunctionNotAsked = 100080, Warning, "A compiled program calls {0} only for paths that are computed at run time. Every import, and every require() of a constant path, is resolved at build time without calling it. If the program depends on this hook, build it with --no-aot";
        WorkerFileNotCompiled = 100081, Warning, "This Worker may start from a file that isn't compiled into the executable, and then it fails to load: {0}. Add the file as an entry point, or write its path as new URL(\"./file\", import.meta.url)";
        WorkerStartedFromUnknownValue = 100082, Warning, "The build can't tell which file this Worker starts from. If that file isn't an entry point, the Worker fails to load{0}";
        WorkerTextNotCompiled = 100084, Warning, "This Worker may start from code in a text: a data: or blob: URL, or the text of a Worker with eval: true. That code isn't compiled, so it runs in the interpreter. To compile it, move it to a file and write the path as new URL(\"./file\", import.meta.url)";
        FolderNamedAsParentIsSpelled = 100085, Error, "Two files would have the path \"{0}\" in the executable: \"{1}\" and \"{2}\". In the executable, a folder above the entry point's folder is named \"_.._\", so no other folder at that level can have that name";
        DeletionFromModuleCacheDoesNothing = 100091, Warning, "A compiled module that has run doesn't run again. Deleting it from require.cache does nothing in an executable, and the next require() returns the same exports";
        EntryStoredInModuleCacheIsNotAsked = 100092, Warning, "require.cache doesn't list compiled modules. In an executable, require() ignores an entry stored under a compiled module's path: it runs the compiled file and returns that file's exports";
        ModuleCacheIsHandedOn = 100093, Warning, "require.cache is passed here to code that the build can't analyze. In an executable, require.cache doesn't list compiled modules: deleting or adding an entry changes nothing, and require() returns the same exports";
        FunctionSourceReparseMismatch = 100090, Error, "Internal compiler error: the source text kept for a function doesn't parse back to the same syntax tree: {0}. This is a bug in Bun";
        WorkerFilesGoByOnePath = 100086, Warning, "Two files end up at the same path \"{0}\" in the executable: \"{1}\" and \"{2}\". A \"..\" above the executable's root is dropped, so the two can't be told apart, and a Worker that starts from either fails to load. Pass both files to the build as entry points";
        FilesLeftOutByPattern = 100089, Warning, "The executable doesn't embed {0}, which this path may name. {1}";
        ModuleMayBeNamedAtRunTime = 100094, Warning, "This call may load a module, and the build can't work out its name. If it names code that isn't in the executable, the call throws at run time. Import the module by its name to keep it, or build with --aot-allow-code-from-disk";
        FoldersOfResolveAreNotRead = 100095, Warning, "The build can't work out which folders this call searches, so the modules in them may not be in the executable. At run time, the call may then find a module of the same name in a parent folder, or none. Write the list of folders in the call itself, each as a path built from __dirname or import.meta.dirname";
        MadeRequireGoesOutOfSight = 100096, Warning, "The build can't follow every call of the require() function created here. If a call names code that isn't in the executable, or names a compiled file by a path that the build doesn't know, it throws at run time. Create it for the file's own path or URL, keep it in a const and call it by that name, pass the file to bun compile as another entry point, or build with --aot-allow-code-from-disk to load code that isn't in the executable";
        SearchGoesOnAboveListedFolder = 100097, Warning, "One of the folders that this call searches doesn't exist or doesn't contain the module, so the search continues in its parent folders and finds {0}. In an executable the search doesn't continue above a listed folder, so the call may find another module of the same name, or none. List the folder that contains the module";
        ResolvedFileNotEmbedded = 100099, Warning, "This path names {0}, which isn't in the executable, so the call throws at run time. Pass the file to bun compile as another entry point";
        IgnoreCommentSilencesNothing = 100073, Warning, "This ignore comment has no effect: {0}";
        DataFilesFoundByPattern = 100088, Note, "This path isn't a constant, so the executable embeds every file that it may name. These files aren't code: {0}";
        UnembeddedFileRead = 100098, Warning, "This reads \"{0}\", but the executable has no file at that path. Embed it with --asset {0}";
        EmbeddedFileUnreachable = 100087, Warning, "This reads \"{0}\", which is in the executable, but this path doesn't reach it: a path built from import.meta, or from __dirname with --obfuscate, can go up at most one folder above the executable's root. Pass a higher --root";


    }
    Fold 100100..=100149 {
        FeatureArgumentCount = 100100, Error, "feature() requires exactly one string argument";
        FeatureArgumentNotString = 100101, Error, "feature() argument must be a string literal";
        FeatureFlagNotAscii = 100102, Error, "feature() flag name must be an ASCII string";
        FeatureOutsideCondition = 100103, Error, "feature() from \"bun:bundle\" can only be used directly in an if statement or ternary condition";
        FeatureImportedTwice = 100104, Error, "`feature` from \"bun:bundle\" may only be imported once";
        UnknownBundleExport = 100105, Error, "\"bun:bundle\" has no export named \"{0}\"";
        ImportStatementInCommonJs = 100106, Error, "Cannot use import statement with CommonJS-only features";
        CommonJsBecauseModule = 100112, Note, "This file is CommonJS because '{0}' was used";
        CommonJsBecauseExports = 100108, Note, "This file is CommonJS because '{0}' was used";
        CommonJsBecauseWith = 100110, Note, "This file is CommonJS because a \"with\" statement is used";
        TryRequireInstead = 100111, Note, "Try require({0}) instead";
        MacroInExportStar = 100113, Error, "An \"export * from\" statement cannot import a macro";
        MacroInExportFrom = 100114, Error, "An \"export {...} from\" statement cannot import a macro";
    }
    Resolve 100150..=100199 {
        ModuleNotFound = 100150, Error, "Could not resolve: \"{0}\"";
        PackageNotFound = 100151, Error, "Could not resolve: \"{0}\". Maybe you need to \"bun install\"?";
        BuiltinModuleNotFound = 100152, Error, "No such built-in module: {0}";
        PackagePathNotExported = 100153, Error, "The path \"{0}\" is not exported by its package";
        PackageImportNotDefined = 100154, Error, "The import \"{0}\" is not defined in the \"imports\" of the enclosing package.json";
        InvalidModuleSpecifier = 100155, Error, "\"{0}\" is not a valid module specifier";
        InvalidPackageTarget = 100156, Error, "The package target for \"{0}\" is not valid";
        InvalidPackageConfiguration = 100157, Error, "The package.json that \"{0}\" resolves through is not valid";
        UnsupportedDirectoryImport = 100158, Error, "\"{0}\" is a directory, which cannot be imported";
        QueryStringInSpecifier = 100159, Error, "bun compile can't load \"{0}\": a query string is only supported on an import of code, not in require(), on a data file, or as ?raw or ?url. Remove the query. With bun run --aot, --aot-allow-code-from-disk loads it the way bun run does";
        EntryPointNotFound = 100160, Error, "Entry point \"{0}\" was not found";
        EntryPointIsBuiltinModule = 100161, Error, "Cannot use \"{0}\" as an entry point: it resolves to a builtin module";
        EntryPointIsExternal = 100162, Error, "The entry point \"{0}\" cannot be marked as external";
        FileIsNotAProgram = 100163, Error, "\"{0}\" was loaded as JavaScript because no loader is set for its file type, but it isn't valid JavaScript: {1}";
        DataFileIsRefused = 100164, Error, "\"{0}\" could not be parsed as {1}: {2}";
        FilesTakenByType = 100179, Warning, "The executable embeds {0} for this path. The path names no folder, and `type: \"{1}\"` accepts files of any kind: {2}. Include the folder or the extension in the path to embed fewer files";
        FileEmbeddedImplicitly = 100166, Note, "The executable embeds \"{0}\" because this reads it";
        WorkerFileFoundByName = 100167, Note, "The executable includes \"{0}\", which is named here, because a Worker may start from it";
        WorkerFilesFoundByName = 100168, Note, "The build can't tell which file each Worker starts from, so the executable includes these files that the program names: {0}";
        WorkerFileIsRefused = 100169, Warning, "\"{0}\" is compiled only because a Worker may start from it, and it can't be compiled: {1}. A Worker that loads it fails";
        NamedPathNotEmbedded = 100172, Warning, "This passes \"{0}\" on to other code, but once the executable is moved, there is nothing at that path. Embed it with --asset {0}, or ship it next to the executable and find it through process.execPath";
        PathNeededOnDisk = 100173, Warning, "This looks for \"{0}\" on disk, and once the executable is moved, there is nothing there. Ship it next to the executable and find it through process.execPath";
        SearchMissesPackageJson = 100174, Warning, "This passes \"{0}\" on to other code, and the executable doesn't contain the nearest package.json above that path. Once the executable is moved, a search from there finds a different package.json, or none";
        FolderListedInPart = 100175, Warning, "This passes \"{0}\" on to code that may list its contents, but the executable contains only some of its files. Once the executable is moved, the listing is shorter. Embed the folder with --asset {0}";
        NamedFilesEmbedded = 100176, Note, "The executable embeds the files that this path refers to: {0}";
        TextOfCodeEmbedded = 100178, Note, "The executable embeds the text of \"{0}\" ({1} bytes) because this reads it";
        RequiredTypeIsNotRead = 100177, Warning, "The build can't work out the type that these options specify, so this require() loads the file according to its extension. Write the type as a literal, as in require(\"./a.json\", { type: \"file\" })";
        FileBehindAssetSymlink = 100165, Warning, "This reads \"{0}\", but the executable has no file at that path: --asset doesn't follow symlinks inside a folder. Embed it with --asset {1}";
    }
    Link 100200..=100299 {
        ExportNotFound = 100200, Error, "No matching export in \"{0}\" for import \"{1}\"";
        AmbiguousExport = 100201, Error, "Ambiguous import \"{0}\" has multiple matching exports";
        ProgramLimitExceeded = 100202, Error, "The program is too large to compile: {0} is limited to {1}, and it needs {2}";
    }
    Lower 100300..=100699 {
        NestedTooDeeply = 100301, Error, "This code is nested more than {0} levels deep.";
        FunctionIntrospection = 100302, Warning, "'{0}' is always null on a compiled function.";
        InvalidRuntimeSource = 100305, Error, "Internal compiler error: Bun's built-in source code could not be compiled: {0}. This is a bug in Bun";
        InvalidRegExp = 100307, Error, "{0}";
        DependencyHasTypeErrors = 100308, Warning, "The package \"{0}\" has {1} in its compiled TypeScript. They don't stop your build. To list them, run bun check --aot --all";
        ObjectIsNotExact = 100310, Error, "This object wasn't created as the Exact type '{0}'. Give its literal that type, or copy its properties into a new literal here";
        UndeclaredPropertyOfExact = 100311, Error, "This object has a property '{0}' that its Exact type doesn't declare";
        InvalidExactObject = 100312, Error, "An Exact object can't have {0}";
        InvalidValueType = 100313, Error, "The Value type of '{0}' can't be stored inside an object: {1}";
        ValueNotWrittenOut = 100314, Error, "'{0}' is a Value, so it has to be stored as a literal with its parts in the declared order: {1}. An object of numbers and booleans can also start with a spread of something that is declared with its Value type";
        ValueUsedAsObject = 100315, Error, "'{0}' is a Value, which is stored inside its holder, but this needs it as an object. Read its numbers and booleans one by one or by destructuring in a declaration, or assign it in a statement of its own";
        ValueMayBeReplaced = 100316, Error, "This could replace the Value '{0}'. Move it in front of '{0}'";
        LibraryFileHasTopLevelCode = 100501, Error, "A library file can only declare functions and types";
        InvalidRegExpFlags = 100515, Error, "Invalid flags \"{0}\" in regular expression";
    }
    Builtins 100700..=100749 {}
}

#[cfg(test)]
pub const RETIRED_NUMBERS: &[u32] = &[
    100009, 100010, 100013, 100015, 100017, 100021, 100033, 100034, 100052, 100056, 100059, 100062,
    100063, 100065, 100067, 100068, 100069, 100070, 100071, 100072, 100074, 100075, 100077, 100109,
    100120, 100300, 100303, 100304, 100306, 100500, 100502, 100510, 100511, 100513, 100519,
];

impl Code {
    pub fn message(self, arguments: &[impl AsRef<[u8]>]) -> Vec<u8> {
        let mut out = Vec::new();
        bun_sema::messages::format(&mut out, self.template(), arguments);
        out
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ir::generated::UserDiagnosticKind;
    use bstr::BStr;
    use bun_core::strings;
    use bun_sema_standalone as _;
    use std::collections::{BTreeMap, BTreeSet};

    const NO_ARGUMENTS: &[&[u8]] = &[];

    fn placeholders(template: &str) -> BTreeSet<usize> {
        let mut numbers = BTreeSet::new();
        let mut rest = template.as_bytes();
        while let Some(open) = strings::index_of_char_usize(rest, b'{') {
            rest = &rest[open + 1..];
            let digits = rest.iter().take_while(|byte| byte.is_ascii_digit()).count();
            if digits > 0 && rest.get(digits) == Some(&b'}') {
                let number = rest[..digits]
                    .iter()
                    .fold(0, |number, digit| number * 10 + usize::from(digit - b'0'));
                numbers.insert(number);
            }
        }
        numbers
    }

    fn has_consecutive_placeholders(template: &str) -> bool {
        let numbers = placeholders(template);
        numbers.iter().copied().eq(0..numbers.len())
    }

    #[test]
    fn no_message_says_that_the_code_it_points_at_runs() {
        for code in Code::ALL {
            let template = code.template();
            assert!(
                !(template.contains("throws") && template.contains("when it runs")),
                "{code:?} may point at code behind a test that is false: \"if it runs\"",
            );
        }
    }

    #[test]
    fn numbers_are_unique() {
        let mut uses = BTreeMap::<u32, usize>::new();
        for code in Code::ALL {
            *uses.entry(code.number()).or_default() += 1;
        }
        for (number, count) in uses {
            assert_eq!(count, 1, "{count} codes have the number {number}");
        }
    }

    #[test]
    fn engine_numbers_stay_unused() {
        let engine_numbers: BTreeSet<u32> = UserDiagnosticKind::ALL
            .into_iter()
            .map(UserDiagnosticKind::code)
            .collect();
        for code in Code::ALL {
            assert!(
                !engine_numbers.contains(&code.number()),
                "{code:?} takes a number of the engine"
            );
        }
        for number in RETIRED_NUMBERS {
            assert!(!engine_numbers.contains(number), "{number} is in use");
        }
    }

    #[test]
    fn retired_numbers_stay_unused() {
        for code in Code::ALL {
            assert!(
                !RETIRED_NUMBERS.contains(&code.number()),
                "{code:?} takes a retired number"
            );
        }
    }

    #[test]
    fn numbers_fit_section_ranges() {
        for code in Code::ALL {
            let (first, last) = code.section_range();
            assert!(
                (first..=last).contains(&code.number()),
                "{code:?} is outside {first}..={last}"
            );
        }
    }

    #[test]
    fn placeholders_are_consecutive() {
        for code in Code::ALL {
            assert!(has_consecutive_placeholders(code.template()), "{code:?}");
        }
        assert!(has_consecutive_placeholders("no placeholder"));
        assert!(has_consecutive_placeholders("{1} {0} {1}"));
        assert!(has_consecutive_placeholders("{...spread} {} {name} {0"));
        assert!(!has_consecutive_placeholders("{1}"));
        assert!(!has_consecutive_placeholders("{0} {2}"));
    }

    #[test]
    fn message_fills_placeholders() {
        assert_eq!(
            BStr::new(&Code::ModuleNotFound.message(&[b"./a"])),
            "Could not resolve: \"./a\""
        );
        assert_eq!(
            BStr::new(&Code::ModuleNotFound.message(NO_ARGUMENTS)),
            "Could not resolve: \"{0}\""
        );
        assert_eq!(
            BStr::new(&Code::ExportNotFound.message(&["./a.ts", "b"])),
            "No matching export in \"./a.ts\" for import \"b\""
        );
    }
}
