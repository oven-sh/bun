use std::collections::{BTreeMap, BTreeSet};

use bstr::BStr;
use bun_ast::{Data, Kind, Loader, Loc, Log, Msg, Range, range_data};
use bun_bundler::options::{OutputFile, OutputFileValue, OutputKind, write_sanitized_parent_dirs};
use bun_core::fmt::{format_json_string_utf8, quote};
use bun_core::strings;
use bun_options_types::Format;
use bun_paths::Path;
use bun_sema::check::{ExportKind, Untyped};
use bun_sema::module_format::ModuleFormat;
use bun_sema::program::written_by_build;
use bun_sema::resolve::{
    get_declaration_file_extension, is_declaration_file_name, is_javascript, is_relative,
    mangle_scoped, match_pattern, split_package_name,
};
use bun_sema::util::{FxHashSet, SharedSort};
use bun_sema_driver::declaration_imports::{
    Declarations, Described, Import, ImportKind, ImportedDefault, Lost, Target, Unlisted, Written,
    assigns_untyped_import, export_only_the_value, write_imports,
};
use bun_sema_driver::host::{package_around, to_native};

use super::package_files::find_own_names;
use crate::cli::check_command::{DeclarationFile, Origin, has_types};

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
const JAVASCRIPT_EXTENSIONS: [(&[u8], &[u8]); 4] = [
    (b".d.ts", b".js"),
    (b".d.ts", b".jsx"),
    (b".d.mts", b".mjs"),
    (b".d.cts", b".cjs"),
];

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

/// `format`: `None` if nothing is bundled. Returns the paths of the files that they import and that are in `outdir`
/// already.
pub(crate) fn add_declaration_files(
    declarations: Vec<DeclarationFile>,
    root_directory: &[u8],
    outdir: Option<&[u8]>,
    format: Option<Format>,
    writes_package_json: bool,
    log: &Log,
    output_files: &mut Vec<OutputFile>,
) -> Vec<Vec<u8>> {
    let cwd = bun_resolver::fs::FileSystem::get().top_level_dir();
    let entry_point = declarations.iter().find_map(|it| it.entry_points.first());
    let of_entry_point = entry_point.and_then(|it| bun_paths::dirname(it));
    let own_names = find_own_names(
        of_entry_point
            .filter(|_| !writes_package_json)
            .unwrap_or(cwd),
        writes_package_json,
        &Path::resolve(&[cwd, outdir.unwrap_or_default()]),
        root_directory,
        output_files,
    );
    // With `allowJs`, a bundle that exports nothing has the globals of the scripts in it.
    let bundles_a_script = (declarations.iter())
        .any(|it| !it.declarations.is_module && (it.is_in_bundle || !it.entry_points.is_empty()));
    let mut placed: Vec<Placed> = Vec::with_capacity(declarations.len());
    // By source.
    let mut in_outdir: BTreeMap<Vec<u8>, (Vec<u8>, Vec<Import>)> = BTreeMap::new();
    for file in declarations {
        if let Origin::InOutdir(path) = file.origin {
            in_outdir.insert(file.source, (path, file.declarations.imports));
            continue;
        }
        let is_in_root = bun_paths::strip_prefix(&file.source, root_directory).is_some();
        let reason = match file.origin {
            _ if !file.entry_points.is_empty() => Reason::EntryPoint,
            Origin::Imported if format.is_some() && is_in_root && !is_javascript(&file.source) => {
                Reason::Bundled
            }
            _ => Reason::None,
        };
        let path = match file.origin {
            Origin::Described(Described::Ambient(_)) => bun_paths::basename(&file.source).to_vec(),
            Origin::Described(Described::Globals(_)) => {
                let star = strings::last_index_of_char(&file.source, b'*').unwrap_or_default();
                path_inside(root_directory, &[&file.source[..star], b".ts"].concat())
            }
            _ if !file.beside_source.is_empty() => path_inside(root_directory, &file.beside_source),
            _ => path_inside(root_directory, &file.source),
        };
        placed.extend(declaration_path(&path).map(|path| Placed { path, file, reason }));
    }
    let bundles: Vec<&OutputFile> = (output_files.iter())
        .filter(|it| it.output_kind == OutputKind::EntryPoint && it.loader.is_javascript_like())
        .filter(|it| it.input_loader != Loader::Html)
        .collect();
    keep_own_names(&mut placed, &own_names, root_directory);
    keep_what_is_imported(&mut placed);
    name_by_format(&mut placed, &bundles, format);
    if let Some(format) = format {
        place_beside_bundles(&mut placed, &bundles, format, log);
    }
    let kept = find_what_stays(&placed, &in_outdir);
    make_paths_unique(&mut placed, &kept);
    let paths: BTreeMap<&[u8], &[u8]> = (placed.iter())
        .map(|placed| (&placed.file.source[..], &placed.path[..]))
        .chain((in_outdir.iter()).map(|(source, (path, _))| (&source[..], &path[..])))
        .collect();
    warn_about_missing_types(&placed, (format.is_some(), writes_package_json), log);
    let added = placed.iter().map(|Placed { path, file, reason }| {
        let Declarations { text, imports, .. } = &file.declarations;
        let module_format = if path.ends_with(b".d.cts")
            || format == Some(Format::Cjs) && !path.ends_with(b".d.mts")
        {
            ModuleFormat::CommonJs
        } else {
            ModuleFormat::Esm
        };
        let write = |it: &Import| written_import(it, path, &paths);
        let mut text = write_imports(text, imports, module_format, &write);
        if file.declarations.has_export_assignment && assigns_untyped_import(&file.declarations) {
            export_only_the_value(&mut text);
        }
        let is_beside_bundle = bundles_a_script && *reason == Reason::EntryPoint;
        let is_marked = file.declarations.declares_globals || is_beside_bundle;
        if let Some(outdir) = outdir.filter(|_| is_marked) {
            let written_at = Path::resolve(&[cwd, outdir, path]);
            let source = file.source.strip_suffix(b"*").unwrap_or(&file.source);
            name_source(&mut text, &written_at, source, is_beside_bundle);
        }
        declaration_output_file(path.clone(), text)
    });
    output_files.extend(added);
    kept.into_iter().collect()
}

/// About the files that the entry points lead to. Nobody sees the types of the others.
fn warn_about_missing_types(
    placed: &[Placed],
    (is_bundled, writes_package_json): (bool, bool),
    log: &Log,
) {
    if !Kind::Warn.should_print(log.level.get()) {
        return;
    }
    let paths: BTreeSet<&[u8]> = placed.iter().map(|it| &it.path[..]).collect();
    let mut warned = FxHashSet::default();
    let mut unlisted = FxHashSet::default();
    let mut inferred = Vec::new();
    let warn = |text: String, location: &Option<bun_ast::Location>, notes: [Option<String>; 2]| {
        let note = |it: String| range_data(None, Range::NONE, it.into_bytes());
        log.add_and_count(Msg {
            kind: Kind::Warn,
            data: Data {
                text: text.into_bytes().into(),
                location: location.clone(),
            },
            notes: notes.into_iter().flatten().map(note).collect(),
            ..Default::default()
        });
    };
    let error = |path: &[u8]| {
        let path = quote(path);
        format!("Without \"skipLibCheck\", they also get an error in {path}")
    };
    let lost = |import: &Import| match &import.lost {
        Lost::Types => "get \"any\" for it".into(),
        Lost::Inherited(heir) => format!("can't use what {} inherits from it", quote(heir)),
        Lost::Exports => "can't import what \"export *\" takes from it".into(),
    };
    let mut warn_about_unlisted = |import: &Import, path: &[u8], named, why: &Unlisted| {
        let package = split_package_name(named).0;
        if !unlisted.insert((package, std::mem::discriminant(&import.lost))) {
            return;
        }
        // Without a bundle, the JavaScript imports what the statement names, unless it only names types.
        let may_run = !is_bundled && import.kind == ImportKind::Value;
        // `--library` writes a `package.json` without `imports`, and an `.aot.ts` file with the specifier as it is.
        let can_copy = !may_run && !writes_package_json;
        let (package, effect) = (quote(package), lost(import));
        let text = format!("{package} is not in \"dependencies\", so your users {effect}");
        let notes = [
            Some(error(path)),
            Some(how_to_list(named, why, (may_run, can_copy))),
        ];
        warn(text, &why.location, notes);
    };
    for index in find_reachable(placed, |it| it == Reason::EntryPoint) {
        let Placed { path, file, .. } = &placed[index];
        let Declarations { text, imports, .. } = &file.declarations;
        for import in imports {
            let specifier = || &text[import.start as usize + 1..import.end as usize - 1];
            if let Some((name, why)) = import.unlisted() {
                let named = name.unwrap_or_else(specifier);
                match why.is_inferred {
                    true => inferred.push((import, &path[..], named, why)),
                    false => warn_about_unlisted(import, path, named, why),
                }
                continue;
            }
            let Some((why, location)) = import.untyped() else {
                continue;
            };
            let specifier = specifier();
            let directory = bun_paths::dirname(path).filter(|_| is_relative(specifier));
            if !warned.insert((directory, specifier, std::mem::discriminant(&import.lost))) {
                continue;
            }
            let is_asset = is_relative(specifier)
                && bun_paths::extension(specifier).len() > 1
                && !has_types(specifier)
                && !matches!(why, Untyped::Source(_));
            let named = |rest: &[u8]| {
                let named = Path::join(&[directory.unwrap_or_default(), specifier, rest]);
                named.into_portable().as_bytes().to_vec()
            };
            let types = [
                declaration_path(&named(b""))
                    .unwrap_or_else(|| [&named(b"")[..], b".d.ts"].concat()),
                named(b"index.d.ts"),
            ];
            let names_other_types =
                is_relative(specifier) && types.iter().any(|it| paths.contains(&it[..]));
            let wrong = || "get \"any\" or the wrong types for it".into();
            let (for_what, effect, error) = match why {
                // They can have the file.
                Untyped::Loaded => (" for this import attribute", wrong(), None),
                _ if names_other_types => ("", wrong(), None),
                _ => ("", lost(import), Some(error(path))),
            };
            let notes = [error, how_to_add_types(why, specifier, is_asset)];
            let specifier = quote(specifier);
            let text = format!("{specifier} has no types{for_what}, so your users {effect}");
            warn(text, location, notes);
        }
    }
    // The statement that imports the package says more than the file of a type that is inferred from it.
    for (import, path, named, why) in inferred {
        warn_about_unlisted(import, path, named, why);
    }
}

/// `specifier` names the package. `may_run`: the JavaScript may import it too. `can_copy`: a name in `imports` works.
fn how_to_list(specifier: &[u8], why: &Unlisted, (may_run, can_copy): (bool, bool)) -> String {
    let package = split_package_name(specifier).0;
    let types = quote(&[b"@types/", &mangle_scoped(package)[..]].concat()).to_string();
    let listed = match (why.has_types_package, may_run) {
        (true, true) => format!("it and {types}"),
        (true, false) => types,
        (false, _) => "it".into(),
    };
    let add = format!("Add {listed} to \"dependencies\" or \"peerDependencies\"");
    if why.is_inferred {
        return format!("A type that is inferred in this file names it. {add}");
    }
    if !can_copy {
        return add;
    }
    let alias = [b"#", specifier].concat();
    format!(
        "{add}. To publish a copy of its types instead, add \"imports\": {{ {alias}: {} }} to package.json and import {alias}",
        quote(specifier),
        alias = quote(&alias),
    )
}

fn how_to_add_types(why: &Untyped, specifier: &[u8], is_asset: bool) -> Option<String> {
    let cwd = bun_resolver::fs::FileSystem::get().top_level_dir();
    let relative = |path: &[u8]| Path::relative(cwd, to_native(path)).into_portable();
    let shown = |path: &[u8]| quote(relative(path).as_bytes()).to_string();
    let declare = |name: &[u8]| format!("declare module {} {{ ... }}", quote(name));
    Some(match why {
        Untyped::Source(path) => format!(
            "Write the types in {}, or turn on \"allowJs\" in tsconfig.json",
            shown(&declaration_path_beside(path))
        ),
        Untyped::Package => format!(
            "Run \"bun add -d @types/{}\" if that exists, or write the types in a .d.ts file: {}",
            BStr::new(&mangle_scoped(split_package_name(specifier).0)),
            declare(specifier)
        ),
        Untyped::Shorthand(path, name) => format!(
            "{} declares it without types. Write them there: {}",
            shown(path),
            declare(name)
        ),
        Untyped::InstalledShorthand | Untyped::Loaded => {
            "Import it, and export a constant that has a type".into()
        }
        Untyped::Unknown if is_asset => {
            let pattern = [b"*", bun_paths::extension(specifier)].concat();
            format!("Write the types in a .d.ts file: {}", declare(&pattern))
        }
        Untyped::Unknown if is_relative(specifier) => return None,
        Untyped::Unknown => format!("Write the types in a .d.ts file: {}", declare(specifier)),
    })
}

fn source_of(bundle: &OutputFile) -> Vec<u8> {
    let cwd = bun_resolver::fs::FileSystem::get().top_level_dir();
    Path::resolve(&[cwd, &bundle.src_path]).to_vec()
}

/// An entry point's declaration file exports what its bundle exports. If the file with its types doesn't, or has
/// another format, that gets another path and a second file forwards to it.
fn place_beside_bundles(
    placed: &mut Vec<Placed>,
    bundles: &[&OutputFile],
    format: Format,
    log: &Log,
) {
    let imported: BTreeSet<Vec<u8>> = (placed.iter())
        .flat_map(|it| it.file.imported_sources().map(<[u8]>::to_vec))
        .collect();
    let of_entry_points = placed
        .iter_mut()
        .filter(|it| it.reason == Reason::EntryPoint);
    of_entry_points.for_each(|it| it.reason = Reason::Bundled);
    for bundle in bundles {
        let source = source_of(bundle);
        let output = Path::join(&[&bundle.dest_path]).into_portable();
        let path = declaration_path_beside(&output);
        let types = (placed.iter_mut()).find(|it| it.file.entry_points.contains(&source));
        let missing = types
            .as_ref()
            .map(|it| find_missing(&it.file, bundle, format));
        let missing = missing.unwrap_or_default();
        // Types inferred from data list every key, and a key like `a-b` is never a named export.
        let is_declared =
            |it: &&mut Placed| !matches!(it.file.origin, Origin::Described(Described::Json(_)));
        if let Some(first) = missing.first().filter(|_| types.iter().all(is_declared)) {
            let (output, first) = (quote(&output), quote(first));
            let more = match missing.len() - 1 {
                0 => String::new(),
                count => format!(" and {count} more"),
            };
            let warning =
                format_args!("{output} does not export {first}{more}, which its types declare");
            let note = format_args!(
                "The entry point is CommonJS, so the bundle only has a default export. Use the \"cjs\" output format to keep the names"
            );
            match bundle.exports.is_commonjs && bundle.input_loader.is_javascript_like() {
                true => log.add_range_warning_fmt_with_note(
                    None,
                    Range::NONE,
                    warning,
                    note,
                    Range::NONE,
                ),
                false => log.add_warning_fmt(None, Loc::EMPTY, warning),
            }
        }
        // It tells `exports.default = a` from `module.exports = a`.
        let is_other_value =
            |it: &(Vec<u8>, ExportKind)| it.0 != b"default" && it.1 == ExportKind::OwnValue;
        let assigned = types.as_ref().and_then(|it| it.file.assigned.as_ref());
        let assigns = |name: &[u8]| assigned.is_some_and(|it| it.iter().any(|it| it == name));
        let is_marked = format == Format::Cjs
            && match bundle.exports.is_commonjs {
                true => assigns(b"__esModule") && assigns(b"default"),
                false => bundle.exports.names.iter().any(|it| **it == *b"default"),
            };
        let marker = b"export declare const __esModule: true;\n";
        match types {
            Some(types)
                if format == Format::Iife
                    || types.reason != Reason::EntryPoint
                        && types.file.declarations.is_module
                        && missing.is_empty()
                        && !hides_values(&types.file, bundle, format)
                        && !types.file.has_default_for_module()
                        && (format == Format::Cjs || !types.path.ends_with(b".d.cts"))
                        && (bundle.exports.is_commonjs
                            || !types.file.declarations.has_export_assignment)
                        && (!is_marked
                            || types.file.exports.iter().any(is_other_value)
                            || !imported.contains(&types.file.source)) =>
            {
                if is_marked && !types.file.exports.iter().any(is_other_value) {
                    types.file.declarations.add(marker);
                }
                (types.path, types.reason) = (path, Reason::EntryPoint);
            }
            types => {
                let mut forwarding = forward(types.map(|it| &*it), &missing, bundle, format);
                let is_marked = is_marked && !bundle.exports.is_commonjs;
                forwarding.add(if is_marked { marker } else { b"" });
                let source = [&source[..], b"*"].concat();
                let file = DeclarationFile::new(source, forwarding, Origin::Imported);
                let reason = Reason::EntryPoint;
                placed.push(Placed { path, file, reason });
            }
        }
    }
}

/// The values that `types` export and `bundle` doesn't.
fn find_missing(types: &DeclarationFile, bundle: &OutputFile, format: Format) -> Vec<Vec<u8>> {
    let exports = &bundle.exports;
    let names: BTreeSet<&[u8]> = exports.names.iter().map(|it| &**it).collect();
    let is_missing = |(name, kind): &&(Vec<u8>, ExportKind)| match kind {
        ExportKind::Type | ExportKind::ValueAsType | ExportKind::ConstEnum => false,
        _ if format == Format::Iife || format == Format::Cjs && exports.is_commonjs => false,
        // TypeScript takes it for what `require()` returns, which only holds for an ES module.
        _ if format == Format::Cjs && name == b"module.exports" => true,
        ExportKind::ValueOfPackage if exports.has_more_names => false,
        _ if format == Format::Cjs && exports.has_more_names => false,
        _ => !names.contains(&name[..]),
    };
    (types
        .exports
        .iter()
        .filter(is_missing)
        .map(|it| it.0.clone()))
    .collect()
}

/// Are the Types Wrong misses the keyword in `export type *`, and expects the values in CommonJS.
fn hides_values(types: &DeclarationFile, bundle: &OutputFile, format: Format) -> bool {
    format == Format::Cjs
        && !bundle.exports.is_commonjs
        && (types.exports.iter()).any(|it| it.1 == ExportKind::ValueAsType)
}

fn forward(
    types: Option<&Placed>,
    missing: &[Vec<u8>],
    bundle: &OutputFile,
    format: Format,
) -> Declarations {
    let mut text = Declarations::default();
    let quoted = |name: &[u8]| match bun_core::lexer::is_identifier(name) {
        true => name.to_vec(),
        false => format_json_string_utf8(name, Default::default())
            .to_string()
            .into_bytes(),
    };
    let is_assigned = format == Format::Cjs && bundle.exports.is_commonjs;
    let Some(Placed { file, path, .. }) = types.filter(|it| it.file.declarations.is_module) else {
        if let Some(script) = types {
            text.add_import(b"import ", &script.file.source, b";\n");
        }
        let names = bundle.exports.names.iter().map(|it| quoted(it));
        let names = names
            .map(|it| [b"value as ", &it[..]].concat())
            .collect::<Vec<_>>();
        text.add(if names.is_empty() {
            &b""[..]
        } else {
            b"declare const value: any;\n"
        });
        match is_assigned {
            true => text.add(b"export = value;\n"),
            false if names.is_empty() => text.add(b"export {};\n"),
            false => text.add(&[b"export { ", &names.join(&b", "[..])[..], b" };\n"].concat()),
        }
        return text;
    };
    let has_export_assignment = file.declarations.has_export_assignment;
    let default: &[u8] = if bundle.exports.is_commonjs && file.has_default_for_module() {
        b"value.default"
    } else if bundle.exports.is_commonjs
        || has_export_assignment && bundle.exports.names.iter().any(|it| **it == *b"default")
    {
        b"value"
    } else if format != Format::Cjs && path.ends_with(b".d.cts") && file.has_default_export() {
        b"value.default"
    } else {
        b""
    };
    if !default.is_empty() {
        let keyword: &[u8] = if is_assigned { b"=" } else { b"default" };
        text.add_import(b"import value = require(", &file.source, b");\n");
        text.add(&[b"export ", keyword, b" ", default, b";\n"].concat());
    }
    if is_assigned {
        return text;
    }
    let has_star = !bundle.exports.is_commonjs
        && !has_export_assignment
        && !hides_values(file, bundle, format)
        && !missing.iter().any(|it| it == b"module.exports");
    if has_star {
        text.add_import(b"export * from ", &file.source, b";\n");
    }
    let (mut values, mut only_types) = (Vec::new(), Vec::new());
    let missing: BTreeSet<&Vec<u8>> = missing.iter().collect();
    for (name, kind) in &file.exports {
        match (missing.contains(name), kind) {
            _ if name == b"default" && !default.is_empty() => {}
            (true, ExportKind::Property) => {}
            (true, _) if name == b"module.exports" => {}
            (false, _) if has_star && name != b"default" => {}
            (true, _) | (_, ExportKind::Type | ExportKind::ValueAsType) => {
                only_types.push(quoted(name))
            }
            _ => values.push(quoted(name)),
        }
    }
    for (keyword, names) in [(&b"export { "[..], values), (b"export type { ", only_types)] {
        if !names.is_empty() {
            let before = [keyword, &names.join(&b", "[..]), b" } from "].concat();
            text.add_import(&before, &file.source, b";\n");
        }
    }
    text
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

/// They can lead to the types of an earlier build, and they're going to lead to those that are published.
fn keep_own_names(placed: &mut [Placed], names: &[Vec<u8>], root_directory: &[u8]) {
    let earlier: BTreeSet<Vec<u8>> = (placed.iter())
        .filter(|it| it.file.origin == Origin::HandWritten && it.reason == Reason::None)
        .map(|it| it.file.source.clone())
        .collect();
    for Placed { file, .. } in placed {
        let Declarations { text, imports, .. } = &mut file.declarations;
        for import in (imports.iter_mut()).filter(|it| it.kind != ImportKind::Reference) {
            let Some(source) = import.source().filter(|it| earlier.contains(*it)) else {
                continue;
            };
            let specifier = &text[import.start as usize + 1..import.end as usize - 1];
            // `publishConfig` can replace `./src/*` with `./dist/*`, where the file has to be then.
            let is_source = bun_paths::strip_prefix(source, root_directory).is_some();
            let matches = |name: &[u8]| !is_source && match_pattern(name, specifier).is_some();
            if !is_relative(specifier) && names.iter().any(|it| it == specifier || matches(it)) {
                import.target = Target::Package(None, None);
            }
        }
    }
}

fn keep_what_is_imported(placed: &mut Vec<Placed>) {
    for index in find_reachable(placed, |it| it != Reason::None) {
        placed[index].reason = placed[index].reason.min(Reason::Imported);
    }
    placed.retain(|placed| placed.reason != Reason::None);
}

/// The indices of the files whose reason `is_root`, and of what they lead to.
fn find_reachable(placed: &[Placed], is_root: fn(Reason) -> bool) -> BTreeSet<usize> {
    let index_of: BTreeMap<&[u8], usize> = (placed.iter().enumerate())
        .map(|(index, placed)| (&placed.file.source[..], index))
        .collect();
    let mut pending: Vec<usize> = (0..placed.len())
        .filter(|&index| is_root(placed[index].reason))
        .collect();
    let mut reachable: BTreeSet<usize> = pending.iter().copied().collect();
    while let Some(importer) = pending.pop() {
        let imported = placed[importer].file.imported_sources();
        let imported = imported.filter_map(|source| index_of.get(source).copied());
        pending.extend(imported.filter(|&index| reachable.insert(index)));
    }
    reachable
}

/// A declaration file has the format of the bundles. Among ES modules, it's CommonJS if only that can say what it
/// says. So is what it imports, and what imports its `exports.default`.
fn name_by_format(placed: &mut [Placed], bundles: &[&OutputFile], format: Option<Format>) {
    let imports = || placed.iter().flat_map(|it| &it.file.declarations.imports);
    let imported_for = |default: ImportedDefault| -> BTreeSet<&[u8]> {
        (imports()
            .filter(|it| it.default == default)
            .filter_map(Import::source))
        .collect()
    };
    let assigning = bundles.iter().filter(|it| it.exports.is_commonjs);
    let assigning: BTreeSet<Vec<u8>> = assigning.map(|it| source_of(it)).collect();
    let keeps_its_name = |it: &Placed| format.is_none() && it.reason == Reason::EntryPoint;
    let mut commonjs =
        &imported_for(ImportedDefault::WholeModule) - &imported_for(ImportedDefault::Export);
    let whole = placed
        .iter()
        .filter(|it| it.file.declarations.has_export_assignment);
    let whole: BTreeSet<&[u8]> = whole.map(|it| &it.file.source[..]).collect();
    let mut count = usize::MAX;
    while count != commonjs.len() {
        count = commonjs.len();
        for it in placed.iter() {
            let imports = &it.file.declarations.imports;
            let is_of_member = |import: &Import| {
                import.default == ImportedDefault::Export
                    && (import.source())
                        .is_some_and(|it| commonjs.contains(it) && !whole.contains(it))
            };
            let is_commonjs = match keeps_its_name(it) {
                true => it.path.ends_with(b".d.cts"),
                false => {
                    commonjs.contains(&it.file.source[..])
                        || it.file.declarations.has_export_assignment
                        || it.file.entry_points.iter().any(|it| assigning.contains(it))
                        || imports.iter().any(is_of_member)
                }
            };
            if is_commonjs {
                commonjs.insert(&it.file.source);
                commonjs.extend(it.file.imported_sources());
            }
        }
    }
    let beside_bundle = bundles
        .first()
        .map(|it| declaration_path_beside(&it.dest_path));
    let of_bundles = beside_bundle
        .as_ref()
        .map(|it| get_declaration_file_extension(it));
    let extensions: Vec<Option<&[u8]>> = (placed.iter())
        .map(|it| match commonjs.contains(&it.file.source[..]) {
            _ if keeps_its_name(it) => None,
            _ if !it.file.declarations.is_module && !whole.contains(&it.file.source[..]) => None,
            true if format != Some(Format::Cjs) => Some(&b".d.cts"[..]),
            _ => of_bundles,
        })
        .collect();
    for (Placed { path, .. }, extension) in placed.iter_mut().zip(extensions) {
        let old = get_declaration_file_extension(path);
        let is_known = JAVASCRIPT_EXTENSIONS.iter().any(|it| it.0 == old);
        *path = match extension {
            Some(new) if is_known => [&path[..path.len() - old.len()], new].concat(),
            // `a.d.css.ts` is `a.css.d.cts`.
            Some(new) if new != b".d.ts" => [&declared_path(path.clone())[..], new].concat(),
            _ => continue,
        };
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
    let mut pending: Vec<&Import> = (placed.iter())
        .flat_map(|it| &it.file.declarations.imports)
        .collect();
    while let Some(import) = pending.pop() {
        if let Some((path, imports)) = import.source().and_then(|it| in_outdir.get(it))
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

/// How one import of the declaration file at `from` is written. `paths` are by source.
fn written_import(import: &Import, from: &[u8], paths: &BTreeMap<&[u8], &[u8]>) -> Written {
    match &import.target {
        Target::Package(None, _) => return Written::Keep,
        Target::Package(Some(name), _) => return Written::Package(name.clone()),
        _ => {}
    }
    let Some(path) = import.source().and_then(|source| paths.get(source)) else {
        return Written::Drop;
    };
    let relative = Path::relative(bun_paths::dirname(from).unwrap_or_default(), path);
    let relative = relative.into_portable();
    let relative = match relative.starts_with(b"../") {
        true => relative.as_bytes().to_vec(),
        false => [b"./", relative.as_bytes()].concat(),
    };
    match (import.kind, get_declaration_file_extension(path)) {
        (ImportKind::Reference, _) => Written::File(relative),
        (_, b".d.json.ts") => Written::JsonFile(declared_path(relative)),
        _ => Written::File(declared_path(relative)),
    }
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

pub(super) fn declaration_path(source: &[u8]) -> Option<Vec<u8>> {
    if is_declaration_file_name(source) {
        return Some(source.to_vec());
    }
    (DECLARATION_EXTENSIONS.iter())
        .find_map(|(from, to)| Some([source.strip_suffix(*from)?, to].concat()))
}

pub(super) fn declaration_path_beside(javascript: &[u8]) -> Vec<u8> {
    (JAVASCRIPT_EXTENSIONS.iter())
        .find_map(|(to, from)| Some([javascript.strip_suffix(*from)?, to].concat()))
        .unwrap_or_else(|| [javascript, b".d.ts"].concat())
}

fn declaration_output_file(path: Vec<u8>, text: Vec<u8>) -> OutputFile {
    OutputFile {
        loader: Loader::Ts,
        input_loader: Loader::Ts,
        output_kind: OutputKind::Declaration,
        dest_path: path.into_boxed_slice(),
        size: text.len(),
        size_without_sourcemap: text.len(),
        value: OutputFileValue::Buffer {
            bytes: text.into_boxed_slice(),
        },
        ..OutputFile::zero_value()
    }
}
