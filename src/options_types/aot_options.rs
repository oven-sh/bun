use core::fmt;
use core::num::NonZeroU32;
use core::sync::atomic::AtomicBool;
use std::borrow::Cow;
use std::sync::Arc;

use bun_core::CodeGenerationFromStrings;
use bun_core::env::OperatingSystem;

use crate::trim::{Feature, TrimRequest};

#[derive(Copy, Clone, PartialEq, Eq, Debug, Default)]
pub enum HeapSize {
    #[default]
    Standard,
    Huge,
}

/// What the build writes to its output file.
#[derive(Copy, Clone, PartialEq, Eq, Debug, Default)]
pub enum CompiledOutput {
    /// The program and Bun, in one executable.
    #[default]
    WithRuntime,
    /// `--no-compile-runtime`: the program without Bun. `bun --aot-program-file` runs it.
    ProgramFile,
}

impl CompiledOutput {
    /// What the build adds to any name that doesn't end with it.
    pub fn required_extension(self, os: OperatingSystem) -> &'static [u8] {
        match (self, os) {
            (CompiledOutput::WithRuntime, OperatingSystem::Windows) => b".exe",
            _ => b"",
        }
    }
}

bitflags::bitflags! {
    #[derive(Copy, Clone, PartialEq, Eq, Default, Debug)]
    pub struct ExplainSet: u16 {
        const TEXT = 1 << 0;
        const JSON = 1 << 1;
        const CHECKS = 1 << 2;
        const CHECKS_JSON = 1 << 3;
        const RUNTIME_USE = 1 << 4;
        const ALLOCATIONS = 1 << 5;
        const FORMS = 1 << 6;
        const STATISTICS = 1 << 7;
    }
}

/// Called with a file's path, in the checker's format, right before the build reads the file, on the thread that reads it.
#[derive(Clone)]
pub struct ReadListener(pub Arc<dyn Fn(&[u8]) + Send + Sync>);

impl fmt::Debug for ReadListener {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str("ReadListener")
    }
}

/// For a process that builds many programs: it is called back right before a build looks at its entry points.
#[derive(Clone)]
pub struct Preload {
    /// An empty file beside the entry point.
    pub placeholder_entry_point: Box<[u8]>,
    /// Called on the thread that builds. The build reads its entry points after this returns.
    pub on_loaded: Arc<dyn Fn() + Send + Sync>,
    /// Set before `on_loaded` is called, so only the first build calls it.
    pub is_loaded: Arc<AtomicBool>,
}

impl fmt::Debug for Preload {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str("Preload")
    }
}

#[derive(Clone, Debug)]
pub struct AotOptions {
    pub output: CompiledOutput,
    pub heap: HeapSize,
    pub embeds_function_source: bool,
    pub explain: ExplainSet,
    pub trim: TrimRequest,
    pub erases_types: bool,
    /// For a test: the library is compiled from the texts that `bun run` evaluates.
    pub takes_first_texts: bool,
    pub emits_symbols: bool,
    pub omits_builtin_modules: bool,
    pub obfuscates: bool,
    /// With `obfuscates`: `--sourcemap=external` without `--obfuscate`. What the program itself reads stays in the executable: `name` of a function or a class, and the names that messages of errors quote.
    pub keeps_names: bool,
    pub code_generation_from_strings: CodeGenerationFromStrings,
    pub omits_foreign_calls: bool,
    pub admits_inspector: bool,
    /// What the options that are written into the executable need (`--compile-exec-argv=--sql-preconnect`). The start reads `Bun.sql` for that one by itself, whatever the program says.
    pub features_of_embedded_options: Vec<Feature>,
    /// `--unhandled-rejections` is written into the executable: the run time prints a warning for some rejections, with Bun's own JavaScript.
    pub warns_of_rejections: bool,
    /// `--aot-allow-code-from-disk`: a path that is known only at run time may name a file with code that the build has not seen. Bun interprets it.
    pub loads_code_from_disk: bool,
    /// `--aot-testing=IsolatedCodeFromDisk`, with `loads_code_from_disk`: such a file finds no file of the program. What it names lies on disk.
    pub isolates_code_from_disk: bool,
    /// `bun test --aot` without `--aot-allow-code-from-disk`: `loads_code_from_disk` holds for the files of the tests. A file that an executable would hold too finds what it finds there.
    pub only_tests_load_code_from_disk: bool,
    pub ir_output_path: Option<Box<[u8]>>,
    pub order_files: Vec<u8>,
    pub records_order: bool,
    /// The absolute paths of what the build writes besides the executable: the metafiles, the map of `--sourcemap=external`. What an earlier build left there is not what a computed path means.
    pub other_products: Vec<Vec<u8>>,
    /// `--aot-testing=NoExecutable`: the build runs as always and writes no executable.
    pub writes_no_executable: bool,
    /// `--aot-testing=DiscardsFirstVisits`: the first visit of every file is thrown away, as one is that ends with an invalid commit, and the file is visited again. The program is the same.
    pub discards_first_visits: bool,
    /// `--aot-testing=LowersInParts`: a JavaScript file that nobody checks is lowered in parts, however small it is, as a large one always is.
    pub lowers_small_files_in_parts: bool,
    /// `--aot-testing=CheckOrder=<odd number>`: the order in which the checker's threads take the files. 1: as always. 4294967295: the last file first. Any other number: a fixed permutation. The program and its type errors are the same.
    pub check_order: u32,
    /// `--aot-testing=TypeErrorsWarn`: a type error is printed as `bun test --aot` prints it, and the executable is built. What is compiled is the same.
    pub type_errors_warn: bool,
    pub runs_in_place: bool,
    pub missing_tsconfig_override: Option<Box<[u8]>>,
    pub checks_only: bool,
    /// `bun check --aot`: the program's own TypeScript is checked file by file, as `bun check` checks it.
    pub looks_for_type_errors: bool,
    pub dependency_type_errors: DependencyTypeErrors,
    /// `bun test --aot`: `@jest/globals` and `vitest` are `bun:test`, as in `bun test`.
    pub runs_tests: bool,
    /// `bun test --globals=vitest`.
    pub has_globals_of_vitest: bool,
    /// `bun test --aot --coverage`: the files that the report is about count how often their parts run.
    pub counts_executions: bool,
    /// `--watch` starts to watch each file here.
    pub before_read: Option<ReadListener>,
    /// `bun test --aot --rerun-each`: the runner loads each test file several times in one realm, and what the file imports stays as it is.
    pub entry_points_run_again: bool,
    /// `bun test --aot --isolate` or `--parallel`: a TypeScript module that exports a name of another module is linked without the export where that module lacks the name, as under plain `bun test` with those flags.
    pub typescript_drops_absent_exports: bool,
    /// `bun test --aot --isolate` or `--parallel`: the runner gives each test file a fresh realm of one VM, and each realm runs an instance of the program of its own.
    /// `Bun.s3` and the environments of native addons are carried from one realm to the next, so a later file may call a function of an earlier one.
    pub runs_in_several_realms: bool,
    pub replaced_by_tests: ReplacedByTests,
    /// Only a build of Bun with Fuzzilli looks at it.
    pub preload: Option<Preload>,
    pub thread_count: Option<NonZeroU32>,
    /// Whose built-ins and code of the run time the program gets. `None`: those of the platform that the compiler runs on.
    pub platform: Option<TargetPlatform>,
    /// `None`: that of the compiler.
    pub architecture: Option<TargetArchitecture>,
    /// What `--define` or bunfig.toml names, without what the build defines by itself. `bun run` replaces these too.
    pub user_defined_names: Vec<Box<[u8]>>,
    /// The bunfig.toml file that names them.
    pub file_with_defines: Option<Box<[u8]>>,
    pub option_words: Vec<Box<[u8]>>,
    pub hardening_names: Vec<Box<[u8]>>,
    /// Option words that only `hardening_names` ask for.
    pub hardening_words: Vec<Box<[u8]>>,
}

/// `bun test --aot`: what the runner tells the build, because no file of the run spells it. The build itself finds what the files replace.
#[derive(Clone, Default, PartialEq, Eq, Debug)]
pub struct ReplacedByTests {
    /// Members of built-in objects, by their numbers in the table of this Bun: the globals of a window, which the runner defines for a test file that asks for a DOM, and under `--isolate=modules` `process.argv` and `Bun.argv`, which it sets again between test files.
    pub builtins: Vec<u32>,
    /// The test files, as the runner has found them.
    pub test_files: Vec<Vec<u8>>,
    /// The file of each `--preload`. One that nothing resolves: as it is written.
    pub preloads: Vec<Vec<u8>>,
}

/// `bun check --aot`: type errors in the TypeScript sources of dependencies.
#[derive(Copy, Clone, PartialEq, Eq, Debug, Default)]
pub enum DependencyTypeErrors {
    #[default]
    NotChecked,
    /// One warning for each package.
    Counted,
    /// `--all`: each is an error, like one in the program's own files.
    Listed,
}

#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub enum TargetPlatform {
    Darwin,
    Linux,
    Windows,
    FreeBsd,
    Android,
}

#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub enum TargetArchitecture {
    X64,
    Arm64,
}

impl TargetPlatform {
    /// `process.platform`
    pub fn name(self) -> &'static str {
        match self {
            TargetPlatform::Darwin => "darwin",
            TargetPlatform::Linux => "linux",
            TargetPlatform::Windows => "win32",
            TargetPlatform::FreeBsd => "freebsd",
            TargetPlatform::Android => "android",
        }
    }

    pub fn spells_paths_like_build_machine(self) -> bool {
        (self == TargetPlatform::Windows) == cfg!(windows)
    }
}

impl TargetArchitecture {
    /// `process.arch`
    pub fn name(self) -> &'static str {
        match self {
            TargetArchitecture::X64 => "x64",
            TargetArchitecture::Arm64 => "arm64",
        }
    }
}

/// `None`: on the platform that the build runs on.
pub fn is_absolute_on(platform: Option<TargetPlatform>, path: &[u8]) -> bool {
    match (platform, path) {
        (None, _) => bun_paths::is_absolute(path),
        (Some(TargetPlatform::Windows), [b'/' | b'\\', ..]) => true,
        (Some(TargetPlatform::Windows), [drive, b':', b'/' | b'\\', ..]) => {
            drive.is_ascii_alphabetic()
        }
        (Some(_), _) => path.starts_with(b"/"),
    }
}

/// `path`, which is a path of the machine that builds, as the program holds it: `node:path` of the target has to take it for the same kind of path.
pub fn spell_for_target(platform: Option<TargetPlatform>, path: &[u8]) -> Cow<'_, [u8]> {
    match platform {
        Some(platform) if !platform.spells_paths_like_build_machine() => {
            Cow::Owned(match platform {
                TargetPlatform::Windows => spell_posix_path_for_windows(path),
                _ => spell_windows_path_for_posix(path),
            })
        }
        _ => Cow::Borrowed(path),
    }
}

fn spell_posix_path_for_windows(path: &[u8]) -> Vec<u8> {
    let drive: &[u8] = if path.starts_with(b"/") { b"C:" } else { b"" };
    let mut spelled = [drive, path].concat();
    bun_core::strings::replace_char_in_place(&mut spelled, b'/', b'\\');
    spelled
}

fn spell_windows_path_for_posix(path: &[u8]) -> Vec<u8> {
    let mut spelled = match path {
        // `file:///C:/a` reads as a path of Windows, so the colon does not stay.
        [drive, b':', rest @ ..] if drive.is_ascii_alphabetic() => {
            [&[b'/', drive.to_ascii_uppercase()][..], rest].concat()
        }
        [b'\\' | b'/', b'\\' | b'/', rest @ ..] => [b"/", rest].concat(),
        _ => path.to_vec(),
    };
    bun_core::strings::replace_char_in_place(&mut spelled, b'\\', b'/');
    // The root of a drive or a share is a folder like any other there.
    if let [_, .., b'/'] = spelled[..] {
        spelled.pop();
    }
    spelled
}

/// The path of the machine that builds for which `spell_for_target` answers `spelled`, or its URL. It lies on the drive or the share of `root`.
pub fn spell_for_build_machine(
    platform: Option<TargetPlatform>,
    root: &[u8],
    spelled: &[u8],
) -> Option<Vec<u8>> {
    match platform.filter(|it| !it.spells_paths_like_build_machine())? {
        TargetPlatform::Windows => read_posix_path_spelled_for_windows(spelled),
        _ => read_windows_path_spelled_for_posix(bun_paths::volume(root), spelled),
    }
}

fn read_posix_path_spelled_for_windows(spelled: &[u8]) -> Option<Vec<u8>> {
    if let Some(below) = spelled.strip_prefix(b"file:///C:/") {
        return Some([b"file:///", below].concat());
    }
    let mut path = spelled.strip_prefix(b"C:")?.to_vec();
    bun_core::strings::replace_char_in_place(&mut path, b'\\', b'/');
    path.starts_with(b"/").then_some(path)
}

fn read_windows_path_spelled_for_posix(volume: &[u8], spelled: &[u8]) -> Option<Vec<u8>> {
    if let Some(spelled) = spelled.strip_prefix(b"file://") {
        let mut path = read_windows_path_spelled_for_posix(volume, spelled)?;
        bun_core::strings::replace_char_in_place(&mut path, b'\\', b'/');
        let scheme: &[u8] = if path.starts_with(b"//") {
            b"file:"
        } else {
            b"file:///"
        };
        return Some([scheme, &path].concat());
    }
    let below = spelled.strip_prefix(&spell_windows_path_for_posix(volume)[..])?;
    match below {
        [] => Some([volume, b"/"].concat()),
        [b'/', ..] => Some([volume, below].concat()),
        _ => None,
    }
}

impl AotOptions {
    pub fn hides_names(&self) -> bool {
        self.obfuscates && !self.keeps_names
    }
}

impl Default for AotOptions {
    fn default() -> AotOptions {
        AotOptions {
            output: CompiledOutput::WithRuntime,
            heap: HeapSize::Standard,
            embeds_function_source: true,
            explain: ExplainSet::empty(),
            trim: TrimRequest::default(),
            erases_types: false,
            takes_first_texts: false,
            emits_symbols: false,
            omits_builtin_modules: false,
            obfuscates: false,
            keeps_names: false,
            code_generation_from_strings: CodeGenerationFromStrings::Allowed,
            omits_foreign_calls: false,
            admits_inspector: false,
            features_of_embedded_options: Vec::new(),
            warns_of_rejections: false,
            loads_code_from_disk: false,
            isolates_code_from_disk: false,
            only_tests_load_code_from_disk: false,
            ir_output_path: None,
            order_files: Vec::new(),
            records_order: false,
            other_products: Vec::new(),
            writes_no_executable: false,
            discards_first_visits: false,
            lowers_small_files_in_parts: false,
            check_order: 1,
            type_errors_warn: false,
            runs_in_place: false,
            missing_tsconfig_override: None,
            checks_only: false,
            looks_for_type_errors: false,
            dependency_type_errors: DependencyTypeErrors::NotChecked,
            runs_tests: false,
            has_globals_of_vitest: false,
            counts_executions: false,
            before_read: None,
            entry_points_run_again: false,
            typescript_drops_absent_exports: false,
            runs_in_several_realms: false,
            replaced_by_tests: ReplacedByTests::default(),
            preload: None,
            thread_count: None,
            platform: None,
            architecture: None,
            user_defined_names: Vec::new(),
            file_with_defines: None,
            option_words: Vec::new(),
            hardening_names: Vec::new(),
            hardening_words: Vec::new(),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn path_of_build_machine_keeps_its_kind_on_a_target_with_other_paths() {
        for (posix, windows) in [
            (&b"/home/a/b.js"[..], &br"C:\home\a\b.js"[..]),
            (b"/", br"C:\"),
            (b"../a/b", br"..\a\b"),
            (b"", b""),
        ] {
            assert_eq!(spell_posix_path_for_windows(posix), windows);
        }
        for (windows, posix) in [
            (&br"D:\a\b.js"[..], &b"/D/a/b.js"[..]),
            (br"d:/a/b.js", b"/D/a/b.js"),
            (br"C:\", b"/C"),
            (br"\\server\share\", b"/server/share"),
            (br"\", b"/"),
            (br"\\server\share\a", b"/server/share/a"),
            (br"//server/share/a", b"/server/share/a"),
            (br"\/server\share\a", b"/server/share/a"),
            (br"/\server\share\a", b"/server/share/a"),
            (br"\a\b", b"/a/b"),
            (br"..\a\b", b"../a/b"),
            (b"", b""),
        ] {
            assert_eq!(spell_windows_path_for_posix(windows), posix);
        }
    }

    #[test]
    fn path_spelled_for_the_target_is_read_back() {
        for (spelled, posix) in [
            (&br"C:\home\a\b.js"[..], Some(&b"/home/a/b.js"[..])),
            (br"C:\home\a/b.js", Some(b"/home/a/b.js")),
            (b"C:/home/a/", Some(b"/home/a/")),
            (b"file:///C:/home/a%20b?c", Some(b"file:///home/a%20b?c")),
            (b"file:///B:/%7EBUN/root/a.js", None),
            (b"B:/~BUN/root/a.js", None),
            (b"C:a", None),
            (b"/home/a", None),
            (b"./a", None),
        ] {
            let read = read_posix_path_spelled_for_windows(spelled);
            assert_eq!(read.as_deref(), posix);
        }
        for (volume, spelled, windows) in [
            (&b"D:"[..], &b"/D/a/b.js"[..], Some(&b"D:/a/b.js"[..])),
            (b"d:", b"/D/a/", Some(b"d:/a/")),
            (b"D:", b"/D", Some(b"D:/")),
            (b"D:", b"file:///D/a%20b?c", Some(b"file:///D:/a%20b?c")),
            (b"D:", b"file:///$bunfs/root/a.js", None),
            (b"D:", b"/C/a/b.js", None),
            (b"D:", b"/Data/b.js", None),
            (b"D:", b"/$bunfs/root/a.js", None),
            (b"D:", b"./a", None),
            (
                br"\\server\share",
                b"/server/share/a",
                Some(br"\\server\share/a"),
            ),
            (
                br"\\server\share",
                b"file:///server/share/a",
                Some(b"file://server/share/a"),
            ),
            (br"\\server\share", b"/server/other/a", None),
        ] {
            let read = read_windows_path_spelled_for_posix(volume, spelled);
            assert_eq!(read.as_deref(), windows);
        }
    }

    #[test]
    fn path_is_absolute_by_the_rule_of_the_target() {
        for (path, on_windows, elsewhere) in [
            (&b"/a"[..], true, true),
            (b"/:/a", true, true),
            (b"C:/a", true, false),
            (b"c:\\a", true, false),
            (b"\\\\server\\share", true, false),
            (b"C:a", false, false),
            (b"$:/a", false, false),
            (b"./a", false, false),
            (b"a", false, false),
            (b"", false, false),
        ] {
            let on = |platform| is_absolute_on(Some(platform), path);
            assert_eq!(on(TargetPlatform::Windows), on_windows, "{path:?}");
            assert_eq!(on(TargetPlatform::Linux), elsewhere, "{path:?}");
            assert_eq!(on(TargetPlatform::Darwin), elsewhere, "{path:?}");
        }
    }

    #[test]
    fn path_of_build_machine_stays_on_a_target_with_the_same_paths() {
        let like_this_machine = match cfg!(windows) {
            true => TargetPlatform::Windows,
            false => TargetPlatform::Darwin,
        };
        for platform in [None, Some(like_this_machine)] {
            assert_eq!(*spell_for_target(platform, br"/a\b/c"), *br"/a\b/c");
        }
    }

    const MEMBERS: [ExplainSet; 8] = [
        ExplainSet::TEXT,
        ExplainSet::JSON,
        ExplainSet::CHECKS,
        ExplainSet::CHECKS_JSON,
        ExplainSet::RUNTIME_USE,
        ExplainSet::ALLOCATIONS,
        ExplainSet::FORMS,
        ExplainSet::STATISTICS,
    ];

    #[test]
    fn default_is_plain_compile() {
        let AotOptions {
            output,
            heap,
            embeds_function_source,
            explain,
            trim,
            erases_types,
            takes_first_texts,
            emits_symbols,
            omits_builtin_modules,
            obfuscates,
            keeps_names,
            code_generation_from_strings,
            omits_foreign_calls,
            admits_inspector,
            features_of_embedded_options,
            warns_of_rejections,
            loads_code_from_disk,
            isolates_code_from_disk,
            only_tests_load_code_from_disk,
            ir_output_path,
            order_files,
            records_order,
            other_products,
            writes_no_executable,
            discards_first_visits,
            lowers_small_files_in_parts,
            check_order,
            type_errors_warn,
            runs_in_place,
            missing_tsconfig_override,
            checks_only,
            looks_for_type_errors,
            dependency_type_errors,
            runs_tests,
            has_globals_of_vitest,
            counts_executions,
            before_read,
            entry_points_run_again,
            typescript_drops_absent_exports,
            runs_in_several_realms,
            replaced_by_tests,
            preload,
            thread_count,
            platform,
            architecture,
            user_defined_names,
            file_with_defines,
            option_words,
            hardening_names,
            hardening_words,
        } = AotOptions::default();
        let ReplacedByTests {
            builtins,
            test_files,
            preloads,
        } = replaced_by_tests;
        assert_eq!(platform, None);
        assert_eq!(architecture, None);
        assert_eq!(output, CompiledOutput::WithRuntime);
        assert_eq!(heap, HeapSize::Standard);
        assert_eq!(heap, HeapSize::default());
        assert!(embeds_function_source);
        assert!(explain.is_empty());
        assert!(!trim.is_enabled());
        assert!(trim.allow.is_empty());
        assert!(!trim.logs);
        assert!(!erases_types);
        assert!(!takes_first_texts);
        assert!(!emits_symbols);
        assert!(!omits_builtin_modules);
        assert!(!obfuscates);
        assert!(!keeps_names);
        assert_eq!(
            code_generation_from_strings,
            CodeGenerationFromStrings::Allowed
        );
        assert!(!omits_foreign_calls);
        assert!(!admits_inspector);
        assert!(features_of_embedded_options.is_empty());
        assert!(!warns_of_rejections);
        assert!(!loads_code_from_disk);
        assert!(!isolates_code_from_disk);
        assert!(!only_tests_load_code_from_disk);
        assert!(ir_output_path.is_none());
        assert!(order_files.is_empty());
        assert!(!records_order);
        assert!(other_products.is_empty());
        assert!(!writes_no_executable);
        assert!(!discards_first_visits);
        assert!(!lowers_small_files_in_parts);
        assert_eq!(check_order, 1);
        assert!(!type_errors_warn);
        assert!(!runs_in_place);
        assert!(missing_tsconfig_override.is_none());
        assert!(!checks_only);
        assert!(!looks_for_type_errors);
        assert_eq!(dependency_type_errors, DependencyTypeErrors::NotChecked);
        assert!(!runs_tests);
        assert!(!has_globals_of_vitest);
        assert!(!counts_executions);
        assert!(before_read.is_none());
        assert!(!entry_points_run_again);
        assert!(!typescript_drops_absent_exports);
        assert!(!runs_in_several_realms);
        assert!(builtins.is_empty());
        assert!(test_files.is_empty());
        assert!(preloads.is_empty());
        assert!(preload.is_none());
        assert!(thread_count.is_none());
        assert!(user_defined_names.is_empty());
        assert!(file_with_defines.is_none());
        assert!(option_words.is_empty());
        assert!(hardening_names.is_empty());
        assert!(hardening_words.is_empty());
    }

    #[test]
    fn members_are_single_bits() {
        let mut seen = ExplainSet::empty();
        for member in MEMBERS {
            assert_eq!(member.bits().count_ones(), 1);
            assert!(!seen.intersects(member));
            seen.insert(member);
        }
        assert_eq!(seen, ExplainSet::all());
        assert_eq!(seen.bits(), 0b1111_1111);
    }
}
