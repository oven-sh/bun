//! The optimizing code generator, which is a part of JavaScriptCore.
#![allow(
    clippy::disallowed_types,
    reason = "bun_threading would bring Bun's C++ into bun-cc"
)]
use crate::ir::{FnIr, Node, Scope, Stmt, Var, hash_of_declarations};
use core::ffi::{c_char, c_void};
use std::sync::{Condvar, Mutex, PoisonError};

/// `JSC::AOT::C::Input`
#[repr(C)]
pub(crate) struct Input {
    pub(crate) nodes: *const Node,
    pub(crate) stmts: *const Stmt,
    pub(crate) vars: *const Var,
    pub(crate) scopes: *const Scope,
    pub(crate) extra: *const u32,
    pub(crate) alias: *const u32,
    pub(crate) f: FnIr,
    pub(crate) labels: *const u32,
    pub(crate) addresses_of_labels: *mut u64,
    pub(crate) nlabels: u32,
    pub(crate) frame_that_is_left: u32,
    pub(crate) address_of: extern "C" fn(u32) -> u64,
    pub(crate) callee_of: unsafe extern "C" fn(u32, *mut bool) -> u64,
    pub(crate) symbol_named: unsafe extern "C" fn(*const c_char) -> u32,
    pub(crate) allocate_code: extern "C" fn(u32) -> *mut u8,
    pub(crate) validates: bool,
}

type Compile = unsafe extern "C" fn(*const c_void) -> *mut c_void;

#[derive(Copy, Clone)]
pub struct Backend(Compile);

enum Mail {
    Empty,
    Input(Compile, usize),
    Code(u64),
}

/// WTF wants to find a thread on the stack that the system has given it, which C code does not promise.
struct Thread {
    mail: Mutex<Mail>,
    has_changed: Condvar,
}

/// A child of `vfork`, `_Fork` or `clone`, of which `pthread_atfork` does not tell, neither has the thread nor can start it.
static mut PROCESS: libc::pid_t = 0;

const BYTES_OF_STACK: usize = 64 << 20;

/// Belongs to the holder of the compiler's lock.
static mut THREAD: Option<&'static Thread> = None;

thread_local! { static IS_THREAD_OF_BACKEND: core::cell::Cell<bool> = const { core::cell::Cell::new(false) }; }

pub(crate) fn is_current_thread() -> bool {
    IS_THREAD_OF_BACKEND.get()
}

/// # Safety
/// The compiler's lock is held.
pub(crate) unsafe fn start_in_this_process() {
    // SAFETY: as the caller promises.
    unsafe { (THREAD, PROCESS) = (None, libc::getpid()) };
}

impl Thread {
    fn send(&self, mail: Mail) {
        *self.mail.lock().unwrap_or_else(PoisonError::into_inner) = mail;
        self.has_changed.notify_one();
    }

    fn receive<T>(&self, open: impl Fn(&Mail) -> Option<T>) -> T {
        let mut mail = self.mail.lock().unwrap_or_else(PoisonError::into_inner);
        loop {
            if let Some(contents) = open(&mail) {
                *mail = Mail::Empty;
                return contents;
            }
            mail = self
                .has_changed
                .wait(mail)
                .unwrap_or_else(PoisonError::into_inner);
        }
    }

    fn run(&self) {
        IS_THREAD_OF_BACKEND.set(true);
        loop {
            let (compile, input) = self.receive(|mail| {
                if let Mail::Input(compile, input) = *mail {
                    Some((compile, input))
                } else {
                    None
                }
            });
            // SAFETY: the sender waits, holds the compiler's lock for this thread and keeps `input` alive.
            self.send(Mail::Code(unsafe { compile(input as *const c_void) } as u64));
        }
    }

    /// Takes the signal mask and the rounding mode of the thread that is in the compiler.
    fn start() -> Option<&'static Thread> {
        let thread: &'static Thread = Box::leak(Box::new(Thread {
            mail: Mutex::new(Mail::Empty),
            has_changed: Condvar::new(),
        }));
        std::thread::Builder::new()
            .name("C compiler".into())
            .stack_size(BYTES_OF_STACK)
            .spawn(|| thread.run())
            .ok()
            .map(|_| thread)
    }
}

impl Backend {
    /// None if it reads another form of the IR.
    ///
    /// # Safety
    /// These are `compile` and the result of `hashOfDeclarations` of `JSC::AOT::C`.
    pub unsafe fn new(compile: Compile, hash: u32) -> Option<Backend> {
        (hash == hash_of_declarations(size_of::<Input>())).then_some(Backend(compile))
    }

    /// Zero if it refuses.
    pub(crate) fn compile(self, input: &Input) -> u64 {
        // SAFETY: only what `enter` calls gets here.
        let thread = unsafe {
            if PROCESS != libc::getpid() {
                return 0;
            }
            THREAD = THREAD.or_else(Thread::start);
            THREAD
        };
        let Some(thread) = thread else { return 0 };
        thread.send(Mail::Input(self.0, core::ptr::from_ref(input) as usize));
        thread.receive(|mail| {
            if let Mail::Code(code) = *mail {
                Some(code)
            } else {
                None
            }
        })
    }
}
