use crate::ir::{F64, FnIr, I8, Ir};
use crate::lex::{BOL, EOF, Text, tidy};
use crate::link::{AREAS, CODE, Link};
use crate::pp::{File, OWN_HEADERS};
use crate::target::{Arch, Target};
use crate::tier::{Backend, Interrupted};
use crate::types::*;
use crate::unit::{MOST_BYTES_OF_TEXT, Tu};
use crate::util::{UVec, lossy};
use crate::{arm64, inline, stmt, tier, x64};
use std::sync::Arc;

/// Where the text of a file is appended.
pub struct Sink<'a>(pub(crate) &'a mut Vec<u8>);

impl<'a> Sink<'a> {
    /// None if the file is too large. Leaves room for what follows it, for whose sake the text is not to move.
    pub fn with_room(self, bytes: usize) -> Option<&'a mut Vec<u8>> {
        if bytes > MOST_BYTES_OF_TEXT {
            return None;
        }
        if self.0.capacity() - self.0.len() < bytes + 4096 {
            self.0.try_reserve(bytes + bytes / 4 + (1 << 20)).ok()?;
        }
        Some(self.0)
    }

    /// For a file that does not tell its size. `read` returns zero at the end. False if it fails, or does not come to an end.
    pub fn fill(self, mut read: impl FnMut(&mut [u8]) -> Option<usize>) -> bool {
        let (mut piece, most) = ([0; 1 << 14], self.0.len() + MOST_BYTES_OF_TEXT);
        while self.0.len() <= most
            && let Some(n) = read(&mut piece)
        {
            if n == 0 {
                return true;
            }
            self.0.extend_from_slice(&piece[..n]);
        }
        false
    }
}

/// A translation unit.
#[derive(Copy, Clone)]
pub struct Source<'a> {
    pub path: &'a [u8],
    /// None: the host has them.
    pub contents: Option<&'a [u8]>,
}

pub trait Host: Send {
    /// False if there is no such file.
    fn read_file(&self, path: &[u8], into: Sink<'_>) -> bool;
    /// The address, or zero.
    fn symbol(&self, name: &[u8]) -> u64;
}

/// `BYTES_OF_PROGRAM` bytes in which the program runs. They are zero at first.
pub trait Memory: Send {
    fn base(&self) -> u64;
    fn read(&self, at: u32, into: &mut [u8]);
    fn write(&mut self, at: u32, bytes: &[u8]);
    /// All at once, and after all that has been written.
    fn store(&mut self, at: u32, word: u64);
}

/// What a program needs that runs where it is compiled.
pub struct Machine {
    pub memory: Box<dyn Memory>,
    pub backend: Option<Box<dyn Backend>>,
    /// The address of code that calls `Compiler::first_call`.
    pub first_call: u64,
    /// The address of code that calls `Compiler::counter_ran_out`.
    pub counter_ran_out: u64,
    /// What both are given.
    pub context: u64,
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

#[derive(Copy, Clone, PartialEq, Eq, Default)]
pub enum Mode {
    /// Compiles everything before it returns, and again what becomes hot.
    Run,
    /// Compiles a function at its first call, and again if it becomes hot.
    RunLazily,
    /// `Run` up to `Tuning::most_bytes_compiled_at_once`, `RunLazily` above.
    RunBySize,
    /// For `Compiler::image`.
    Image,
    #[default]
    CheckSyntax,
    Preprocess,
}

#[derive(Copy, Clone, Default)]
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

#[derive(Default)]
pub struct Options {
    pub mode: Mode,
    pub target: Target,
    pub tuning: Tuning,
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
            ..Options::default()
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

/// What the host may call.
#[derive(Default)]
pub struct Interface {
    pub exports: Vec<Export>,
    /// `__attribute__((constructor))`, in the order in which they are to run.
    pub constructors: Vec<usize>,
    /// `__attribute__((destructor))`, the last to run first.
    pub destructors: Vec<usize>,
}

#[derive(Default, Clone, Copy)]
pub struct Statistics {
    pub bytes_read: u64,
    pub functions_compiled: u32,
    pub bytes_of_code: u32,
    pub optimized: u32,
    pub entered_in_loop: u32,
    pub refused_by_backend: u32,
}

/// What all translation units share.
#[derive(Default)]
pub(crate) struct Global {
    pub(crate) options: Options,
    pub(crate) backend: Option<Box<dyn Backend>>,
    pub(crate) lazy: bool,
    pub(crate) stack_limit: usize,
    pub(crate) text: Text,
    pub(crate) known_names: u32,
    pub(crate) prelude: u32,
    pub(crate) files: Vec<File>,
    pub(crate) file_index: Vec<(u32, u32, Vec<u8>)>,
    pub(crate) include_dirs: Vec<Vec<u8>>,
    pub(crate) first_system_dir: i32,
    /// All but the one that is being read.
    pub(crate) tus: Vec<Option<Box<Tu>>>,
    pub(crate) link: Link,
    pub(crate) bodies: UVec<stmt::Body>,
    pub(crate) templates: Vec<Arc<inline::Template>>,
    pub(crate) templates_being_read: u32,
    pub(crate) spare: Vec<Ir>,
    pub(crate) statics: UVec<[u32; 3]>,
    /// The symbol, the translation unit, the type.
    pub(crate) exported: UVec<[u32; 3]>,
    pub(crate) generators: Generators,
    pub(crate) tier: tier::State,
    pub(crate) statistics: Statistics,
    pub(crate) error: Diagnostic,
}

/// The error is in `Global::error`.
pub(crate) struct Failed;
pub(crate) type Res<T = ()> = Result<T, Failed>;

impl From<String> for Diagnostic {
    fn from(message: String) -> Diagnostic {
        Diagnostic {
            message,
            ..Diagnostic::default()
        }
    }
}

#[derive(Default)]
pub(crate) struct Generators {
    x64: x64::Generator,
    arm64: arm64::Generator,
}

impl Global {
    pub(crate) fn generate(&mut self, ir: &mut Ir, f: &FnIr) {
        let (link, tuning) = (&mut self.link, &self.options.tuning);
        match self.options.target.arch {
            Arch::X64 => self.generators.x64.generate(ir, f, link, tuning),
            Arch::Arm64 => self.generators.arm64.generate(ir, f, link, tuning),
        }
        link.note_code_of(f.func);
    }
    /// Where a label of the function that has just been compiled lies. Zero stands for its end.
    pub(crate) fn place_of(&self, ir: &Ir, l: u32) -> u32 {
        match self.options.target.arch {
            Arch::X64 => self.generators.x64.place_of(ir, l),
            Arch::Arm64 => self.generators.arm64.place_of(ir, l),
        }
    }
}

impl Tu {
    fn value_type(&self, ty: Ty) -> ValueType {
        let t = self.t(ty);
        match t.kind {
            KVOID => ValueType::Void,
            KBOOL => ValueType::Bool,
            KCHAR..=KUCHAR if t.mt == I8 => ValueType::I8,
            KCHAR..=KUCHAR => ValueType::U8,
            KSHORT => ValueType::I16,
            KUSHORT => ValueType::U16,
            KINT => ValueType::I32,
            KUINT => ValueType::U32,
            KLONG | KLLONG => ValueType::I64,
            KULONG | KULLONG => ValueType::U64,
            KFLOAT => ValueType::F32,
            KDOUBLE | KLDOUBLE if t.mt == F64 => ValueType::F64,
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
    fn preprocess(&mut self, out: &mut Vec<u8>) -> Res {
        loop {
            let t = self.next_x()?;
            if t.k() == EOF {
                return Ok(());
            }
            out.push(if t.has(BOL) { b'\n' } else { b' ' });
            out.extend_from_slice(self.spell(t));
        }
    }
}

/// A program, and what it takes to go on compiling it while it runs.
///
/// `stack_limit` is the address below which the stack is not to grow while C is parsed. Three times as much has to lie below it as above.
pub struct Compiler {
    tu: Box<Tu>,
    interface: Interface,
    preprocessed: Vec<u8>,
}

impl Compiler {
    pub fn compile(
        host: Box<dyn Host>,
        options: Options,
        machine: Option<Machine>,
        sources: &[Source<'_>],
        stack_limit: usize,
    ) -> Result<Compiler, Diagnostic> {
        let (mut memory, mut backend, mut ways) = (None, None, None);
        if let Some(it) = machine {
            (memory, backend) = (Some(it.memory), it.backend);
            ways = Some((it.context, it.first_call, it.counter_ran_out));
        }
        let mut g = Global {
            link: Link::new(host, options.target, memory),
            options,
            backend,
            stack_limit,
            text: Text::new(),
            bodies: UVec::with_first(1, stmt::Body::NONE),
            statics: UVec::with_first(64, [0; 3]),
            ..Global::default()
        };
        let o = &mut g.options;
        o.tuning.inline_always = o.tuning.inline_always.max(o.tuning.inline);
        if g.backend.is_none() {
            o.tuning.threshold = 0;
        }
        let inline: &[u8] = if o.gnu89_inline {
            b"#define __GNUC_GNU_INLINE__ 1\n"
        } else {
            b"#define __GNUC_STDC_INLINE__ 1\n"
        };
        let ([arch, system], rest) = (o.target.macros(), include_bytes!("predefined.h"));
        g.prelude = g.text.add(&[b"\n", arch, system, rest, inline, &o.prelude]);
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
        if o.target.arch == Arch::X64 {
            g.generators.x64.place_constants(&mut g.link);
        }

        let mut files = Vec::with_capacity(sources.len());
        for &source in sources {
            let before = g.statistics.bytes_read;
            let file = g.open_source(source);
            let file = file.ok_or_else(|| format!("could not read \"{}\"", lossy(source.path)))?;
            g.open_parts_of(file);
            files.push((file, (g.statistics.bytes_read - before) as u32));
        }
        let o = &mut g.options;
        let mode = o.mode;
        g.lazy = mode == Mode::RunLazily
            || (mode == Mode::RunBySize
                && g.statistics.bytes_read > o.tuning.most_bytes_compiled_at_once as u64);
        if let Some((context, first_call, counter_ran_out)) = ways
            && (g.lazy || (matches!(mode, Mode::Run | Mode::RunBySize) && o.tuning.threshold != 0))
        {
            g.link.indirect = true;
            g.link.first_call = g.link.way_into_compiler(context, first_call);
            g.link.counter_ran_out = g.link.way_into_compiler(context, counter_ran_out);
        } else {
            (g.lazy, o.tuning.threshold) = (false, 0);
        }

        let bytes = files.first().map_or(0, |it| it.1);
        let mut compiler = Compiler {
            tu: Tu::new(g, Ir::with_room(), bytes),
            interface: Interface::default(),
            preprocessed: Vec::new(),
        };
        for (i, (file, bytes)) in files.into_iter().enumerate() {
            let tu = &mut compiler.tu;
            if i != 0 {
                let (g, ir) = (core::mem::take(&mut tu.g), core::mem::take(&mut tu.ir));
                let before = core::mem::replace(tu, Tu::new(g, ir, bytes));
                tu.g.tus[i - 1] = Some(before);
            }
            tu.start_main(file);
            let result = if mode == Mode::Preprocess {
                tu.preprocess(&mut compiler.preprocessed)
            } else {
                tu.translation_unit()
            };
            tu.report(result)?;
        }
        if !matches!(mode, Mode::CheckSyntax | Mode::Preprocess) {
            let result = compiler.tu.link_program();
            compiler.interface = compiler.tu.report(result)?;
        }
        Ok(compiler)
    }

    /// Returns the address of the function.
    pub fn first_call(&mut self, function: u32, stack_limit: usize) -> Result<u64, Diagnostic> {
        self.tu.g.stack_limit = stack_limit;
        let result = self.tu.settle(function);
        self.tu.report(result)
    }

    /// Returns the address of the code that runs the rest of the call, or zero.
    pub fn counter_ran_out(
        &mut self,
        at: Interrupted<'_>,
        stack_limit: usize,
    ) -> Result<u64, Diagnostic> {
        self.tu.g.stack_limit = stack_limit;
        let result = self.tu.heat(at);
        self.tu.report(result)
    }

    pub fn take_interface(&mut self) -> Interface {
        core::mem::take(&mut self.interface)
    }

    pub fn take_preprocessed(&mut self) -> Vec<u8> {
        core::mem::take(&mut self.preprocessed)
    }

    /// The paths of all that has been read from the host.
    pub fn files(&self) -> Vec<Vec<u8>> {
        let files = self.tu.g.files.iter();
        files
            .filter(|file| !file.path.starts_with(OWN_HEADERS))
            .map(|file| file.path.clone())
            .collect()
    }

    /// Whether the files are the same, and the same are missing.
    pub fn has_been_made_of(&self, source: Source<'_>) -> bool {
        let (g, mut now) = (&self.tu.g, Vec::new());
        g.file_index
            .iter()
            .filter(|known| !known.2.starts_with(OWN_HEADERS))
            .all(|(_, file, path)| {
                now.clear();
                let exists = match source.contents {
                    Some(contents) if source.path == path => {
                        now.extend_from_slice(contents);
                        true
                    }
                    _ => g.link.host.read_file(path, Sink(&mut now)),
                };
                tidy(&mut now, 0);
                g.files.get(*file as usize).map(|file| file.text(&g.text))
                    == exists.then_some(&now[..])
            })
    }

    pub fn statistics(&self) -> Statistics {
        Statistics {
            bytes_of_code: self.tu.g.link.top[CODE] - AREAS[CODE],
            ..self.tu.g.statistics
        }
    }

    /// Of a program that has been compiled with `Mode::Image`.
    pub fn into_image(self, is_entry_point: bool) -> Vec<u8> {
        crate::image::write(self.tu.g.link, is_entry_point, &self.interface)
    }
}

impl Tu {
    fn report<T>(&mut self, result: Res<T>) -> Result<T, Diagnostic> {
        result.map_err(|Failed| core::mem::take(&mut self.g.error))
    }
    fn link_program(&mut self) -> Res<Interface> {
        let l = &mut self.g.link;
        let [constructors, destructors] = [&l.ctors, &l.dtors].map(|noted| {
            let mut noted = noted.clone();
            noted.sort_by_key(|&(priority, _)| priority);
            let functions = noted.into_iter().map(|(_, f)| f);
            functions.filter(|&f| l.defines(f)).collect::<Vec<_>>()
        });
        constructors
            .iter()
            .chain(&destructors)
            .for_each(|&f| l.want(f));
        if !self.g.lazy {
            self.compile_what_is_used()?;
        }
        self.finish_linking()?;
        if self.g.options.tuning.optimizes_at_once {
            self.optimize_all()?;
        }
        let mut addresses = |functions: Vec<u32>| {
            let functions = functions.into_iter();
            functions
                .map(|f| self.g.link.final_address(f) as usize)
                .collect()
        };
        let mut interface = Interface {
            constructors: addresses(constructors),
            destructors: addresses(destructors),
            exports: Vec::with_capacity(self.g.exported.len()),
        };
        for i in 0..self.g.exported.n() {
            let [f, tu, ty] = self.g.exported[i];
            let signature = self.unit(tu).signature_for_export(ty);
            let l = &mut self.g.link;
            if !l.defines(f) {
                l.fail(format!("\"{}\" is defined, and an alias", lossy(l.name(f))));
            }
            interface.exports.push(Export {
                name: l.name(f).to_vec(),
                address: l.final_address(f) as usize,
                signature,
            });
        }
        self.finish_linking()?;
        Ok(interface)
    }
}
