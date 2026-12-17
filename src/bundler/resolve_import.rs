//! What the bundler adds to the resolver, which it shares with the runtime.

use bun_ast::{ImportKind, ImportRecord, Loader, SideEffects};
use bun_core::strings;
use bun_paths::{Path, fs};
use bun_resolver::fs::PathResolverExt as _;
use bun_resolver::{Error, Result as ResolveResult};

use crate::bundle_v2::BundleV2;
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
    source_dir: &[u8],
    record: &ImportRecord<'a>,
) -> Result<ResolveResult<'a>, Error> {
    let resolver = &mut transpiler.resolver;
    resolver.esm_failure = None;
    match resolver.resolve_with_framework(source_dir, record.path.text, record.kind) {
        // The resolver does this itself for CSS, whose printer puts the suffix back on the URL.
        Err(Error::ModuleNotFound) if !record.kind.is_from_css() => {
            resolve_without_suffix(transpiler, source_dir, record).ok_or(Error::ModuleNotFound)
        }
        result => result,
    }
}

/// Its path in `DISABLED_NAMESPACE`.
fn name_of_disabled(path: &fs::Path) -> Vec<u8> {
    match bun_paths::is_absolute(path.text) {
        true => (Path::relative(bun_core::top_level_dir(), path.text).into_portable()).to_vec(),
        false => path.text.to_vec(),
    }
}

impl<'a> BundleV2<'a> {
    /// For the modules whose extension does not say how to load them, whoever resolved them.
    pub(crate) fn choose_special_loader(
        &mut self,
        importer: &fs::Path,
        result: &mut ResolveResult<'a>,
        record: &mut ImportRecord<'a>,
    ) {
        // Force disabled modules to be empty. The rest is left to the printer: code calls the stub
        // that `require()` returns, and falls back when `import()` fails.
        let path = result.path_pair.primary;
        if path.is_disabled && path.is_file() {
            if matches!(
                record.kind,
                ImportKind::Composes | ImportKind::Require | ImportKind::Dynamic
            ) {
                return;
            }
            let name = self.graph.heap.alloc_slice_copy(&name_of_disabled(&path));
            *result = ResolveResult::default();
            result.path_pair.primary = fs::Path::init_with_namespace(name, DISABLED_NAMESPACE);
            // esbuild has one module for all importers. Their chunks then import each other, which
            // changes the order that they run in.
            if self.transpiler.options.code_splitting {
                let suffix = self
                    .graph
                    .heap
                    .alloc_slice_copy(&[b"?", importer.pretty].concat());
                result.path_pair.primary.set_ignored_suffix(suffix);
            }
            result.primary_side_effects_data = SideEffects::NoSideEffectsPureData;
            record.loader = Some(Loader::Empty);
        }

        // `require("yargs/yargs")`. Unlike in esbuild, "./CNAME" or "pkg/LICENSE" is an asset.
        if record.kind == ImportKind::Require
            && record.loader.is_none()
            && !result.flags.is_external()
            && path.is_file()
            && !strings::contains_char(path.name().filename, b'.')
            && path.loader(&self.transpiler.options.loaders).is_none()
            && path.is_node_module()
            && *(self.is_javascript_by_path.entry(path.text))
                .or_insert_with(|| is_javascript_module(path.text))
        {
            record.loader = Some(Loader::Js);
            // The "type" of its package is only for ".js" files.
            result.module_type = ModuleType::Unknown;
        }
    }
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

/// Vite's suffixes mean something in `bun run`, so a bundle that ignored them would be wrong.
pub(crate) fn can_ignore_suffix(options: &BundleOptions, path: &fs::Path, suffix: &[u8]) -> bool {
    ImportSuffix::find(suffix, path.loader(&options.loaders)).is_none()
}

/// Tries again with the URL query and/or hash removed.
fn resolve_without_suffix<'a>(
    transpiler: &mut Transpiler<'_>,
    source_dir: &[u8],
    record: &ImportRecord<'a>,
) -> Option<ResolveResult<'a>> {
    let (import_path, suffix) = split_suffix(record.path.text)?;
    let mut result = (transpiler
        .resolver
        .resolve(source_dir, import_path, record.kind))
    .ok()?;
    let path = &mut result.path_pair.primary;
    let options = &transpiler.options;
    if result.flags.is_external()
        || !path.is_file()
        || record.kind == ImportKind::RequireResolve
        || !can_ignore_suffix(options, path, suffix)
    {
        return None;
    }

    // The modules of the dev server, pages and style sheets are known by their path alone.
    if options.has_dev_server {
        if strings::contains_char(suffix, b'#') {
            return None;
        }
    } else if !(path.loader(&options.loaders)).is_some_and(|it| it == Loader::Html || it.is_css()) {
        path.set_ignored_suffix(suffix);
        result.path_pair.secondary = None;
    }
    Some(result)
}
