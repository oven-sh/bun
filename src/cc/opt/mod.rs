//! The optimizing compiler.
/// Whether a change may be made. To find the one that is at fault, there is a limit on their number.
macro_rules! may {
    ($f:expr, $($what:tt)*) => {{
        #[cfg(debug_assertions)]
        let may = $crate::opt::debug::may($f.symbol, format_args!($($what)*));
        #[cfg(not(debug_assertions))]
        let may = true;
        may
    }};
}

mod alias;
mod alloc;
mod arm64;
mod bits;
mod borders;
mod build;
mod bytes;
mod calls;
mod cases;
mod cfg;
mod choices;
#[cfg(debug_assertions)]
pub(crate) mod debug;
mod entries;
mod facts;
mod fold;
mod frame;
mod func;
mod inline;
mod known;
mod layout;
mod library;
mod loads;
mod lower;
mod mir;
mod neighbours;
mod order;
mod place;
mod program;
mod proofs;
mod rename;
mod repair;
mod scalars;
mod splice;
mod stores;
mod sweep;
mod tails;
mod thread;
mod tidy;
mod traits;
mod unroll;
mod vectors;
#[cfg(debug_assertions)]
mod verify;
mod x86_64;

use crate::asm::{Encoder, OF_OPTIMIZER, Patterns};
use crate::features::Features;
use crate::ir::*;
use crate::link::*;
use crate::tier::{Reference, Save};
use cfg::Cfg;
use core::cell::Cell;
use func::*;
pub(crate) use library::{IS_THERE_WITH_AVX2, Library, library};
pub(crate) use program::{Kept, Outcome, compile_all, provide_for_refusal};
use sweep::Search;
use traits::{AsWritten, Summary, Traits};
use unroll::Aim;

/// A function as it has been read.
pub(crate) struct Input {
    pub(crate) ir: Ir,
    pub(crate) header: FnIr,
    /// Those whose address is taken.
    pub(crate) labels: Vec<u32>,
    /// The number of the loop at which it is entered, and the variable that has the frame of the baseline.
    pub(crate) place: u32,
    pub(crate) frame_that_is_left: u32,
    pub(crate) features: Features,
    pub(crate) wish: Wish,
    pub(crate) is_cold: bool,
    /// Its code is needed, whether these functions call it or not.
    pub(crate) is_root: bool,
    pub(crate) name: Name,
}

/// The start of it. A thread that has crashed reads it, so it is not on the heap.
#[derive(Copy, Clone)]
pub struct Name([u8; 63], u8);

impl Name {
    pub(crate) fn of(name: &[u8]) -> Name {
        let mut it = Name([0; _], 0);
        it.1 = name.len().min(it.0.len()) as u8;
        it.0[..it.1 as usize].copy_from_slice(&name[..it.1 as usize]);
        it
    }
    pub fn bytes(&self) -> &[u8] {
        &self.0[..self.1 as usize]
    }
}

thread_local! {
    static AT_WORK_ON: Cell<Option<Name>> = const { Cell::new(None) };
}

pub(crate) struct AtWork(Option<Name>);

impl AtWork {
    pub(crate) fn on(function: Name) -> AtWork {
        AtWork(AT_WORK_ON.replace(Some(function)))
    }
}

impl Drop for AtWork {
    fn drop(&mut self) {
        AT_WORK_ON.set(self.0);
    }
}

/// By this thread. The name is empty while it looks at several.
pub fn function_being_optimized() -> Option<Name> {
    AT_WORK_ON.get()
}

/// About being inlined.
#[derive(Copy, Clone, PartialEq)]
pub(crate) enum Wish {
    Never,
    None,
    Hinted,
}

pub(crate) struct Output {
    /// The tables of switches follow the code.
    pub(crate) bytes: Vec<u8>,
    pub(crate) size_of_code: u32,
    pub(crate) alignment: u32,
    pub(crate) references: Vec<Reference>,
    pub(crate) offsets_of_labels: Vec<u32>,
    pub(crate) literals: Vec<Vec<u8>>,
    pub(crate) prologue: Prologue,
    pub(crate) answers: Answers,
}

/// To `__builtin_constant_p`.
pub(crate) enum Answers {
    OfBaseline,
    /// And the code without them, if it may be needed.
    Better(Option<Box<Output>>),
}

/// What Windows is to be told of it.
pub(crate) enum Prologue {
    None,
    /// `UNWIND_INFO`, as far as it is about the frame.
    X64(Vec<u8>),
    Arm64 {
        end: u32,
        saves: Vec<Save>,
        bytes_of_home: u8,
    },
}

/// What all functions share.
#[derive(Copy, Clone)]
struct World<'a> {
    link: &'a Link,
    traits: &'a traits::Table,
    library: &'a Library,
    own_patterns: &'a Patterns,
    /// Not to keep what is passed to them, which is yet to be found out.
    trusts_callees: bool,
    learns_nothing: bool,
}

impl<'a> World<'a> {
    fn trusting(&self) -> World<'a> {
        World {
            trusts_callees: true,
            ..*self
        }
    }
    fn patterns_with(&self, number: u32) -> &'a Patterns {
        match number & OF_OPTIMIZER {
            0 => &self.link.patterns,
            _ => self.own_patterns,
        }
    }
    fn traits_of(&self, call: &Inst) -> Traits {
        let mut it = self.traits.at(call.callee());
        if call.x & CALL_TWICE != 0 {
            (it.reads_private, it.writes_private) = (!0, !0);
        }
        if self.trusts_callees {
            it.keeps &= traits::ELSEWHERE;
        }
        it
    }
    /// The baseline looks at all arguments, and leaves what has not been set as it is.
    fn is_optimized(&self, function: u32) -> bool {
        !self.link.runs_here() || self.link.syms[function].fl & G_OPTIMIZED != 0
    }
    fn result_of(&self, call: &Inst) -> Option<Known> {
        let (known, ty) = self.traits_of(call).result?;
        (ty == call.ty && (self.is_optimized(call.a) || !self.link.defines(call.a)))
            .then_some(known)
    }
    fn private_bit(&self, symbol: u32) -> u64 {
        (self.traits.flags(symbol) & traits::IS_PRIVATE != 0) as u64
            * traits::bit_of_private(symbol)
    }
    fn is_unchanging(&self, symbol: u32) -> bool {
        let (l, it) = (self.link, &self.link.syms[symbol]);
        symbol == 0
            || it.fl & G_CONSTANT != 0
            || self.traits.flags(symbol) & traits::IS_NEVER_WRITTEN != 0
            || (it.fl & (G_DEFINED | G_FUNC | G_OF_OBJECT) == G_DEFINED
                && matches!(area_of((it.addr - l.base) as u32), CONSTANTS | FIXED))
    }
    /// Of a variable that is sure to exist.
    fn size_of(&self, symbol: u32) -> Option<u32> {
        let it = &self.link.syms[symbol];
        (it.fl & (G_DEFINED | G_FUNC | G_OF_OBJECT) == G_DEFINED && it.size != 0).then_some(it.size)
    }
    fn is_aligned(&self, symbol: u32, offset: i32, to: u64) -> bool {
        let it = &self.link.syms[symbol];
        it.fl & (G_DEFINED | G_FUNC) == G_DEFINED
            && it.addr != 0
            && it.addr.wrapping_add(offset as u64).is_multiple_of(to)
    }
    fn about(&self, symbol: u32) -> u8 {
        let is_constant = self.link.syms[symbol].fl & G_CONSTANT != 0;
        (self.link.may_be_null(symbol) as u8 * MAY_BE_NULL) | (is_constant as u8 * IS_CONSTANT)
    }
    /// What goes into `x` of a call. None if it cannot be called by its name.
    fn manner_of_call(&self, callee: u32, caller: u32) -> Option<u8> {
        let l = self.link;
        let is_near = (!l.runs_here() && l.defines(callee))
            || callee == caller
            || l.syms[callee].fl & G_OPTIMIZED != 0;
        (l.syms[callee].fl & G_FUNC != 0).then_some(if is_near { 0 } else { THROUGH_WORD })
    }
    /// Where the address points, and how many bytes lie there to which nothing ever writes.
    fn place_of_constant(&self, f: &Func, address: V) -> Option<(u32, u32)> {
        let (base, offset) = f.parts_of_address(address);
        let (d, l) = (f.at(base), self.link);
        match d.a {
            _ if d.op != GADDR => None,
            0 => {
                let at = u32::try_from(d.imm().wrapping_add(offset))
                    .ok()
                    .filter(|&it| l.holds_literals(it, 0))?;
                Some((at, l.end_of_literals_at(at) - at))
            }
            g if self.is_unchanging(g) && l.syms[g].fl & G_HOLDS_ADDRESSES == 0 => {
                let offset = u32::try_from(offset).ok()?;
                let room = l.syms[g].size.checked_sub(offset)?;
                Some(((l.syms[g].addr - l.base) as u32 + offset, room))
            }
            _ => None,
        }
    }
    /// There may be fewer.
    fn constant_bytes(&self, f: &Func, address: V, most: u32) -> Option<Vec<u8>> {
        let (at, room) = self.place_of_constant(f, address)?;
        let mut bytes = vec![0; room.min(most).min(4096) as usize];
        self.link.read(at, &mut bytes);
        Some(bytes)
    }
    /// What a load yields, if nothing ever writes there.
    fn constant_at(&self, f: &mut Func, load: &Inst) -> Option<V> {
        let (l, size) = (self.link, MT_SIZE[load.x as usize] as u32);
        if load.fl & (VOLATILE | IN_ORDER) != 0 || load.x == F80 {
            return None;
        }
        let at = self
            .place_of_constant(f, load.a)
            .filter(|it| it.1 >= size)?
            .0;
        let mut bytes = [0; 64];
        l.read(at, &mut bytes[..size as usize]);
        let low = i64::from_le_bytes(*crate::util::chunk(&bytes, 0));
        Some(match load.x {
            I8 => f.int(I32, low as i8 as i64),
            I16 => f.int(I32, low as i16 as i64),
            U8 | U16..=I64 => f.int(load.ty, low),
            F32 | F64 => f.float(load.ty, low as u64),
            _ => f.vector_of_bytes(load.ty, &bytes[..size as usize]),
        })
    }
}

/// Runs a pass, after which the function may be looked at.
macro_rules! pass {
    ($f:expr, $world:expr, $name:literal, $run:expr) => {{
        let result = $run;
        #[cfg(debug_assertions)]
        debug::show_function($f, $world, $name);
        result
    }};
}
/// One that can be left out. True if it has changed something.
macro_rules! optional {
    ($f:expr, $world:expr, $name:literal, $run:expr) => {{
        #[cfg(debug_assertions)]
        let runs = !debug::skips($name);
        #[cfg(not(debug_assertions))]
        let runs = true;
        runs && pass!($f, $world, $name, $run)
    }};
}

#[derive(Copy, Clone, PartialEq)]
enum Phase {
    Early,
    /// Blocks are copied to save branches.
    Straightens,
}

/// `c` may be out of date.
fn simplify(f: &mut Func, mut c: Cfg, world: &World<'_>, phase: Phase) -> Cfg {
    let straightens = phase == Phase::Straightens;
    for _ in 0..if straightens { 8 } else { 4 } {
        c = c.renewed(f);
        if tidy::shape_loops(f, &c) {
            c = Cfg::of(f);
        }
        let search = match straightens {
            true if core::mem::replace(&mut f.has_been_searched, true) => Search::WhereThereAreNews,
            true => Search::Everywhere,
            false => Search::Nowhere,
        };
        let (mut has_more, shortcuts) =
            pass!(f, world, "sweep", sweep::sweep(f, &c, world, false, search));
        let fits = c.fits(f);
        if fits
            && optional!(
                f,
                world,
                "thread",
                thread::take_shortcuts(f, &c, &shortcuts)
            )
        {
            continue;
        }
        let new_order = (!fits).then(|| f.what_is_reached().order);
        let order = new_order.as_ref().unwrap_or(&c.order);
        let has_news = f.count_uses(order);
        #[cfg(debug_assertions)]
        verify::verify(f);
        has_more |= pass!(f, world, "tidy", tidy::tidy(f, order, &c)) | !fits;
        has_more |= straightens
            && optional!(
                f,
                world,
                "choices",
                choices::save_branches(f, order, &c, world)
            );
        if !(has_more || (has_news && f.fold_again(world))) {
            return c;
        }
    }
    settle(f, c, world, false)
}

/// Leaves the blocks as they are, as far as possible.
fn settle(f: &mut Func, c: Cfg, world: &World<'_>, is_late: bool) -> Cfg {
    let c = c.renewed(f);
    pass!(
        f,
        world,
        "sweep",
        sweep::sweep(f, &c, world, is_late, Search::Nowhere)
    );
    let c = c.renewed(f);
    f.count_uses(&c.order);
    #[cfg(debug_assertions)]
    verify::verify(f);
    c
}

const MOST_NESTED_LOOPS: u32 = 64;

fn begin(input: &Input, world: &World<'_>) -> Option<(Func, Cfg)> {
    let mut whole = build::build(input, world)?;
    let f = &mut whole;
    let c = Cfg::of(f);
    if c.loops.iter().any(|it| it.depth > MOST_NESTED_LOOPS) {
        return None;
    }
    if f.flags & FN_TWICE != 0 {
        rename::keep_in_memory_what_is_needed_twice(f, &c);
    }
    f.keep_in_memory_what_may_not_fit(&c);
    pass!(f, world, "built", ());
    pass!(f, world, "rename", rename::rename(f, &c));
    Some((whole, c))
}

/// None if that is left to the baseline.
fn prepare(input: &Input, world: &World<'_>) -> Option<(Func, Cfg, AsWritten)> {
    #[cfg(debug_assertions)]
    if debug::is_left_out(input.header.func, world) {
        return None;
    }
    let (mut f, mut c) = begin(input, world)?;
    let f = &mut f;
    let mut written = match world.link.runs_here() {
        true => AsWritten::of(f, &c, world),
        false => AsWritten::default(),
    };
    if c.is_irreducible
        && optional!(
            f,
            world,
            "entries",
            entries::join_entries(f, &c, MOST_NESTED_LOOPS)
        )
    {
        c = Cfg::of(f);
    }
    pass!(f, world, "describe", f.describe_calls(&c, world));
    f.move_proofs(&c);
    f.forget_what_is_proven();
    let c = simplify(f, c, world, Phase::Early);
    let c = save_calls(f, c, world, Phase::Early);
    let c = split_slots(f, c, world, Phase::Early);
    cfg::find_cold_blocks(f, &c);
    if f.has_made_up_values && world.link.runs_here() {
        let (again, c) = begin(input, world)?;
        let (again, c) = compact(&again, &c);
        written.in_full = Some(Summary::of(&again, &c, AsWritten::default(), world));
    }
    let (f, c) = compact(f, &c);
    Some((f, c, written))
}

fn split_slots(f: &mut Func, mut c: Cfg, world: &World<'_>, phase: Phase) -> Cfg {
    for _ in 0..4 {
        if !optional!(f, world, "scalars", scalars::split_slots(f, &c)) {
            break;
        }
        pass!(f, world, "rename", rename::rename(f, &c));
        c = simplify(f, c, world, phase);
    }
    c
}

fn save_calls(f: &mut Func, c: Cfg, world: &World<'_>, phase: Phase) -> Cfg {
    match optional!(
        f,
        world,
        "calls",
        calls::simplify_calls(f, &c, world, phase != Phase::Early)
    ) {
        true => simplify(f, c, world, phase),
        false => c,
    }
}

fn save_loads(f: &mut Func, mut c: Cfg, world: &World<'_>) -> Cfg {
    for _ in 0..2 {
        if !optional!(f, world, "loads", loads::save_loads(f, &c, world)) {
            break;
        }
        c = simplify(f, c, world, Phase::Straightens);
        c = save_calls(f, c, world, Phase::Straightens);
        c = split_slots(f, c, world, Phase::Straightens);
    }
    c
}

fn save_stores(f: &mut Func, mut c: Cfg, world: &World<'_>) -> Cfg {
    if optional!(f, world, "promote", stores::keep_in_variables(f, &c, world)) {
        pass!(f, world, "rename", rename::rename(f, &c));
        c = simplify(f, c, world, Phase::Early);
    }
    if optional!(f, world, "stores", stores::remove_dead_stores(f, &c, world)) {
        c = simplify(f, c, world, Phase::Early);
    }
    c
}

/// True if any have been written to a known place on the stack.
fn keep_vectors_in_registers(f: &mut Func, mut c: Cfg, world: &World<'_>) -> (Cfg, bool) {
    let is_meant = |&v: &V| {
        let d = f.at(v);
        d.op == STORE
            && d.x >= F32
            && f.at(f.parts_of_address(d.a).0).op == SLOT
            && (d.x > F80 || f.at(d.b).op == BITCAST)
    };
    if !(c.order.iter()).any(|&b| f.block(b).insts.iter().any(is_meant)) {
        return (c, false);
    }
    c = split_slots(f, c, world, Phase::Early);
    c = save_loads(f, c, world);
    (save_stores(f, c, world), true)
}

fn join_bytes(f: &mut Func, c: Cfg, world: &World<'_>, is_late: bool) -> Cfg {
    match optional!(f, world, "bytes", bytes::join_bytes(f, &c, world, is_late)) {
        true => simplify(f, c, world, Phase::Early),
        false => c,
    }
}

fn unroll(f: &mut Func, mut c: Cfg, world: &World<'_>, aim: Aim) -> (Cfg, bool) {
    if !optional!(f, world, "unroll", unroll::unroll_loops(f, &c, world, aim)) {
        return (c, false);
    }
    c = simplify(f, c, world, Phase::Straightens);
    c = split_slots(f, c, world, Phase::Straightens);
    (save_loads(f, c, world), true)
}

fn compact(f: &Func, c: &Cfg) -> (Func, Cfg) {
    let mut f = f.compacted(c);
    let c = Cfg::of(&mut f);
    f.count_uses(&c.order);
    f.take_for_swept(&c);
    (f, c)
}

/// All that is as good for those who inline the function. Returns what that costs them as well, if they still can.
fn improve<'a>(
    mut f: Func,
    world: &World<'_>,
    callee_named: &dyn Fn(u32) -> Option<&'a inline::Callee>,
) -> (Func, Option<i32>) {
    use Phase::*;
    let f = &mut f;
    let mut c = Cfg::of(f);
    if pass!(f, world, "describe", f.describe_calls(&c, world)) || f.has_had_news {
        c = simplify(f, c, world, Early);
    }
    let room = f.most_bytes_of_slots();
    for _ in 0..3 {
        cfg::find_cold_blocks(f, &c);
        if !optional!(
            f,
            world,
            "inline",
            inline::inline_calls(f, &c, world, callee_named, room)
        ) {
            break;
        }
        c = simplify(f, c, world, Early);
        if pass!(f, world, "describe", f.describe_calls(&c, world)) {
            c = simplify(f, c, world, Early);
        }
        c = save_calls(f, c, world, Early);
        c = split_slots(f, c, world, Early);
    }
    if optional!(f, world, "recursion", tails::save_recursion(f, &c, world)) {
        c = simplify(f, c, world, Early);
    }
    let may_be_inlined = f.can_be_inlined(&c);
    if pass!(f, world, "unknown", f.say_what_is_unknown(may_be_inlined)) {
        c = simplify(f, c, world, Early);
        c = split_slots(f, c, world, Early);
    }
    if optional!(f, world, "calls", calls::simplify_calls(f, &c, world, true)) || c.order.len() > 2
    {
        c = simplify(f, c, world, Straightens);
    }
    if optional!(f, world, "rotate", thread::rotate_loops(f, &c)) {
        c = simplify(f, c, world, Straightens);
    }
    c = save_loads(f, c, world);
    if optional!(f, world, "bits", bits::count_bits(f, &c)) {
        c = simplify(f, c, world, Straightens);
    }
    for _ in 0..3 {
        let has_changed;
        (c, has_changed) = unroll(f, c, world, Aim::FreeSlots);
        if !has_changed {
            break;
        }
    }
    c = save_stores(f, c, world);
    c = join_bytes(f, c, world, false);
    lower::narrow_loads(f);
    let (f, c) = compact(f, &c);
    let cost = f.can_be_inlined(&c).then(|| f.cost(&c));
    (f, cost)
}

/// What a thread keeps from one function to the next.
#[derive(Default)]
struct Tools {
    encoder: Encoder,
    patterns: Patterns,
}

fn finish(mut f: Func, world: &World<'_>, tools: &mut Tools) -> Option<Output> {
    let (f, Tools { encoder, patterns }) = (&mut f, tools);
    let mut c = Cfg::of(f);
    if !world.link.runs_here() {
        f.take_over_what_is_proven_on_entry(&c);
    }
    if pass!(f, world, "unknown", f.say_what_is_unknown(false)) {
        c = simplify(f, c, world, Phase::Straightens);
        c = split_slots(f, c, world, Phase::Straightens);
        c = save_loads(f, c, world);
        c = save_stores(f, c, world);
    }
    cfg::find_cold_blocks(f, &c);
    let mut has_lanes = false;
    for round in 0..4 {
        let has_vectors = optional!(
            f,
            world,
            "vectors",
            vectors::use_vectors(f, &c, world, patterns)
        );
        if has_vectors {
            c = simplify(f, c, world, Phase::Early);
        }
        let has_changed;
        (c, has_changed) = unroll(f, c, world, Aim::SaveBranches);
        has_lanes |= has_vectors;
        if has_changed {
            c = save_stores(f, c, world);
        } else if round == 0 {
            break;
        } else {
            lower::narrow_loads(f);
            (*f, c) = compact(f, &c);
            break;
        }
    }
    if has_lanes {
        (c, _) = keep_vectors_in_registers(f, c, world);
    }
    for _ in 0..3 {
        c = join_bytes(f, c, world, false);
        if !optional!(
            f,
            world,
            "rows",
            vectors::join_operations(f, &c, world, patterns)
        ) {
            break;
        }
        has_lanes = true;
        c = simplify(f, c, world, Phase::Early);
        let mut has_changed;
        (c, has_changed) = unroll(f, c, world, Aim::SaveBranches);
        if has_changed {
            c = save_stores(f, c, world);
        } else {
            (c, has_changed) = keep_vectors_in_registers(f, c, world);
        }
        if !has_changed {
            break;
        }
    }
    f.has_had_vectors = true;
    let reads_again =
        |it: &cfg::Loop| f.block(it.header).done & (READS_AGAIN | HAS_BEEN_WIDENED) == READS_AGAIN;
    let mut reads_again = c.loops.iter().any(reads_again);
    if optional!(f, world, "separate", thread::separate_short_turns(f, &c)) {
        c = simplify(f, c, world, Phase::Early);
        reads_again = true;
    }
    if reads_again {
        c = save_loads(f, c, world);
    }
    c = join_bytes(f, c, world, true);
    for _ in 0..has_lanes as u32 * 8 {
        if !optional!(f, world, "lanes", vectors::add_lanes_later(f, &c, patterns)) {
            break;
        }
        c = simplify(f, c, world, Phase::Early);
    }
    if pass!(f, world, "parts", vectors::take_out_lanes(f, patterns)) {
        c = settle(f, c, world, false);
    }
    if !f.is_arm64() && optional!(f, world, "masks", vectors::choose_by_masks(f, patterns)) {
        c = settle(f, c, world, false);
    }
    for _ in 0..f.is_arm64() as u32 * 4 {
        if !optional!(
            f,
            world,
            "join",
            vectors::join_instructions(f, &c, world, (patterns, encoder))
        ) {
            break;
        }
        c = settle(f, c, world, false);
    }
    if optional!(f, world, "targets", cases::look_up_targets_late(f, &c)) {
        c = settle(f, c, world, false);
    }
    if optional!(f, world, "cases", cases::fold_by_cases(f, &c)) {
        c = settle(f, c, world, false);
    }
    if f.is_arm64() && optional!(f, world, "chain", choices::chain_tests(f, &c)) {
        c = settle(f, c, world, false);
    }
    let world = &World {
        own_patterns: patterns,
        ..*world
    };
    _ = optional!(f, world, "order", order::order_terms(f, &c));
    pass!(f, world, "lower", lower::lower(f, &c, world));
    let c = settle(f, c, world, true);
    lower::forget_assumptions(f, &c);
    let c = f.drop_proofs(c);
    entries::find_ways_past_heads(f, &c);
    let c = c.renewed(f);
    f.find_blocks_with_avx2(&c, world.library[library::IF_AVX2 as usize]);
    _ = f.is_arm64() && optional!(f, world, "pairs", neighbours::find_partners(f, &c, world));
    let (select, emit) = match f.is_arm64() {
        true => (
            arm64::select as fn(_, _, _) -> _,
            arm64::emit as fn(_, _, _, _, _) -> _,
        ),
        false => (x86_64::select as _, x86_64::emit as _),
    };
    let f = &*f;
    let mut code = select(f, &c, world)?;
    let machine = if f.is_arm64() {
        arm64::machine(f, &code)
    } else {
        x86_64::machine(f)
    };
    #[cfg(debug_assertions)]
    debug::show_code(f, &code, world, "select");
    let allocation = alloc::allocate(&mut code, &machine)?;
    #[cfg(debug_assertions)]
    debug::show_code(f, &code, world, "allocate");
    #[cfg(debug_assertions)]
    alloc::check::check(&code, &machine, &allocation.names);
    emit(f, &mut code, &allocation, world, encoder)
}
