//! The optimizing code generator, which is a part of JavaScriptCore.
use bun_cc::{
    Bound, Code, FnIr, Function, Link, Manner, Node, Reference, Save, Scope, Stmt, Var,
    hash_of_declarations,
};
use bun_threading::{Condvar, Guarded};
use core::ffi::c_void;
use core::slice::from_raw_parts;
use core::sync::atomic::{AtomicI32, AtomicPtr, AtomicUsize, Ordering::Relaxed};

/// `JSC::AOT::C::Output`
#[repr(C)]
struct Output {
    code: *const u8,
    references: *const Reference,
    offsets_of_labels: *const u32,
    saves: *const Save,
    size: u32,
    alignment: u32,
    nreferences: u32,
    nsaves: u32,
    end_of_frame_setup: u32,
}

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
    nlabels: u32,
    frame_that_is_left: u32,
    symbol_of_memcpy: u32,
    symbol_of_memset: u32,
    features: u32,
    follows_windows: bool,
    validates: bool,
    context: *mut c_void,
    encode: unsafe extern "C" fn(
        *mut c_void,
        u32,
        *const Bound,
        u32,
        *const Manner,
        *mut u32,
        *mut u32,
    ) -> *const u8,
    take: unsafe extern "C" fn(*mut c_void, *const Output),
}

type Compile = unsafe extern "C" fn(*const c_void);

#[derive(Copy, Clone)]
pub struct Backend(Compile);

enum Mail {
    Empty,
    /// The address of a `Work`.
    Work(usize),
    Done,
}

/// WTF wants to find a thread on the stack that the system has given it, which C code does not promise.
struct Thread {
    mail: Guarded<Mail>,
    has_work: Condvar,
    is_done: Condvar,
}

/// A child of `vfork`, `_Fork` or `clone`, of which `pthread_atfork` does not tell, neither has the thread nor can start it.
static PROCESS: AtomicI32 = AtomicI32::new(0);

const BYTES_OF_STACK: usize = 64 << 20;

static THREAD: AtomicPtr<Thread> = AtomicPtr::new(core::ptr::null_mut());

pub(crate) fn start_in_this_process() {
    THREAD.store(core::ptr::null_mut(), Relaxed);
    PROCESS.store(std::process::id() as i32, Relaxed);
}

/// What the threads share.
struct Work<'a> {
    compile: Compile,
    /// The largest come first.
    order: Vec<usize>,
    next: AtomicUsize,
    functions: &'a [Function<'a>],
    patterns: usize,
    link: Guarded<&'a mut Link>,
    results: Guarded<Vec<Option<Code>>>,
}

struct Context<'a, 'b> {
    work: &'a Work<'b>,
    index: usize,
    instructions: Vec<u8>,
}

unsafe extern "C" fn encode(
    context: *mut c_void,
    pattern: u32,
    bound: *const Bound,
    count: u32,
    manner: *const Manner,
    size: *mut u32,
    distance_at: *mut u32,
) -> *const u8 {
    // SAFETY: the back end passes on `Input::context`, and the addresses of local variables, of which `bound` has `count` elements.
    unsafe {
        let context = &mut *context.cast::<Context<'_, '_>>();
        let mut link = context.work.link.lock();
        let Ok((bytes, at)) = link.encode(pattern, from_raw_parts(bound, count as usize), *manner)
        else {
            return core::ptr::null();
        };
        (*size, *distance_at) = (bytes.len() as u32, at);
        context.instructions.clear();
        context.instructions.extend_from_slice(bytes);
        context.instructions.as_ptr()
    }
}

/// # Safety
/// `first` is null, or there are `count` elements.
unsafe fn copy_of<T: Copy>(first: *const T, count: usize) -> Vec<T> {
    if first.is_null() {
        return Vec::new();
    }
    // SAFETY: as the caller promises.
    unsafe { from_raw_parts(first, count) }.to_vec()
}

unsafe extern "C" fn take(context: *mut c_void, output: *const Output) {
    // SAFETY: the back end passes on `Input::context`, and tells how much there is of each.
    unsafe {
        let (&mut Context { work, index, .. }, output) = (&mut *context.cast(), &*output);
        let code = Code {
            bytes: copy_of(output.code, output.size as usize),
            alignment: output.alignment,
            references: copy_of(output.references, output.nreferences as usize),
            offsets_of_labels: copy_of(
                output.offsets_of_labels,
                work.functions[index].labels.len(),
            ),
            saves: copy_of(output.saves, output.nsaves as usize),
            end_of_frame_setup: output.end_of_frame_setup,
        };
        work.results.lock()[index] = Some(code);
    }
}

impl Work<'_> {
    fn take_part(&self) {
        while let Some(&index) = self.order.get(self.next.fetch_add(1, Relaxed)) {
            let function = &self.functions[index];
            let mut context = Context {
                work: self,
                index,
                instructions: Vec::new(),
            };
            let input = Input {
                nodes: function.nodes.as_ptr(),
                stmts: function.stmts.as_ptr(),
                vars: function.vars.as_ptr(),
                scopes: function.scopes.as_ptr(),
                extra: function.extra.as_ptr(),
                alias: function.alias.as_ptr(),
                patterns: self.patterns as *const u32,
                f: function.header,
                labels: function.labels.as_ptr(),
                nlabels: function.labels.len() as u32,
                frame_that_is_left: function.frame_that_is_left,
                symbol_of_memcpy: function.symbol_of_memcpy,
                symbol_of_memset: function.symbol_of_memset,
                features: function.features,
                follows_windows: function.follows_windows,
                validates: cfg!(debug_assertions),
                context: (&raw mut context).cast(),
                encode,
                take,
            };
            // SAFETY: all that it points to outlives the call, and `encode` leaves the patterns as they are.
            unsafe { (self.compile)((&raw const input).cast()) };
        }
    }

    fn get_done(&self) {
        if self.order.len() == 1 {
            return self.take_part();
        }
        let cores = std::thread::available_parallelism().map_or(1, usize::from);
        std::thread::scope(|scope| {
            for _ in 1..cores.min(self.order.len()) {
                // Those that do start do it all.
                let _ = new_thread().spawn_scoped(scope, || self.take_part());
            }
            self.take_part();
        });
    }
}

fn new_thread() -> std::thread::Builder {
    (std::thread::Builder::new().name("C compiler".into())).stack_size(BYTES_OF_STACK)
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
            let work = self.receive(&self.has_work, |mail| match *mail {
                Mail::Work(work) => Some(work),
                _ => None,
            });
            // SAFETY: the sender waits, and keeps it alive.
            unsafe { &*(work as *const Work<'_>) }.get_done();
            self.send(Mail::Done, &self.is_done);
        }
    }

    /// Takes the signal mask and the rounding mode of the thread that is in the compiler.
    fn start() -> Option<&'static Thread> {
        let thread: &'static Thread = Box::leak(Box::new(Thread {
            mail: Guarded::init(Mail::Empty),
            has_work: Condvar::new(),
            is_done: Condvar::new(),
        }));
        new_thread().spawn(|| thread.run()).ok()?;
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
        let sizes = [size_of::<Output>(), size_of::<Input>()];
        (hash == hash_of_declarations(sizes)).then_some(Backend(compile))
    }
}

impl bun_cc::Backend for Backend {
    fn compile(&mut self, functions: &[Function<'_>], link: &mut Link) -> Vec<Option<Code>> {
        let refused = functions.iter().map(|_| None).collect();
        if PROCESS.load(Relaxed) != std::process::id() as i32 {
            return refused;
        }
        // SAFETY: null, or leaked by `start`.
        let running = unsafe { THREAD.load(Relaxed).as_ref() };
        let Some(thread) = running.or_else(Thread::start) else {
            return refused;
        };
        let mut order: Vec<usize> = (0..functions.len()).collect();
        order.sort_unstable_by_key(|&i| core::cmp::Reverse(functions[i].nodes.len()));
        let work = Work {
            compile: self.0,
            order,
            next: AtomicUsize::new(0),
            functions,
            patterns: link.patterns().as_ptr().expose_provenance(),
            link: Guarded::init(link),
            results: Guarded::init(refused),
        };
        let mail = Mail::Work((&raw const work).expose_provenance());
        thread.send(mail, &thread.has_work);
        thread.receive(&thread.is_done, |mail| {
            matches!(mail, Mail::Done).then_some(())
        });
        core::mem::take(&mut *work.results.lock())
    }
}
