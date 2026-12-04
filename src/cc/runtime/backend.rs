//! The optimizing code generator, which is a part of JavaScriptCore.
use crate::os::let_this_thread_write_code;
use bun_cc::{Bound, FnIr, Function, Link, Manner, Node, Scope, Stmt, Var, hash_of_declarations};
use bun_threading::{Condvar, Guarded};
use core::ffi::{CStr, c_char, c_void};
use core::sync::atomic::{AtomicI32, AtomicPtr, Ordering::Relaxed};

/// `JSC::AOT::C::Input`
#[repr(C)]
struct Input {
    nodes: *const Node,
    stmts: *const Stmt,
    vars: *const Var,
    scopes: *const Scope,
    extra: *const u32,
    alias: *const u32,
    patterns: *const u32,
    f: FnIr,
    labels: *const u32,
    addresses_of_labels: *mut u64,
    nlabels: u32,
    frame_that_is_left: u32,
    address_of: unsafe extern "C" fn(u32) -> u64,
    callee_of: unsafe extern "C" fn(u32, *mut bool) -> u64,
    symbol_named: unsafe extern "C" fn(*const c_char) -> u32,
    allocate_code: unsafe extern "C" fn(u32) -> *mut u8,
    encode: unsafe extern "C" fn(
        u32,
        *const Bound,
        u32,
        *const Manner,
        *mut u32,
        *mut u32,
    ) -> *const u8,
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
    mail: Guarded<Mail>,
    has_input: Condvar,
    has_code: Condvar,
}

/// A child of `vfork`, `_Fork` or `clone`, of which `pthread_atfork` does not tell, neither has the thread nor can start it.
static PROCESS: AtomicI32 = AtomicI32::new(0);

const BYTES_OF_STACK: usize = 64 << 20;

static THREAD: AtomicPtr<Thread> = AtomicPtr::new(core::ptr::null_mut());
static LINK: AtomicPtr<Link> = AtomicPtr::new(core::ptr::null_mut());

pub(crate) fn start_in_this_process() {
    THREAD.store(core::ptr::null_mut(), Relaxed);
    PROCESS.store(std::process::id() as i32, Relaxed);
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
    let_this_thread_write_code(true);
    // SAFETY: as above.
    unsafe { link() }.room_for_code(size).unwrap_or(0) as *mut u8
}

unsafe extern "C" fn encode(
    pattern: u32,
    bound: *const Bound,
    count: u32,
    manner: *const Manner,
    size: *mut u32,
    distance_at: *mut u32,
) -> *const u8 {
    // SAFETY: as above, and it passes the addresses of local variables, of which `bound` has `count` elements.
    unsafe {
        let bound = core::slice::from_raw_parts(bound, count as usize);
        let Ok((bytes, at)) = link().encode(pattern, bound, *manner) else {
            return core::ptr::null();
        };
        (*size, *distance_at) = (bytes.len() as u32, at);
        bytes.as_ptr()
    }
}

impl Thread {
    fn send(&self, mail: Mail, has_mail: &Condvar) {
        *self.mail.lock() = mail;
        has_mail.notify_one();
    }

    fn receive<T>(&self, has_mail: &Condvar, open: impl Fn(&Mail) -> Option<T>) -> T {
        let mut mail = self.mail.lock();
        loop {
            if let Some(contents) = open(&mail) {
                *mail = Mail::Empty;
                return contents;
            }
            has_mail.wait_guarded(&mut mail);
        }
    }

    fn run(&self) {
        loop {
            let (compile, input) = self.receive(&self.has_input, |mail| {
                if let Mail::Input(compile, input) = *mail {
                    Some((compile, input))
                } else {
                    None
                }
            });
            // SAFETY: the sender waits, holds the compiler's lock for this thread and keeps `input` alive.
            let code = unsafe { compile(input as *const c_void) };
            self.send(Mail::Code(code as u64), &self.has_code);
        }
    }

    /// Takes the signal mask and the rounding mode of the thread that is in the compiler.
    fn start() -> Option<&'static Thread> {
        let thread: &'static Thread = Box::leak(Box::new(Thread {
            mail: Guarded::init(Mail::Empty),
            has_input: Condvar::new(),
            has_code: Condvar::new(),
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
            patterns: link.patterns().as_ptr(),
            f: function.header,
            labels: function.labels.as_ptr(),
            nlabels: function.labels.len() as u32,
            addresses_of_labels: function.addresses_of_labels.as_mut_ptr(),
            frame_that_is_left: function.frame_that_is_left,
            address_of,
            callee_of,
            symbol_named,
            allocate_code,
            encode,
            validates: cfg!(debug_assertions),
        };
        LINK.store(link, Relaxed);
        let mail = Mail::Input(self.0, (&raw const input).expose_provenance());
        thread.send(mail, &thread.has_input);
        thread.receive(&thread.has_code, |mail| {
            if let Mail::Code(code) = *mail {
                Some(code)
            } else {
                None
            }
        })
    }
}
