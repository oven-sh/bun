use crate::backend::Backend;
use crate::os::{Region, Undisturbed};
use crate::segments::Segments;
use crate::stack::{enter, enter_unless_occupied, no_address_space};
use crate::{cpu, support};
use bun_cc::relocatable::Role;
use bun_cc::{
    BYTES_OF_PROGRAM, Compiler, Diagnostic, Host, Interface, Machine, Memory, Options, Sink, Source,
};
use bun_threading::Guarded;
use core::ffi::{CStr, c_void};
use std::sync::Arc;

pub trait System: Send + Sync {
    /// False if there is no such file.
    fn read_file(&self, path: &[u8], into: Sink<'_>) -> bool;
    fn is_same_file(&self, path: &[u8], other: &[u8]) -> bool;
    fn names_in(&self, directory: &[u8]) -> Vec<Vec<u8>>;
    /// Null if there is no such symbol.
    fn symbol(&self, name: &CStr) -> *const c_void;
    /// As that of `Host`.
    fn link_with(&self, library: &[u8], directories: &[&[u8]]) -> bool;
    /// An error in a function that is compiled at its first call, where no caller can be told.
    fn fail(&self, error: &Diagnostic) -> !;
}

struct HostOf<S>(S);

impl<S: core::ops::Deref<Target: System> + Send> Host for HostOf<S> {
    fn read_file(&self, path: &[u8], into: Sink<'_>) -> bool {
        self.0.read_file(path, into)
    }
    fn is_same_file(&self, path: &[u8], other: &[u8]) -> bool {
        self.0.is_same_file(path, other)
    }
    fn names_in(&self, directory: &[u8]) -> Vec<Vec<u8>> {
        self.0.names_in(directory)
    }
    fn symbol(&self, name: &[u8]) -> u64 {
        support::resolve(&|name| self.0.symbol(name), name)
    }
    fn link_with(&self, library: &[u8], directories: &[&[u8]]) -> bool {
        self.0.link_with(library, directories)
    }
}

/// Compiled code has its address, at which `cpu` finds the two functions.
#[repr(C)]
struct Context {
    compile_for_first_call: extern "C" fn(&Context, u32) -> u64,
    compile_what_is_hot: extern "C" fn(&Context, &mut cpu::Saved) -> u64,
    system: Arc<dyn System>,
    /// Only what `enter` runs takes the lock, so that it is free in the child of a `fork`.
    compiler: Guarded<Option<Compiler>>,
}

impl Context {
    fn with_compiler<R>(&self, work: impl FnOnce(&mut Compiler) -> R) -> R {
        let mut compiler = self.compiler.lock();
        work(compiler.as_mut().expect("the program has been compiled"))
    }

    fn enter<R>(&self, work: impl FnOnce(&mut Compiler, usize) -> Result<R, Diagnostic>) -> R {
        let result = enter(|stack_limit| self.with_compiler(|it| work(it, stack_limit)));
        result.unwrap_or_else(|error| self.system.fail(&error))
    }
}

extern "C" fn compile_for_first_call(context: &Context, function: u32) -> u64 {
    context.enter(|compiler, stack_limit| compiler.first_call(function, stack_limit))
}

extern "C" fn compile_what_is_hot(context: &Context, saved: &mut cpu::Saved) -> u64 {
    let at = saved.interrupted();
    let result = enter_unless_occupied(|stack_limit| {
        context.with_compiler(|it| it.counter_ran_out(at, stack_limit))
    });
    result.unwrap_or_else(|error| context.system.fail(&error))
}

#[derive(Copy, Clone)]
pub enum Purpose {
    Run,
    Relocate,
}

/// Its code may run for as long as it lives.
pub struct Program {
    context: Arc<Context>,
    interface: Interface,
    base: usize,
}

impl Program {
    pub fn compile(
        system: Arc<dyn System>,
        mut options: Options,
        purpose: Purpose,
        backend: Option<Backend>,
        sources: &[Source<'_>],
    ) -> Result<Program, Diagnostic> {
        let (same, former) = (Arc::clone(&system), options.clone());
        match Program::compile_once(same, former, purpose, backend, sources) {
            Err(error) if error.is_about_undefined_symbol() && matches!(purpose, Purpose::Run) => {
                options.leaves_out_what_is_unused = true;
                Program::compile_once(system, options, purpose, backend, sources)
            }
            result => result,
        }
    }

    fn compile_once(
        system: Arc<dyn System>,
        options: Options,
        purpose: Purpose,
        backend: Option<Backend>,
        sources: &[Source<'_>],
    ) -> Result<Program, Diagnostic> {
        let host = Box::new(HostOf(Arc::clone(&system)));
        let context = Arc::new(Context {
            compile_for_first_call,
            compile_what_is_hot,
            system,
            compiler: Guarded::init(None),
        });
        let (mut machine, mut base) = (None, 0);
        if let Purpose::Run = purpose {
            let memory = Region::for_program_that_grows().ok_or_else(no_address_space)?;
            base = memory.base() as usize;
            machine = Some(Machine {
                memory: Box::new(memory),
                first_call: cpu::address_for_first_calls(),
                counter_ran_out: cpu::counter_ran_out as *const () as u64,
                context: Arc::as_ptr(&context) as u64,
            });
        }
        let runs = machine.is_some();
        let interface = enter(|stack_limit| {
            let backend = backend.map(|it| Box::new(it) as _);
            let mut compiler =
                Compiler::compile(host, options, machine, backend, sources, stack_limit)?;
            let interface = if runs {
                compiler.take_interface()
            } else {
                Interface::default()
            };
            *context.compiler.lock() = Some(compiler);
            Ok(interface)
        })?;
        Ok(Program {
            context,
            interface,
            base,
        })
    }

    /// Of what it defines.
    pub fn address_of(&self, name: &[u8]) -> Option<usize> {
        self.context
            .enter(|compiler, _| Ok(compiler.address_of(name)))
    }

    pub fn holds(&self, address: usize) -> bool {
        address.wrapping_sub(self.base) < BYTES_OF_PROGRAM
    }

    pub fn interface(&self) -> &Interface {
        &self.interface
    }

    /// The paths of all that has been read from the system.
    pub fn files(&self) -> Vec<Vec<u8>> {
        self.context.enter(|compiler, _| Ok(compiler.files()))
    }

    /// Whether the files are the same, and the same are missing.
    pub fn has_been_made_of(&self, source: Source<'_>) -> bool {
        self.context
            .enter(|compiler, _| Ok(compiler.has_been_made_of(source)))
    }

    /// Of a program that has been compiled for `Purpose::Relocate`.
    pub fn into_relocatable(self, role: Role) -> Vec<u8> {
        let compiler = self.context.compiler.lock().take();
        let compiler = compiler.expect("the program has been compiled");
        compiler.into_relocatable(role)
    }
}

/// A program that has been compiled beforehand. Its code may run for as long as it lives.
pub struct Bound {
    _own: Option<Segments>,
    interface: Interface,
}

impl Bound {
    fn bind(
        system: &dyn System,
        segments: &Segments,
        program: u32,
        directory: &[u8],
    ) -> Result<Interface, Diagnostic> {
        let _undisturbed = Undisturbed::begin();
        bun_cc::segments::bind(&HostOf(system), segments, program, directory)
    }

    /// Libraries are looked for in `directory` first.
    pub fn from_relocatable(
        system: &dyn System,
        bytes: &[u8],
        directory: &[u8],
    ) -> Result<Bound, Diagnostic> {
        Bound::from_copy(system, Segments::of_relocatable(bytes)?, directory)
    }

    pub fn from_copy(
        system: &dyn System,
        segments: Segments,
        directory: &[u8],
    ) -> Result<Bound, Diagnostic> {
        Ok(Bound {
            interface: Bound::bind(system, &segments, 0, directory)?,
            _own: Some(segments),
        })
    }

    /// # Safety
    /// That has not been done for this program yet.
    pub unsafe fn from_segments(
        system: &dyn System,
        segments: &'static Segments,
        program: u32,
        directory: &[u8],
    ) -> Result<Bound, Diagnostic> {
        Ok(Bound {
            interface: Bound::bind(system, segments, program, directory)?,
            _own: None,
        })
    }

    pub fn interface(&self) -> &Interface {
        &self.interface
    }
}
