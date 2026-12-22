use bun_sort::SortByNumber;
use std::borrow::Cow;
use std::hash::{Hash, Hasher};
use std::mem::{replace, take};
use std::ops::Range;

use bun_ast::import_record::is_test_module;
use bun_core::strings;
use bun_js_parser::Jest;
use bun_sema::atom::{Atom, Interner, InternerPerThread, known};
use bun_sema::bind::{BindOptions, Binding, Bound, RuntimeBindOptions};
use bun_sema::components::strongly_connected_components;
use bun_sema::file_analysis::{analyze_file, bind_file};
use bun_sema::fold::{FoldInputs, FoldOptions};
use bun_sema::hir::{Expr, ExprId, ExprKind, File, FileKind, MemberKey, PropKey, StmtId, StmtKind};
use bun_sema::import_sites::{
    ImportSiteKind, ImportSpecifier, find_sites_by_name, find_statement_sites,
};
use bun_sema::program::{FileId, Files};
use bun_sema::resolve::{ancestors, inside, parent_directory};
use bun_sema::session::{Arena, Session};
use bun_sema::util::{FxHashMap, FxHashSet, FxHasher, SharedSort};
use bun_sema_driver::host::{from_argument, from_native, to_native};
use bun_sema_parser::{
    CompileParseOptions, JsDocComments, parse_for_compile, parse_for_compile_in,
};

use super::texts::{inputs_of_file_that_nobody_describes, without_extension};
use super::{RunInput, WhoseFile};
use crate::ir::drop_each;
use crate::ir::parallel::{InParallel, map_each};
use crate::load::contents::load_names::resolve_loads_through_imported_loaders;
use crate::load::sources::parsed_source;
use crate::load::{is_in_node_modules, read_file_bytes};
use crate::options::Options;
use crate::test_run_report::{CodeOutsideRun, say_code_outside_run};

pub(super) fn find_files_loaded_from(
    files: &Files<'_>,
    first: Vec<FileId>,
    stops: &dyn Fn(FileId) -> bool,
) -> Vec<bool> {
    let mut is_reached = vec![false; files.modules.len()];
    let mut pending = first;
    pending.retain(|file| !replace(&mut is_reached[file.idx()], true));
    while let Some(file) = pending.pop() {
        for &loaded in files.module(file).code_edges {
            if !stops(loaded) && !replace(&mut is_reached[loaded.idx()], true) {
                pending.push(loaded);
            }
        }
    }
    is_reached
}

pub(super) struct ListedByRunner {
    pub test_files: Vec<FileId>,
    pub preloads: Vec<FileId>,
}

pub(super) fn find_files_listed_by_runner(input: &RunInput<'_, '_>) -> ListedByRunner {
    let (files, options) = (input.files, input.options);
    let started_in = &options.code.working_directory;
    let preloads = options.load.paths_of_preloads.iter();
    let preloads: FxHashSet<FileId> = preloads
        .filter_map(|path| files.by_path.get(&from_argument(started_in, path)[..]))
        .collect();
    let written = files.entry_points().iter().copied();
    let written = written.take(options.entry_points.len());
    let (preloads, test_files) = written.partition(|file| preloads.contains(file));
    ListedByRunner {
        test_files,
        preloads,
    }
}

fn read_file(in_memory_files: &[(Vec<u8>, Vec<u8>)], path: &[u8]) -> Option<Vec<u8>> {
    let native = to_native(path);
    match in_memory_files.binary_search_by(|held| held.0[..].cmp(native)) {
        Ok(at) => Some(in_memory_files[at].1.clone()),
        Err(_) => read_file_bytes(path),
    }
}

#[derive(Default)]
struct Manifests {
    ways_into_project: FxHashSet<Vec<u8>>,
    packages_of_product: FxHashSet<Vec<u8>>,
}

impl Manifests {
    fn read(&mut self, folder: &[u8], text: &[u8]) {
        let session = Session::new();
        let atoms = Interner::new_in(&session);
        let parse_options = CompileParseOptions {
            path: b"/manifest.js",
            script_kind: None,
            experimental_decorators: false,
            every_file_is_a_module: false,
            jsdoc: JsDocComments::Ignored,
            accepts_legacy_octal: false,
            ignores_pure_comments: false,
        };
        let literal = [b"(", text, b");"].concat();
        let hir = parse_for_compile(session.arena(), &parse_options, &literal, &atoms);
        let first = hir.ids(hir.body).next().filter(|_| !hir.has_errors);
        let Some(StmtKind::Expr(root)) = first.map(|statement| hir[statement].kind) else {
            return;
        };
        let fields_of = |object: ExprId| match hir[object].kind {
            ExprKind::Object(fields) => fields,
            _ => Default::default(),
        };
        let text_of = |value: ExprId| match hir[value].kind {
            ExprKind::String(text) => Some(atoms.bytes(text)),
            _ => None,
        };
        let mut ways: Vec<&[u8]> = Vec::new();
        for field in fields_of(root).iter().map(|field| hir[field]) {
            let PropKey::Name(name) = field.key else {
                continue;
            };
            let several = fields_of(field.value).iter().map(|it| hir[it]);
            match atoms.bytes(name) {
                b"main" | b"module" | b"bin" => {
                    ways.extend(text_of(field.value));
                    ways.extend(several.filter_map(|it| text_of(it.value)));
                }
                b"exports" => {
                    let mut nested = vec![field.value];
                    while let Some(value) = nested.pop() {
                        let way = text_of(value);
                        ways.extend(way.filter(|way| !strings::contains_char(way, b'*')));
                        nested.extend(fields_of(value).iter().map(|it| hir[it].value));
                        if let ExprKind::Array(items) = hir[value].kind {
                            nested.extend(hir.ids(items));
                        }
                    }
                }
                b"dependencies" | b"peerDependencies" | b"optionalDependencies" => {
                    let names = several.filter_map(|it| it.key.name());
                    (self.packages_of_product).extend(names.map(|it| atoms.bytes(it).to_vec()));
                }
                _ => {}
            }
        }
        if ways.is_empty() {
            ways.push(b"index.js");
        }
        for way in ways {
            let way = way.strip_prefix(b"./").unwrap_or(way);
            self.ways_into_project.insert(inside(folder, way));
        }
    }

    fn above_test_files(options: &Options<'_>) -> Manifests {
        let mut manifests = Manifests::default();
        let mut seen: FxHashSet<Vec<u8>> = FxHashSet::default();
        for test_file in &options.load.test_files {
            let test_file = from_argument(&options.code.working_directory, test_file);
            for folder in ancestors(parent_directory(&test_file)) {
                if !seen.insert(folder.to_vec()) {
                    break;
                }
                let path = inside(folder, b"package.json");
                if let Some(text) = read_file(&options.load.in_memory_files, &path) {
                    manifests.read(folder, &text);
                }
            }
        }
        manifests
    }
}

fn package_of(path: &[u8]) -> &[u8] {
    const FOLDER: &[u8] = b"/node_modules/";
    let Some(at) = strings::last_index_of(path, FOLDER) else {
        return b"";
    };
    let name = &path[at + FOLDER.len()..];
    let mut parts = strings::split(name, b"/");
    let first = parts.next().map_or(0, <[u8]>::len);
    let length = match name.starts_with(b"@") {
        true => first + 1 + parts.next().map_or(0, <[u8]>::len),
        false => first,
    };
    &path[..(at + FOLDER.len() + length).min(path.len())]
}

fn name_of_package(package: &[u8]) -> &[u8] {
    const FOLDER: &[u8] = b"/node_modules/";
    match strings::last_index_of(package, FOLDER) {
        Some(at) => &package[at + FOLDER.len()..],
        None => b"",
    }
}

struct Folder {
    files: Vec<Vec<u8>>,
    folders: Vec<Vec<u8>>,
}

fn list(path: &[u8]) -> Folder {
    let mut found = Folder {
        files: Vec::new(),
        folders: Vec::new(),
    };
    let Ok(folder) = bun_sys::Dir::open(path) else {
        return found;
    };
    let mut entries = bun_sys::dir_iterator::iterate(folder.fd());
    while let Ok(Some(entry)) = entries.next() {
        let name = entry.name.slice_u8();
        match entry.kind() {
            bun_sys::EntryKind::File => found.files.push(name.to_vec()),
            bun_sys::EntryKind::Directory if name != b"node_modules" && !name.starts_with(b".") => {
                found.folders.push(name.to_vec());
            }
            _ => {}
        }
    }
    found
}

struct CodeOnDisk<'a> {
    root: &'a [u8],
    in_memory_files: &'a [(Vec<u8>, Vec<u8>)],
    is_compiled: &'a (dyn Fn(&[u8]) -> bool + Sync),
    ways_into_project: &'a FxHashSet<Vec<u8>>,
    in_parallel: InParallel<'a>,
    thread_count: usize,
}

fn list_code_that_run_does_not_reach(disk: &CodeOnDisk<'_>) -> Vec<Vec<u8>> {
    let root = disk.root;
    let mut unread: Vec<Vec<u8>> = Vec::new();
    let mut folders = vec![root.to_vec()];
    while !folders.is_empty() {
        let list_one = |folder: Vec<u8>| {
            let listed = list(to_native(&folder));
            (folder, listed)
        };
        let level = std::mem::take(&mut folders);
        for (folder, listed) in map_each(level, disk.in_parallel, &list_one) {
            folders.extend(listed.folders.iter().map(|name| inside(&folder, name)));
            unread.extend(listed.files.iter().map(|name| inside(&folder, name)));
        }
    }
    let in_memory = disk.in_memory_files.iter();
    unread.extend(in_memory.map(|held| from_native(&held.0)).filter(|path| {
        let below = path.strip_prefix(root);
        below.is_some_and(|it| it.starts_with(b"/")) && !is_in_node_modules(path)
    }));
    unread.retain(|path| without_extension(path).len() < path.len() && !(disk.is_compiled)(path));
    unread.shared_sort_unstable();
    unread.dedup();
    unread
}

fn list_spellings(file: &[u8]) -> Vec<Vec<u8>> {
    let stem = without_extension(file);
    let mut spellings = vec![file.to_vec(), stem.to_vec()];
    for end in [&b".js"[..], b".jsx", b".mjs", b".cjs"] {
        spellings.push([stem, end].concat());
    }
    spellings.extend(stem.strip_suffix(b"/index").map(<[u8]>::to_vec));
    spellings
}

#[derive(Default)]
struct Written {
    takes_from_test_runner: bool,
    paths: Vec<(Vec<u8>, bool)>,
}

fn is_relative(text: &[u8]) -> bool {
    text.starts_with(b"./") || text.starts_with(b"../") || text == b"." || text == b".."
}

/// The path that the relative path `text` leads to from `folder`. One that ends in a slash or a dot leads to the index file of
/// a folder, and never to a file beside it that has the folder's name.
fn path_from(folder: &[u8], text: &[u8]) -> Vec<u8> {
    let path = from_argument(folder, text);
    match strings::after_last_char(text, b'/') {
        b"" | b"." | b".." => inside(&path, b"index"),
        _ => path,
    }
}

/// An import site of the file may have a specifier that stands in no statement and no string of the file, or may stand in
/// a statement that never runs. Only folding and the scan of the calls find such a site.
fn has_sites_that_need_folding(hir: &File<'_>, atoms: &Interner<'_>) -> bool {
    let names_loader = |name: Atom| name == known::require || name == known::createRequire;
    let key_names_loader = |key: PropKey| key.name().is_some_and(names_loader);
    if !hir.import_equals.is_empty()
        || hir.import_specs.iter().any(|it| names_loader(it.imported))
        || hir.pat_props.iter().any(|it| key_names_loader(it.key))
    {
        return true;
    }
    let mut jumps = false;
    for statement in hir.ids(hir.body) {
        match hir[statement].kind {
            StmtKind::Import(_) | StmtKind::ExportNamed(_) | StmtKind::ExportStar { .. }
                if jumps =>
            {
                return true;
            }
            StmtKind::If { .. }
            | StmtKind::While { .. }
            | StmtKind::DoWhile { .. }
            | StmtKind::For { .. }
            | StmtKind::ForIn { .. }
            | StmtKind::ForOf { .. }
            | StmtKind::Switch { .. }
            | StmtKind::Try { .. }
            | StmtKind::Block(_)
            | StmtKind::Labeled { .. }
            | StmtKind::Throw(_)
            | StmtKind::Return(_) => jumps = true,
            _ => {}
        }
    }
    let is_string = |operand: Option<ExprId>| {
        operand.is_none_or(|it| matches!(hir[it].kind, ExprKind::String(_)))
    };
    hir.exprs.iter().any(|node| match node.kind {
        ExprKind::Ident(name) => names_loader(name),
        ExprKind::String(text) => is_test_module(atoms.bytes(text)),
        ExprKind::Dot { name, .. } => names_loader(name),
        ExprKind::ImportCall { args, .. } => !is_string(hir.ids(args).next()),
        ExprKind::Call(call) => {
            let callee = hir.skip_type_assertions(hir[call].callee);
            let Some((object, MemberKey::Name(name))) = hir.member_key(callee) else {
                return false;
            };
            let may_load = [
                known::getBuiltinModule,
                known::module,
                known::mock,
                known::doMock,
                known::importActual,
                known::importMock,
                known::requireActual,
                known::requireMock,
                known::createMockFromModule,
            ]
            .contains(&name)
                || names_loader(name)
                || (name == known::resolve
                    && matches!(
                        hir[hir.skip_type_assertions(object)].kind,
                        ExprKind::ImportMeta
                    ));
            may_load && !is_string(hir.ids(hir[call].args).next())
        }
        _ => false,
    })
}

struct SitesOfFile {
    /// The specifier, and whether the site exports what it imports again.
    specifiers: Vec<(Atom, bool)>,
    /// The file evaluates a name that the test runner gives every file, and declares nothing under it.
    has_test_runner_name: bool,
}

impl SitesOfFile {
    fn of_bound_file(
        hir: &File<'_>,
        bound: &Bound<'_>,
        specifiers: Vec<(Atom, bool)>,
        given: &[Atom],
    ) -> SitesOfFile {
        let is_free = |(expression, node): (ExprId, &Expr)| {
            matches!(node.kind, ExprKind::Ident(name) if given.contains(&name))
                && bound.is_evaluated_ident(expression)
                && bound.binding(expression) == Binding::Free
        };
        let mut expressions = (0..).map(ExprId).zip(hir.exprs.iter());
        SitesOfFile {
            specifiers,
            has_test_runner_name: !bound.ran_out_of_stack && expressions.any(is_free),
        }
    }
}

fn bind_options() -> BindOptions {
    BindOptions {
        runtime: Some(RuntimeBindOptions::default()),
        ..BindOptions::default()
    }
}

fn exports_again(kind: ImportSiteKind) -> bool {
    matches!(
        kind,
        ImportSiteKind::ExportFrom(_) | ImportSiteKind::ExportStar(_)
    )
}

fn list_specifiers(sites: Vec<(ImportSiteKind, Atom)>) -> Vec<(Atom, bool)> {
    let sites = sites.into_iter();
    sites
        .map(|(kind, specifier)| (specifier, exports_again(kind)))
        .collect()
}

/// Where a string spells a path that is exported again, it depends on the call around the string whether that is a site of
/// its own.
fn spells_exported_path(hir: &File<'_>, specifiers: &[(Atom, bool)]) -> bool {
    let is_exported_again = |text: Atom| {
        let mut exported = specifiers.iter().filter(|it| it.1);
        exported.any(|it| it.0 == text)
    };
    hir.exprs.iter().any(
        |node| matches!(node.kind, ExprKind::String(text) if text.is_some() && is_exported_again(text)),
    )
}

fn find_sites_of_file<'s>(
    hir: &mut File<'s>,
    fold: &FoldInputs<'s>,
    given: &[Atom],
    atoms: &Interner<'s>,
    arena: &'s Arena,
) -> SitesOfFile {
    if !has_sites_that_need_folding(hir, atoms)
        && let Some(found) = find_sites_by_name(hir, fold, given)
    {
        let specifiers = list_specifiers(found.sites);
        if !spells_exported_path(hir, &specifiers) {
            return SitesOfFile {
                specifiers,
                has_test_runner_name: found.has_free_name,
            };
        }
    }
    bind_and_find_sites(hir, fold, given, atoms, arena)
}

fn bind_and_find_sites<'s>(
    hir: &mut File<'s>,
    fold: &FoldInputs<'s>,
    given: &[Atom],
    atoms: &Interner<'s>,
    arena: &'s Arena,
) -> SitesOfFile {
    if !has_sites_that_need_folding(hir, atoms) {
        let bound = bind_file(hir, bind_options(), fold, atoms, arena);
        if !bound.ran_out_of_stack && !bound.runtime.depends_on_sloppy_mode() {
            let specifiers = list_specifiers(find_statement_sites(hir, &bound, fold));
            if !spells_exported_path(hir, &specifiers) {
                return SitesOfFile::of_bound_file(hir, &bound, specifiers, given);
            }
        }
    }
    find_sites_by_analysis(hir, fold, given, atoms, arena)
}

fn find_sites_by_analysis<'s>(
    hir: &mut File<'s>,
    fold: &FoldInputs<'s>,
    given: &[Atom],
    atoms: &Interner<'s>,
    arena: &'s Arena,
) -> SitesOfFile {
    let file = inputs_of_file_that_nobody_describes();
    let (bound, analysis) = analyze_file(hir, bind_options(), fold, file, atoms, arena);
    let sites = analysis.import_sites.iter();
    let specifiers = sites
        .filter_map(|site| match site.specifier {
            ImportSpecifier::Constant(specifier) => Some((specifier, exports_again(site.kind))),
            _ => None,
        })
        .collect();
    SitesOfFile::of_bound_file(hir, &bound, specifiers, given)
}

type FindSites =
    for<'s> fn(&mut File<'s>, &FoldInputs<'s>, &[Atom], &Interner<'s>, &'s Arena) -> SitesOfFile;

fn read_what_file_writes(path: &[u8], text: &[u8], atoms: &Interner<'_>) -> Written {
    read_what_file_writes_by(find_sites_of_file, path, text, atoms)
}

fn read_what_file_writes_by(
    find_sites: FindSites,
    path: &[u8],
    text: &[u8],
    atoms: &Interner<'_>,
) -> Written {
    let session = Session::new();
    let arena = session.arena();
    let parse_options = CompileParseOptions {
        path,
        script_kind: None,
        experimental_decorators: false,
        every_file_is_a_module: false,
        jsdoc: JsDocComments::Ignored,
        accepts_legacy_octal: true,
        ignores_pure_comments: false,
    };
    let text: &[u8] = arena.alloc_slice_copy(text);
    let mut hir = parse_for_compile_in((arena, &session), &parse_options, text, atoms);
    if matches!(hir.kind, FileKind::Json | FileKind::Declaration) {
        return Written::default();
    }
    hir.text = Cow::Borrowed(text);
    let fold = FoldInputs::new(FoldOptions::default(), arena).finding_only_import_sites();
    let given: Vec<Atom> = Jest::GLOBALS
        .iter()
        .map(|name| atoms.intern(name.as_bytes()))
        .collect();
    let SitesOfFile {
        specifiers,
        has_test_runner_name,
    } = find_sites(&mut hir, &fold, &given, atoms, arena);
    let mut written = Written {
        takes_from_test_runner: has_test_runner_name,
        ..Written::default()
    };
    let folder = parent_directory(path);
    for (specifier, exports_again) in specifiers {
        let specifier = atoms.bytes(specifier);
        written.takes_from_test_runner |= is_test_module(specifier);
        if is_relative(specifier) {
            let path = path_from(folder, specifier);
            written.paths.push((path, !exports_again));
        }
    }
    let sited: FxHashSet<Vec<u8>> = written.paths.iter().map(|it| it.0.clone()).collect();
    for node in hir.exprs.iter() {
        if let ExprKind::String(text) = node.kind
            && is_relative(atoms.bytes(text))
        {
            let path = path_from(folder, atoms.bytes(text));
            if !sited.contains(&path) {
                written.paths.push((path, true));
            }
        }
    }
    written
}

fn hash_of_path(path: &[u8]) -> u64 {
    let mut hasher = FxHasher::default();
    path.hash(&mut hasher);
    hasher.finish()
}

/// What the escape behind a backslash stands for, and how long it is. `None` for the end of a line, which stands for nothing.
fn read_escape(text: &[u8]) -> Option<(Option<char>, usize)> {
    let number = |digits: Range<usize>, radix: u32| {
        let digits = std::str::from_utf8(text.get(digits)?).ok()?;
        u32::from_str_radix(digits, radix).ok()
    };
    let (code, length) = match text {
        [b'\r', b'\n', ..] => return Some((None, 2)),
        [b'\n' | b'\r', ..] => return Some((None, 1)),
        [b'x', ..] => (number(1..3, 16)?, 3),
        [b'u', b'{', ..] => {
            let end = strings::index_of_char_usize(text, b'}')?;
            (number(2..end, 16)?, end + 1)
        }
        [b'u', ..] => match (number(1..5, 16)?, text.get(5..7)) {
            (high @ 0xd800..0xdc00, Some(b"\\u")) => {
                let low = number(7..11, 16)?.checked_sub(0xdc00)?;
                (0x1_0000 + ((high - 0xd800) << 10) + low, 11)
            }
            (code, _) => (code, 5),
        },
        [first @ b'0'..=b'7', rest @ ..] => {
            let most = if *first < b'4' { 2 } else { 1 };
            let more = rest.iter().take(most);
            let length = 1 + more.take_while(|it| matches!(it, b'0'..=b'7')).count();
            (number(0..length, 8)?, length)
        }
        [b'b' | b'f' | b'n' | b'r' | b't' | b'v', ..] => (u32::from(b' '), 1),
        [first, ..] if first.is_ascii() => (u32::from(*first), 1),
        _ => return Some((None, 0)),
    };
    Some((Some(char::from_u32(code)?), length))
}

/// The string that begins at the start of `text` and ends in front of `quote`, without its escapes.
fn read_string(text: &[u8], quote: u8) -> Option<Vec<u8>> {
    let mut read = Vec::new();
    let mut at = 0;
    loop {
        let byte = *text.get(at)?;
        at += 1;
        if byte == quote {
            return Some(read);
        }
        if byte != b'\\' {
            read.push(byte);
            continue;
        }
        let (spelled, length) = read_escape(&text[at..])?;
        if let Some(spelled) = spelled {
            read.extend_from_slice(spelled.encode_utf8(&mut [0; 4]).as_bytes());
        }
        at += length;
    }
}

/// The hashes of the relative paths between quotes in `text`.
fn find_relative_paths_written(folder: &[u8], text: &[u8]) -> Vec<u64> {
    let mut paths = Vec::new();
    let mut from = 0;
    while let Some(found) = strings::index_of_any(&text[from..], b"\"'`") {
        let at = from + found;
        from = at + 1;
        let rest = &text[from..];
        let may_begin_with_dot = match rest {
            [b'.', ..] => true,
            [b'\\', escape @ ..] => {
                matches!(read_escape(escape), Some((Some('.') | None, _)))
            }
            _ => false,
        };
        if may_begin_with_dot
            && let Some(written) = read_string(rest, text[at])
            && is_relative(&written)
        {
            paths.push(hash_of_path(&path_from(folder, &written)));
        }
    }
    paths.sort_numbers();
    paths.dedup();
    paths
}

#[derive(Default)]
struct PathsWritten {
    /// `find_relative_paths_written`.
    paths: Vec<u64>,
    size_of_text: usize,
}

/// What parsing the files outside the run has shown. A file is the index of it.
struct ParsedCode {
    count: usize,
    is_parsed: Vec<bool>,
    takes_from_test_runner: Vec<bool>,
    importers_by_spelling: FxHashMap<Vec<u8>, Vec<(usize, bool)>>,
}

impl ParsedCode {
    fn of(files: usize) -> ParsedCode {
        ParsedCode {
            count: 0,
            is_parsed: vec![false; files],
            takes_from_test_runner: vec![false; files],
            importers_by_spelling: FxHashMap::default(),
        }
    }

    fn add(
        &mut self,
        files: Vec<u32>,
        parse: &(dyn Fn(u32) -> Option<Written> + Sync),
        in_parallel: InParallel<'_>,
    ) {
        self.count += files.len();
        let written = map_each(files.clone(), in_parallel, parse);
        for (file, written) in files.into_iter().map(|it| it as usize).zip(written) {
            self.is_parsed[file] = true;
            let written = written.unwrap_or_default();
            self.takes_from_test_runner[file] = written.takes_from_test_runner;
            for (path, takes_for_itself) in written.paths {
                let importers = self.importers_by_spelling.entry(path).or_default();
                importers.push((file, takes_for_itself));
            }
        }
    }
}

const BYTES_PARSED_IN_THE_FIRST_ROUND: usize = 16 << 20;

/// For each place, the importer that takes it: the first by path of those that are taken themselves. What only exports a file
/// again hands it to its own importer.
fn name_importers(graph: &Importers, paths: &[Vec<u8>]) -> Vec<Option<usize>> {
    let places = &graph.places;
    let mut by_path: Vec<(&[u8], usize)> = (0..places.len())
        .filter(|&it| graph.is_active(it))
        .map(|it| (paths[it].as_slice(), it))
        .collect();
    by_path.shared_sort_unstable();
    let mut taken_by: Vec<Option<usize>> = vec![None; places.len()];
    for (_, importer) in by_path {
        let place = &places[importer];
        let imports = place.imports.iter();
        let takes = imports.filter(|it| it.1 || place.is_root && place.is_imported);
        let mut pending: Vec<usize> = takes.map(|it| it.0).collect();
        while let Some(imported) = pending.pop() {
            if taken_by[imported].is_none() {
                taken_by[imported] = Some(importer);
                let handed_on = places[imported].imports.iter().filter(|it| !it.1);
                pending.extend(handed_on.map(|it| it.0));
            }
        }
    }
    taken_by
}

#[derive(Default)]
struct PlaceOfImporter {
    imports: Vec<(usize, bool)>,
    importers: Vec<usize>,
    is_imported: bool,
    is_root: bool,
    is_taken: bool,
    is_explored: bool,
    leads_to_what_is_not_taken: bool,
}

struct Importers {
    asked: usize,
    asked_and_not_taken: usize,
    places: Vec<PlaceOfImporter>,
    unexplored: Vec<usize>,
}

impl Importers {
    fn of(asked: usize) -> Importers {
        let mut made = Importers {
            asked,
            asked_and_not_taken: asked,
            places: Vec::new(),
            unexplored: Vec::new(),
        };
        (0..asked).for_each(|_| made.add_place());
        made
    }

    fn add_place(&mut self) {
        self.unexplored.push(self.places.len());
        self.places.push(PlaceOfImporter {
            leads_to_what_is_not_taken: true,
            ..PlaceOfImporter::default()
        });
    }

    fn is_active(&self, place: usize) -> bool {
        self.places[place].is_root || self.places[place].is_taken
    }

    fn take(&mut self, place: usize) {
        if !replace(&mut self.places[place].is_taken, true) {
            self.asked_and_not_taken -= usize::from(place < self.asked);
            self.take_imports_of(place);
        }
    }

    fn take_imports_of(&mut self, importer: usize) {
        let mut pending = vec![importer];
        while let Some(importer) = pending.pop() {
            for index in 0..self.places[importer].imports.len() {
                let (imported, takes_for_itself) = self.places[importer].imports[index];
                if (takes_for_itself || self.places[importer].is_imported)
                    && !replace(&mut self.places[imported].is_taken, true)
                {
                    self.asked_and_not_taken -= usize::from(imported < self.asked);
                    pending.push(imported);
                }
            }
        }
    }

    fn make_root(&mut self, place: usize) {
        if !replace(&mut self.places[place].is_root, true) {
            self.take_imports_of(place);
        }
    }

    fn note_imported(&mut self, place: usize) {
        if !replace(&mut self.places[place].is_imported, true) && self.is_active(place) {
            self.take_imports_of(place);
        }
    }

    fn add_import(&mut self, importer: usize, imported: usize, takes_for_itself: bool) {
        let place = &mut self.places[importer];
        place.imports.push((imported, takes_for_itself));
        let takes = takes_for_itself || place.is_imported;
        self.places[imported].importers.push(importer);
        if self.is_active(importer) && takes {
            self.take(imported);
        }
        if self.places[imported].leads_to_what_is_not_taken {
            self.note_leads_to_what_is_not_taken(importer);
        }
    }

    fn note_leads_to_what_is_not_taken(&mut self, place: usize) {
        let mut pending = vec![place];
        while let Some(place) = pending.pop() {
            let record = &mut self.places[place];
            if !replace(&mut record.leads_to_what_is_not_taken, true) {
                if !record.is_explored {
                    self.unexplored.push(place);
                }
                pending.extend(&record.importers);
            }
        }
    }

    fn remove_dead_ends(&mut self) {
        let mut is_found: Vec<bool> = (self.places.iter().enumerate())
            .map(|(place, record)| place < self.asked && !record.is_taken)
            .collect();
        let mut pending: Vec<usize> = (0..self.asked).filter(|&it| is_found[it]).collect();
        while let Some(place) = pending.pop() {
            for &importer in &self.places[place].importers {
                if !replace(&mut is_found[importer], true) {
                    pending.push(importer);
                }
            }
        }
        self.unexplored.retain(|&place| is_found[place]);
        for (record, is_found) in self.places.iter_mut().zip(is_found) {
            record.leads_to_what_is_not_taken = is_found;
        }
    }
}

/// While one thread parses the longest of `files`, the others parse what imports the files: the search asks for that next.
fn add_files_that_come_next(
    files: &mut Vec<u32>,
    thread_count: usize,
    size_of: &dyn Fn(u32) -> usize,
    find_importers: &dyn Fn(u32) -> Vec<u32>,
) {
    let longest = files.iter().map(|&it| size_of(it)).max().unwrap_or(0);
    let mut left =
        (longest * thread_count).saturating_sub(files.iter().map(|&it| size_of(it)).sum());
    let mut is_listed: FxHashSet<u32> = files.iter().copied().collect();
    let mut looked_at = 0;
    while left > 0
        && let Some(&file) = files.get(looked_at)
    {
        looked_at += 1;
        for importer in find_importers(file) {
            if left > 0 && is_listed.insert(importer) {
                left = left.saturating_sub(size_of(importer).max(1));
                files.push(importer);
            }
        }
    }
}

fn find_importers_outside_run_in_rounds(
    disk: &CodeOnDisk<'_>,
    asked_first: &[Vec<u8>],
    choose_next: &mut dyn FnMut(&[Vec<u8>], Vec<Option<Vec<u8>>>) -> Vec<Vec<u8>>,
) {
    let unread = list_code_that_run_does_not_reach(disk);
    let in_memory_files = disk.in_memory_files;
    let read_paths = |path: &Vec<u8>| -> PathsWritten {
        let text = read_file(in_memory_files, path).unwrap_or_default();
        PathsWritten {
            paths: find_relative_paths_written(parent_directory(path), &text),
            size_of_text: text.len(),
        }
    };
    let paths_of_files = map_each(unread.iter().collect(), disk.in_parallel, &read_paths);
    let mut writers_of_paths: FxHashMap<u64, Vec<u32>> = FxHashMap::default();
    let mut size_of_text = vec![0; unread.len()];
    for (file, written) in (0..).zip(paths_of_files) {
        size_of_text[file as usize] = written.size_of_text;
        for path in written.paths {
            writers_of_paths.entry(path).or_default().push(file);
        }
    }
    let sessions_of_atoms: Vec<Session> = (0..disk.thread_count).map(|_| Session::new()).collect();
    let atoms = InternerPerThread::new_in(&sessions_of_atoms);
    let parse = |file: u32| -> Option<Written> {
        let path = &unread[file as usize];
        let text = read_file(in_memory_files, path)?;
        Some(read_what_file_writes(path, &text, atoms.own()))
    };
    let mut parsed = ParsedCode::of(unread.len());
    let mut is_importer = vec![false; unread.len()];
    let mut asked_count = 0;
    let mut bytes_per_round = BYTES_PARSED_IN_THE_FIRST_ROUND;
    let mut asked = asked_first.to_vec();
    while !asked.is_empty() {
        asked_count += asked.len();
        let mut sought: Vec<Vec<u8>> = asked.clone();
        let mut graph = Importers::of(asked.len());
        let mut place_in_sought: FxHashMap<usize, usize> = FxHashMap::default();
        let mut left_at_last_look = asked.len();
        let mut work_since_last_look = 0;
        loop {
            if graph.asked_and_not_taken < left_at_last_look && work_since_last_look >= sought.len()
            {
                graph.remove_dead_ends();
                left_at_last_look = graph.asked_and_not_taken;
                work_since_last_look = 0;
            }
            if graph.unexplored.is_empty() || unread.is_empty() || graph.asked_and_not_taken == 0 {
                break;
            }
            let mut round = take(&mut graph.unexplored);
            let size_of = |file: &u32| match parsed.is_parsed[*file as usize] {
                true => 0,
                false => size_of_text[*file as usize],
            };
            let count_bytes = |place: usize| -> usize {
                let spellings = list_spellings(&sought[place]).into_iter();
                let writers = spellings.filter_map(|it| writers_of_paths.get(&hash_of_path(&it)));
                writers.flatten().map(size_of).sum()
            };
            let mut by_size: Vec<(usize, usize)> = round
                .iter()
                .map(|&place| (count_bytes(place), place))
                .collect();
            by_size.shared_sort_unstable();
            let mut total = 0;
            let first = by_size.into_iter().take_while(|&(bytes, _)| {
                let fits = total == 0 || total + bytes <= bytes_per_round;
                total += bytes;
                fits
            });
            let chosen: FxHashSet<usize> = first.map(|(_, place)| place).collect();
            if total > bytes_per_round / 2 {
                bytes_per_round = bytes_per_round.saturating_mul(2);
            }
            let left = round.iter().filter(|&place| !chosen.contains(place));
            graph.unexplored.extend(left);
            round.retain(|place| chosen.contains(place));
            let mut to_parse: Vec<u32> = Vec::new();
            for &place in &round {
                graph.places[place].is_explored = true;
                for spelling in list_spellings(&sought[place]) {
                    let writers = writers_of_paths.remove(&hash_of_path(&spelling));
                    to_parse.extend(writers.into_iter().flatten());
                }
            }
            to_parse.sort_numbers();
            to_parse.dedup();
            to_parse.retain(|&file| !parsed.is_parsed[file as usize]);
            let bytes_to_parse = to_parse.iter().map(|&file| size_of_text[file as usize]);
            work_since_last_look += round.len() + bytes_to_parse.sum::<usize>();
            add_files_that_come_next(
                &mut to_parse,
                disk.thread_count,
                &|file| size_of_text[file as usize],
                &|file| {
                    let spellings = list_spellings(&unread[file as usize]).into_iter();
                    let writers =
                        spellings.filter_map(|it| writers_of_paths.get(&hash_of_path(&it)));
                    let writers = writers.flatten().copied();
                    writers
                        .filter(|&it| !parsed.is_parsed[it as usize])
                        .collect()
                },
            );
            parsed.add(to_parse, &parse, disk.in_parallel);
            let mut found: Vec<(usize, usize, bool)> = Vec::new();
            for &place in &round {
                for spelling in list_spellings(&sought[place]) {
                    let importers = parsed.importers_by_spelling.get(&spelling);
                    let importers = importers.map_or(&[][..], Vec::as_slice).iter();
                    found.extend(importers.map(|&(importer, takes)| (importer, place, takes)));
                }
            }
            found.shared_sort_unstable();
            for (index, &(importer, imported, takes_for_itself)) in found.iter().enumerate() {
                let is_last_way = (found.get(index + 1))
                    .is_none_or(|next| (next.0, next.1) != (importer, imported));
                if !is_last_way || place_in_sought.get(&importer) == Some(&imported) {
                    continue;
                }
                graph.note_imported(imported);
                if parsed.takes_from_test_runner[importer] {
                    continue;
                }
                let place = *place_in_sought.entry(importer).or_insert_with(|| {
                    let place = sought.len();
                    let path = &unread[importer];
                    sought.push(path.clone());
                    graph.add_place();
                    if disk.ways_into_project.contains(path) {
                        graph.make_root(place);
                    }
                    place
                });
                graph.add_import(place, imported, takes_for_itself);
            }
            for &place in &round {
                if place >= asked.len() && !graph.places[place].is_imported {
                    graph.make_root(place);
                }
            }
        }
        for &importer in place_in_sought.keys() {
            is_importer[importer] = true;
        }
        let taken_by = name_importers(&graph, &sought);
        let importers = taken_by[..asked.len()].iter();
        let importers = importers.map(|importer| importer.map(|place| sought[place].clone()));
        let next = choose_next(&asked, importers.collect());
        asked = next;
    }
    let count = |of: &[bool]| of.iter().filter(|it| **it).count();
    let counts = CodeOutsideRun {
        files: unread.len(),
        parsed: parsed.count,
        import_what_is_sought: count(&is_importer),
        take_from_test_runner: count(&parsed.takes_from_test_runner),
    };
    say_code_outside_run(asked_count, &counts);
    drop(atoms);
    drop_each(sessions_of_atoms, disk.in_parallel);
}

struct FilesByImports<'a, 's> {
    files: &'a Files<'s>,
    referrers: Vec<Vec<FileId>>,
    is_in_package: Vec<bool>,
    is_of_tests: Vec<bool>,
    manifests: Manifests,
}

impl FilesByImports<'_, '_> {
    fn find_ways_into_product(&self) -> Vec<FileId> {
        let files = self.files;
        let mut is_entry_point = vec![false; self.referrers.len()];
        for &file in files.entry_points() {
            is_entry_point[file.idx()] = true;
        }
        let own = (0..self.referrers.len())
            .filter(|&index| !self.is_in_package[index] && !self.is_of_tests[index]);
        let ways = own.filter(|&index| {
            let referrers = &self.referrers[index];
            let is_taken = !referrers.is_empty() || is_entry_point[index];
            let runs_in_package = |referrer: &FileId| {
                self.is_in_package[referrer.idx()] && parsed_source(files, *referrer).is_some()
            };
            let name = files.module(FileId(index as u32)).file_name();
            !is_taken
                || self.manifests.ways_into_project.contains(name)
                || referrers.iter().any(runs_in_package)
        });
        ways.map(|index| FileId(index as u32)).collect()
    }

    fn find_files_that_product_comes_to(&self, stays: &[bool]) -> Vec<bool> {
        let files = self.files;
        let count = self.referrers.len();
        let runs = |index: usize| parsed_source(files, FileId(index as u32)).is_some();
        let imports_of = |index: usize| files.module(FileId(index as u32)).code_edges.iter();
        let mut is_imported = vec![false; count];
        for &file in files.entry_points() {
            is_imported[file.idx()] = true;
        }
        for index in (0..count).filter(|&index| runs(index)) {
            for target in imports_of(index).filter(|it| it.idx() != index) {
                is_imported[target.idx()] = true;
            }
        }
        let mut pending: Vec<usize> = (0..count)
            .filter(|&index| {
                let begins = stays[index] || self.is_in_package[index] || !is_imported[index];
                begins && !self.is_of_tests[index] && runs(index)
            })
            .collect();
        let mut is_come_to = vec![false; count];
        for &index in &pending {
            is_come_to[index] = true;
        }
        while let Some(index) = pending.pop() {
            for target in imports_of(index).map(|it| it.idx()) {
                if !self.is_of_tests[target] && !is_come_to[target] {
                    is_come_to[target] = true;
                    pending.push(target);
                }
            }
        }
        is_come_to
    }

    fn choose_files_to_ask_about(
        &self,
        is_unanswered: &[bool],
        files_per_group: usize,
        mut files_beyond_first_groups: usize,
    ) -> Vec<FileId> {
        let unanswered: Vec<usize> = (0..is_unanswered.len())
            .filter(|&index| is_unanswered[index])
            .collect();
        let mut node_of: Vec<Option<u32>> = vec![None; is_unanswered.len()];
        for (node, &index) in (0u32..).zip(&unanswered) {
            node_of[index] = Some(node);
        }
        let imports_of = |&index: &usize| -> Vec<u32> {
            let imported = self.files.module(FileId(index as u32)).code_edges.iter();
            imported
                .filter_map(|target| node_of[target.idx()])
                .collect()
        };
        let edges: Vec<Vec<u32>> = unanswered.iter().map(imports_of).collect();
        let (group_of, groups) = strongly_connected_components(&edges);
        let mut imported_by_group: Vec<Vec<u32>> = vec![Vec::new(); groups.len()];
        let mut is_imported_by_another = vec![false; groups.len()];
        for (node, imported) in edges.iter().enumerate() {
            let importer = group_of[node];
            for &target in imported {
                let group = group_of[target as usize];
                if group != importer {
                    is_imported_by_another[group as usize] = true;
                    imported_by_group[importer as usize].push(group);
                }
            }
        }
        let mut is_chosen: Vec<bool> = is_imported_by_another.iter().map(|it| !it).collect();
        let mut chosen: Vec<usize> = (0..groups.len()).filter(|&it| is_chosen[it]).collect();
        let mut next = 0;
        while files_beyond_first_groups != 0
            && let Some(&importer) = chosen.get(next)
        {
            next += 1;
            for &group in &imported_by_group[importer] {
                let group = group as usize;
                if files_beyond_first_groups != 0 && !replace(&mut is_chosen[group], true) {
                    let count = groups[group].len().min(files_per_group);
                    files_beyond_first_groups = files_beyond_first_groups.saturating_sub(count);
                    chosen.push(group);
                }
            }
        }
        let files = chosen
            .iter()
            .flat_map(|&group| groups[group].iter().take(files_per_group));
        files.map(|&node| FileId(unanswered[node] as u32)).collect()
    }

    fn find_files_that_tests_alone_come_to(&self, stays: &[bool]) -> Vec<FileId> {
        let files = self.files;
        let count = self.referrers.len();
        let may_help =
            |index: usize| !self.is_in_package[index] && !self.is_of_tests[index] && !stays[index];
        let mut others = vec![0u32; count];
        let mut is_imported = vec![false; count];
        for &file in files.entry_points() {
            is_imported[file.idx()] = true;
        }
        for index in
            (0..count).filter(|&index| parsed_source(files, FileId(index as u32)).is_some())
        {
            let mut imported: Vec<FileId> = files.module(FileId(index as u32)).code_edges.to_vec();
            imported.sort_numbers();
            imported.dedup();
            for target in imported.into_iter().filter(|it| it.idx() != index) {
                is_imported[target.idx()] = true;
                others[target.idx()] += u32::from(!self.is_of_tests[index]);
            }
        }
        let first = files.compiled_files().iter().copied();
        let mut found: Vec<FileId> = first
            .filter(|file| {
                may_help(file.idx()) && is_imported[file.idx()] && others[file.idx()] == 0
            })
            .collect();
        let mut next = 0;
        while let Some(&file) = found.get(next) {
            next += 1;
            let mut imported: Vec<FileId> = files.module(file).code_edges.to_vec();
            imported.sort_numbers();
            imported.dedup();
            for target in imported.into_iter().filter(|&it| it != file) {
                others[target.idx()] -= 1;
                if others[target.idx()] == 0 && may_help(target.idx()) && files.is_compiled(target)
                {
                    found.push(target);
                }
            }
        }
        found
    }
}

fn loads_what_it_is_told(files: &Files<'_>, file: FileId) -> bool {
    parsed_source(files, file).is_some_and(|source| {
        let names = &source.contents.names;
        names.loads_by_unknown_name
            || names.loads_by_unknown_path
            || !names.unknown_names_at.is_empty()
            || resolve_loads_through_imported_loaders(files, file)
    })
}

fn only_hands_names_on(files: &Files<'_>, file: FileId) -> bool {
    let hir = files.hir(file);
    let mut statements = hir
        .ids(hir.body)
        .map(|statement: StmtId| hir[statement].kind);
    statements.len() != 0
        && statements.all(|kind| match kind {
            StmtKind::ExportNamed(export) => hir[export].has_module_specifier,
            StmtKind::ExportStar { .. } => true,
            _ => false,
        })
}

fn asks_for_what_tests_are_given(files: &Files<'_>, file: FileId) -> bool {
    let Some(source) = parsed_source(files, file) else {
        return true;
    };
    let builtins = &source.builtins;
    loads_what_it_is_told(files, file)
        || source.of_run.runs_unseen_code
        || !builtins.replaced_members().is_empty()
        || !builtins.opened_holders().is_empty()
}

pub(crate) struct WhoseFiles {
    pub whose: Vec<WhoseFile>,
    pub rejects_uncompiled_code: Vec<bool>,
    /// Files of the product that load what they are told, each with a file that imports it.
    pub importers: Vec<(Vec<u8>, Vec<u8>)>,
}

pub(crate) fn find_whose_files(input: &RunInput<'_, '_>) -> WhoseFiles {
    let (files, options) = (input.files, input.options);
    let count = files.modules.len();
    if !options.aot.only_tests_load_code_from_disk {
        return WhoseFiles {
            whose: vec![WhoseFile::OfTests; count],
            rejects_uncompiled_code: vec![false; count],
            importers: Vec::new(),
        };
    }
    let compiled = || files.compiled_files().iter().copied();
    let listed = find_files_listed_by_runner(input);
    let mut by_imports = FilesByImports {
        files,
        referrers: vec![Vec::new(); count],
        is_in_package: vec![false; count],
        is_of_tests: vec![false; count],
        manifests: Manifests::above_test_files(options),
    };
    for index in 0..count {
        let module = files.module(FileId(index as u32));
        by_imports.is_in_package[index] = is_in_node_modules(module.file_name());
        for target in module.edges.iter().chain(module.code_edges) {
            by_imports.referrers[target.idx()].push(FileId(index as u32));
        }
    }
    for &file in listed.test_files.iter().chain(&listed.preloads) {
        by_imports.is_of_tests[file.idx()] = true;
    }
    for file in compiled().filter(|file| !by_imports.is_in_package[file.idx()]) {
        by_imports.is_of_tests[file.idx()] |=
            parsed_source(files, file).is_none_or(|it| it.of_run.takes_from_test_runner);
    }
    let is_of_tests_by_itself = by_imports.is_of_tests.clone();
    let mut is_of_product_for_sure = vec![false; count];
    for file in by_imports.find_ways_into_product() {
        is_of_product_for_sure[file.idx()] = true;
    }
    let mut helpers = by_imports.find_files_that_tests_alone_come_to(&is_of_product_for_sure);
    let mut product_comes_to = by_imports.find_files_that_product_comes_to(&is_of_product_for_sure);
    let asked_of: Vec<FileId> = compiled()
        .filter(|file| {
            let index = file.idx();
            !product_comes_to[index]
                && !by_imports.is_in_package[index]
                && !by_imports.is_of_tests[index]
        })
        .collect();
    let mut importers = Vec::new();
    if !asked_of.is_empty() {
        let mut importers_on_disk: FxHashMap<FileId, Vec<u8>> = FxHashMap::default();
        let name_of = |file: FileId| files.module(file).file_name();
        let mut asked: Vec<Vec<u8>> = asked_of.iter().map(|&it| name_of(it).to_vec()).collect();
        asked.shared_sort_unstable();
        asked.dedup();
        let disk = CodeOnDisk {
            root: &options.code.working_directory,
            in_memory_files: &options.load.in_memory_files,
            is_compiled: &|path| {
                files
                    .by_path
                    .get(path)
                    .is_some_and(|it| files.is_compiled(it))
            },
            ways_into_project: &by_imports.manifests.ways_into_project,
            in_parallel: input.in_parallel,
            thread_count: options.thread_count().get(),
        };
        let mut is_unanswered = vec![false; count];
        for &file in &asked_of {
            is_unanswered[file.idx()] = true;
        }
        const ROUNDS_OF_FIRST_GROUPS: u32 = 8;
        let (mut files_per_group, mut rounds) = (1usize, 1u32);
        let list_names = |chosen: Vec<FileId>| -> Vec<Vec<u8>> {
            let mut names: Vec<Vec<u8>> = chosen.iter().map(|&it| name_of(it).to_vec()).collect();
            names.shared_sort_unstable();
            names.dedup();
            names
        };
        let is_loader = |file: FileId| loads_what_it_is_told(files, file);
        let is_loader = map_each(asked_of.clone(), input.in_parallel, &is_loader);
        let loaders = asked_of.iter().zip(is_loader);
        let loaders = loaders.filter_map(|(&file, is_loader)| is_loader.then_some(file));
        let loaders: Vec<FileId> = loaders.collect();
        let mut first = by_imports.choose_files_to_ask_about(&is_unanswered, 1, 0);
        first.extend_from_slice(&loaders);
        let first = list_names(first);
        let mut is_any_taken = false;
        let mut choose_next = |asked: &[Vec<u8>], importers: Vec<Option<Vec<u8>>>| {
            for &file in &asked_of {
                let Ok(position) = asked.binary_search_by(|it| it[..].cmp(name_of(file))) else {
                    continue;
                };
                is_unanswered[file.idx()] = false;
                if let Some(importer) = &importers[position] {
                    importers_on_disk.insert(file, importer.clone());
                    is_of_product_for_sure[file.idx()] = true;
                    is_any_taken = true;
                }
            }
            product_comes_to = by_imports.find_files_that_product_comes_to(&is_of_product_for_sure);
            for (is_unanswered, &is_of_product) in is_unanswered.iter_mut().zip(&product_comes_to) {
                *is_unanswered &= !is_of_product;
            }
            files_per_group = files_per_group.saturating_mul(2);
            rounds += 1;
            let files_beyond_first_groups = match rounds.checked_sub(ROUNDS_OF_FIRST_GROUPS) {
                Some(doublings) => 1usize.checked_shl(doublings).unwrap_or(usize::MAX),
                None => 0,
            };
            list_names(by_imports.choose_files_to_ask_about(
                &is_unanswered,
                files_per_group,
                files_beyond_first_groups,
            ))
        };
        find_importers_outside_run_in_rounds(&disk, &first, &mut choose_next);
        for file in loaders {
            let importer = importers_on_disk.remove(&file);
            importers.extend(importer.map(|importer| (name_of(file).to_vec(), importer)));
        }
        if is_any_taken {
            helpers = by_imports.find_files_that_tests_alone_come_to(&is_of_product_for_sure);
        }
    }
    let mut is_behind_helper = vec![false; count];
    for &file in &helpers {
        let mut referrers = by_imports.referrers[file.idx()].iter();
        is_behind_helper[file.idx()] = referrers.any(|it| {
            !by_imports.is_of_tests[it.idx()]
                && parsed_source(files, *it).is_some()
                && (is_behind_helper[it.idx()] || !only_hands_names_on(files, *it))
        });
    }
    helpers.retain(|file| {
        !is_behind_helper[file.idx()] || asks_for_what_tests_are_given(files, *file)
    });
    let behind_helpers = helpers
        .iter()
        .filter(|file| is_behind_helper[file.idx()])
        .count();
    for file in helpers {
        by_imports.is_of_tests[file.idx()] = true;
    }
    let FilesByImports {
        is_in_package,
        is_of_tests,
        manifests,
        ..
    } = by_imports;
    let own = compiled().filter(|file| {
        let index = file.idx();
        !is_of_tests[index] && !is_in_package[index] && product_comes_to[index]
    });
    let is_of_product =
        find_files_loaded_from(files, own.collect(), &|file| is_of_tests[file.idx()]);
    let package_of_file = |file: FileId| package_of(files.module(file).file_name());
    let first = compiled().filter(|&file| match is_in_package[file.idx()] {
        true => (manifests.packages_of_product).contains(name_of_package(package_of_file(file))),
        false => !is_of_tests_by_itself[file.idx()],
    });
    let reached = find_files_loaded_from(files, first.collect(), &|file| {
        is_of_tests_by_itself[file.idx()]
    });
    let reached = (0..count).filter(|&index| reached[index]);
    let packages_of_product: FxHashSet<&[u8]> = reached
        .map(|index| package_of_file(FileId(index as u32)))
        .collect();
    let mut whose = vec![WhoseFile::OfNeither; count];
    let mut rejects_uncompiled_code = vec![false; count];
    for file in compiled() {
        let index = file.idx();
        whose[index] = match (is_of_tests[index], is_of_product[index]) {
            (true, _) => WhoseFile::OfTests,
            (false, true) => WhoseFile::OfProduct,
            (false, false) => WhoseFile::OfNeither,
        };
        let loads_for_tests_alone = is_in_package[index]
            && !packages_of_product.contains(package_of_file(file))
            && loads_what_it_is_told(files, file);
        rejects_uncompiled_code[index] = !is_of_tests[index] && !loads_for_tests_alone;
    }
    let count_of = |side: WhoseFile| compiled().filter(|file| whose[file.idx()] == side).count();
    crate::test_run_report::say_whose_files(
        count_of(WhoseFile::OfTests),
        behind_helpers,
        count_of(WhoseFile::OfProduct),
        count_of(WhoseFile::OfNeither),
    );
    WhoseFiles {
        whose,
        rejects_uncompiled_code,
        importers,
    }
}

#[cfg(test)]
mod tests {
    use super::{
        CodeOnDisk, FindSites, SitesOfFile, find_importers_outside_run_in_rounds,
        find_relative_paths_written, find_sites_by_analysis, find_sites_of_file, hash_of_path,
        list_spellings, read_what_file_writes, read_what_file_writes_by, without_extension,
    };
    use crate::ir::parallel::run_serially;
    use bun_sema::atom::{Atom, Interner};
    use bun_sema::fold::{FoldInputs, FoldOptions};
    use bun_sema::hir::File;
    use bun_sema::session::{Arena, Session};
    use bun_sema::util::FxHashSet;

    #[test]
    fn importers_outside_the_run_do_not_hang_on_the_sizes_of_the_files() {
        let filler = "export const filler = [1, 2, 3].map(item => item + 1);\n".repeat(2000);
        let texts = [
            (
                "/made-up/other/one.test.ts",
                "import { test } from \"bun:test\";\nimport { utils } from \"../support/utils\";\ntest(\"one\", () => { utils(1); });\n".to_string(),
            ),
            ("/made-up/other/word-alone.ts", "export const name = \"fixtures\";\n".to_string()),
            (
                "/made-up/support/utils/split.ts",
                "export const parts = (text: string) => text.split(\".\");\n".to_string(),
            ),
            (
                "/made-up/tools/uses-taken.ts",
                "import { taken } from \"../support/taken\";\nexport const used = taken(1);\n".to_string(),
            ),
            (
                "/made-up/zz/also-uses-taken.ts",
                "import { taken } from \"../support/taken\";\nexport const also = taken(2);\n".to_string(),
            ),
            ("/made-up/zz/hands-on.ts", "export * from \"../support/shapes\";\n".to_string()),
            (
                "/made-up/zz/long.ts",
                format!("{filler}export const here = require(\"../support/clock\");\n"),
            ),
            (
                "/made-up/zz/takes-what-is-handed-on.ts",
                "import { shapes } from \"./hands-on\";\nexport const seen = shapes;\n".to_string(),
            ),
        ];
        let in_memory_files: Vec<(Vec<u8>, Vec<u8>)> = texts
            .into_iter()
            .map(|(path, text)| (path.as_bytes().to_vec(), text.into_bytes()))
            .collect();
        let no_ways = FxHashSet::default();
        let disk = CodeOnDisk {
            root: b"/made-up",
            in_memory_files: &in_memory_files,
            is_compiled: &|_| false,
            ways_into_project: &no_ways,
            in_parallel: &run_serially,
            thread_count: 1,
        };
        let asked: Vec<Vec<u8>> = ["clock", "fixtures", "shapes", "taken", "utils"]
            .iter()
            .map(|name| format!("/made-up/support/{name}.ts").into_bytes())
            .collect();
        let mut at_once = Vec::new();
        find_importers_outside_run_in_rounds(&disk, &asked, &mut |_, importers| {
            at_once = importers;
            Vec::new()
        });
        let importers: Vec<Option<&str>> = at_once
            .iter()
            .map(|it| it.as_deref().map(|path| std::str::from_utf8(path).unwrap()))
            .collect();
        assert_eq!(
            importers,
            [
                Some("/made-up/zz/long.ts"),
                None,
                Some("/made-up/zz/takes-what-is-handed-on.ts"),
                Some("/made-up/tools/uses-taken.ts"),
                None,
            ]
        );
        let mut in_rounds = Vec::new();
        let mut choose_next = |_: &[Vec<u8>], found: Vec<Option<Vec<u8>>>| {
            in_rounds.extend(found.into_iter().map(|it| it.is_some()));
            asked.get(in_rounds.len()).cloned().into_iter().collect()
        };
        find_importers_outside_run_in_rounds(&disk, &asked[..1], &mut choose_next);
        let is_found: Vec<bool> = at_once.iter().map(Option::is_some).collect();
        assert_eq!(in_rounds, is_found);
    }

    #[test]
    fn importer_of_a_settled_file_is_reconsidered_for_another() {
        let texts = [
            (
                "/made-up/other/both.ts",
                "import \"./first\";\nimport \"./upper\";\n",
            ),
            ("/made-up/other/first.ts", "import \"../support/left\";\n"),
            ("/made-up/other/lower.ts", "import \"../support/right\";\n"),
            ("/made-up/other/root.ts", "import \"../support/left\";\n"),
            ("/made-up/other/upper.ts", "import \"./lower\";\n"),
        ];
        let in_memory_files: Vec<(Vec<u8>, Vec<u8>)> = texts
            .iter()
            .map(|(path, text)| (path.as_bytes().to_vec(), text.as_bytes().to_vec()))
            .collect();
        let no_ways = FxHashSet::default();
        let disk = CodeOnDisk {
            root: b"/made-up",
            in_memory_files: &in_memory_files,
            is_compiled: &|_| false,
            ways_into_project: &no_ways,
            in_parallel: &run_serially,
            thread_count: 1,
        };
        let asked = [
            b"/made-up/support/left.ts".to_vec(),
            b"/made-up/support/right.ts".to_vec(),
        ];
        let mut is_found = Vec::new();
        let mut note = |_: &[Vec<u8>], found: Vec<Option<Vec<u8>>>| {
            is_found.extend(found.iter().map(Option::is_some));
            Vec::new()
        };
        find_importers_outside_run_in_rounds(&disk, &asked, &mut note);
        assert_eq!(is_found, [true, true]);
    }

    #[test]
    fn what_a_file_writes_does_not_hang_on_the_files_read_before_it() {
        let texts = [
            "import { test } from \"bun:test\";\nimport \"./first\";\ntest(\"one\", () => {});\n",
            "import \"./second\";\nexport function outer(test: (name: string) => void) { test(\"two\"); }\n",
            "test(\"three\", () => {});\nrequire(\"./third\");\n",
            "const test = 1;\nexport { test };\nexport * from \"./fourth\";\n",
            "const start = \"./fi\";\nexport const fifth = require(start + \"fth\");\n",
            "export const name = \"../up/sixth\";\n",
            "describe.each([1])(\"seven\", () => {});\n",
            "import { vi } from \"vitest\";\nexport const eighth = vi;\n",
            "let expect;\nexpect = 1;\nexport const ninth = () => import(\"./ninth\");\n",
            "export const of = 4, await_ = 2, describe = of / await_;\n",
            "export const bun = \"bun:test\", first = \"./first\";\n",
            "export function it() { return expect; }\n",
        ];
        let read = |text: &str, atoms: &Interner<'_>| {
            let written = read_what_file_writes(b"/made-up/other/file.ts", text.as_bytes(), atoms);
            (written.takes_from_test_runner, written.paths)
        };
        let alone = texts.map(|text| {
            let session = Session::new();
            read(text, &Interner::new_in(&session))
        });
        assert_eq!(
            alone.each_ref().map(|it| it.0),
            [
                true, false, true, false, false, false, true, true, false, false, false, true
            ]
        );
        for is_backward in [false, true] {
            let session = Session::new();
            let atoms = Interner::new_in(&session);
            let mut order: Vec<usize> = (0..texts.len()).collect();
            if is_backward {
                order.reverse();
            }
            for at in order.iter().chain(&order) {
                assert_eq!(read(texts[*at], &atoms), alone[*at], "{}", texts[*at]);
            }
        }
    }

    fn find_sites_by_whole_analysis<'s>(
        hir: &mut File<'s>,
        _: &FoldInputs<'s>,
        given: &[Atom],
        atoms: &Interner<'s>,
        arena: &'s Arena,
    ) -> SitesOfFile {
        let fold = FoldInputs::new(FoldOptions::default(), arena);
        find_sites_by_analysis(hir, &fold, given, atoms, arena)
    }

    #[test]
    fn what_a_file_writes_is_what_its_analysis_finds() {
        let texts = [
            "import { test } from \"bun:test\"; import { a } from \"./a\"; test(a);",
            "import { test } from \"bun:test\"; let one: typeof test;",
            "import type { test } from \"vitest\"; import { type A, B } from \"./a\"; let one: A | B;",
            "import { A } from \"./a\"; import { b } from \"./b\"; let one: A = b;",
            "import \"./a\"; import {} from \"./b\"; import * as c from \"./c\"; let one: typeof c;",
            "import D from \"./d\"; class E extends D {} export { E };",
            "import D from \"./d\"; interface E extends D {} export type { E };",
            "import { a } from \"./a\"; export { a };",
            "import { a } from \"./a\"; { const a = 1; use(a); }",
            "export * from \"./a\"; export { b } from \"./b\"; export type { c } from \"./c\"; export * as d from \"./d\";",
            "export * from \"./a\"; const one = import(\"./a\");",
            "export * from \"./a\"; const one = \"./a\";",
            "const start = \"./fi\"; const one = import(start + \"fth\");",
            "const start = \"./fi\"; const one = require(start + \"fth\");",
            "const load = require; load(`./${\"a\"}`); load(\"./b\");",
            "import { createRequire as make } from \"module\"; const load = make(import.meta.url); load(\"./a\" + \"b\");",
            "import * as it from \"module\"; it.createRequire(import.meta.url)(\"./a\" + \"b\");",
            "import.meta.resolve(\"./a\" + \"b\"); Promise.resolve(\"./c\" + \"d\");",
            "import { vi } from \"vitest\"; vi.mock(\"./a\" + \"b\"); vi.mock(\"./c\", () => ({}));",
            "import { vi } from \"vitest\"; vi.mock(import(\"./a\")); const b = vi.importActual(\"./b\");",
            "jest.requireActual(\"./a\" + 1); mock.module(`./b`, () => ({}));",
            "const one = import(\"vitest\");",
            "const one = process.getBuiltinModule(\"bun:\" + \"test\");",
            "import one = require(\"./a\"); import two = one.b; use(two);",
            "throw 1; import \"./a\"; export * from \"./b\";",
            "if (false) { import(\"./a\"); require(\"./b\"); } import \"./c\";",
            "{ function test() {} } test(\"one\");",
            "test(\"one\"); function outer() { with (one) { describe(); } }",
            "const { require: load } = import.meta; load(\"./a\" + \"b\");",
            "arguments[0] = eval(\"test\"); it(\"one\");",
            "let expect: typeof import(\"./a\"); expect = 1; export const b = expect;",
            "import { A } from \"./a\"; interface B extends A {} export const b = {} as B;",
            "import { A } from \"./a\"; class B implements A {} new B();",
            "import { A } from \"./a\"; let x: typeof A; x = 1;",
            "import { a } from \"./a\"; let x: typeof a.b; x = a;",
            "import { a } from \"./a\"; export { a };",
            "import { a } from \"./a\"; export { a as b, c };",
            "import { a } from \"./a\"; export type { a };",
            "import { a } from \"./a\"; export { type a };",
            "import { a } from \"./a\"; export default a;",
            "import { a } from \"./a\"; export = a;",
            "import { a } from \"./a\"; function f(a: number) { return a; } f(1);",
            "import { a } from \"./a\"; function a() {} a();",
            "import type { a } from \"./a\"; a();",
            "import type a from \"./a\"; export const b: a = 1;",
            "import { type a, b } from \"./a\"; a(); let c: b;",
            "import { type it, b } from \"./a\"; it(\"one\"); b();",
            "import { describe } from \"./a\"; describe();",
            "import a, { type b } from \"./a\"; const c: b = 1; it(c);",
            "import a, * as b from \"./a\"; let c: b.C;",
            "import * as a from \"./a\"; let b: a.C; enum E { X = a.d }",
            "import { a } from \"./a\"; const b = { a };",
            "import { a } from \"./a\"; const { a: c } = { a: 1 }; export const d: a = c;",
            "import { a } from \"./a\"; type T = { [a]: 1 };",
            "import { a } from \"./a\"; class C { [a] = 1 }",
            "import { a } from \"./a\"; declare const b: typeof a; declare function f(c?: any): void;",
            "import { a } from \"./a\"; abstract class C { abstract m(x: typeof a): void; m2(x = a) {} }",
            "import { a } from \"./a\"; declare module \"./b\" { const c: typeof a; }",
            "import { a } from \"./a\"; namespace N { export const b = a; }",
            "import { a } from \"./a\"; declare class C { m(b: typeof a): void; }",
            "import { test } from \"./a\"; label: for (;;) { break label; }",
            "import \"./a\"; export * as b from \"./c\"; test(\"x\");",
            "import { a } from \"./a\"; a++; import { b } from \"./b\"; b.c = 1;",
            "import { a } from \"./a\"; import { a as b } from \"./b\"; b(); a satisfies unknown;",
            "import { a } from \"./a\"; a<string>(1); (a as any)(); a!;",
            "import { a } from \"./a\"; eval(\"a\");",
            "import { a } from \"./a\"; let { b = a } = c; [d = a] = e;",
            "import { a } from \"./a\"; for (const b of a) {}",
            "import { a } from \"./a\"; new a.B();",
            "import { a } from \"./a\"; a`x`;",
            "import { a } from \"./a\"; class C extends a {}",
            "import { a } from \"./a\"; class C extends b<a> {}",
            "import { a } from \"./a\"; @a class C {}",
            "import { a } from \"./a\"; const f = async (b: a): Promise<a> => { await b; };",
            "import { a } from \"./a\"; const f = (b) => b?.a;",
            "import { a } from \"./a\"; try {} catch (a) { a; }",
            "import { a } from \"./a\"; return; a();",
            "import { a } from \"./a\"; function f() { return; a(); }",
            "import { it } from \"vitest\"; it(\"x\");",
            "import { it } from \"vitest\"; let x: typeof it;",
            "export {}; it(\"x\");",
            "export {}; let x: typeof it;",
            "export {}; type it = 1; it(\"x\");",
            "export {}; interface it {} it();",
            "export {}; export { it };",
            "export {}; const x = { it }; const { test: y } = x;",
            "export {}; function f(it: any) { it(\"x\"); } test.each;",
            "import it from \"./a\"; it();",
            "import * as it from \"./a\"; let x: it.B; it;",
            "import { a, b } from \"./a\"; import { c } from \"./c\"; a(); const d: c = 1;",
            "import {} from \"./a\"; import { } from \"./b\"; it;",
            "import { a } from \"./a\"; <a>b; let c = b as a;",
            "import { a } from \"./a\"; const b = <a />; const c = <a.d></a.d>;",
            "import { a } from \"./a\"; const b = <div>{a}</div>;",
            "import { A } from \"./a\"; const b = <A></A>;",
            "import { a } from \"./a\"; import a2 = a.b; a2();",
            "import { a } from \"./a\"; a: while (true) break a;",
            "import { a } from \"./a\"; const b = { a() {}, get a() { return 1; }, \"a\": 1 }; b.a;",
            "import { a } from \"./a\"; type T<a> = a; let x: T<1>;",
            "import { a } from \"./a\"; function f<a>(x: a) { return x; }",
            "import { a } from \"./a\"; let x: (a: number) => void;",
            "import { a } from \"./a\"; let x: { a: 1; b(a: 2): a };",
            "import { a } from \"./a\"; function f(this: a) {} f;",
            "import { a } from \"./a\"; function f(x): x is a { return true; } f(1);",
            "import { a } from \"./a\"; enum E { a, b = a }",
            "import { a } from \"./a\"; const { [a]: b } = c;",
            "import { a } from \"./a\"; var x = function a() { a; };",
            "import { a } from \"./a\"; var x = class a { m() { a; } };",
            "import { a } from \"./a\"; { let a = 1; a; }",
            "import { a } from \"./a\"; export class B { private a = 1; m() { return this.a; } }",
            "import { a } from \"./a\"; export class B { constructor(private a: number) {} }",
            "import { a } from \"./a\"; let x: import(\"./b\").a; let y: typeof import(\"./c\");",
            "import { a } from \"./a\" with { type: \"json\" }; export const b = a;",
            "import path from \"path\"; const load = n => require(path.join(__dirname, n)); load(\"./a\"); require(\"./b\" + \".js\");",
            "import fs from \"fs\"; import { join } from \"path\"; fs.readFileSync(join(import.meta.dirname, \"./a\" + x)); require(\"./b\" + \"c\");",
            "import fs from \"fs\"; const at = new URL(\"./a\", import.meta.url); fs.writeFileSync(at, \"\"); import(at.href); import(\"./b\" + \"c\");",
            "new Worker(new URL(\"./w\" + \".ts\", import.meta.url)); import(\"./a\" + \"b\");",
            "class Pool extends Worker { constructor() { super(\"./a\" + \"b\"); } } import(\"./c\" + \"d\");",
            "function* names() { yield \"./a\"; yield \"./b\"; } for (const name of names()) require(name); require(\"./c\" + \"d\");",
            "import { createRequire } from \"module\"; const load = createRequire(import.meta.url); delete load.cache[load.resolve(\"./a\" + \"b\")];",
        ];
        for text in texts {
            for path in [
                &b"/made-up/other/file.ts"[..],
                b"/made-up/other/file.tsx",
                b"/made-up/other/file.js",
            ] {
                let [short, sites_alone, full] = [
                    find_sites_of_file as FindSites,
                    find_sites_by_analysis,
                    find_sites_by_whole_analysis,
                ]
                .map(|find_sites| {
                    let session = Session::new();
                    let atoms = Interner::new_in(&session);
                    let mut written =
                        read_what_file_writes_by(find_sites, path, text.as_bytes(), &atoms);
                    written.paths.sort();
                    written.paths.dedup();
                    (written.takes_from_test_runner, written.paths)
                });
                assert_eq!(short, full, "{text} {}", path.escape_ascii());
                assert_eq!(sites_alone, full, "{text} {}", path.escape_ascii());
                let found = find_relative_paths_written(b"/made-up/other", text.as_bytes());
                let is_found = |path: &[u8]| found.binary_search(&hash_of_path(path)).is_ok();
                assert!(full.1.iter().all(|it| is_found(&it.0)), "{text}");
            }
        }
    }

    fn spells(written: &[u8], file: &[u8]) -> bool {
        written == file
            || written == without_extension(file)
            || (without_extension(written) == without_extension(file)
                && [&b".js"[..], b".jsx", b".mjs", b".cjs"]
                    .iter()
                    .any(|it| written.ends_with(it)))
            || (without_extension(file).strip_suffix(b"/index")).is_some_and(|it| it == written)
    }

    #[test]
    fn spellings_are_the_paths_that_spell_the_file() {
        let stems = [&b"/a/b"[..], b"/a/b/index", b"/a/c", b"/a/b.d"];
        let ends = [
            &b""[..],
            b".ts",
            b".tsx",
            b".js",
            b".jsx",
            b".mjs",
            b".cjs",
            b".json",
        ];
        let paths = stems
            .iter()
            .flat_map(|stem| ends.map(|end| [*stem, end].concat()));
        let paths: Vec<Vec<u8>> = paths.collect();
        for file in &paths {
            let spellings = list_spellings(file);
            for written in &paths {
                let is_listed = spellings.contains(written);
                assert_eq!(is_listed, spells(written, file), "{written:?} {file:?}");
            }
        }
    }

    #[test]
    fn the_paths_between_quotes_are_those_that_the_parser_finds() {
        let hash = |path: &[u8]| hash_of_path(path);
        let text = b"import a from './a.js'; import(\"../b\"); const c = `./c/index`; f('.', \"..\"); // './d'
import e from 'e'; const it = \"isn't './f'\";";
        let mut expected = [
            &b"/p/q/a.js"[..],
            b"/p/b",
            b"/p/q/c/index",
            b"/p/q/index",
            b"/p/index",
            b"/p/q/d",
            b"/p/q/f",
        ]
        .map(hash);
        expected.sort_unstable();
        assert_eq!(find_relative_paths_written(b"/p/q", text), expected);
        for (text, path) in [
            (
                r#"f("./it\'s", '.\n', "\t./c", "\u{1f600}", "\q./d", './e)"#,
                "/p/q/it's",
            ),
            (r#"f("../a/")"#, "/p/a/index"),
            (r#"f("\x2e/a")"#, "/p/q/a"),
            (r#"f('\u002E/a')"#, "/p/q/a"),
            (r#"f(`\u{2e}/a`)"#, "/p/q/a"),
            (r#"f("\56/a")"#, "/p/q/a"),
            (r#"f("\./a")"#, "/p/q/a"),
            (r#"f(".\x2e/a")"#, "/p/a"),
            (r#"f("..\u{002F}a")"#, "/p/a"),
            (r#"f(".\/a")"#, "/p/q/a"),
            (r#"f("./\u0061")"#, "/p/q/a"),
            (r#"f("./\ud83d\ude00")"#, "/p/q/\u{1f600}"),
            ("f('./a\\\nb')", "/p/q/ab"),
            ("f('\\\r\n./a')", "/p/q/a"),
        ] {
            let found = find_relative_paths_written(b"/p/q", text.as_bytes());
            assert_eq!(found, [hash(path.as_bytes())], "{text}");
        }
    }

    #[test]
    fn an_extension_is_one_of_eight() {
        for (path, stem) in [
            (&b"a.ts"[..], &b"a"[..]),
            (b"a.tsx", b"a"),
            (b"a.mjs", b"a"),
            (b"a.cts", b"a"),
            (b".js", b""),
            (b"a.json", b"a.json"),
            (b"a.d", b"a.d"),
            (b"ts", b"ts"),
            (b"", b""),
            (b"a.test.js", b"a.test"),
        ] {
            assert_eq!(without_extension(path), stem, "{path:?}");
        }
    }
}
