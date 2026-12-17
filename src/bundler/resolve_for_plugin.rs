//! `build.resolve()`, once no `onResolve` callback has resolved the path.

use bun_ast::{ImportKind, Log, SideEffects};
use bun_resolver::{ExternalKind, Resolver};
use bun_sys::EntryKind;

use crate::bundle_v2::BundleV2;
use crate::bundle_v2::api::JSBundler::ResolveSuccess;
use crate::options::Target;
use crate::resolve_import::{
    DISABLED_NAMESPACE, can_ignore_suffix, name_of_disabled, split_suffix,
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
            if let Some(result) = files.resolve(&arena, &importer, None, specifier, kind) {
                return Some(to_answer(&result, specifier));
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
            let mut result = resolver.resolve_with_framework(&resolve_dir, path, kind);
            // As in `resolve_import_records`: the file can be newer than the cached listing of its directory.
            if result.is_err() && self.bun_watcher.is_some() && !bun_resolver::is_package_path(path)
            {
                let file = bun_resolver::path_of_specifier(path, kind);
                let file = bun_paths::Path::resolve(&[&resolve_dir, &file]);
                let mut is_busted = false;
                for dir in [bun_paths::dirname_or_root(&file), &file] {
                    // A plugin can try many paths that do not exist, and a dropped listing is never freed.
                    let hash = hash_of_listing(dir);
                    let before = self.dirs_listed_for_plugins.lock().fetch_put(dir, hash);
                    is_busted |= before != Some(hash) && resolver.bust_dir_cache(dir);
                }
                if is_busted {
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
            let (path, suffix) = split_suffix(specifier)?;
            let mut answer = resolve(path).filter(|answer| *answer.namespace == *b"file")?;
            answer.suffix = suffix.into();
            let path = bun_paths::fs::Path::init(&answer.path);
            can_ignore_suffix(&transpiler.options, &path, suffix).then_some(answer)
        })
    }
}

/// Two writes can leave a directory with the same modification time.
fn hash_of_listing(dir: &[u8]) -> Option<u64> {
    let dir = bun_sys::open_dir_for_iteration(bun_sys::Fd::cwd(), dir)
        .map(bun_sys::File::from_fd)
        .ok()?;
    let mut entries = bun_sys::iterate_dir(dir.fd());
    let mut hash = 0;
    while let Some(entry) = entries.next().ok()? {
        let name = entry.name.slice_u8();
        let kind = match entry.kind() {
            EntryKind::SymLink | EntryKind::Unknown => {
                bun_sys::fstatat(dir.fd(), entry.name.as_zstr())
                    .map_or(EntryKind::Unknown, |target| {
                        bun_sys::kind_from_mode(target.st_mode as _)
                    })
            }
            kind => kind,
        };
        hash ^= bun_wyhash::hash_with_seed(kind as u64, name);
        if name == b"package.json" {
            hash ^= bun_wyhash::hash(&bun_sys::File::read_from(dir.fd(), name).unwrap_or_default());
        }
    }
    Some(hash)
}

/// What an `onResolve` callback returns to get the same module.
fn to_answer(result: &bun_resolver::Result, specifier: &[u8]) -> ResolveSuccess {
    let (path, namespace): (&[u8], &[u8]) = match result.path_const() {
        // Disabled by the "browser" field. esbuild gives the path of the file, so a callback
        // that passes the answer on bundles the code that the field keeps out.
        None => (
            &name_of_disabled(&result.path_pair.primary),
            DISABLED_NAMESPACE,
        ),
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
        is_side_effect_free: result.primary_side_effects_data != SideEffects::HasSideEffects,
    }
}
