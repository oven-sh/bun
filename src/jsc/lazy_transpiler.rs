//! The [`Transpiler`] of a `VirtualMachine`.

use core::cell::{Cell, OnceCell, RefCell};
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
    /// No borrow is live across a JavaScript heap allocation, a throw or a call into script on this thread.
    made: OnceCell<RefCell<Transpiler<'static>>>,
    log: &'static bun_ast::Log,
    transform_options: Arc<TransformOptions>,
    cli_args: Option<Arc<TransformOptions>>,
    /// `Transpiler::env`
    env: NonNull<bun_dotenv::Loader>,
    /// Closures that `make` runs on the new transpiler.
    deferred_configure: JsCell<Vec<Configure>>,
    /// Whether `load_env` has loaded `.env` files.
    loaded_env_files: Cell<bool>,
}

fn main_heap() -> &'static Arena {
    // Saves a `mi_heap_new`/`mi_heap_destroy` pair.
    static MAIN_HEAP: bun_core::Once<Arena> = bun_core::Once::new();
    MAIN_HEAP.get_or_init(Arena::borrowing_default)
}

impl LazyTranspiler {
    #[inline(never)]
    pub(crate) fn new(
        log: &'static bun_ast::Log,
        options: TransformOptions,
        cli_args: Option<Arc<TransformOptions>>,
        env: Option<*mut bun_dotenv::Loader>,
    ) -> crate::CrateResult<Self> {
        let mut transpiler = Transpiler::init(main_heap(), log, options, env)?;
        transpiler.options.cli_args.clone_from(&cli_args);
        Ok(Self {
            log,
            transform_options: Arc::clone(&transpiler.options.transform_options),
            cli_args,
            env: NonNull::new(transpiler.env).expect("a transpiler has an env loader"),
            made: OnceCell::from(RefCell::new(transpiler)),
            deferred_configure: JsCell::new(Vec::new()),
            loaded_env_files: Cell::new(false),
        })
    }

    pub(crate) fn deferred(
        log: &'static bun_ast::Log,
        options: TransformOptions,
        cli_args: Option<Arc<TransformOptions>>,
        env: Option<*mut bun_dotenv::Loader>,
    ) -> crate::CrateResult<Self> {
        let env = Transpiler::prepare(log, options.absolute_working_dir.as_deref(), env)?;
        Ok(Self {
            made: OnceCell::new(),
            log,
            transform_options: Arc::new(options),
            cli_args,
            env: NonNull::new(env).expect("prepare() returns an env loader"),
            deferred_configure: JsCell::new(Vec::new()),
            loaded_env_files: Cell::new(false),
        })
    }

    /// The cell of the transpiler, unless nothing has needed it yet.
    #[inline]
    pub fn get_if_made(&self) -> Option<&RefCell<Transpiler<'static>>> {
        self.made.get()
    }

    /// Runs `configure` now if the transpiler is made, or else when it is. `configure` must not reach this cell.
    pub fn configure(&self, configure: impl FnOnce(&mut Transpiler<'static>) + 'static) {
        let configure = move |transpiler: &mut Transpiler<'static>| {
            bun_removable_features::removable_body_behind_value!(FileResolution, {
                configure(transpiler)
            })
        };
        match self.made.get() {
            Some(transpiler) => configure(&mut transpiler.borrow_mut()),
            None => (self.deferred_configure).with_mut(|list| list.push(Box::new(configure))),
        }
    }

    /// Loads the environment, and runs `configure` and then `Transpiler::configure_defines`, both when the transpiler is
    /// made if nothing needs it now. Returns false if the defines have errors.
    pub fn configure_with_defines(
        &self,
        skips_env_files: bool,
        configure: impl FnOnce(&mut Transpiler<'static>) + 'static,
    ) -> bool {
        let defers = self.made.get().is_none() && self.load_env(skips_env_files);
        if !defers {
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
                let mut transpiler = self.borrow_mut();
                configure(&mut transpiler);
                transpiler.configure_defines().is_ok()
            });
        }
        let log = self.log;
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
    fn load_env(&self, skips_files: bool) -> bool {
        // SAFETY: nothing below reaches the loader but through `env`.
        let env = unsafe { self.env_mut() };
        env.load_process();
        let disables_transpiler = env.get(b"BUN_DISABLE_TRANSPILER") == Some(b"1".as_slice());
        if disables_transpiler
            && !bun_removable_features::is_removed(bun_removable_features::Feature::FileResolution)
        {
            return false;
        }
        let Ok(loaded_files) = env.load_from_cwd(&self.transform_options.env_files, skips_files)
        else {
            return false;
        };
        self.loaded_env_files.set(loaded_files);
        true
    }

    /// `BundleOptions::cli_args`
    pub fn cli_args(&self) -> &Arc<TransformOptions> {
        self.cli_args.as_ref().unwrap_or(&self.transform_options)
    }

    /// `BundleOptions::production`
    pub fn is_production(&self) -> bool {
        match self.get_if_made() {
            Some(transpiler) => transpiler.borrow().options.production,
            None => self.env().is_production(),
        }
    }

    /// Whether a worker of this VM loads no `.env` files.
    pub(crate) fn skips_env_files(&self) -> bool {
        !self.loaded_env_files.get()
            && (self.get_if_made())
                .is_none_or(|transpiler| transpiler.borrow().options.env.disable_default_env_files)
    }

    /// `BundleOptions::transform_options`
    pub fn transform_options(&self) -> &TransformOptions {
        &self.transform_options
    }

    /// Calls `look` with `BundleOptions::loaders`.
    pub fn with_loaders<R>(&self, look: impl FnOnce(&bun_ast::LoaderHashTable) -> R) -> R {
        if let Some(transpiler) = self.get_if_made() {
            return look(&transpiler.borrow().options.loaders);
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

    fn init_deferred(&self) -> RefCell<Transpiler<'static>> {
        let transpiler = Transpiler::init(
            main_heap(),
            self.log,
            (*self.transform_options).clone(),
            Some(self.env.as_ptr()),
        );
        let Ok(mut transpiler) = transpiler else {
            fail(self.log);
        };
        transpiler.options.cli_args.clone_from(&self.cli_args);
        for configure in self.deferred_configure.replace(Vec::new()) {
            configure(&mut transpiler);
        }
        RefCell::new(transpiler)
    }
}

fn fail(log: &bun_ast::Log) -> ! {
    let _ = log.print(bun_core::Output::error_writer());
    bun_core::Global::exit(1);
}

impl Deref for LazyTranspiler {
    type Target = RefCell<Transpiler<'static>>;

    #[inline]
    fn deref(&self) -> &Self::Target {
        if self.made.get().is_none() {
            self.make();
        }
        self.made.get().expect("make() fills it")
    }
}
