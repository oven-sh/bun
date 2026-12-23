//! The [`Transpiler`] of a `VirtualMachine`.

use core::cell::{Cell, OnceCell};
use core::ops::Deref;
use core::ptr::NonNull;

use bun_alloc::Arena;
use bun_bundler::Transpiler;
use bun_options_types::schema::api::TransformOptions;
use std::sync::Arc;

use crate::JsCell;

type Configure = Box<dyn FnOnce(&mut Transpiler<'static>)>;

/// Dereferences to the transpiler. An executable that was compiled ahead of time rarely needs one, so there the first
/// dereference makes it.
pub struct LazyTranspiler {
    made: OnceCell<JsCell<Transpiler<'static>>>,
    /// `None` when the transpiler was made with the VM.
    deferred: Option<Deferred>,
    /// `Transpiler::env`
    env: NonNull<bun_dotenv::Loader>,
}

struct Deferred {
    arena: &'static Arena,
    log: &'static bun_ast::Log,
    options: Arc<TransformOptions>,
    cli_args: Option<Arc<TransformOptions>>,
    configure: JsCell<Vec<Configure>>,
    /// Whether `configure_with_defines` has loaded `.env` files.
    loaded_env_files: Cell<bool>,
}

impl LazyTranspiler {
    #[inline(never)]
    pub(crate) fn new(
        arena: &'static Arena,
        log: &'static bun_ast::Log,
        options: TransformOptions,
        env: Option<*mut bun_dotenv::Loader>,
    ) -> crate::CrateResult<Self> {
        let transpiler = Transpiler::init(arena, log, options, env)?;
        Ok(Self {
            env: NonNull::new(transpiler.env).expect("a transpiler has an env loader"),
            made: OnceCell::from(JsCell::new(transpiler)),
            deferred: None,
        })
    }

    pub(crate) fn deferred(
        arena: &'static Arena,
        log: &'static bun_ast::Log,
        options: TransformOptions,
        cli_args: Option<Arc<TransformOptions>>,
        env: Option<*mut bun_dotenv::Loader>,
    ) -> crate::CrateResult<Self> {
        let env = Transpiler::prepare(log, options.absolute_working_dir.as_deref(), env)?;
        Ok(Self {
            made: OnceCell::new(),
            deferred: Some(Deferred {
                arena,
                log,
                options: Arc::new(options),
                cli_args,
                configure: JsCell::new(Vec::new()),
                loaded_env_files: Cell::new(false),
            }),
            env: NonNull::new(env).expect("prepare() returns an env loader"),
        })
    }

    /// The transpiler, unless nothing has needed it yet.
    #[inline]
    pub fn get_if_made(&self) -> Option<&Transpiler<'static>> {
        self.made.get().map(JsCell::get)
    }

    /// Runs `configure` now if the transpiler is made, or else when it is. `configure` must not reach this cell.
    pub fn configure(&self, configure: impl FnOnce(&mut Transpiler<'static>) + 'static) {
        let configure = move |transpiler: &mut Transpiler<'static>| {
            bun_removable_features::removable_body_behind_value!(FileResolution, {
                configure(transpiler)
            })
        };
        match (self.made.get(), &self.deferred) {
            (None, Some(deferred)) => deferred
                .configure
                .with_mut(|list| list.push(Box::new(configure))),
            (Some(made), _) => made.with_mut(configure),
            (None, None) => unreachable!("a transpiler that isn't made is deferred"),
        }
    }

    /// Loads the environment, and runs `configure` and then `Transpiler::configure_defines`, both when the transpiler is
    /// made if nothing needs it now. Returns false if the defines have errors.
    pub fn configure_with_defines(
        &self,
        skips_env_files: bool,
        configure: impl FnOnce(&mut Transpiler<'static>) + 'static,
    ) -> bool {
        let defers = match &self.deferred {
            Some(deferred) if self.made.get().is_none() => {
                self.load_env(deferred, skips_env_files).then_some(deferred)
            }
            _ => None,
        };
        let Some(deferred) = defers else {
            if self.made.get().is_none() {
                bun_removable_features::call_removable_or!(
                    FileResolution,
                    ReturnDefault,
                    { return false },
                    Self::make,
                    self,
                );
            }
            return bun_removable_features::removable_body!(FileResolution, ReturnDefault, {
                self.with_mut(|transpiler| {
                    configure(transpiler);
                    transpiler.configure_defines().is_ok()
                })
            });
        };
        let log = deferred.log;
        self.configure(move |transpiler| {
            configure(transpiler);
            // `load_env` has loaded the files, and it is too late to load one that the program wrote.
            transpiler.options.env.disable_default_env_files = true;
            if transpiler.configure_defines().is_err() {
                fail(log);
            }
        });
        true
    }

    /// Returns false if only the transpiler can load the environment.
    fn load_env(&self, deferred: &Deferred, skips_files: bool) -> bool {
        // SAFETY: nothing below reaches the loader but through `env`.
        let env = unsafe { self.env_mut() };
        env.load_process();
        let disables_transpiler = env.get(b"BUN_DISABLE_TRANSPILER") == Some(b"1".as_slice());
        if disables_transpiler
            && !bun_removable_features::is_removed(bun_removable_features::Feature::FileResolution)
        {
            return false;
        }
        let options = &deferred.options;
        let replaces_defaults = !options.env_files.is_empty() && !options.env_files_extend_defaults;
        let skips_defaults = skips_files || replaces_defaults;
        let Ok(loaded_files) = env.load_from_cwd(&options.env_files, skips_defaults) else {
            return false;
        };
        deferred.loaded_env_files.set(loaded_files);
        true
    }

    /// `BundleOptions::cli_args`
    pub fn cli_args(&self) -> &Arc<TransformOptions> {
        match (self.get_if_made(), &self.deferred) {
            (None, Some(deferred)) => deferred.cli_args.as_ref().unwrap_or(&deferred.options),
            (Some(transpiler), _) => transpiler.options.cli_args(),
            (None, None) => unreachable!("a transpiler that isn't made is deferred"),
        }
    }

    /// `BundleOptions::production`
    pub fn is_production(&self) -> bool {
        match self.get_if_made() {
            Some(transpiler) => transpiler.options.production,
            None => self.env().is_production(),
        }
    }

    /// Whether a worker of this VM loads no `.env` files.
    pub(crate) fn skips_env_files(&self) -> bool {
        match (&self.deferred, self.get_if_made()) {
            (Some(deferred), _) if deferred.loaded_env_files.get() => false,
            (_, made) => made.is_none_or(|it| it.options.env.disable_default_env_files),
        }
    }

    pub fn transform_options(&self) -> &TransformOptions {
        match (self.get_if_made(), &self.deferred) {
            (None, Some(deferred)) => &deferred.options,
            (Some(transpiler), _) => &transpiler.options.transform_options,
            (None, None) => unreachable!("a transpiler that isn't made is deferred"),
        }
    }

    /// Calls `look` with `BundleOptions::loaders`.
    pub fn with_loaders<R>(&self, look: impl FnOnce(&bun_ast::LoaderHashTable) -> R) -> R {
        if let Some(transpiler) = self.get_if_made() {
            return look(&transpiler.options.loaders);
        }
        let given = self.transform_options().loaders.as_ref();
        let target = bun_ast::Target::Bun;
        let loaders = bun_bundler::options::loaders_from_transform_options(given, target);
        look(&loaders)
    }

    #[inline]
    pub fn env(&self) -> &'static bun_dotenv::Loader {
        // SAFETY: the loader lasts at least as long as the VM.
        unsafe { self.env.as_ref() }
    }

    /// # Safety
    ///
    /// No other reference to the loader, from here or from [`env`](Self::env), may be in use while the result is.
    #[inline]
    #[allow(clippy::mut_from_ref)]
    pub unsafe fn env_mut(&self) -> &'static mut bun_dotenv::Loader {
        // SAFETY: the loader lasts at least as long as the VM, and the caller holds no other reference to it.
        unsafe { &mut *self.env.as_ptr() }
    }

    /// The program needs [`Feature::FileResolution`](bun_removable_features::Feature::FileResolution) wherever it may come here.
    #[cold]
    #[inline(never)]
    pub fn make(&self) {
        self.made.get_or_init(|| self.init_deferred());
    }

    fn init_deferred(&self) -> JsCell<Transpiler<'static>> {
        let deferred = (self.deferred.as_ref()).expect("a transpiler that isn't made is deferred");
        let transpiler = Transpiler::init(
            deferred.arena,
            deferred.log,
            (*deferred.options).clone(),
            Some(self.env.as_ptr()),
        );
        let Ok(mut transpiler) = transpiler else {
            fail(deferred.log);
        };
        for configure in deferred.configure.replace(Vec::new()) {
            configure(&mut transpiler);
        }
        JsCell::new(transpiler)
    }
}

fn fail(log: &bun_ast::Log) -> ! {
    let _ = log.print(bun_core::Output::error_writer());
    bun_core::Global::exit(1);
}

impl Deref for LazyTranspiler {
    type Target = JsCell<Transpiler<'static>>;

    #[inline]
    fn deref(&self) -> &Self::Target {
        if self.made.get().is_none() {
            self.make();
        }
        self.made.get().expect("make() fills it")
    }
}
