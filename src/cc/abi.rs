//! Where arguments and results go.
use crate::expr::*;
use crate::features::{AVX, AVX512F, Features};
use crate::ir::*;
use crate::target::Convention::{self, *};
use crate::target::System;
use crate::types::*;
use crate::util::align_up;
use crate::{Res, Tu};
use std::collections::BTreeMap;

// How an aggregate is passed. Up to 16 bytes: two bits for each eightbyte.
const CL_NONE: u8 = 0;
const CL_INT: u8 = 1;
const CL_SSE: u8 = 2;
// These only occur on the way.
const CL_X87: u8 = 3;
const CL_X87_UP: u8 = 4;
const CL_MEM: u8 = 5;
const CL_SSE_UP: u8 = 6;
/// Up to four floating point numbers or vectors of one type, each in a register: their number less one in two bits, and the type in three.
pub(crate) const ABI_FLOATS: u8 = 0x20;
/// Their `parts` are those of a copy in which each has four bytes.
pub(crate) const ABI_HALVES: u8 = ABI_FLOATS | 7 << 2;
pub(crate) const ABI_MEM: u8 = 0x40;
pub(crate) const ABI_X87: u8 = 0x41;
pub(crate) const ABI_X87_TWICE: u8 = 0x42;
const ABI_KNOWN: u8 = 0x80;
const IS_VECTOR: u8 = 0x80;

/// The offset and the type of what each register holds.
pub(crate) fn parts(abi: u8) -> impl Iterator<Item = (u32, u8)> + Clone {
    let (count, float) = if abi >= ABI_MEM {
        (0, VOID)
    } else if abi >= ABI_FLOATS {
        ((abi & 3) + 1, F32 + (abi >> 2 & 7) % 7)
    } else {
        (2, VOID)
    };
    (0..count).filter_map(move |i| match abi >> (i * 2) & 3 {
        _ if float != VOID => Some(((i * MT_SIZE[float as usize]) as u32, float)),
        CL_INT => Some((i as u32 * 8, I64)),
        CL_SSE => Some((i as u32 * 8, F64)),
        _ => None,
    })
}

pub(crate) fn parts_of_result(abi: u8) -> impl Iterator<Item = (u32, u8)> {
    let on_x87 = (ABI_X87..=abi).map(|it| ((it - ABI_X87) as u32 * 16, F80));
    parts(abi).chain(on_x87)
}

/// Their offsets and types.
pub(crate) fn pieces_to_copy(bytes: core::ops::Range<u32>) -> impl Iterator<Item = (i32, u8)> {
    let mut at = bytes.start;
    core::iter::from_fn(move || {
        let log = (bytes.end.checked_sub(at)?.checked_ilog2()?).min(3);
        at += 1 << log;
        Some(((at - (1 << log)) as i32, [U8, U16, I32, I64][log as usize]))
    })
}

type Classes = [u8; 8];
struct Known {
    /// By the number of the type and the offset.
    classes: BTreeMap<(u32, u32), Classes>,
    steps: Steps,
}

fn merge(a: u8, b: u8) -> u8 {
    match (a, b) {
        _ if a == b => a,
        (CL_NONE, it) | (it, CL_NONE) => it,
        (CL_MEM, _) | (_, CL_MEM) => CL_MEM,
        (CL_INT, _) | (_, CL_INT) => CL_INT,
        (CL_SSE, CL_SSE_UP) | (CL_SSE_UP, CL_SSE) => CL_SSE,
        _ => CL_MEM,
    }
}

pub(crate) enum Passed {
    NotAtAll,
    /// Each of the `parts` like a scalar.
    InRegisters(u8),
    OnStack(u32),
    /// The address of a copy, like a scalar.
    ByReference,
}

/// What the arguments have taken up so far.
#[derive(Copy, Clone)]
pub(crate) struct Places {
    pub(crate) gpr: u32,
    pub(crate) fpr: u32,
    pub(crate) stack: u32,
    /// The most that anything on the stack asks for.
    pub(crate) align: u32,
    gprs: u32,
    fprs: u32,
    /// One if an argument takes up its position in both kinds of registers.
    of_other_kind: u32,
    /// A bit for each type.
    in_fpr: u16,
    pub(crate) floats: Floats,
    /// What lies on the stack takes no more than its size.
    packs: bool,
    pub(crate) convention: Convention,
    /// That lie in the frame of the caller.
    pub(crate) lends_copies: bool,
    /// By position.
    numbers_of_gprs: [u8; 8],
}
/// Where floating point numbers go.
#[derive(Copy, Clone, PartialEq, Eq)]
pub(crate) enum Floats {
    OwnRegisters,
    LikeIntegers,
    BothWays,
}
/// What a caller leaves free ahead of the arguments on the stack.
pub(crate) const BYTES_OF_HOME_ON_WINDOWS: u32 = 32;

impl Places {
    pub(crate) fn new(convention: Convention) -> Places {
        let (gprs, fprs, stack) = match convention {
            SystemV => (6, 8, 0),
            WindowsX64 => (4, 4, BYTES_OF_HOME_ON_WINDOWS),
            Aapcs | AppleArm64 | WindowsArm64 => (8, 8, 0),
        };
        Places {
            gpr: 0,
            fpr: 0,
            stack,
            align: 0,
            gprs,
            fprs,
            of_other_kind: (convention == WindowsX64) as u32,
            floats: Floats::OwnRegisters,
            in_fpr: !(((convention == SystemV) as u16) << F80),
            packs: convention == AppleArm64,
            convention,
            lends_copies: false,
            numbers_of_gprs: [0, 1, 2, 3, 4, 5, 6, 7],
        }
    }
    /// For code generators that count the registers of System V.
    fn as_on_windows() -> Places {
        Places {
            numbers_of_gprs: [3, 2, 4, 5, 0, 0, 0, 0],
            ..Places::new(WindowsX64)
        }
    }
    #[cold]
    pub(crate) fn address_of_result(&mut self) -> u32 {
        if !matches!(self.convention, SystemV | WindowsX64) {
            return A_GPR | 8;
        }
        self.scalar(I64)
    }
    pub(crate) fn begin_call(&mut self, flags_of_function: u8) {
        match self.convention {
            WindowsArm64 if flags_of_function & TF_VARIADIC != 0 => {
                self.floats = Floats::LikeIntegers
            }
            WindowsX64 if flags_of_function & (TF_OLD | TF_VARIADIC) != 0 => {
                self.floats = Floats::BothWays
            }
            _ => {}
        }
    }
    /// On ARM64 Windows such a function puts the registers ahead of what is on the stack, and finds all of it there.
    pub(crate) fn begin_variadic_function(&mut self) {
        if self.convention == WindowsArm64 {
            (self.gprs, self.fprs, self.floats) = (0, 0, Floats::LikeIntegers);
        }
    }
    pub(crate) fn takes_vectors_for_integers(&self) -> bool {
        self.convention == WindowsArm64 && self.floats == Floats::LikeIntegers
    }
    /// The register for integers at the position that comes next.
    pub(crate) fn next_gpr(&self) -> Option<u32> {
        (self.gpr < self.gprs).then(|| A_GPR | self.numbers_of_gprs[self.gpr as usize] as u32)
    }
    /// What follows stands for `...`.
    pub(crate) fn begin_unnamed(&mut self) {
        if self.convention == AppleArm64 {
            (self.gpr, self.fpr, self.packs) = (self.gprs, self.fprs, false);
        }
        self.in_fpr &= !(1 << V256 | 1 << V512);
    }
    #[inline(always)]
    pub(crate) fn scalar(&mut self, mt: u8) -> u32 {
        if mt <= I64 {
            if self.gpr < self.gprs {
                self.gpr += 1;
                self.fpr += self.of_other_kind;
                return A_GPR | self.numbers_of_gprs[(self.gpr as usize - 1) & 7] as u32;
            }
        } else if self.in_fpr >> mt & 1 != 0 && self.fpr < self.fprs {
            self.fpr += 1;
            self.gpr += self.of_other_kind;
            return A_FPR | (self.fpr - 1);
        }
        self.on_stack(mt)
    }
    fn on_stack(&mut self, mt: u8) -> u32 {
        let size = MT_SIZE[mt as usize].max(if self.packs { 1 } else { 8 }) as u32;
        A_STACK | self.room(size, size) | if size < 4 { size * A_BYTE } else { 0 }
    }
    fn room(&mut self, size: u32, align: u32) -> u32 {
        let at = align_up(self.stack as u64, align as u64) as u32;
        self.align = self.align.max(align);
        self.stack = at.saturating_add(size).min(A_OFFSET);
        at
    }
    pub(crate) fn are_too_many(&self) -> bool {
        self.stack == A_OFFSET
    }
}

impl Tu {
    pub(crate) fn places(&self) -> Places {
        Places::new(self.convention)
    }
    pub(crate) fn places_for(&mut self, function: &Type) -> Res<Places> {
        if function.fl & TF_AS_ON_WINDOWS == 0 {
            return Ok(self.places());
        } else if self.is_wide(function.base)
            || self.is_quad(function.base)
            || self.t(function.base).mt == F80
        {
            return self.err_about("unsupported: with ms_abi a result of type", function.base);
        }
        Ok(Places::as_on_windows())
    }
    /// The one that is being read.
    pub(crate) fn convention_of_function(&self) -> Convention {
        match self.f.is_as_on_windows {
            true => WindowsX64,
            false => self.convention,
        }
    }
    #[inline(always)]
    pub(crate) fn following<T>(&mut self, it: Convention, work: impl FnOnce(&mut Tu) -> T) -> T {
        let own = core::mem::replace(&mut self.convention, it);
        let result = work(self);
        self.convention = own;
        result
    }
    /// Whatever `typedef` has made of it.
    fn canonical_alignment(&self, mut ty: Ty) -> u32 {
        while self.kind(ty) == KARRAY {
            ty = self.t(ty).base;
        }
        let t = self.t(ty);
        match t.fl & TF_ATOMIC != 0 && !self.g.options.target.is_linux() {
            true => t.align,
            false => self.types[t.origin].align,
        }
    }
    #[inline(always)]
    pub(crate) fn pass_vectors_as_with(&mut self, features: Features) {
        self.f.widest_register_in_calls =
            16 << ((features & AVX != 0) as u32 + (features & AVX512F != 0) as u32);
    }
    /// The classes of the eightbytes.
    fn classes_of(&self, ty: Ty, off: u32, known: &mut Known) -> Classes {
        let (t, follows_gcc) = (self.t(ty), self.g.options.target.is_linux());
        let (mut all, first) = ([CL_NONE; 8], (off / 8) as usize);
        let is_aggregate = matches!(t.kind, KSTRUCT | KUNION | KARRAY);
        if !(is_aggregate && follows_gcc || off.is_multiple_of(self.canonical_alignment(ty)))
            || (t.fl & TF_ATOMIC != 0 && !follows_gcc)
        {
            return [CL_MEM; 8];
        }
        match t.kind {
            KSTRUCT | KUNION | KARRAY => return self.classes_of_aggregate(ty, off, known),
            KCOMPLEX if t.size > 16 => return [CL_MEM; 8],
            KCOMPLEX => {
                let (real, size) = (self.classes_of(t.base, off, known), t.size as u32);
                let spills = follows_gcc && real[first] == CL_SSE && !off.is_multiple_of(8);
                let end = ((off + size).div_ceil(8) as usize).max(first + 1 + spills as usize);
                all[first..end.min(8)].fill(real[first]);
            }
            KLDOUBLE => [all[first], all[first + 1]] = [CL_X87, CL_X87_UP],
            KI128 | KU128 => [all[first], all[first + 1]] = [CL_INT; 2],
            KSOFT if t.mt == V128 => [all[first], all[first + 1]] = [CL_SSE, CL_SSE_UP],
            KFLOAT | KDOUBLE | KSOFT => all[first] = CL_SSE,
            KVECTOR if t.mt == AGG && t.size == 16 => {
                [all[first], all[first + 1]] = match follows_gcc {
                    true if self.is_int(t.base) => [CL_SSE, CL_SSE_UP],
                    true => return [CL_MEM; 8],
                    false => [CL_INT; 2],
                }
            }
            KVECTOR if t.mt == AGG && t.fl & TF_AS_FEATURES_ALLOW == 0 => return [CL_MEM; 8],
            KVECTOR if self.is_value_on_stack(ty) => return [CL_MEM; 8],
            KVECTOR if self.type_in_calls(ty) >= F32 => {
                all[first..first + (t.size as usize).div_ceil(8)].fill(CL_SSE_UP);
                all[first] = CL_SSE;
            }
            _ => all[first] = CL_INT,
        }
        all
    }
    fn classes_of_aggregate(&self, ty: Ty, off: u32, known: &mut Known) -> Classes {
        if let Some(&all) = known.classes.get(&(ty >> 2, off)) {
            return all;
        } else if !known.steps.take() {
            return [CL_MEM; 8];
        }
        let (t, follows_gcc) = (self.t(ty), self.g.options.target.is_linux());
        let eightbytes_of =
            |size: i64| (off / 8) as usize..(off as usize + size as usize).div_ceil(8);
        let (mut all, own) = ([CL_NONE; 8], eightbytes_of(t.size.max(0)));
        let mut add = |of: Classes| all = core::array::from_fn(|i| merge(all[i], of[i]));
        if t.size < 0 || (own.is_empty() && follows_gcc) {
            return all;
        } else if own.end > 8 {
            return [CL_MEM; 8];
        } else if t.kind == KARRAY && follows_gcc {
            let (one, taken) = (self.classes_of(t.base, off, known), self.t(t.base));
            let spills = taken.kind == KCOMPLEX && !off.is_multiple_of(8);
            let count = eightbytes_of(taken.size).len().max(1 + spills as usize);
            add(core::array::from_fn(|i| match own.contains(&i) {
                _ if one[0] == CL_MEM => CL_MEM,
                true => one[own.start + (i - own.start) % count],
                false => CL_NONE,
            }));
        } else if t.kind == KARRAY {
            let size = self.t(t.base).size as u32;
            if !off.is_multiple_of(self.t(t.base).align) {
                add([CL_MEM; 8]);
            }
            for i in 0..t.len as u32 * (size != 0) as u32 {
                add(self.classes_of(t.base, off + i * size, known));
            }
        } else if t.fl & TF_FLEXIBLE != 0 && !follows_gcc {
            add([CL_MEM; 8]);
        } else {
            for m in self.members.slice(t.first, t.first + t.n) {
                if !m.is_bf {
                    add(self.classes_of(m.ty, off + m.off, known));
                } else if t.kind == KUNION && follows_gcc {
                    add(self.classes_of_bits_in_union(m, off));
                } else if m.bfw != 0 && (m.name != 0 || follows_gcc) {
                    let bit = (off + m.off) * 8 + m.bfo as u32;
                    let range = bit / 64..(bit + m.bfw as u32).div_ceil(64);
                    add(core::array::from_fn(|i| {
                        range.contains(&(i as u32)) as u8 * CL_INT
                    }));
                }
            }
        }
        if !all.contains(&CL_MEM) {
            all[own.end..].fill(CL_NONE);
        }
        for i in own.start + 1..own.end {
            all[i] = match [all[i - 1], all[i]] {
                [CL_SSE | CL_SSE_UP, CL_SSE_UP] => CL_SSE_UP,
                [CL_X87, CL_X87_UP] => CL_X87_UP,
                [_, CL_X87_UP] if follows_gcc => CL_MEM,
                [_, CL_SSE_UP] => CL_SSE,
                [_, it] => it,
            };
        }
        let is_vector = |eightbytes: &[u8]| {
            eightbytes[0] == CL_SSE && eightbytes[1..].iter().all(|&it| it == CL_SSE_UP)
        };
        if all.contains(&CL_MEM) || (own.len() > 2 && !is_vector(&all[own])) {
            all = [CL_MEM; 8];
        }
        known.classes.insert((ty >> 2, off), all);
        all
    }
    /// GCC takes it for an integer of the smallest size that holds it.
    fn classes_of_bits_in_union(&self, m: &Member, off: u32) -> Classes {
        let size = match m.bfw {
            0 => self.t(m.ty).size as u32,
            width => (width as u32).div_ceil(8).next_power_of_two(),
        };
        let range = off / 8..(off + size).div_ceil(8);
        match off.is_multiple_of(size) {
            true => core::array::from_fn(|i| range.contains(&(i as u32)) as u8 * CL_INT),
            false => [CL_MEM; 8],
        }
    }
    /// Has nothing but padding.
    fn is_empty(&self, ty: Ty, steps: &mut Steps) -> bool {
        let t = self.t(ty);
        match t.kind {
            _ if !steps.take() => false,
            KARRAY => t.len == 0 || (t.len > 0 && self.is_empty(t.base, steps)),
            KSTRUCT | KUNION => (self.members.slice(t.first, t.first + t.n).iter())
                .all(|m| (m.is_bf && m.name == 0) || self.is_empty(m.ty, steps)),
            _ => false,
        }
    }
    /// The type and the number of the members, if all are floating point numbers of one type that leave no gap.
    fn floats_in(&self, ty: Ty, steps: &mut Steps) -> Option<(u8, i64)> {
        let t = self.t(ty);
        let (mut mt, mut count) = (VOID, 0);
        match t.kind {
            _ if !steps.take() => return None,
            _ if t.fl & TF_ATOMIC != 0 && self.convention != Aapcs => return None,
            KFLOAT..=KLDOUBLE | KSOFT => return Some((t.mt, 1)),
            KVECTOR if matches!(t.mt, F64 | V128) => return Some((t.mt | IS_VECTOR, 1)),
            KVECTOR if t.size == 16 && self.convention == Aapcs => {
                return Some((V128 | IS_VECTOR, 1));
            }
            KCOMPLEX => (mt, count) = (self.floats_in(t.base, steps)?.0, 2),
            KARRAY if t.len > 0 => {
                (mt, count) = self.floats_in(t.base, steps)?;
                count = count.checked_mul(t.len)?;
            }
            KSTRUCT | KUNION => {
                for m in self.members.slice(t.first, t.first + t.n) {
                    let has_length = self.kind(m.ty) != KARRAY || self.t(m.ty).len > 0;
                    if match self.convention {
                        Aapcs => m.is_bf && m.bfw == 0 && t.kind == KSTRUCT,
                        _ => (m.is_bf && m.bfw == 0) || (has_length && self.is_empty(m.ty, steps)),
                    } {
                        continue;
                    }
                    let (of, n) = self.floats_in(m.ty, steps)?;
                    if n == 0 {
                        continue;
                    } else if mt != VOID && of != mt {
                        return None;
                    }
                    mt = of;
                    count = if t.kind == KUNION {
                        count.max(n)
                    } else {
                        count + n
                    };
                }
            }
            _ => return None,
        }
        let size = MT_SIZE[(mt & !IS_VECTOR) as usize] as i64;
        (count <= 4 && count * size == t.size).then_some((mt, count))
    }
    /// How a struct, a union or an __int128 is passed.
    pub(crate) fn classify(&mut self, ty: Ty) -> u8 {
        let t = self.t(ty);
        if self.convention == WindowsX64 {
            let members = self.members.slice(t.first, t.first + t.n);
            let is_flexible = members.last().is_some_and(|m| self.t(m.ty).size < 0);
            return match t.size {
                1 | 2 | 4 | 8 if !is_flexible => CL_INT,
                _ => ABI_MEM,
            };
        } else if t.abi != 0 {
            return t.abi & !ABI_KNOWN;
        }
        let abi = if self.convention != SystemV {
            match self.floats_in(ty, &mut Steps::new()) {
                Some((U16, count @ 1..)) => ABI_HALVES | (count as u8 - 1),
                Some((mt, count @ 1..)) => {
                    ABI_FLOATS | ((mt & !IS_VECTOR) - F32) << 2 | (count as u8 - 1)
                }
                _ if t.kind == KVECTOR && t.size == 16 => ABI_FLOATS | (V128 - F32) << 2,
                _ if t.size == 0 => CL_NONE,
                _ if self.convention != Aapcs && self.is_empty(ty, &mut Steps::new()) => CL_NONE,
                _ if t.size > 16 => ABI_MEM,
                _ if t.size > 8 => CL_INT | CL_INT << 2,
                _ => CL_INT,
            }
        } else if t.size > 16 && self.takes_no_room_on_stack(ty) {
            CL_NONE
        } else if t.size > 16 && t.size != 32 && t.size != 64 {
            ABI_MEM
        } else {
            let mut known = Known {
                classes: BTreeMap::new(),
                steps: Steps::new(),
            };
            match self.classes_of(self.without_atomic(ty), 0, &mut known) {
                [CL_X87, CL_X87_UP, ..] => ABI_X87,
                [low @ ..=CL_SSE, CL_X87_UP, ..] => low | CL_SSE << 2,
                [CL_SSE, CL_SSE_UP, ..] => ABI_FLOATS | (V128 + (t.size / 32) as u8 - F32) << 2,
                [low @ ..=CL_SSE, high, ..] => low | high << 2,
                _ => ABI_MEM,
            }
        };
        if !(self.g.has_wide_vectors && matches!(self.t(ty).size, 32 | 64)) {
            self.tm(ty).abi = abi | ABI_KNOWN;
        }
        abi
    }
    fn takes_no_room_on_stack(&self, ty: Ty) -> bool {
        (self.t(ty).size <= 16 || self.g.options.target.is_linux())
            && self.is_empty(ty, &mut Steps::new())
    }
    #[cold]
    pub(crate) fn room_for_halves(&mut self) -> u32 {
        self.expr_scope();
        self.new_var(AGG, 16, 8)
    }
    /// Both addresses are simple, and each comes with the distance between the numbers.
    #[cold]
    pub(crate) fn move_halves(&mut self, abi: u8, to: (u32, i64), from: (u32, i64)) {
        for i in 0..=(abi & 3) as i64 {
            let (place, source) = (
                self.add_off(to.0, i * to.1),
                self.add_off(from.0, i * from.1),
            );
            let bits = self.load(U16, source, false);
            let s = self.store(if to.1 == 4 { I32 } else { U16 }, place, bits, false);
            self.eval(s);
        }
    }
    /// On x64 Windows an __int128 comes back in one vector register, which is left to the code generators.
    pub(crate) fn classify_result(&mut self, ty: Ty) -> u8 {
        if self.convention == WindowsX64 && self.is_wide(ty) {
            return CL_INT | CL_INT << 2;
        }
        let t = self.t(ty);
        if self.convention == SystemV && t.kind == KCOMPLEX && self.t(t.base).mt == F80 {
            self.f.flags |= FN_NO_TIER;
            return ABI_X87_TWICE;
        } else if t.kind == KVECTOR
            && t.size == 16
            && !matches!(self.convention, SystemV | WindowsX64 | Aapcs)
        {
            return CL_INT | CL_INT << 2;
        }
        self.classify(ty)
    }
    /// The type of the register in which a value is passed.
    pub(crate) fn type_in_calls(&self, ty: Ty) -> u8 {
        let t = self.t(ty);
        let system = self.g.options.target.system;
        match (t.kind, t.mt, self.convention) {
            (KSOFT, ..V128, _) => F32,
            (KVECTOR, ..=I32, SystemV) if self.is_half(t.base) && system != System::MacOs => F32,
            (KVECTOR, F64, SystemV | WindowsX64) if t.len == 1 && self.is_int(t.base) => {
                if matches!(system, System::MacOs | System::Windows) {
                    I64
                } else {
                    F64
                }
            }
            _ => t.mt,
        }
    }
    pub(crate) fn type_of_argument(&self, ty: Ty, places: &Places) -> u8 {
        match self.is_half(ty) && places.packs && places.fpr == places.fprs {
            true => U16,
            false => self.type_in_calls(ty),
        }
    }
    fn is_value_on_stack(&self, vector: Ty) -> bool {
        let t = self.t(vector);
        self.convention == SystemV
            && ((t.mt == F64 && self.kind(t.base) == KDOUBLE) || self.is_too_wide(t))
    }
    fn is_too_wide(&self, vector: &Type) -> bool {
        vector.fl & TF_AS_FEATURES_ALLOW != 0
            && vector.size > self.f.widest_register_in_calls as i64
    }
    /// Through an address that the caller passes.
    pub(crate) fn may_come_back_in_memory(&self, ty: Ty) -> bool {
        let t = self.t(ty);
        t.mt == AGG || (t.kind == KVECTOR && self.is_too_wide(t))
    }
    /// For a vector or a number of 16 bits, which is passed as a value of type `mt`.
    #[cold]
    pub(crate) fn place_of_rare_argument(&self, ty: Ty, mt: u8, places: &mut Places) -> u32 {
        match self.kind(ty) {
            KSOFT if mt == U16 => places.on_stack(mt),
            KVECTOR if self.is_value_on_stack(ty) => places.on_stack(mt),
            KVECTOR if self.convention == Aapcs && mt <= I32 && !self.is_int(self.t(ty).base) => {
                places.gpr = places.gprs;
                places.on_stack(mt)
            }
            _ => places.scalar(mt),
        }
    }
    /// Though it is a value, which comes back in a register.
    pub(crate) fn is_value_by_reference(&self, ty: Ty) -> bool {
        let t = self.t(ty);
        self.convention == WindowsX64
            && (t.mt == F80
                || self.is_quad(ty)
                || (t.kind == KVECTOR && t.mt > I64 && t.size > self.t(t.base).size))
    }
    /// A transparent union is passed like its first member, if it has one that can stand for it.
    pub(crate) fn passed_as(&self, ty: Ty) -> Ty {
        let t = self.t(ty);
        if t.kind != KUNION || t.fl & TF_TRANSPARENT == 0 || t.n == 0 {
            return ty;
        }
        let first = self.members[t.first];
        let it = self.t(first.ty);
        let is_alike = |m: &Member| self.t(m.ty).size == it.size && self.t(m.ty).align <= it.align;
        let is_fit = matches!(it.kind, KBOOL..=KU128 | KPTR | KSTRUCT)
            && match self.g.options.target.is_linux() {
                true => it.size == t.size && !self.only_wraps_what_is_no_integer(first.ty),
                false => self
                    .members
                    .slice(t.first, t.first + t.n)
                    .iter()
                    .all(is_alike),
            };
        if is_fit && !first.is_bf {
            first.ty & !3
        } else {
            ty
        }
    }
    fn only_wraps_what_is_no_integer(&self, mut ty: Ty) -> bool {
        loop {
            let t = self.t(ty);
            let fills = |m: &&Member| !m.is_bf && self.t(m.ty).size == t.size;
            ty = match t.kind {
                KSTRUCT => match self
                    .members
                    .slice(t.first, t.first + t.n)
                    .iter()
                    .find(fills)
                {
                    Some(it) if t.size != 0 => it.ty,
                    _ => return false,
                },
                KARRAY if t.len == 1 => t.base,
                kind => return !matches!(kind, KBOOL..=KU128 | KPTR | KARRAY | KUNION),
            };
        }
    }
    /// On the stack. An aggregate has been classified.
    fn alignment_of_argument(&self, ty: Ty, is_named: bool) -> u32 {
        let t = self.t(ty);
        let counts = if self.convention == WindowsX64 {
            8
        } else if self.convention == Aapcs && self.is_record(ty) {
            t.align_of_members as u32
        } else if self.convention != SystemV
            && (ABI_FLOATS..ABI_MEM).contains(&(t.abi & !ABI_KNOWN))
        {
            let part = parts(t.abi & !ABI_KNOWN).fold(8, |_, it| MT_SIZE[it.1 as usize] as u32);
            match is_named || self.convention != AppleArm64 {
                true => part,
                false => part.min(t.align),
            }
        } else {
            self.canonical_alignment(ty)
        };
        let most = if self.convention == SystemV {
            u32::MAX
        } else {
            16
        };
        counts.clamp(8, most)
    }
    /// Where floating point numbers go like integers.
    fn classify_by_size(&mut self, ty: Ty) -> u8 {
        match (self.classify(ty), self.t(ty).size) {
            (CL_NONE, _) => CL_NONE,
            (ABI_MEM, _) | (_, 17..) => ABI_MEM,
            (_, 9..) => CL_INT | CL_INT << 2,
            _ => CL_INT,
        }
    }
    pub(crate) fn pass(&mut self, p: &mut Places, ty: Ty) -> Passed {
        let abi = match p.floats {
            Floats::LikeIntegers => self.classify_by_size(ty),
            _ => self.classify(ty),
        };
        let t = self.t(ty);
        if abi == CL_NONE {
            return Passed::NotAtAll;
        }
        if abi == ABI_MEM && p.convention != SystemV {
            return Passed::ByReference;
        }
        let mut size = align_up(t.size as u64, 8);
        let mut align = self.alignment_of_argument(ty, p.packs);
        let gprs = parts(abi).filter(|part| part.1 == I64).count() as u32;
        let fprs = parts(abi).count() as u32 - gprs;
        if p.takes_vectors_for_integers() {
            align = self.canonical_alignment(ty).clamp(8, 16);
        }
        if matches!(p.convention, Aapcs | WindowsArm64) && gprs != 0 && align == 16 {
            p.gpr += p.gpr & 1;
        }
        // It may begin in the last register and end on the stack.
        if p.takes_vectors_for_integers() && p.gpr < p.gprs {
            return Passed::InRegisters(abi);
        }
        if abi < ABI_MEM
            && p.gpr + gprs <= p.gprs
            && p.fpr + fprs <= p.fprs
            && parts(abi).all(|part| p.in_fpr >> part.1 & 1 != 0)
        {
            return Passed::InRegisters(abi);
        }
        if p.convention == SystemV && self.takes_no_room_on_stack(ty) {
            return Passed::NotAtAll;
        } else if p.convention != SystemV && gprs != 0 {
            p.gpr = p.gprs;
        } else if p.convention != SystemV {
            p.fpr = p.fprs;
        }
        if p.packs && fprs != 0 {
            (size, align) = (t.size as u64, t.size as u32 / fprs);
        } else if self.g.options.target.system == System::MacOs {
            size = size.max(8);
        }
        Passed::OnStack(p.room(size.min(A_OFFSET as u64) as u32, align))
    }

    /// Of `va_list`.
    pub(crate) fn type_of_unnamed_arguments(&mut self) -> Ty {
        if !matches!(self.convention, SystemV | Aapcs) {
            return self.ptr_to(T_CHAR);
        }
        let (address, first, mut off) = (self.t_voidp, self.members.n(), 0);
        let members: &[(&[u8], Ty)] = match self.convention {
            Aapcs => &[
                (b"__stack", address),
                (b"__gr_top", address),
                (b"__vr_top", address),
                (b"__gr_offs", T_INT),
                (b"__vr_offs", T_INT),
            ],
            _ => &[
                (b"gp_offset", T_UINT),
                (b"fp_offset", T_UINT),
                (b"overflow_arg_area", address),
                (b"reg_save_area", address),
            ],
        };
        for &(name, ty) in members {
            let name = self.intern_str(name);
            self.members.push(Member {
                name,
                ty,
                off,
                bfo: 0,
                bfw: 0,
                is_bf: false,
                unit: 0,
            });
            self.member_names.push(name);
            off += self.t(ty).size as u32;
        }
        let (size, n) = (off as i64, members.len() as u32);
        let tag = self.new_type(KSTRUCT, AGG, size, 8, 0);
        let t = self.tm(tag);
        (t.first, t.n, t.nall, t.fl) = (first, n, n, TF_HAS_POINTERS);
        if self.convention == Aapcs {
            self.tm(tag).abi = ABI_MEM | ABI_KNOWN;
            return tag;
        }
        let array = self.new_type(KARRAY, AGG, size, 8, tag);
        self.tm(array).len = 1;
        array
    }
    /// Where a function with variable arguments keeps the registers that may hold them.
    pub(crate) fn bytes_of_save_area(&self) -> u32 {
        match self.convention {
            SystemV => 6 * 8 + 8 * 16,
            Aapcs => 8 * 8 + 8 * 16,
            AppleArm64 | WindowsX64 | WindowsArm64 => 0,
        }
    }
    pub(crate) fn va_start(&mut self, ap: u32) {
        let (gprs, fprs, area) = (self.f.gprs as i64, self.f.fprs as i64, self.f.save_area);
        let frame = self.mk(FRAMEADDR, I64, 0x10, 0, 0, 0, 0);
        let stack = 16 + align_up(self.f.stack as u64, 8) as i64;
        let fields: &[(u8, i64, u32)] = match self.convention {
            SystemV => &[
                (I32, 0, self.iconst(I32, gprs * 8)),
                (I32, 4, self.iconst(I32, 48 + fprs * 16)),
                (I64, 8, self.add_off(frame, stack)),
                (I64, 16, self.laddr(area, 0)),
            ],
            Aapcs => &[
                (I64, 0, self.add_off(frame, stack)),
                (I64, 8, self.laddr(area, 64)),
                (I64, 16, self.laddr(area, 192)),
                (I32, 24, self.iconst(I32, (gprs - 8) * 8)),
                (I32, 28, self.iconst(I32, (fprs - 8) * 16)),
            ],
            WindowsX64 if gprs < 4 => &[(I64, 0, self.add_off(frame, stack - 32 + gprs * 8))],
            AppleArm64 | WindowsX64 | WindowsArm64 => &[(I64, 0, self.add_off(frame, stack))],
        };
        for &(mt, off, v) in fields {
            let a = self.add_off(ap, off);
            let s = self.store(mt, a, v, false);
            self.eval(s);
        }
    }
    fn va_arg_from_registers_of_system_v(&mut self, ap: u32, abi: u8, at: u32, other: u32) {
        let classes = [abi & 3, abi >> 2];
        let mut offsets = [0; 3];
        for (c, field, limit, step) in [(CL_INT, 0, 48, 8), (CL_SSE, 4, 176, 16)] {
            let n = classes.iter().filter(|&&x| x == c).count() as i64;
            if n != 0 {
                let a = self.add_off(ap, field);
                let v = self.load(I32, a, false);
                offsets[c as usize] = self.stash(v);
                let l = self.iconst(I32, limit - n * step);
                let x = self.cmp(C_A, offsets[c as usize], l);
                self.stmt(S_BRT, 0, x, other);
            }
        }
        let a = self.add_off(ap, 16);
        let area = self.load(I64, a, false);
        let area = self.stash(area);
        let tmp = if classes[1] != 0 {
            self.temp_agg(T_U128)
        } else {
            0
        };
        for (i, &c) in classes.iter().enumerate().filter(|x| *x.1 != 0) {
            let o = self.widen(offsets[c as usize], true);
            let from = self.bin(ADD, I64, area, o);
            let s = if tmp == 0 {
                self.set_var(at, from)
            } else {
                let (v, to) = (self.load(I64, from, false), self.laddr(tmp, i as i32 * 8));
                self.store(I64, to, v, false)
            };
            self.eval(s);
            offsets[c as usize] =
                self.add_off(offsets[c as usize], if c == CL_INT { 8 } else { 16 });
        }
        for (c, field) in [(CL_INT, 0), (CL_SSE, 4)] {
            if offsets[c as usize] != 0 {
                let a = self.add_off(ap, field);
                let s = self.store(I32, a, offsets[c as usize], false);
                self.eval(s);
            }
        }
        if tmp != 0 {
            let a = self.laddr(tmp, 0);
            let s = self.set_var(at, a);
            self.eval(s);
        }
    }
    fn va_arg_from_registers_of_aapcs(
        &mut self,
        ap: u32,
        abi: u8,
        align: i64,
        at: u32,
        other: u32,
    ) {
        let is_float = abi >= ABI_FLOATS;
        let (top, field, step) = if is_float { (16, 28, 16) } else { (8, 24, 8) };
        let (field, zero) = (self.add_off(ap, field), self.iconst(I32, 0));
        let offset = self.load(I32, field, false);
        let mut offset = self.stash(offset);
        let are_used_up = self.cmp(C_GE, offset, zero);
        self.stmt(S_BRT, 0, are_used_up, other);
        if !is_float && align == 16 {
            let (up, mask) = (self.add_off(offset, 15), self.iconst(I32, -16));
            let aligned = self.bin(AND, I32, up, mask);
            offset = self.stash(aligned);
        }
        let count = parts(abi).count() as i64;
        let next = self.add_off(offset, count * step);
        let next = self.store(I32, field, next, false);
        let do_not_suffice = self.cmp(C_GT, next, zero);
        self.stmt(S_BRT, 0, do_not_suffice, other);
        let top = self.add_off(ap, top);
        let (top, offset) = (self.load(I64, top, false), self.widen(offset, false));
        let mut from = self.bin(ADD, I64, top, offset);
        if is_float && count > 1 {
            let first = self.stash(from);
            self.expr_scope();
            let gathered = self.new_var(AGG, 64, 16);
            for (i, (mut off, mut mt)) in parts(abi).enumerate() {
                if abi >= ABI_HALVES {
                    (off, mt) = (off / 2, U16);
                }
                let a = self.add_off(first, i as i64 * step);
                let (v, to) = (self.load(mt, a, false), self.laddr(gathered, off as i32));
                let s = self.store(mt, to, v, false);
                self.eval(s);
            }
            from = self.laddr(gathered, 0);
        }
        let s = self.set_var(at, from);
        self.eval(s);
    }
    pub(crate) extern "C" fn va_arg(&mut self, ap: u32, ty: Ty) -> Res<Ex> {
        self.require_object_type(ty)?;
        let t = *self.t(ty);
        if t.kind == KVLA {
            return self.err_about("no argument is of type", ty);
        } else if self.passed_as(ty) != ty {
            let first = self.va_arg(ap, self.passed_as(ty))?;
            return Ok(Ex { ty, ..first });
        }
        let abi = match (self.type_in_calls(ty), self.convention) {
            _ if self.is_value_by_reference(ty) => ABI_MEM,
            _ if t.kind == KVECTOR && self.is_value_on_stack(ty) => ABI_MEM,
            (AGG, SystemV) => match self.classify(ty) {
                ABI_FLOATS..ABI_MEM if t.size == 16 => CL_SSE,
                ABI_FLOATS..ABI_MEM => ABI_MEM,
                abi => abi,
            },
            (AGG, WindowsArm64) => self.classify_by_size(ty),
            (AGG, _) => self.classify(ty),
            (..=I64, _) => CL_INT,
            (F80 | V256 | V512, SystemV) => ABI_MEM,
            (_, SystemV) => CL_SSE,
            (mt, _) => ABI_FLOATS | (mt - F32) << 2,
        };
        if abi == ABI_MEM && self.convention != SystemV {
            let address = self.va_arg(ap, self.t_voidp)?;
            let address = self.rv(address)?.n;
            return Ok(Ex {
                fl: X_TEMP,
                ..memx(address, ty)
            });
        }
        if abi == CL_NONE {
            self.eval(ap);
            let nothing = self.address_of_temp(ty);
            return Ok(Ex {
                fl: X_TEMP,
                ..memx(nothing, ty)
            });
        }
        let align = match self.convention {
            WindowsArm64 => self.canonical_alignment(ty).clamp(8, 16) as i64,
            _ => self.alignment_of_argument(ty, false) as i64,
        };
        let at = self.temp(I64);
        let end = self.label();
        if abi < ABI_MEM && matches!(self.convention, SystemV | Aapcs) {
            let other = self.label();
            if self.convention == SystemV {
                self.va_arg_from_registers_of_system_v(ap, abi, at, other);
            } else {
                self.va_arg_from_registers_of_aapcs(ap, abi, align, at, other);
            }
            self.jmp(end);
            self.place(other);
        }
        let field = self.add_off(ap, if self.convention == SystemV { 8 } else { 0 });
        let mut p = self.load(I64, field, false);
        if align > 8 {
            p = self.add_off(p, align - 1);
            let m = self.iconst(I64, -align);
            p = self.bin(AND, I64, p, m);
        }
        let s = self.set_var(at, p);
        self.eval(s);
        let p = self.var_node(at);
        let takes_room = self.convention != SystemV || !self.takes_no_room_on_stack(ty);
        let next = self.add_off(p, align_up(t.size as u64, 8) as i64 * takes_room as i64);
        let s = self.store(I64, field, next, false);
        self.eval(s);
        self.place(end);
        Ok(Ex {
            fl: X_TEMP,
            ..memx(p, ty)
        })
    }
}
