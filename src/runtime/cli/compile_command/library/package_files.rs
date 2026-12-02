use core::fmt;

use bstr::BStr;
use bun_alloc::Arena;
use bun_ast::{E, Expr, ExprData, Loader, Loc, Log};
use bun_bundler::options::{
    OutputFile, OutputKind, OwnExport, OwnPackage, make_output_path_portable, rename_css_module,
};
use bun_core::{Global, Output, UnwrapOrOom, strings};
use bun_options_types::Format;
use bun_options_types::context::ContextData;
use bun_paths::{Path, from_portable, to_portable, to_portable_in_place};
use bun_sema::json::Json;
use bun_sema::resolve::{AOT_CONDITION, is_typescript_file_name};
use bun_sema::util::SharedSort;
use bun_sema_driver::typed_files::typed_path_beside;

use super::declarations::{declaration_output_file, declaration_path_beside, is_declaration_file};
use super::typed_files::is_typed_file;
use super::{EXTERNAL_PACKAGE_FIELDS, Project, absolute_path, real_path};
use crate::cli::check_command::{CompilerOptions, declaration_file_beside};
use crate::cli::compile_command::build::asset_output_file;

const FIELDS_COPIED_FIRST: [&[u8]; 11] = [
    b"name",
    b"version",
    b"description",
    b"keywords",
    b"homepage",
    b"bugs",
    b"license",
    b"author",
    b"contributors",
    b"funding",
    b"repository",
];
const FIELDS_COPIED_LAST: [&[u8]; 8] = [
    b"engines",
    b"os",
    b"cpu",
    b"dependencies",
    b"peerDependencies",
    b"peerDependenciesMeta",
    b"optionalDependencies",
    b"publishConfig",
];
const NODE_IMPORT: [&[u8]; 3] = [b"node", b"import", b"default"];
const NODE_REQUIRE: [&[u8]; 3] = [b"node", b"require", b"default"];
/// What TypeScript assumes of a bundler without `customConditions`.
const BUNDLER: [&[u8]; 2] = [b"import", b"default"];
const BROWSER: [&[u8]; 3] = [b"browser", b"import", b"default"];
const DOCUMENT_NAMES: [&[u8]; 3] = [b"README", b"LICENSE", b"LICENCE"];
const MAX_PACKAGE_NAME_LENGTH: usize = 214;

pub(super) struct PackageRequest<'a> {
    pub(super) project: &'a Project,
    pub(super) outdir: &'a [u8],
    pub(super) outdir_as_written: &'a [u8],
    pub(super) root_directory: &'a [u8],
    pub(super) is_commonjs: bool,
    pub(super) compiler_options: &'a CompilerOptions,
    pub(super) already_in_outdir: &'a [Vec<u8>],
}

#[cold]
pub(crate) fn add_package_files(
    ctx: &ContextData,
    root_directory: &[u8],
    compiler_options: &CompilerOptions,
    already_in_outdir: &[Vec<u8>],
    log: &mut Log,
    output_files: &mut Vec<OutputFile>,
) {
    let working_directory = ctx.args.absolute_working_dir.as_deref().unwrap_or_default();
    let project = Project::find(working_directory);
    let outdir = absolute_path(working_directory, &ctx.bundler_options.outdir);
    add_documents(&project.directory, output_files);
    add_types_of_style_sheets(already_in_outdir, output_files);
    let request = PackageRequest {
        project: &project,
        outdir: &outdir,
        outdir_as_written: &ctx.bundler_options.outdir,
        root_directory,
        is_commonjs: ctx.bundler_options.output_format == Format::Cjs,
        compiler_options,
        already_in_outdir,
    };
    match write_package_json(&request, output_files, log) {
        Ok(text) => output_files.push(asset_output_file(b"package.json".to_vec(), text)),
        Err(error) => {
            Output::err_generic("failed to write package.json: {}", (error.name(),));
            Global::exit(1);
        }
    }
}

pub(super) fn find_documents(project_directory: &[u8]) -> Vec<Vec<u8>> {
    let Ok(fd) = bun_sys::open_dir_for_iteration(bun_core::Fd::cwd(), project_directory) else {
        return Vec::new();
    };
    let directory = bun_sys::Dir { fd };
    let mut entries = bun_sys::dir_iterator::iterate(directory.fd);
    let mut names: Vec<Vec<u8>> = Vec::new();
    while let Ok(Some(entry)) = entries.next() {
        let name = entry.name.slice_u8();
        if entry.kind == bun_sys::FileKind::File && is_document(name) {
            names.push(name.to_vec());
        }
    }
    names.shared_sort();
    names
}

fn add_documents(project_directory: &[u8], output_files: &mut Vec<OutputFile>) {
    for name in find_documents(project_directory) {
        let path = Path::from_parts(&[project_directory, &name]);
        if let Ok(bytes) = bun_sys::File::read_from(bun_core::Fd::cwd(), &path) {
            output_files.push(asset_output_file(name, bytes));
        }
    }
}

/// TypeScript has to resolve `import "package/index.css"` too.
fn add_types_of_style_sheets(already_in_outdir: &[Vec<u8>], output_files: &mut Vec<OutputFile>) {
    let mut paths: Vec<Vec<u8>> = output_files.iter().map(posix_dest_path).collect();
    paths.extend_from_slice(already_in_outdir);
    let style_sheets = output_files.iter().filter(|it| it.loader == Loader::Css);
    let types = style_sheets.map(|it| types_of_style_sheet(&posix_dest_path(it)));
    let mut added: Vec<OutputFile> = (types.filter(|it| !paths.contains(it)))
        .map(|it| declaration_output_file(it, b"export {};\n".to_vec()))
        .collect();
    output_files.append(&mut added);
}

fn types_of_style_sheet(path: &[u8]) -> Vec<u8> {
    [path, b".d.ts"].concat()
}

pub(super) fn is_document(file_name: &[u8]) -> bool {
    DOCUMENT_NAMES.iter().any(|name| {
        let Some((start, extension)) = file_name.split_at_checked(name.len()) else {
            return false;
        };
        start.eq_ignore_ascii_case(name) && matches!(extension, [] | [b'.', ..])
    })
}

struct ExportedFile {
    subpath: Vec<u8>,
    /// Empty for the style sheet of a module.
    source: Vec<u8>,
    output: Vec<u8>,
    declarations: Option<Vec<u8>>,
    typed: Option<Vec<u8>>,
}

impl ExportedFile {
    fn is_css(&self) -> bool {
        self.output.ends_with(b".css")
    }

    /// `output` as another tool would have named it.
    fn output_as_named(&self) -> Vec<u8> {
        let source = to_portable(without_extension(&self.source));
        strings::split(&source, b"/").fold(self.output.clone(), |output, name| {
            let mut written = name.to_vec();
            make_output_path_portable(&mut written);
            match written == name {
                true => output,
                false => (strings::split(&output, &written).collect::<Vec<_>>()).join(name),
            }
        })
    }
}

fn posix_dest_path(file: &OutputFile) -> Vec<u8> {
    let mut path = bun_paths::without_leading_dot_slash(&file.dest_path).to_vec();
    to_portable_in_place::<u8>(&mut path);
    path
}

fn without_extension(path: &[u8]) -> &[u8] {
    &path[..path.len() - bun_paths::extension(path).len()]
}

fn without_javascript_extension(path: &[u8]) -> &[u8] {
    path.strip_suffix(b".js").unwrap_or(path)
}

fn subpath_of(path: &[u8]) -> Vec<u8> {
    let stem = without_extension(path);
    match stem.strip_suffix(b"index") {
        Some([]) => b".".to_vec(),
        Some([folder @ .., b'/']) => [&b"./"[..], folder].concat(),
        _ => [&b"./"[..], stem].concat(),
    }
}

fn find_exported_files(
    request: &PackageRequest<'_>,
    output_files: &[OutputFile],
) -> Vec<ExportedFile> {
    let declarations = output_files.iter().filter(|file| is_declaration_file(file));
    let declarations: Vec<Vec<u8>> = declarations.map(posix_dest_path).collect();
    let typed_files = output_files.iter().filter(|file| is_typed_file(file));
    let typed_files: Vec<Vec<u8>> = typed_files.map(posix_dest_path).collect();
    let entry_points = output_files.iter().filter(|file| {
        file.output_kind == OutputKind::EntryPoint && file.loader.is_javascript_like()
    });
    let files = entry_points.map(|file| (file.src_path.to_vec(), posix_dest_path(file)));
    let mut exported = with_subpaths(files.collect(), request.root_directory);
    for file in &mut exported {
        let (stem, extension) = declaration_path_beside(&file.output);
        file.declarations = Some([stem, extension].concat()).filter(|it| declarations.contains(it));
        file.typed = typed_path_beside(&file.output).filter(|it| typed_files.contains(it));
    }
    let style_sheets = output_files.iter().filter(|it| it.loader == Loader::Css);
    let mut style_sheets: Vec<ExportedFile> = style_sheets
        .map(|file| {
            let output = posix_dest_path(file);
            let in_root =
                bun_paths::strip_prefix(&file.src_path, request.root_directory).map(to_portable);
            let stem = without_extension(in_root.as_deref().unwrap_or(&output));
            ExportedFile {
                subpath: [b"./", stem, b".css"].concat(),
                source: match file.input_loader {
                    Loader::Css => file.src_path.to_vec(),
                    _ => Vec::new(),
                },
                declarations: Some(types_of_style_sheet(&output)),
                typed: None,
                output,
            }
        })
        .collect();
    style_sheets.shared_sort_by(|a, b| (&a.subpath, &a.output).cmp(&(&b.subpath, &b.output)));
    exported.append(&mut style_sheets);
    exported
}

/// `files`: each entry point, and the JavaScript that's written for it.
fn with_subpaths(files: Vec<(Vec<u8>, Vec<u8>)>, root_directory: &[u8]) -> Vec<ExportedFile> {
    let mut exported: Vec<ExportedFile> = (files.into_iter())
        .map(|(source, output)| {
            // `--entry-naming` can add a folder or a hash.
            let in_root = bun_paths::strip_prefix(&source, root_directory).map(to_portable);
            ExportedFile {
                subpath: subpath_of(in_root.as_deref().unwrap_or(&output)),
                declarations: None,
                typed: None,
                output,
                source,
            }
        })
        .collect();
    if let [only] = &mut exported[..] {
        only.subpath = b".".to_vec();
    }
    exported.shared_sort_by(|a, b| a.subpath.cmp(&b.subpath));
    exported
}

/// What `add_package_files` is going to export.
#[cold]
pub(crate) fn own_package(ctx: &ContextData, root_directory: &[u8]) -> OwnPackage {
    let working_directory = ctx.args.absolute_working_dir.as_deref().unwrap_or_default();
    let project = Project::find(working_directory);
    let arena = Arena::new();
    let existing = project.parse_package_json(&arena).ok().flatten();
    let mut flexible_peers: Vec<Box<[u8]>> = Vec::new();
    if let Some(peers) = existing.as_ref().and_then(|it| it.get(b"peerDependencies")) {
        peers.for_each_property(|name, _, range| {
            if !range
                .as_utf8_string_literal()
                .is_some_and(has_one_major_version)
            {
                flexible_peers.push(name.into());
            }
        });
    }
    let mut dependencies: Vec<Box<[u8]>> = Vec::new();
    for field in EXTERNAL_PACKAGE_FIELDS {
        if let Some(packages) = existing.as_ref().and_then(|it| it.get(field)) {
            packages.for_each_property(|name, _, _| dependencies.push(name.into()));
        }
    }
    // The others are named by `--external` too.
    dependencies.retain(|name| ctx.args.external.iter().filter(|it| *it == name).count() == 1);
    let name = existing.as_ref().and_then(|it| it.get(b"name"));
    let name = name.as_ref().and_then(Expr::as_utf8_string_literal);
    let (Some(existing), Some(name @ [_, ..])) = (&existing, name) else {
        return OwnPackage {
            flexible_peers,
            dependencies,
            ..Default::default()
        };
    };
    let modules = (ctx.args.entry_points.iter()).filter(|it| !it.ends_with(b".css"));
    let files = modules.map(|it| {
        let source = real_path(&absolute_path(working_directory, it));
        let in_root = Path::relative(root_directory, &source).into_portable();
        let stem = without_extension(&in_root);
        let parts: [(&[u8], &[u8]); 3] = [
            (b"[dir]", bun_paths::dirname(stem).unwrap_or_default()),
            (b"[name]", bun_paths::basename(stem)),
            (b"[ext]", b"js"),
        ];
        let naming = ctx.bundler_options.entry_naming.to_vec();
        let javascript = parts
            .into_iter()
            .fold(naming, |naming, (placeholder, part)| {
                let rest: Vec<&[u8]> = strings::split(&naming, placeholder).collect();
                rest.join(part)
            });
        let mut javascript = Path::join(&[b".", &javascript]).into_portable().to_vec();
        make_output_path_portable(&mut javascript);
        (source, javascript)
    });
    let exported = with_subpaths(files.collect(), root_directory);
    let written = WrittenFiles {
        json: JsonBuilder { arena: &arena },
        exported: &exported,
        project_directory: &project.directory,
        outdir: &absolute_path(working_directory, &ctx.bundler_options.outdir),
        is_commonjs: ctx.bundler_options.output_format == Format::Cjs,
    };
    let mut warnings = Warnings {
        log: &mut Log::init(),
        package_json: Vec::new(),
        added: Vec::new(),
    };
    let written = written.write_exports(Some(existing), &mut warnings);
    let exports = written.subpaths.iter().map(|(subpath, file)| OwnExport {
        specifier: [name, &subpath[1..]].concat().into(),
        entry_point: exported[*file].source[..].into(),
        has_conditions: written.with_conditions.contains(subpath),
    });
    OwnPackage {
        name: name.into(),
        directory: (authored_exports(existing).is_none()).then(|| project.directory[..].into()),
        exports: exports.collect(),
        flexible_peers,
        dependencies,
    }
}

/// `^1.2.3`, `~1.2` or `1.x`
fn has_one_major_version(range: &[u8]) -> bool {
    matches!(range, [b'^' | b'~', b'0'..=b'9', ..] | [b'0'..=b'9', ..])
        && strings::index_of_any(range, b" |").is_none()
}

#[derive(Copy, Clone)]
struct JsonBuilder<'a> {
    arena: &'a Arena,
}

impl JsonBuilder<'_> {
    fn string(self, value: &[u8]) -> Expr {
        let value = E::String::init(self.arena.alloc_slice_copy(value));
        Expr::init(value, Loc::EMPTY)
    }

    fn relative_path(self, path: &[u8]) -> Expr {
        self.string(&[&b"./"[..], path].concat())
    }

    fn object(self, object: E::Object) -> Expr {
        Expr::init(object, Loc::EMPTY)
    }

    fn compiler_option(self, value: &Json) -> Expr {
        match value {
            Json::Bool(value) => Expr::init(E::Boolean { value: *value }, Loc::EMPTY),
            Json::Array(items) => self.array(items.iter().map(|it| self.compiler_option(it))),
            _ => self.string(value.as_str().unwrap_or_default()),
        }
    }

    fn array(self, items: impl Iterator<Item = Expr>) -> Expr {
        let mut array = E::Array::default();
        items.for_each(|it| array.push(self.arena, it).unwrap_or_oom());
        Expr::init(array, Loc::EMPTY)
    }

    fn put(self, object: &mut E::Object, key: &[u8], value: Expr) {
        let key = self.arena.alloc_slice_copy(key);
        object.put(self.arena, key, value).unwrap_or_oom();
    }

    fn copy_fields(self, from: Option<&Expr>, fields: &[&[u8]], to: &mut E::Object) {
        for &field in fields {
            if let Some(value) = from.and_then(|from| from.get(field)) {
                self.put(to, field, value);
            }
        }
    }
}

struct Warnings<'a> {
    log: &'a mut Log,
    package_json: Vec<u8>,
    /// A pattern in `exports` would get the same for each file. These are the subpath and the conditions.
    added: Vec<(Vec<u8>, Vec<u8>)>,
}

impl Warnings<'_> {
    fn add(&mut self, what_is_missing: fmt::Arguments<'_>) {
        let package_json = BStr::new(&self.package_json);
        self.log.add_warning_fmt(
            None,
            Loc::EMPTY,
            format_args!("{package_json} {what_is_missing}"),
        );
    }

    fn is_new(&mut self, subpath: &[u8], conditions: &[u8]) -> bool {
        let about = (subpath.to_vec(), conditions.to_vec());
        let is_new = !self.added.contains(&about);
        self.added.extend(is_new.then_some(about));
        is_new
    }

    fn add_omitted_conditions(&mut self, subpath: &[u8], omitted: &[OmittedTarget]) {
        let Some(first) = omitted.first() else {
            return;
        };
        let conditions = first.conditions.join(&b"\" > \""[..]);
        if !self.is_new(subpath, &conditions) {
            return;
        }
        let (conditions, subpath) = (BStr::new(&conditions), BStr::new(subpath));
        let target = BStr::new(&first.target);
        match omitted.len() {
            1 => self.add(format_args!(
                "has no \"{conditions}\" condition for \"{subpath}\", because this build doesn't write {target}"
            )),
            count => self.add(format_args!(
                "is missing {count} conditions for \"{subpath}\" (the first is \"{conditions}\"), because this build doesn't write {target}"
            )),
        }
    }

    fn add_omitted_null(&mut self, subpath: &[u8], condition: &[u8]) {
        if !self.is_new(subpath, condition) {
            return;
        }
        self.add(format_args!(
            "has no \"{}\": null for \"{}\", because TypeScript would find no types",
            BStr::new(condition),
            BStr::new(subpath)
        ));
    }

    fn add_omitted_export(&mut self, subpath: &[u8]) {
        self.add(format_args!(
            "has no \"{}\" export, because no entry point builds it",
            BStr::new(subpath)
        ));
    }

    fn add_omitted_executable(&mut self, name: &[u8], written: &[u8]) {
        self.add(format_args!(
            "has no \"{}\" bin, because {} is not an entry point",
            BStr::new(name),
            BStr::new(written)
        ));
    }
}

#[derive(Clone)]
enum KeptExport {
    File(usize),
    DeclarationsOf(usize),
    Conditions(Vec<(Vec<u8>, KeptExport)>),
    Null,
}

impl KeptExport {
    fn files(&self) -> Vec<usize> {
        match self {
            Self::File(file) | Self::DeclarationsOf(file) => vec![*file],
            Self::Conditions(members) => members.iter().flat_map(|it| it.1.files()).collect(),
            Self::Null => Vec::new(),
        }
    }

    /// Where the search ends.
    fn target(&self, conditions: &[&[u8]]) -> Option<&KeptExport> {
        let Self::Conditions(members) = self else {
            return Some(self);
        };
        (members.iter().filter(|it| conditions.contains(&&it.0[..])))
            .find_map(|it| it.1.target(conditions))
    }

    fn resolve(&self, conditions: &[&[u8]]) -> Option<usize> {
        self.target(conditions)?.files().first().copied()
    }

    /// Removes the `null` where the search ends, and returns its condition.
    fn remove_null(&mut self, conditions: &[&[u8]]) -> Option<Vec<u8>> {
        let Self::Conditions(members) = self else {
            return None;
        };
        let at = (members.iter()).position(|(condition, inner)| {
            conditions.contains(&&condition[..]) && inner.target(conditions).is_some()
        })?;
        match &mut members[at].1 {
            Self::Null => Some(members.remove(at).0),
            inner => inner.remove_null(conditions),
        }
    }

    fn has_null(&self) -> bool {
        match self {
            Self::Conditions(members) => members.iter().any(|it| it.1.has_null()),
            other => matches!(other, Self::Null),
        }
    }

    fn simplified(self) -> KeptExport {
        match &self.files()[..] {
            [first, rest @ ..] if rest.iter().all(|it| it == first) && !self.has_null() => {
                Self::File(*first)
            }
            _ => self,
        }
    }

    /// What the tools get that none of the conditions is for.
    fn fallback(&self) -> Option<(Vec<u8>, KeptExport)> {
        let default = |file: usize| (b"default".to_vec(), Self::File(file));
        match (self.resolve(&NODE_IMPORT), self.target(&NODE_REQUIRE)) {
            (Some(_), Some(_)) if self.resolve(&BUNDLER).is_some() => None,
            (Some(imported), Some(_)) => {
                let file = self.resolve(&BROWSER).unwrap_or(imported);
                Some((b"types".to_vec(), Self::DeclarationsOf(file)))
            }
            (Some(file), None) => Some(default(file)),
            (None, _) => (self.resolve(&NODE_REQUIRE))
                .or_else(|| self.files().last().copied())
                .map(default),
        }
    }

    /// `rest` is where the search goes on if no condition matches. TypeScript also goes on if a file is missing,
    /// which is a bug that nothing should look like it depends on.
    fn followed_by(self, rest: &[(Vec<u8>, KeptExport)]) -> KeptExport {
        let Self::Conditions(members) = self else {
            return self;
        };
        let mut all = rest.to_vec();
        for (condition, inner) in members.into_iter().rev() {
            let after = all.iter().filter_map(|(next, target)| {
                let next = match (&condition[..], &next[..]) {
                    (b"import", b"require") | (b"require", b"import") => return None,
                    (holds, next) if holds == next => b"default",
                    (_, next) => next,
                };
                Some((next.to_vec(), target.clone()))
            });
            let inner = inner.followed_by(&after.collect::<Vec<_>>());
            all.retain(|it| it.0 != condition);
            all.insert(0, (condition, inner));
        }
        let default = all.iter().position(|it| it.0 == b"default");
        all.truncate(default.map_or(all.len(), |at| at + 1));
        Self::Conditions(all)
    }
}

struct OmittedTarget {
    conditions: Vec<Vec<u8>>,
    target: Vec<u8>,
}

struct WrittenExports {
    exports: E::Object,
    /// The file for the tools that don't read `exports`.
    subpaths: Vec<(Vec<u8>, usize)>,
    /// Those that lead to several files.
    with_conditions: Vec<Vec<u8>>,
    main: Option<usize>,
}

struct WrittenFiles<'a> {
    json: JsonBuilder<'a>,
    exported: &'a [ExportedFile],
    project_directory: &'a [u8],
    outdir: &'a [u8],
    is_commonjs: bool,
}

impl WrittenFiles<'_> {
    // The project's package.json names a source file, or what this build makes of it.
    fn find(&self, written: &[u8]) -> Option<usize> {
        let path = absolute_path(self.project_directory, &from_portable(written));
        let output = self.path_in_outdir(&path).map(|mut output| {
            make_output_path_portable(&mut output);
            output
        });
        let find = |output: Option<&Vec<u8>>| {
            (self.exported.iter()).position(|it| it.source == path || output == Some(&it.output))
        };
        find(output.as_ref()).or_else(|| {
            let mut output = output?;
            rename_css_module(&mut output);
            find(Some(&output))
        })
    }

    fn path_in_outdir(&self, path: &[u8]) -> Option<Vec<u8>> {
        let below = |path: &[u8], outdir: &[u8]| {
            bun_paths::strip_prefix(path, outdir).map(|it| to_portable(it).to_vec())
        };
        below(path, self.outdir).or_else(|| {
            let folder = real_path(bun_paths::dirname(path)?);
            let path = Path::from_parts(&[&folder, bun_paths::basename(path)]);
            below(&path, &real_path(self.outdir))
        })
    }

    /// Another tool wrote the JavaScript that `authored` names, from the entry point beside its types.
    fn find_by_types(&self, authored: &Expr) -> Option<usize> {
        if let Some(written) = authored.as_utf8_string_literal() {
            let path = absolute_path(self.project_directory, &from_portable(written));
            return (self.exported.iter())
                .position(|it| declaration_file_beside(&it.source).is_some_and(|it| it == path));
        }
        let mut found = None;
        authored.for_each_property(|_, _, inner| {
            found = found.or_else(|| self.find_by_types(&inner));
        });
        found
    }

    fn find_main(&self, existing: &Expr) -> Option<usize> {
        let code = [&b"module"[..], b"main"].into_iter();
        let types = [&b"types"[..], b"typings"].into_iter();
        (code.filter_map(|it| existing.get(it)))
            .find_map(|it| self.find(it.as_utf8_string_literal()?))
            .or_else(|| {
                (types.filter_map(|it| existing.get(it))).find_map(|it| self.find_by_types(&it))
            })
    }

    fn conditions_of(&self, file: usize) -> Expr {
        let file = &self.exported[file];
        let mut conditions = E::Object::default();
        if let Some(typed) = &file.typed {
            let typed = self.json.relative_path(typed);
            self.json.put(&mut conditions, AOT_CONDITION, typed);
        }
        if let Some(declarations) = &file.declarations {
            let declarations = self.json.relative_path(declarations);
            self.json.put(&mut conditions, b"types", declarations);
        }
        let output = self.json.relative_path(&file.output);
        self.json.put(&mut conditions, b"default", output);
        self.json.object(conditions)
    }

    fn written_as(&self, kept: &KeptExport) -> Option<Expr> {
        match kept {
            KeptExport::File(file) => Some(self.conditions_of(*file)),
            KeptExport::DeclarationsOf(file) => {
                let declarations = self.exported[*file].declarations.as_ref();
                declarations.map(|it| self.json.relative_path(it))
            }
            KeptExport::Conditions(members) => {
                let mut conditions = E::Object::default();
                for (condition, inner) in members {
                    if let Some(inner) = self.written_as(inner) {
                        self.json.put(&mut conditions, condition, inner);
                    }
                }
                Some(self.json.object(conditions))
            }
            KeptExport::Null => Some(Expr::init(E::Null, Loc::EMPTY)),
        }
    }

    fn keep(
        &self,
        authored: &Expr,
        under: &mut Vec<Vec<u8>>,
        omitted: &mut Vec<OmittedTarget>,
    ) -> Option<KeptExport> {
        if let Some(target) = authored.as_utf8_string_literal() {
            let Some(file) = self.find(target) else {
                omitted.push(OmittedTarget {
                    conditions: under.clone(),
                    target: target.to_vec(),
                });
                return None;
            };
            return Some(KeptExport::File(file));
        }
        if matches!(authored.data, ExprData::ENull(_)) {
            return Some(KeptExport::Null);
        }
        if let Some(mut fallbacks) = authored.as_array() {
            let mut null = None;
            while let Some(fallback) = fallbacks.next() {
                match self.keep(&fallback, under, omitted) {
                    Some(KeptExport::Null) => null = Some(KeptExport::Null),
                    Some(kept) => return Some(kept),
                    None => {}
                }
            }
            return null;
        }
        let mut kept: Vec<(Vec<u8>, KeptExport)> = Vec::new();
        authored.for_each_property(|condition, _, inner| {
            if condition == b"types" || condition.starts_with(b"types@") {
                return;
            }
            under.push(condition.to_vec());
            if let Some(inner) = self.keep(&inner, under, omitted) {
                kept.push((condition.to_vec(), inner));
            }
            under.pop();
        });
        (!kept.is_empty()).then(|| KeptExport::Conditions(kept).simplified())
    }

    /// The types have to resolve for all that can load the format of the package.
    fn without_nulls_for_node(
        &self,
        mut kept: KeptExport,
        subpath: &[u8],
        warnings: &mut Warnings<'_>,
    ) -> KeptExport {
        let required = self.is_commonjs.then_some(&NODE_REQUIRE[..]);
        for conditions in [&NODE_IMPORT[..], &BUNDLER].into_iter().chain(required) {
            while let Some(condition) = kept.remove_null(conditions) {
                warnings.add_omitted_null(subpath, &condition);
            }
        }
        kept.simplified()
    }

    /// What `*` stands for where a target in `authored` names a file of the build.
    fn matches_of(&self, authored: &Expr, matches: &mut Vec<Vec<u8>>) {
        if let Some(mut fallbacks) = authored.as_array() {
            while let Some(fallback) = fallbacks.next() {
                self.matches_of(&fallback, matches);
            }
        }
        authored.for_each_property(|_, _, inner| self.matches_of(&inner, matches));
        let Some(target) = authored.as_utf8_string_literal() else {
            return;
        };
        let pattern = Path::join(&[&from_portable(target)]).into_portable();
        let in_outdir = absolute_path(self.project_directory, &from_portable(target));
        let in_outdir = self.path_in_outdir(&in_outdir);
        for file in self.exported {
            let output = absolute_path(self.outdir, &file.output_as_named());
            let types = declaration_file_beside(&file.source).unwrap_or_default();
            let matched = [&output, &file.source, &types].into_iter().find_map(|it| {
                let path = bun_paths::strip_prefix(it, self.project_directory)?;
                match_of_stars(&pattern, &to_portable(path))
            });
            let matched =
                matched.or_else(|| match_of_stars(in_outdir.as_ref()?, &file.output_as_named()));
            matches.extend(matched.filter(|it| !it.is_empty() && !matches.contains(it)));
        }
    }

    fn with_match(&self, authored: &Expr, matched: &[u8]) -> Expr {
        if let Some(target) = authored.as_utf8_string_literal() {
            return self.json.string(&replace_stars(target, matched));
        }
        if let Some(mut fallbacks) = authored.as_array() {
            let fallbacks = core::iter::from_fn(|| fallbacks.next());
            return (self.json).array(fallbacks.map(|it| self.with_match(&it, matched)));
        }
        if !authored.is_object() {
            return *authored;
        }
        let mut conditions = E::Object::default();
        authored.for_each_property(|condition, _, inner| {
            let inner = self.with_match(&inner, matched);
            self.json.put(&mut conditions, condition, inner);
        });
        self.json.object(conditions)
    }

    /// `"./*": "./src/*.ts"` is `"./a": "./src/a.ts"` and so on, for what is built. Each comes with its key.
    fn without_patterns<'k>(
        &self,
        authored: &'k [(Vec<u8>, Expr)],
    ) -> Vec<(&'k [u8], Vec<u8>, Expr)> {
        let keys: Vec<&[u8]> = authored.iter().map(|it| &it.0[..]).collect();
        let mut all = Vec::new();
        for (index, (key, targets)) in authored.iter().enumerate() {
            let mut matches = Vec::new();
            if strings::count_char(key, b'*') == 1 {
                self.matches_of(targets, &mut matches);
            }
            if matches.is_empty() {
                all.push((&key[..], key.clone(), *targets));
            }
            for matched in matches {
                let subpath = replace_stars(key, &matched);
                if chosen_key(&keys, &subpath) == Some(index) && !is_typescript_file_name(&subpath)
                {
                    all.push((key, subpath, self.with_match(targets, &matched)));
                }
            }
        }
        all
    }

    fn write_exports(
        &self,
        existing: Option<&Expr>,
        warnings: &mut Warnings<'_>,
    ) -> WrittenExports {
        let mut exports = E::Object::default();
        let mut is_in_exports = vec![false; self.exported.len()];
        let (mut subpaths, mut with_conditions) = (Vec::new(), Vec::new());
        let mut omitted_subpaths: Vec<Vec<u8>> = Vec::new();
        let mut keys: Vec<(Vec<u8>, bool)> = Vec::new();
        let authored = existing.and_then(authored_exports);
        let authored_subpaths = authored_subpaths(authored);
        let mut exports_package_json = None;
        for (key, subpath, authored) in self.without_patterns(&authored_subpaths) {
            if subpath == b"./package.json" {
                exports_package_json = Some(!matches!(authored.data, ExprData::ENull(_)));
                continue;
            }
            let mut omitted = Vec::new();
            let kept = self.keep(&authored, &mut Vec::new(), &mut omitted);
            let (kept, nulls) = match kept {
                Some(kept) if kept.files().is_empty() => (None, true),
                kept => (kept, false),
            };
            let is_closed = nulls && omitted.is_empty();
            keys.push((subpath.clone(), is_closed));
            if is_closed {
                continue;
            }
            let Some(kept) = kept.or_else(|| {
                omitted.clear();
                self.find_by_types(&authored).map(KeptExport::File)
            }) else {
                omitted_subpaths.push(subpath);
                continue;
            };
            let kept = self.without_nulls_for_node(kept, key, warnings);
            omitted.retain(|target| !target.conditions.is_empty());
            warnings.add_omitted_conditions(key, &omitted);
            for file in kept.files() {
                is_in_exports[file] |= key == subpath;
            }
            if !matches!(kept, KeptExport::File(_)) {
                with_conditions.push(subpath.clone());
            }
            let fallback = kept.fallback();
            let kept = kept.followed_by(fallback.as_slice());
            if let Some(written) = self.written_as(&kept) {
                self.json.put(&mut exports, &subpath, written);
            }
            let in_node = match self.is_commonjs {
                true => kept.resolve(&NODE_REQUIRE),
                false => kept.resolve(&NODE_IMPORT),
            };
            subpaths.extend(in_node.map(|file| (subpath, file)));
        }
        let mut files = self.exported.iter().zip(&is_in_exports);
        if (authored.is_none() || omitted_subpaths.iter().any(|it| it == b"."))
            && !files.any(|(file, is_in_exports)| file.subpath == b"." && !is_in_exports)
            && let Some(main) = existing.and_then(|it| self.find_main(it))
        {
            self.json.put(&mut exports, b".", self.conditions_of(main));
            subpaths.push((b".".to_vec(), main));
        }
        for (index, file) in self.exported.iter().enumerate() {
            // `a.ts` and `a/index.ts`
            let by_output = match file.is_css() {
                true => [b"./", &file.output[..]].concat(),
                false => [b"./", without_extension(&file.output)].concat(),
            };
            let mut free = [&file.subpath, &by_output].into_iter();
            let subpath = free.find(|it| !exports.has_property(it) && !is_closed(&keys, it));
            let is_left_out = is_in_exports[index] || is_closed(&keys, &file.subpath);
            if let Some(subpath) = subpath.filter(|_| !is_left_out) {
                self.json
                    .put(&mut exports, subpath, self.conditions_of(index));
                subpaths.push((subpath.clone(), index));
            }
        }
        for subpath in &omitted_subpaths {
            if !exports.has_property(subpath) {
                warnings.add_omitted_export(subpath);
            }
        }
        if exports_package_json.unwrap_or_else(|| !is_closed(&keys, b"./package.json")) {
            let package_json = self.json.string(b"./package.json");
            self.json.put(&mut exports, b"./package.json", package_json);
        }
        let root = subpaths.iter().find(|it| it.0 == b".").map(|it| it.1);
        let modules = subpaths.iter().map(|it| it.1);
        let first = modules.filter(|&it| !self.exported[it].is_css()).min();
        WrittenExports {
            exports,
            main: root.or_else(|| first.filter(|_| !is_closed(&keys, b"."))),
            subpaths,
            with_conditions,
        }
    }

    /// With `"moduleResolution": "node10"` a subpath is the path of a file, unless this says otherwise.
    fn write_types_versions(&self, subpaths: &[(Vec<u8>, usize)], package: &mut E::Object) {
        let mut paths = E::Object::default();
        for (subpath, file) in subpaths {
            let declarations = self.exported[*file].declarations.as_ref();
            let (Some(name), Some(declarations)) = (subpath.strip_prefix(b"./"), declarations)
            else {
                continue;
            };
            let exists = |path: &[u8]| {
                (self.exported.iter()).any(|it| it.declarations.as_deref() == Some(path))
            };
            let found = [
                [without_javascript_extension(name), b".d.ts"].concat(),
                [name, b"/index.d.ts"].concat(),
            ];
            if found.iter().find(|it| exists(it)) != Some(declarations) {
                let target = self.json.relative_path(declarations);
                let targets = self.json.array([target].into_iter());
                self.json.put(&mut paths, name, targets);
            }
        }
        let paths = self.json.object(paths);
        if paths.property_count() > 0 {
            let mut versions = E::Object::default();
            self.json.put(&mut versions, b"*", paths);
            (self.json).put(package, b"typesVersions", self.json.object(versions));
        }
    }

    fn write_executables(
        &self,
        existing: &Expr,
        package: &mut E::Object,
        warnings: &mut Warnings<'_>,
    ) {
        let Some(bin) = existing.get(b"bin") else {
            return;
        };
        let built_from = |written: &[u8]| -> Option<Expr> {
            let file = &self.exported[self.find(written)?];
            Some(self.json.relative_path(&file.output))
        };
        if let Some(written) = bin.as_utf8_string_literal() {
            match built_from(written) {
                Some(javascript) => self.json.put(package, b"bin", javascript),
                None => {
                    let name = existing.get(b"name");
                    let name = name.as_ref().and_then(Expr::as_utf8_string_literal);
                    let name = name.map_or(&b""[..], without_scope);
                    warnings.add_omitted_executable(name, written);
                }
            }
            return;
        }
        let mut executables = E::Object::default();
        bin.for_each_property(|name, _, written| {
            let Some(written) = written.as_utf8_string_literal() else {
                return;
            };
            match built_from(written) {
                Some(javascript) => self.json.put(&mut executables, name, javascript),
                None => warnings.add_omitted_executable(name, written),
            }
        });
        let executables = self.json.object(executables);
        if executables.property_count() > 0 {
            self.json.put(package, b"bin", executables);
        }
    }
}

fn replace_stars(pattern: &[u8], matched: &[u8]) -> Vec<u8> {
    let parts: Vec<&[u8]> = strings::split(pattern, b"*").collect();
    parts.join(matched)
}

/// What `replace_stars` makes `path` with.
fn match_of_stars(pattern: &[u8], path: &[u8]) -> Option<Vec<u8>> {
    let (start, _) = strings::split_once_char(pattern, b'*')?;
    let stars = strings::count_char(pattern, b'*');
    let length = path.len().checked_sub(pattern.len() - stars)? / stars;
    let matched = path.get(start.len()..start.len() + length)?;
    (replace_stars(pattern, matched) == path).then(|| matched.to_vec())
}

/// The key of `exports` that Node.js chooses for `subpath`.
fn chosen_key(keys: &[&[u8]], subpath: &[u8]) -> Option<usize> {
    let patterns = keys.iter().enumerate().filter_map(|(index, key)| {
        let (start, end) = strings::split_once_char(key, b'*')?;
        let is_match = subpath.strip_prefix(start)?.len() > end.len() && subpath.ends_with(end);
        is_match.then_some((start.len(), end.len(), index))
    });
    (keys.iter().position(|it| *it == subpath)).or_else(|| Some(patterns.max()?.2))
}

/// `keys`: those of `exports`, and whether they lead to `null`.
fn is_closed(keys: &[(Vec<u8>, bool)], subpath: &[u8]) -> bool {
    let names: Vec<&[u8]> = keys.iter().map(|it| &it.0[..]).collect();
    (chosen_key(&names, subpath).or_else(|| chosen_key(&names, &[subpath, b".js"].concat())))
        .is_some_and(|it| keys[it].1)
}

/// An entry of `files` is a glob. `?` is the escape that all package managers read.
pub(super) fn pattern_for(path: &[u8]) -> Vec<u8> {
    let is_special = |(at, byte): (usize, u8)| match byte {
        b'[' | b']' | b'{' | b'}' | b'(' | b')' | b'\\' => true,
        b'!' | b'#' => at == 0,
        _ => false,
    };
    (path.iter().copied().enumerate())
        .map(|it| if is_special(it) { b'?' } else { it.1 })
        .collect()
}

fn authored_exports(existing: &Expr) -> Option<Expr> {
    (existing.get(b"exports")).filter(|it| !matches!(it.data, ExprData::ENull(_)))
}

// `"exports"` is a map of subpaths, or else what `"."` stands for.
fn authored_subpaths(authored: Option<Expr>) -> Vec<(Vec<u8>, Expr)> {
    let Some(authored) = authored else {
        return Vec::new();
    };
    let mut members: Vec<(Vec<u8>, Expr)> = Vec::new();
    authored.for_each_property(|key, _, value| members.push((key.to_vec(), value)));
    let has_subpaths = authored.is_object() && members.iter().all(|it| it.0.starts_with(b"."));
    match has_subpaths {
        true => members,
        false => vec![(b".".to_vec(), authored)],
    }
}

fn without_scope(package_name: &[u8]) -> &[u8] {
    match bun_core::strings::last_index_of_char(package_name, b'/') {
        Some(slash) if package_name.starts_with(b"@") => &package_name[slash + 1..],
        _ => package_name,
    }
}

pub(super) fn valid_package_name(folder: &[u8]) -> Vec<u8> {
    let mut name: Vec<u8> = folder
        .iter()
        .map(|byte| match byte.to_ascii_lowercase() {
            byte @ (b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.') => byte,
            _ => b'-',
        })
        .skip_while(|byte| matches!(byte, b'.' | b'_' | b'-'))
        .collect();
    name.truncate(MAX_PACKAGE_NAME_LENGTH);
    match name.is_empty() {
        true => b"package".to_vec(),
        false => name,
    }
}

pub(super) fn write_package_json(
    request: &PackageRequest<'_>,
    output_files: &[OutputFile],
    log: &mut Log,
) -> Result<Vec<u8>, bun_js_printer::Error> {
    bun_ast::initialize_store();
    let arena = Arena::new();
    let json = JsonBuilder { arena: &arena };
    let existing = request.project.parse_package_json(&arena).ok().flatten();
    let exported = find_exported_files(request, output_files);
    let written = WrittenFiles {
        json,
        exported: &exported,
        project_directory: &request.project.directory,
        outdir: request.outdir,
        is_commonjs: request.is_commonjs,
    };
    let mut warnings = Warnings {
        log,
        package_json: [request.outdir_as_written, b"/package.json"].concat(),
        added: Vec::new(),
    };

    let mut package = E::Object::default();
    json.copy_fields(existing.as_ref(), &FIELDS_COPIED_FIRST, &mut package);
    if !package.has_property(b"name") {
        let folder = bun_paths::basename(&request.project.directory);
        json.put(
            &mut package,
            b"name",
            json.string(&valid_package_name(folder)),
        );
    }
    if !package.has_property(b"version") {
        json.put(&mut package, b"version", json.string(b"0.0.0"));
    }

    let module_type: &[u8] = match request.is_commonjs {
        true => b"commonjs",
        false => b"module",
    };
    json.put(&mut package, b"type", json.string(module_type));
    let WrittenExports {
        exports,
        subpaths,
        main,
        ..
    } = written.write_exports(existing.as_ref(), &mut warnings);
    if let Some(main) = main.map(|it| &exported[it]) {
        let output = json.relative_path(&main.output);
        json.put(&mut package, b"main", output);
        if !request.is_commonjs {
            json.put(&mut package, b"module", output);
        }
        if let Some(declarations) = &main.declarations {
            json.put(&mut package, b"types", json.relative_path(declarations));
        }
    }
    written.write_types_versions(&subpaths, &mut package);
    json.put(&mut package, b"exports", json.object(exports));
    if !request.compiler_options.is_empty() {
        let mut compiler_options = E::Object::default();
        for (name, value) in request.compiler_options {
            json.put(&mut compiler_options, name, json.compiler_option(value));
        }
        let compiler_options = json.object(compiler_options);
        json.put(&mut package, b"compilerOptions", compiler_options);
    }
    if let Some(existing) = &existing {
        written.write_executables(existing, &mut package, &mut warnings);
    }

    let mut paths: Vec<Vec<u8>> = output_files.iter().map(posix_dest_path).collect();
    paths.extend_from_slice(request.already_in_outdir);
    paths.shared_sort();
    let files = json.array(paths.iter().map(|it| json.string(&pattern_for(it))));
    json.put(&mut package, b"files", files);
    let side_effects = existing.as_ref().and_then(|it| it.get(b"sideEffects"));
    if let Some(mut side_effects) = side_effects.filter(|value| value.as_bool().is_some()) {
        // Bundlers would drop `import "package/index.css"`.
        if side_effects.as_bool() == Some(false) && exported.iter().any(ExportedFile::is_css) {
            side_effects = json.array([json.string(b"**/*.css")].into_iter());
        }
        json.put(&mut package, b"sideEffects", side_effects);
    }
    json.copy_fields(existing.as_ref(), &FIELDS_COPIED_LAST, &mut package);

    let mut buffer = bun_js_printer::BufferWriter::init();
    buffer.append_newline = true;
    let mut writer = bun_js_printer::BufferPrinter::init(buffer);
    let source = bun_ast::Source::init_path_string(&b"package.json"[..], &b""[..]);
    bun_js_printer::print_json(
        &mut writer,
        json.object(package),
        &source,
        Default::default(),
    )?;
    Ok(writer.ctx.written_without_trailing_zero().to_vec())
}
