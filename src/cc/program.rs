use crate::asm::is_assembly;
use crate::decl::{Direction, Late, When};
use crate::entries::Engine;
use crate::features::{self, Features};
use crate::ir::{AGG, F64, FN_ADDS_TO_SET, FN_ASM, FN_NO_TIER, FnIr, I8, I32, Ir, labels_of_asm};
use crate::lex::{KindOfText, Text, Word, tidy};
use crate::link::{Call, G_FUNC, G_OF_OBJECT, G_POINTED_TO, Link, Rules, hash};
use crate::object::{Place, Surroundings};
use crate::pp::{File, OWN_HEADERS};
use crate::target::{Arch, System, Target};
use crate::tier::Interrupted;
use crate::tier::Work;
use crate::types::*;
use crate::unit::{MOST_BYTES_OF_TEXT, Tu};
use crate::util::{UVec, lossy};
use crate::{arm64, inline, stmt, tier, x64};
use core::sync::atomic::{AtomicBool, Ordering::Relaxed};
use std::collections::{BTreeMap, BTreeSet};
use std::sync::Arc;

/// Where the text of a file is appended.
pub struct Sink<'a> {
    text: &'a mut Vec<u8>,
    is_from_stream: &'a AtomicBool,
    most: usize,
}

impl<'a> Sink<'a> {
    pub(crate) fn new(text: &'a mut Vec<u8>, is_from_stream: &'a AtomicBool) -> Sink<'a> {
        Sink {
            text,
            is_from_stream,
            most: MOST_BYTES_OF_TEXT,
        }
    }

    pub(crate) fn of_at_most(self, bytes: usize) -> Sink<'a> {
        let most = self.most.min(bytes);
        Sink { most, ..self }
    }

    /// There is no reading it again.
    pub fn note_stream(&self) {
        self.is_from_stream.store(true, Relaxed);
    }

    /// None if the file is too large. Leaves room for what follows it, for whose sake the text is not to move.
    pub fn with_room(self, bytes: usize) -> Option<&'a mut Vec<u8>> {
        if bytes > self.most {
            return None;
        }
        if self.text.capacity() - self.text.len() < bytes + 4096 {
            self.text.try_reserve(bytes + bytes / 4 + (1 << 20)).ok()?;
        }
        Some(self.text)
    }

    /// For a file that does not tell its size. `read` returns zero at the end. False if it fails, or does not come to an end.
    pub fn fill(self, mut read: impl FnMut(&mut [u8]) -> Option<usize>) -> bool {
        let (mut piece, most) = ([0; 1 << 14], self.text.len() + self.most / 4);
        while self.text.len() <= most
            && let Some(n) = read(&mut piece)
        {
            if n == 0 {
                return true;
            }
            self.text.extend_from_slice(&piece[..n]);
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

pub trait Host: Send + Sync {
    /// False if there is no such file.
    fn read_file(&self, path: &[u8], into: Sink<'_>) -> bool;
    fn is_same_file(&self, path: &[u8], other: &[u8]) -> bool;
    fn names_in(&self, directory: &[u8]) -> Vec<Vec<u8>>;
    /// The address, or zero.
    fn symbol(&self, name: &[u8]) -> u64;
    /// From now on `symbol` looks there first. False if there is no such library, be it in `directories` or where the system has them.
    fn link_with(&self, library: &[u8], directories: &[&[u8]]) -> bool;
}

/// `BYTES_OF_PROGRAM` bytes in which the program runs. They are zero at first.
pub trait Memory: Send + Sync {
    fn base(&self) -> u64;
    /// All that lies in there is about to be used. False if there is not enough.
    fn provide(&mut self, part: core::ops::Range<u32>) -> bool;
    /// What has not been provided.
    fn let_gaps_be_read(&mut self, _part: core::ops::Range<u32>) {}
    fn read(&self, at: u32, into: &mut [u8]);
    fn write(&mut self, at: u32, bytes: &[u8]);
    fn can_be_sealed(&self) -> bool {
        false
    }
    /// It begins a page, and can only be read from now on. Returns where the next page begins.
    fn seal(&mut self, part: core::ops::Range<u32>) -> u32 {
        part.end
    }
    /// All at once, and after all that has been written.
    fn store(&mut self, at: u32, word: u64);
    /// The words of `RUNTIME_FUNCTION`s, for code that lies behind all so far. False if there is not enough memory.
    fn add_functions(&mut self, functions: &[u32]) -> bool;
    /// The same memory, for another thread.
    fn share(&self) -> Box<dyn Memory>;
}

/// What a program needs that runs where it is compiled.
pub struct Machine {
    pub memory: Box<dyn Memory>,
    /// The address of code that calls `Compiler::first_call`.
    pub first_call: u64,
    /// The address of code that calls `Compiler::counter_ran_out`.
    pub counter_ran_out: u64,
    /// What both are given.
    pub context: u64,
    /// The program does not wait for `Work` to be done.
    pub optimizes_meanwhile: bool,
}

#[derive(Debug, Clone, Default)]
pub struct Diagnostic {
    pub message: String,
    /// Empty for an error that belongs to no place.
    pub path: Vec<u8>,
    pub line: u32,
    pub column: u32,
    pub line_text: Vec<u8>,
    pub(crate) remedy: Option<Remedy>,
}

/// It takes longer, and is hardly ever called for.
#[derive(Debug, Clone)]
pub(crate) enum Remedy {
    KnowAhead(BTreeSet<Late>),
    LeaveSkippedBodiesAlone,
    OptimizeToLink,
    SpareWhatIsUnused,
    ReadAssemblyFirst,
    SpareThreadLocals,
    ExpandWhatIsSkipped,
    KeepVariablesFromLibrary,
}

#[derive(Copy, Clone, Default, PartialEq)]
pub(crate) enum Standard {
    /// C17, and what of C23 does not get in its way.
    #[default]
    NotNamed,
    C90,
    C99,
    C11,
    C23,
}

#[derive(Copy, Clone, Default)]
pub(crate) struct Tuning {
    /// The largest function that is inlined, in nodes and statements.
    pub(crate) inline: u32,
    /// The same for `__attribute__((always_inline))`.
    pub(crate) inline_always: u32,
    pub(crate) counts: bool,
    optimizes_after: Option<u32>,
    turns_per_node: u32,
}

impl Tuning {
    /// What a turn of a loop takes from the counter, whose lowest bits count nothing but calls.
    pub(crate) const COST_OF_TURN: i32 = 16;
    pub(crate) const COST_OF_CALL: i32 = 15 * Tuning::COST_OF_TURN + 1;
    pub(crate) const WHEN_OPTIMIZING: Tuning = Tuning::inlining(0, 100_000);
    const WHEN_IT_RUNS_ELSEWHERE: Tuning = Tuning::inlining(40, 400);

    const fn inlining(inline: u32, inline_always: u32) -> Tuning {
        Tuning {
            inline,
            inline_always,
            counts: false,
            optimizes_after: None,
            turns_per_node: 0,
        }
    }

    pub(crate) fn start_of_counter(&self, f: &FnIr) -> u64 {
        let size = f.node1 + f.stmt1;
        let by_size = || match f.flags & crate::ir::FN_PUTS_OFF {
            0 => size.saturating_mul(self.turns_per_node),
            // First calls wait while a function is read again.
            _ => size
                .saturating_mul((size / 4096).min(self.turns_per_node))
                .max(20),
        };
        self.optimizes_after.unwrap_or_else(by_size).min(1 << 26) as u64
            * Tuning::COST_OF_TURN as u64
    }
}

/// A larger program is compiled function by function, each at its first call.
const MOST_BYTES_COMPILED_AT_ONCE: u64 = 1 << 20;

#[derive(Clone, Default)]
pub struct Options {
    pub target: Target,
    /// Major, minor and patch.
    pub version_of_bun: [u32; 3],
    pub(crate) quote_include_dirs: Vec<Vec<u8>>,
    pub include_dirs: Vec<Vec<u8>>,
    pub(crate) first_system_include_dirs: Vec<Vec<u8>>,
    /// Searched after the compiler's own headers.
    pub system_include_dirs: Vec<Vec<u8>>,
    pub(crate) last_include_dirs: Vec<Vec<u8>>,
    pub(crate) framework_dirs: Vec<Vec<u8>>,
    pub system_framework_dirs: Vec<Vec<u8>>,
    pub library_dirs: Vec<Vec<u8>>,
    pub system_library_dirs: Vec<Vec<u8>>,
    pub libraries: Vec<Vec<u8>>,
    pub(crate) libraries_of_flags: Vec<LibraryOfFlags>,
    /// The paths of archives of which all members count.
    pub(crate) whole_archives: Vec<Vec<u8>>,
    /// As if something used them.
    pub(crate) names_to_find: Vec<Vec<u8>>,
    pub(crate) rules_for_linking: Rules,
    pub(crate) predefined: Vec<(&'static [u8], Option<&'static [u8]>)>,
    /// The directives for which `-D` and `-U`, `-imacros`, and `-include` stand.
    pub(crate) definitions: Vec<u8>,
    pub(crate) read_for_macros: Vec<u8>,
    pub(crate) included: Vec<u8>,
    pub(crate) ahead_of_assembly: Vec<Vec<u8>>,
    /// In `__FILE__`, and what takes their place.
    pub(crate) prefixes_of_files: Vec<[Vec<u8>; 2]>,
    /// What `-x` has said last, and ahead of each file among the flags.
    pub(crate) language: Option<Language>,
    pub(crate) languages: Vec<(Vec<u8>, Option<Language>)>,
    pub(crate) alignment_of_functions: u32,
    pub(crate) packs_members: bool,
    pub(crate) char_is_unsigned: Option<bool>,
    /// Of the processor.
    pub(crate) features: Features,
    pub(crate) common: bool,
    pub(crate) gnu89_inline: bool,
    pub(crate) standard: Standard,
    pub(crate) finite_loops: Option<bool>,
    pub(crate) clears_variables: bool,
    pub(crate) places_shared_by: Variables,
    pub(crate) is_strict: bool,
    pub(crate) lacks_asm: bool,
    pub(crate) not_built_in: Vec<Vec<u8>>,
    pub(crate) ms_bitfields: Option<bool>,
    pub(crate) ms_extensions: bool,
    pub(crate) no_builtin: bool,
    pub(crate) rounds_halves: bool,
    pub(crate) no_math_errno: bool,
    pub(crate) reasons_to_be_strict: u8,
    pub(crate) no_system_headers: bool,
    pub(crate) pack: u8,
    pub(crate) prefers_archives: bool,
    pub(crate) short_wchar: bool,
    /// Of functions that are not exported, in what is relocatable.
    pub leaves_out_names: bool,
    /// In place of the system's root, or of the SDK of macOS.
    pub sysroot: Option<Vec<u8>>,
    /// For `address_of`. The caller is told of every error, so nothing is left for later.
    pub asked_for: Vec<Vec<u8>>,
    /// So `main` may be in a library.
    pub is_program: bool,
    /// Where the counter of every function starts, whatever its size. The program waits for the optimizer.
    pub optimizes_after: Option<u32>,
    /// Only code that is never run names what is missing.
    pub(crate) needs_optimizer_to_link: bool,
    pub(crate) spares_what_is_unused: bool,
    /// To see which functions can be left to the optimizer.
    pub(crate) reads_assembly_first: bool,
    /// Those that are undefined count where code is made for them, and not where they are named.
    pub(crate) spares_thread_locals: bool,
    /// The braces in the text of a function need not pair up.
    pub(crate) expands_what_is_skipped: bool,
    pub(crate) former_error: Option<Diagnostic>,
    pub(crate) known_ahead: BTreeSet<Late>,
    pub(crate) keeps_variables_from_library: bool,
    pub(crate) leaves_skipped_bodies_alone: bool,
    /// For `Export::entry`.
    pub entries_for: Option<Engine>,
}

#[derive(Copy, Clone, Default, PartialEq)]
pub(crate) enum Variables {
    #[default]
    All,
    Named,
    None,
}

#[derive(Copy, Clone, PartialEq)]
pub(crate) enum Language {
    C,
    Assembly,
    AssemblyWithMacros,
}

impl Options {
    /// None if the contents have to tell.
    pub(crate) fn language_of(&self, path: &[u8]) -> Option<Language> {
        let said = match self.languages.iter().find(|it| it.0 == path) {
            Some(it) => it.1,
            None => self
                .language
                .filter(|&it| it != Language::C && is_assembly(path)),
        };
        said.or_else(|| match path {
            [.., b'.', b'c'] => Some(Language::C),
            [.., b'.', b's'] => Some(Language::Assembly),
            _ => is_assembly(path).then_some(Language::AssemblyWithMacros),
        })
    }
    pub fn names_libraries(&self) -> bool {
        !self.libraries.is_empty() || !self.libraries_of_flags.is_empty()
    }
    pub(crate) fn kind_of_text(&self, path: &[u8]) -> KindOfText {
        match self.language_of(path) {
            Some(Language::Assembly) => KindOfText::Assembly,
            _ if self.target.follows_microsoft() => KindOfText::OfMicrosoft,
            _ => KindOfText::Usual,
        }
    }
    /// False if another attempt would end the same way.
    pub fn change_after(&mut self, error: &Diagnostic) -> bool {
        match &error.remedy {
            Some(Remedy::KnowAhead(all)) => self.known_ahead.clone_from(all),
            Some(Remedy::LeaveSkippedBodiesAlone) => self.leaves_skipped_bodies_alone = true,
            Some(Remedy::OptimizeToLink) => self.needs_optimizer_to_link = true,
            Some(Remedy::SpareWhatIsUnused) => self.spares_what_is_unused = true,
            Some(Remedy::ReadAssemblyFirst) => {
                self.reads_assembly_first = true;
                self.keeps_variables_from_library = false;
            }
            Some(Remedy::SpareThreadLocals) => {
                self.spares_thread_locals = true;
                self.keeps_variables_from_library = false;
            }
            Some(Remedy::ExpandWhatIsSkipped) => {
                self.expands_what_is_skipped = true;
                let is_due_to_skipping = error.message.starts_with("unsupported: ")
                    || error.message == "unexpected brace";
                self.former_error = (!is_due_to_skipping).then(|| error.clone());
            }
            Some(Remedy::KeepVariablesFromLibrary) => {
                self.known_ahead.retain(|it| !it.is_of_library());
                self.keeps_variables_from_library = true;
            }
            None => {}
        }
        error.remedy.is_some()
    }
}

/// It may be missing.
#[derive(Clone)]
pub(crate) struct LibraryOfFlags {
    pub(crate) name: Vec<u8>,
    pub(crate) is_whole: bool,
    /// The path of the next file, if there is one.
    pub(crate) ahead_of: Option<Vec<u8>>,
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
    NapiEnv,
    NapiValue,
    NapiCallbackInfo,
    /// A structure, a union, `long double` or `__int128`.
    Other,
}

#[derive(Clone, PartialEq, Eq, Debug)]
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
    /// A host function of the engine that calls it.
    pub entry: Option<usize>,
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
    /// Each is a `PIMAGE_TLS_CALLBACK`.
    pub callbacks_for_threads: Vec<usize>,
}

impl Signature {
    pub fn uses_napi(&self) -> bool {
        let mut all = self.parameters.iter().chain([&self.result]);
        all.any(|it| matches!(it, ValueType::NapiEnv | ValueType::NapiValue))
    }
}

impl Interface {
    pub fn export(&self, name: &[u8]) -> Option<&Export> {
        self.exports.iter().find(|it| it.name == name)
    }

    pub fn entry_point(&self, target: Target) -> Option<&Export> {
        (names_of_entry_points(target).iter()).find_map(|name| self.export(name))
    }
}

fn names_of_entry_points(target: Target) -> &'static [&'static [u8]] {
    match target.system {
        System::Windows => &[b"main", b"wmain", b"WinMain", b"wWinMain"],
        _ => &[b"main"],
    }
}

/// What all translation units share.
#[derive(Default)]
pub(crate) struct Global {
    pub(crate) options: Options,
    pub(crate) tuning: Tuning,
    pub(crate) lazy: bool,
    /// Keeps the tokens of a skipped body instead of pairing up braces in the text.
    pub(crate) expands_bodies: bool,
    /// By path, for functions are read again while the program runs.
    pub(crate) resources: BTreeMap<Vec<u8>, Option<Vec<u8>>>,
    /// Bodies that have been skipped.
    pub(crate) to_check: Vec<u32>,
    /// The other bodies that are part of the program.
    pub(crate) stay_uncalled: Vec<u32>,
    pub(crate) stack_limit: usize,
    pub(crate) text: Text,
    pub(crate) known_names: u32,
    pub(crate) prelude: u32,
    pub(crate) files: Vec<File>,
    /// By the hash of the path.
    pub(crate) file_index: Vec<(u32, u32, Vec<u8>)>,
    pub(crate) include_dirs: Vec<Vec<u8>>,
    /// Those ahead of it are for names in quotation marks.
    pub(crate) first_plain_dir: i32,
    pub(crate) first_system_dir: i32,
    pub(crate) framework_dirs: Vec<Vec<u8>>,
    /// All but the one that is being read.
    pub(crate) tus: Vec<Option<Box<Tu>>>,
    pub(crate) link: Link,
    pub(crate) bodies: UVec<stmt::Body>,
    pub(crate) heads: Vec<stmt::Head>,
    pub(crate) templates: Vec<Arc<inline::Template>>,
    /// By the function, the tier and how the caller passes vectors.
    pub(crate) templates_for_callers:
        BTreeMap<(u32, bool, Features), Option<Arc<inline::Template>>>,
    pub(crate) templates_being_read: u32,
    /// Of all variables or of a set, which the linker defines.
    pub(crate) declares_bound: bool,
    /// For exceptions of floating point arithmetic.
    pub(crate) has_traps: bool,
    /// Another one than that at the start, for floating point numbers.
    pub(crate) sets_environment: bool,
    pub(crate) has_wide_vectors: bool,
    assumed: Vec<(u32, Assumed)>,
    pub(crate) has_assumed_wrongly: bool,
    pub(crate) learned_late: BTreeSet<Late>,
    pub(crate) has_to_start_over: bool,
    /// The name, and the definition if it is a plain one. See `variable_of_library`.
    pub(crate) definitions_for_library: BTreeSet<[u32; 2]>,
    /// By name: what has been defined in its place, unless that is common.
    pub(crate) values_for_library: BTreeMap<u32, u32>,
    pub(crate) is_reading_additions: bool,
    /// A packed structure may have some.
    pub(crate) misplaces_vectors: bool,
    pub(crate) intrinsics: Option<crate::intrinsic::Index>,
    pub(crate) generics: Option<crate::intrinsic::Index>,
    /// Zero if there is none.
    pub(crate) features_of_machine: Features,
    pub(crate) has_always_inline: bool,
    pub(crate) has_what_has_to_return: bool,
    /// Some function may have to be inlined for the sake of its assembly, going by so much of the text.
    pub(crate) may_need_constants: bool,
    pub(crate) bytes_searched: usize,
    pub(crate) files_searched: usize,
    pub(crate) may_define_labels: Vec<u32>,
    pub(crate) statements_read: u32,
    pub(crate) spare: Vec<Ir>,
    pub(crate) statics: UVec<crate::decl::Static>,
    /// The symbol, the translation unit, the type.
    pub(crate) exported: UVec<[u32; 3]>,
    /// Where the code of the baseline starts, the symbol, the file.
    pub(crate) generated: Vec<(u64, u32, u32)>,
    pub(crate) generators: Generators,
    pub(crate) tier: tier::State,
    pub(crate) bytes_read: u64,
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
    fn link_with_libraries_ahead_of(&mut self, path: Option<&[u8]>) {
        for it in &self.options.libraries_of_flags {
            if it.ahead_of.as_deref() == path {
                self.link.objects.takes_all = it.is_whole;
                self.link.link_with(&it.name, None);
            }
        }
        self.link.objects.takes_all = false;
    }
    pub(crate) fn is_of_program(&self, path: &[u8]) -> bool {
        let is_in = |dirs: &[Vec<u8>]| dirs.iter().any(|it| path.starts_with(it));
        (is_in(&self.options.include_dirs) || !is_in(&self.options.system_include_dirs))
            && !path.starts_with(crate::pp::OWN_HEADERS)
    }
    fn mentions_asm(&self) -> bool {
        let mut own = self.files.iter().filter(|it| self.is_of_program(&it.path));
        own.any(|it| self.text.may_have(Word::Asm, it.start as usize, it.len))
    }
    pub(crate) fn optimizes_ahead(&self) -> bool {
        !self.link.runs_here()
    }
    pub(crate) fn generate(&mut self, ir: &mut Ir, f: &FnIr) {
        if self.optimizes_ahead() {
            for g in ir.symbols_named() {
                let g = self.link.aliased(g);
                self.link.syms[g].fl |= G_POINTED_TO;
            }
        }
        if self.link.reach.is_some() {
            // Its assembly may have labels by which to enter it.
            let has_to_stay =
                f.flags & FN_ADDS_TO_SET != 0 || !f.flags & (FN_ASM | FN_NO_TIER) == 0;
            let by = if has_to_stay { 0 } else { f.func };
            (ir.symbols_used().into_iter()).for_each(|g| self.link.note_use(by, g));
        }
        let (link, tuning) = (&mut self.link, &self.tuning);
        match self.options.target.arch {
            Arch::X64 => self.generators.x64.generate(ir, f, link, tuning),
            Arch::Arm64 => self.generators.arm64.generate(ir, f, link, tuning),
        }
        if f.flags & FN_ASM != 0 {
            self.complete_assembly(ir);
        }
        self.link.note_code_of(f.func);
    }
    #[cold]
    fn complete_assembly(&mut self, ir: &Ir) {
        for [n, at] in core::mem::take(&mut self.link.statements_placed) {
            let d = &ir.nodes[n];
            let labels = labels_of_asm(&ir.extra, d).iter();
            let labels: Vec<u32> = labels.map(|&l| self.place_of(ir, l)).collect();
            let given = &|place| match place {
                Place::OfLabel(i) => Place::InProgram(0, labels[i as usize]),
                Place::OfOperand(i) => {
                    let address = &ir.nodes[ir.extra[d.b + 1 + i]];
                    Place::Absolute((ir.vars[address.a].off + address.b as i32) as u64)
                }
                place => place,
            };
            (self.link).complete_statement(d.a, Surroundings { at, given });
        }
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
            KLONG if t.mt == I32 => ValueType::I32,
            KULONG if t.mt == I32 => ValueType::U32,
            KLONG | KLLONG => ValueType::I64,
            KULONG | KULLONG => ValueType::U64,
            KFLOAT => ValueType::F32,
            KDOUBLE | KLDOUBLE if t.mt == F64 => ValueType::F64,
            KPTR if self.kind(t.base) == KCHAR && t.base & Q_CONST != 0 => ValueType::String,
            KPTR if self.kind(t.base) == KSTRUCT => match self.name(self.t(t.base).len as u32) {
                b"NapiEnv" | b"napi_env__" => ValueType::NapiEnv,
                b"napi_value__" => ValueType::NapiValue,
                b"napi_callback_info__" => ValueType::NapiCallbackInfo,
                _ => ValueType::Pointer,
            },
            KPTR => ValueType::Pointer,
            _ => ValueType::Other,
        }
    }
    pub(crate) fn signature_for_export(&self, ty: Ty) -> Signature {
        let t = self.t(ty);
        // Without a prototype the caller promotes.
        let promote = |ty| match self.value_type(ty) {
            v if t.fl & TF_OLD == 0 => v,
            ValueType::F32 if self.t(ty).base == 0 => ValueType::F64,
            ValueType::Bool | ValueType::I8 | ValueType::U8 | ValueType::I16 | ValueType::U16 => {
                ValueType::I32
            }
            v => v,
        };
        Signature {
            result: match t.fl & TF_AS_ON_WINDOWS {
                0 => self.value_type(t.base),
                _ => ValueType::Other,
            },
            parameters: self
                .params
                .slice(t.first, t.first + t.nall)
                .iter()
                .map(|p| promote(p.ty))
                .collect(),
            is_variadic: t.fl & TF_VARIADIC != 0,
        }
    }
}

/// A program, and what it takes to go on compiling it while it runs.
///
/// `stack_limit` is the address below which the stack is not to grow while C is parsed. Three times as much has to lie below it as above.
pub struct Compiler {
    tu: Box<Tu>,
    interface: Interface,
}

impl Compiler {
    /// Without a machine to run on, the program is for `into_relocatable`.
    pub fn compile(
        host: Box<dyn Host>,
        options: Options,
        machine: Option<Machine>,
        sources: &[Source<'_>],
        stack_limit: usize,
    ) -> Result<Compiler, Diagnostic> {
        let (mut memory, mut ways) = (None, None);
        if let Some(it) = machine {
            memory = Some(it.memory);
            ways = Some((
                it.context,
                it.first_call,
                it.counter_ran_out,
                it.optimizes_meanwhile,
            ));
        }
        let mut g = Global {
            features_of_machine: ways.map_or(0, |_| features::of_this_machine()),
            link: Link::new(host, options.target, memory),
            expands_bodies: options.expands_what_is_skipped,
            resources: BTreeMap::new(),
            options,
            stack_limit,
            text: Text::new(),
            bodies: UVec::with_first(1, stmt::Body::NONE),
            statics: UVec::with_first(64, Default::default()),
            ..Global::default()
        };
        let o = &g.options;
        let inline: &[u8] = if o.has_inline_of_gnu89() {
            b"#define __GNUC_GNU_INLINE__ 1\n"
        } else {
            b"#define __GNUC_STDC_INLINE__ 1\n"
        };
        let ([arch, system], rest) = (o.target.macros(), include_bytes!("predefined.h"));
        let features = o.definitions_for_features();
        let first: &[u8] = match o.is_strict {
            true => b"\n#define __STRICT_ANSI__ 1\n",
            false => b"\n",
        };
        let [major, minor, patch] = o.version_of_bun;
        let version = major * 1_000_000 + minor * 1000 + patch;
        let version = format!("#define __BUNC__ {version}\n").into_bytes();
        let mut prelude = o.prelude();
        g.prelude = (g.text).add(&[
            first, arch, system, &features, rest, inline, &version, &prelude,
        ]);
        let mut own = vec![OWN_HEADERS.to_vec()];
        if o.target.follows_microsoft() {
            own.push([OWN_HEADERS, b"windows/"].concat());
        } else if o.target.system == System::MacOs {
            own.push([OWN_HEADERS, b"macos/"].concat());
        } else {
            own.push([OWN_HEADERS, b"linux/"].concat());
        }
        let of_system = |dirs| if o.no_system_headers { &[][..] } else { dirs };
        let with_slashes = |lists: &[&[Vec<u8>]]| -> Vec<Vec<u8>> {
            let slash = |dir: &[u8]| if dir.ends_with(b"/") { &b""[..] } else { b"/" };
            let dirs = lists.iter().copied().flatten();
            dirs.map(|dir| [dir, slash(dir)].concat()).collect()
        };
        // A directory is searched once, and as one of the system if it is that as well.
        let without_repeats = |all: Vec<Vec<u8>>, elsewhere: &[Vec<u8>]| {
            let is_new = |(i, it): &(usize, &Vec<u8>)| {
                !(all[..*i].iter().chain(elsewhere)).any(|other| other == *it)
            };
            Vec::from_iter(all.iter().enumerate().filter(is_new).map(|it| it.1.clone()))
        };
        let of_the_system = with_slashes(&[
            &o.first_system_include_dirs,
            &own,
            of_system(&o.system_include_dirs),
            &o.last_include_dirs,
        ]);
        let of_the_system = without_repeats(of_the_system, &[]);
        let [quoted, plain] = [&o.quote_include_dirs, &o.include_dirs]
            .map(|it| without_repeats(with_slashes(&[it]), &of_the_system));
        g.first_plain_dir = quoted.len() as i32;
        g.first_system_dir = (quoted.len() + plain.len()) as i32;
        g.include_dirs = [quoted, plain, of_the_system].concat();
        g.framework_dirs = with_slashes(&[&o.framework_dirs, of_system(&o.system_framework_dirs)]);
        let search = &mut g.link.search;
        search.first.clone_from(&o.library_dirs);
        search.of_frameworks.clone_from(&o.framework_dirs);
        search.of_system.clone_from(&o.system_library_dirs);
        search.prefers_archives = o.prefers_archives;
        g.link.rules = o.rules_for_linking;
        if o.target.arch == Arch::X64 {
            g.generators.x64.place_constants(&mut g.link);
        }

        g.note_mention(tidy(&mut prelude, 0, KindOfText::Usual, &mut Vec::new()));
        let mut files = Vec::with_capacity(sources.len());
        for &(mut source) in sources {
            let text;
            let (path, before) = (source.path, g.bytes_read);
            let could_not_read = || format!("could not read \"{}\"", lossy(path));
            g.link_with_libraries_ahead_of(Some(path));
            if g.options.language_of(path).is_none() {
                g.link.objects.takes_all = g.options.whole_archives.iter().any(|it| it == path);
                let bytes = source.contents.map(<[u8]>::to_vec);
                let bytes = bytes.or_else(|| g.link.read_file(path));
                match g.link.add_file(path, bytes.ok_or_else(could_not_read)?) {
                    Ok(()) => continue,
                    Err(bytes) => text = bytes,
                }
                source.contents = Some(&text);
            }
            let file = g.open_source(source).ok_or_else(could_not_read)?;
            g.open_parts_of(file);
            files.push((file, (g.bytes_read - before) as u32, g.link.next_position()));
        }
        g.link_with_libraries_ahead_of(None);
        for name in &g.options.libraries {
            if !g.link.link_with(name, None) {
                return Err(format!("could not load the library \"{}\"", lossy(name)).into());
            }
        }
        g.link.spares_thread_locals = g.options.spares_thread_locals;
        if g.options.spares_what_is_unused || g.optimizes_ahead() {
            g.link.reach = Some(Box::default());
        }
        g.link.spares_red_zone = g.options.features & crate::features::NO_RED_ZONE != 0;
        if let Some((context, first_call, counter_ran_out, optimizes_meanwhile)) = ways {
            g.lazy = g.options.needs_optimizer_to_link
                || (g.bytes_read > MOST_BYTES_COMPILED_AT_ONCE && g.options.asked_for.is_empty());
            g.tuning.counts = true;
            g.tuning.optimizes_after = g.options.optimizes_after;
            g.tuning.turns_per_node = if optimizes_meanwhile { 100 } else { 400 };
            g.link.first_call = g.link.way_into_compiler(context, first_call, true);
            g.link.counter_ran_out = g.link.way_into_compiler(context, counter_ran_out, false);
        } else {
            g.tuning = Tuning::WHEN_IT_RUNS_ELSEWHERE;
            g.lazy = g.optimizes_ahead();
        }

        let bytes = files.first().map_or(0, |it| it.1);
        let mut compiler = Compiler {
            tu: Tu::new(g, Ir::with_room(), bytes),
            interface: Interface::default(),
        };
        for i in 0.. {
            let tu = &mut compiler.tu;
            for path in core::mem::take(&mut tu.g.link.objects.to_assemble) {
                let file = tu.g.open_file(&path);
                files.extend(file.map(|file| (file, 0, tu.g.link.next_position())));
            }
            let Some(&(file, bytes, position)) = files.get(i) else {
                break;
            };
            if i != 0 {
                let (g, ir) = (core::mem::take(&mut tu.g), core::mem::take(&mut tu.ir));
                let before = core::mem::replace(tu, Tu::new(g, ir, bytes));
                tu.g.tus[i - 1] = Some(before);
            }
            (tu.position, tu.g.link.position) = (position, position);
            tu.start_main(file);
            let result = match tu.g.options.language_of(&tu.g.files[file as usize].path) {
                None | Some(Language::C) => tu.translation_unit(),
                Some(language) => tu.file_of_assembly(language == Language::Assembly),
            };
            tu.report_with_remedy(result)?;
        }
        let result = compiler.tu.link_program();
        compiler.interface = compiler.tu.report_with_remedy(result)?;
        Ok(compiler)
    }

    /// Returns the address of the function.
    pub fn first_call(&mut self, function: u32, stack_limit: usize) -> Result<u64, Diagnostic> {
        self.tu.g.stack_limit = stack_limit;
        let result = self.tu.settle(function);
        self.tu.report(result)
    }

    /// So that it gets by without the compiler. False if that takes all that is left.
    pub fn expect_handler(&mut self, at: usize, stack_limit: usize) -> Result<bool, Diagnostic> {
        self.tu.g.stack_limit = stack_limit;
        let result = self.tu.compile_what_handler_calls(at as u64);
        self.tu.report(result)
    }

    pub fn compile_what_is_left(&mut self, stack_limit: usize) -> Result<(), Diagnostic> {
        self.tu.g.stack_limit = stack_limit;
        let result = self.tu.compile_what_is_left();
        self.tu.report(result)
    }

    /// Returns the address of the code that runs the rest of the call, or zero.
    pub fn counter_ran_out(&mut self, at: &mut Interrupted<'_>) -> u64 {
        self.tu.heat(at)
    }

    /// Allocates nothing.
    pub fn count_again(&mut self, at: &Interrupted<'_>) {
        self.tu.count_again(at);
    }

    /// By the number that `Interrupted` has for the function.
    pub fn addresses_of_counters(&self) -> Vec<u64> {
        self.tu.addresses_of_counters()
    }

    pub fn has_work(&self) -> bool {
        self.tu.g.tier.has_work()
    }

    /// It has to be handed in before there is more.
    pub fn take_work(&mut self, stack_limit: usize) -> Result<Option<Work>, Diagnostic> {
        self.tu.g.stack_limit = stack_limit;
        let result = self.tu.take_work();
        self.tu.report(result)
    }

    pub fn hand_in(&mut self, work: Work, stack_limit: usize) -> Result<(), Diagnostic> {
        self.tu.g.stack_limit = stack_limit;
        let result = self.tu.hand_in(work);
        self.tu.report(result)
    }

    /// Of what the program defines.
    pub fn address_of(&mut self, name: &[u8]) -> Option<usize> {
        let l = &mut self.tu.g.link;
        let g = l.global(name, false);
        let is_object = l.syms[l.aliased(g)].fl & (G_FUNC | G_OF_OBJECT) != G_FUNC;
        let mut exports = self.tu.g.exported.all().iter();
        (l.defines(g) && (is_object || exports.any(|it| it[0] == g)))
            .then(|| l.final_address(g) as usize)
    }

    /// The name of the function whose code lies there, and the path of its file, which may be missing.
    pub fn function_at(&self, address: usize) -> Option<(&[u8], &[u8])> {
        let (g, l) = (&self.tu.g, &self.tu.g.link);
        let starts = (g.generated.iter().map(|it| (it.0, it.1)))
            .chain(g.tier.code_made())
            .chain(l.named_code().map(|it| (l.syms[it].addr, it)));
        let (_, found) = starts.filter(|it| it.0 <= address as u64).max()?;
        let generated = g.generated.iter().find(|it| it.1 == found);
        let file = generated.and_then(|it| g.files.get(it.2 as usize));
        Some((l.name(found), file.map_or(b"", |it| &it.path)))
    }

    pub fn take_interface(&mut self) -> Interface {
        core::mem::take(&mut self.interface)
    }

    /// The paths of all that has been read from the host.
    pub fn files(&self) -> Vec<Vec<u8>> {
        let files = self.tu.g.files.iter();
        files
            .filter(|file| !file.path.starts_with(OWN_HEADERS))
            .map(|file| file.path.clone())
            .chain(self.tu.g.link.objects.files.iter().map(|it| it.0.clone()))
            .collect()
    }

    /// Whether the files are the same, and the same are missing.
    pub fn has_been_made_of(&self, source: Source<'_>) -> bool {
        let (g, mut now) = (&self.tu.g, Vec::new());
        let is_same = |(path, known): &(Vec<u8>, u32)| {
            (g.link.read_file(path)).is_some_and(|bytes| hash(&bytes) == *known)
        };
        if !g.link.objects.files.iter().all(is_same) {
            return false;
        }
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
                    _ => g
                        .link
                        .host
                        .read_file(path, Sink::new(&mut now, &g.link.has_read_stream)),
                };
                tidy(&mut now, 0, g.options.kind_of_text(path), &mut Vec::new());
                g.files.get(*file as usize).map(|file| file.text(&g.text))
                    == exists.then_some(&now[..])
            })
    }

    /// Of a program that has been compiled without a machine.
    pub fn into_relocatable(self, role: crate::relocatable::Role) -> Vec<u8> {
        let keeps_names = !self.tu.g.options.leaves_out_names;
        crate::relocatable::write(self.tu.g.link, role, &self.interface, keeps_names)
    }
}

/// Of a function, by code that has been generated ahead of its definition.
pub(crate) enum Assumed {
    Features(Features),
    IsMissing,
    CanBeCalled,
}

impl Tu {
    pub(crate) fn assume(&mut self, g: u32, what: Assumed) {
        if !self.g.lazy && !self.g.link.sealed {
            self.g.assumed.push((g, what));
        }
    }
    fn check_what_has_been_assumed(&mut self) -> Res {
        for (g, what) in core::mem::take(&mut self.g.assumed) {
            self.g.has_assumed_wrongly = match what {
                Assumed::Features(it) => (self.features_of_body(g))
                    .is_some_and(|real| (real ^ it) & (features::AVX | features::AVX512F) != 0),
                Assumed::IsMissing => self.g.link.defines(g),
                Assumed::CanBeCalled => self.has_to_be_inlined(g)?,
            };
            if self.g.has_assumed_wrongly {
                let l = &mut self.g.link;
                l.fail(format!(
                    "unsupported: \"{}\" is called ahead of its definition, which tells how",
                    lossy(l.name(g))
                ));
                break;
            }
        }
        self.check_linking()
    }
    fn report<T>(&mut self, result: Res<T>) -> Result<T, Diagnostic> {
        result.map_err(|Failed| core::mem::take(&mut self.g.error))
    }
    fn report_with_remedy<T>(&mut self, result: Res<T>) -> Result<T, Diagnostic> {
        self.report(result).map_err(|mut error| {
            let g = &self.g;
            if let (Some(former), "unexpected end") = (&g.options.former_error, &*error.message) {
                // It was found by reading what has now been skipped.
                error = former.clone();
            }
            let is_missing = g.has_assumed_wrongly
                || error.message.starts_with("undefined ")
                || error.message.ends_with(" has to be constant");
            let shares = g.options.known_ahead.iter().any(Late::is_of_library);
            error.remedy = match is_missing {
                _ if g.link.has_read_stream.load(Relaxed) => None,
                _ if g.is_reading_additions => Some(Remedy::LeaveSkippedBodiesAlone),
                _ if !g.learned_late.is_empty() && (g.has_to_start_over || !shares) => {
                    Some(Remedy::KnowAhead(&g.options.known_ahead | &g.learned_late))
                }
                true if !g.options.needs_optimizer_to_link && !g.optimizes_ahead() => {
                    Some(Remedy::OptimizeToLink)
                }
                _ if !g.options.spares_what_is_unused
                    && !g.optimizes_ahead()
                    && error.message.starts_with("undefined symbol") =>
                {
                    Some(Remedy::SpareWhatIsUnused)
                }
                true if !g.options.reads_assembly_first
                    && !g.optimizes_ahead()
                    && !shares
                    && g.mentions_asm() =>
                {
                    Some(Remedy::ReadAssemblyFirst)
                }
                _ if !g.options.spares_thread_locals
                    && !shares
                    && error.message.starts_with("undefined thread-local") =>
                {
                    Some(Remedy::SpareThreadLocals)
                }
                false if !g.options.expands_what_is_skipped && !error.path.is_empty() => {
                    Some(Remedy::ExpandWhatIsSkipped)
                }
                _ => shares.then_some(Remedy::KeepVariablesFromLibrary),
            };
            error
        })
    }
    fn choose_among_weak_definitions(&mut self) {
        self.g.link.objects.has_chosen_among_weak = true;
        for it in core::mem::take(&mut self.g.link.provisional) {
            if self.g.link.defines(it.of) || self.g.values_for_library.contains_key(&it.of) {
                continue;
            }
            self.g.link.alias(it.of, it.stand_in);
            if it.sym == 0 {
                continue;
            }
            let (unit, ty) = (self.unit(it.tu), self.unit(it.tu).syms[it.sym].ty);
            if unit.kind(ty) == KFUNC {
                self.g.exported.push([it.of, it.tu, ty]);
            }
        }
    }
    fn share_variables_with_library(&mut self) -> Res {
        for (g, value) in core::mem::take(&mut self.g.values_for_library) {
            self.g.link.leave_to_library(g, value);
        }
        let (l, options) = (&self.g.link, &self.g.options);
        let defines = |name: &[u8]| {
            let g = l.find_global(name, hash(name));
            g != 0 && l.defines(g)
        };
        if !options.is_program
            || options.keeps_variables_from_library
            || l.has_read_stream.load(Relaxed)
            || !defines(b"main")
        {
            return Ok(());
        }
        // `optind` and its like may just be called that.
        let names: [&[u8]; 3] = [b"getopt", b"getopt_long", b"getopt_long_only"];
        let is_taken = |function: &[u8]| {
            !defines(function)
                && (function != names[0]
                    || (names.iter())
                        .any(|it| l.syms[l.find_global(it, hash(it))].is_named_by_object)
                    || self.is_mentioned_by_program(b"", &names[..1]))
        };
        let all = &self.g.definitions_for_library;
        let shared = all.iter().filter(|&&[g, defined]| {
            let mut same = all.iter().filter(|it| it[0] == g);
            l.aliased(g) == defined
                && l.variable_of_library(g).is_some_and(|it| is_taken(it.1))
                && same.all(|it| l.may_be_left_to_library(g, it[1]))
        });
        let news = shared.map(|it| Late::of_library(l.name(it[0])));
        let news = BTreeSet::from_iter(news.filter(|it| !options.known_ahead.contains(it)));
        if !news.is_empty() {
            (self.g.learned_late, self.g.has_to_start_over) = (news, true);
        }
        self.require_to_have_known()
    }
    /// The header has it once.
    fn is_mentioned_beside(&self, header: &[u8], name: &[u8]) -> bool {
        let find =
            |from: usize| Some(from + bun_highway::narrow::memmem(&self.g.text[from..], name)?);
        self.g.files.iter().any(|it| it.path.ends_with(header))
            && find(0).and_then(|at| find(at + 1)).is_some()
    }
    /// Which includes the header.
    fn is_mentioned_by_program(&self, header: &[u8], names: &[&[u8]]) -> bool {
        let g = &self.g;
        let mentions =
            |text| (names.iter()).any(|it| bun_highway::narrow::memmem(text, it).is_some());
        g.files.iter().any(|it| it.path.ends_with(header))
            && (g.files.iter()).any(|it| g.is_of_program(&it.path) && mentions(it.text(&g.text)))
    }
    /// If what nothing uses names what is missing.
    fn drop_exports_but(&mut self, asked_for: &[u32]) {
        if self.g.link.rules.drops_what_is_unused && self.g.options.needs_optimizer_to_link {
            let all = core::mem::take(&mut self.g.exported);
            let (l, names) = (&self.g.link, names_of_entry_points(self.g.options.target));
            let is_kept =
                |it: &&[u32; 3]| asked_for.contains(&it[0]) || names.contains(&l.name(it[0]));
            let kept = all.all().iter().filter(is_kept);
            kept.for_each(|&it| self.g.exported.push(it));
            self.g.to_check.clear();
            self.g.stay_uncalled.clear();
        }
    }
    fn export_main_of_object(&mut self) {
        let main = self.g.link.global(b"main", true);
        if self.g.link.syms[main].fl & G_OF_OBJECT != 0 {
            let ty = self.new_type(KFUNC, AGG, 1, 1, T_INT);
            self.export_once(main, ty);
        }
    }
    pub(crate) fn export_once(&mut self, g: u32, ty: Ty) {
        if !self.g.exported.all().iter().any(|it| it[0] == g) {
            self.g.exported.push([g, self.index, ty]);
        }
    }
    pub(crate) fn called_from_outside(&self) -> Vec<u32> {
        let listed = self.g.link.calls.iter().flatten().map(|it| it.of);
        let exported = self.g.exported.all().iter().map(|it| it[0]);
        listed.chain(exported).collect()
    }
    fn link_program(self: &mut Box<Tu>) -> Res<Interface> {
        self.require_to_have_known()?;
        self.g.link.add_given_objects();
        let asked_for: Vec<u32> = (self.g.options.asked_for.iter())
            .map(|name| self.g.link.global(name, false))
            .collect();
        self.drop_exports_but(&asked_for);
        if self.g.options.reads_assembly_first {
            self.look_for_asm_from_macros()?;
        }
        let (mut roots, mut is_read) = (self.called_from_outside(), BTreeSet::new());
        let to_find = self.g.options.names_to_find.iter();
        roots.extend(to_find.map(|it| self.g.link.global(it, false)));
        let (l, names) = (
            &mut self.g.link,
            names_of_entry_points(self.g.options.target),
        );
        let mut known = names.iter().map(|it| l.find_global(it, hash(it)));
        if self.g.options.is_program && !known.any(|it| it != 0 && l.defines(it)) {
            roots.push(l.global(b"main", true));
        }
        roots.extend(asked_for.iter().chain(&self.g.may_define_labels));
        self.take_members_for_what_is_used(roots, &mut is_read)?;
        self.g.link.place_common();
        self.choose_among_weak_definitions();
        self.check_what_has_been_assumed()?;
        self.share_variables_with_library()?;
        let masks: [&[u8]; 5] = [
            b"FE_NOMASK_ENV",
            b"__mxcsr",
            b"__control",
            b"__fpcr",
            b"_Fe_ctl",
        ];
        let names_masks = self.is_mentioned_by_program(b"fenv.h", &masks);
        let may_enable_traps = names_masks
            || self.is_mentioned_beside(b"fenv.h", b"feenableexcept")
            || (self.g.options.target.follows_microsoft()
                && self.is_mentioned_by_program(b"", &[b"controlfp", b"control87"]));
        self.g.has_traps |= self.is_mentioned_beside(b"mmintrin.h", b"_MM_SET_EXCEPTION_MASK");
        if may_enable_traps
            || self.g.declares_bound
            || self.g.link.may_walk_through_sets(&self.g.text)
        {
            self.check_what_has_been_named()?;
            self.take_members_for_what_is_used(self.called_from_outside(), &mut is_read)?;
            self.g.link.place_common();
            let first_unused = self.g.link.syms.n();
            self.g.has_traps |= self.g.link.global(b"feenableexcept", true) < first_unused
                || (names_masks && self.g.sets_environment);
        }
        let functions = self.g.link.functions_between_bounds();
        self.g.link.gather_sets();
        self.gather_functions(functions)?;
        self.export_main_of_object();
        let mut entries = Vec::new();
        if let Some(engine) = self.g.options.entries_for {
            entries = self.define_entries(engine)?;
            self.g.link.add_given_objects();
        }
        let mut named_early = Vec::new();
        if self.g.options.reads_assembly_first {
            let all = core::mem::take(&mut self.g.may_define_labels).into_iter();
            let all = Vec::from_iter(all.map(|g| [self.g.link.syms[g].body, g]));
            named_early = self.compile_what_others_count_on(all, false)?;
        }
        for f in core::mem::take(&mut self.g.may_define_labels) {
            let s = self.g.link.syms[f];
            let flags = match (self.g.optimizes_ahead(), s.body) {
                (false, _) => crate::ir::FN_NO_TIER,
                (_, 0) => 0,
                (_, body) => self.check_body_in_turn(body)?,
            };
            if s.fl & crate::link::G_LOCAL != 0 && self.lacks_constants(flags) {
                self.asm.take_back(0);
            } else if flags & crate::ir::FN_NO_TIER == 0 {
                self.asm.keep_changes(0);
                self.g.link.want(f);
            } else {
                self.asm.take_back(0);
                self.compile_if_skipped(f)?;
            }
        }
        for &g in &asked_for {
            self.g.link.define_ahead_of_host(g);
        }
        let is_complete =
            !self.g.lazy || !self.g.link.runs_here() || self.g.options.needs_optimizer_to_link;
        self.g.lazy &= !is_complete;
        if is_complete {
            let mut roots = self.called_from_outside();
            roots.extend(asked_for);
            roots.extend(entries.iter().filter(|&&it| it != 0));
            roots.retain(|&f| self.g.link.defines(f));
            if self.g.options.needs_optimizer_to_link {
                named_early.extend(&roots);
                self.leave_to_optimizer_what_names_missing_symbols(&named_early)?;
            }
            let l = &mut self.g.link;
            l.follow_uses_from(&roots);
            for f in roots {
                l.want(f);
                if l.runs_here() {
                    l.final_address(f);
                }
            }
            self.compile_what_is_used()?;
            self.check_what_is_unused()?;
            self.compile_what_is_used()?;
        }
        self.finish_linking()?;
        let l = &mut self.g.link;
        l.register_frames_of_objects();
        let lists =
            [When::AtStart, When::AtEnd, When::ForEachThread].map(|it| l.calls_in_order(it));
        l.objects.are_calls_listed = true;
        for it in lists.iter().flatten() {
            l.want(it.of);
            l.note_use(0, it.of);
        }
        if is_complete {
            self.compile_what_is_used()?;
        }
        self.finish_linking()?;
        let [constructors, destructors, callbacks_for_threads] = lists.map(|functions| {
            let (l, mut all) = (&mut self.g.link, Vec::new());
            for Call { of, turn, .. } in functions {
                let address = l.final_address(of);
                if l.syms[of].fl & G_FUNC != 0 {
                    all.push(address as usize);
                    continue;
                }
                let first = all.len();
                for at in (0..l.syms[of].size & !7).step_by(8) {
                    let listed = l.function_listed_at((address - l.base) as u32 + at);
                    all.extend(listed.map(|it| it as usize));
                }
                if turn.direction != Direction::AsListed {
                    all[first..].reverse();
                }
            }
            all
        });
        let mut interface = Interface {
            constructors,
            destructors,
            callbacks_for_threads,
            exports: Vec::with_capacity(self.g.exported.len()),
        };
        for i in 0..self.g.exported.n() {
            let [f, tu, ty] = self.g.exported[i];
            let signature = self.unit(tu).signature_for_export(ty);
            let l = &mut self.g.link;
            if !l.defines(f) {
                l.fail(format!("\"{}\" is defined, and an alias", lossy(l.name(f))));
            }
            // No name for a property that keeps its place among the others.
            if !str::from_utf8(l.name(f)).is_ok_and(|it| it.parse::<u32>().is_err()) {
                continue;
            }
            interface.exports.push(Export {
                name: l.name(f).to_vec(),
                address: l.final_address(f) as usize,
                entry: (entries.get(i as usize).filter(|&&it| it != 0))
                    .map(|&it| l.final_address(it) as usize),
                signature,
            });
        }
        self.finish_linking()?;
        self.g.link.refuse_addresses_in_code();
        self.g.link.make_unused_imports_optional();
        self.require_to_have_known()?;
        self.g.link.is_linked = true;
        Ok(interface)
    }
}
