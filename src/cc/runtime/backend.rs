//! The optimizing code generator, which is a part of JavaScriptCore.
#![allow(
    clippy::disallowed_types,
    reason = "bun_threading would bring Bun's C++ into bun-cc"
)]
use crate::os::now_ms;
use bun_cc::{FnIr, Function, Link, Node, Scope, Stmt, Var, hash_of_declarations};
use core::ffi::{CStr, c_char, c_void};
use core::sync::atomic::{AtomicI32, AtomicPtr, AtomicU64, Ordering::Relaxed};
use std::sync::{Condvar, Mutex, PoisonError};

/// `JSC::AOT::C::Input`
#[repr(C)]
struct Input {
    nodes: *const Node,
    stmts: *const Stmt,
    vars: *const Var,
    scopes: *const Scope,
    extra: *const u32,
    alias: *const u32,
    f: FnIr,
    labels: *const u32,
    addresses_of_labels: *mut u64,
    nlabels: u32,
    frame_that_is_left: u32,
    address_of: unsafe extern "C" fn(u32) -> u64,
    callee_of: unsafe extern "C" fn(u32, *mut bool) -> u64,
    symbol_named: unsafe extern "C" fn(*const c_char) -> u32,
    allocate_code: unsafe extern "C" fn(u32) -> *mut u8,
    validates: bool,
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
static PROCESS: AtomicI32 = AtomicI32::new(0);

const BYTES_OF_STACK: usize = 64 << 20;

static THREAD: AtomicPtr<Thread> = AtomicPtr::new(core::ptr::null_mut());
static LINK: AtomicPtr<Link> = AtomicPtr::new(core::ptr::null_mut());
static MS_SPENT: AtomicU64 = AtomicU64::new(0);

pub(crate) fn start_in_this_process() {
    THREAD.store(core::ptr::null_mut(), Relaxed);
    PROCESS.store(std::process::id() as i32, Relaxed);
}

pub(crate) fn ms_spent() -> f64 {
    f64::from_bits(MS_SPENT.load(Relaxed))
}

/// # Safety
/// `compile` waits for the caller, which has no other reference.
unsafe fn link<'a>() -> &'a mut Link {
    // SAFETY: `compile` has stored the reference that it does not use meanwhile.
    unsafe { &mut *LINK.load(Relaxed) }
}

unsafe extern "C" fn address_of(symbol: u32) -> u64 {
    // SAFETY: only the back end calls this.
    unsafe { link() }.final_address(symbol)
}

unsafe extern "C" fn callee_of(symbol: u32, is_final: *mut bool) -> u64 {
    let address;
    // SAFETY: as above, and it passes the address of a local variable.
    unsafe { (address, *is_final) = link().callee_of(symbol) };
    address
}

unsafe extern "C" fn symbol_named(name: *const c_char) -> u32 {
    // SAFETY: as above, and it passes a string literal.
    unsafe { link().global(CStr::from_ptr(name).to_bytes(), true) }
}

unsafe extern "C" fn allocate_code(size: u32) -> *mut u8 {
    // SAFETY: as above.
    match unsafe { link() }.room_for_code(size) {
        Some(address) => address as *mut u8,
        // The compiler is going to report the error.
        None => vec![0; size as usize].leak().as_mut_ptr(),
    }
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
            .ok()?;
        THREAD.store(core::ptr::from_ref(thread).cast_mut(), Relaxed);
        Some(thread)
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
}

impl bun_cc::Backend for Backend {
    fn compile(&mut self, function: Function<'_>, link: &mut Link) -> u64 {
        if PROCESS.load(Relaxed) != std::process::id() as i32 {
            return 0;
        }
        // SAFETY: null, or leaked by `start`.
        let running = unsafe { THREAD.load(Relaxed).as_ref() };
        let Some(thread) = running.or_else(Thread::start) else {
            return 0;
        };
        let input = Input {
            nodes: function.nodes.as_ptr(),
            stmts: function.stmts.as_ptr(),
            vars: function.vars.as_ptr(),
            scopes: function.scopes.as_ptr(),
            extra: function.extra.as_ptr(),
            alias: function.alias.as_ptr(),
            f: function.header,
            labels: function.labels.as_ptr(),
            nlabels: function.labels.len() as u32,
            addresses_of_labels: function.addresses_of_labels.as_mut_ptr(),
            frame_that_is_left: function.frame_that_is_left,
            address_of,
            callee_of,
            symbol_named,
            allocate_code,
            validates: function.validates,
        };
        LINK.store(link, Relaxed);
        let start = now_ms();
        thread.send(Mail::Input(self.0, (&raw const input).expose_provenance()));
        let code = thread.receive(|mail| {
            if let Mail::Code(code) = *mail {
                Some(code)
            } else {
                None
            }
        });
        MS_SPENT.store((ms_spent() + now_ms() - start).to_bits(), Relaxed);
        code
    }
}
