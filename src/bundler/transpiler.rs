// ══════════════════════════════════════════════════════════════════════════
// `Transpiler` — the legacy single-file transpile path (pre-`bundle_v2`).
// ══════════════════════════════════════════════════════════════════════════

use core::cell::OnceCell;

use bun_alloc::Arena;
use bun_collections::HashMap;
use bun_collections::VecExt;
use bun_dotenv as dot_env;
use bun_js_parser as js_ast;
use bun_js_parser::lower::defer_requires::is_in_known_package;
use bun_resolver::fs as Fs;
use bun_resolver::{self as resolver, Resolver};

use crate::options::{self, RequestedNodeEnv};
use crate::{defines, no_bundle};

/// Keyed by source path hash.
pub(crate) type ResolveResults = HashMap<u64, ()>;
// `bun_collections::LinearFifo<T, DynamicBuffer<T>>` would be exact,
// but `DynamicBuffer` isn't re-exported from `bun_collections` yet. `VecDeque`
// is structurally equivalent (growable ring buffer); swap once the re-export lands.
pub(crate) type ResolveQueue = std::collections::VecDeque<resolver::Result<'static>>;

/// The parts of a transpiler that the parser calls into.
pub struct ParserHost<'host, 'a> {
    pub resolver: &'host mut Resolver<'a>,
    /// Replaces `resolver` for globs.
    glob_resolver: Option<&'host mut Resolver<'a>>,
    /// Receives the messages of the resolvers.
    pub resolver_log: &'host bun_ast::Log,
    /// [`Transpiler::env`] of a transpiler that is borrowed for `'host`.
    env: *const dot_env::Loader,
    /// Also for the caller of `new`, whose transpiler stays borrowed.
    pub options: &'host options::BundleOptions<'a>,
    /// A structured clone, for every macro call.
    pub macro_last_argument: Option<&'host [u8]>,
}

impl<'host, 'a> ParserHost<'host, 'a> {
    pub fn new(
        transpiler: &'host mut Transpiler<'a>,
        glob_resolver: Option<&'host mut Resolver<'a>>,
        resolver_log: &'host bun_ast::Log,
        macro_last_argument: Option<&'host [u8]>,
    ) -> Self {
        Self {
            resolver: &mut transpiler.resolver,
            glob_resolver,
            resolver_log,
            env: transpiler.env,
            options: &transpiler.options,
            macro_last_argument,
        }
    }

    pub fn env(&self) -> &dot_env::Loader {
        // SAFETY: as for `Transpiler::env`.
        unsafe { &*self.env }
    }
}

// Defined in `bun_js_parser_jsc::Macro`.
bun_core::declare_linked! {
    fn __bun_call_macro(
        host: &mut ParserHost<'_, '_>,
        arena: &Arena,
        import_record_path: &[u8],
        source_dir: &[u8],
        log: &bun_ast::Log,
        source: &bun_ast::Source,
        import_range: bun_ast::Range,
        caller: bun_ast::Expr,
        function_name: &[u8],
    ) -> Result<bun_ast::Expr, js_ast::Error>;
}

impl js_ast::Host for ParserHost<'_, '_> {
    fn call_macro(
        &mut self,
        arena: &Arena,
        import_record_path: &[u8],
        source_dir: &[u8],
        log: &bun_ast::Log,
        source: &bun_ast::Source,
        import_range: bun_ast::Range,
        caller: bun_ast::Expr,
        function_name: &[u8],
    ) -> Result<bun_ast::Expr, js_ast::Error> {
        __bun_call_macro(
            self,
            arena,
            import_record_path,
            source_dir,
            log,
            source,
            import_range,
            caller,
            function_name,
        )
    }

    fn resolve_glob_alias(
        &mut self,
        importer_dir: &[u8],
        glob: &[u8],
    ) -> Option<(Vec<u8>, Vec<u8>)> {
        let resolver = self.glob_resolver.as_deref_mut().unwrap_or(self.resolver);
        resolver.log.redirect_to(self.resolver_log, || {
            resolver.import_meta_glob_alias(importer_dir, glob)
        })
    }
}

/// This structure was the JavaScript transpiler before bundle_v2 was written. It
/// now acts mostly as a configuration object, but it also contains stateful
/// logic around logging errors (`log`) and module resolution (`resolve_queue`).
///
/// This object is not exclusive to bundle_v2/Bun.build; one of these is stored
/// on every VM so that the options can be used for transpilation.
pub struct Transpiler<'a> {
    pub options: options::BundleOptions<'a>,
    // Bundler is an AST crate per PORTING.md, so an arena is threaded even
    // though callers usually pass `bun.default_allocator`.
    pub arena: &'a Arena,
    pub(crate) result: options::TransformResult,
    pub resolver: Resolver<'a>,
    pub(crate) output_files: Vec<options::OutputFile>,
    pub(crate) resolve_results: Box<ResolveResults>,
    pub(crate) resolve_queue: ResolveQueue,
    pub(crate) elapsed: u64,

    // Raw ptr — the global `DotEnv::Loader` singleton.
    pub env: *mut dot_env::Loader,
}

impl<'a> Transpiler<'a> {
    // TODO: remove this method. it does not make sense
    pub fn set_arena(&mut self, arena: &'a Arena) {
        self.arena = arena;
        // `crate::Linker` is the unit stub — no `.arena` field.
        // `Resolver` dropped its `arena` field (global mimalloc; see
        // resolver/lib.rs `// arena: dropped`), so nothing left to thread.
    }

    #[inline]
    pub fn log(&self) -> &'a bun_ast::Log {
        self.resolver.log
    }

    /// Shared read-only borrow of the `DotEnv::Loader`. Prefer this over
    /// [`Self::env_mut`] when only inspecting env vars (e.g. `.get()`), so
    /// call sites can overlap with other `&` borrows of the same loader.
    #[inline]
    pub fn env(&self) -> &'a dot_env::Loader {
        // SAFETY: `self.env` is non-null after `init` — set to either the
        // caller-provided loader or the `dot_env::instance()` singleton, both of
        // which live for at least `'a`. Shared access cannot conflict with the
        // raw aliases in `resolver.env_loader` (those are reads or serialized
        // writes on the same thread).
        unsafe { &*self.env }
    }

    /// Reborrow the `DotEnv::Loader`. Returned lifetime is decoupled from
    /// `&self` so call sites in `configure_defines` / `run_env_loader` can
    /// hold it across disjoint `&mut self.options` / `&mut self.resolver`
    /// borrows.
    #[inline]
    pub fn env_mut(&self) -> &'a mut dot_env::Loader {
        // SAFETY: `self.env` is non-null after `init` — set to either the
        // caller-provided loader or the `dot_env::instance()` singleton, both of
        // which live for at least `'a`. No other live `&mut Loader` exists at
        // any call site (single-threaded; `resolver.env_loader` aliases as a
        // raw `NonNull`, never as a held `&mut`).
        unsafe { &mut *self.env }
    }

    /// For a scan that inlines no environment variable, because no branch on one is dead:
    /// ``require(`./config/${process.env.NODE_ENV}.js`)`` still has the path that a run loads.
    pub fn define_node_env_in_specifiers(&mut self) {
        let env = self.env_mut();
        for name in [b"NODE_ENV".as_slice(), b"BUN_ENV"] {
            let key = [b"process".as_slice(), b"env", name];
            if let Some(value) = env.get(name)
                && self.options.define.get(&key).is_none()
            {
                let data = defines::string_constant(value, self.arena);
                self.options.define.insert_in_specifiers(&key, data);
            }
        }
    }

    /// Per-worker / client-transpiler constructor.
    ///
    /// The prior bitwise
    /// `ptr::copy_nonoverlapping` aliased every `Box`/`Vec` between parent and
    /// worker; reassigning any of them on the worker (e.g.
    /// `resolver.caches = ...`) ran `Drop` on the parent's allocation. This
    /// constructor instead handles each field explicitly: `Copy`/raw-pointer
    /// fields are copied, owned fields are deep-cloned via
    /// [`options::BundleOptions::for_worker`] / [`Resolver::for_worker`], and
    /// per-worker scratch (`result`, `output_files`, `resolve_queue`, …) is
    /// freshly default-constructed.
    ///
    /// The returned value is a normal owned `Transpiler` whose `Drop` is sound
    /// — no `MaybeUninit` / `ptr::write` field-overwrite contract is needed by
    /// callers.
    pub fn for_worker(
        from: &Transpiler<'a>,
        arena: &'a Arena,
        log: &'a bun_ast::Log,
    ) -> Transpiler<'a> {
        let options = from.options.for_worker();
        let resolver_opts = resolver_bundle_options_subset(&options);
        let resolver = Resolver::for_worker(&from.resolver, log, resolver_opts);

        Transpiler {
            options,
            arena,
            // Per-worker scratch — workers never read the parent's accumulated state.
            result: options::TransformResult::default(),
            resolver,
            output_files: Vec::new(),
            resolve_results: Box::new(ResolveResults::default()),
            resolve_queue: ResolveQueue::default(),
            elapsed: 0,
            env: from.env,
        }
    }

    /// The defines of [`Self::for_worker`] point into the arena of the transpiler that has loaded them.
    pub fn load_own_defines(&mut self) -> crate::Result<()> {
        self.options.defines_loaded = false;
        let env = self.env_mut();
        self.options
            .load_defines(self.resolver.log, self.arena, Some(env))
    }

    /// Returns the resolver's auto-install package-manager handle. Errs when
    /// the one-time init fails (e.g. unreadable top-level directory).
    #[inline]
    pub fn get_package_manager(
        &mut self,
    ) -> crate::Result<*mut dyn bun_resolver::install_types::AutoInstaller> {
        self.resolver.get_package_manager().map_err(Into::into)
    }

    /// Reset the thread-local AST block stores (`Expr`/`Stmt`) and the side
    /// `AstAlloc` arena.
    pub(crate) fn reset_store(&self) {
        bun_ast::Expr::data_store_reset();
        bun_ast::Stmt::data_store_reset();
        // Side-arena for `AstAlloc` (e.g. `Vec<Property>` inside arena
        // `E::Object`) — same lifetime as the block-store. Only the bundler
        // resets it; install/`--define` (which also use the block-store) hold
        // `StoreRef`s across reset, see `store_ast_alloc_heap` doc. Must mirror
        // the block-store's early-return gate (`has_node_arena()`,
        // Stmt.rs `Store::reset`):
        // `ParseTask`/`RuntimeTranspilerStore` call this from inside an
        // `ASTMemoryAllocator::Scope` (where the block-store reset is a no-op
        // and the active `AstAlloc` state belongs to that scope, NOT the
        // side module). If we ran `store_ast_alloc_heap::reset()` there it
        // would bulk-free whatever side-state buffers earlier main-thread
        // transpiles left while `--define`/install still hold `StoreRef`s
        // into them (and the side module's debug assert that *its* state is
        // the installed one would fire).
        if !bun_ast::ast_memory_allocator::has_node_arena() {
            bun_ast::store_ast_alloc_heap::reset();
        }
    }

    fn _resolve_entry_point<'e>(
        &mut self,
        entry_point: &'e [u8],
        dot_slash: &'e OnceCell<Vec<u8>>,
    ) -> crate::Result<resolver::Result<'e>> {
        let top_level_dir = Fs::FileSystem::get().top_level_dir();
        let first = match self.resolver.resolve_with_framework(
            top_level_dir,
            entry_point,
            bun_ast::ImportKind::EntryPointBuild,
        ) {
            Ok(r) if !r.flags.is_external() => return Ok(r),
            // A data: URL whose MIME type is not code; there is no module in it.
            Ok(r) if r.path_pair.primary.is_data_url() => {
                Err(resolver::Error::ModuleNotFound.into())
            }
            // A builtin. `reject_unbundleable_entry_point` reports it unless the name is also a file.
            Ok(builtin) => Ok(builtin),
            Err(err) => Err(err.into()),
        };

        // Relative entry points that were not resolved to a node_modules package are
        // interpreted as relative to the current working directory.
        if !bun_paths::is_absolute(entry_point)
            && bun_paths::without_leading_dot_slash(entry_point) == entry_point
        {
            let prefixed = dot_slash.get_or_init(|| [b"./", entry_point].concat());
            assert_eq!(&prefixed[2..], entry_point, "`dot_slash` was reused");
            if let Ok(r) = self.resolver.resolve(
                top_level_dir,
                prefixed,
                bun_ast::ImportKind::EntryPointBuild,
            ) {
                if !r.flags.is_external() {
                    return Ok(r);
                }
            }
            // return the original result
        }
        first
    }

    /// Resolve an entry-point specifier, busting the directory cache and
    /// retrying once on failure before reporting the error to the log.
    /// The result may borrow `entry_point` and `dot_slash`, an empty cell for its `./` spelling.
    pub fn resolve_entry_point<'e>(
        &mut self,
        entry_point: &'e [u8],
        dot_slash: &'e OnceCell<Vec<u8>>,
    ) -> crate::Result<resolver::Result<'e>> {
        let bust_count = Resolver::dir_cache_bust_count();
        match self._resolve_entry_point(entry_point, dot_slash) {
            Ok(r) => self.reject_unbundleable_entry_point(r, entry_point),
            Err(err) => {
                // Bust directory cache and try again
                let top_level_dir = Fs::FileSystem::get().top_level_dir();
                let buster_name = bun_paths::Path::resolve(&[top_level_dir, entry_point, b".."]);
                let mut busted = self.resolver.bust_dir_cache(&buster_name);
                // `load_as_file` caches the listing under the entry point's own spelling.
                if bun_paths::is_absolute(entry_point) {
                    let as_spelled = bun_paths::dirname_or_root(entry_point);
                    busted |= self.resolver.bust_dir_cache(as_spelled);
                    if bun_paths::has_trailing_sep(entry_point) {
                        let directory = bun_paths::Path::resolve(&[top_level_dir, entry_point]);
                        busted |= self.resolver.bust_dir_cache(&directory);
                    }
                }

                // Only re-query if we previously had something cached.
                if busted || Resolver::dir_cache_bust_count() != bust_count {
                    if let Ok(result) = self._resolve_entry_point(entry_point, dot_slash) {
                        return self.reject_unbundleable_entry_point(result, entry_point);
                    }
                    // ignore this error, we will print the original error
                }

                self.log().add_error_fmt(
                    None,
                    bun_ast::Loc::EMPTY,
                    format_args!("{}", EntryPointFailure { err, entry_point }),
                );
                Err(err)
            }
        }
    }

    /// A disabled module imports as `{}` and an external one stays an import. An entry point has
    /// nothing to emit in either case. `--external` skips entry points, so external means builtin.
    fn reject_unbundleable_entry_point<'e>(
        &self,
        resolved: resolver::Result<'e>,
        entry_point: &[u8],
    ) -> crate::Result<resolver::Result<'e>> {
        let is_builtin = if resolved.flags.is_external() {
            true
        } else if resolved.path_const().is_some() {
            return Ok(resolved);
        } else {
            // Stubbed builtins carry the "node" namespace; anything else came from a "browser" map.
            resolved.path_pair.primary.namespace == b"node"
        };

        if is_builtin {
            self.log().add_error_fmt(
                None,
                bun_ast::Loc::EMPTY,
                format_args!(
                    "Cannot use \"{}\" as an entry point: it resolves to a builtin module",
                    bstr::BStr::new(entry_point)
                ),
            );
        } else {
            self.log().add_error_fmt(
                None,
                bun_ast::Loc::EMPTY,
                format_args!(
                    "Cannot use \"{}\" as an entry point: the \"browser\" field in package.json disables it",
                    bstr::BStr::new(entry_point)
                ),
            );
        }
        Err(crate::Error::ResolveMessage)
    }

    pub fn set_node_env(&mut self, requested: RequestedNodeEnv) {
        self.options.env.node_env = match requested {
            RequestedNodeEnv::Unspecified => options::ForceNodeEnv::Unspecified,
            RequestedNodeEnv::Development => options::ForceNodeEnv::Development,
            RequestedNodeEnv::Production => options::ForceNodeEnv::Production,
            RequestedNodeEnv::ProductionByDefault => match self.defined_node_env() {
                Some(it) if it.eql_comptime(b"development") => options::ForceNodeEnv::Development,
                _ => options::ForceNodeEnv::Production,
            },
        };
    }

    /// Of several spellings of the key, the one that `defines_from_transform_options` keeps.
    fn text_of_defined_node_env(&self) -> Option<&[u8]> {
        let define = self.options.transform_options.define.as_ref()?;
        (define.keys.iter().zip(&define.values))
            .filter(|(key, _)| defines::is_node_env_key(key))
            .max_by_key(|&(key, _)| key)
            .map(|(_, text)| &**text)
    }

    fn defined_node_env(&self) -> Option<bun_ast::StoreRef<bun_ast::E::String>> {
        let text = self.text_of_defined_node_env()?;
        // `configure_defines` reports what is wrong with the text.
        let log = bun_ast::Log::init();
        let data = defines::parse_define_expr(text, &log, self.arena).ok()?;
        match data.expr? {
            defines::DefineExpr::Constant(value) => value.e_string(),
            _ => None,
        }
    }

    /// For a process that has loaded no `.env` file yet: the mode also chooses those.
    pub fn set_node_env_of_process(&mut self, requested: RequestedNodeEnv) {
        self.set_node_env(requested);
        if let Some(value) = self.options.env.node_env.value() {
            self.env_mut().set_node_env(value);
        }
    }

    /// Whether this is a production build, as opposed to `NODE_ENV=production` in the process.
    pub fn builds_for_production(&self) -> bool {
        self.options.production && self.options.env.node_env != options::ForceNodeEnv::Unspecified
    }

    /// Load env files and build `options.define`. Idempotent — a no-op once
    /// `options.defines_loaded` is set.
    pub fn configure_defines(&mut self) -> crate::Result<()> {
        if self.options.defines_loaded {
            return Ok(());
        }

        if self.options.target == options::Target::BunMacro {
            self.options.env.behavior = bun_options_types::schema::api::DotEnvBehavior::Prefix;
            self.options.env.prefix = Box::from(b"BUN_".as_slice());
        }

        self.run_env_loader(self.options.env.disable_default_env_files)?;

        let env_loader = self.env_mut();
        let mut mode = match self.options.env.node_env {
            options::ForceNodeEnv::Unspecified if env_loader.is_production() => {
                options::ForceNodeEnv::Production
            }
            mode => mode,
        };

        // `load_defines` injects a default `process.env.NODE_ENV`; sample the
        // explicit sources first so that default isn't mistaken for user intent
        // and `force_node_env` stays `Unspecified` (tsconfig jsx stays in control).
        let had_explicit_node_env =
            env_loader.get_node_env().is_some() || self.text_of_defined_node_env().is_some();

        // `parse_env_json` needs a thread-local AST store to build
        // `E::String` nodes in. That work
        // is now done lazily inside `parse_define_expr`, only on the JSON-parse
        // slow path — the common case (`bun run` with no user `--define`)
        // resolves every define through the literal fast path and never
        // allocates an AST store. A store lazily created on the slow path is
        // reclaimed by the next `Store::begin()` (every subsequent file parse),
        // so the dropped `defer reset` is a no-op in practice.

        // Spec passed `&this.options.env` as a separate arg; `load_defines` now
        // reads `&self.env` internally so the disjoint borrow is resolved
        // inside the `&mut self` scope without `unsafe`.
        self.options
            .load_defines(self.resolver.log, self.arena, Some(env_loader))?;

        if had_explicit_node_env
            && let Some(node_env) = self.options.define.get(defines::NODE_ENV)
            && let Some(defines::DefineExpr::Constant(value)) = &node_env.expr
            && let Some(s) = value.e_string()
        {
            if s.eql_comptime(b"production") {
                mode = options::ForceNodeEnv::Production;
            } else if s.eql_comptime(b"development") {
                mode = options::ForceNodeEnv::Development;
            }
        }

        match mode {
            options::ForceNodeEnv::Development => {
                self.options.set_production(false);
                self.resolver.opts.set_production(false);
                self.options.force_node_env = options::ForceNodeEnv::Development;
                self.resolver.opts.force_node_env = options::ForceNodeEnv::Development;
            }
            options::ForceNodeEnv::Production => {
                self.options.set_production(true);
                self.resolver.opts.set_production(true);
            }
            options::ForceNodeEnv::Unspecified => {}
        }
        Ok(())
    }

    /// The resolver
    /// crate carries a FORWARD_DECL subset of `BundleOptions`, so re-project
    /// rather than `Clone`. Called after `init_transpiler` mutates
    /// `self.options` so the resolver sees the same conditions/target.
    pub fn sync_resolver_opts(&mut self) {
        // Reading it again would repeat its warnings.
        let tsconfig_override_json = self.resolver.opts.tsconfig_override_json.take();
        self.resolver.opts = resolver_bundle_options_subset(&self.options);
        self.resolver.opts.tsconfig_override_json = tsconfig_override_json;
    }
}

// ══════════════════════════════════════════════════════════════════════════
// `configure_from_tsconfig` / `run_env_loader`
// ══════════════════════════════════════════════════════════════════════════

use bun_resolver::tsconfig_json::TSConfigJSON;

/// What a failed [`Transpiler::resolve_entry_point`] logs: `Could not find the entry point "x"`,
/// or for another error, `Could not resolve the entry point "x": <error>`.
pub struct EntryPointFailure<'a> {
    pub err: crate::Error,
    pub entry_point: &'a [u8],
}

impl core::fmt::Display for EntryPointFailure<'_> {
    fn fmt(&self, f: &mut core::fmt::Formatter<'_>) -> core::fmt::Result {
        let entry_point = bstr::BStr::new(self.entry_point);
        let name = self.err.name();
        if name == "ModuleNotFound" {
            write!(f, "Could not find the entry point \"{entry_point}\"")
        } else {
            let why = bun_core::coreutils_error_map::Described(name);
            write!(
                f,
                "Could not resolve the entry point \"{entry_point}\": {why}"
            )
        }
    }
}

/// D042: resolver-side and bundler-side `jsx::Pragma` are now the SAME
/// nominal type (`bun_options_types::jsx::Pragma`). Identity clone; kept so
/// existing call sites compile unchanged.
#[inline(always)]
fn jsx_pragma_from_resolver(
    src: &bun_resolver::tsconfig_json::options::jsx::Pragma,
) -> crate::options_impl::jsx::Pragma {
    src.clone()
}

/// D042: types unified — delegate to the resolver's own
/// `TSConfigJSON::merge_jsx` (5-field conditional copy keyed on `jsx_flags`).
#[inline]
fn merge_tsconfig_jsx_into(tsconfig: &TSConfigJSON, out: &mut crate::options_impl::jsx::Pragma) {
    *out = tsconfig.merge_jsx(core::mem::take(out));
}

impl<'a> Transpiler<'a> {
    /// Configures JSX, decorators and class fields from the top-level directory's `tsconfig.json`.
    pub fn configure_from_tsconfig(&mut self) {
        // Most of the time, this will already be cached
        let top_level_dir = Fs::FileSystem::get().top_level_dir();
        if let Ok(Some(root_dir)) = self.resolver.read_dir_info(top_level_dir) {
            self.note_stated_jsx(root_dir);
            if let Some(tsconfig) = self.resolver.tsconfig_json(root_dir) {
                // If we don't explicitly pass JSX, try to get it from the root tsconfig
                if self.options.transform_options.jsx.is_none() {
                    self.options.jsx = options::jsx::Pragma {
                        side_effects: self.options.jsx.side_effects,
                        ..jsx_pragma_from_resolver(&tsconfig.jsx)
                    };
                }
                self.options.ts_config = tsconfig.settings();
            }
        }
    }

    /// After [`Self::configure_from_tsconfig`], for a transpiler that was not made from the options of the process.
    pub fn inherit_stated_jsx(&mut self, stated: &bun_options_types::schema::api::Jsx) {
        self.options.jsx.set_stated(stated.clone());
        let top_level_dir = Fs::FileSystem::get().top_level_dir();
        if let Ok(Some(root_dir)) = self.resolver.read_dir_info(top_level_dir) {
            self.resolver.note_stated_jsx(stated, root_dir);
        }
    }

    fn note_stated_jsx(&mut self, working_directory: &bun_resolver::DirInfo) {
        if let Some(stated) = &self.options.transform_options.jsx {
            self.resolver.note_stated_jsx(stated, working_directory);
        }
    }

    /// For a module from a plugin or from `files`. No directory's tsconfig.json applies to it, but an override does.
    pub(crate) fn configure_virtual_module(&mut self, result: &mut bun_resolver::Result<'_>) {
        result.jsx = self.options.jsx.clone();
        if let Some(Some(tsconfig)) = self.resolver.tsconfig_override() {
            merge_tsconfig_jsx_into(&tsconfig, &mut result.jsx);
            result.ts_config = tsconfig.settings();
        }
        result.jsx.development = self.options.forced_jsx_development();
    }

    /// [`bun_resolver::Resolver::aot_package_config`]. It fills caches of the resolver, so only the thread that owns this
    /// `Transpiler` may ask. A thread that works on a copy is handed the answer.
    pub fn find_aot_package_config(
        &mut self,
        path: &[u8],
        loader: options::Loader,
    ) -> Option<std::sync::Arc<TSConfigJSON>> {
        match loader.is_typescript() {
            true => self.resolver.aot_package_config(path),
            false => None,
        }
    }

    /// Load `.env` files into the env loader according to
    /// `options.env.behavior`.
    pub fn run_env_loader(&mut self, skip_default_env: bool) -> crate::Result<()> {
        use bun_options_types::schema::api::DotEnvBehavior;
        // Derived once up front; no other live `&mut` to this `Loader` exists
        // for the duration of this call.
        let env: &mut dot_env::Loader = self.env_mut();

        match self.options.env.behavior {
            DotEnvBehavior::prefix
            | DotEnvBehavior::load_all
            | DotEnvBehavior::load_all_without_inlining => {
                // Process always has highest priority. Load process env vars
                // unconditionally before attempting directory traversal, so
                // that inherited environment variables are always available
                // even when a parent directory is not readable.
                let was_production = self.options.production;
                env.load_process();
                let has_production_env = env.is_production();
                if !was_production && has_production_env {
                    self.options.set_production(true);
                    // The resolver's FORWARD_DECL `BundleOptions` now exposes
                    // `set_production` (flips `production` + `jsx.development`
                    // and self-guards on `force_node_env`; resolver/lib.rs).
                    // Call it directly so resolver-side production gating
                    // (conditional-export `"production"` matching) stays in
                    // sync, instead of the partial single-field write.
                    self.resolver.opts.set_production(true);
                }

                // `new Bun.Transpiler()` in an executable gets here, in any directory of the user.
                let loads_default_files = !skip_default_env && self.options.env.files.is_empty();
                let dir_is_needed = loads_default_files || self.resolver.opts.load_tsconfig_json;

                // Load the project root for .env file discovery. If the cwd
                // (or a parent) is unreadable, readDirInfo may return null;
                // bail out of .env file loading in that case, but process
                // env vars were already loaded above.
                let dir = if dir_is_needed {
                    let top_level_dir = Fs::FileSystem::get().top_level_dir();
                    let dir_info = match self.resolver.read_dir_info(top_level_dir) {
                        Ok(Some(d)) => d,
                        _ => return Ok(()),
                    };

                    self.note_stated_jsx(dir_info);
                    if let Some(tsconfig) = self.resolver.tsconfig_json(dir_info) {
                        self.options.jsx = tsconfig.merge_jsx_under(
                            &self.resolver.stated_jsx,
                            core::mem::take(&mut self.options.jsx),
                        );
                    }

                    // Copy the listing's basenames out under the `entries` lock,
                    // refreshing it at our generation in the same critical
                    // section: concurrent resolvers rewrite the `DirEntry` map in
                    // place under that lock, and `dot_env::Loader::load` does
                    // file I/O between probes.
                    let mut entries_map = Fs::FileSystem::get().fs.entries.lock();
                    match dir_info.get_entries(&mut entries_map, self.resolver.generation) {
                        Some(entries) => dot_env::DirEntryKeys(
                            entries.data.iter().map(|(k, _)| Box::from(&**k)).collect(),
                        ),
                        None => return Ok(()),
                    }
                } else {
                    dot_env::DirEntryKeys(Vec::new())
                };

                // `Env.files: Box<[Box<[u8]>]>` but `Loader::load`
                // wants `&[&[u8]]`. Re-borrow into a small Vec; the explicit
                // `--env-file` list is bounded (CLI args), not hot-path.
                let env_files: Vec<&[u8]> = self.options.env.files.iter().map(|f| &**f).collect();

                let suffix = if self.options.is_test() || env.is_test() {
                    dot_env::DotEnvFileSuffix::Test
                } else if self.options.production {
                    dot_env::DotEnvFileSuffix::Production
                } else {
                    dot_env::DotEnvFileSuffix::Development
                };
                env.load(&dir, &env_files, suffix, skip_default_env)?;
            }
            DotEnvBehavior::disable => {
                env.load_process();
                if env.is_production() {
                    self.options.set_production(true);
                    // See note in the `.prefix` arm.
                    self.resolver.opts.set_production(true);
                }
            }
            DotEnvBehavior::_none => {}
        }

        if env.get(b"BUN_DISABLE_TRANSPILER").unwrap_or(b"0") == b"1" {
            self.options.disable_transpilation = true;
        }
        Ok(())
    }
}

// ══════════════════════════════════════════════════════════════════════════
// `ParseResult` / `AlreadyBundled` / `ParseOptions` + `Transpiler::parse*`
// — used by `ModuleLoader::transpile_source_code` (jsc_hooks.rs) and
// `JSTranspiler`. The body of
// `parse_internal` does the source-load
// step (virtual / client-entry / `node:` fallback) and dispatches to the
// per-loader transpile branches.
// ══════════════════════════════════════════════════════════════════════════

use crate::bun_node_fallbacks as NodeFallbackModules;
use crate::entry_points as EntryPoints;
use bun_core::strings;
use bun_resolver::package_json::MacroMap as MacroRemap;
use bun_sys::Fd as FD;

/// How a parsed source was found to be pre-bundled (plain source vs. cached
/// bytecode, ESM vs. CJS).
#[derive(Default)]
pub enum AlreadyBundled {
    #[default]
    None,
    SourceCode,
    SourceCodeCjs,
    Bytecode(Box<[u8]>),
    BytecodeCjs(Box<[u8]>),
}

impl AlreadyBundled {
    pub fn is_common_js(&self) -> bool {
        matches!(
            self,
            AlreadyBundled::SourceCodeCjs | AlreadyBundled::BytecodeCjs(_)
        )
    }
    pub fn into_bytecode(self) -> Box<[u8]> {
        match self {
            AlreadyBundled::Bytecode(bytes) | AlreadyBundled::BytecodeCjs(bytes) => bytes,
            _ => Box::default(),
        }
    }
}

/// Output of the transpiler's parse step: the parsed AST plus its source and
/// loader metadata.
pub struct ParseResult<'a> {
    pub source: bun_ast::Source<'a>,
    pub loader: options::Loader,
    pub ast: bun_ast::Ast<'a>,
    pub already_bundled: AlreadyBundled,
    pub empty: bool,
}

impl<'a> ParseResult<'a> {
    #[inline]
    fn empty_with(
        arena: &'a bun_alloc::Arena,
        source: bun_ast::Source<'a>,
        loader: options::Loader,
    ) -> Self {
        ParseResult {
            source,
            loader,
            ast: bun_ast::Ast::empty_in(arena),
            already_bundled: AlreadyBundled::None,
            empty: true,
        }
    }
}

/// Per-file inputs to the transpiler's parse step.
impl ParseOptions<'_, '_> {
    /// What a package with the "aot" condition says about JSX, decorators and class fields, in place of what the program says.
    pub fn apply_aot_package_config(&mut self, own: &TSConfigJSON) {
        self.jsx = own.merge_jsx(crate::options_impl::jsx::Pragma {
            development: self.jsx.development,
            ..Default::default()
        });
        self.ts_config = own.settings();
    }
}

pub struct ParseOptions<'a, 'b> {
    pub arena: &'a Arena,
    pub log: &'a bun_ast::Log,
    pub dirname_fd: FD,
    pub file_descriptor: Option<FD>,

    /// On exception, we might still want to watch the file.
    pub opened_file: Option<&'b mut Option<bun_sys::File>>,

    pub path: bun_paths::fs::Path<'a>,
    pub loader: options::Loader,
    /// `BundleOptions.jsx` — the file-backed `options_impl::jsx::Pragma`, NOT
    /// the lib.rs shim. Callers pass `transpiler.options.jsx.clone()`.
    pub jsx: crate::options_impl::jsx::Pragma,
    pub macro_remappings: MacroRemap,
    pub macro_last_argument: Option<&'a [u8]>,
    pub virtual_source: Option<&'b bun_ast::Source<'a>>,
    /// Owns the decoded body if `path` is a `data:` URL. Not needed with a `virtual_source`.
    pub data_url_body: Option<&'a mut Vec<u8>>,
    pub replace_exports: Option<&'b bun_ast::runtime::ReplaceableExportMap>,
    pub test_role: bun_ast::runtime::TestRunRole,
    pub set_breakpoint_on_first_line: bool,
    pub ts_config: bun_options_types::tsconfig::TSConfig,
    pub remove_cjs_module_wrapper: bool,

    pub dont_bundle_twice: bool,
    pub allow_commonjs: bool,
    /// `"type"` from `package.json`. Used to make sure the parser defaults
    /// to CommonJS or ESM based on what the package.json says, when it
    /// doesn't otherwise know from reading the source code.
    ///
    /// See: https://nodejs.org/api/packages.html#type
    pub module_type: options::ModuleType,

    pub runtime_transpiler_cache: Option<&'b mut dyn js_ast::TranspilerCache>,

    pub keep_json_and_toml_as_one_statement: bool,
    pub allow_bytecode_cache: bool,
}

use bun_options_types::schema::api;

// ── type unification (parse_maybe Js/Ts arm) ─────────────────────────────
// `ModuleType` and `Define` are shared with `bun_js_parser` (canonical defs live in the
// lower-tier crate; bundler re-exports). There are no by-value conversion
// shims — `to_parser_module_type` is an identity fn and `parse_maybe`
// threads `self.options.define` directly.
//
// D042 UNIFIED: `crate::options_impl::jsx::Pragma` IS
// `js_ast::parser::options::JSX::Pragma` (both re-export
// `bun_options_types::jsx::Pragma`). Only the `_None → Automatic` fold is
// applied so parser-side `== Automatic` checks in visitExpr/parseJSXElement
// keep their pre-unification semantics (parser only ever sees a resolved
// runtime).
#[inline]
pub(crate) fn to_parser_jsx_pragma(
    mut p: crate::options_impl::jsx::Pragma,
) -> js_ast::parser::options::JSX::Pragma {
    use crate::options_impl::jsx::Runtime;
    if p.runtime == Runtime::_None {
        p.runtime = Runtime::Automatic;
    }
    p
}

/// The TSX module that the `.mdx` file `source` compiles to, under the file's own
/// path so diagnostics name it. `None` once the reason it does not compile is logged.
pub(crate) fn compile_mdx<'s>(
    arena: &'s Arena,
    source: &bun_ast::Source<'s>,
    log: &bun_ast::Log,
) -> Option<&'s bun_ast::Source<'s>> {
    use std::borrow::Cow;
    let tsx = match bun_md::mdx::compile(&source.contents, &bun_md::mdx::MdxOptions::default()) {
        Ok(tsx) => tsx,
        Err(err) => {
            log.add_error_fmt(
                Some(source),
                bun_ast::Loc::EMPTY,
                format_args!("Failed to compile MDX: {err}"),
            );
            return None;
        }
    };
    let identifier_name: Cow<'s, [u8]> = match &source.identifier_name {
        Cow::Borrowed(name) => Cow::Borrowed(name),
        Cow::Owned(name) => Cow::Borrowed(arena.alloc_slice_copy(name)),
    };
    Some(arena.alloc(bun_ast::Source {
        path: source.path,
        contents: Cow::Borrowed(arena.alloc_slice_copy(&tsx)),
        identifier_name,
        index: source.index,
    }))
}

// `crate::options_impl::ModuleType` IS `js_ast::parser::options::ModuleType`
// (both re-export `bun_options_types::bundle_enums::ModuleType`). Identity shim
// kept so existing call sites compile unchanged; inlines to a move.
#[inline(always)]
fn to_parser_module_type(
    m: crate::options_impl::ModuleType,
) -> js_ast::parser::options::ModuleType {
    m
}

/// Project this crate's `options::BundleOptions<'a>` into the
/// resolver-crate FORWARD_DECL subset (`bun_resolver::options::BundleOptions`).
/// The two are nominally distinct until MOVE_DOWN to `bun_options_types`
/// unifies them (resolver/lib.rs `mod options` note).
///
/// `resolver.opts` must carry the same user-configured
/// `--external`, `--conditions`, `--main-fields`, and the extension order.
/// Every field the resolver reads is now projected (clone of owned data, no
/// `Box::leak`); the resolver-side FORWARD_DECL types were widened to owned
/// `Box<[Box<[u8]>]>`/`StringSet`/`StringArrayHashMap` so this is a faithful
/// value copy rather than a `Default` stub.
///
/// This projection can be dropped once `bun_options_types::BundleOptions` exists and both
/// crates re-export it — `Resolver::init1` will then take the canonical type
/// directly.
///
/// `#[cold]`/`#[inline(never)]`: this is a ~100-line struct-construction blob
/// run exactly once per `Transpiler::init` (i.e. once per VM bring-up). Keeping
/// it out-of-line stops it from bloating `init`'s prologue — `init` is on the
/// startup path of every `bun`/`bunx`/`bun --bun` process, where the perf cost
/// is the icache/decode footprint of the prologue, not the cold body itself.
#[cold]
#[inline(never)]
pub(crate) fn resolver_bundle_options_subset(
    src: &options::BundleOptions<'_>,
) -> resolver::options::BundleOptions {
    use resolver::options as ropts;

    ropts::BundleOptions {
        target: src.target,
        packages: match src.packages {
            options::PackagesOption::External => ropts::Packages::External,
            options::PackagesOption::Bundle => ropts::Packages::Bundle,
        },
        // D042: same nominal type on both sides.
        jsx: src.jsx.clone(),
        // Spec `options.ResolveFileExtensions` — clone all four owned slices so
        // the resolver honours user `--extension-order` and the per-target
        // `.node` augmentation `from_api` applied.
        extension_order: ropts::ExtensionOrder {
            default: ropts::ExtensionOrderGroup {
                default: src.extension_order.default.default.clone(),
                esm: src.extension_order.default.esm.clone(),
            },
            node_modules: ropts::ExtensionOrderGroup {
                default: src.extension_order.node_modules.default.clone(),
                esm: src.extension_order.node_modules.esm.clone(),
            },
            required_by_package: Box::default(),
            css: ropts::owned_string_list(ropts::bundle_options::defaults::CSS_EXTENSION_ORDER),
        },
        conditions: ropts::Conditions {
            import: src.conditions.import.clone(),
            require: src.conditions.require.clone(),
            style: src.conditions.style.clone(),
        },
        external: src.external.clone(),
        extra_cjs_extensions: src.extra_cjs_extensions.clone(),
        framework: src.framework.as_deref().map(|f| {
            // Bundler-local `bake_types::BuiltInModule` and
            // `bun_options_types::BuiltInModule` are nominally distinct (the
            // former predates the TYPE_ONLY move-down); convert variant-wise.
            use crate::bake_types::BuiltInModule as B;
            use bun_options_types::BuiltInModule as R;
            let mut m = bun_collections::StringArrayHashMap::default();
            for (k, v) in f
                .built_in_modules
                .keys()
                .iter()
                .zip(f.built_in_modules.values().iter())
            {
                let rv = match v {
                    B::Import(p) => R::Import(p.as_ref().into()),
                    B::Code(c) => R::Code(c.as_ref().into()),
                };
                m.put(k, rv);
            }
            ropts::Framework {
                built_in_modules: m,
            }
        }),
        global_cache: src.global_cache,
        load_package_json: src.load_package_json,
        load_tsconfig_json: src.load_tsconfig_json,
        main_field_extension_order: ropts::owned_string_list(src.main_field_extension_order),
        // `auto_main` is projected as a
        // bool: it's "default" iff the user did not pass `--main-fields`
        // (`from_api` overwrites `main_fields` only when
        // `transform.main_fields` is non-empty — options.rs:2231).
        main_fields: src.main_fields.clone(),
        main_fields_is_default: src.transform_options.main_fields.is_empty(),
        mark_builtins_as_external: src.mark_builtins_as_external,
        polyfill_node_globals: src.polyfill_node_globals,
        install_preference: src.install_preference,
        preserve_symlinks: false,
        preserve_symlinks_in_results: src.preserve_symlinks,
        rewrite_jest_for_tests: src.rewrite_jest_for_tests,
        tsconfig_override: src.tsconfig_override.clone(),
        tsconfig_raw: src.transform_options.tsconfig_raw.clone(),
        tsconfig_override_json: None,
        production: src.production,
        force_node_env: src.force_node_env,
        // FORWARD_DECL: bundler-only fields read via `c.resolver.opts` in
        // `linker_context/*`. Project them so the linker sees the same values
        // the bundler configured.
        output_dir: src.output_dir.clone(),
        root_dir: src.root_dir.clone(),
        compile: src.compile_mode.is_executable(),
        supports_multiple_outputs: src.supports_multiple_outputs,
        tree_shaking: src.tree_shaking,
    }
}

impl<'a> Transpiler<'a> {
    /// Builds on:
    ///   * [`options::BundleOptions::from_api`] — `bun_bundler::options`
    ///   * [`Resolver::init1`] — `bun_resolver`
    pub fn init(
        arena: &'a Arena,
        log: &'a bun_ast::Log,
        opts: api::TransformOptions,
        env_loader_: Option<*mut dot_env::Loader>,
    ) -> crate::Result<Transpiler<'a>> {
        let env_loader = Self::prepare(log, opts.absolute_working_dir.as_deref(), env_loader_)?;

        // var pool = try arena.create(ThreadPool);
        // try pool.init(ThreadPool.InitConfig{
        //     .arena = arena,
        // });

        let bundle_options = options::BundleOptions::from_api(log, opts);

        // `Resolver.opts` is the resolver-crate subset
        // (`bun_resolver::options::BundleOptions`), nominally distinct from this
        // crate's `options::BundleOptions<'a>`. Project the fields the resolver
        // reads; the rest stay at `Default` until MOVE_DOWN to
        // `bun_options_types` unifies the two (resolver/lib.rs:2773 note).
        let resolver_opts = resolver_bundle_options_subset(&bundle_options);

        let outbase = bundle_options.output_dir.clone();
        let resolve_results = Box::new(ResolveResults::default());

        Ok(Transpiler {
            options: bundle_options,
            arena,
            result: options::TransformResult {
                outbase,
                ..Default::default()
            },
            resolver: Resolver::init1(log, resolver_opts),
            output_files: Vec::new(),
            resolve_results,
            resolve_queue: ResolveQueue::default(),
            elapsed: 0,
            // .thread_pool = pool,
            env: env_loader,
        })
    }

    /// The part of [`Transpiler::init`] that the rest of the process relies on: the AST stores of this thread, the
    /// `FileSystem` and the env loader.
    pub fn prepare(
        log: &bun_ast::Log,
        absolute_working_dir: Option<&[u8]>,
        env_loader_: Option<*mut dot_env::Loader>,
    ) -> crate::Result<*mut dot_env::Loader> {
        bun_ast::expr::data::Store::create();
        bun_ast::stmt::data::Store::create();
        // These two `create()`s are eager (not deferred to the first `parse()`)
        // because option setup below needs the AST stores *unconditionally*:
        // `from_api` → `defines_from_transform_options` always materialises at
        // least `process.env.NODE_ENV` via `parse_env_json`, whose `E::String`
        // payload lands in the thread-local Expr store (then a `StoreResetGuard`
        // resets it — which asserts that the store exists). So there is no
        // "transpile nothing" spawn that skips them. They are *cheap*, though:
        // `create()` only marks the store — the first
        // `~BLOCK_SIZE` `Block` buffer is malloc'd lazily on the first
        // `append()` (`ast/new_store.rs`), so a store that is `create()`d but
        // never written to here (the `Stmt` store — `load_defines` only emits
        // `E::String` expression nodes) allocates nothing.
        // `store_ast_alloc_heap::enter()` is NOT called here: `--define`
        // object-literal JSON is parsed below (during option setup) and the
        // bundler holds its `StoreRef<E::Object>` across every `reset_store()`,
        // so its embedded `Vec<Property>` must stay on the global heap.
        // `reset_store()`'s first call lazily `enter()`s (the side arena's
        // `reset()` branches to `enter()` on null ARENA), so per-file ASTs
        // *do* get the side arena from the first parsed file onward.

        Fs::FileSystem::init(absolute_working_dir)?;

        let env_loader: *mut dot_env::Loader = match env_loader_ {
            Some(l) => l,
            None => match dot_env::instance() {
                Some(l) => l,
                None => {
                    // PORTING.md §Forbidden bars `Box::leak` even for
                    // process-lifetime singletons. Transfer ownership into the
                    // global singleton via `heap::alloc` (the AtomicPtr becomes
                    // the owner).
                    bun_core::heap::into_raw(Box::new(dot_env::Loader::init()))
                }
            },
        };

        if dot_env::instance().is_none() {
            dot_env::set_instance(env_loader);
        }

        // hide elapsed time when loglevel is warn or error
        // SAFETY: caller contract — `env_loader` is either caller-owned or the
        // leak above; no other live `&mut` to it at this point.
        unsafe {
            (*env_loader).quiet = !log.level.get().at_least(bun_ast::Level::Info);
        }

        Ok(env_loader)
    }

    /// `'p` is the parse's own lifetime (arena, path, virtual source), not the `Transpiler`'s.
    pub fn parse<'p>(
        &mut self,
        this_parse: ParseOptions<'p, '_>,
        client_entry_point_: Option<&mut EntryPoints::ClientEntryPoint<'p>>,
    ) -> Option<ParseResult<'p>> {
        self.parse_maybe_return_file_only::<false>(this_parse, client_entry_point_)
    }

    pub fn parse_maybe_return_file_only<'p, const RETURN_FILE_ONLY: bool>(
        &mut self,
        this_parse: ParseOptions<'p, '_>,
        client_entry_point_: Option<&mut EntryPoints::ClientEntryPoint<'p>>,
    ) -> Option<ParseResult<'p>> {
        self.parse_internal::<RETURN_FILE_ONLY, false>(this_parse, client_entry_point_)
    }

    /// References no JavaScript parser, so `--trim` can remove the parser and keep this.
    pub fn parse_data_file<'p, const RETURN_FILE_ONLY: bool>(
        &mut self,
        this_parse: ParseOptions<'p, '_>,
    ) -> Option<ParseResult<'p>> {
        self.parse_internal::<RETURN_FILE_ONLY, true>(this_parse, None)
    }

    fn parse_internal<'p, const RETURN_FILE_ONLY: bool, const DATA_ONLY: bool>(
        &mut self,
        this_parse: ParseOptions<'p, '_>,
        // The only caller passes `EntryPoints::ClientEntryPoint`, so the
        // param is typed concretely.
        client_entry_point_: Option<&mut EntryPoints::ClientEntryPoint<'p>>,
    ) -> Option<ParseResult<'p>> {
        let arena = this_parse.arena;
        let dirname_fd = this_parse.dirname_fd;
        let file_descriptor = this_parse.file_descriptor;
        let path = this_parse.path;
        let loader = this_parse.loader;
        let log = this_parse.log;

        let source: &'p bun_ast::Source<'p> = arena.alloc('brk: {
            if let Some(virtual_source) = this_parse.virtual_source {
                break 'brk virtual_source.clone_in(arena);
            }

            if let Some(client_entry_point) = client_entry_point_ {
                break 'brk client_entry_point.source.clone_in(arena);
            }

            if !DATA_ONLY && path.namespace == b"node" {
                if let Some(code) = NodeFallbackModules::contents_from_path(path.text) {
                    break 'brk bun_ast::Source::init_path_string(path.text, code);
                }

                break 'brk bun_ast::Source::init_path_string(path.text, b"");
            }

            if let Some(body) = this_parse.data_url_body
                && strings::has_prefix_comptime(path.text, b"data:")
            {
                use bun_resolver::data_url::DataURL;
                let data_url = match DataURL::parse_without_check(path.text) {
                    Ok(u) => u,
                    Err(err) => {
                        let _ = log.add_error_fmt(
                            None,
                            bun_ast::Loc::EMPTY,
                            format_args!(
                                "Could not parse the data URL \"{}\": {}",
                                bstr::BStr::new(path.text),
                                bstr::BStr::new(err.name()),
                            ),
                        );
                        return None;
                    }
                };
                *body = match data_url.decode_data() {
                    Ok(b) => b,
                    Err(err) => {
                        let _ = log.add_error_fmt(
                            None,
                            bun_ast::Loc::EMPTY,
                            format_args!(
                                "Could not decode the data URL \"{}\": {}",
                                bstr::BStr::new(path.text),
                                bstr::BStr::new(err.name()),
                            ),
                        );
                        return None;
                    }
                };
                break 'brk bun_ast::Source::init_path_string(path.text, &**body);
            }

            // Thread
            // `this_parse.arena` (the per-call `MimallocArena` from
            // `RuntimeTranspilerStore`) so the source bytes land in the
            // job-scoped heap that `TranspilerJob::run` `mi_heap_destroy`s on
            // return — not the worker thread's default mimalloc heap.
            let entry = match resolver::cache::Fs::read_file_into_arena(
                path.text,
                dirname_fd,
                file_descriptor,
                arena,
                crate::encoded_file::byte_order_mark(loader),
            ) {
                Ok(e) => e,
                Err(err) => {
                    let _ = log.add_error_fmt(
                        None,
                        bun_ast::Loc::EMPTY,
                        format_args!(
                            "Could not read \"{}\": {}",
                            bstr::BStr::new(path.text),
                            bun_core::coreutils_error_map::Described(err.name()),
                        ),
                    );
                    return None;
                }
            };
            if let Some(opened_file) = this_parse.opened_file
                && let Some(bun_sys::MaybeOwnedFile::Owned(file)) = entry.file
            {
                *opened_file = Some(file);
            }
            bun_ast::Source {
                path: bun_paths::fs::Path {
                    namespace: b"file",
                    ..path
                },
                contents: std::borrow::Cow::Borrowed(entry.contents),
                ..Default::default()
            }
        });

        if RETURN_FILE_ONLY {
            return Some(ParseResult::empty_with(arena, source.clone(), loader));
        }

        if source.contents.is_empty()
            || (source.contents.len() < 33 && strings::trim(&source.contents, b"\n\r ").is_empty())
        {
            if !loader.handles_empty_file() {
                return Some(ParseResult::empty_with(arena, source.clone(), loader));
            }
        }

        match loader {
            options::Loader::Js
            | options::Loader::Jsx
            | options::Loader::Ts
            | options::Loader::Tsx
            | options::Loader::Mdx
                if !DATA_ONLY =>
            {
                // wasm magic number
                if source.is_web_assembly() {
                    return Some(ParseResult::empty_with(
                        arena,
                        source.clone(),
                        options::Loader::Wasm,
                    ));
                }

                // The parser reads what an `.mdx` file compiles to; the `ParseResult` keeps the file.
                let parse_source = if loader == options::Loader::Mdx {
                    compile_mdx(arena, source, log)?
                } else {
                    source
                };

                let target = self.options.target;

                let mut jsx = this_parse.jsx;
                jsx.parse = loader.is_jsx();
                jsx.preserve = self.options.jsx_preserve;
                let _ = &this_parse.macro_remappings;

                use js_ast::parser::options as p_opts;
                let mut opts = js_ast::ParserOptions {
                    ts: loader.is_typescript(),
                    jsx: to_parser_jsx_pragma(jsx),
                    ignore_dce_annotations: self.options.ignore_dce_annotations,
                    keep_directives: false,
                    trivia: self.options.no_bundle_trivia,
                    use_define_for_class_fields: true,
                    suppress_warnings_about_weird_code: !self.options.warn_about_weird_code
                        || source.path.is_node_module(),
                    features: js_ast::RuntimeFeatures::default(),
                    replace_exports: this_parse.replace_exports.filter(|it| !it.is_empty()),
                    tree_shaking: self.options.tree_shaking,
                    bundle: false,
                    code_splitting: false,
                    package_version: b"",
                    macro_remap: None,
                    warn_about_unbundled_modules: !target.is_bun(),
                    allow_unresolved: &p_opts::AllowUnresolved::DEFAULT,
                    module_type: to_parser_module_type(this_parse.module_type),
                    jsc_builtin_syntax: false,
                    output_format: p_opts::Format::Esm,
                    transform_only: self.options.transform_only,
                    // Only the runtime's module loader sets `allow_commonjs`. Other callers just transform text.
                    import_meta_glob: if this_parse.allow_commonjs {
                        js_ast::ImportMetaGlobMode::Expand
                    } else {
                        js_ast::ImportMetaGlobMode::LeaveAsWritten
                    },
                    resolve_dir: None,
                    import_meta_main_value: None,
                    lower_import_meta_main_for_node_js: false,
                    framework: None,
                    repl_mode: self.options.repl_mode,
                    lower_toml_datetimes: false,
                    is_entry_point: false,
                    is_without_commonjs_wrapper: false,
                };

                opts.apply_ts_config(this_parse.ts_config);
                opts.features.allow_runtime = self.options.allow_runtime;
                opts.features.set_breakpoint_on_first_line =
                    this_parse.set_breakpoint_on_first_line;
                opts.features.trim_unused_imports = self
                    .options
                    .trim_unused_imports
                    .unwrap_or_else(|| loader.is_typescript());
                opts.features.no_macros = self.options.no_macros;

                // @bun annotation
                opts.features.dont_bundle_twice = this_parse.dont_bundle_twice;

                opts.features.code_coverage = self.options.code_coverage;

                opts.features.commonjs_at_runtime = this_parse.allow_commonjs;
                opts.features.lists_loads =
                    self.options.defers_requires && this_parse.allow_commonjs;
                opts.features.defers_requires =
                    opts.features.lists_loads && is_in_known_package(source.path.text);

                opts.features.inlining = self.options.inlining;
                if self.options.tree_shaking_override == options::TreeShaking::Always {
                    opts.tree_shaking = true;
                    opts.features.remove_unused_parts = true;
                }
                opts.features.auto_import_jsx = self.options.auto_import_jsx;
                // JavaScriptCore implements `using` / `await using` natively, so
                // when targeting Bun there is no need to lower them.
                opts.features.lower_using = !target.is_bun();
                opts.features.ascii_only = target.is_bun();

                opts.features.test_role = this_parse.test_role;
                if this_parse.test_role != bun_ast::runtime::TestRunRole::EntryPoint
                    && !source.path.is_node_module()
                    && self
                        .options
                        .react_compiler_filter
                        .is_some_and(|is_compiled| is_compiled(source.path.text))
                {
                    opts.features.react_compiler = self.options.react_compiler;
                }
                opts.features.vitest_globals =
                    self.options.vitest_globals || self.options.test_file_imports_vitest;
                opts.features.own_test_globals = self.options.own_test_globals;
                opts.features.minify_syntax = self.options.minify_syntax;
                opts.features.minify_restructure =
                    self.options.minify_restructure && self.options.dead_code_elimination;
                opts.features.minify_identifiers = self.options.minify_identifiers;
                opts.features.minify_keep_names = self.options.keep_names;
                opts.features.dead_code_elimination = self.options.dead_code_elimination;
                opts.features.remove_cjs_module_wrapper = this_parse.remove_cjs_module_wrapper;
                // `Features.bundler_feature_flags` is currently owned
                // (`Option<Box<StringSet>>`), so clone by value.
                // (Changing the parser-side field to `Option<&'a StringSet>`
                // would avoid the clone.)
                // The clone drops with `opts` — no leak.
                opts.features.bundler_feature_flags = self
                    .options
                    .bundler_feature_flags
                    .as_deref()
                    .map(|s| Box::new(s.clone()));
                opts.features.define_hash = self.options.define.user_hash;
                opts.features.repl_mode = self.options.repl_mode;

                // we'll just always enable top-level await
                // this is incorrect for Node.js files which are CommonJS modules
                opts.features.top_level_await = true;

                opts.features.is_macro_runtime = target == crate::options_impl::Target::BunMacro;

                let mut host = ParserHost::new(self, None, log, this_parse.macro_last_argument);
                // `crate::defines::Define` IS
                // `bun_js_parser::defines::Define`. Hand the parser the real
                // table so user `--define` values apply at parse time.
                // SAFETY: neither table is replaced while the returned `Ast<'p>`, which borrows names
                // from them, is alive.
                let (define, macro_remap) = unsafe {
                    (
                        bun_ptr::detach_lifetime_ref(&*host.options.define),
                        bun_ptr::detach_lifetime_ref(&host.options.macro_remap),
                    )
                };
                opts.macro_remap = Some(macro_remap);

                // spec calls `transpiler.resolver.caches.js.parse`.
                // The resolver-side `cache::JavaScript` is a fieldless
                // shell with no `parse` body (resolver/lib.rs:1664);
                // the real `parse` lives on `crate::cache::JavaScript`. Both
                // are stateless unit structs, so calling the bundler-crate one
                // directly is equivalent.
                let parsed = crate::cache::JavaScript::init().parse(
                    arena,
                    opts,
                    define,
                    log,
                    parse_source,
                    &mut host,
                    this_parse.runtime_transpiler_cache,
                )?;
                Some(match parsed {
                    js_ast::Result::Ast(value) => ParseResult {
                        ast: *value,
                        source: source.clone(),
                        loader,
                        already_bundled: AlreadyBundled::None,
                        empty: false,
                    },
                    js_ast::Result::Cached => ParseResult {
                        ast: bun_ast::Ast::empty_in(arena),
                        source: source.clone(),
                        loader,
                        already_bundled: AlreadyBundled::None,
                        empty: false,
                    },
                    js_ast::Result::AlreadyBundled(already_bundled) => ParseResult {
                        ast: bun_ast::Ast::empty_in(arena),
                        already_bundled: match already_bundled {
                            js_ast::AlreadyBundled::Bun => AlreadyBundled::SourceCode,
                            js_ast::AlreadyBundled::BunCjs => AlreadyBundled::SourceCodeCjs,
                            js_ast::AlreadyBundled::BytecodeCjs
                            | js_ast::AlreadyBundled::Bytecode => 'brk: {
                                // When the parser
                                // saw `// @bun @bytecode`, attempt to load the
                                // sidecar `<path>.jsc` cached bytecode. Fall
                                // back to re-parsing source on read failure or
                                // when the sidecar fails verification.
                                let is_cjs =
                                    matches!(already_bundled, js_ast::AlreadyBundled::BytecodeCjs);
                                let default_value = if is_cjs {
                                    AlreadyBundled::SourceCodeCjs
                                } else {
                                    AlreadyBundled::SourceCode
                                };
                                if this_parse.virtual_source.is_none()
                                    && this_parse.allow_bytecode_cache
                                {
                                    const BYTECODE_EXT: &[u8] =
                                        crate::bytecode_sidecar::EXTENSION.as_bytes();
                                    let mut bytecode_path = bun_paths::Path::from(path.text);
                                    bytecode_path.extend_from_slice(BYTECODE_EXT);
                                    // `bun.sys.File.toSourceAt(...)` is
                                    // `read_from` + wrap-in-`bun_ast::Source`.
                                    // We only need `.contents`, so call
                                    // `read_from` directly.
                                    let dir = dirname_fd.unwrap_valid().unwrap_or_else(FD::cwd);
                                    match bun_sys::File::read_from(dir, &bytecode_path) {
                                        Ok(mut contents) => {
                                            let Some(payload_len) =
                                                crate::bytecode_sidecar::payload_len(&contents)
                                            else {
                                                break 'brk default_value;
                                            };
                                            contents.truncate(payload_len);
                                            break 'brk if is_cjs {
                                                AlreadyBundled::BytecodeCjs(
                                                    contents.into_boxed_slice(),
                                                )
                                            } else {
                                                AlreadyBundled::Bytecode(
                                                    contents.into_boxed_slice(),
                                                )
                                            };
                                        }
                                        Err(_) => {}
                                    }
                                }
                                default_value
                            }
                        },
                        source: source.clone(),
                        loader,
                        empty: false,
                    },
                })
            }
            options::Loader::Md if !DATA_ONLY => parse_md_loader(source, loader, arena, log),
            _ => parse_other_loader(
                source,
                loader,
                arena,
                &path,
                self.options.target,
                log,
                this_parse.keep_json_and_toml_as_one_statement,
            ),
        }
    }
}

// ---------------------------------------------------------------------------
// Cold rare-loader parse paths, split out of
// `Transpiler::parse_internal` so the
// data-format / markdown / wasm code they pull in lands in `.text.unlikely`
// instead of being interleaved (post-LTO) with the hot JS/TS parse path.
// ---------------------------------------------------------------------------

#[cold]
#[inline(never)]
fn parse_other_loader<'a>(
    source: &bun_ast::Source<'a>,
    loader: options::Loader,
    arena: &'a Arena,
    path: &bun_paths::fs::Path<'_>,
    target: options::Target,
    log: &bun_ast::Log,
    keep_json_and_toml_as_one_statement: bool,
) -> Option<ParseResult<'a>> {
    // `bun_parsers::*` parse into the T2 value AST
    // (`bun_ast::Expr`); lift into the full T4
    // `bun_ast::Expr` via the deep-convert `From` bridge
    // (Expr.rs:1265) so the StoreRef-backed accessors below work.
    let value_expr: bun_ast::Expr = match loader {
        options::Loader::Jsonc => {
            // We allow importing tsconfig.*.json or jsconfig.*.json with comments
            // These files implicitly become JSONC files, which aligns with the behavior of text editors.
            match bun_parsers::json::parse_jsonc_into_arena(source, log, arena) {
                Ok(e) => e,
                Err(_) => return None,
            }
        }
        options::Loader::Json => {
            match bun_parsers::json::parse_json_into_arena(source, log, arena) {
                Ok(e) => e,
                Err(_) => return None,
            }
        }
        options::Loader::Toml => match bun_parsers::toml::TOML::parse(source, log, arena, false) {
            Ok(e) => e,
            Err(_) => return None,
        },
        options::Loader::Yaml => match bun_parsers::yaml::YAML::parse(
            source,
            log,
            arena,
            bun_parsers::yaml::CyclicAliases::Reject,
        ) {
            Ok(e) => e,
            Err(_) => return None,
        },
        options::Loader::Json5 => {
            match bun_parsers::json5::JSON5Parser::parse(source, log, arena) {
                Ok(e) => e,
                Err(_) => return None,
            }
        }
        options::Loader::Xml => {
            let options = bun_parsers::xml::Options {
                compact: true,
                encoding: bun_parsers::xml::InputEncoding::File,
            };
            bun_core::analytics::Features::xml_parse_inc();
            match bun_parsers::xml::XML::parse(source, log, arena, options) {
                Ok(e) => e,
                Err(_) => return None,
            }
        }
        options::Loader::Text => return parse_text_loader(source, loader, arena),
        options::Loader::Wasm => {
            return parse_wasm_loader(source, loader, arena, path, target, log);
        }
        options::Loader::Css | options::Loader::LocalCss | options::Loader::GlobalCss => {
            return None;
        }
        options::Loader::Js
        | options::Loader::Jsx
        | options::Loader::Ts
        | options::Loader::Tsx
        | options::Loader::Md
        | options::Loader::Mdx
        | options::Loader::File
        | options::Loader::Napi
        | options::Loader::Base64
        | options::Loader::Dataurl
        | options::Loader::Binary
        | options::Loader::Empty
        | options::Loader::Copy
        | options::Loader::Bunsh
        | options::Loader::Sqlite
        | options::Loader::SqliteEmbedded
        | options::Loader::Html => parse_unsupported_loader(loader, path),
    };
    // TODO: use lazy export AST
    let mut expr = value_expr;

    if !keep_json_and_toml_as_one_statement
        && matches!(
            expr.data,
            bun_ast::ExprData::EObjectJSON(_) | bun_ast::ExprData::EArrayJSON(_)
        )
    {
        expr = match bun_parsers::json::materialize(&expr, source, log, arena) {
            Ok(e) => e,
            Err(_) => return None,
        };
    }

    let mut symbols: Vec<bun_ast::Symbol> = Vec::new();

    // `Ast::from_parts` takes `Box<[Part]>`
    // (Vec owns its buffer). The single-part array is built on
    // the global heap; `stmts` stays arena-backed (`*mut [Stmt]`).
    let parts: Box<[bun_ast::Part]> = 'parts: {
        if keep_json_and_toml_as_one_statement {
            let stmt = bun_ast::Stmt::allocate(
                arena,
                bun_ast::S::SExpr {
                    value: expr,
                    ..Default::default()
                },
                bun_ast::Loc { start: 0 },
            );
            let stmts = bun_ast::StoreSlice::new_mut(arena.alloc_slice_copy(&[stmt]));
            break 'parts Box::new([bun_ast::Part {
                stmts,
                ..Default::default()
            }]);
        }

        if let Some(obj) = expr.data.e_object_mut() {
            let properties: &mut [bun_ast::G::Property] = obj.properties.slice_mut();
            if !properties.is_empty() {
                let n = properties.len();
                // The loop below writes sparsely at index `i` and
                // `continue`s on `"default"` / duplicate keys, so
                // some slots are never assigned. In Rust an uninit
                // live `Vec<T>` element is UB the moment it is
                // observed (truncate/into_boxed_slice/index-assign),
                // so pre-fill every slot with `Default` instead of
                // `set_len`.
                let mut decls: Vec<bun_ast::G::Decl> = vec![bun_ast::G::Decl::default(); n];

                symbols.resize_with(n, Default::default);
                // `S::ExportClause.items: *mut [ClauseItem]`
                // is arena-owned; `ClauseItem: Default` so
                // `alloc_slice_fill_default` is fine.
                let export_clauses = arena.alloc_slice_fill_default::<bun_ast::ClauseItem>(n);
                let mut duplicate_key_checker: bun_collections::StringHashMap<u32> =
                    bun_collections::StringHashMap::default();
                // duplicate_key_checker drops at end of scope (defer .deinit())
                let mut count: usize = 0;
                // reshaped for borrowck — cannot zip 4
                // slices with one mutable borrow into `decls` and
                // also random-access `decls[prev]`.
                for i in 0..n {
                    let prop = &mut properties[i];
                    let key = prop.key.as_mut().unwrap();
                    let key_loc = key.loc;
                    // Skip named exports for YAML or JSON5 keys that aren't strings.
                    let Some(key_string) = key.data.e_string_mut() else {
                        continue;
                    };
                    let name: &[u8] = key_string.slice(arena);
                    // Do not make named exports for "default" exports
                    if name == b"default" {
                        continue;
                    }

                    let visited = duplicate_key_checker.get_or_put(name);
                    if visited.found_existing {
                        decls[*visited.value_ptr as usize].value =
                            Some(prop.value.expect("infallible: prop has value"));
                        continue;
                    }
                    // Write densely at `count`
                    // (and store `count` in the checker) so
                    // `truncate(count)` / `[..count]` keep the
                    // actually-populated entries.
                    *visited.value_ptr = count as u32;

                    symbols[count] = bun_ast::Symbol {
                        original_name: {
                            let boxed = bun_core::MutableString::ensure_valid_identifier(name);
                            arena.alloc_slice_copy(&boxed)
                        },
                        ..Default::default()
                    };

                    let ref_ = bun_ast::Ref::new(count as u32, 0, bun_ast::RefTag::AllocatedName);
                    decls[count] = bun_ast::G::Decl {
                        binding: bun_ast::Binding::alloc(
                            arena,
                            bun_ast::b::Identifier { r#ref: ref_ },
                            key_loc,
                        ),
                        value: Some(prop.value.expect("infallible: prop has value")),
                    };
                    export_clauses[count] = bun_ast::ClauseItem {
                        name: bun_ast::LocRef { ref_, loc: key_loc },
                        alias: bun_ast::StoreStr::new(name),
                        alias_loc: key_loc,
                        ..Default::default()
                    };
                    let value_loc = prop.value.expect("infallible: prop has value").loc;
                    prop.value = Some(bun_ast::Expr::init_identifier(ref_, value_loc));
                    count += 1;
                }

                decls.truncate(count);
                symbols.truncate(count);

                // `print_decls` aborts on a `var` with no declarations (`{"default": 1}`).
                if count > 0 {
                    let stmt0 = bun_ast::Stmt::alloc(
                        bun_ast::S::Local {
                            decls: bun_alloc::AstAlloc::vec_from_iter(decls),
                            kind: bun_ast::S::Kind::KVar,
                            ..Default::default()
                        },
                        bun_ast::Loc { start: 0 },
                    );
                    let stmt1 = bun_ast::Stmt::alloc(
                        bun_ast::S::ExportClause {
                            items: bun_ast::StoreSlice::new_mut(&mut export_clauses[..count]),
                            is_single_line: false,
                        },
                        bun_ast::Loc { start: 0 },
                    );
                    let stmt2 = bun_ast::Stmt::alloc(
                        bun_ast::S::ExportDefault {
                            value: bun_ast::StmtOrExpr::Expr(expr),
                            default_name: bun_ast::LocRef {
                                loc: bun_ast::Loc::default(),
                                ref_: bun_ast::Ref::NONE,
                            },
                        },
                        bun_ast::Loc { start: 0 },
                    );

                    let stmts = bun_ast::StoreSlice::new_mut(
                        arena.alloc_slice_copy(&[stmt0, stmt1, stmt2]),
                    );
                    break 'parts Box::new([bun_ast::Part {
                        stmts,
                        ..Default::default()
                    }]);
                }
            }
        }

        {
            let stmt = bun_ast::Stmt::alloc(
                bun_ast::S::ExportDefault {
                    value: bun_ast::StmtOrExpr::Expr(expr),
                    default_name: bun_ast::LocRef {
                        loc: bun_ast::Loc::default(),
                        ref_: bun_ast::Ref::NONE,
                    },
                },
                bun_ast::Loc { start: 0 },
            );

            let stmts = bun_ast::StoreSlice::new_mut(arena.alloc_slice_copy(&[stmt]));
            break 'parts Box::new([bun_ast::Part {
                stmts,
                ..Default::default()
            }]);
        }
    };
    let mut ast = bun_ast::Ast::from_parts(parts, arena);
    ast.symbols = bun_alloc::vec_from_iter_in(symbols, arena);

    return Some(ParseResult {
        ast,
        source: source.clone(),
        loader,
        already_bundled: AlreadyBundled::None,
        empty: false,
    });
}

#[cold]
#[inline(never)]
fn parse_text_loader<'a>(
    source: &bun_ast::Source<'a>,
    loader: options::Loader,
    arena: &'a Arena,
) -> Option<ParseResult<'a>> {
    let expr = bun_ast::Expr::init(
        bun_ast::E::EString::init(&source.contents),
        bun_ast::Loc::EMPTY,
    );
    let stmt = bun_ast::Stmt::alloc(
        bun_ast::S::ExportDefault {
            value: bun_ast::StmtOrExpr::Expr(expr),
            default_name: bun_ast::LocRef {
                loc: bun_ast::Loc::default(),
                ref_: bun_ast::Ref::NONE,
            },
        },
        bun_ast::Loc { start: 0 },
    );
    let stmts = bun_ast::StoreSlice::new_mut(arena.alloc_slice_copy(&[stmt]));
    let parts: Box<[bun_ast::Part]> = Box::new([bun_ast::Part {
        stmts,
        ..Default::default()
    }]);

    return Some(ParseResult {
        ast: bun_ast::Ast::from_parts(parts, arena),
        source: source.clone(),
        loader,
        already_bundled: AlreadyBundled::None,
        empty: false,
    });
}

#[cold]
#[inline(never)]
fn parse_md_loader<'a>(
    source: &bun_ast::Source<'a>,
    loader: options::Loader,
    arena: &'a Arena,
    log: &bun_ast::Log,
) -> Option<ParseResult<'a>> {
    let html: &[u8] = match bun_md::root::render_to_html(&source.contents) {
        // The rendered HTML is allocated via
        // `arena` (the per-parse arena), so it is freed with the
        // arena. Arena-copy the heap `Box<[u8]>` and let it drop;
        // PORTING.md §Forbidden patterns bars `Box::leak` here.
        Ok(h) => arena.alloc_slice_copy(&h),
        Err(_) => {
            let _ = log.add_error_fmt(
                None,
                bun_ast::Loc::EMPTY,
                format_args!("Failed to render markdown to HTML"),
            );
            return None;
        }
    };
    let expr = bun_ast::Expr::init(bun_ast::E::EString::init(html), bun_ast::Loc::EMPTY);
    let stmt = bun_ast::Stmt::alloc(
        bun_ast::S::ExportDefault {
            value: bun_ast::StmtOrExpr::Expr(expr),
            default_name: bun_ast::LocRef {
                loc: bun_ast::Loc::default(),
                ref_: bun_ast::Ref::NONE,
            },
        },
        bun_ast::Loc { start: 0 },
    );
    let stmts = bun_ast::StoreSlice::new_mut(arena.alloc_slice_copy(&[stmt]));
    let parts: Box<[bun_ast::Part]> = Box::new([bun_ast::Part {
        stmts,
        ..Default::default()
    }]);

    return Some(ParseResult {
        ast: bun_ast::Ast::from_parts(parts, arena),
        source: source.clone(),
        loader,
        already_bundled: AlreadyBundled::None,
        empty: false,
    });
}

#[cold]
#[inline(never)]
fn parse_wasm_loader<'a>(
    source: &bun_ast::Source<'a>,
    loader: options::Loader,
    arena: &'a Arena,
    path: &bun_paths::fs::Path<'_>,
    target: options::Target,
    log: &bun_ast::Log,
) -> Option<ParseResult<'a>> {
    if target.is_bun() {
        if !source.is_web_assembly() {
            let _ = log.add_error_fmt(
                None,
                bun_ast::Loc::EMPTY,
                format_args!(
                    "Invalid wasm file \"{}\" (missing magic header)",
                    bstr::BStr::new(path.text)
                ),
            );
            return None;
        }

        return Some(ParseResult {
            ast: bun_ast::Ast::empty_in(arena),
            source: source.clone(),
            loader,
            already_bundled: AlreadyBundled::None,
            empty: false,
        });
    }
    None
}

#[cold]
#[inline(never)]
fn parse_unsupported_loader(loader: options::Loader, path: &bun_paths::fs::Path<'_>) -> ! {
    // Programmer-error hard crash, NOT a
    // silent `None` (PORTING.md §Forbidden: silent no-op).
    bun_core::Output::panic(format_args!(
        "Unsupported loader {:?} for path: {}",
        loader,
        bstr::BStr::new(path.text),
    ));
}

// ══════════════════════════════════════════════════════════════════════════
// `Transpiler::print` / `print_with_source_map` — final step of
// `ModuleLoader::transpile_source_code` (jsc_hooks.rs spec :525-539); the
// dispatch shim that `RuntimeTranspilerStore` links against.
//
// `format` is a runtime arg rather than a const generic —
// `bun_js_printer::Format` doesn't derive `ConstParamTy` (and can't be added
// from this crate).
// ══════════════════════════════════════════════════════════════════════════

use bun_js_printer as js_printer;
// `module_info` threads the *printer's* `analyze_transpiled_module::ModuleInfo`
// (the producer), not `crate::analyze_transpiled_module::ModuleInfo` (the
// richer consumer-side mirror). The print
// path only ever fills the printer-owned one and hands its serialized bytes to
// T6, so unify on the printer type here.
use js_printer::analyze_transpiled_module;

/// Map the bundler-local `Target` (options.rs:489) to the lower-tier
/// `bun_ast::Target` consumed by `js_printer::Options`.
/// The two enums are variant-for-variant identical but nominally distinct;
/// they could be collapsed (see lib.rs `pub mod options` shadow note).
#[inline]
fn to_bundle_enums_target(t: crate::options_impl::Target) -> bun_ast::Target {
    use bun_ast::Target as T;
    match t {
        crate::options_impl::Target::Browser => T::Browser,
        crate::options_impl::Target::Bun => T::Bun,
        crate::options_impl::Target::BunMacro => T::BunMacro,
        crate::options_impl::Target::Node => T::Node,
        crate::options_impl::Target::ServerComponentsSsr => T::ServerComponentsSsr,
    }
}

pub use js_printer::Format as PrintFormat;

// PERF: this whole `print*` chain was generic over `W: WriterTrait`, but every
// call site in the tree (jsc_hooks.rs, RuntimeTranspilerStore.rs,
// JSTranspiler.rs, and the in-crate `transform()` path) passes the same concrete
// `&mut BufferPrinter`. Leaving the public entry points generic forced each
// downstream crate (bun_runtime / bun_jsc / bun_install / bun_bundler) to stamp
// out its own copy of the 109-fn `Printer<W>` recursion tree —
// `llvm-nm --print-size` showed `bun_js_printer` .text at 1,367 KB,
// with both the `_11bun_runtime` and `_7bun_jsc` copies of
// `print_expr<…>` live in `perf` and thrashing icache against each other
// (L1-icache-misses +5.1%, iTLB-misses +13.2%, IPC 1.40 vs 1.50). Pinning `W`
// to the one concrete type and marking the public entry points
// `#[inline(never)]` makes LTO emit exactly one copy in `bun_bundler`.
impl<'a> Transpiler<'a> {
    fn print_with_source_map_maybe(
        &self,
        enable_source_map: bool,
        print_arena: &Arena,
        mut ast: bun_ast::Ast,
        source: &bun_ast::Source,
        writer: &mut js_printer::BufferPrinter,
        format: js_printer::Format,
        source_map_context: Option<js_printer::SourceMapHandler<'_>>,
        module_info: Option<&mut analyze_transpiled_module::ModuleInfo>,
    ) -> crate::Result<usize> {
        // Routed through the T0 ftrace subset like the
        // other bundler spans (`Bundler.computeChunks` etc.) —
        // `bun_perf::PerfEvent` has no JSPrinter variants yet.
        let _trace = bun_core::perf::trace(if enable_source_map {
            "JSPrinter.printWithSourceMap"
        } else {
            "JSPrinter.print"
        });

        // We can't borrow `ast.symbols` while moving `ast` into `print_ast`, so
        // take the column out (the printer never reads `tree.symbols`; it
        // walks `symbols` exclusively — `rg tree.symbols js_printer/lib.rs` is
        // empty). `init_with_one_list` boxes the single inner list.
        let arena = *ast.symbols.allocator();
        let symbols = bun_ast::symbol::Map::init_with_one_list(
            core::mem::replace(&mut ast.symbols, bun_alloc::ArenaVec::new_in(arena))
                .into_iter()
                .collect(),
        );

        // `target` is now forwarded via `to_bundle_enums_target` below — it
        // *does* affect the EsmAscii/bun-runtime path (js_printer/lib.rs:6872
        // gates the `var {require}=import.meta;` hoist on `target == Bun`;
        // regression of oven-sh/bun#15738 if left at the `Browser` default).
        // `module_info` is now forwarded — this fn's parameter is the
        // printer-crate `analyze_transpiled_module::ModuleInfo` (see the `use`
        // above), so the seam is gone (EsmAscii arm only).

        let exports_kind = ast.exports_kind;

        // `print_arena` is the same per-call arena that built `ast` (the one
        // passed in `ParseOptions.arena`). Do NOT use `self.arena` here: on the
        // runtime per-import path that is the VM's handle on the main heap
        // (`Arena::borrowing_default()` → `mi_heap_main()`, never freed), so the
        // printer's rope/template-string flattening (`Str::resolve_rope_if_needed`)
        // would strand its bytes in `mi_heap_main` on every print.
        match format {
            js_printer::Format::Esm => self.print_esm_cold(
                enable_source_map,
                print_arena,
                writer,
                &ast,
                symbols,
                source,
                source_map_context,
            ),

            js_printer::Format::EsmAscii => self.print_ast_esm_ascii(
                enable_source_map,
                print_arena,
                writer,
                &ast,
                symbols,
                source,
                source_map_context,
                exports_kind,
                module_info,
            ),
        }
    }

    #[cold]
    #[inline(never)]
    #[allow(clippy::too_many_arguments)]
    fn print_esm_cold(
        &self,
        enable_source_map: bool,
        print_arena: &Arena,
        writer: &mut js_printer::BufferPrinter,
        ast: &bun_ast::Ast,
        symbols: bun_ast::symbol::Map,
        source: &bun_ast::Source,
        source_map_context: Option<js_printer::SourceMapHandler<'_>>,
    ) -> crate::Result<usize> {
        let opts = js_printer::Options {
            bundling: false,
            require_ref: Some(ast.require_ref),
            source_map_handler: source_map_context,
            full_source_map: self.options.no_bundle_trivia.source_map,
            line_limit: js_printer::LineLimit {
                bytes: self.options.output.line_limit,
                ..Default::default()
            },
            minify_whitespace: self.options.minify_whitespace,
            minify_syntax: self.options.minify_syntax,
            minify_restructure: self.options.minify_restructure,
            minify_identifiers: self.options.minify_identifiers,
            keep_names: self.options.keep_names,
            import_meta_ref: ast.import_meta_ref,
            print_dce_annotations: self.options.emit_dce_annotations,
            inline_script: self.options.target == bun_ast::Target::Browser,
            hmr_ref: ast.wrapper_ref,
            mangled_props: None,
            ..Default::default()
        };
        js_printer::print_ast(
            writer,
            print_arena,
            ast,
            symbols,
            source,
            opts,
            false,
            enable_source_map,
        )
        .map_err(Into::into)
    }

    #[allow(clippy::too_many_arguments)]
    fn print_ast_esm_ascii(
        &self,
        enable_source_map: bool,
        print_arena: &Arena,
        writer: &mut js_printer::BufferPrinter,
        ast: &bun_ast::Ast,
        symbols: bun_ast::symbol::Map,
        source: &bun_ast::Source,
        source_map_context: Option<js_printer::SourceMapHandler<'_>>,
        exports_kind: bun_ast::ExportsKind,
        module_info: Option<&mut analyze_transpiled_module::ModuleInfo>,
    ) -> crate::Result<usize> {
        let is_bun = self.options.target.is_bun();
        let opts = js_printer::Options {
            bundling: false,
            require_ref: Some(ast.require_ref),
            source_map_handler: source_map_context,
            full_source_map: self.options.no_bundle_trivia.source_map,
            line_limit: js_printer::LineLimit {
                bytes: self.options.output.line_limit,
                ..Default::default()
            },
            minify_whitespace: self.options.minify_whitespace,
            minify_syntax: self.options.minify_syntax,
            minify_restructure: self.options.minify_restructure,
            minify_identifiers: self.options.minify_identifiers,
            keep_names: self.options.keep_names,
            code_coverage: self.options.code_coverage,
            module_type: if is_bun && self.options.transform_only {
                // this is for when using `bun build --no-bundle`
                // it should copy what was passed for the cli
                self.options.output_format
            } else if exports_kind == bun_ast::ExportsKind::Cjs {
                options::Format::Cjs
            } else {
                options::Format::Esm
            },
            inline_require_and_import_errors: false,
            import_meta_ref: ast.import_meta_ref,
            print_dce_annotations: self.options.emit_dce_annotations,
            inline_script: self.options.target == bun_ast::Target::Browser,
            module_info,
            hmr_ref: ast.wrapper_ref,
            mangled_props: None,
            // The printer reads `opts.target` at
            // js_printer/lib.rs:6872 to gate the `var {require}=import.meta;`
            // hoist on `Target::Bun` — defaulting to `Browser` here regressed
            // oven-sh/bun#15738.
            target: to_bundle_enums_target(self.options.target),
            ..Default::default()
        };
        js_printer::print_ast(
            writer,
            print_arena,
            ast,
            symbols,
            source,
            opts,
            is_bun,
            enable_source_map,
        )
        .map_err(Into::into)
    }

    // PERF: `#[inline(never)]` + concrete `&mut BufferPrinter` (not
    // `<W: WriterTrait>`) so this is compiled exactly once in `bun_bundler`
    // and called by symbol from bun_runtime / bun_jsc / bun_install instead of
    // each crate re-monomorphizing the entire `Printer<W,…>` recursion tree.
    // See the PERF block above this `impl` for the icache-thrash measurement.
    /// `print_arena` is the same per-call arena that built `result.ast` (the
    /// one passed in `ParseOptions.arena`) — the printer uses it for rope /
    /// template-string flattening and the flattened bytes share the AST's
    /// lifetime. See `print_with_source_map_maybe`.
    #[inline(never)]
    pub fn print(
        &self,
        print_arena: &Arena,
        result: ParseResult,
        writer: &mut js_printer::BufferPrinter,
        format: js_printer::Format,
    ) -> crate::Result<usize> {
        self.print_with_source_map_maybe(
            false,
            print_arena,
            result.ast,
            &result.source,
            writer,
            format,
            None,
            None,
        )
    }

    // PERF: `#[inline(never)]` + concrete `&mut BufferPrinter` — see `print`
    // above. Keeping it non-generic collapses the four cross-crate
    // copies of `print_expr<…>` (244 KB → ~61 KB).
    /// `print_arena` is the same per-call arena that built `result.ast` —
    /// see [`Self::print`].
    #[inline(never)]
    pub fn print_with_source_map(
        &self,
        print_arena: &Arena,
        result: ParseResult,
        writer: &mut js_printer::BufferPrinter,
        format: js_printer::Format,
        handler: js_printer::SourceMapHandler<'_>,
        module_info: Option<&mut analyze_transpiled_module::ModuleInfo>,
    ) -> crate::Result<usize> {
        // env_var feature_flag getters return `Option<bool>`
        // (Some(default) when unset).
        if bun_core::env_var::feature_flag::BUN_FEATURE_FLAG_DISABLE_SOURCE_MAPS
            .get()
            .unwrap_or(false)
        {
            return self.print_with_source_map_maybe(
                false,
                print_arena,
                result.ast,
                &result.source,
                writer,
                format,
                Some(handler),
                module_info,
            );
        }
        self.print_with_source_map_maybe(
            true,
            print_arena,
            result.ast,
            &result.source,
            writer,
            format,
            Some(handler),
            module_info,
        )
    }

    fn normalize_entry_point_path(_entry: &[u8]) -> &'static [u8] {
        let top_level_dir = Fs::FileSystem::get().top_level_dir();
        let absolute = bun_resolver::resolve_keeping_sep(&[top_level_dir, _entry]);

        let mut entry = bun_paths::Path::relative(top_level_dir, &absolute);
        // `src/` can be `src.js`, and `js/` cannot be `js.js`.
        if entry.len() <= 2 && entry.as_bytes() != b".." {
            entry.copy_trailing_sep_from(&absolute);
        }

        if !entry.starts_with(b"./") {
            // Entry point paths without a leading "./" are interpreted as package
            // paths. This happens because they go through general path resolution
            // like all other import paths so that plugins can run on them. Requiring
            // a leading "./" for a relative path simplifies writing plugins because
            // entry points aren't a special case.
            //
            // However, requiring a leading "./" also breaks backward compatibility
            // and makes working with the CLI more difficult. So attempt to insert
            // "./" automatically when needed. We don't want to unconditionally insert
            // a leading "./" because the path may not be a file system path. For
            // example, it may be a URL. So only insert a leading "./" when the path
            // is an exact match for an existing file.
            entry.prepend(b"./");
        }

        // If the absolutized path does not exist on disk, return the original
        // input unchanged so bare specifiers (`react`) and URLs are left alone.
        if entry.as_bytes() != _entry && !bun_sys::exists_z(&absolute) {
            return crate::linker::dupe(_entry);
        }
        crate::linker::dupe(&entry)
    }

    /// Returns only the count and lets
    /// `Linker::enqueue_resolve_result` push directly onto `resolve_queue`.
    #[optimize(size)]
    fn enqueue_entry_points(&mut self) -> usize {
        let mut entry_point_i: usize = 0;

        // snapshot entry points so the `&mut self` resolver call
        // does not conflict with the `&self.options` borrow.
        let entries: Vec<Box<[u8]>> = self.options.entry_points.to_vec();
        let top_level_dir = Fs::FileSystem::get().top_level_dir();

        self.resolve_queue.reserve(entries.len());
        for _entry in entries.iter() {
            let entry = Self::normalize_entry_point_path(_entry);

            let _reset = bun_ast::StoreResetGuard::new();

            let result = match self.resolver.resolve(
                top_level_dir,
                entry,
                bun_ast::ImportKind::EntryPointBuild,
            ) {
                Ok(r) => r,
                Err(err) => {
                    bun_core::pretty_error!(
                        "{}\n",
                        EntryPointFailure {
                            err: err.into(),
                            entry_point: entry,
                        },
                    );
                    continue;
                }
            };

            if result.path_const().is_none() {
                bun_core::pretty_error!(
                    "Cannot use \"{}\" as an entry point: the \"browser\" field in package.json disables it\n",
                    bstr::BStr::new(entry),
                );
                continue;
            }

            if crate::linker::Linker::enqueue_resolve_result(
                &mut self.resolve_results,
                &mut self.resolve_queue,
                result,
            ) {
                entry_point_i += 1;
            }
        }

        entry_point_i
    }

    pub fn transform(
        &mut self,
        _opts: api::TransformOptions,
    ) -> crate::Result<options::TransformResult> {
        let _ = self.enqueue_entry_points();

        if self.log().level.get().at_least(bun_ast::Level::Debug) {
            self.resolver.debug_logs = Some(resolver::DebugLogs::init());
        }
        self.options.transform_only = true;
        self.options.warn_about_weird_code = true;

        self.options.no_bundle_trivia = self.options.trivia_options();

        let mut others = no_bundle::OtherOutputs::default();
        if self.options.validate_legal_comments(self.log()).is_ok() {
            self.process_resolve_queue(self.options.import_path_format, &mut others);
        }

        if bun_core::FeatureFlags::TRACING && self.log().level.get().at_least(bun_ast::Level::Info)
        {
            bun_core::pretty_errorln!(
                "<r><d>\n---Tracing---\nResolve time:      {}\nParsing time:      {}\n---Tracing--\n\n<r>",
                self.resolver.elapsed,
                self.elapsed,
            );
        }

        let entry_point_count = self.output_files.len();
        self.output_files.append(&mut others.files);

        self.reject_duplicate_output_paths()?;
        if let Some(dir) = self.options.destination_dir(false) {
            let is_asset =
                |file: &options::OutputFile| matches!(file.value, crate::output_file::Value::Copy);
            // An asset can replace an asset: see `copy_to` and `buffer_overwritten_sources`.
            for inputs_are_assets in [false, true] {
                let mut inputs = (self.output_files.iter().take(entry_point_count))
                    .filter(|file| is_asset(file) == inputs_are_assets)
                    .map(|file| crate::overwrite::Input {
                        path: &file.src_path,
                        is_loaded_by_plugin: false,
                    })
                    .peekable();
                let outputs = &mut (self.output_files.iter())
                    .filter(|file| !(inputs_are_assets && is_asset(file)))
                    .map(|file| &*file.dest_path);
                if inputs.peek().is_some() {
                    // The caller finds the error in the log.
                    let _ = crate::overwrite::check(
                        self.log(),
                        &self.options,
                        dir,
                        outputs,
                        &mut inputs,
                    );
                }
            }
        }

        let outbase: Box<[u8]> = self.result.outbase.clone();
        let output_files: Box<[options::OutputFile]> =
            std::mem::take(&mut self.output_files).into_boxed_slice();
        let mut final_result = options::TransformResult::init(outbase, output_files, self.log());
        final_result.metafile = self.options.metafile.then(|| others.metafile.done());
        Ok(final_result)
    }

    /// `wrap_entry_point` is fixed to `false`, the only value passed by the
    /// in-tree caller.
    fn process_resolve_queue(
        &mut self,
        import_path_format: options::ImportPathFormat,
        others: &mut no_bundle::OtherOutputs,
    ) {
        /// A reset saves page faults, but takes longer than those of one small file.
        const FILES_PER_ARENA_RESET: usize = 16;

        let queue = core::mem::take(&mut self.resolve_queue);
        self.output_files.reserve(queue.len());
        let mut arena = Arena::new();
        let mut runtime_cache = Default::default();
        for (index, item) in queue.iter().enumerate() {
            bun_ast::Expr::data_store_reset();
            bun_ast::Stmt::data_store_reset();
            bun_ast::store_ast_alloc_heap::reset();
            if index.is_multiple_of(FILES_PER_ARENA_RESET) {
                arena.reset();
            }

            let errors_before = self.log().errors.get();
            let output_file = match self.build_with_resolve_result_eager(
                &arena,
                &mut runtime_cache,
                item,
                import_path_format,
                others,
            ) {
                Ok(Some(f)) => f,
                Ok(None) => continue,
                Err(err) => {
                    // Print errors (unlike parse errors) add nothing to the
                    // log, and an unlogged failure exits 0 with no output.
                    if self.log().errors.get() == errors_before {
                        let path: &[u8] = item.path_const().map(|p| p.text).unwrap_or(b"");
                        let message: &str = match err {
                            crate::Error::JsPrinter(js_printer::Error::StackOverflow) => {
                                "Maximum call stack size exceeded while generating code for"
                            }
                            _ => "Failed to generate code for",
                        };
                        self.log().add_error_fmt(
                            None,
                            bun_ast::Loc::EMPTY,
                            format_args!("{} \"{}\"", message, bstr::BStr::new(path)),
                        );
                    }
                    continue;
                }
            };
            self.output_files.push(output_file);
        }
    }

    /// Mirrors the duplicate-path error in `generateChunksInParallel`.
    fn reject_duplicate_output_paths(&mut self) -> crate::Result<()> {
        use std::io::Write as _;

        let mut seen = bun_hash::FxHashSet::<&[u8]>::default();
        seen.reserve(self.output_files.len());
        let mut dest_paths = self.output_files.iter().map(|file| &*file.dest_path);
        if dest_paths.all(|path| path.is_empty() || seen.insert(path)) {
            return Ok(());
        }

        let mut by_dest_path: bun_collections::StringArrayHashMap<Vec<usize>> = Default::default();
        for (index, file) in self.output_files.iter().enumerate() {
            if file.dest_path.is_empty() {
                continue;
            }
            let entry = by_dest_path.get_or_put(&file.dest_path);
            entry.value_ptr.push(index);
        }

        let mut msg: Vec<u8> = Vec::new();
        writeln!(&mut msg, "Multiple files share the same output path")?;
        for (dest_path, indices) in by_dest_path.keys().iter().zip(by_dest_path.values()) {
            if indices.len() < 2 {
                continue;
            }
            writeln!(&mut msg, "  {}:", bstr::BStr::new(dest_path))?;
            for &index in indices {
                let input: &[u8] = &bun_paths::Path::relative(
                    Fs::FileSystem::get().top_level_dir(),
                    &self.output_files[index].src_path,
                );
                writeln!(&mut msg, "    from input {}", bstr::BStr::new(input))?;
            }
        }

        let mut note: Vec<u8> = Vec::new();
        write!(
            &mut note,
            "entry naming is '{}', consider adding '[hash]' to make filenames unique",
            bstr::BStr::new(&self.entry_naming_template().data),
        )?;
        self.log().add_range_error_with_notes(
            None,
            Default::default(),
            msg,
            Box::new([bun_ast::Data {
                text: note.into(),
                ..Default::default()
            }]),
        );
        Ok(())
    }

    fn build_with_resolve_result_eager(
        &mut self,
        arena: &Arena,
        runtime_cache: &mut crate::inline_runtime::RuntimeCache,
        resolve_result: &resolver::Result,
        import_path_format: options::ImportPathFormat,
        others: &mut no_bundle::OtherOutputs,
    ) -> crate::Result<Option<options::OutputFile>> {
        if resolve_result.flags.is_external() {
            return Ok(None);
        }

        let Some(file_path_ref) = resolve_result.path_const() else {
            return Ok(None);
        };
        let file_path_text: &'static [u8] = crate::linker::dupe(file_path_ref.text);

        // Step 1. Parse & scan
        let loader = options::Loader::from_file_extension(file_path_ref.name().filename, |ext| {
            self.options.loaders.get(ext).copied()
        })
        .unwrap_or(options::Loader::File);

        let top_level_dir = Fs::FileSystem::get().top_level_dir();
        let pretty =
            || crate::linker::dupe(&bun_paths::Path::relative(top_level_dir, file_path_text));

        let mut output_file = options::OutputFile::zero_value();
        output_file.src_path = file_path_text.into();
        output_file.loader = loader;
        output_file.output_kind = options::OutputKind::Chunk;
        output_file.side = None;
        output_file.entry_point_index = None;
        let mut info = no_bundle::FileInfo::default();

        match loader {
            options::Loader::Jsx
            | options::Loader::Tsx
            | options::Loader::Js
            | options::Loader::Ts
            | options::Loader::Json
            | options::Loader::Jsonc
            | options::Loader::Toml
            | options::Loader::Yaml
            | options::Loader::Json5
            | options::Loader::Xml
            | options::Loader::Text
            | options::Loader::Md
            | options::Loader::Mdx => {
                // borrowck — `parse` consumes `&mut self`, so capture
                // the option fields needed for `ParseOptions` first.
                let mut jsx = jsx_pragma_from_resolver(&resolve_result.jsx);
                // Only ever off: React is not bundled, so it goes by the `NODE_ENV` that the output runs with
                jsx.development &= self.options.forced_jsx_development()
                    && self.options.env.node_env != options::ForceNodeEnv::Production;
                let dirname_fd = resolve_result.dirname_fd;
                let ts_config = resolve_result.ts_config;
                // `MacroRemap` (StringArrayHashMap of StringArrayHashMap) has
                // no nested `Clone` impl. Rebuild the outer map, deep-cloning
                // each inner map, matching the build-command conversion.
                let macro_remappings = {
                    let mut m = MacroRemap::default();
                    for (k, v) in self.options.macro_remap.iter() {
                        let inner = v.clone();
                        m.insert(k, inner);
                    }
                    m
                };

                let mut data_url_body = Vec::new();
                let parse_opts = ParseOptions {
                    arena,
                    log: self.log(),
                    path: bun_paths::fs::Path::init(file_path_text),
                    loader,
                    dirname_fd,
                    file_descriptor: None,
                    opened_file: None,
                    macro_remappings,
                    macro_last_argument: None,
                    jsx,
                    ts_config,
                    virtual_source: None,
                    data_url_body: Some(&mut data_url_body),
                    replace_exports: None,
                    test_role: bun_ast::runtime::TestRunRole::None,
                    set_breakpoint_on_first_line: false,
                    remove_cjs_module_wrapper: false,
                    dont_bundle_twice: false,
                    allow_commonjs: false,
                    module_type: options::ModuleType::Unknown,
                    runtime_transpiler_cache: None,
                    keep_json_and_toml_as_one_statement: false,
                    allow_bytecode_cache: false,
                };

                let Some(mut result) = self.parse(parse_opts, None) else {
                    return Ok(None);
                };

                if !self.options.transform_only {
                    let mut file_path = Fs::Path::init(file_path_text);
                    file_path.pretty = pretty();
                    let origin = self.options.origin.url();
                    if !self.options.target.is_bun() {
                        crate::Linker::link::<false, false>(
                            self.log(),
                            &self.options,
                            &file_path,
                            &mut result,
                            &origin,
                            import_path_format,
                        )?;
                    } else {
                        crate::Linker::link::<false, true>(
                            self.log(),
                            &self.options,
                            &file_path,
                            &mut result,
                            &origin,
                            import_path_format,
                        )?;
                    }
                }

                let buffer_writer = js_printer::BufferWriter::init();
                let mut writer = js_printer::BufferPrinter::init(buffer_writer);

                let helpers = crate::inline_runtime::replace_runtime_import(
                    arena,
                    &self.options,
                    runtime_cache,
                    &mut result,
                )?;
                info = no_bundle::FileInfo::for_js(
                    &self.options,
                    self.log(),
                    &result.source,
                    loader,
                    &result.ast,
                );
                let format = match self.options.target {
                    options::Target::Browser | options::Target::Node => js_printer::Format::Esm,
                    options::Target::Bun
                    | options::Target::BunMacro
                    | options::Target::ServerComponentsSsr => js_printer::Format::EsmAscii,
                };
                let has_source_map =
                    self.options.no_bundle_trivia.source_map && loader.can_have_source_map();
                let ParseResult { ast, source, .. } = result;
                self.print_with_source_map_maybe(
                    has_source_map,
                    arena,
                    ast,
                    &source,
                    &mut writer,
                    format,
                    Some(&info),
                    None,
                )?;

                output_file.value = crate::output_file::Value::Buffer {
                    bytes: [writer.ctx.written(), &helpers].concat().into(),
                };
            }
            options::Loader::Dataurl
            | options::Loader::Base64
            | options::Loader::Binary
            | options::Loader::Empty => {
                let contents = match bun_sys::File::read_from(bun_sys::Fd::cwd(), file_path_text) {
                    Ok(contents) => contents,
                    Err(err) => {
                        self.log_read_error(pretty(), err.name());
                        return Ok(None);
                    }
                };
                info.input_bytes = contents.len();
                let bytes = crate::encoded_file::transform(
                    loader,
                    self.options.target,
                    file_path_text,
                    &contents,
                );
                output_file.value = crate::output_file::Value::Buffer {
                    bytes: bytes.into(),
                };
            }
            options::Loader::Css | options::Loader::LocalCss | options::Loader::GlobalCss => {
                match self.build_css_output(
                    loader,
                    file_path_text,
                    resolve_result.dirname_fd,
                    pretty(),
                ) {
                    Some(output) => (output_file.value, info) = output,
                    None => return Ok(None),
                }
            }
            options::Loader::Html
            | options::Loader::Bunsh
            | options::Loader::SqliteEmbedded
            | options::Loader::Sqlite
            | options::Loader::Wasm
            | options::Loader::File
            | options::Loader::Copy
            | options::Loader::Napi => {
                if let Err(err) = self.build_copied_file_output(&mut output_file) {
                    self.log_read_error(pretty(), err.name());
                    return Ok(None);
                }
            }
        }

        let dest_path_for =
            |file: &options::OutputFile, code: &[u8]| self.transform_only_dest_path(file, code);
        no_bundle::post_process(&self.options, &mut output_file, info, dest_path_for, others)?;

        Ok(Some(output_file))
    }

    #[cold]
    fn log_read_error(&self, file_path_pretty: &[u8], error_name: &[u8]) {
        self.log().add_error_fmt(
            None,
            bun_ast::Loc::EMPTY,
            format_args!(
                "Could not read \"{}\": {}",
                bstr::BStr::new(file_path_pretty),
                bun_core::coreutils_error_map::Described(error_name),
            ),
        );
    }

    pub(crate) fn entry_naming_template(&self) -> options::PathTemplate {
        let mut template: options::PathTemplate = options::PathTemplate::FILE.into();
        if !self.options.entry_naming.is_empty() {
            template.data.clone_from(&self.options.entry_naming);
        }
        template
    }

    /// Mirrors the entry-point naming in `computeChunks`.
    fn transform_only_dest_path(
        &self,
        output_file: &options::OutputFile,
        output: &[u8],
    ) -> Box<[u8]> {
        if let Some(path) = self.options.outfile_path() {
            return path;
        }

        let rel_to_root = bun_paths::Path::relative(&self.options.root_dir, &output_file.src_path);
        let pathname = Fs::PathName::init(&rel_to_root);
        let is_asset = output_file.output_kind == options::OutputKind::Asset;

        let ext: &[u8] = if is_asset {
            pathname.ext_without_leading_dot()
        } else if output_file.loader.is_css() {
            b"css"
        } else {
            b"js"
        };

        let mut template = self.entry_naming_template();
        if is_asset && pathname.ext.is_empty() {
            template.remove_extension();
        }
        template.placeholder.dir = pathname.dir.into();
        if bun_paths::is_absolute(&rel_to_root) {
            template.resolve_dir(&self.options.root_dir);
        } else if self.options.preserve_symlinks && bun_paths::climbs_out(&rel_to_root) {
            template.follow_links_in_dir(&self.options.root_dir);
        }
        template.placeholder.name = pathname.base.into();
        template.placeholder.ext = ext.into();
        if template.needs(options::PlaceholderField::Target) {
            template.placeholder.target = self.options.target.naming_placeholder().into();
        }
        if template.needs(options::PlaceholderField::Hash) {
            template.placeholder.hash =
                Some(template.content_hash(crate::ContentHasher::run(output)));
        }

        let mut dest_path = Vec::with_capacity(template.data.len() + rel_to_root.len());
        template
            .print(&mut dest_path, true)
            .expect("write to Vec<u8>");
        bun_paths::to_portable_in_place::<u8>(&mut dest_path);
        dest_path.into_boxed_slice()
    }

    /// Cold path: `bun build` of a `.css` entry. Split out of
    /// `build_with_resolve_result_eager` so the `bun_css` parser/printer code
    /// it pulls in lands in `.text.unlikely` instead of being interleaved
    /// (post-LTO) with the hot JS/TS transpile path. Returns `None` to mean
    /// "the caller should `return Ok(None)`" -- the parse/minify/print error
    /// has already been logged.
    #[cold]
    #[inline(never)]
    #[optimize(size)]
    fn build_css_output(
        &mut self,
        loader: options::Loader,
        file_path_text: &'static [u8],
        dirname_fd: FD,
        file_path_pretty: &'static [u8],
    ) -> Option<(crate::output_file::Value, no_bundle::FileInfo)> {
        use crate::bun_css;

        let contents = match resolver::cache::Fs::read_file_and_close(file_path_text, dirname_fd) {
            Ok(e) => e,
            Err(err) => {
                self.log_read_error(file_path_pretty, err.name().as_bytes());
                return None;
            }
        };

        let is_node_module = bun_paths::fs::Path::init(file_path_text).is_node_module();
        let mut opts = bun_css::ParserOptions::default((!is_node_module).then_some(self.log()));
        opts.source = bun_css::css_parser::WarningSource::new(file_path_text, &contents);
        opts.filename = file_path_pretty;
        opts.css_modules = bun_css::CssModuleConfig::for_file(loader, file_path_text);
        opts.keep_comments_for(self.options.legal_comments());

        let alloc = self.arena;

        // Nothing resolves these, so each URL prints as written.
        let mut import_records = Vec::new();
        let (mut sheet, extra) = match bun_css::StyleSheet::<bun_css::DefaultAtRule>::parse(
            alloc,
            &contents,
            opts,
            Some(&mut import_records),
            bun_ast::Index::source(0u32),
        ) {
            Ok(v) => v,
            Err(e) => {
                let _ = self.log().add_error_fmt(
                    None,
                    bun_ast::Loc::EMPTY,
                    format_args!(
                        "Could not parse \"{}\": {}",
                        bstr::BStr::new(file_path_pretty),
                        e
                    ),
                );
                return None;
            }
        };
        if self.options.minify_syntax {
            sheet.mangle_rules(&extra);
        }
        let targets = self.options.css_targets(self.options.target);
        let minify_options = bun_css::MinifyOptions {
            targets,
            ..Default::default()
        };
        if let Err(e) = sheet.minify(alloc, &minify_options, &extra) {
            self.log().add_error_fmt(
                None,
                bun_ast::Loc::EMPTY,
                format_args!(
                    "Could not minify \"{}\": {}",
                    bstr::BStr::new(file_path_pretty),
                    e.kind
                ),
            );
            return None;
        }
        let symbols = bun_ast::symbol::Map::init_list(vec![extra.symbols]);
        let result = match sheet.to_css(
            alloc,
            &bun_css::PrinterOptions {
                targets,
                minify: self.options.minify_whitespace,
                legal_comments: self.options.legal_comments(),
                line_limit: self.options.output.line_limit,
                add_source_mappings: self.options.no_bundle_trivia.source_map,
                ..bun_css::PrinterOptions::default()
            },
            Some(bun_css::ImportInfo::init_outside_of_bundler(
                &import_records,
            )),
            None,
            &symbols,
        ) {
            Ok(v) => v,
            Err(e) => {
                self.log().add_error_fmt(
                    None,
                    bun_ast::Loc::EMPTY,
                    format_args!(
                        "Could not generate CSS for \"{}\": {}",
                        bstr::BStr::new(file_path_pretty),
                        e
                    ),
                );
                return None;
            }
        };
        let source = bun_ast::Source::init_path_string(file_path_text, &contents[..]);
        let info = no_bundle::FileInfo::for_css(
            &self.options,
            self.log(),
            &source,
            &import_records,
            &sheet,
        );
        info.source_map_chunk
            .set(crate::source_map::css_source_map_chunk(
                &result.code,
                &result.mappings,
                info.input_source_map.as_ref(),
            ));
        let bytes = result.code.into_boxed_slice();
        Some((crate::output_file::Value::Buffer { bytes }, info))
    }

    /// Cold path: `bun build` of a non-JS asset copied verbatim (`.html`,
    /// `.wasm`, `.node`, sqlite, bunsh, generic `file`). Split out so it
    /// isn't interleaved (post-LTO) with the hot JS/TS transpile path.
    #[cold]
    #[inline(never)]
    fn build_copied_file_output(
        &self,
        output_file: &mut options::OutputFile,
    ) -> bun_sys::Result<()> {
        let file = bun_sys::File::openat(FD::cwd(), &output_file.src_path, bun_sys::O::RDONLY, 0)?;
        let stat = file.stat()?;
        let template = self.entry_naming_template();
        let bytes_to_hash = if template.needs(options::PlaceholderField::Hash) {
            file.read_to_end()?
        } else {
            Vec::new()
        };
        output_file.output_kind = options::OutputKind::Asset;
        output_file.size = stat.st_size as usize;
        output_file.is_executable = stat.st_mode as bun_sys::Mode & bun_sys::S::IXUSR != 0;
        output_file.value = crate::output_file::Value::Copy;
        output_file.dest_path = self.transform_only_dest_path(output_file, &bytes_to_hash);
        Ok(())
    }
}
