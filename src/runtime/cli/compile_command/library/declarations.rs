use std::collections::{BTreeMap, BTreeSet};

use bstr::BStr;
use bun_ast::{Loader, Loc, Log};
use bun_bundler::options::{
    OutputFile, OutputFileValue, OutputKind, make_output_path_portable, write_sanitized_parent_dirs,
};
use bun_core::strings;
use bun_paths::Path;
use bun_sema::hir::ResolutionMode;
use bun_sema::program::{WrittenFor, written_by_build};
use bun_sema::resolve::get_declaration_file_extension;
use bun_sema::util::SharedSort;
use bun_sema_driver::declaration_imports::{
    JAVASCRIPT_EXTENSIONS, Linker, Place, Published, Root, Target, Warning, Written, declared_path,
    without_extension, write,
};
use bun_sema_driver::host::package_around;

use super::LibraryError;
use super::typed_files::is_typed_file;
use crate::cli::check_command::{Declarations, ExportedNames, Origin, declaration_file_beside};

pub(crate) fn is_declaration_file(file: &OutputFile) -> bool {
    file.output_kind == OutputKind::Asset && file.loader == Loader::Ts && !is_typed_file(file)
}

/// Why a declaration file is written. Of two that have the same path, the one with the earlier reason keeps it.
#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
enum Reason {
    /// TypeScript looks for it beside the JavaScript.
    EntryPoint,
    InOutdir,
    Bundled,
    Imported,
}

struct Placed {
    /// In `outdir`.
    path: Vec<u8>,
    /// What it has its globals from.
    source: Option<Vec<u8>>,
    reason: Reason,
    /// What is at `path` already, and stays.
    existing: Option<Vec<u8>>,
    /// Where it's written if that can't stay as it is.
    place: Place,
}

/// Returns the paths of the files that they import and that are in `outdir` already. `None`: there's an error in `log`.
pub(crate) fn add_declaration_files(
    declarations: Declarations,
    root_directory: &[u8],
    outdir: Option<&[u8]>,
    writes_package: bool,
    log: &mut Log,
    output_files: &mut Vec<OutputFile>,
) -> Option<Vec<Vec<u8>>> {
    let cwd = bun_resolver::fs::FileSystem::get().top_level_dir();
    let entry_points: BTreeSet<&Vec<u8>> = (declarations.files.iter())
        .filter_map(|it| it.entry_point.as_ref())
        .collect();
    // By source.
    let bundles: BTreeMap<Vec<u8>, Vec<u8>> = (output_files.iter())
        .filter(|file| file.output_kind != OutputKind::Asset && file.loader.is_javascript_like())
        .map(|file| {
            let source = Path::resolve(&[cwd, &file.src_path]).to_vec();
            (
                source,
                Path::join(&[&file.dest_path]).into_portable().to_vec(),
            )
        })
        .filter(|it| entry_points.contains(&it.0))
        .collect();
    let named: BTreeSet<Vec<u8>> = (output_files.iter())
        .filter(|file| file.output_kind == OutputKind::EntryPoint)
        .map(|file| Path::resolve(&[cwd, &file.src_path]).to_vec())
        .collect();
    // All have the format of the bundles.
    let first = bundles
        .values()
        .next()
        .map(|it| declaration_path_beside(it));
    let extension = first.map_or(&b".d.ts"[..], |it| it.1);
    let path_at = |place: &Place, file: &Published| -> Vec<u8> {
        let mut stem = match place {
            Place::Like(path) => path_inside(root_directory, path),
            Place::Root(name) => name.clone(),
        };
        if writes_package {
            make_output_path_portable(&mut stem);
        }
        [&stem, extension_of(file, extension)].concat()
    };

    // With `allowJs`, a bundle that exports nothing has the globals of the scripts in it.
    let bundles_a_script = (declarations.files.iter())
        .any(|it| it.is_script && (it.is_in_bundle || it.entry_point.is_some()));
    let modules: BTreeSet<Vec<u8>> = (declarations.files.iter())
        .filter(|it| it.origin == Origin::HandWritten && !it.is_script)
        .map(|it| it.source.clone())
        .collect();
    let mut placed: BTreeMap<Target, Placed> = BTreeMap::new();
    let mut replaced: BTreeMap<Target, Target> = BTreeMap::new();
    let mut beside_bundled: Vec<Target> = Vec::new();
    let mut names: BTreeMap<Target, ExportedNames> = BTreeMap::new();
    let mut linker = Linker::default();
    for file in declarations.files {
        let target = Target::Source(file.source.clone());
        let place = Place::Like(without_extension(&file.source));
        let mut path = path_at(&place, &file.published);
        let (mut reason, mut existing) = (Reason::Imported, None);
        let bundle = file.entry_point.as_ref().and_then(|it| bundles.get(it));
        let is_bundled = file.origin == Origin::Imported
            && declarations.is_bundled
            && !bundles.contains_key(&file.source)
            && (file.is_in_bundle
                || bun_paths::strip_prefix(&file.source, root_directory).is_some());
        if let (Some(bundle), Some(entry_point)) = (bundle, &file.entry_point) {
            let (stem, mut extension) = declaration_path_beside(bundle);
            if !declarations.is_bundled {
                extension = extension_of(&file.published, extension);
            }
            (path, reason) = ([stem, extension].concat(), Reason::EntryPoint);
            replaced.insert(Target::Source(entry_point.clone()), target.clone());
        } else if let Origin::InOutdir { path: at, text } = file.origin {
            (path, reason, existing) = (at, Reason::InOutdir, Some(text));
        } else if let Some(beside) =
            declaration_file_beside(&file.source).filter(|it| modules.contains(it))
        {
            beside_bundled.extend(is_bundled.then(|| Target::Source(beside.clone())));
            replaced.insert(target, Target::Source(beside));
            continue;
        } else if is_bundled || file.entry_point.is_some() {
            reason = Reason::Bundled;
        }
        linker.add(target.clone(), file.published, None);
        names.insert(target.clone(), file.names);
        let entry_point = file.entry_point.filter(|_| reason == Reason::EntryPoint);
        let source = Some(entry_point.unwrap_or(file.source));
        let file = Placed {
            path,
            source,
            reason,
            existing,
            place,
        };
        placed.insert(target, file);
    }
    for target in beside_bundled {
        if let Some(file) = placed.get_mut(&target) {
            file.reason = file.reason.min(Reason::Bundled);
        }
    }
    // An earlier build can have written the types of a bundled file there.
    let written_again: BTreeMap<Vec<u8>, Target> = (placed.iter())
        .filter(|it| matches!(it.1.reason, Reason::EntryPoint | Reason::Bundled))
        .map(|(target, it)| (it.path.clone(), target.clone()))
        .collect();
    for (target, file) in placed.iter().filter(|it| it.1.reason == Reason::InOutdir) {
        if let Some(instead) = written_again.get(&file.path) {
            replaced.insert(target.clone(), instead.clone());
        }
    }
    let mut generated = Vec::new();
    for file in declarations.generated {
        let target = Target::Generated(file.id);
        linker.add(target.clone(), file.published, file.forwarding);
        generated.push((target, file.place, file.source));
    }
    (declarations.globals.into_iter()).for_each(|it| linker.add_global(it));
    let roots = placed.iter().filter_map(|(target, it)| match it.reason {
        Reason::EntryPoint => Some((target.clone(), Root::EntryPoint)),
        Reason::Bundled => Some((target.clone(), Root::Other)),
        Reason::InOutdir | Reason::Imported => None,
    });
    let roots: Vec<(Target, Root)> = roots.collect();
    loop {
        let can_be_replaced = |existing: &Target, name: Option<&[u8]>| {
            (placed.get(existing)).is_none_or(|it| it.reason != Reason::InOutdir)
                || has_instead(&names, existing, &replaced[existing], name)
        };
        let existing = linker.find_irreplaceable(&roots, &replaced, &can_be_replaced);
        let instead = existing.cloned().and_then(|it| replaced.remove(&it));
        let Some(file) = instead.and_then(|it| placed.get_mut(&it)) else {
            break;
        };
        if (file.source.as_ref()).is_some_and(|it| named.contains(it)) {
            let module = Path::from_parts(&[outdir.unwrap_or_default(), &file.path]).to_vec();
            LibraryError::ModuleInsideOutdir { module }.add_to(log);
            return None;
        }
        file.reason = Reason::Bundled;
    }
    linker.replace(&replaced);
    let globals = linker.modules_for_globals().into_iter();
    generated.extend(globals.map(|it| (it, Place::Root(b"_globals".to_vec()), None)));

    let linked = linker.link(&roots);
    placed.retain(|target, _| linked.contains_key(target));
    for (target, place, source) in generated {
        if let Some(file) = linked.get(&target) {
            placed.entry(target).or_insert_with(|| Placed {
                path: path_at(&place, file),
                source,
                reason: Reason::Imported,
                existing: None,
                place,
            });
        }
    }
    add_warnings(linked.values().flat_map(|it| &it.warnings).collect(), log);

    let text_of = |target: &Target, placed: &BTreeMap<Target, Placed>| {
        write(&linked[target], &|named, is_reference| {
            spelled(named, is_reference, &placed[target].path, placed)
        })
    };
    // The file can be a source, so a copy has what is different. Then the files that import it are different too.
    loop {
        make_paths_unique(&mut placed);
        let changed: Vec<Target> = (placed.iter())
            .filter(|(target, it)| {
                (it.existing.as_ref()).is_some_and(|text| *text != text_of(target, &placed))
            })
            .map(|it| it.0.clone())
            .collect();
        if changed.is_empty() {
            break;
        }
        for target in changed {
            if let Some(mut file) = placed.remove(&target) {
                let occupied = Placed {
                    path: std::mem::replace(&mut file.path, path_at(&file.place, &linked[&target])),
                    source: None,
                    reason: Reason::InOutdir,
                    existing: None,
                    place: file.place.clone(),
                };
                let key = [b"*occupied:", &occupied.path[..]].concat();
                placed.insert(Target::Generated(key), occupied);
                (file.reason, file.existing) = (Reason::Imported, None);
                placed.insert(target, file);
            }
        }
    }

    let mut kept = Vec::new();
    for (target, file) in placed.iter().filter(|it| linked.contains_key(it.0)) {
        if file.existing.is_some() {
            kept.push(file.path.clone());
            continue;
        }
        let mut text = text_of(target, &placed);
        let is_beside_scripts = bundles_a_script && file.reason == Reason::EntryPoint;
        if let (Some(outdir), Some(source)) = (outdir, &file.source)
            && (linked[target].declares_globals || is_beside_scripts)
        {
            let written_for = match file.reason {
                _ if is_beside_scripts => WrittenFor::BundleOfScripts,
                Reason::EntryPoint | Reason::Bundled => WrittenFor::Code,
                Reason::InOutdir | Reason::Imported => WrittenFor::Types,
            };
            let written_at = Path::resolve(&[cwd, outdir, &file.path]);
            name_source(&mut text, &written_at, source, written_for);
        }
        output_files.push(declaration_output_file(file.path.clone(), text));
    }
    Some(kept)
}

/// False if `existing` can't be what an earlier build wrote for `source`, going by what is imported from it.
fn has_instead(
    names: &BTreeMap<Target, ExportedNames>,
    existing: &Target,
    source: &Target,
    name: Option<&[u8]>,
) -> bool {
    let (Some(Some(had)), Some(Some(has))) = (names.get(existing), names.get(source)) else {
        return true;
    };
    let path = existing.source();
    let has = |name: &[u8]| (has.iter()).any(|it| it.0 == name && Some(&it.1[..]) != path);
    source.source().and_then(declaration_file_beside).as_deref() == path
        || match name {
            Some(name) => has(name),
            // Some can have been removed since.
            None => had.is_empty() || had.iter().any(|it| has(&it.0)),
        }
}

fn extension_of(file: &Published, otherwise: &'static [u8]) -> &'static [u8] {
    match file.other_format {
        Some(ResolutionMode::Require) => b".d.cts",
        Some(_) => b".d.mts",
        None => otherwise,
    }
}

fn add_warnings(warnings: BTreeSet<&Warning>, log: &mut Log) {
    for warning in warnings {
        let mut warn = |text: core::fmt::Arguments<'_>| log.add_warning_fmt(None, Loc::EMPTY, text);
        match warning {
            Warning::HasNoValue { file, name } => warn(format_args!(
                "{} exports the value \"{}\", which the JavaScript doesn't export. It's published as a type",
                BStr::new(file),
                BStr::new(name),
            )),
            Warning::ModuleExportsName { file } => warn(format_args!(
                "{} has an export named \"module.exports\", which only means something in an ES module. It's left out of the types",
                BStr::new(file),
            )),
            Warning::MissingDependency { package } => warn(format_args!(
                "the types import \"{}\", which isn't in \"dependencies\" or \"peerDependencies\", so it isn't installed with this package",
                BStr::new(package),
            )),
        }
    }
}

/// `tsconfig.json` can include `outdir`, and then the next build finds each global twice.
pub(super) fn name_source(
    text: &mut Vec<u8>,
    written_at: &[u8],
    source: &[u8],
    written_for: WrittenFor,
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
    let line = |it: WrittenFor| [&written_by_build(&package, &source, it)[..], b"\n"].concat();
    // The bundle of the build that had `source` as an entry point is still there.
    let beside_bundle = line(WrittenFor::BundleOfScripts);
    let earlier = bun_sys::File::read_from(bun_core::Fd::cwd(), written_at).unwrap_or_default();
    if !text.is_empty() && !text.ends_with(b"\n") {
        text.push(b'\n');
    }
    text.extend(match earlier.ends_with(&beside_bundle) {
        true => beside_bundle,
        false => line(written_for),
    });
}

/// `a.ts` and a hand-written `a.d.ts` are written as `a.d.ts` and `a-2.d.ts`. So are `*.PNG` and `*.png`, for the
/// systems that take them for one file.
fn make_paths_unique(placed: &mut BTreeMap<Target, Placed>) {
    let mut files: Vec<&mut Placed> = placed.values_mut().collect();
    files.shared_sort_by_key(|it| it.reason);
    let mut taken: BTreeSet<Vec<u8>> = BTreeSet::new();
    for Placed { path, reason, .. } in files {
        let extension = get_declaration_file_extension(path).to_vec();
        let stem = path[..path.len() - extension.len()].to_vec();
        let mut count = 1;
        while !taken.insert(path.to_ascii_lowercase()) && *reason > Reason::InOutdir {
            count += 1;
            *path = [&stem, format!("-{count}").as_bytes(), &extension].concat();
        }
    }
}

/// How the declaration file at `from` names `target`.
fn spelled(
    target: &Target,
    is_reference: bool,
    from: &[u8],
    placed: &BTreeMap<Target, Placed>,
) -> Written {
    match target {
        Target::Package(None) => return Written::Keep,
        Target::Package(Some(name)) => return Written::Specifier(name.clone()),
        _ => {}
    }
    let Some(Placed { path, .. }) = placed.get(target) else {
        return Written::Drop;
    };
    let relative = Path::relative(bun_paths::dirname(from).unwrap_or_default(), path);
    let relative = relative.into_portable();
    let relative = match relative.starts_with(b"../") {
        true => relative.as_bytes().to_vec(),
        false => [b"./", relative.as_bytes()].concat(),
    };
    Written::Specifier(match is_reference {
        true => relative,
        false => declared_path(relative),
    })
}

/// `../types/a` is `_.._/types/a`, as for the other files that the build writes. npm leaves `node_modules` out.
fn path_inside(root_directory: &[u8], path: &[u8]) -> Vec<u8> {
    let needle = bun_paths::NODE_MODULES_NEEDLE;
    let mut relative = Path::relative(root_directory, path);
    relative.prepend(bun_paths::SEP_STR.as_bytes());
    let mut inside = Vec::new();
    match strings::last_index_of(&relative, needle) {
        Some(at) => inside.extend([b"_node_modules/", &relative[at + needle.len()..]].concat()),
        None => _ = write_sanitized_parent_dirs(&mut inside, &relative[1..]),
    }
    bun_paths::to_portable_in_place::<u8>(&mut inside);
    inside
}

/// The stem and the extension.
pub(super) fn declaration_path_beside(javascript: &[u8]) -> (&[u8], &'static [u8]) {
    let known = (JAVASCRIPT_EXTENSIONS.iter())
        .find_map(|(to, from)| Some((javascript.strip_suffix(*from)?, *to)));
    let stem = javascript.strip_suffix(b".jsx").unwrap_or(javascript);
    known.unwrap_or((stem, b".d.ts"))
}

pub(super) fn declaration_output_file(path: Vec<u8>, text: Vec<u8>) -> OutputFile {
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
