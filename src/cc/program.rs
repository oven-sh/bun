use crate::backend::{self, Backend};
use crate::ir::Ir;
use crate::lex::{self, BOL, EOF, Tok, add_text};
use crate::link::{self, AREAS, CODE, G_DEFINED, Link, STUBS};
use crate::os::{Region, Undisturbed, now_ms};
use crate::pp::{File, OWN_HEADERS};
use crate::runtime::{self, DefaultRounding};
use crate::types::*;
use crate::unit::Tu;
use crate::util::{UVec, lossy};
use crate::{inline, stmt, tier, x64};
use core::ffi::{CStr, c_void};

/// Where the text of a file goes.
pub trait Sink {
    /// Room for `bytes` more, or none if the program is too large.
    fn room(&mut self, bytes: usize) -> Option<&mut [u8]>;
    /// The first `bytes` of what `room` has returned belong to the file, and the others have not been written.
    fn advance(&mut self, bytes: usize);

    fn append(&mut self, text: &[u8]) -> bool {
        let Some(room) = self.room(text.len()) else {
            return false;
        };
        room.copy_from_slice(text);
        self.advance(text.len());
        true
    }
}

#[derive(Default)]
struct Copied {
    text: Vec<u8>,
    len: usize,
}

impl Sink for Copied {
    fn room(&mut self, bytes: usize) -> Option<&mut [u8]> {
        self.text.resize(self.len + bytes, 0);
        Some(&mut self.text[self.len..])
    }
    fn advance(&mut self, bytes: usize) {
        self.len += bytes;
    }
}

/// Called from any thread, by one at a time.
pub trait Host: Send + Sync {
    /// False if there is no such file.
    fn read_file(&self, path: &[u8], into: &mut dyn Sink) -> bool;
    /// Null if there is no such symbol.
    fn symbol(&self, name: &CStr) -> *const c_void;
    /// An error in a function that is compiled at its first call, where no caller can be told.
    fn fail(&self, error: &Diagnostic) -> !;
}

#[derive(Debug, Clone, Default)]
pub struct Diagnostic {
    pub message: String,
    /// Empty for an error that belongs to no place.
    pub path: Vec<u8>,
    pub line: u32,
    pub column: u32,
    pub line_text: Vec<u8>,
}

#[derive(Copy, Clone, PartialEq, Eq)]
pub enum Mode {
    /// Compiles everything before it returns, and again what becomes hot.
    Run,
    /// Compiles a function at its first call, and again if it becomes hot.
    RunLazily,
    /// `Run` up to `Tuning::most_bytes_compiled_at_once`, `RunLazily` above.
    RunBySize,
    /// For `Program::into_image`.
    Image,
    CheckSyntax,
    Preprocess,
}

#[derive(Copy, Clone)]
pub struct Tuning {
    pub most_bytes_compiled_at_once: u32,
    /// The largest function that is inlined, in nodes and statements.
    pub inline: u32,
    /// The same for `__attribute__((always_inline))`.
    pub inline_always: u32,
    pub inline_when_optimizing: u32,
    pub inline_always_when_optimizing: u32,
    /// Times the size of a function: the counter starts there. Zero for no counters.
    pub threshold: u32,
    /// What a call takes from the counter. A turn of a loop takes one.
    pub call_cost: i32,
    pub enters_loops: bool,
    /// Does not wait for functions to become hot.
    pub optimizes_at_once: bool,
    pub splits_aggregates: bool,
    pub allocates_registers: bool,
    /// Keeps the tokens of a skipped body instead of pairing up braces in the text.
    pub captures_bodies: bool,
    pub validates: bool,
}

impl Tuning {
    pub fn for_mode(mode: Mode) -> Tuning {
        let is_image = mode == Mode::Image;
        Tuning {
            most_bytes_compiled_at_once: 1 << 20,
            inline: if is_image { 40 } else { 0 },
            inline_always: if is_image { 400 } else { 0 },
            inline_when_optimizing: 150,
            inline_always_when_optimizing: 100_000,
            threshold: if is_image { 0 } else { 200 },
            call_cost: 15,
            enters_loops: true,
            optimizes_at_once: false,
            splits_aggregates: true,
            allocates_registers: true,
            captures_bodies: false,
            validates: cfg!(debug_assertions),
        }
    }
}

pub struct Options {
    pub mode: Mode,
    pub tuning: Tuning,
    pub backend: Option<Backend>,
    pub include_dirs: Vec<Vec<u8>>,
    /// Searched after the compiler's own headers.
    pub system_include_dirs: Vec<Vec<u8>>,
    /// Read ahead of every file: what `-D` and `-U` stand for.
    pub prelude: Vec<u8>,
    pub gnu89_inline: bool,
    pub no_builtin: bool,
    pub no_math_errno: bool,
}

impl Options {
    pub fn new(mode: Mode) -> Options {
        Options {
            mode,
            tuning: Tuning::for_mode(mode),
            backend: None,
            include_dirs: Vec::new(),
            system_include_dirs: Vec::new(),
            prelude: Vec::new(),
            gnu89_inline: false,
            no_builtin: false,
            no_math_errno: false,
        }
    }
}

#[derive(Copy, Clone, PartialEq, Eq, Debug)]
#[repr(u8)]
pub enum ValueType {
    Void,
    Bool,
    I8,
    U8,
    I16,
    U16,
    I32,
    U32,
    I64,
    U64,
    F32,
    F64,
    Pointer,
    /// `const char *`
    String,
    /// A structure, a union, `long double` or `__int128`.
    Other,
}

#[derive(Clone, Debug)]
pub struct Signature {
    pub result: ValueType,
    pub parameters: Vec<ValueType>,
    pub is_variadic: bool,
}

/// A function with external linkage that the program defines.
#[derive(Clone, Debug)]
pub struct Export {
    pub name: Vec<u8>,
    pub address: usize,
    pub signature: Signature,
}

#[derive(Default, Clone, Copy)]
pub struct Statistics {
    pub bytes_read: u64,
    pub functions_compiled: u32,
    pub bytes_of_code: u32,
    pub optimized: u32,
    pub entered_in_loop: u32,
    pub refused_by_backend: u32,
    pub ms_after_start: f64,
    pub ms_in_backend: f64,
}

const BYTES_OF_TEXT: usize = 1 << 30;
const START_OF_NAMES: u32 = 3 << 28;
const BYTES_OF_MACROS: usize = 1 << 28;
const BYTES_OF_SCRATCH: usize = 1 << 28;
const BYTES_OF_BATCHES: usize = 1 << 22;
const BYTES_OF_STACK: usize = 64 << 20;
/// What the deepest parse leaves to the passes that walk its trees.
const BYTES_OF_STACK_KEPT_FREE: usize = 48 << 20;

pub(crate) struct Global {
    pub(crate) host: Box<dyn Host>,
    pub(crate) options: Options,
    pub(crate) lazy: bool,
    pub(crate) text: Region,
    pub(crate) text_end: u32,
    pub(crate) names: u32,
    pub(crate) known_names: u32,
    pub(crate) prelude: u32,
    pub(crate) files: Vec<File>,
    pub(crate) file_index: Vec<(u32, u32, Vec<u8>)>,
    pub(crate) include_dirs: Vec<Vec<u8>>,
    pub(crate) first_system_dir: i32,
    pub(crate) tus: Vec<*mut Tu>,
    macros: Region,
    pub(crate) mtop: *mut Tok,
    pub(crate) link: Link,
    pub(crate) ir: Ir,
    pub(crate) bodies: UVec<stmt::Body>,
    pub(crate) templates: Vec<*mut inline::Template>,
    pub(crate) spare: Vec<Ir>,
    pub(crate) statics: UVec<[u32; 3]>,
    /// The symbol, the translation unit, the type.
    pub(crate) exported: UVec<[u32; 3]>,
    pub(crate) generator: Box<x64::Gen>,
    pub(crate) tier: tier::State,
    pub(crate) statistics: Statistics,
    error: Option<Diagnostic>,
}

impl Global {
    pub(crate) fn has_room_for_text(&self, bytes: usize) -> bool {
        self.text_end as usize + bytes + 4096 < START_OF_NAMES as usize
    }
    pub(crate) fn has_room_for_name(&self, bytes: usize) -> bool {
        self.names as usize + bytes + 64 < BYTES_OF_TEXT
    }
    pub(crate) fn end_of_macros(&self) -> *mut Tok {
        self.macros.ptr.wrapping_add(BYTES_OF_MACROS).cast()
    }
}

impl Drop for Global {
    fn drop(&mut self) {
        // SAFETY: both were made by `Box::into_raw`, and nothing is being compiled.
        unsafe {
            self.tus.iter().for_each(|&tu| drop(Box::from_raw(tu)));
            self.templates
                .iter()
                .for_each(|&template| drop(Box::from_raw(template)));
        }
    }
}

/// What holds nothing between two entries into the compiler.
pub(crate) struct Workspace {
    stack: Region,
    scratch: Region,
    batches: Region,
}

impl Workspace {
    pub(crate) fn scratch(&self) -> *mut Tok {
        self.scratch.ptr.cast()
    }
    pub(crate) fn end_of_scratch(&self) -> *mut Tok {
        self.scratch.ptr.wrapping_add(BYTES_OF_SCRATCH).cast()
    }
    pub(crate) fn batches(&self) -> *mut u64 {
        self.batches.ptr.cast()
    }
    pub(crate) fn end_of_batches(&self) -> *mut u64 {
        self.batches.ptr.wrapping_add(BYTES_OF_BATCHES).cast()
    }
}

// The statics below belong to the holder of this lock.
#[allow(
    clippy::disallowed_types,
    reason = "bun_threading would bring Bun's C++ into bun-cc"
)]
static LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());
static mut HELD_ACROSS_FORK: Option<std::sync::MutexGuard<'static, ()>> = None;
static mut CURRENT: *mut Global = core::ptr::null_mut();
static mut WORKSPACE: Option<Workspace> = None;
static mut WAY_BACK: usize = 0;
static mut STACK_LIMIT: usize = 0;

fn lock() -> std::sync::MutexGuard<'static, ()> {
    LOCK.lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
}

extern "C" fn before_fork() {
    let held = lock();
    // SAFETY: the lock is held.
    unsafe { HELD_ACROSS_FORK = Some(held) };
}

extern "C" fn after_fork_in_parent() {
    // SAFETY: as above.
    drop(unsafe { HELD_ACROSS_FORK.take() });
}

extern "C" fn after_fork_in_child() {
    // SAFETY: as above.
    unsafe { backend::start_in_this_process() };
    after_fork_in_parent();
}

/// The program that is being compiled.
#[inline(always)]
pub(crate) fn G() -> &'static mut Global {
    // SAFETY: only what `enter` calls gets here.
    unsafe { &mut *CURRENT }
}

pub(crate) fn workspace() -> &'static Workspace {
    // SAFETY: `enter` has made it.
    unsafe { WORKSPACE.as_ref().unwrap_unchecked() }
}

#[inline(always)]
pub(crate) fn stack_is_exhausted() -> bool {
    let sp: usize;
    // SAFETY: reads a register, and a static under the lock.
    unsafe {
        core::arch::asm!("mov {}, rsp", out(reg) sp, options(nomem, nostack, preserves_flags));
        sp < STACK_LIMIT
    }
}

#[cfg(bun_asan)]
unsafe extern "C" {
    fn __sanitizer_start_switch_fiber(
        fake_stack: *mut *mut c_void,
        bottom: *const c_void,
        size: usize,
    );
    fn __sanitizer_finish_switch_fiber(
        fake_stack: *mut c_void,
        old_bottom: *mut *const c_void,
        old_size: *mut usize,
    );
    safe fn __asan_handle_no_return();
}
#[cfg(bun_asan)]
static mut STACK_OF_CALLER: (*const c_void, usize) = (core::ptr::null(), 0);

fn tell_sanitizer_of_return() {
    #[cfg(bun_asan)]
    // SAFETY: `trampoline` has noted the stack.
    unsafe {
        __sanitizer_start_switch_fiber(core::ptr::null_mut(), STACK_OF_CALLER.0, STACK_OF_CALLER.1);
    }
}

/// Ends what `enter` has started. What the frames in between own is lost, so they keep little.
#[cold]
pub(crate) fn fail(error: Diagnostic) -> ! {
    if backend::is_current_thread() {
        G().host.fail(&error);
    }
    G().error = Some(error);
    #[cfg(bun_asan)]
    __asan_handle_no_return();
    tell_sanitizer_of_return();
    // SAFETY: `call_on_stack` has written it and has not returned.
    unsafe { runtime::escape(WAY_BACK) }
}

#[cold]
pub(crate) fn fail_with(message: String) -> ! {
    fail(Diagnostic {
        message,
        ..Diagnostic::default()
    })
}

fn no_address_space() -> Diagnostic {
    Diagnostic {
        message: "could not reserve address space for the C compiler".into(),
        ..Diagnostic::default()
    }
}

/// The compiler has a stack of its own, because compiled code may run on a small one.
pub(crate) fn enter<R>(program: *mut Global, work: impl FnOnce() -> R) -> Result<R, Diagnostic> {
    extern "C" fn trampoline(work: *mut c_void) {
        // SAFETY: `enter` passes this type.
        unsafe {
            #[cfg(bun_asan)]
            __sanitizer_finish_switch_fiber(
                core::ptr::null_mut(),
                &raw mut STACK_OF_CALLER.0,
                &raw mut STACK_OF_CALLER.1,
            );
            (*work.cast::<&mut dyn FnMut()>())();
        }
        tell_sanitizer_of_return();
    }
    let _undisturbed = Undisturbed::begin();
    let _lock = lock();
    let _rounding = DefaultRounding::begin();
    let (mut work, mut result) = (Some(work), None);
    let mut run = || result = work.take().map(|work| work());
    let mut run: &mut dyn FnMut() = &mut run;
    // SAFETY: the lock is held, and `program` lives as long as its code runs.
    unsafe {
        if WORKSPACE.is_none() {
            let (Some(stack), Some(scratch), Some(batches)) = (
                Region::new(BYTES_OF_STACK),
                Region::new(BYTES_OF_SCRATCH),
                Region::new(BYTES_OF_BATCHES),
            ) else {
                return Err(no_address_space());
            };
            if !stack.forbid_access(0, 4096) {
                return Err(no_address_space());
            }
            STACK_LIMIT = stack.ptr as usize + BYTES_OF_STACK_KEPT_FREE;
            WORKSPACE = Some(Workspace {
                stack,
                scratch,
                batches,
            });
            backend::start_in_this_process();
            libc::pthread_atfork(
                Some(before_fork),
                Some(after_fork_in_parent),
                Some(after_fork_in_child),
            );
        }
        CURRENT = program;
        lex::SRC = (*program).text.ptr;
        let bottom = workspace().stack.ptr;
        #[cfg(bun_asan)]
        let mut fake_stack = core::ptr::null_mut();
        #[cfg(bun_asan)]
        __sanitizer_start_switch_fiber(&raw mut fake_stack, bottom.cast(), BYTES_OF_STACK);
        runtime::call_on_stack(
            trampoline,
            (&raw mut run).cast(),
            bottom.add(BYTES_OF_STACK),
            &raw mut WAY_BACK,
        );
        #[cfg(bun_asan)]
        __sanitizer_finish_switch_fiber(fake_stack, core::ptr::null_mut(), core::ptr::null_mut());
        result.ok_or_else(|| (*program).error.take().unwrap_or_default())
    }
}

/// `enter` for compiled code.
pub(crate) fn enter_late<R>(program: *mut Global, work: impl FnOnce() -> R) -> R {
    let result = enter(program, || {
        let start = now_ms();
        let result = work();
        G().statistics.ms_after_start += now_ms() - start;
        result
    });
    // SAFETY: `program` lives as long as its code runs.
    result.unwrap_or_else(|error| unsafe { (*program).host.fail(&error) })
}

pub(crate) extern "C" fn compile_for_first_call(program: *mut Global, function: u32) -> u64 {
    enter_late(program, || link::settle(function))
}

/// `movabs r11, program; jmp [rip]`
fn way_into_compiler(to: unsafe extern "C" fn()) -> u32 {
    let g = G();
    let at = g.link.bump(STUBS, 24, 16);
    let code = [
        &[0x49, 0xbb][..],
        &(core::ptr::from_mut(g) as u64).to_le_bytes(),
        &[0xff, 0x25, 0, 0, 0, 0],
        &(to as usize as u64).to_le_bytes(),
    ]
    .concat();
    // SAFETY: `bump` has given this many bytes.
    unsafe { core::ptr::copy_nonoverlapping(code.as_ptr(), g.link.at(at), code.len()) };
    at
}

impl Tu {
    fn value_type(&self, ty: Ty) -> ValueType {
        let t = self.t(ty);
        match t.kind {
            KVOID => ValueType::Void,
            KBOOL => ValueType::Bool,
            KCHAR | KSCHAR => ValueType::I8,
            KUCHAR => ValueType::U8,
            KSHORT => ValueType::I16,
            KUSHORT => ValueType::U16,
            KINT => ValueType::I32,
            KUINT => ValueType::U32,
            KLONG | KLLONG => ValueType::I64,
            KULONG | KULLONG => ValueType::U64,
            KFLOAT => ValueType::F32,
            KDOUBLE => ValueType::F64,
            KPTR if self.kind(t.base) == KCHAR && t.base & Q_CONST != 0 => ValueType::String,
            KPTR => ValueType::Pointer,
            _ => ValueType::Other,
        }
    }
    fn signature_for_export(&self, ty: Ty) -> Signature {
        let t = self.t(ty);
        // Without a prototype the caller promotes.
        let promote = |v| {
            if t.fl & TF_OLD != 0 && v == ValueType::F32 {
                ValueType::F64
            } else {
                v
            }
        };
        Signature {
            result: self.value_type(t.base),
            parameters: self
                .params
                .slice(t.first, t.first + t.nall)
                .iter()
                .map(|p| promote(self.value_type(p.ty)))
                .collect(),
            is_variadic: t.fl & TF_VARIADIC != 0,
        }
    }
    fn preprocess(&mut self, out: &mut Vec<u8>) {
        loop {
            let t = self.next_x();
            if t.k == EOF {
                return;
            }
            out.push(if t.fl & BOL != 0 { b'\n' } else { b' ' });
            out.extend_from_slice(self.spell(t));
        }
    }
}

/// Its code may run for as long as it lives.
pub struct Program {
    global: *mut Global,
    exports: Vec<Export>,
    constructors: Vec<usize>,
    destructors: Vec<usize>,
    preprocessed: Vec<u8>,
}

// SAFETY: `global` is only used under `LOCK`.
unsafe impl Send for Program {}
// SAFETY: as above.
unsafe impl Sync for Program {}

impl Drop for Program {
    fn drop(&mut self) {
        // SAFETY: made by `Box::into_raw` in `compile`.
        drop(unsafe { Box::from_raw(self.global) });
    }
}

impl Program {
    pub fn compile(
        host: Box<dyn Host>,
        options: Options,
        files: &[&[u8]],
    ) -> Result<Program, Diagnostic> {
        let (Some(text), Some(macros), Some(link)) = (
            Region::new(BYTES_OF_TEXT),
            Region::new(BYTES_OF_MACROS),
            Link::new(),
        ) else {
            return Err(no_address_space());
        };
        let global = Box::into_raw(Box::new(Global {
            host,
            options,
            lazy: false,
            text,
            text_end: 4096,
            names: START_OF_NAMES,
            known_names: 0,
            prelude: 0,
            files: Vec::new(),
            file_index: Vec::new(),
            include_dirs: Vec::new(),
            first_system_dir: 0,
            tus: Vec::new(),
            mtop: macros.ptr.cast(),
            macros,
            generator: x64::Gen::new(link.base),
            link,
            ir: Ir::new(),
            bodies: UVec::with_first(256, stmt::Body::NONE),
            templates: Vec::new(),
            spare: Vec::new(),
            statics: UVec::with_first(64, [0; 3]),
            exported: UVec::new(64),
            tier: tier::State::default(),
            statistics: Statistics::default(),
            error: None,
        }));
        let mut program = Program {
            global,
            exports: Vec::new(),
            constructors: Vec::new(),
            destructors: Vec::new(),
            preprocessed: Vec::new(),
        };
        enter(global, || program.read(files))?;
        Ok(program)
    }

    fn read(&mut self, files: &[&[u8]]) {
        let g = G();
        let o = &mut g.options;
        o.tuning.inline_always = o.tuning.inline_always.max(o.tuning.inline);
        if o.backend.is_none() {
            o.tuning.threshold = 0;
        }
        let inline: &[u8] = if o.gnu89_inline {
            b"#define __GNUC_GNU_INLINE__ 1\n"
        } else {
            b"#define __GNUC_STDC_INLINE__ 1\n"
        };
        g.prelude = add_text(
            &[
                b"\n",
                &include_bytes!("predefined.h")[..],
                inline,
                &o.prelude,
            ]
            .concat(),
        );
        g.first_system_dir = o.include_dirs.len() as i32;
        let own = [OWN_HEADERS.to_vec()];
        for dir in o
            .include_dirs
            .iter()
            .chain(&own)
            .chain(&o.system_include_dirs)
        {
            g.include_dirs
                .push([&dir[..], if dir.ends_with(b"/") { &b""[..] } else { b"/" }].concat());
        }
        g.generator.place_constants(&mut g.link);

        let files: Vec<u32> = files
            .iter()
            .map(|path| {
                Tu::open_file(path)
                    .unwrap_or_else(|| fail_with(format!("could not read \"{}\"", lossy(path))))
            })
            .collect();
        g.lazy = o.mode == Mode::RunLazily
            || (o.mode == Mode::RunBySize
                && g.statistics.bytes_read > o.tuning.most_bytes_compiled_at_once as u64);
        if g.lazy || (matches!(o.mode, Mode::Run | Mode::RunBySize) && o.tuning.threshold != 0) {
            g.link.indirect = true;
            g.link.first_call = way_into_compiler(runtime::first_call);
            g.link.counter_ran_out = way_into_compiler(runtime::counter_ran_out);
        } else {
            o.tuning.threshold = 0;
        }

        for file in files {
            let tu = Tu::new(g.files[file as usize].len);
            tu.enter();
            tu.start_main(file);
            if o.mode == Mode::Preprocess {
                tu.preprocess(&mut self.preprocessed)
            } else {
                tu.translation_unit()
            }
            tu.leave();
        }
        if matches!(o.mode, Mode::CheckSyntax | Mode::Preprocess) {
            return;
        }

        let l = &mut g.link;
        l.ctors
            .clone()
            .into_iter()
            .chain(l.dtors.clone())
            .for_each(|f| l.want(f));
        if !g.lazy {
            link::compile_what_is_used();
        }
        l.finish();
        if o.tuning.optimizes_at_once {
            tier::optimize_all();
        }
        self.constructors = l
            .ctors
            .clone()
            .into_iter()
            .map(|f| l.final_address(f) as usize)
            .collect();
        self.destructors = l
            .dtors
            .clone()
            .into_iter()
            .map(|f| l.final_address(f) as usize)
            .collect();
        for &[f, tu, ty] in g.exported.all() {
            debug_assert!(l.syms[f].fl & G_DEFINED != 0 || l.syms[f].body != 0);
            // SAFETY: a translation unit lives as long as the program.
            let signature = unsafe { (*g.tus[tu as usize]).signature_for_export(ty) };
            self.exports.push(Export {
                name: l.name(f).to_vec(),
                address: l.final_address(f) as usize,
                signature,
            });
        }
    }

    pub fn exports(&self) -> &[Export] {
        &self.exports
    }

    /// `__attribute__((constructor))`, in the order in which they are to run.
    pub fn constructors(&self) -> &[usize] {
        &self.constructors
    }

    /// `__attribute__((destructor))`, the last to run first.
    pub fn destructors(&self) -> &[usize] {
        &self.destructors
    }

    /// The paths of all that has been read from the host.
    pub fn files(&self) -> Vec<Vec<u8>> {
        enter(self.global, || {
            G().files
                .iter()
                .filter(|file| !file.path.starts_with(OWN_HEADERS))
                .map(|file| file.path.clone())
                .collect()
        })
        .unwrap_or_default()
    }

    /// Whether `host` has the same files, and lacks the same.
    pub fn has_been_made_of_files_of(&self, host: &dyn Host) -> bool {
        enter(self.global, || {
            G().file_index
                .iter()
                .filter(|known| !known.2.starts_with(OWN_HEADERS))
                .all(|(_, file, path)| {
                    let mut now = Copied::default();
                    let exists = host.read_file(path, &mut now);
                    G().files.get(*file as usize).map(File::text)
                        == exists.then_some(&now.text[..now.len])
                })
        })
        .unwrap_or(false)
    }

    pub fn preprocessed(&self) -> &[u8] {
        &self.preprocessed
    }

    pub fn statistics(&self) -> Statistics {
        enter(self.global, || {
            let g = G();
            Statistics {
                bytes_of_code: g.link.top[CODE] - AREAS[CODE],
                ..g.statistics
            }
        })
        .unwrap_or_default()
    }

    /// Of a program that has been compiled with `Mode::Image`.
    pub fn into_image(self, is_entry_point: bool) -> Vec<u8> {
        // SAFETY: nothing else has the program, for none of its code leads to the compiler.
        crate::image::write(
            unsafe { &mut (*self.global).link },
            is_entry_point,
            &self.exports,
            &self.constructors,
            &self.destructors,
        )
    }
}
