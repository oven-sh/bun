use super::{BoundBuild, LoadedBuild};
use crate::engine::EngineResult;
use crate::ir::generated::ModuleRequestKind;
use crate::ir::{Id, LayoutId, Program};
use crate::link::ProgramModule;
use crate::load::host::{FilesReadByModules, UnreachedFile, ValueSources};
use crate::load::module_paths::compute_display_path;
use crate::load::sources::parsed_source;
use crate::load::{EntryPointKind, ProgramFile, ProjectId, SourceKind, Sources, is_host_path};
use crate::module_list::{ImportTarget, ModuleFormat, ModuleImport, ModuleInput, ModuleList};
use crate::modules::{Candidates, ModuleGraph, ModuleKind, ModuleRef, SiteAnswer};
use bun_ast::{ImportKind, Loader, Target};
use bun_core::strings;
use bun_resolve_builtins::{Alias, Cfg, Provider};
use bun_sema::atom::{Atom, Interner};
use bun_sema::import_sites::{ImportSite, ImportSiteKind, ImportSpecifier};
use bun_sema::program::{CodeAnswer, ComputedTargets, FileId, Files};
use bun_sema::util::{FxHashMap, FxHashSet, SharedSort};
use std::borrow::Cow;

pub(super) struct ListedModules {
    list: ModuleList,
    input_of_module: Vec<Option<u32>>,
}

struct Collector<'a, 's> {
    files: &'a Files<'s>,
    sources: &'a Sources,
    graph: &'a ModuleGraph,
    atoms: &'a Interner<'s>,
    aliases: Cfg,
    input_of_file: Vec<Option<u32>>,
}

pub(super) fn collect_module_list(
    loaded: &LoadedBuild<'_, '_>,
    bound: &BoundBuild,
    program: &Program,
    modules: &[ProgramModule],
    project_root: &[u8],
    runs_tests: bool,
) -> ListedModules {
    let application = loaded.project(ProjectId::Application);
    let files = application.loaded.files();
    let sources = &application.sources;
    let folders_of_databases = bound.projects.application.graph.folders_of_databases();
    let listed_file = |module: &ProgramModule| match module.file()? {
        ProgramFile {
            project: ProjectId::Application,
            file,
        } if matches!(sources.kind(file), SourceKind::Program | SourceKind::Data)
            && !folders_of_databases.contains(&file) =>
        {
            Some(file)
        }
        _ => None,
    };

    let mut input_of_file: Vec<Option<u32>> = vec![None; files.modules.len()];
    let mut listed_files: Vec<FileId> = Vec::new();
    for file in modules.iter().filter_map(listed_file) {
        let input = &mut input_of_file[file.idx()];
        if input.is_none() {
            *input = Some(listed_files.len() as u32);
            listed_files.push(file);
        }
    }
    let input_of_module = modules
        .iter()
        .map(|module| input_of_file[listed_file(module)?.idx()])
        .collect();

    let files_of_program = listed_files.clone();
    let files_read = (loaded.files_read_by_modules)();
    let pages = bound.projects.application.page_manifests.iter();
    let pages: FxHashSet<FileId> = pages.map(|(page, _)| *page).collect();
    let name_of = |file: FileId| files.module(file).file_name();
    let compiled = files.compiled_files().iter().copied();
    let compiled: FxHashSet<&[u8]> = compiled.map(name_of).collect();
    let mut unreached = (loaded.unreached_files)();
    unreached.retain(|file| !compiled.contains(&file.path[..]));
    let mut found = find_modules_that_chose_others(
        files,
        sources,
        &files_read,
        &files_of_program,
        &pages,
        &unreached,
    );
    let value_sources = (loaded.value_sources)();
    let mut listed: FxHashSet<&[u8]> = files_of_program.iter().map(|&it| name_of(it)).collect();
    listed.extend(found.iter().map(|it| it.path(files)));
    let mut added = add_value_sources(&value_sources, &mut listed);
    let left_out = files.compiled_files().iter().copied();
    let left_out = left_out.map(ModuleNotInProgram::LeftOut);
    let not_in_program = left_out.chain(unreached.iter().map(ModuleNotInProgram::Unreached));
    found.extend(not_in_program.filter(|it| added.remove(it.path(files))));
    let mut unreached: Vec<&UnreachedFile> = Vec::new();
    for module in found {
        match module {
            ModuleNotInProgram::LeftOut(file) => {
                input_of_file[file.idx()] = Some(listed_files.len() as u32);
                listed_files.push(file);
            }
            ModuleNotInProgram::Unreached(file) => unreached.push(file),
        }
    }
    let unreached = unreached.into_iter();
    let unreached = unreached.map(|it| (it.display_path.clone(), it.byte_count as u64));
    let unreached: Vec<(Vec<u8>, u64)> = unreached.collect();

    let collector = Collector {
        files,
        sources,
        graph: &bound.projects.application.graph,
        atoms: &loaded.atoms,
        aliases: Cfg {
            rewrite_jest_for_tests: runs_tests,
            is_for_runtime: false,
        },
        input_of_file,
    };
    let mut entry_points = sources.entry_points().iter();
    let main = entry_points
        .find(|it| it.kind == EntryPointKind::Main)
        .map(|it| it.file);
    let described = listed_files.iter().map(|&file| collector.describe(file));
    let mut inputs: Vec<ModuleInput> = described.collect();
    let of_types = find_files_of_expected_names(loaded, program, &files_of_program);
    let of_types = of_types.into_iter();
    let of_types = of_types.filter(|(file, _)| collector.input_of_file[file.idx()].is_none());
    inputs.extend(of_types.map(|(file, byte_count)| ModuleInput {
        path: collector.path(file),
        byte_count,
        format: None,
        imports: Vec::new(),
        code_byte_count: 0,
    }));
    let mut list = ModuleList {
        inputs,
        entry_point: main.and_then(|file| collector.input_of_file[file.idx()]),
        exports: main.map_or_else(Vec::new, |file| collector.export_names(file)),
        inlined_strings: Vec::new(),
    };
    // A CSS module can be read for a module that isn't listed.
    let files_read = files_read.into_iter();
    let files_read = files_read.filter(|(module, _)| listed.contains(&module[..]));
    let files_read = files_read.flat_map(|(_, files)| files);
    let files_read =
        files_read.map(|(path, size)| (compute_display_path(project_root, &path).into_vec(), size));
    list.add_files(unreached);
    list.add_files(files_read.collect());
    ListedModules {
        list,
        input_of_module,
    }
}

#[derive(Copy, Clone)]
enum ModuleNotInProgram<'f> {
    LeftOut(FileId),
    Unreached(&'f UnreachedFile),
}

impl<'f> ModuleNotInProgram<'f> {
    fn path(self, files: &'f Files<'_>) -> &'f [u8] {
        match self {
            ModuleNotInProgram::LeftOut(file) => files.module(file).file_name(),
            ModuleNotInProgram::Unreached(file) => &file.path,
        }
    }
}

/// Adds the files that the listed ones have values from, such as a constant or the text of a file, and returns those that it added.
fn add_value_sources<'f>(
    value_sources: &'f ValueSources,
    listed: &mut FxHashSet<&'f [u8]>,
) -> FxHashSet<&'f [u8]> {
    let mut users: Vec<&[u8]> = listed.iter().copied().collect();
    let mut added = FxHashSet::default();
    while let Some(user) = users.pop() {
        for source in value_sources.get(user).into_iter().flatten() {
            if listed.insert(source) {
                added.insert(&source[..]);
                users.push(source);
            }
        }
    }
    added
}

/// The modules that aren't in the program, but had a say in what the executable holds: the build has read a file to evaluate their code, or
/// they alone load a file that is embedded or listed, or loaded one until a constant ruled that out. So has a module that loads one of them.
fn find_modules_that_chose_others<'f>(
    files: &'f Files<'_>,
    sources: &Sources,
    files_read: &FilesReadByModules,
    files_of_program: &[FileId],
    bundled_pages: &FxHashSet<FileId>,
    unreached: &'f [UnreachedFile],
) -> Vec<ModuleNotInProgram<'f>> {
    let name_of = |file: FileId| files.module(file).file_name();
    let loaded_by = |file: FileId| {
        let answers = files.compiled(file).map_or(&[][..], |it| it.code_answers);
        answers.iter().flat_map(|answer| match answer {
            CodeAnswer::File(loaded) => core::slice::from_ref(loaded),
            CodeAnswer::Computed(ComputedTargets::Modules { files: loaded, .. }) => *loaded,
            _ => &[],
        })
    };
    let compiled = || files.compiled_files().iter().copied();
    let is_of_program: FxHashSet<FileId> = files_of_program.iter().copied().collect();
    let loaded_by_program = files_of_program.iter().flat_map(|&file| loaded_by(file));
    let loaded_by_program: FxHashSet<FileId> = loaded_by_program.copied().collect();

    let is_held_for_others = |file: &FileId| {
        sources.kind(*file) == SourceKind::Data
            && !loaded_by_program.contains(file)
            && (is_of_program.contains(file)
                || bundled_pages.contains(file)
                || is_embedded_when_loaded(sources.loader(*file)))
    };
    let mut chosen: FxHashSet<&[u8]> = compiled().filter(is_held_for_others).map(name_of).collect();
    let data = unreached.iter().filter(|it| it.kind == SourceKind::Data);
    let embedded = data.filter(|it| is_embedded_when_loaded(it.loader));
    chosen.extend(embedded.map(|it| &it.path[..]));

    let mut ruled_out: FxHashMap<&[u8], Vec<&[u8]>> = FxHashMap::default();
    for file in unreached {
        for asker in &file.asked_for_by {
            ruled_out.entry(asker).or_default().push(&file.path);
        }
    }
    let left_out = compiled()
        .filter(|file| sources.kind(*file) == SourceKind::Program && !is_of_program.contains(file));
    let left_out = left_out.map(|file| {
        let loads: Vec<&[u8]> = loaded_by(file).map(|&loaded| name_of(loaded)).collect();
        (ModuleNotInProgram::LeftOut(file), name_of(file), loads)
    });
    let unreached = unreached.iter().filter(|it| it.kind == SourceKind::Program);
    let unreached = unreached.map(|file| {
        let loads: Vec<&[u8]> = file.loads.iter().map(|path| &path[..]).collect();
        (ModuleNotInProgram::Unreached(file), &file.path[..], loads)
    });
    let mut rest: Vec<(ModuleNotInProgram<'f>, &[u8], Vec<&[u8]>)> =
        left_out.chain(unreached).collect();
    for (_, path, loads) in &mut rest {
        loads.extend(ruled_out.get(path).into_iter().flatten());
    }

    let mut found = Vec::new();
    loop {
        let (added, others): (Vec<_>, Vec<_>) = rest.into_iter().partition(|(_, path, loads)| {
            files_read.contains_key(*path) || loads.iter().any(|loaded| chosen.contains(loaded))
        });
        if added.is_empty() {
            return found;
        }
        for (module, path, _) in added {
            chosen.insert(path);
            found.push(module);
        }
        rest = others;
    }
}

/// Whatever becomes of the module that loads the file. A page is bundled later, if the program still has it.
fn is_embedded_when_loaded(loader: Loader) -> bool {
    matches!(
        loader,
        Loader::File | Loader::Napi | Loader::SqliteEmbedded | Loader::Wasm
    )
}

/// A parser makes objects with the members of the type that is written over what it returns, so their names are in the executable.
fn collect_expected_names(program: &Program) -> FxHashSet<&[u8]> {
    let expected = program.expected_results.iter();
    let layouts: FxHashSet<LayoutId> = expected.flat_map(|it| it.layouts.iter().copied()).collect();
    let fields = (layouts.iter()).flat_map(|layout| &program.layouts[layout.index()].fields);
    let names = fields.filter_map(|field| program.property_keys.get(field.key?).text);
    names
        .filter(|&name| program.strings.builtin_name(name).is_none())
        .map(|name| program.strings.get(name))
        .collect()
}

fn find_names<'n>(names: &FxHashSet<&'n [u8]>, text: &[u8]) -> Vec<&'n [u8]> {
    let is_of_word =
        |byte: u8| byte.is_ascii_alphanumeric() || matches!(byte, b'_' | b'$' | 0x80..);
    let words = text.split(|&byte| !is_of_word(byte));
    let mut found: Vec<&[u8]> = words.filter_map(|word| names.get(word).copied()).collect();
    let quoted = names.iter().copied();
    let quoted = quoted.filter(|name| !name.iter().copied().all(is_of_word));
    found.extend(quoted.filter(|name| strings::contains(text, name)));
    found
}

/// The files that have names which are in the executable and in no file of the program, with their sizes. Most are read for their types alone.
fn find_files_of_expected_names(
    loaded: &LoadedBuild<'_, '_>,
    program: &Program,
    files_of_program: &[FileId],
) -> Vec<(FileId, u64)> {
    let application = loaded.project(ProjectId::Application);
    let files = application.loaded.files();
    let read = |file: FileId| match &files.hir(file).text[..] {
        [] => {
            let text = application.host.read(files.module(file).file_name());
            text.unwrap_or_default()
        }
        text => Cow::Borrowed(text),
    };
    let mut names = collect_expected_names(program);
    let of_bun = loaded.project(ProjectId::Runtime).loaded.files();
    let of_bun_texts = of_bun.compiled_files().iter();
    let of_bun_texts = of_bun_texts.map(|&file| Cow::Borrowed(&of_bun.hir(file).text[..]));
    for text in of_bun_texts.chain(files_of_program.iter().map(|&file| read(file))) {
        if names.is_empty() {
            return Vec::new();
        }
        for name in find_names(&names, &text) {
            names.remove(name);
        }
    }

    let files_of_program: FxHashSet<FileId> = files_of_program.iter().copied().collect();
    let mut unexplained = names.clone();
    let mut found = Vec::new();
    for file in (0..files.modules.len() as u32).map(FileId) {
        if files_of_program.contains(&file) {
            continue;
        }
        let module = files.module(file);
        let text = read(file);
        let names_of_file = find_names(&names, &text);
        for name in &names_of_file {
            unexplained.remove(name);
        }
        if !module.is_lib() && !is_host_path(module.file_name()) {
            found.push((file, text.len() as u64, !names_of_file.is_empty()));
        }
    }
    // A type can put a name together out of pieces, so it may be out of any of them.
    let is_any = !unexplained.is_empty();
    let found = found
        .into_iter()
        .filter(|&(_, _, has_names)| has_names || is_any);
    found.map(|(file, size, _)| (file, size)).collect()
}

impl ListedModules {
    pub(super) fn finish(mut self, engine: Option<&EngineResult>) -> ModuleList {
        let Some(engine) = engine else {
            return self.list;
        };
        for record in engine.bytes_by_module() {
            let module = record.module_id().index();
            if let Some(&Some(input)) = self.input_of_module.get(module) {
                self.list.inputs[input as usize].code_byte_count += record.code_bytes;
            }
        }
        let strings = engine.inlined_strings().iter();
        self.list.inlined_strings = strings
            .map(|record| engine.text(record.text).to_vec())
            .collect();
        self.list
    }
}

impl Collector<'_, '_> {
    fn describe(&self, file: FileId) -> ModuleInput {
        let compiled = self.files.compiled(file);
        let sites = compiled.map_or(&[][..], |compiled| compiled.analysis.import_sites);
        let mut imports = Vec::new();
        for site in sites {
            self.add_imports(file, site, &mut imports);
        }
        self.add_requests_passed_on(file, &mut imports);
        ModuleInput {
            path: self.path(file),
            byte_count: self.sources.byte_count(file),
            format: self.format(file),
            imports,
            code_byte_count: 0,
        }
    }

    fn path(&self, file: FileId) -> Vec<u8> {
        let plugin_module =
            parsed_source(self.files, file).and_then(|source| source.plugin_module.as_ref());
        match plugin_module {
            Some(name) => [&name.namespace[..], b":", &name.path[..]].concat(),
            None => self.sources.module_paths(file).display_path.to_vec(),
        }
    }

    fn format(&self, file: FileId) -> Option<ModuleFormat> {
        match self.sources.loader(file) {
            Loader::Js | Loader::Jsx | Loader::Ts | Loader::Tsx => {
                match self.graph.has_record(file).then(|| self.graph.kind(file))? {
                    ModuleKind::SourceText => Some(ModuleFormat::Esm),
                    ModuleKind::CommonJs => Some(ModuleFormat::Cjs),
                    _ => None,
                }
            }
            Loader::Json => Some(ModuleFormat::Json),
            Loader::Css | Loader::LocalCss | Loader::GlobalCss => Some(ModuleFormat::Css),
            _ => None,
        }
    }

    fn export_names(&self, file: FileId) -> Vec<Vec<u8>> {
        if !self.graph.has_record(file) {
            return Vec::new();
        }
        let exports = self.graph.exports(file).iter();
        let mut names: Vec<Vec<u8>> = exports
            .map(|export| self.atoms.bytes(export.name).to_vec())
            .collect();
        names.shared_sort_by(|a, b| strings::order_utf16(a, b));
        names.dedup();
        names
    }

    fn add_imports(&self, file: FileId, site: &ImportSite, imports: &mut Vec<ModuleImport>) {
        let Some(kind) = import_kind(site.kind) else {
            return;
        };
        let written = match site.specifier {
            ImportSpecifier::Constant(specifier) => Some(specifier),
            ImportSpecifier::Pattern { .. }
            | ImportSpecifier::OneOf(_)
            | ImportSpecifier::Unknown => None,
        };
        match self.graph.find_site_answer(file, site.kind) {
            Some(SiteAnswer::Module(module)) => {
                if let Some(written) = written {
                    imports.extend(self.import_of(kind, module, written));
                }
            }
            Some(SiteAnswer::Computed(Candidates::Modules(spelled))) => {
                imports.extend(
                    spelled
                        .iter()
                        .filter_map(|it| self.import_of(kind, it.module, it.spelling)),
                );
            }
            Some(SiteAnswer::Failed(_)) => {
                if let Some(written) = written {
                    let specifier = self.atoms.bytes(written);
                    imports.push(external_import(kind, specifier.to_vec(), specifier));
                }
            }
            Some(SiteAnswer::Computed(Candidates::All) | SiteAnswer::Erased) | None => {}
        }
    }

    fn add_requests_passed_on(&self, file: FileId, imports: &mut Vec<ModuleImport>) {
        if !self.graph.has_record(file) {
            return;
        }
        for request in self.graph.requests(file) {
            let kind = match request.kind() {
                ModuleRequestKind::Import => ImportKind::Stmt,
                ModuleRequestKind::Require => ImportKind::Require,
            };
            let Some(import) = self.import_of_file(kind, request.target, b"") else {
                continue;
            };
            if !imports.iter().any(|listed| listed.target == import.target) {
                imports.push(import);
            }
        }
    }

    fn builtin_path(&self, specifier: &[u8]) -> Vec<u8> {
        let alias = Alias::get(specifier, Target::Bun, self.aliases);
        match specifier.strip_prefix(b"node:") {
            Some(bare)
                if !alias.is_some_and(|alias| alias.provider == Provider::NodeWithPrefixOnly) =>
            {
                bare.to_vec()
            }
            _ => specifier.to_vec(),
        }
    }

    fn import_of(
        &self,
        kind: ImportKind,
        module: ModuleRef,
        written: Atom,
    ) -> Option<ModuleImport> {
        let original = self.atoms.bytes(written);
        match module {
            ModuleRef::Runtime(_) => {
                Some(external_import(kind, self.builtin_path(original), original))
            }
            ModuleRef::External { specifier, .. } => {
                let path = self.atoms.bytes(specifier).to_vec();
                Some(external_import(kind, path, original))
            }
            _ => self.import_of_file(kind, module, original),
        }
    }

    fn import_of_file(
        &self,
        kind: ImportKind,
        module: ModuleRef,
        original: &[u8],
    ) -> Option<ModuleImport> {
        let target = match module {
            ModuleRef::File(target)
            | ModuleRef::Inner { file: target, .. }
            | ModuleRef::Facade(target)
            | ModuleRef::Check(target) => target,
            ModuleRef::Runtime(_) | ModuleRef::External { .. } => return None,
        };
        let loader = self.sources.loader(target);
        Some(ModuleImport {
            target: ImportTarget::Input(self.input_of_file[target.idx()]?, loader),
            kind: match loader {
                Loader::Html => ImportKind::HtmlManifest,
                _ => kind,
            },
            original: original.to_vec(),
            attributes: Vec::new(),
        })
    }
}

fn external_import(kind: ImportKind, path: Vec<u8>, original: &[u8]) -> ModuleImport {
    ModuleImport {
        target: ImportTarget::External(path),
        kind,
        original: original.to_vec(),
        attributes: Vec::new(),
    }
}

fn import_kind(site: ImportSiteKind) -> Option<ImportKind> {
    Some(match site {
        ImportSiteKind::JsxRuntime
        | ImportSiteKind::JsxPackage
        | ImportSiteKind::Import(_)
        | ImportSiteKind::ExportFrom(_)
        | ImportSiteKind::ExportStar(_) => ImportKind::Stmt,
        ImportSiteKind::ImportEquals(_)
        | ImportSiteKind::Require(_)
        | ImportSiteKind::ImportMetaRequire(_)
        | ImportSiteKind::RequireByTestRunner(_) => ImportKind::Require,
        ImportSiteKind::ImportCall(_) | ImportSiteKind::ImportByTestRunner(_) => {
            ImportKind::Dynamic
        }
        ImportSiteKind::RequireResolve(_) | ImportSiteKind::ImportMetaResolve(_) => {
            ImportKind::RequireResolve
        }
        ImportSiteKind::GetBuiltinModule(_) | ImportSiteKind::MockModule(_) => return None,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::engine::testing::ResultRecords;
    use crate::engine::{InlinedStringRecord, ModuleBytesRecord, TextRange};

    fn input_without_code(path: &[u8]) -> ModuleInput {
        ModuleInput {
            path: path.to_vec(),
            byte_count: 0,
            format: None,
            imports: Vec::new(),
            code_byte_count: 0,
        }
    }

    fn two_files_in_four_modules() -> ListedModules {
        ListedModules {
            list: ModuleList {
                inputs: vec![input_without_code(b"a.ts"), input_without_code(b"b.cjs")],
                entry_point: Some(0),
                exports: Vec::new(),
                inlined_strings: Vec::new(),
            },
            input_of_module: vec![Some(0), Some(1), Some(1), None],
        }
    }

    fn record_of(module: u32, code_bytes: u64) -> ModuleBytesRecord {
        ModuleBytesRecord {
            module,
            functions: 1,
            code_bytes,
            table_bytes: 1000,
        }
    }

    fn code_byte_counts(list: &ModuleList) -> Vec<u64> {
        let inputs = list.inputs.iter();
        inputs.map(|input| input.code_byte_count).collect()
    }

    #[test]
    fn a_name_is_found_as_a_word_or_in_quotes() {
        let names: FxHashSet<&[u8]> = [
            &b"okapi"[..],
            b"content-type",
            b"\xC3\xA9t\xC3\xA9",
            b"tapir",
        ]
        .into_iter()
        .collect();
        let find = |text: &str| {
            let mut found = find_names(&names, text.as_bytes());
            found.shared_sort_unstable();
            found.dedup();
            found
        };
        let nothing: [&[u8]; 0] = [];
        assert_eq!(
            find("interface Okapi { okapis: string; _tapir?: 1; $okapi: 2 }"),
            nothing
        );
        assert_eq!(find("{ okapi: 1 } | { okapi?: 2 }"), [b"okapi"]);
        assert_eq!(find("type Header = 'content-type';"), [b"content-type"]);
        assert_eq!(find("\u{e9}t\u{e9}"), ["\u{e9}t\u{e9}".as_bytes()]);
    }

    #[test]
    fn code_of_every_module_of_a_file_counts_for_the_file() {
        let records = [
            record_of(0, 10),
            record_of(1, 20),
            record_of(2, 5),
            record_of(3, 700),
        ];
        let records = ResultRecords {
            bytes_by_module: &records,
            ..ResultRecords::default()
        };
        let list = records.with_result(|engine| two_files_in_four_modules().finish(Some(engine)));
        assert_eq!(code_byte_counts(&list), [10, 25]);
        assert!(list.inlined_strings.is_empty());
    }

    #[test]
    fn inlined_strings_are_copied() {
        let string = |offset, length| InlinedStringRecord {
            text: TextRange { offset, length },
        };
        let records = ResultRecords {
            text: b"firstsecond",
            inlined_strings: &[string(0, 5), string(5, 6)],
            ..ResultRecords::default()
        };
        let list = records.with_result(|engine| two_files_in_four_modules().finish(Some(engine)));
        assert_eq!(list.inlined_strings, [&b"first"[..], &b"second"[..]]);
    }

    #[test]
    fn build_without_an_image_lists_the_same_inputs() {
        let listed = two_files_in_four_modules();
        let expected = listed.list.clone();
        assert_eq!(listed.finish(None), expected);
    }
}
