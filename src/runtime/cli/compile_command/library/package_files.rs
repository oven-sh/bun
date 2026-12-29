use core::fmt;

use bstr::BStr;
use bun_alloc::Arena;
use bun_ast::{E, Expr, ExprData, Loc, Log};
use bun_bundler::options::{OutputFile, OutputKind};
use bun_core::coreutils_error_map::Described;
use bun_core::fmt::quote;
use bun_core::strings::index_of_any;
use bun_core::{Global, Output};
use bun_options_types::Format;
use bun_options_types::context::ContextData;
use bun_paths::{from_portable, to_portable, to_portable_in_place};
use bun_sema::json::Json;
use bun_sema::module_format::ModuleFormat;
use bun_sema::resolve::AOT_CONDITION;
use bun_sema::util::SharedSort;
use bun_sema_driver::host::{ENDS_OF_MAIN, subpath_named_after};
use bun_sema_driver::typed_files::typed_path_beside;
use bun_sort::SortByNumber;
use bun_sys::FileKind;

use super::declarations::declaration_path_beside;
use super::{LibraryError, Project, URL_SYNTAX, absolute_path};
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
    pub(super) module_format: ModuleFormat,
    pub(super) compiler_options: &'a CompilerOptions,
    pub(super) already_in_outdir: &'a [Vec<u8>],
}

#[cold]
pub(crate) fn add_package_files(
    ctx: &ContextData,
    root_directory: &[u8],
    compiler_options: &CompilerOptions,
    already_in_outdir: &[Vec<u8>],
    log: &Log,
    output_files: &mut Vec<OutputFile>,
) {
    let working_directory = ctx.args.absolute_working_dir.as_deref().unwrap_or_default();
    let project = Project::find(working_directory);
    let outdir = absolute_path(working_directory, &ctx.bundler_options.outdir);
    if let Err(error) = add_documents(&project.directory, log, output_files) {
        let (directory, reason) = (quote(&project.directory), Described(error.name()));
        log.add_warning_fmt(
            None,
            Loc::EMPTY,
            format_args!("Could not look for a README or LICENSE in {directory}: {reason}"),
        );
    }
    let request = PackageRequest {
        project: &project,
        outdir: &outdir,
        outdir_as_written: &ctx.bundler_options.outdir,
        root_directory,
        module_format: if ctx.bundler_options.output_format == Format::Cjs {
            ModuleFormat::CommonJs
        } else {
            ModuleFormat::Esm
        },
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

enum LeftOut {
    Link,
    Unreadable(bun_sys::Error),
}

impl fmt::Display for LeftOut {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            LeftOut::Link => f.write_str("it is a symbolic link"),
            LeftOut::Unreadable(error) => Described(error.name()).fmt(f),
        }
    }
}

fn add_documents(
    project_directory: &[u8],
    log: &Log,
    output_files: &mut Vec<OutputFile>,
) -> bun_sys::Result<()> {
    let left_out = |name: &[u8], reason: LeftOut| {
        let name = quote(name);
        log.add_warning_fmt(
            None,
            Loc::EMPTY,
            format_args!("{name} is not in the package: {reason}"),
        );
    };
    let fd = bun_sys::open_dir_for_iteration(bun_core::Fd::cwd(), project_directory)?;
    let directory = bun_sys::Dir { fd };
    let mut entries = bun_sys::dir_iterator::iterate(directory.fd);
    let mut names: Vec<Vec<u8>> = Vec::new();
    let listed = loop {
        let entry = match entries.next() {
            Ok(Some(entry)) => entry,
            end => break end.map(|_| ()),
        };
        let name = entry.name.slice_u8();
        if !is_document(name) {
            continue;
        }
        match entry.kind_in(directory.fd) {
            Ok(FileKind::File) => names.push(name.to_vec()),
            Ok(FileKind::SymLink) => left_out(name, LeftOut::Link),
            Ok(_) => {}
            Err(error) => left_out(name, LeftOut::Unreadable(error)),
        }
    };
    names.shared_sort();
    for name in names {
        match bun_sys::File::read_from(directory.fd, &name) {
            Ok(bytes) => output_files.push(asset_output_file(name, bytes)),
            Err(error) => left_out(&name, LeftOut::Unreadable(error)),
        }
    }
    listed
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
    source: Vec<u8>,
    javascript: Vec<u8>,
    declarations: Option<Vec<u8>>,
    typed: Option<Vec<u8>>,
}

fn posix_dest_path(file: &OutputFile) -> Vec<u8> {
    let mut path = bun_paths::without_leading_dot_slash(&file.dest_path).to_vec();
    to_portable_in_place::<u8>(&mut path);
    path
}

/// By the source, because `--entry-naming` can add or drop a folder, or add a hash.
fn subpath_of(bundle: &OutputFile, root_directory: &[u8]) -> Vec<u8> {
    let in_root = bun_paths::strip_prefix(&bundle.src_path, root_directory).map(to_portable);
    subpath_named_after(&in_root.map_or_else(|| posix_dest_path(bundle), |it| it.to_vec()))
}

fn find_exported_files(root_directory: &[u8], output_files: &[OutputFile]) -> Vec<ExportedFile> {
    let paths_of = |kind: OutputKind| -> Vec<Vec<u8>> {
        let files = output_files.iter().filter(|file| file.output_kind == kind);
        files.map(posix_dest_path).collect()
    };
    let declarations = paths_of(OutputKind::Declaration);
    let typed_files = paths_of(OutputKind::AotSource);
    let entry_points = output_files.iter().filter(|file| {
        file.output_kind == OutputKind::EntryPoint && file.loader.is_javascript_like()
    });
    // The first of two files with one name gets it, but the linker lists bundle nine before bundle two.
    let mut entry_points: Vec<&OutputFile> = entry_points.collect();
    entry_points.sort_by_number(|file| file.entry_point_index);
    let mut exported: Vec<ExportedFile> = (entry_points.into_iter())
        .map(|file| {
            let javascript = posix_dest_path(file);
            ExportedFile {
                subpath: subpath_of(file, root_directory),
                source: file.src_path.to_vec(),
                declarations: Some(declaration_path_beside(&javascript))
                    .filter(|path| declarations.contains(path)),
                typed: typed_path_beside(&javascript).filter(|path| typed_files.contains(path)),
                javascript,
            }
        })
        .collect();
    if let [only] = &mut exported[..] {
        only.subpath = b".".to_vec();
    }
    exported.shared_sort_by(|a, b| a.subpath.cmp(&b.subpath));
    exported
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
            Json::Array(items) => self.array(&mut items.iter().map(|it| self.compiler_option(it))),
            _ => self.string(value.as_str().unwrap_or_default()),
        }
    }

    fn array(self, items: &mut dyn Iterator<Item = Expr>) -> Expr {
        let mut array = E::Array::default();
        items.for_each(|it| array.push(self.arena, it));
        Expr::init(array, Loc::EMPTY)
    }

    fn put(self, object: &mut E::Object, key: &[u8], value: Expr) {
        let key = self.arena.alloc_slice_copy(key);
        object.put(self.arena, key, value);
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
    log: &'a Log,
    package_json: Vec<u8>,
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

    fn add_omitted_conditions(&mut self, subpath: &[u8], omitted: &[OmittedTarget]) {
        let Some(first) = omitted.first() else {
            return;
        };
        let conditions = first.conditions.join(&b"\" > \""[..]);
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
}

impl KeptExport {
    fn files(&self) -> Vec<usize> {
        match self {
            Self::File(file) | Self::DeclarationsOf(file) => vec![*file],
            Self::Conditions(members) => members.iter().flat_map(|it| it.1.files()).collect(),
        }
    }

    fn resolve(&self, conditions: &[&[u8]]) -> Option<usize> {
        let Self::Conditions(members) = self else {
            return self.files().first().copied();
        };
        (members.iter().filter(|it| conditions.contains(&&it.0[..])))
            .find_map(|it| it.1.resolve(conditions))
    }

    /// What the tools get that none of the conditions is for.
    fn fallback(&self) -> Option<(Vec<u8>, KeptExport)> {
        match (self.resolve(&NODE_IMPORT), self.resolve(&NODE_REQUIRE)) {
            (Some(_), Some(_)) if self.resolve(&BUNDLER).is_some() => None,
            (Some(imported), Some(_)) => {
                let file = self.resolve(&BROWSER).unwrap_or(imported);
                Some((b"types".to_vec(), Self::DeclarationsOf(file)))
            }
            (imported, required) => (imported.or(required))
                .or_else(|| self.files().last().copied())
                .map(|file| (b"default".to_vec(), Self::File(file))),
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
}

struct WrittenFiles<'a> {
    json: JsonBuilder<'a>,
    exported: &'a [ExportedFile],
    project_directory: &'a [u8],
    outdir: &'a [u8],
    module_format: ModuleFormat,
    /// Of all files, in `outdir`.
    paths: &'a [Vec<u8>],
}

impl WrittenFiles<'_> {
    // The project's package.json names a source file, or what this build makes of it.
    fn find(&self, written: &[u8]) -> Option<usize> {
        let path = absolute_path(self.project_directory, &from_portable(written));
        self.exported.iter().position(|file| {
            file.source == path || absolute_path(self.outdir, &file.javascript) == path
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
        let javascript = self.json.relative_path(&file.javascript);
        self.json.put(&mut conditions, b"default", javascript);
        self.json.object(conditions)
    }

    fn written_as(&self, kept: &KeptExport) -> Expr {
        match kept {
            KeptExport::File(file) => self.conditions_of(*file),
            KeptExport::DeclarationsOf(file) => {
                let javascript = &self.exported[*file].javascript;
                (self.json).relative_path(&declaration_path_beside(javascript))
            }
            KeptExport::Conditions(members) => {
                let mut conditions = E::Object::default();
                for (condition, inner) in members {
                    (self.json).put(&mut conditions, condition, self.written_as(inner));
                }
                self.json.object(conditions)
            }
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
        if let Some(mut fallbacks) = authored.as_array() {
            while let Some(fallback) = fallbacks.next() {
                if let Some(kept) = self.keep(&fallback, under, omitted) {
                    return Some(kept);
                }
            }
            return None;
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
        let kept = KeptExport::Conditions(kept);
        match &kept.files()[..] {
            [] => None,
            [first, rest @ ..] if rest.iter().all(|it| it == first) => {
                Some(KeptExport::File(*first))
            }
            _ => Some(kept),
        }
    }

    fn write_exports(
        &self,
        existing: Option<&Expr>,
        warnings: &mut Warnings<'_>,
    ) -> WrittenExports {
        let field = |name: &[u8]| existing.and_then(|it| it.get(name));
        let built = |it: Expr| {
            let written = it.as_utf8_string_literal()?;
            let mut files = ENDS_OF_MAIN.iter().map(|end| [written, end].concat());
            (files.find(|it| self.find(it).is_some())).map(|it| self.json.string(&it))
        };
        let main = || {
            [&b"module"[..], b"main"]
                .into_iter()
                .filter_map(field)
                .find_map(built)
        };
        let authored = field(b"exports")
            .or_else(|| main().filter(|_| self.exported.iter().all(|it| it.subpath != b".")));
        let mut exports = E::Object::default();
        let mut is_in_exports = vec![false; self.exported.len()];
        let mut subpaths = Vec::new();
        let mut omitted_subpaths: Vec<Vec<u8>> = Vec::new();
        for (subpath, authored) in authored_subpaths(authored) {
            if subpath == b"./package.json" {
                continue;
            }
            let mut omitted = Vec::new();
            let kept = self.keep(&authored, &mut Vec::new(), &mut omitted);
            let Some(kept) = kept.or_else(|| {
                omitted.clear();
                self.find_by_types(&authored).map(KeptExport::File)
            }) else {
                omitted_subpaths.push(subpath);
                continue;
            };
            omitted.retain(|target| !target.conditions.is_empty());
            warnings.add_omitted_conditions(&subpath, &omitted);
            for file in kept.files() {
                is_in_exports[file] = true;
            }
            let fallback = kept.fallback();
            let kept = kept.followed_by(fallback.as_slice());
            self.json
                .put(&mut exports, &subpath, self.written_as(&kept));
            let in_node = match self.module_format {
                ModuleFormat::CommonJs => kept.resolve(&NODE_REQUIRE),
                ModuleFormat::Esm => kept.resolve(&NODE_IMPORT),
            };
            subpaths.extend(in_node.map(|file| (subpath, file)));
        }
        for (index, file) in self.exported.iter().enumerate() {
            if is_in_exports[index] || exports.has_property(&file.subpath) {
                continue;
            }
            self.json
                .put(&mut exports, &file.subpath, self.conditions_of(index));
            subpaths.push((file.subpath.clone(), index));
        }
        for subpath in &omitted_subpaths {
            if !exports.has_property(subpath) {
                warnings.add_omitted_export(subpath);
            }
        }
        let package_json = self.json.string(b"./package.json");
        self.json.put(&mut exports, b"./package.json", package_json);
        WrittenExports { exports, subpaths }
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
            let stem = name.strip_suffix(b".js").unwrap_or(name);
            let found = [[stem, b".d.ts"].concat(), [name, b"/index.d.ts"].concat()];
            if found.iter().find(|it| self.paths.contains(it)) != Some(declarations) {
                let target = self.json.relative_path(declarations);
                let targets = self.json.array(&mut std::iter::once(target));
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
            Some(self.json.relative_path(&file.javascript))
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

/// An entry of `files` is a glob. `?` is the escape that all package managers read.
fn pattern_for(path: &[u8]) -> Vec<u8> {
    let escape = |(at, &byte): (usize, &u8)| match byte {
        b'[' | b']' | b'{' | b'}' | b'(' | b')' | b'\\' => b'?',
        b'!' | b'#' if at == 0 => b'?',
        _ => byte,
    };
    path.iter().enumerate().map(escape).collect()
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

/// What the package in `directory` can import itself as once it's published: `a` for `"."`, and `a/b` for `"./b"`.
pub(super) fn find_own_names(
    directory: &[u8],
    writes_package_json: bool,
    outdir: &[u8],
    root_directory: &[u8],
    output_files: &[OutputFile],
) -> Vec<Vec<u8>> {
    let (project, arena, log) = (Project::find(directory), Arena::new(), Log::init());
    let Ok(Some(existing)) = project.parse_package_json(&arena) else {
        return Vec::new();
    };
    let json = JsonBuilder { arena: &arena };
    let written = WrittenFiles {
        json,
        exported: &find_exported_files(root_directory, output_files),
        project_directory: &project.directory,
        outdir,
        module_format: ModuleFormat::Esm,
        paths: &[],
    };
    let mut unheard = Warnings {
        log: &log,
        package_json: Vec::new(),
    };
    let exports = written.write_exports(Some(&existing), &mut unheard).exports;
    let mut subpaths = authored_subpaths(Some(json.object(exports)));
    if !writes_package_json {
        let published = (existing.get(b"exports")).unwrap_or_else(|| json.string(b"."));
        subpaths.extend(authored_subpaths(Some(published)));
        subpaths.retain(|it| !matches!(it.1.data, ExprData::ENull(_)));
    }
    let name = existing.get(b"name");
    let name = name.as_ref().and_then(Expr::as_utf8_string_literal);
    name.map_or_else(Vec::new, |name| {
        (subpaths.iter().map(|it| [name, &it.0[1..]].concat())).collect()
    })
}

pub(super) fn write_package_json(
    request: &PackageRequest<'_>,
    output_files: &[OutputFile],
    log: &Log,
) -> Result<Vec<u8>, bun_js_printer::Error> {
    bun_ast::initialize_store();
    let arena = Arena::new();
    let json = JsonBuilder { arena: &arena };
    let existing = request.project.parse_package_json(&arena).ok().flatten();
    let exported = find_exported_files(request.root_directory, output_files);
    let mut paths = exported.iter().flat_map(|it| [&it.javascript, &it.subpath]);
    if let Some(path) = paths.find(|it| index_of_any(it, URL_SYNTAX).is_some()) {
        LibraryError::UrlSyntaxInExport { path: path.clone() }.exit();
    }
    let mut paths: Vec<Vec<u8>> = output_files.iter().map(posix_dest_path).collect();
    paths.extend_from_slice(request.already_in_outdir);
    paths.shared_sort();
    let written = WrittenFiles {
        json,
        exported: &exported,
        project_directory: &request.project.directory,
        outdir: request.outdir,
        module_format: request.module_format,
        paths: &paths,
    };
    let mut warnings = Warnings {
        log,
        package_json: [request.outdir_as_written, b"/package.json"].concat(),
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

    let module_type: &[u8] = match request.module_format {
        ModuleFormat::CommonJs => b"commonjs",
        ModuleFormat::Esm => b"module",
    };
    json.put(&mut package, b"type", json.string(module_type));
    let WrittenExports { exports, subpaths } =
        written.write_exports(existing.as_ref(), &mut warnings);
    let main = subpaths.iter().find(|it| it.0 == b".");
    if let Some(main) = main.map(|it| &exported[it.1]).or_else(|| exported.first()) {
        let javascript = json.relative_path(&main.javascript);
        json.put(&mut package, b"main", javascript);
        if request.module_format == ModuleFormat::Esm {
            json.put(&mut package, b"module", javascript);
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

    let files = json.array(&mut paths.iter().map(|it| json.string(&pattern_for(it))));
    json.put(&mut package, b"files", files);
    let side_effects = existing.as_ref().and_then(|it| it.get(b"sideEffects"));
    if let Some(side_effects) = side_effects.filter(|value| value.as_bool().is_some()) {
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
