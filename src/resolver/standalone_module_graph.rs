//! `StandaloneModuleGraph` — the resolver-side trait abstraction over
//! `bun_standalone_graph::Graph` (which depends on `bun_bundler`). Defining
//! the trait here lets the resolver hold a `dyn` object without depending on
//! the higher-tier crate that implements it.

pub use crate::compiled_program::{
    CompiledEntryPoint, CompiledProgram, ExtensionSearch, ImageFile, ModuleLookup, PackageLookup,
    compare_source_paths,
};
use bun_paths::Path;

use crate::compiled_program::{LoadKind, Miss};
use crate::resolver::Resolver;

/// How many regions a bytecode payload laid out by an order file has (`JSC::BytecodeLinkRegions`): heads of evaluated
/// modules, the function bodies the recorded run decoded, the ones its build did not have, heads of modules known not
/// to be evaluated, all other bodies, expression info.
pub const LINKED_BYTECODE_REGION_COUNT: usize = 6;

/// Resolver's view of a compiled-standalone-binary module graph. The concrete
/// `bun_standalone_graph::Graph` (which depends on `bun_bundler`) implements
/// this; the resolver holds a trait object so it stays below both in the dep
/// graph. The path-prefix predicate lives in
/// `bun_options_types::standalone_path` (MOVE_DOWN) and is callable without a
/// graph instance.
pub trait StandaloneModuleGraph: Send + Sync {
    /// Look up `name` (already known to be under the standalone virtual root)
    /// and return the embedded file's canonical name slice if present.
    fn find_assume_standalone_path(&self, name: &[u8]) -> Option<&'static [u8]>;
    /// The embedded module `specifier` names when imported from `source_dir`: an absolute embedded path (in either
    /// path syntax), or a `./` / `../` specifier joined onto `source_dir`, looked up as spelled and then -- since every
    /// entry point is embedded under a `.js` name -- under the `.js` name for a source extension or no extension
    /// (`./w.ts` -> `/$bunfs/root/w.js`). Returns the graph's own name for the module, which is what the module
    /// loader keys on; `None` for anything else (bare specifiers, other absolute paths, misses).
    fn resolve(&self, source_dir: &[u8], specifier: &[u8]) -> Option<&'static [u8]> {
        let is_relative =
            matches!(specifier, [b'.', s, ..] | [b'.', b'.', s, ..] if bun_paths::is_sep(*s));
        let is_embedded_path =
            bun_options_types::standalone_path::is_bun_standalone_file_path(specifier);
        if (!is_relative && !is_embedded_path)
            || specifier.last().is_some_and(|&c| bun_paths::is_sep(c))
        {
            return None;
        }
        let mut path = match is_embedded_path {
            true => Path::from(specifier),
            false => Path::resolve(&[source_dir, specifier]),
        };
        if let Some(name) = self.find_assume_standalone_path(&path) {
            return Some(name);
        }
        // Entry points are embedded under a `.js` name whatever the (case-insensitive) source extension was.
        let extension = bun_paths::extension(&path);
        let is_source_extension = extension.is_empty()
            || [
                b"ts".as_slice(),
                b"tsx",
                b"jsx",
                b"mjs",
                b"mts",
                b"cjs",
                b"cts",
            ]
            .iter()
            .any(|source| extension[1..].eq_ignore_ascii_case(source));
        if !is_source_extension {
            return None;
        }
        path.set_extension(b".js");
        self.find_assume_standalone_path(&path)
    }
    /// The name of the file that an executable compiled in place holds for `path`, an absolute path that the disk no longer has.
    fn file_at_source_path(&self, _path: &[u8]) -> Option<&'static [u8]> {
        None
    }
    /// Whether the program itself has removed or renamed `path`, an absolute path on the disk, or a folder around it.
    fn is_removed_by_program(&self, _path: &[u8]) -> bool {
        false
    }
    /// `resolve` for an embedded path. In a program compiled ahead of time its modules come first, in the order of `bun run`: they are no files of the graph unless they are entry points.
    /// In front of them stand the names under which `bun run` finds a file that the executable does not hold: no neighbor answers for that file.
    fn resolve_module(
        &self,
        source_dir: &[u8],
        specifier: &[u8],
        load_kind: LoadKind,
        search: &ExtensionSearch<'_>,
    ) -> Option<&'static [u8]> {
        use bun_options_types::standalone_path::is_bun_standalone_file_path;
        let path_on_build_machine = || match bun_paths::is_absolute(specifier) {
            true => Some(Path::from(specifier)),
            false => crate::compiled_program::is_relative_specifier(specifier)
                .then(|| crate::resolve_keeping_sep(&[source_dir, specifier])),
        };
        let remembered = self.compiled_program().and_then(|program| {
            let key = program.key_of_search(source_dir, specifier, load_kind, search)?;
            Some((program, key))
        });
        let still_holds = |miss| match miss {
            Miss::NotHeld => true,
            Miss::LeftToDisk => path_on_build_machine().is_some_and(|it| bun_sys::exists_z(&it)),
        };
        if let Some((program, key)) = &remembered
            && program.find_vain_search(key).is_some_and(still_holds)
        {
            return None;
        }
        let mut miss = Miss::NotHeld;
        let is_embedded =
            is_bun_standalone_file_path(specifier) || is_bun_standalone_file_path(source_dir);
        // `resolve` adds `.js` to `./a/.`.
        let is_left_to_program =
            self.compiled_program().is_some() && Resolver::import_path_names_directory(specifier);
        // Under a name that leads outside the graph answers with the very file that is named, an asset, and with no entry point.
        let find_among_files = |directory: &[u8], name: &[u8]| {
            let public_root = self.base_public_path_with_default_suffix();
            match self.compiled_program() {
                Some(program) if program.leads_outside(public_root, directory, name, load_kind) => {
                    let path = program.join_public_path(public_root, directory, name)?;
                    let file = self.find_assume_standalone_path(&path);
                    file.filter(|name| self.compiled_entry_point(name).is_none())
                }
                _ => self.resolve(directory, name),
            }
        };
        if let Some(program) = self.compiled_program() {
            let public_root = self.base_public_path_with_default_suffix();
            if program.leads_outside(public_root, source_dir, specifier, load_kind) {
                return find_among_files(source_dir, specifier);
            }
            let module =
                program.resolve_module(public_root, source_dir, specifier, load_kind, search);
            if module.is_some() {
                return module;
            }
        }
        let file = match is_embedded && !is_left_to_program {
            true => find_among_files(source_dir, specifier).or_else(|| {
                let program = self.compiled_program()?;
                let public_root = self.base_public_path_with_default_suffix();
                let path = program.join_public_path(public_root, source_dir, specifier)?;
                find_among_files(source_dir, &path)
            }),
            false => None,
        };
        // `require(__dirname + "/data.json")`: the path is that of the machine that built the program, a second name for a file that
        // `--asset` gave the executable. So is `createRequire(__filename)("./data.json")`. The disk wins where it has the path.
        let file = file.or_else(|| {
            let program = self.compiled_program().filter(|_| !is_left_to_program)?;
            let public_root = self.base_public_path_with_default_suffix();
            let on_build_machine = path_on_build_machine()?;
            let path = program.public_path_of_source(public_root, &on_build_machine)?;
            if program.holds_module_at(&path) {
                return None;
            }
            let file = find_among_files(public_root, &path)?;
            let is_entry_point = self.compiled_entry_point(file).is_some();
            if bun_sys::exists_z(&on_build_machine)
                || (!is_entry_point && self.is_removed_by_program(&on_build_machine))
            {
                miss = Miss::LeftToDisk;
                return None;
            }
            let is_found_in_image = || {
                let module = program.resolve_module_on_disk(
                    public_root,
                    source_dir,
                    specifier,
                    load_kind,
                    search,
                );
                module.is_some()
            };
            (!is_entry_point || !is_found_in_image()).then_some(file)
        });
        let module = file.map(|name| match self.compiled_entry_point(name) {
            Some(entry_point) => entry_point.module_path,
            None => name,
        });
        let module = module.or_else(|| {
            let program = self.compiled_program()?;
            let public_root = self.base_public_path_with_default_suffix();
            let module = program.resolve_module_through_root_folders(
                public_root,
                source_dir,
                specifier,
                load_kind,
                search,
            );
            // `require(__dirname + "/a.js")`: the path is that of the machine that built the program, and the module is in the executable.
            module.or_else(|| {
                program.resolve_module_on_disk(
                    public_root,
                    source_dir,
                    specifier,
                    load_kind,
                    search,
                )
            })
        });
        if let Some((program, key)) = remembered.filter(|_| module.is_none()) {
            program.note_vain_search(&key, miss);
        }
        module
    }
    /// `CompiledProgram::resolve_package`.
    fn resolve_package(
        &self,
        source_dir: &[u8],
        specifier: &[u8],
        load_kind: LoadKind,
        search: &ExtensionSearch<'_>,
    ) -> PackageLookup {
        let Some(program) = self.compiled_program() else {
            return PackageLookup::Unknown;
        };
        let public_root = self.base_public_path_with_default_suffix();
        // `createRequire(__filename)("a-package")`
        let known_to_program = program.public_path_of_source(public_root, source_dir);
        let source_dir = known_to_program.as_deref().unwrap_or(source_dir);
        program.resolve_package(public_root, source_dir, specifier, load_kind, search)
    }
    /// `CompiledProgram::root_beside_executable`
    fn root_beside_executable(&self) -> Option<Vec<u8>> {
        let program = self.compiled_program()?;
        if let Some(file) = crate::compiled_program::FILE_IN_PLACE_OF_EXECUTABLE.get() {
            return program.root_beside_executable(file.path.as_bytes());
        }
        let executable = bun_core::self_exe_path().ok()?;
        program.root_beside_executable(executable.as_bytes())
    }
    fn root_on_disk(&self) -> Option<Vec<u8>> {
        let program = self.compiled_program()?;
        if !program.allows_code_from_disk {
            return None;
        }
        if let Some(root) = self.root_beside_executable() {
            return Some(root);
        }
        if !program.knows_root_on_disk() {
            return None;
        }
        program.root_on_disk(crate::fs::FileSystem::get().top_level_dir())
    }
    /// `compiled_program::directories_of_importer`.
    fn directories_of_importer(&self, source_dir: &[u8], base: &[u8]) -> Vec<Vec<u8>> {
        let Some(program) = self.compiled_program() else {
            return Vec::new();
        };
        let public_root = self.base_public_path_with_default_suffix();
        let levels = program.levels_above_root();
        crate::compiled_program::directories_of_importer(public_root, levels, source_dir, base)
    }
    /// `StandaloneModuleGraph.base_public_path_with_default_suffix` — the
    /// virtual-root prefix used for embedded modules (e.g. `/$bunfs/root/`).
    /// Baked-in `'static` constant; surfaced here so low-tier callers
    /// (the resolver) don't need the concrete graph type.
    fn base_public_path_with_default_suffix(&self) -> &'static [u8];
    fn compiled_program(&self) -> Option<&CompiledProgram> {
        None
    }
    /// The entry point whose file in the graph, or whose module, is named `name`.
    fn compiled_entry_point(&self, _name: &[u8]) -> Option<&CompiledEntryPoint> {
        None
    }
}

#[cfg(all(test, not(windows)))]
mod tests {
    use super::*;
    use crate::compiled_program::MAX_KEY_OF_SEARCH_BYTES;
    use crate::resolver::MAX_REMEMBERED_MISSES;

    const ROOT: &[u8] = b"/$bunfs/root/";
    const ENTRY_POINT: &[u8] = b"/$bunfs/root/worker.js";
    /// The disk has it too where the program was built in `/dev`.
    const ASSET: &[u8] = b"/$bunfs/root/null";
    const COMPILED_MODULES: [&[u8]; 3] = [
        b"/$bunfs/root/worker.ts",
        b"/$bunfs/root/lib.ts",
        b"/$bunfs/root/worker/index.ts",
    ];

    struct FakeGraph {
        program: Option<CompiledProgram>,
    }

    impl StandaloneModuleGraph for FakeGraph {
        fn find_assume_standalone_path(&self, name: &[u8]) -> Option<&'static [u8]> {
            [ENTRY_POINT, ASSET].into_iter().find(|&file| file == name)
        }
        fn is_removed_by_program(&self, path: &[u8]) -> bool {
            path.starts_with(b"/removed/")
        }
        fn base_public_path_with_default_suffix(&self) -> &'static [u8] {
            ROOT
        }
        fn compiled_program(&self) -> Option<&CompiledProgram> {
            self.program.as_ref()
        }
        fn compiled_entry_point(&self, name: &[u8]) -> Option<&CompiledEntryPoint> {
            let program = self.program.as_ref()?;
            (name == ENTRY_POINT).then(|| &program.entry_points[0])
        }
    }

    thread_local! {
        static LOOKUPS: core::cell::Cell<usize> = const { core::cell::Cell::new(0) };
    }

    fn find_compiled_module(path: &[u8]) -> Option<&'static [u8]> {
        LOOKUPS.set(LOOKUPS.get() + 1);
        if bun_core::runs_no_compiled_program() {
            return None;
        }
        COMPILED_MODULES.into_iter().find(|&module| module == path)
    }

    fn graph_with_compiled_program() -> FakeGraph {
        let entry_point = CompiledEntryPoint {
            file_index: 0,
            module_id: 0,
            source_path: b"/project/worker.ts",
            module_path: COMPILED_MODULES[0],
        };
        let entry_points = Box::new([entry_point]);
        let program = CompiledProgram::new(b"image", None, entry_points, Box::new([0]), false);
        program.set_module_lookup(find_compiled_module);
        FakeGraph {
            program: Some(program),
        }
    }

    fn resolve_module(graph: &FakeGraph, specifier: &[u8]) -> Option<&'static [u8]> {
        resolve_module_from(graph, ROOT, specifier)
    }

    fn resolve_module_from(
        graph: &FakeGraph,
        source_dir: &[u8],
        specifier: &[u8],
    ) -> Option<&'static [u8]> {
        resolve_module_by(graph, source_dir, specifier, LoadKind::Require)
    }

    fn resolve_module_by(
        graph: &FakeGraph,
        source_dir: &[u8],
        specifier: &[u8],
        load_kind: LoadKind,
    ) -> Option<&'static [u8]> {
        let extensions = [&b".ts"[..], b".js"].map(Box::<[u8]>::from);
        graph.resolve_module(source_dir, specifier, load_kind, &search_with(&extensions))
    }

    fn search_with(extensions: &[Box<[u8]>]) -> ExtensionSearch<'_> {
        ExtensionSearch {
            extensions,
            extra_extensions: &[],
            rewritten_extensions: &|_, _| &[],
        }
    }

    #[test]
    fn entry_point_found_by_file_name_is_answered_with_module_key() {
        let graph = graph_with_compiled_program();
        for specifier in [
            &b"./worker"[..],
            b"./worker.js",
            b"./worker.mjs",
            b"./worker.ts",
        ] {
            assert_eq!(resolve_module(&graph, specifier), Some(COMPILED_MODULES[0]));
        }
        assert_eq!(
            resolve_module(&graph, ENTRY_POINT),
            Some(COMPILED_MODULES[0])
        );
    }

    #[test]
    fn name_of_directory_beside_entry_point_of_same_name() {
        let graph = graph_with_compiled_program();
        for specifier in [&b"./worker/"[..], b"./worker/.", b"./lib/../worker/"] {
            assert_eq!(resolve_module(&graph, specifier), Some(COMPILED_MODULES[2]));
        }
        assert_eq!(
            resolve_module(&graph, b"/$bunfs/root/worker/"),
            Some(COMPILED_MODULES[2])
        );
        assert_eq!(resolve_module(&graph, b"./lib/"), None);
    }

    #[test]
    fn compiled_module_that_is_no_file_of_graph_is_found() {
        let graph = graph_with_compiled_program();
        assert_eq!(resolve_module(&graph, b"./lib"), Some(COMPILED_MODULES[1]));
        assert_eq!(
            resolve_module(&graph, b"./lib.ts"),
            Some(COMPILED_MODULES[1])
        );
        assert_eq!(resolve_module(&graph, b"./absent"), None);
        assert_eq!(resolve_module(&graph, b"lib"), None);
    }

    #[test]
    fn entry_point_answers_to_no_name_that_leads_outside() {
        let mut graph = graph_with_compiled_program();
        let mark = |path: &'static [u8]| crate::compiled_program::CompiledPackageName {
            path,
            required: None,
            imported: None,
            hides_other_paths: false,
            is_hidden_from_require: true,
            is_hidden_from_import: true,
        };
        let marks = [
            mark(b"/$bunfs/root/worker.mjs//."),
            mark(b"/$bunfs/root/worker//."),
        ];
        let program = graph.program.take().expect("the graph has a program");
        graph.program = Some(program.with_package_names(Box::new(marks)));
        assert_eq!(resolve_module(&graph, b"./worker"), None);
        assert_eq!(resolve_module(&graph, b"./worker.mjs"), None);
        assert_eq!(
            resolve_module(&graph, b"./worker.ts"),
            Some(COMPILED_MODULES[0])
        );
        assert_eq!(
            resolve_module(&graph, b"./worker.cjs"),
            Some(COMPILED_MODULES[0])
        );
        assert_eq!(
            resolve_module(&graph, b"./worker/"),
            Some(COMPILED_MODULES[2])
        );
        let program = graph.program.take().expect("the graph has a program");
        let as_folder = Box::new([mark(b"/$bunfs/root/worker///.")]);
        graph.program = Some(program.with_package_names(as_folder));
        assert_eq!(resolve_module(&graph, b"./worker/"), None);
        assert_eq!(
            resolve_module(&graph, b"./worker"),
            Some(COMPILED_MODULES[0])
        );
    }

    #[test]
    fn path_on_disk_names_no_compiled_module() {
        let graph = graph_with_compiled_program();
        assert_eq!(resolve_module_from(&graph, b"/project/", b"./lib"), None);
        assert_eq!(
            resolve_module_from(&graph, b"/elsewhere/", b"/project/lib.ts"),
            None
        );
        assert_eq!(resolve_module_from(&graph, b"/elsewhere/", b"./lib"), None);
    }

    fn graph_built_in(root: &'static [u8]) -> FakeGraph {
        let program = graph_with_compiled_program().program;
        FakeGraph {
            program: program.map(|it| it.with_root_on_build_machine(Some(root))),
        }
    }

    /// The answer, and whether the image was asked for it.
    fn searches_from(
        graph: &FakeGraph,
        source_dir: &[u8],
        specifier: &[u8],
    ) -> (Option<&'static [u8]>, bool) {
        let before = LOOKUPS.get();
        let module = resolve_module_from(graph, source_dir, specifier);
        (module, LOOKUPS.get() > before)
    }

    #[test]
    fn path_of_build_machine_is_searched_in_vain_once() {
        let graph = graph_built_in(b"/project");
        let searches = |path: &[u8]| searches_from(&graph, ROOT, path);
        assert_eq!(searches(b"/project/absent"), (None, true));
        assert_eq!(searches(b"/project/absent"), (None, false));
        for _ in 0..2 {
            assert_eq!(searches(b"/project/lib"), (Some(COMPILED_MODULES[1]), true));
        }
    }

    #[test]
    fn relative_name_is_searched_in_vain_once_from_each_folder_on_disk() {
        let graph = graph_built_in(b"/project");
        let searches = |folder: &[u8], name: &[u8]| searches_from(&graph, folder, name);
        for is_first in [true, false] {
            assert_eq!(searches(b"/project/worker/", b"./lib"), (None, is_first));
            assert_eq!(searches(b"/project/", b"./absent"), (None, is_first));
        }
        let found = (Some(COMPILED_MODULES[1]), true);
        assert_eq!(searches(b"/project/", b"./lib"), found);
    }

    #[test]
    fn asset_that_the_disk_has_too_is_searched_in_vain_once() {
        let graph = graph_built_in(b"/dev");
        assert_eq!(searches_from(&graph, ROOT, b"/dev/null"), (None, true));
        assert_eq!(searches_from(&graph, ROOT, b"/dev/null"), (None, false));
    }

    #[test]
    fn removal_by_the_program_takes_an_asset_and_no_entry_point() {
        let kept = graph_built_in(b"/project");
        assert_eq!(resolve_module(&kept, b"/project/null"), Some(ASSET));
        let removed = graph_built_in(b"/removed");
        assert_eq!(resolve_module(&removed, b"/removed/null"), None);
        assert_eq!(
            resolve_module(&removed, b"/removed/worker.js"),
            Some(COMPILED_MODULES[0])
        );
    }

    #[test]
    fn only_a_path_on_disk_with_a_short_key_is_remembered() {
        let graph = graph_built_in(b"/project");
        let program = graph.program.expect("the graph has a program");
        let length_of_key = |specifier: &[u8], extension: &[u8]| {
            let extensions = [Box::from(extension)];
            let search = search_with(&extensions);
            let key = program.key_of_search(ROOT, specifier, LoadKind::Require, &search);
            key.map(|key| key.len())
        };
        for specifier in [&b"absent"[..], b"./absent", b"/$bunfs/root/absent"] {
            assert_eq!(length_of_key(specifier, b".js"), None);
        }
        let shortest = length_of_key(b"/", b".js").expect("it is a path on disk");
        let mut path = [&b"/"[..], &b"a".repeat(MAX_KEY_OF_SEARCH_BYTES - shortest)].concat();
        assert_eq!(length_of_key(&path, b".js"), Some(MAX_KEY_OF_SEARCH_BYTES));
        path.push(b'a');
        assert_eq!(length_of_key(&path, b".js"), None);
        assert!(length_of_key(b"/", &[b'.'; 255]).is_some());
        assert_eq!(length_of_key(b"/", &[b'.'; 256]), None);
    }

    #[test]
    fn vain_searches_are_forgotten_when_there_are_too_many() {
        let graph = graph_built_in(b"/project");
        let searches = |number: usize| {
            searches_from(&graph, ROOT, format!("/project/absent{number}").as_bytes())
        };
        for number in 0..MAX_REMEMBERED_MISSES {
            assert_eq!(searches(number), (None, true));
        }
        assert_eq!(searches(0), (None, false));
        assert_eq!(searches(MAX_REMEMBERED_MISSES), (None, true));
        assert_eq!(searches(0), (None, true));
    }

    #[test]
    fn vain_search_hides_nothing_from_other_extensions() {
        let graph = graph_built_in(b"/project");
        let find = |extensions: &[&[u8]]| {
            let extensions: Vec<Box<[u8]>> = extensions.iter().map(|&it| it.into()).collect();
            let search = search_with(&extensions);
            graph.resolve_module(ROOT, b"/project/lib", LoadKind::Require, &search)
        };
        assert_eq!(find(&[b".a.ts"]), None);
        assert_eq!(find(&[b".a\0.ts"]), None);
        assert_eq!(find(&[b".a", b".ts"]), Some(COMPILED_MODULES[1]));
    }

    #[test]
    fn vain_search_of_require_hides_nothing_from_import() {
        let mut graph = graph_built_in(b"/project");
        let mark = crate::compiled_program::CompiledPackageName {
            path: b"/$bunfs/root/lib//.",
            required: None,
            imported: None,
            hides_other_paths: false,
            is_hidden_from_require: true,
            is_hidden_from_import: false,
        };
        graph.program = (graph.program).map(|it| it.with_package_names(Box::new([mark])));
        let find = |load_kind| resolve_module_by(&graph, ROOT, b"/project/lib", load_kind);
        assert_eq!(find(LoadKind::Require), None);
        assert_eq!(find(LoadKind::Import), Some(COMPILED_MODULES[1]));
    }

    #[test]
    fn vain_search_of_thread_without_image_is_not_remembered() {
        let graph = graph_built_in(b"/project");
        std::thread::scope(|scope| {
            scope.spawn(|| {
                bun_core::run_no_compiled_program_on_this_thread();
                assert_eq!(resolve_module(&graph, b"/project/lib"), None);
            });
        });
        assert_eq!(
            resolve_module(&graph, b"/project/lib"),
            Some(COMPILED_MODULES[1])
        );
    }

    #[test]
    fn graph_without_compiled_program_has_only_its_files() {
        let graph = FakeGraph { program: None };
        assert_eq!(resolve_module(&graph, b"./worker"), Some(ENTRY_POINT));
        assert_eq!(resolve_module(&graph, b"./lib"), None);
    }
}
