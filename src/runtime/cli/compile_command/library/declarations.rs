use std::collections::BTreeMap;

use bun_ast::Loader;
use bun_bundler::options::{OutputFile, OutputFileValue, OutputKind, write_sanitized_parent_dirs};
use bun_paths::Path;
use bun_sema::resolve::is_declaration_file_name;
use bun_sema_driver::declaration_imports::{Import, Target, Written, write_imports};

use super::typed_files::is_typed_file;
use crate::cli::check_command::{DeclarationFile, DescribedModule};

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
/// A module that has no declaration file of its own is described in a CommonJS one, because an `export =` in an
/// ECMAScript declaration file is an error (TS1203).
const DESCRIBED_EXTENSION: &[u8] = b".cts";

/// Why a declaration file has nowhere to go in the package.
#[derive(Debug, PartialEq, Eq)]
pub(crate) enum NoPlaceForDeclaration {
    OutsideRootDirectory {
        source: Vec<u8>,
        root_directory: Vec<u8>,
    },
    /// Two files of the project are named the same in the package, as `a.ts` and a hand-written `a.d.ts` are.
    SamePlaceAsAnother {
        source: Vec<u8>,
        other: Vec<u8>,
        path: Vec<u8>,
    },
}

impl NoPlaceForDeclaration {
    pub(crate) fn write_message(&self, out: &mut Vec<u8>) {
        let parts: Vec<&[u8]> = match self {
            Self::OutsideRootDirectory {
                source,
                root_directory,
            } => vec![
                b"cannot write a declaration file for ",
                source,
                b" because it is outside the root directory ",
                root_directory,
                b". Pass --root to change it",
            ],
            Self::SamePlaceAsAnother {
                source,
                other,
                path,
            } => vec![
                b"cannot write the declaration file ",
                path,
                b" for both ",
                other,
                b" and ",
                source,
                b". Rename one of them",
            ],
        };
        out.extend_from_slice(&parts.concat());
    }
}

pub(crate) fn is_declaration_file(file: &OutputFile) -> bool {
    file.output_kind == OutputKind::Asset && file.loader == Loader::Ts && !is_typed_file(file)
}

/// A declaration file, at the path the build writes it to.
struct Placed {
    /// `None`: the file is outside the root directory, so the package has nowhere to put it.
    path: Option<Vec<u8>>,
    source: Vec<u8>,
    text: Vec<u8>,
    imports: Vec<Import>,
}

pub(crate) fn add_declaration_files(
    declarations: Vec<DeclarationFile>,
    described: BTreeMap<Vec<u8>, DescribedModule>,
    root_directory: &[u8],
    is_bundled: bool,
    output_files: &mut Vec<OutputFile>,
) -> Result<(), NoPlaceForDeclaration> {
    // Without bundling, only the entry points are written.
    let has_javascript =
        |source: &[u8]| is_bundled || output_files.iter().any(|file| &*file.src_path == source);
    let mut placed: Vec<Placed> = Vec::with_capacity(declarations.len());
    let mut is_written: Vec<bool> = Vec::with_capacity(declarations.len());
    for declaration in declarations {
        is_written.push(!declaration.is_source && has_javascript(&declaration.source));
        placed.push(Placed {
            path: declaration_path(root_directory, &declaration.source),
            source: declaration.source,
            text: declaration.text,
            imports: declaration.imports,
        });
    }
    // A described module has no path of its own to be outside the root directory, and only an import keeps it.
    for (source, described) in described {
        let Some(path) = described_path(root_directory, &source) else {
            continue;
        };
        placed.push(Placed {
            path: Some(path),
            source,
            text: described.text,
            imports: described.imports,
        });
    }
    keep_what_is_imported(&mut placed, is_written);
    let paths = where_each_one_goes(&placed, root_directory)?;
    let mut added: Vec<OutputFile> = (placed.iter())
        .filter_map(|placed| {
            let path = placed.path.as_deref()?;
            let text = write_imports(&placed.text, &placed.imports, &|import| {
                written_import(import, path, &paths)
            });
            Some(declaration_output_file(path.to_vec(), text))
        })
        .collect();
    output_files.append(&mut added);
    Ok(())
}

/// Where each of the files goes in the package, by the path the build read it at.
fn where_each_one_goes<'p>(
    placed: &'p [Placed],
    root_directory: &[u8],
) -> Result<BTreeMap<&'p [u8], &'p [u8]>, NoPlaceForDeclaration> {
    let mut paths: BTreeMap<&[u8], &[u8]> = BTreeMap::new();
    let mut sources: BTreeMap<&[u8], &[u8]> = BTreeMap::new();
    for placed in placed {
        let Some(path) = placed.path.as_deref() else {
            return Err(NoPlaceForDeclaration::OutsideRootDirectory {
                source: placed.source.clone(),
                root_directory: root_directory.to_vec(),
            });
        };
        if let Some(other) = sources.insert(path, &placed.source) {
            return Err(NoPlaceForDeclaration::SamePlaceAsAnother {
                source: placed.source.clone(),
                other: other.to_vec(),
                path: path.to_vec(),
            });
        }
        paths.insert(&placed.source, path);
    }
    Ok(paths)
}

/// How one import of the declaration file at `from` is written.
fn written_import(import: &Import, from: &[u8], paths: &BTreeMap<&[u8], &[u8]>) -> Written {
    let source = match &import.target {
        Target::Source(source) => source,
        Target::Described { source, .. } => source,
        // A module that the package itself declares, and a package that this one depends on, are named the same
        // way from anywhere.
        Target::Ambient(_) | Target::Package(None) => return Written::Keep,
        Target::Package(Some(name)) => return Written::Specifier(name.clone()),
        Target::Unresolved => return Written::Drop,
    };
    let Some(path) = paths.get(&source[..]) else {
        return Written::Drop;
    };
    let relative = relative_path(from, path);
    // A reference names a declaration file; an import names the JavaScript file beside one.
    match import.is_reference {
        true => Written::Specifier(relative),
        false => Written::Specifier(javascript_path(relative)),
    }
}

/// The path of the file at `path` from the declaration file at `from`, as a specifier: always relative.
fn relative_path(from: &[u8], path: &[u8]) -> Vec<u8> {
    let relative = Path::relative(bun_paths::dirname(from).unwrap_or_default(), path);
    let relative = relative.into_portable();
    // Only `./` and `../` make a specifier relative: a file in a `.dotted` directory needs the `./` too.
    match relative.starts_with(b"./") || relative.starts_with(b"../") {
        true => relative.as_bytes().to_vec(),
        false => [&b"./"[..], relative.as_bytes()].concat(),
    }
}

/// The JavaScript file beside a declaration file, which is what Node and TypeScript resolve an import to.
fn javascript_path(path: Vec<u8>) -> Vec<u8> {
    let javascript = (JAVASCRIPT_EXTENSIONS.iter())
        .find_map(|(from, to)| Some([path.strip_suffix(*from)?, to].concat()));
    javascript.unwrap_or(path)
}

/// Where a module that has no declaration file of its own is described, which is always inside the package: a
/// `..` has nowhere to lead, so `../package.json` is described at `_.._/package.json.d.cts`.
fn described_path(root_directory: &[u8], source: &[u8]) -> Option<Vec<u8>> {
    let named = [source, DESCRIBED_EXTENSION].concat();
    if let Some(path) = declaration_path(root_directory, &named) {
        return Some(path);
    }
    let relative = Path::relative(root_directory, &named).into_portable();
    let mut inside = Vec::new();
    write_sanitized_parent_dirs(&mut inside, relative.as_bytes()).ok()?;
    declaration_path(b"", &inside)
}

/// Drops each of the project's own declaration files that nothing imports, directly or through another of them.
/// `is_written` says for each file whether the build writes JavaScript for it: the package names the types of
/// those whether or not anything imports them.
fn keep_what_is_imported(placed: &mut Vec<Placed>, is_written: Vec<bool>) {
    let mut is_kept = is_written;
    // The described modules, which follow the declaration files and which only an import keeps.
    is_kept.resize(placed.len(), false);
    {
        let index_of: BTreeMap<&[u8], usize> = (placed.iter().enumerate())
            .map(|(index, placed)| (&placed.source[..], index))
            .collect();
        let kept = (placed.iter().zip(&is_kept)).filter(|(_, is_kept)| **is_kept);
        let mut pending: Vec<&[u8]> = kept
            .flat_map(|(placed, _)| imported_files(placed))
            .collect();
        while let Some(source) = pending.pop() {
            let Some(&index) = index_of.get(source) else {
                continue;
            };
            if std::mem::replace(&mut is_kept[index], true) {
                continue;
            }
            pending.extend(imported_files(&placed[index]));
        }
    }
    let mut keeps = is_kept.into_iter();
    placed.retain(|_| keeps.next().unwrap_or(false));
}

/// The files that the package has to keep for a declaration file to resolve.
fn imported_files(placed: &Placed) -> impl Iterator<Item = &[u8]> {
    let targets = placed.imports.iter().map(|import| &import.target);
    targets.filter_map(|target| match target {
        // The specifier of an ambient module stays as it is, so the file that declares it has to stay too.
        Target::Source(source) | Target::Ambient(source) | Target::Described { source, .. } => {
            Some(&source[..])
        }
        Target::Package(_) | Target::Unresolved => None,
    })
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
