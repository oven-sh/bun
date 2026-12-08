use crate::known::{Found, Known};
use crate::os::{Region, Undisturbed};
use crate::segments::Segments;
use crate::stack::{
    enter, enter_from_aside, enter_unless_occupied, no_address_space, this_process, work_aside,
    works_aside,
};
use crate::{cpu, support};
use bun_cc::relocatable::Role;
use bun_cc::{
    BYTES_OF_PROGRAM, Compiler, Diagnostic, EXECUTABLE, Host, Interface, Machine, Memory, Options,
    Sink, Source,
};
use bun_threading::Guarded;
use core::ffi::{CStr, c_void};
use core::ops::Range;
use core::sync::atomic::{AtomicU32, Ordering::Relaxed};
use std::sync::{Arc, Weak};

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

impl<S: core::ops::Deref<Target: System> + Send + Sync> Host for HostOf<S> {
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
        #[cfg(unix)]
        let _kept = crate::loader::ErrorKept::begin();
        self.0.link_with(library, directories)
    }
}

struct Occupied {
    #[cfg_attr(not(target_os = "linux"), expect(dead_code))]
    known: Known,
    region: Guarded<Region>,
}

struct Shared(Arc<Occupied>);

impl Memory for Shared {
    fn base(&self) -> u64 {
        self.0.region.lock().base()
    }
    fn provide(&mut self, part: Range<u32>) -> bool {
        let mut region = self.0.region.lock();
        let is_done = region.provide(part.clone());
        #[cfg(target_os = "linux")]
        for (i, area) in [&EXECUTABLE[1]]
            .into_iter()
            .chain(&bun_cc::VARIABLES)
            .enumerate()
        {
            if is_done && area.contains(&(part.start as usize)) {
                let base = region.base() as usize;
                (self.0.known).note_use(i, base + area.start..base + part.end as usize);
            }
        }
        is_done
    }
    #[cfg(target_os = "linux")]
    fn let_gaps_be_read(&mut self, part: Range<u32>) {
        self.0.region.lock().let_gaps_be_read(part);
    }
    fn read(&self, at: u32, into: &mut [u8]) {
        self.0.region.lock().read(at, into);
    }
    fn write(&mut self, at: u32, bytes: &[u8]) {
        self.0.region.lock().write(at, bytes);
    }
    fn store(&mut self, at: u32, word: u64) {
        self.0.region.lock().store(at, word);
    }
    fn add_functions(&mut self, functions: &[u32]) -> bool {
        self.0.region.lock().add_functions(functions)
    }
    fn share(&self) -> Box<dyn Memory> {
        Box::new(Shared(Arc::clone(&self.0)))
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
    itself: Weak<Context>,
    optimizes_meanwhile: bool,
    /// The process in which a thread is at work, or zero.
    at_work_in: AtomicU32,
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

    fn enter_from_aside<R>(
        &self,
        work: impl FnOnce(&mut Compiler, usize) -> Result<R, Diagnostic>,
    ) -> R {
        let result = enter_from_aside(|stack_limit| self.with_compiler(|it| work(it, stack_limit)));
        result.unwrap_or_else(|error| self.system.fail(&error))
    }

    /// False if the caller has to do it.
    fn set_to_work(&self) -> bool {
        if !works_aside() {
            return false;
        }
        let Some(this_process) = this_process() else {
            return true;
        };
        if self.at_work_in.swap(this_process, Relaxed) == this_process {
            return true;
        }
        let itself = Weak::clone(&self.itself);
        let step = move || itself.upgrade().is_some_and(|it| it.work());
        let has_started = work_aside(Box::new(step));
        self.at_work_in
            .store(has_started as u32 * this_process, Relaxed);
        has_started
    }

    /// False if there is no more to do.
    fn work(&self) -> bool {
        if let Some(mut work) = self.enter_from_aside(Compiler::take_work) {
            work.run();
            self.enter_from_aside(|it, stack_limit| it.hand_in(work, stack_limit));
        }
        self.enter_from_aside(|it, _| {
            if !it.has_work() {
                self.at_work_in.store(0, Relaxed);
            }
            Ok(it.has_work())
        })
    }
}

extern "C" fn compile_for_first_call(context: &Context, function: u32) -> u64 {
    context.enter(|compiler, stack_limit| compiler.first_call(function, stack_limit))
}

extern "C" fn compile_what_is_hot(context: &Context, saved: &mut cpu::Saved) -> u64 {
    let mut at = saved.interrupted();
    let result = enter_unless_occupied(|stack_limit| {
        context.with_compiler(|it| {
            #[cfg(unix)]
            if !ahead::may_allocate() {
                it.count_again(&at);
                return Ok(0);
            }
            let code = it.counter_ran_out(&mut at);
            if !it.has_work() || (context.optimizes_meanwhile && context.set_to_work()) {
                return Ok(code);
            }
            while it.has_work() {
                if let Some(mut work) = it.take_work(stack_limit)? {
                    work.run();
                    it.hand_in(work, stack_limit)?;
                }
            }
            Ok(it.counter_ran_out(&mut at))
        })
    });
    result.unwrap_or_else(|error| context.system.fail(&error))
}

/// Compiles what could not wait for the compiler. A signal may find a thread with a lock for which the one waits that is in there.
#[cfg(unix)]
pub(crate) mod ahead {
    use super::*;
    use crate::stack::enter_if_that_is_safe;
    use core::sync::atomic::{AtomicBool, AtomicUsize};

    type Failure = Option<(Arc<Context>, Diagnostic)>;

    /// For those who are in the compiler.
    static PROGRAMS: Guarded<Vec<Weak<Context>>> = Guarded::new(Vec::new());
    static HAS_PROGRAMS: AtomicBool = AtomicBool::new(false);
    static NEEDS_ALL: AtomicBool = AtomicBool::new(false);
    static HAS_THREADS: AtomicBool = AtomicBool::new(true);
    static HANDLERS_SEEN_TO: [AtomicUsize; 64] = [const { AtomicUsize::new(0) }; 64];

    pub fn note_that_there_is_one_thread() {
        HAS_THREADS.store(false, Relaxed);
    }

    pub(super) fn note(program: &Arc<Context>) {
        let mut all = PROGRAMS.lock();
        all.retain(|it| it.strong_count() != 0);
        all.push(Arc::downgrade(program));
        HAS_PROGRAMS.store(true, Relaxed);
        HANDLERS_SEEN_TO.iter().for_each(|it| it.store(0, Relaxed));
    }

    fn compile(handler: Option<usize>, stack_limit: usize) -> Failure {
        let mut all = PROGRAMS.lock();
        let each = |step: &dyn Fn(&mut Compiler) -> Result<(), Diagnostic>| {
            let mut living = all.iter().filter_map(Weak::upgrade);
            living.find_map(|it| it.with_compiler(step).err().map(|error| (it, error)))
        };
        let failure = handler.and_then(|at| {
            each(&|it| {
                NEEDS_ALL.fetch_or(!it.expect_handler(at, stack_limit)?, Relaxed);
                Ok(())
            })
        });
        if failure.is_some() || !NEEDS_ALL.load(Relaxed) || !HAS_THREADS.load(Relaxed) {
            return failure;
        }
        let failure = each(&|it| it.compile_what_is_left(stack_limit));
        all.clear();
        HAS_PROGRAMS.store(false, Relaxed);
        failure
    }

    fn enter_for(handler: Option<usize>) {
        if !HAS_PROGRAMS.load(Relaxed) {
            return;
        }
        match enter_if_that_is_safe(&|stack_limit| compile(handler, stack_limit)) {
            Some(Some((program, error))) => program.system.fail(&error),
            Some(None) => {}
            None => NEEDS_ALL.store(true, Relaxed),
        }
    }

    pub(crate) fn of_handler(handler: usize) {
        let place = &HANDLERS_SEEN_TO[handler / 16 % HANDLERS_SEEN_TO.len()];
        if place.load(Relaxed) != handler {
            enter_for(Some(handler));
            place.store(handler, Relaxed);
        }
    }

    pub(crate) fn of_thread() {
        HAS_THREADS.store(true, Relaxed);
        if NEEDS_ALL.load(Relaxed) {
            enter_for(None);
        }
    }

    #[cfg(target_os = "linux")]
    pub(crate) fn of_copy() {
        if HAS_THREADS.load(Relaxed) {
            NEEDS_ALL.store(true, Relaxed);
            enter_for(None);
        }
    }

    /// Not in a copy of the process in which locks have stayed with threads that it does not have.
    pub(super) fn may_allocate() -> bool {
        !HAS_THREADS.load(Relaxed) || this_process().is_some()
    }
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

#[cfg(all(target_os = "linux", target_env = "gnu"))]
impl Drop for Program {
    fn drop(&mut self) {
        crate::known::forks::forget(self.base);
    }
}

impl Program {
    pub fn compile(
        system: Arc<dyn System>,
        mut options: Options,
        purpose: Purpose,
        sources: &[Source<'_>],
    ) -> Result<Program, Diagnostic> {
        match Program::compile_once(Arc::clone(&system), options.clone(), purpose, sources) {
            Err(error) if options.change_after(&error) => {
                Program::compile(system, options, purpose, sources)
            }
            result => result,
        }
    }

    fn compile_once(
        system: Arc<dyn System>,
        options: Options,
        purpose: Purpose,
        sources: &[Source<'_>],
    ) -> Result<Program, Diagnostic> {
        let host = Box::new(HostOf(Arc::clone(&system)));
        let has_spare_core = std::thread::available_parallelism().is_ok_and(|it| it.get() > 1);
        let optimizes_meanwhile = has_spare_core && !options.waits_for_optimizer;
        let context = Arc::new_cyclic(|itself| Context {
            compile_for_first_call,
            compile_what_is_hot,
            system,
            compiler: Guarded::init(None),
            itself: Weak::clone(itself),
            optimizes_meanwhile,
            at_work_in: AtomicU32::new(0),
        });
        let (mut machine, mut base) = (None, 0);
        if let Purpose::Run = purpose {
            let memory = Region::for_program_that_grows().ok_or_else(no_address_space)?;
            base = memory.base() as usize;
            let itself = Arc::downgrade(&context);
            let find_function = move |address, found: Found<'_>| {
                if let Some(context) = itself.upgrade() {
                    context.with_compiler(|it| it.function_at(address).map(|it| found(it.0, it.1)));
                }
            };
            let code = base + EXECUTABLE[1].start..base + EXECUTABLE[1].end;
            let occupied = Occupied {
                known: Known::new(base, code, Box::new(find_function)),
                region: Guarded::init(memory),
            };
            machine = Some(Machine {
                memory: Box::new(Shared(Arc::new(occupied))),
                first_call: cpu::address_for_first_calls(),
                counter_ran_out: cpu::counter_ran_out as *const () as u64,
                context: Arc::as_ptr(&context) as u64,
                optimizes_meanwhile,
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
            *context.compiler.lock() = Some(compiler);
            #[cfg(unix)]
            if runs {
                ahead::note(&context);
            }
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

    /// For what Bun has written, so that a crash in it is one of Bun.
    pub fn from_relocatable(
        system: &dyn System,
        bytes: &[u8],
        directory: &[u8],
    ) -> Result<Bound, Diagnostic> {
        let segments = Segments::of_relocatable(bytes)?;
        Ok(Bound {
            interface: Bound::bind(system, &segments, 0, directory)?,
            _own: Some(segments),
        })
    }

    /// Libraries are looked for in `directory` first.
    pub fn from_copy(
        system: &dyn System,
        segments: Segments,
        directory: &[u8],
    ) -> Result<Bound, Diagnostic> {
        Ok(Bound {
            interface: Bound::bind(system, &segments, 0, directory)?,
            _own: Some(segments.known()),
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
