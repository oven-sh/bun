//! `build.resolve()`, once no `onResolve` callback has resolved the path.

use bun_ast::{ImportKind, Log, SideEffects};
use bun_resolver::{ExternalKind, Resolver};

use crate::bundle_v2::{BundleV2, files_key_on_disk};
use crate::bundle_v2::api::JSBundler::ResolveSuccess;
use crate::options::Target;
use crate::resolve_import::{
    DISABLED_URL, can_ignore_suffix, is_unknown_builtin, split_file_url, split_suffix,
};
use crate::transpiler::resolver_bundle_options_subset;

impl BundleV2<'_> {
    /// Runs on the plugins' thread while the bundle thread works, so like a parse worker it only reads options, and has its own resolver.
    #[optimize(size)]
    pub fn resolve_for_plugin(
        &self,
        target: Target,
        resolve_dir: &[u8],
        specifier: &[u8],
        kind: ImportKind,
        log: &Log,
    ) -> Option<ResolveSuccess> {
        let transpiler = self.target_transpilers.existing(self.transpiler(), target);
        let options = resolver_bundle_options_subset(&transpiler.options);
        let mut resolver = Resolver::for_worker(&transpiler.resolver, log, options);
        let mut ast_memory = bun_ast::ASTMemoryAllocator::default();
        let _ast_scope = ast_memory.enter();

        if let Some(files) = self.file_map {
            let importer = bun_paths::Path::from_parts(&[resolve_dir, b"importer"]);
            let arena = bun_alloc::Arena::new();
            if let Some(key) = files.resolve(&arena, &importer, None, specifier, kind) {
                return Some(match files_key_on_disk(files, &mut resolver, key, kind) {
                    Some(on_disk) => to_answer(&on_disk, specifier),
                    // A file in memory: see `ModuleSettings::of_file_in_memory`.
                    None => ResolveSuccess {
                        path: key.into(),
                        namespace: b"file"[..].into(),
                        suffix: Box::default(),
                        external: false,
                        is_side_effect_free: false,
                    },
                });
            }
        }

        let top_level_dir = bun_resolver::fs::FileSystem::get().top_level_dir();
        // The name of a virtual module from a Rollup plugin starts with a NUL.
        let resolve_dir = match bun_core::strings::contains_char(resolve_dir, 0) {
            true => b"",
            false => resolve_dir,
        };
        let resolve_dir = bun_paths::Path::resolve(&[top_level_dir, resolve_dir]);
        let mut resolve = |path: &[u8]| {
            let bust_count = Resolver::dir_cache_bust_count();
            let mut result = resolver.resolve_with_framework(&resolve_dir, path, kind);
            // As in `resolve_import_records`: the file can be newer than the cached listing of its directory.
            if result.is_err() && self.bun_watcher.is_some() {
                let importer = bun_paths::Path::from_parts(&[&resolve_dir, b"importer"]);
                if resolver.bust_dir_cache_from_specifier(&importer, path, kind)
                    || Resolver::dir_cache_bust_count() != bust_count
                {
                    result = resolver.resolve_with_framework(&resolve_dir, path, kind);
                }
            }
            Some(to_answer(&result.ok()?, specifier))
        };
        if kind == ImportKind::EntryPointBuild
            && bun_resolver::is_package_path(specifier)
            && let Some(file) = resolve(&[b"./", specifier].concat())
        {
            return Some(file);
        }
        resolve(specifier).or_else(|| {
            let of_url = split_file_url(specifier);
            let (path, suffix) = match &of_url {
                Some((path, query)) => (&path[..], *query),
                None => split_suffix(specifier)?,
            };
            let mut answer = resolve(path).filter(|answer| *answer.namespace == *b"file")?;
            answer.suffix = suffix.into();
            let path = bun_paths::fs::Path::init(&answer.path);
            can_ignore_suffix(&transpiler.options, &path, suffix).then_some(answer)
        })
    }
}

/// What an `onResolve` callback returns to get the same module.
fn to_answer(result: &bun_resolver::Result, specifier: &[u8]) -> ResolveSuccess {
    let (path, namespace): (&[u8], &[u8]) = match result.path_const() {
        // Disabled by the "browser" field. esbuild gives the path of the file, so a callback
        // that passes the answer on bundles the code that the field keeps out.
        None => (DISABLED_URL, b"dataurl"),
        Some(path) if result.flags.external_kind() == ExternalKind::ExternalRewritePath => {
            (path.text, b"")
        }
        Some(_) if result.flags.is_external() => (specifier, b""),
        Some(path) if path.is_file() => (path.text, b"file"),
        Some(path) => (path.text, path.namespace),
    };
    ResolveSuccess {
        path: path.into(),
        namespace: namespace.into(),
        suffix: Box::default(),
        external: result.flags.is_external(),
        is_side_effect_free: result.primary_side_effects_data != SideEffects::HasSideEffects
            && !is_unknown_builtin(path),
    }
}
