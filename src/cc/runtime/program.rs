use crate::backend::Backend;
use crate::os::{Region, now_ms};
use crate::stack::{enter, no_address_space};
use crate::support;
use bun_cc::{
    BYTES_OF_PROGRAM, Compiler, Diagnostic, EXECUTABLE, Host, Interface, Interrupted, Machine,
    Mode, Options, Sink, Source, Statistics,
};
use core::ffi::{CStr, c_void};
#[allow(
    clippy::disallowed_types,
    reason = "bun_threading would bring Bun's C++ into bun-cc"
)]
use std::sync::{Arc, Mutex, PoisonError};

pub trait System: Send + Sync {
    /// False if there is no such file.
    fn read_file(&self, path: &[u8], into: Sink<'_>) -> bool;
    /// Null if there is no such symbol.
    fn symbol(&self, name: &CStr) -> *const c_void;
    /// An error in a function that is compiled at its first call, where no caller can be told.
    fn fail(&self, error: &Diagnostic) -> !;
}

struct HostOf<S>(S);

impl<S: core::ops::Deref<Target: System> + Send> Host for HostOf<S> {
    fn read_file(&self, path: &[u8], into: Sink<'_>) -> bool {
        self.0.read_file(path, into)
    }
    fn symbol(&self, name: &[u8]) -> u64 {
        support::resolve(&|name| self.0.symbol(name), name)
    }
}

#[derive(Copy, Clone, Default)]
pub struct Times {
    pub ms_after_start: f64,
    pub ms_in_backend: f64,
}

/// Compiled code has its address.
pub(crate) struct Context {
    system: Arc<dyn System>,
    /// Only what `enter` runs takes the lock, so that it is free in the child of a `fork`.
    #[allow(clippy::disallowed_types, reason = "as above")]
    state: Mutex<Option<(Compiler, f64)>>,
}

impl Context {
    fn enter<R>(
        &self,
        work: impl FnOnce(&mut Compiler, &mut f64, usize) -> Result<R, Diagnostic>,
    ) -> R {
        let result = enter(|stack_limit| {
            let mut state = self.state.lock().unwrap_or_else(PoisonError::into_inner);
            let (compiler, ms) = state.as_mut().expect("the program has been compiled");
            work(compiler, ms, stack_limit)
        });
        result.unwrap_or_else(|error| self.system.fail(&error))
    }

    fn compile_more(
        &self,
        work: impl FnOnce(&mut Compiler, usize) -> Result<u64, Diagnostic>,
    ) -> u64 {
        self.enter(|compiler, ms, stack_limit| {
            let start = now_ms();
            let result = work(compiler, stack_limit);
            *ms += now_ms() - start;
            result
        })
    }
}

pub(crate) extern "C" fn compile_for_first_call(context: &Context, function: u32) -> u64 {
    context.compile_more(|compiler, stack_limit| compiler.first_call(function, stack_limit))
}

pub(crate) extern "C" fn compile_what_is_hot(context: &Context, at: &mut Interrupted) -> u64 {
    context.compile_more(|compiler, stack_limit| compiler.counter_ran_out(at, stack_limit))
}

/// Its code may run for as long as it lives.
pub struct Program {
    context: Arc<Context>,
    interface: Interface,
}

impl Program {
    pub fn compile(
        system: Arc<dyn System>,
        options: Options,
        backend: Option<Backend>,
        sources: &[Source<'_>],
    ) -> Result<Program, Diagnostic> {
        let host = Box::new(HostOf(Arc::clone(&system)));
        let context = Arc::new(Context {
            system,
            state: Default::default(),
        });
        let mut machine = None;
        if matches!(options.mode, Mode::Run | Mode::RunLazily | Mode::RunBySize) {
            let memory = Region::new(BYTES_OF_PROGRAM)
                .filter(|it| EXECUTABLE.into_iter().all(|part| it.allow_execution(part)))
                .ok_or_else(no_address_space)?;
            machine = Some(Machine {
                memory: Box::new(memory),
                backend: backend.map(|it| Box::new(it) as _),
                first_call: support::first_call as *const () as u64,
                counter_ran_out: support::counter_ran_out as *const () as u64,
                context: Arc::as_ptr(&context) as u64,
            });
        }
        let runs = machine.is_some();
        let interface = enter(|stack_limit| {
            let mut compiler = Compiler::compile(host, options, machine, sources, stack_limit)?;
            let interface = if runs {
                compiler.take_interface()
            } else {
                Interface::default()
            };
            *context.state.lock().unwrap_or_else(PoisonError::into_inner) = Some((compiler, 0.0));
            Ok(interface)
        })?;
        Ok(Program { context, interface })
    }

    pub fn interface(&self) -> &Interface {
        &self.interface
    }

    /// The paths of all that has been read from the system.
    pub fn files(&self) -> Vec<Vec<u8>> {
        self.context.enter(|compiler, _, _| Ok(compiler.files()))
    }

    /// Whether the files are the same, and the same are missing.
    pub fn has_been_made_of(&self, source: Source<'_>) -> bool {
        self.context
            .enter(|compiler, _, _| Ok(compiler.has_been_made_of(source)))
    }

    pub fn take_preprocessed(&self) -> Vec<u8> {
        self.context
            .enter(|compiler, _, _| Ok(compiler.take_preprocessed()))
    }

    pub fn statistics(&self) -> (Statistics, Times) {
        self.context.enter(|compiler, &mut ms_after_start, _| {
            let times = Times {
                ms_after_start,
                ms_in_backend: crate::backend::ms_spent(),
            };
            Ok((compiler.statistics(), times))
        })
    }

    /// Of a program that has been compiled with `Mode::Image`.
    pub fn into_image(self, is_entry_point: bool) -> Vec<u8> {
        let state = Arc::into_inner(self.context).and_then(|it| it.state.into_inner().ok()?);
        let (compiler, _) = state.expect("the program has been compiled");
        compiler.into_image(is_entry_point)
    }
}

/// Its code may run for as long as it lives.
pub struct Image {
    _memory: Region,
    loaded: bun_cc::image::Loaded,
}

impl Image {
    pub fn load(system: &dyn System, bytes: &[u8]) -> Result<Image, Diagnostic> {
        let mut memory = Region::new(BYTES_OF_PROGRAM).ok_or_else(no_address_space)?;
        let loaded = bun_cc::image::load(&HostOf(system), &mut memory, bytes)?;
        if !EXECUTABLE.into_iter().all(|part| memory.seal_as_code(part)) {
            return Err(no_address_space());
        }
        Ok(Image {
            _memory: memory,
            loaded,
        })
    }

    pub fn is_entry_point(&self) -> bool {
        self.loaded.is_entry_point
    }

    pub fn interface(&self) -> &Interface {
        &self.loaded.interface
    }
}
