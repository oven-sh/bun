use std::collections::{BTreeMap, BTreeSet};

use bun_ast::Loader;
use bun_bundler::options::{OutputFile, OutputFileValue, OutputKind, write_sanitized_parent_dirs};
use bun_core::strings;
use bun_options_types::Format;
use bun_paths::Path;
use bun_sema::program::written_by_build;
use bun_sema::resolve::{get_declaration_file_extension, is_declaration_file_name};
use bun_sema::util::SharedSort;
use bun_sema_driver::declaration_imports::{
    Import, ImportedDefault, Target, Written, write_imports,
};

use bun_sema_driver::host::package_around;

use super::typed_files::is_typed_file;
use crate::cli::check_command::{DeclarationFile, Origin, declaration_file_beside};

const DECLARATION_EXTENSIONS: [(&[u8], &[u8]); 8] = [
    (b".tsx", b".d.ts"),
    (b".ts", b".d.ts"),
    (b".mts", b".d.mts"),
    (b".cts", b".d.cts"),
    (b".jsx", b".d.ts"),
    (b".js", b".d.ts"),
    (b".mjs", b".d.mts"),
    (b".cjs", b".d.cts"),
];
const JAVASCRIPT_EXTENSIONS: [(&[u8], &[u8]); 3] = [
    (b".d.ts", b".js"),
    (b".d.mts", b".mjs"),
    (b".d.cts", b".cjs"),
];

#[derive(Debug, PartialEq, Eq)]
pub(crate) struct OutsideRootDirectory {
    source: Vec<u8>,
    root_directory: Vec<u8>,
}

impl OutsideRootDirectory {
    pub(crate) fn write_message(&self, out: &mut Vec<u8>) {
        let parts: [&[u8]; 5] = [
            b"cannot write a declaration file for ",
            &self.source,
            b" because it is outside the root directory ",
            &self.root_directory,
            b". Pass --root to change it",
        ];
        out.extend_from_slice(&parts.concat());
    }
}

pub(crate) fn is_declaration_file(file: &OutputFile) -> bool {
    file.output_kind == OutputKind::Asset && file.loader == Loader::Ts && !is_typed_file(file)
}

/// Why a declaration file is written. Of two that have the same path, the one with the earlier reason keeps it.
#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
enum Reason {
    /// `package.json` names it by its path.
    EntryPoint,
    Bundled,
    Imported,
    None,
}

struct Placed {
    path: Vec<u8>,
    file: DeclarationFile,
    reason: Reason,
}

/// Returns the paths of the files that they import and that are in `outdir` already.
pub(crate) fn add_declaration_files(
    declarations: Vec<DeclarationFile>,
    root_directory: &[u8],
    outdir: Option<&[u8]>,
    is_bundled: bool,
    format: Format,
    output_files: &mut Vec<OutputFile>,
) -> Result<Vec<Vec<u8>>, OutsideRootDirectory> {
    let entry_point_kind = match is_bundled {
        true => OutputKind::EntryPoint,
        false => OutputKind::Chunk,
    };
    let cwd = bun_resolver::fs::FileSystem::get().top_level_dir();
    let entry_points: BTreeSet<Vec<u8>> = (output_files.iter())
        .filter(|file| file.output_kind == entry_point_kind)
        .map(|file| Path::resolve(&[cwd, &file.src_path]).to_vec())
        .collect();
    // With `allowJs`, a bundle that exports nothing has the globals of the scripts in it.
    let bundles_a_script = (declarations.iter())
        .any(|it| !it.is_module && (it.is_in_bundle || entry_points.contains(&it.source)));
    let mut placed: Vec<Placed> = Vec::with_capacity(declarations.len());
    // By source.
    let mut in_outdir: BTreeMap<Vec<u8>, (Vec<u8>, Vec<Import>)> = BTreeMap::new();
    for file in declarations {
        if let Origin::InOutdir(path) = file.origin {
            in_outdir.insert(file.source, (path, file.imports));
            continue;
        }
        let is_in_root = declaration_path(root_directory, &file.source).is_some();
        let reason = match file.origin {
            Origin::Imported if entry_points.contains(&file.source) => Reason::EntryPoint,
            Origin::Imported if is_bundled && (file.is_in_bundle || is_in_root) => Reason::Bundled,
            _ => Reason::None,
        };
        let path = match (&file.origin, reason) {
            (Origin::Pattern, _) => declaration_path(b"", bun_paths::basename(&file.source)),
            (_, Reason::None) => path_inside(root_directory, &file.source),
            _ => declaration_path(root_directory, &file.source),
        };
        match path {
            Some(path) => placed.push(Placed { path, file, reason }),
            None if reason == Reason::None => {}
            None => {
                return Err(OutsideRootDirectory {
                    source: file.source,
                    root_directory: root_directory.to_vec(),
                });
            }
        }
    }
    prefer_hand_written(&mut placed, &entry_points);
    keep_what_is_imported(&mut placed);
    if format != Format::Cjs {
        name_commonjs_files(&mut placed);
    }
    let kept = find_what_stays(&placed, &in_outdir);
    make_paths_unique(&mut placed, &kept);
    let paths: BTreeMap<&[u8], &[u8]> = (placed.iter())
        .map(|placed| (&placed.file.source[..], &placed.path[..]))
        .chain((in_outdir.iter()).map(|(source, (path, _))| (&source[..], &path[..])))
        .collect();
    let bundles: BTreeSet<Vec<u8>> = (output_files.iter())
        .filter(|file| file.output_kind == entry_point_kind)
        .map(|file| Path::join(&[&file.dest_path]).into_portable().to_vec())
        .collect();
    let added = placed.iter().map(|Placed { path, file, .. }| {
        let mut text = write_imports(&file.text, &file.imports, &|import| {
            written_import(import, path, &paths)
        });
        let is_beside_bundle = bundles_a_script && bundles.contains(&declared_path(path.clone()));
        if let Some(outdir) = outdir.filter(|_| file.declares_globals || is_beside_bundle) {
            let written_at = Path::resolve(&[cwd, outdir, path]);
            name_source(&mut text, &written_at, &file.source, is_beside_bundle);
        }
        declaration_output_file(path.clone(), text)
    });
    output_files.extend(added);
    Ok(kept.into_iter().collect())
}

/// `tsconfig.json` can include `outdir`, and then the next build finds each global twice.
pub(super) fn name_source(
    text: &mut Vec<u8>,
    written_at: &[u8],
    source: &[u8],
    is_beside_bundle: bool,
) {
    let cwd = bun_resolver::fs::FileSystem::get().top_level_dir();
    let (package_directory, package) = package_around(source).unwrap_or_default();
    // The path would have the names of the folders that are above the project.
    let is_in_project = [cwd, &Path::resolve(&[cwd, &package_directory])]
        .iter()
        .any(|directory| bun_paths::strip_prefix(written_at, directory).is_some());
    if !is_in_project {
        return;
    }
    let directory = bun_paths::dirname(written_at).unwrap_or_default();
    let source = Path::relative(directory, source).into_portable();
    if !text.is_empty() && !text.ends_with(b"\n") {
        text.push(b'\n');
    }
    text.extend(written_by_build(&package, &source, is_beside_bundle));
    text.push(b'\n');
}

fn prefer_hand_written(placed: &mut [Placed], entry_points: &BTreeSet<Vec<u8>>) {
    // `index.d.ts` can be where the project has its globals.
    let beside_modules: BTreeSet<Vec<u8>> = (placed.iter())
        .filter(|placed| placed.file.is_module)
        .filter_map(|placed| declaration_file_beside(&placed.file.source))
        .collect();
    let hand_written: BTreeMap<Vec<u8>, usize> = (placed.iter().enumerate())
        .filter(|(_, placed)| placed.file.origin == Origin::HandWritten)
        .filter(|(_, it)| it.file.is_module || !beside_modules.contains(&it.file.source))
        .map(|(index, placed)| (placed.file.source.clone(), index))
        .collect();
    let index_beside = |source: &[u8]| hand_written.get(&declaration_file_beside(source)?).copied();
    for index in 0..placed.len() {
        if let Some(beside) = index_beside(&placed[index].file.source) {
            placed[beside].reason = std::mem::replace(&mut placed[index].reason, Reason::None);
        }
    }
    // There may be nothing to infer from it.
    for beside in entry_points.iter().filter_map(|it| index_beside(it)) {
        placed[beside].reason = Reason::EntryPoint;
    }
}

fn keep_what_is_imported(placed: &mut Vec<Placed>) {
    let index_of: BTreeMap<Vec<u8>, usize> = (placed.iter().enumerate())
        .map(|(index, placed)| (placed.file.source.clone(), index))
        .collect();
    let mut pending: Vec<usize> = (0..placed.len())
        .filter(|&index| placed[index].reason != Reason::None)
        .collect();
    while let Some(importer) = pending.pop() {
        let imports = placed[importer].file.imports.iter();
        let imported: Vec<usize> = (imports.filter_map(source_of))
            .filter_map(|source| index_of.get(source).copied())
            .collect();
        for index in imported {
            if placed[index].reason == Reason::None {
                placed[index].reason = Reason::Imported;
                pending.push(index);
            }
        }
    }
    placed.retain(|placed| placed.reason != Reason::None);
}

/// A `.d.ts` file has the format of its package. An entry point has to have that format, like its JavaScript.
fn name_commonjs_files(placed: &mut [Placed]) {
    let imported_for = |default: ImportedDefault| -> BTreeSet<Vec<u8>> {
        (placed.iter().flat_map(|placed| &placed.file.imports))
            .filter(|import| import.default == default)
            .filter_map(|import| Some(source_of(import)?.to_vec()))
            .collect()
    };
    let imported_whole =
        &imported_for(ImportedDefault::WholeModule) - &imported_for(ImportedDefault::Export);
    for Placed { path, file, reason } in placed {
        if *reason != Reason::EntryPoint
            && (file.has_export_assignment || imported_whole.contains(&file.source))
            && path.ends_with(b".ts")
        {
            // `a.d.css.ts` is `a.css.d.cts`.
            let stem = match path.strip_suffix(b".d.ts") {
                Some(stem) => stem.to_vec(),
                None => declared_path(std::mem::take(path)),
            };
            *path = [&stem[..], b".d.cts"].concat();
        }
    }
}

/// The paths in `outdir` that are imported, except for where an earlier build wrote the types of a bundled file.
fn find_what_stays(
    placed: &[Placed],
    in_outdir: &BTreeMap<Vec<u8>, (Vec<u8>, Vec<Import>)>,
) -> BTreeSet<Vec<u8>> {
    let replaced: BTreeSet<&[u8]> = (placed.iter())
        .filter(|placed| placed.reason != Reason::Imported)
        .map(|placed| &placed.path[..])
        .collect();
    let mut kept: BTreeSet<Vec<u8>> = BTreeSet::new();
    let mut pending: Vec<&Import> = placed.iter().flat_map(|it| &it.file.imports).collect();
    while let Some(import) = pending.pop() {
        if let Some((path, imports)) = source_of(import).and_then(|it| in_outdir.get(it))
            && !replaced.contains(&path[..])
            && kept.insert(path.clone())
        {
            pending.extend(imports);
        }
    }
    kept
}

/// `a.ts` and a hand-written `a.d.ts` are written as `a.d.ts` and `a-2.d.ts`. So are `*.PNG` and `*.png`, for the
/// systems that take them for one file.
fn make_paths_unique(placed: &mut [Placed], kept: &BTreeSet<Vec<u8>>) {
    let mut order: Vec<usize> = (0..placed.len()).collect();
    order.shared_sort_by_key(|&index| placed[index].reason);
    let mut taken: BTreeSet<Vec<u8>> = kept.iter().map(|it| it.to_ascii_lowercase()).collect();
    for index in order {
        let Placed { path, reason, .. } = &mut placed[index];
        let extension = get_declaration_file_extension(path).to_vec();
        let stem = path[..path.len() - extension.len()].to_vec();
        let mut count = 1;
        while !taken.insert(path.to_ascii_lowercase()) && *reason != Reason::EntryPoint {
            count += 1;
            *path = [&stem, format!("-{count}").as_bytes(), &extension].concat();
        }
    }
}

fn source_of(import: &Import) -> Option<&[u8]> {
    match &import.target {
        Target::Source(source) | Target::Described { source, .. } => Some(source),
        Target::Package(_) | Target::Unresolved => None,
    }
}

/// How one import of the declaration file at `from` is written. `paths` are by source.
fn written_import(import: &Import, from: &[u8], paths: &BTreeMap<&[u8], &[u8]>) -> Written {
    match &import.target {
        Target::Package(None) => return Written::Keep,
        Target::Package(Some(name)) => return Written::Specifier(name.clone()),
        _ => {}
    }
    let Some(path) = source_of(import).and_then(|source| paths.get(source)) else {
        return Written::Drop;
    };
    let relative = Path::relative(bun_paths::dirname(from).unwrap_or_default(), path);
    let relative = relative.into_portable();
    let relative = match relative.starts_with(b"../") {
        true => relative.as_bytes().to_vec(),
        false => [b"./", relative.as_bytes()].concat(),
    };
    Written::Specifier(match import.is_reference {
        true => relative,
        false => declared_path(relative),
    })
}

/// The file that the declaration file at `path` declares, which is what an import names.
fn declared_path(path: Vec<u8>) -> Vec<u8> {
    let javascript = (JAVASCRIPT_EXTENSIONS.iter())
        .find_map(|(from, to)| Some([path.strip_suffix(*from)?, to].concat()));
    // `a.d.css.ts` declares `a.css`.
    let other = || {
        let name = path.strip_suffix(b".ts")?;
        let (stem, extension) = name.split_at(strings::last_index_of_char(name, b'.')?);
        Some([stem.strip_suffix(b".d")?, extension].concat())
    };
    javascript.or_else(other).unwrap_or(path)
}

/// `declaration_path`, but `../types/a.d.ts` is `_.._/types/a.d.ts`, as for the other files that the build writes.
fn path_inside(root_directory: &[u8], source: &[u8]) -> Option<Vec<u8>> {
    let relative = Path::relative(root_directory, source);
    let mut inside = Vec::new();
    write_sanitized_parent_dirs(&mut inside, relative.as_bytes()).ok()?;
    declaration_path(b"", &inside)
}

pub(super) fn declaration_path(root_directory: &[u8], source: &[u8]) -> Option<Vec<u8>> {
    let relative = Path::relative(root_directory, source).into_portable();
    if bun_paths::climbs_out(&relative) {
        return None;
    }
    if is_declaration_file_name(&relative) {
        return Some(relative.as_bytes().to_vec());
    }
    let (stem, extension) = DECLARATION_EXTENSIONS
        .iter()
        .find_map(|(from, to)| Some((relative.strip_suffix(*from)?, *to)))?;
    Some([stem, extension].concat())
}

fn declaration_output_file(path: Vec<u8>, text: Vec<u8>) -> OutputFile {
    OutputFile {
        loader: Loader::Ts,
        input_loader: Loader::Ts,
        output_kind: OutputKind::Asset,
        dest_path: path.into_boxed_slice(),
        size: text.len(),
        size_without_sourcemap: text.len(),
        value: OutputFileValue::Buffer {
            bytes: text.into_boxed_slice(),
        },
        ..OutputFile::zero_value()
    }
}
