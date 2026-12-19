//! What the bundler adds to the resolver, which it shares with the runtime.

use bun_ast::{ImportAttribute, ImportAttributes, ImportKind, ImportRecord, Loader, SideEffects};
use bun_core::strings;
use bun_paths::{Path, fs};
use bun_resolver::fs::PathResolverExt as _;
use bun_resolver::{Error, Result as ResolveResult};

use crate::options::{BundleOptions, ImportSuffix, ModuleType};
use crate::transpiler::Transpiler;

/// The namespace of the empty modules that stand in for what a "browser" map disables.
pub(crate) const DISABLED_NAMESPACE: &[u8] = b"(disabled)";

/// What `build.resolve()` gives for such a module. BundlerPlugin.ts knows it too.
/// With even a comment for a body, it would lose the default export of an empty file.
pub(crate) const DISABLED_URL: &[u8] = b"data:text/javascript;disabled,";

pub(crate) fn stands_for_disabled_file(path: &fs::Path) -> bool {
    path.namespace == DISABLED_NAMESPACE || path.text == DISABLED_URL
}

pub(crate) fn resolve_import<'a>(
    transpiler: &mut Transpiler<'_>,
    arena: &'a bun_alloc::Arena,
    source_dir: &[u8],
    importer: Loader,
    record: &mut ImportRecord<'a>,
) -> Result<ResolveResult<'a>, Error> {
    let resolver = &mut transpiler.resolver;
    resolver.esm_failure = None;
    let mut result =
        match resolver.resolve_with_framework(source_dir, record.path.text, record.kind) {
            // The resolver does this itself for CSS, whose printer puts the suffix back on the URL.
            Err(Error::ModuleNotFound) if !record.kind.is_from_css() => {
                resolve_without_suffix(transpiler, arena, source_dir, importer, record)
                    .ok_or(Error::ModuleNotFound)?
            }
            result => result?,
        };

    // Force disabled modules to be empty. The rest is left to the printer: code calls the stub
    // that `require()` returns, and falls back when `import()` fails.
    let path = result.path_pair.primary;
    if path.is_disabled
        && path.is_file()
        && !matches!(
            record.kind,
            ImportKind::Composes | ImportKind::Require | ImportKind::Dynamic
        )
    {
        let name = match bun_paths::is_absolute(path.text) {
            true => arena.alloc_slice_copy(
                &Path::relative(bun_core::top_level_dir(), path.text).into_portable(),
            ),
            false => path.text,
        };
        result = ResolveResult::default();
        result.path_pair.primary = fs::Path::init_with_namespace(name, DISABLED_NAMESPACE);
        result.primary_side_effects_data = SideEffects::NoSideEffectsPureData;
        record.loader = Some(Loader::Empty);
    }

    // `require("yargs/yargs")`. Unlike in esbuild, "./CNAME" or "pkg/LICENSE" is an asset.
    if record.kind == ImportKind::Require
        && record.loader.is_none()
        && !result.flags.is_external()
        && path.is_file()
        && !strings::contains_char(path.name().filename, b'.')
        && path.loader(&transpiler.options.loaders).is_none()
        && path.is_node_module()
        && is_javascript_module(path.text)
    {
        record.loader = Some(Loader::Js);
        // The "type" of its package is only for ".js" files.
        result.module_type = ModuleType::Unknown;
    }

    Ok(result)
}

/// Parsing is not enough: "1.0" and "example.com" are valid JavaScript.
#[optimize(size)]
fn is_javascript_module(path: &[u8]) -> bool {
    if is_binary_file(path) {
        return false;
    }
    let contents = bun_sys::File::read_from(bun_sys::Fd::cwd(), path).unwrap_or_default();
    // Saves parsing a big data file. A top-level `this` and a direct `eval` use `exports` too.
    let signs: [&[u8]; 5] = [b"export", b"module", b"this", b"eval", b"\\u"];
    if !signs.iter().any(|sign| strings::contains(&contents, sign)) {
        return false;
    }
    let source = bun_ast::Source::init_path_string(path, &contents[..]);
    let arena = bun_alloc::Arena::new();
    let mut store = bun_ast::ASTMemoryAllocator::borrowing(&arena);
    let _scope = store.enter();
    let (log, define) = (bun_ast::Log::init(), bun_js_parser::Define::default());
    let mut options = bun_js_parser::ParserOptions::init(Default::default(), Loader::Js);
    options.bundle = true;
    options.features.no_macros = true;
    let parser = bun_js_parser::Parser::init(options, &log, &source, &define, &arena);
    let Ok(Ok(bun_js_parser::Result::Ast(ast))) = parser.map(|it| it.parse()) else {
        return false;
    };
    !log.has_errors()
        && (ast.uses_module_ref
            || ast.uses_exports_ref
            || ast.redirect_import_record_index.is_some()
            || !ast.export_keyword.is_empty())
}

fn is_binary_file(path: &[u8]) -> bool {
    let mut start = [b' '; 64];
    bun_sys::File::openat(bun_sys::Fd::cwd(), path, bun_sys::O::RDONLY, 0)
        .and_then(|file| file.read_all(&mut start))
        .is_ok_and(|_| strings::contains_char(&start, 0))
}

/// For a "file://" URL, what `bun run` takes it for: the path, and the query with its `?`.
pub(crate) fn split_file_url(specifier: &[u8]) -> Option<(Vec<u8>, &[u8])> {
    if !specifier.starts_with(b"file://") {
        return None;
    }
    let path = bun_url::path_from_file_url(&bun_core::StringView::borrow_utf8(specifier));
    if path.is_dead() || path.is_empty() {
        return None;
    }
    let end = strings::index_of_char_usize(specifier, b'#').unwrap_or(specifier.len());
    let url = &specifier[..end];
    let query = strings::index_of_char_usize(url, b'?').map_or(&b""[..], |start| &url[start..]);
    Some((path.to_owned_slice(), query))
}

pub(crate) fn split_suffix(specifier: &[u8]) -> Option<(&[u8], &[u8])> {
    // "/a.js" in a page was joined to the project's directory, whose name can have these characters.
    let project = bun_core::top_level_dir();
    let start = if specifier.starts_with(project) {
        project.len()
    } else {
        1
    };
    specifier.split_at_checked(start + strings::index_of_any(specifier.get(start..)?, b"?#")?)
}

/// What the bundle makes of a suffix that is not a part of the file's name.
pub(crate) enum SuffixInBundle {
    /// It only names one more copy of the module.
    Opaque,
    /// It is not a part of the module's name: the module is that of `with { type }` for this loader.
    Loader(Loader),
    /// Vite's suffixes mean something in `bun run`, so a bundle that ignored one would be wrong.
    Refused,
}

impl SuffixInBundle {
    /// `importer` is the loader of the importing file and its import. `build.resolve()` has none.
    pub(crate) fn of(
        options: &BundleOptions,
        path: &fs::Path,
        suffix: &[u8],
        importer: Option<(Loader, &ImportRecord)>,
    ) -> Self {
        let by_extension = path.loader(&options.loaders);
        let Some(meaning) = ImportSuffix::find(suffix, by_extension) else {
            return Self::Opaque;
        };
        let loader = match meaning {
            // `?inline` on a style sheet is `Raw` too. Vite gives the processed style sheet for it.
            ImportSuffix::Raw if strings::split(&suffix[1..], b"&").any(|it| it == b"raw") => {
                Loader::Text
            }
            ImportSuffix::Raw
            | ImportSuffix::Url
            | ImportSuffix::Inline
            | ImportSuffix::Init
            | ImportSuffix::Worker(_) => return Self::Refused,
        };
        if options.has_dev_server
            // The import of a copied file stays in the output, where only Bun reads its `type`.
            || by_extension == Some(Loader::Copy)
        {
            return Self::Refused;
        }
        let Some((importer, record)) = importer else {
            return Self::Loader(loader);
        };
        // A page runs its `<script src>`.
        if importer == Loader::Html {
            return Self::Refused;
        }
        let Some(written) = record.attributes.find(b"type") else {
            return Self::Loader(loader);
        };
        match Loader::from_type_attribute(written.value) {
            Some(it) if it == loader => Self::Loader(loader),
            // As in `bun run`, a `type` attribute that names another loader wins.
            Some(_) => Self::Opaque,
            None => Self::Refused,
        }
    }
}

/// Tries again with the URL query and/or hash removed, and with the path of a "file://" URL.
fn resolve_without_suffix<'a>(
    transpiler: &mut Transpiler<'_>,
    arena: &'a bun_alloc::Arena,
    source_dir: &[u8],
    importer: Loader,
    record: &mut ImportRecord<'a>,
) -> Option<ResolveResult<'a>> {
    let (import_path, suffix) = match split_file_url(record.path.text) {
        Some((path, query)) => (&*arena.alloc_slice_copy(&path), query),
        None => split_suffix(record.path.text)?,
    };
    let mut result = (transpiler
        .resolver
        .resolve(source_dir, import_path, record.kind))
    .ok()?;
    if suffix.is_empty() {
        return Some(result);
    }
    let path = &mut result.path_pair.primary;
    let options = &transpiler.options;
    if result.flags.is_external() || !path.is_file() || record.kind == ImportKind::RequireResolve {
        return None;
    }
    match SuffixInBundle::of(options, path, suffix, Some((importer, record))) {
        SuffixInBundle::Refused => return None,
        // What `onLoad` callbacks and the check of conflicting attributes read is the attribute.
        SuffixInBundle::Loader(loader) if record.attributes.find(b"type").is_none() => {
            let loc = record.range.loc;
            let written = record.attributes.entries;
            let type_attribute = ImportAttribute {
                key: b"type",
                value: loader.type_attribute().as_bytes(),
                key_loc: loc,
                value_loc: loc,
            };
            let entries = arena.alloc_slice_fill_copy(written.len() + 1, type_attribute);
            entries[..written.len()].copy_from_slice(written);
            record.set_attributes(ImportAttributes { entries });
        }
        SuffixInBundle::Loader(_) => {}
        // The modules of the dev server, pages and style sheets are known by their path alone.
        SuffixInBundle::Opaque if options.has_dev_server => {
            if strings::contains_char(suffix, b'#') {
                return None;
            }
        }
        SuffixInBundle::Opaque => {
            if !(path.loader(&options.loaders)).is_some_and(|it| it == Loader::Html || it.is_css())
            {
                path.set_ignored_suffix(suffix);
                result.path_pair.secondary = None;
            }
        }
    }
    Some(result)
}
