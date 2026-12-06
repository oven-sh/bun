//! Takes apart what no instruction does.
use super::World;
use super::cfg::{Cfg, Lists, frequencies};
use super::fold::is_unsigned;
use super::func::*;
use super::known::*;
use super::library::{MEMCPY, MEMSET, QUADS_EQ, QUADS_UNORDERED};
use crate::abi::BYTES_OF_HOME_ON_WINDOWS;
use crate::features::LZCNT;
use crate::ir::*;
use crate::target::Convention;

impl Func {
    pub(super) fn widened(&mut self, op: u8, v: V) -> V {
        if self.ty(v) == I32 {
            self.un(op, I64, 0, v)
        } else {
            v
        }
    }
    fn narrowed_to(&mut self, ty: u8, v: V) -> V {
        if ty == I32 {
            self.un(TRUNC, I32, 0, v)
        } else {
            v
        }
    }
    // Granlund and Montgomery, "Division by Invariant Integers using Multiplication".
    fn unsigned_quotient(&mut self, a: V, c: u64) -> V {
        let (ty, most) = (self.ty(a), self.known[a].unsigned(self.ty(a)).1 as u128);
        let factor = |shift: u32| (1u128 << shift).div_ceil(c as u128);
        let is_exact = |shift: u32, most: u128| {
            let error = factor(shift) * c as u128 - (1 << shift);
            error * most < 1 << shift
        };
        if c > mask_of(ty) >> 1 {
            let c = self.int(ty, c as i64);
            let is_one = self.cmp(C_AE, a, c);
            return if ty == I32 {
                is_one
            } else {
                self.un(ZEXT, I64, 0, is_one)
            };
        }
        let shift = (0..128)
            .find(|&it| is_exact(it, most))
            .expect("one is large enough");
        let largest = factor(shift).saturating_mul(most);
        if largest <= mask_of(ty) as u128 && shift < bits_of(ty) {
            let product = self.with_constant(MUL, a, factor(shift) as i64);
            return self.shift(SHR, product, shift);
        }
        let wide = self.widened(ZEXT, a);
        let quotient = if shift < 64 && largest <= u64::MAX as u128 {
            let product = self.with_constant(MUL, wide, factor(shift) as i64);
            self.shift(SHR, product, shift)
        } else if factor(shift.max(64)) <= u64::MAX as u128 {
            let high = self.with_constant(UMULHI, wide, factor(shift.max(64)) as i64);
            self.shift(SHR, high, shift.max(64) - 64)
        } else if c % 2 == 0 {
            let halved = self.shift(SHR, a, c.trailing_zeros());
            self.unsigned_quotient(halved, c >> c.trailing_zeros())
        } else {
            let high = self.with_constant(UMULHI, a, factor(shift) as i64);
            let rest = self.bin(SUB, I64, a, high);
            let rest = self.shift(SHR, rest, 1);
            let sum = self.bin(ADD, I64, rest, high);
            self.shift(SHR, sum, shift - 65)
        };
        self.narrowed_to(ty, quotient)
    }
    fn signed_quotient(&mut self, a: V, c: i64) -> V {
        let (ty, size) = (self.ty(a), c.unsigned_abs() as u128);
        let bits = bits_of(ty);
        let quotient = if size.is_power_of_two() {
            let (s, signs) = (size.trailing_zeros(), self.shift(SAR, a, bits - 1));
            let bias = self.shift(SHR, signs, bits - s);
            let sum = self.bin(ADD, ty, a, bias);
            self.shift(SAR, sum, s)
        } else {
            let known = self.known[a];
            let most = known.lo.unsigned_abs().max(known.hi.unsigned_abs()) as u128;
            let factor = |shift: u32| (1u128 << shift) / size + 1;
            let is_exact = |shift: u32| (factor(shift) * size - (1 << shift)) * most < 1 << shift;
            let shift = (bits..128)
                .find(|&it| is_exact(it))
                .expect("one is large enough");
            let rounded_down = if ty == I32 {
                let wide = self.un(SEXT, I64, 0, a);
                let product = self.with_constant(MUL, wide, factor(shift) as i64);
                let high = self.shift(SAR, product, shift);
                self.un(TRUNC, I32, 0, high)
            } else {
                let mut high = self.with_constant(MULHI, a, factor(shift) as i64);
                if (factor(shift) as i64) < 0 {
                    high = self.bin(ADD, I64, high, a);
                }
                self.shift(SAR, high, shift - 64)
            };
            let is_negative = self.shift(SHR, a, bits - 1);
            self.bin(ADD, ty, rounded_down, is_negative)
        };
        if c < 0 {
            self.un(NEG, ty, 0, quotient)
        } else {
            quotient
        }
    }
    fn order_for(&self, comparison: &Inst) -> Inst {
        let helper = match comparison.x & 15 {
            C_UNORD | C_ORD => QUADS_UNORDERED,
            cc => QUADS_EQ + cc,
        };
        Inst {
            op: ORDER,
            x: helper,
            ..*comparison
        }
    }
    fn comparison_by(&mut self, order: V, cc: u8) -> V {
        let cc = match cc & 15 {
            C_UNORD => C_NE,
            C_ORD => C_EQ,
            it => it,
        } ^ cc >> 4;
        let zero = self.int(I32, 0);
        self.cmp(cc, order, zero)
    }
    pub(super) fn lowered(&mut self, d: Inst) -> Option<V> {
        Some(match d.op {
            DIV..=UMOD if d.ty <= I64 => {
                let is_odd = |c: i64| c == 0 || c == -1 || (d.op == MOD && c == least(d.ty));
                let Some(c) = self.constant(d.b).filter(|&c| !is_odd(c)) else {
                    return (self.is_arm64 && d.op > UDIV).then(|| {
                        let quotient = self.intern(Inst::new(d.op - 2, d.ty, 0, d.a, d.b, 0));
                        let whole = self.bin(MUL, d.ty, quotient, d.b);
                        self.intern(Inst::new(SUB, d.ty, 0, d.a, whole, 0).with(FINAL))
                    });
                };
                let quotient = match d.op {
                    DIV => self.signed_quotient(d.a, c),
                    MOD => self.signed_quotient(d.a, c.abs()),
                    _ => self.unsigned_quotient(d.a, c as u64 & mask_of(d.ty)),
                };
                if d.op <= UDIV {
                    return Some(quotient);
                }
                let by = if d.op == MOD { c.abs() } else { c };
                let whole = self.with_constant(MUL, quotient, by);
                self.bin(SUB, d.ty, d.a, whole)
            }
            ROL if self.is_arm64 => {
                let count = self.un(NEG, I32, 0, d.b);
                self.bin(ROR, d.ty, d.a, count)
            }
            CMP if self.is_arm64 && self.ty(d.a) == F80 => {
                let order = self.intern(self.order_for(&d));
                self.comparison_by(order, d.x)
            }
            AND if self.is_arm64 => {
                let count = |f: &Func, v: V| {
                    let one_shifted =
                        f.at(f.as_op(v, ADD).filter(|it| it.1 == -1 && f.uses[v] == 1)?.0);
                    (one_shifted.op == SHL && f.constant(one_shifted.a) == Some(1))
                        .then_some(one_shifted.b)
                };
                let (rest, count) = [(d.a, d.b), (d.b, d.a)]
                    .into_iter()
                    .find_map(|it| Some((it.0, count(self, it.1)?)))?;
                let ones = self.int(d.ty, -1);
                let high = self.intern(Inst::new(SHL, d.ty, 0, ones, count, 0).with(FINAL));
                let low = self.intern(Inst::new(NOT, d.ty, 0, high, 0, 0).with(FINAL));
                self.intern(Inst::new(AND, d.ty, 0, rest, low, 0).with(FINAL))
            }
            _ if self.is_arm64 => return None,
            CLZ if self.features & LZCNT == 0 => {
                let highest = self.un(HIGHEST_BIT, I32, 0, d.a);
                self.with_constant(XOR, highest, bits_of(self.ty(d.a)) as i64 - 1)
            }
            F2U if d.fl & STAYS != 0 => {
                let limit = self.number(self.ty(d.a), 9223372036854775808.0);
                let is_large = self.cmp(C_GE, d.a, limit);
                let bits = self.un(NEG, I32, 0, is_large);
                let bits = self.with_constant(AND, bits, 9223372036854775808f32.to_bits() as i64);
                let mut excess = self.un(BITCAST, F32, 0, bits);
                if self.ty(d.a) != F32 {
                    excess = self.un(F2F, self.ty(d.a), 0, excess);
                }
                let rest = self.bin(SUB, self.ty(d.a), d.a, excess);
                let (rest, top) = (self.un(F2I, I64, 0, rest), self.un(ZEXT, I64, 0, is_large));
                let top = self.shift(SHL, top, 63);
                self.bin(XOR, I64, rest, top)
            }
            F2U => {
                let limit = self.number(self.ty(d.a), 9223372036854775808.0);
                let less = self.bin(SUB, self.ty(d.a), d.a, limit);
                let (small, large) = (self.un(F2I, I64, 0, d.a), self.un(F2I, I64, 0, less));
                let is_large = self.shift(SAR, small, 63);
                let large = self.bin(AND, I64, large, is_large);
                self.bin(OR, I64, small, large)
            }
            U2F if d.ty == F80 => {
                let (signs, number) = (self.shift(SAR, d.a, 63), self.un(I2F, F80, 0, d.a));
                let bits = self.un(TRUNC, I32, 0, signs);
                let bits = self.with_constant(AND, bits, 18446744073709551616f32.to_bits() as i64);
                let missing = self.un(BITCAST, F32, 0, bits);
                let missing = self.un(F2F, F80, 0, missing);
                self.bin(ADD, F80, number, missing)
            }
            U2F => {
                let (half, odd) = (self.shift(SHR, d.a, 1), self.with_constant(AND, d.a, 1));
                let (half, zero) = (self.bin(OR, I64, half, odd), self.int(I64, 0));
                let is_large = self.cmp(C_LT, d.a, zero);
                let number = self.select(is_large, half, d.a);
                let number = self.un(I2F, d.ty, 0, number);
                let twice = self.bin(ADD, d.ty, number, number);
                self.select(is_large, twice, number)
            }
            _ => return None,
        })
    }

    /// The offset and the type of each of the pieces, which may overlap.
    pub(super) fn pieces_of(&self, size: u32) -> impl Iterator<Item = (u32, u8)> + use<> {
        let widest: u32 = if self.flags & FN_256 != 0 && size >= 32 {
            32
        } else {
            16
        };
        let piece = widest.min(1 << size.ilog2());
        let mt = [U8, U16, I32, I64, V128, V256][piece.ilog2() as usize];
        let (whole, rest) = (size / piece, size % piece);
        let last = match rest {
            0 => None,
            _ if rest.is_power_of_two() => Some((
                size - rest,
                [U8, U16, I32, I64, V128][rest.ilog2() as usize],
            )),
            _ => {
                let piece = rest.next_power_of_two();
                Some((
                    size - piece,
                    [U8, U16, I32, I64, V128, V256][piece.ilog2() as usize],
                ))
            }
        };
        (0..whole).map(move |i| (i * piece, mt)).chain(last)
    }
    pub(super) fn vector_of_bytes(&mut self, ty: u8, bytes: &[u8]) -> V {
        if let first @ (0 | 255) = bytes[0]
            && bytes.iter().all(|&it| it == first)
        {
            return self.float(ty, first as i8 as u64);
        }
        let at = self.extra.n();
        let words = bytes.as_chunks().0.iter();
        words.for_each(|&it| self.extra.push(u32::from_le_bytes(it)));
        self.intern(Inst::new(VCONST, ty, 0, 0, at, self.extra.n() - at))
    }
    /// Of the C library, with arguments that are integers.
    pub(super) fn call_of(
        &mut self,
        world: &World<'_>,
        symbol: u32,
        ty: u8,
        arguments: &[V],
    ) -> Inst {
        let at = self.extra.n();
        let is_windows = self.target.convention() == Convention::WindowsX64;
        self.extra
            .extend(&[is_windows as u32 * BYTES_OF_HOME_ON_WINDOWS, 0, 0, 0]);
        for (&it, i) in arguments.iter().zip(0..) {
            self.extra.extend(&[it, A_GPR | i, 0]);
        }
        let x = world
            .manner_of_call(symbol, self.symbol)
            .unwrap_or(THROUGH_WORD)
            | CALL_DIRECT;
        Inst::new(CALL, ty, x, symbol, at, arguments.len() as u32)
    }
    fn copy_or_fill(&mut self, world: &World<'_>, b: B, d: Inst, is_cold: bool) {
        if d.c > if is_cold { 64 } else { 128 } {
            let second = if d.op == COPY {
                d.b
            } else {
                self.int(I32, d.b as i64)
            };
            let size = self.int(I64, d.c as i64);
            let symbol = world.library[if d.op == COPY { MEMCPY } else { MEMSET } as usize];
            let call = self.call_of(world, symbol, VOID, &[d.a, second, size]);
            self.append(b, call);
            return;
        }
        for (offset, mt) in self.pieces_of(d.c) {
            let value = if d.op == COPY {
                let from = self.plus(d.b, offset as i64);
                self.append(b, Inst::new(LOAD, vt_of(mt), mt, from, 0, 0).with(STAYS))
            } else if mt <= I64 {
                self.int(vt_of(mt), (d.b as u64 * 0x0101_0101_0101_0101) as i64)
            } else {
                self.vector_of_bytes(mt, &[d.b as u8; 32][..MT_SIZE[mt as usize] as usize])
            };
            let to = self.plus(d.a, offset as i64);
            self.append(b, Inst::new(STORE, VOID, mt, to, value, 0));
        }
    }
    /// Ahead of the call.
    fn pass_on_stack(&mut self, world: &World<'_>, b: B, call: V) {
        let d = *self.at(call);
        let all = self.arguments(call).to_vec();
        let on_stack = all.iter().copied().filter(|it| it[1] >= A_STACK);
        let (copies, rest): (Vec<_>, Vec<_>) = on_stack.partition(|it| it[1] >= A_COPY);
        for [value, place, size] in copies.into_iter().chain(rest) {
            let area = self.intern(Inst::new(OUT, I64, 0, 0, 0, 0));
            let to = self.plus(area, (place & A_OFFSET) as i64);
            if place >= A_COPY {
                if size != 0 {
                    self.copy_or_fill(world, b, Inst::new(COPY, VOID, 0, to, value, size), false);
                }
                continue;
            }
            let mt = [self.ty(value), U8, U16][(place % A_FPR / A_BYTE) as usize];
            self.append(b, Inst::new(STORE, VOID, mt, to, value, 0));
        }
        let in_registers: Vec<_> = all.into_iter().filter(|it| it[1] < A_STACK).collect();
        let first = d.b + WORDS_OF_CALL;
        self.insts[call].c = in_registers.len() as u32;
        (self
            .extra
            .slice_mut(first, first + in_registers.len() as u32 * 3))
        .copy_from_slice(in_registers.as_flattened());
    }
    /// ARM64 adds either a register or a number to a register. What does not change can have the number ahead.
    fn with_offset_in_base(&mut self, access: &Inst, c: &Cfg, b: B) -> Option<V> {
        let (sum, offset) = self.as_op(access.a, ADD)?;
        let (d, l) = (*self.at(sum), c.loop_of[b as usize]);
        let is_far = offset < -256 || offset >= (self.bytes_of(access.x) as i64) << 12;
        let is_at_hand = |v: V| {
            matches!(self.at(v).op, SLOT | GADDR) || (l != NONE && self.is_invariant(v, c, l, 4))
        };
        let fits = |v: V| {
            self.as_op(v, SHL)
                .is_none_or(|it| 1 << it.1 == self.bytes_of(access.x))
        };
        let is_it = |&(base, index): &(V, V)| {
            (is_at_hand(base) || is_far) && !is_at_hand(index) && fits(index) && fits(base)
        };
        if d.op != ADD || (self.uses[sum] != 1 && !is_far) {
            return None;
        }
        let pairs = if self.at(d.a).op == SHL {
            [(d.b, d.a); 2]
        } else {
            [(d.a, d.b), (d.b, d.a)]
        };
        let (base, index) = pairs.into_iter().find(is_it)?;
        let base = self.plus(base, offset);
        Some(self.intern(Inst::new(ADD, I64, 0, base, index, 0).with(FINAL)))
    }
    /// The callee returns to the caller of this function.
    fn leaves_by_call(&mut self, b: B) {
        let mut last = self
            .block(b)
            .insts
            .iter()
            .rev()
            .copied()
            .filter(|&v| self.at(v).op != ASSUME);
        let (Some(end), Some(call)) = (last.next(), last.next()) else {
            return;
        };
        let (d, ret) = (*self.at(call), *self.at(end));
        let home = match self.target.convention() {
            Convention::WindowsX64 | Convention::WindowsArm64 if self.flags & FN_VARARG != 0 => {
                return;
            }
            Convention::WindowsX64 => BYTES_OF_HOME_ON_WINDOWS,
            _ => 0,
        };
        if (d.op, ret.op) == (CALL, RET)
            && d.x & (CALL_MULTI | CALL_TWICE) == 0
            && self.extra[d.b] <= home
            && ((ret.c == 0 && d.ty != F80) || (ret.c == 1 && self.find(self.extra[ret.b]) == call))
        {
            self.insts[call].fl = TAIL;
            self.insts[end] = Inst::new(STOP, VOID, NEVER_RUNS, 0, 0, 0);
        }
    }
}

type Range = (i64, i64, u32);

struct Switch<'a> {
    f: &'a mut Func,
    value: V,
    succs: Vec<B>,
    lacks_default: bool,
}

impl Switch<'_> {
    fn branch(&mut self, from: B, condition: V, to: B) -> B {
        let rest = self.f.new_block();
        self.f.block_mut(rest).is_cold = self.f.block(from).is_cold;
        self.f.branch(from, condition, 0, [to, rest]);
        rest
    }
    /// The distance from the first, unless it lies outside.
    fn index(&mut self, from: &mut B, ranges: &[Range], known: (i64, i64)) -> V {
        let (first, last) = (ranges[0].0, ranges[ranges.len() - 1].1);
        let index = self.f.plus(self.value, first.wrapping_neg());
        if !self.lacks_default && (known.0 < first || known.1 > last) {
            let span = self.f.int(self.f.ty(index), last - first);
            let is_outside = self.f.cmp(C_A, index, span);
            *from = self.branch(*from, is_outside, self.succs[0]);
        }
        index
    }
    fn table(&mut self, mut from: B, ranges: &[Range], known: (i64, i64)) {
        const MOST_WASTED: i64 = 4;
        let from_zero = [&[(0, -1, 0)], ranges].concat();
        let starts_near_zero = (1..=MOST_WASTED).contains(&ranges[0].0);
        let ranges = if starts_near_zero { &from_zero } else { ranges };
        let index = self.index(&mut from, ranges, known);
        let index = self.f.widened(ZEXT, index);
        let (at, mut next, mut numbers) =
            (self.f.extra.n(), ranges[0].0, vec![NONE; self.succs.len()]);
        for &(first, last, to) in ranges {
            let gap = (first != next).then(|| (next, first - 1, 0));
            for (first, last, to) in gap.into_iter().chain([(first, last, to)]) {
                if first > last {
                    continue;
                } else if numbers[to as usize] == NONE {
                    numbers[to as usize] = self.f.block(from).succs.len() as u32;
                    self.f.link(from, self.succs[to as usize]);
                }
                let start = ranges[0].0;
                self.f
                    .add_range(at, first - start, last - start, numbers[to as usize]);
            }
            next = last.wrapping_add(1);
        }
        let count = (self.f.extra.n() - at) / WORDS_OF_RANGE;
        let f = &mut *self.f;
        let end = f.append(from, Inst::new(SWITCH, VOID, IS_TABLE, 0, at, count));
        let (table, offset) = (
            f.intern(Inst::new(TABLE, I64, 0, end, 0, 0)),
            f.shift(SHL, index, 2),
        );
        let entry = f.bin_with(ADD, I64, POINTS, table, offset);
        let load = Inst::new(LOAD, I32, I32, entry, 0, 0).with(STAYS | UNCHANGING);
        let distance = f.insert_at_end(from, load);
        let distance = f.un(SEXT, I64, 0, distance);
        f.insts[end].a = f.bin(ADD, I64, distance, table);
    }
    fn test_bits(&mut self, mut from: B, ranges: &[Range], known: (i64, i64), targets: &[u32]) {
        let from_zero = [&[(0, -1, 0)], ranges].concat();
        let fits = ranges[0].0 > 0 && ranges[ranges.len() - 1].1 < 64;
        let ranges = if fits { &from_zero } else { ranges };
        let index = self.index(&mut from, ranges, known);
        let count = self.f.narrowed_to(I32, index);
        let count = if self.f.ty(index) == I32 {
            index
        } else {
            count
        };
        for &to in targets {
            let values = ranges
                .iter()
                .filter(|it| it.2 == to)
                .flat_map(|it| it.0..=it.1);
            let bits = values.fold(0u64, |all, it| all | 1 << (it - ranges[0].0));
            let ty = if ranges[ranges.len() - 1].1 - ranges[0].0 < 32 {
                I32
            } else {
                I64
            };
            let bits = self.f.int(ty, bits as i64);
            let shifted = self.f.bin(SHR, ty, bits, count);
            let bit = self.f.with_constant(AND, shifted, 1);
            let is_set = self.f.truth(bit);
            from = self.branch(from, is_set, self.succs[to as usize]);
        }
        self.f.jump(from, self.succs[0]);
    }
    fn is_dense(ranges: &[Range]) -> bool {
        let span = ranges[ranges.len() - 1].1 as i128 - ranges[0].0 as i128 + 1;
        let values: i128 = ranges
            .iter()
            .map(|it| it.1 as i128 - it.0 as i128 + 1)
            .sum();
        ranges.len() >= 4
            && span <= 1 << 16
            && values * 10 >= span
            && span <= ranges.len() as i128 * 40
    }
    fn lower(&mut self, mut from: B, ranges: &[Range], known: (i64, i64)) {
        let span = ranges[ranges.len() - 1].1 as i128 - ranges[0].0 as i128 + 1;
        let mut targets: Vec<u32> = ranges.iter().map(|it| it.2).collect();
        targets.sort_unstable();
        targets.dedup();
        let compares: usize = ranges.iter().map(|it| 1 + (it.0 != it.1) as usize).sum();
        if span <= 64
            && [0, 3, 5, 6]
                .get(targets.len())
                .is_some_and(|&it| compares >= it)
        {
            return self.test_bits(from, ranges, known, &targets);
        } else if Switch::is_dense(ranges) {
            return self.table(from, ranges, known);
        } else if ranges.len() <= 3 {
            let (mask, mut known) = (mask_of(self.f.ty(self.value)), known);
            for (i, &(first, last, to)) in ranges.iter().enumerate() {
                let is_last = self.lacks_default && i + 1 == ranges.len();
                if is_last || (first <= known.0 && last >= known.1) {
                    return self.f.jump(from, self.succs[to as usize]);
                }
                let holds = self
                    .f
                    .is_within(self.value, first as u64 & mask, last as u64 & mask);
                from = self.branch(from, holds, self.succs[to as usize]);
                if first <= known.0 {
                    known.0 = last + 1;
                }
            }
            return self.f.jump(from, self.succs[0]);
        }
        // At a wide gap, unless that is far from the middle.
        let gain = |at: usize| {
            let gap = (ranges[at].0 as i128 - ranges[at - 1].1 as i128) as f64;
            let are_dense = [&ranges[..at], &ranges[at..]].map(|it| Switch::is_dense(it) as u8);
            let balance = at.min(ranges.len() - at) as f64 / ranges.len() as f64;
            (are_dense[0] + are_dense[1]) as f64 * gap.log2() + balance * 8.0
        };
        let at = match ranges.len() > 512 {
            true => ranges.len() / 2,
            false => {
                (1..ranges.len()).fold(1, |best, at| if gain(at) > gain(best) { at } else { best })
            }
        };
        let pivot = self.f.int(self.f.ty(self.value), ranges[at].0);
        let (is_less, less) = (self.f.cmp(C_LT, self.value, pivot), self.f.new_block());
        self.f.block_mut(less).is_cold = self.f.block(from).is_cold;
        let rest = self.branch(from, is_less, less);
        self.lower(less, &ranges[..at], (known.0, ranges[at].0 - 1));
        self.lower(rest, &ranges[at..], (ranges[at].0, known.1));
    }
}

fn lower_switch(f: &mut Func, b: B) {
    let d = *f.end(b);
    let ranges: Vec<Range> = (0..d.c).map(|i| f.range(&d, i)).collect();
    f.block_mut(b).insts.pop();
    let succs = core::mem::take(&mut f.block_mut(b).succs);
    succs.iter().for_each(|&to| f.block_mut(to).preds.clear());
    let (known, lacks_default) = (f.known[d.a], f.never_runs(succs[0]));
    let mut it = Switch {
        f,
        value: d.a,
        succs,
        lacks_default,
    };
    it.lower(b, &ranges, (known.lo, known.hi));
}

impl Func {
    /// By value: all that name it.
    pub(super) fn users(&self, c: &Cfg) -> Lists {
        let pinned = c
            .order
            .iter()
            .flat_map(|&b| self.block(b).phis.iter().chain(&self.block(b).insts));
        let floating = (1..self.insts.n()).filter(|&v| self.uses[v] != 0 && self.at(v).floats());
        let pairs = pinned
            .copied()
            .chain(floating)
            .flat_map(|v| self.operands(v).map(move |it| [it, v]));
        Lists::of(self.insts.len(), &pairs.collect::<Vec<_>>())
    }
    /// In a block for which this holds, be it by way of what floats and is not `skipped`. In case of doubt it is.
    pub(super) fn is_used_in(
        &self,
        v: V,
        users: &Lists,
        counts: &dyn Fn(B) -> bool,
        skipped: &dyn Fn(V) -> bool,
    ) -> bool {
        let (mut work, mut steps) = (vec![v], 0);
        while let Some(v) = work.pop() {
            for &user in users.at(v) {
                steps += 1;
                let is_meant = match self.at(user).op {
                    _ if self.at(user).floats() => {
                        work.extend((!skipped(user)).then_some(user));
                        steps > 60
                    }
                    PHI => {
                        let mut pairs = self
                            .operands(user)
                            .zip(&self.block(self.block_of[user]).preds);
                        pairs.any(|(it, &p)| it == v && counts(p))
                    }
                    _ => counts(self.block_of[user]),
                };
                if is_meant {
                    return true;
                }
            }
        }
        false
    }
    /// Somewhere outside of the loop to which the block may lead.
    fn is_needed_behind(&self, v: V, exit: B, l: u32, c: &Cfg, users: &Lists) -> bool {
        let exits = c.loops[l as usize]
            .blocks
            .iter()
            .flat_map(|&b| &self.block(b).succs);
        let others: Vec<B> = exits
            .copied()
            .filter(|&to| to != exit && !c.is_in(to, l))
            .collect();
        let counts = |b: B| !c.is_in(b, l) && !others.iter().any(|&it| c.dominates(it, b));
        let is_computed_inside = |v: V| self.is_used_in(v, users, &|b| c.is_in(b, l), &|_| false);
        self.is_used_in(v, users, &counts, &is_computed_inside)
    }
    /// The test at the end of a loop looks at what the next turn gets, so that the old value is not needed any more.
    fn test_next_values(&mut self, c: &Cfg) {
        let users = self.users(c);
        for (it, l) in c.loops.iter().zip(0..) {
            let head = it.header;
            let Some(index) = self
                .block(head)
                .preds
                .iter()
                .position(|&p| c.dominates(head, p))
            else {
                continue;
            };
            let back = self.block(head).preds[index];
            let [above] = self.block(back).preds[..] else {
                continue;
            };
            let end = *self.end(above);
            if !self.is_empty(back)
                || end.op != BR
                || self.at(end.a).op != CMP
                || self.ty(self.at(end.a).a) > I64
            {
                continue;
            }
            let (d, succs) = (*self.at(end.a), &self.block(above).succs);
            let exit = succs[0] + succs[1] - back;
            for (cc, x, y) in [(d.x, d.a, d.b), (swapped(d.x), d.b, d.a)] {
                let (phi, added) = self.base_and_offset(x);
                if self.at(phi).op != PHI
                    || self.block_of[phi] != head
                    || !self.is_invariant(y, c, l, 6)
                {
                    continue;
                }
                let next = self.incoming(phi, index as u32);
                let (ty, (from, step)) = (self.ty(phi), self.base_and_offset(next));
                let fitting = if is_unsigned(cc) { SHR } else { SAR };
                if let (Some((from, by)), Some(highest @ 0..)) =
                    (self.as_op(next, fitting), self.constant(y))
                    && (from, x) == (phi, phi)
                    && matches!(cc, C_A | C_BE | C_GT | C_LE)
                    && highest.trailing_ones() as i64 >= by
                    && !self.is_needed_behind(phi, exit, l, c, &users)
                {
                    let (bound, last) = (self.int(ty, highest >> by), self.last(above));
                    let cc = match (cc, highest >> by) {
                        (C_A, 0) => C_NE,
                        (C_BE, 0) => C_EQ,
                        _ => cc,
                    };
                    self.insts[last].a =
                        self.intern(Inst::new(CMP, I32, cc, next, bound, 0).with(FINAL));
                    break;
                }
                let stays = |v: V, by: i64| {
                    let (k, lowest) = (self.known[v], if is_unsigned(cc) { 0 } else { least(ty) });
                    let ends = k.lo.checked_add(by).zip(k.hi.checked_add(by));
                    k.lo >= lowest && ends.is_some_and(|(lo, hi)| lo >= lowest && hi <= most(ty))
                };
                let by = step.wrapping_sub(added);
                if from == phi
                    && next != x
                    && (cc <= C_NE || (stays(phi, added) && stays(phi, step) && stays(y, by)))
                    && !self.is_needed_behind(phi, exit, l, c, &users)
                {
                    let (bound, last) = (self.plus(y, by), self.last(above));
                    self.insts[last].a =
                        self.intern(Inst::new(CMP, I32, cc, next, bound, 0).with(FINAL));
                    break;
                }
            }
        }
    }
}

pub(super) fn forget_assumptions(f: &mut Func, c: &Cfg) {
    let (insts, mut has_changed) = (&f.insts, false);
    for it in &mut f.blocks {
        let count = it.insts.len();
        it.insts.retain(|&v| insts[v].op != ASSUME);
        has_changed |= it.insts.len() != count;
    }
    if has_changed {
        f.count_uses(&c.order);
    }
}

/// Uses have been counted, and a sweep has to follow.
pub(super) fn lower(f: &mut Func, c: &Cfg, world: &World<'_>) {
    f.note_news_about(SEXT);
    if !c.loops.is_empty() {
        f.test_next_values(c);
    }
    for v in 1..f.insts.n() {
        let d = *f.at(v);
        if f.uses[v] != 0
            && d.floats()
            && let Some(lowered) = f.lowered(d)
        {
            f.replace(v, lowered);
        }
    }
    if !f.is_arm64 && (1..f.insts.n()).any(|v| f.ty(v) == F80) {
        f.go_between = f.new_slot(16, 16, 0);
        // To read a register of the x87 that holds nothing is an invalid operation.
        let zero = f.zero(F80);
        for &b in &c.order {
            for i in 0..f.block(b).phis.len() {
                let phi = f.block(b).phis[i];
                for p in 0..f.block(b).preds.len() as u32 {
                    if f.ty(phi) == F80 && f.incoming(phi, p) == 0 {
                        f.set_incoming(phi, p, zero);
                    }
                }
            }
        }
    }
    let often = frequencies(f, c);
    let is_used = |v: V| f.at(v).op == SLOT && f.uses[v] != 0;
    let needs_frame = f.flags & (FN_ALLOCA | FN_FRAME | FN_ENTRY_POINT | FN_TWICE) != 0
        || (1..f.insts.n()).any(is_used);
    for &b in &c.order {
        if !needs_frame {
            f.leaves_by_call(b);
        }
        for v in core::mem::take(&mut f.block_mut(b).insts) {
            let d = *f.at(v);
            match d.op {
                COPY | ZERO => {
                    f.copy_or_fill(world, b, d, often[b as usize] < 0.1);
                    continue;
                }
                CALL if f.arguments(v).iter().any(|it| it[1] >= A_STACK) => {
                    f.pass_on_stack(world, b, v);
                }
                LOAD | STORE if f.is_arm64 => {
                    f.insts[v].a = f.with_offset_in_base(&d, c, b).unwrap_or(d.a);
                }
                CMP if f.is_arm64 && f.ty(d.a) == F80 => {
                    let order = f.append(b, f.order_for(&d));
                    let holds = f.comparison_by(order, d.x);
                    f.replace(v, holds);
                    continue;
                }
                U2F | F2U if !f.is_arm64 => {
                    let stay =
                        |f: &mut Func, v: V| f.append(b, Inst::new(ASM, f.ty(v), 0, v, 0, 0));
                    let a = stay(f, d.a);
                    let lowered = f.lowered(Inst { a, ..d }).expect("there is no instruction");
                    let lowered = stay(f, lowered);
                    f.replace(v, lowered);
                    continue;
                }
                _ => {}
            }
            f.block_mut(b).insts.push(v);
        }
        if f.end(b).op == SWITCH {
            lower_switch(f, b);
        }
    }
    f.split_critical_edges();
}

/// Reads no more than what is used, in the type in which it is used. Uses have been counted. What is left is only fit to be compacted.
pub(super) fn narrow_loads(f: &mut Func) {
    for v in 1..f.first_uncounted {
        let d = *f.at(v);
        if f.uses[v] == 0 || !d.floats() || d.arity() == 0 {
            continue;
        }
        let (shifted, by) = f
            .as_op(d.a, SHR)
            .filter(|_| f.uses[d.a] == 1)
            .unwrap_or((d.a, 0));
        let load = *f.at(shifted);
        if load.op != LOAD || f.uses[shifted] != 1 || load.fl & (VOLATILE | IN_ORDER) != 0 {
            continue;
        }
        let mt = match (d.op, f.constant(d.b)) {
            (AND, Some(0xff)) => U8,
            (AND, Some(0xffff)) => U16,
            (EXT, _) => d.x,
            (TRUNC, _) => I32,
            (BITCAST, _) if by == 0 => d.ty,
            _ => continue,
        };
        let (size, room) = (f.bytes_of(mt) as i64, f.bytes_of(load.x) as i64);
        if by % 8 != 0 || by / 8 + size > room || !matches!(d.op, AND | EXT | TRUNC | BITCAST) {
            continue;
        }
        let a = f.plus(load.a, by / 8);
        let new = Inst {
            ty: vt_of(mt),
            x: mt,
            a,
            fl: load.fl & !IS_ALIGNED,
            ..load
        };
        let narrow = if load.floats() {
            f.intern(new)
        } else {
            (f.insts[shifted], f.known[shifted]) = (new, f.known_of(&new));
            shifted
        };
        let value = match d.ty == new.ty {
            true => narrow,
            false => f.intern(Inst::new(ZEXT, I64, 0, narrow, 0, 0)),
        };
        f.replace(v, value);
    }
}
