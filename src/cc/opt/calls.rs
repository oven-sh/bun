//! Calls of the C library that can be had cheaper.
use super::World;
use super::cfg::{Cfg, frequencies};
use super::func::*;
use super::library::*;
use crate::ir::*;
use bun_highway::narrow::index_of_char;

const MOST_BYTES_COMPARED_ONE_BY_ONE: usize = 4;

struct Calls<'a> {
    f: &'a mut Func,
    world: &'a World<'a>,
    /// Where the call stands.
    b: B,
    at: usize,
    /// It is worth more code.
    is_warm: bool,
}

impl Func {
    /// Nothing else is asked about it than whether it is zero.
    fn is_merely_tested(&mut self, v: V) -> bool {
        let zero = self.int(self.ty(v), 0);
        let is_used = |cc: u8| {
            self.interned(&Inst::new(CMP, I32, cc, v, zero, 0))
                .is_some_and(|it| self.uses[it] != 0)
        };
        self.uses[v] == is_used(C_EQ) as u8 + is_used(C_NE) as u8
    }
    /// It may be no number, though.
    pub(super) fn is_not_negative(&self, v: V, depth: u32) -> bool {
        let d = self.at(v);
        let both = |a: V, b: V| {
            depth != 0 && self.is_not_negative(a, depth - 1) && self.is_not_negative(b, depth - 1)
        };
        match d.op {
            FABS | SQRT | U2F => true,
            FCONST => self.number_in(v).is_some_and(|it| it >= 0.0),
            MUL if d.a == d.b => true,
            ADD | MUL | FMIN | FMAX => both(d.a, d.b),
            DIV => self.number_in(d.b).is_some_and(|it| it > 0.0) && both(d.a, d.a),
            F2F => both(d.a, d.a),
            I2F => self.known[d.a].lo >= 0,
            SELECT => both(d.b, d.c),
            _ => false,
        }
    }
    /// One if the lowest byte of the value is among these.
    fn is_among(&mut self, v: V, bytes: &[u8]) -> Option<V> {
        let set = bytes
            .iter()
            .try_fold(0u128, |all, &it| Some(all | 1u128.checked_shl(it as u32)?))?;
        let byte = self.with_constant(AND, v, 255);
        let (low, high) = (self.int(I64, set as i64), self.int(I64, (set >> 64) as i64));
        let (limit, half) = (
            self.int(I32, if set >> 64 == 0 { 64 } else { 128 }),
            self.int(I32, 64),
        );
        let is_low = self.cmp(C_B, byte, half);
        let word = if set >> 64 == 0 {
            low
        } else {
            self.select(is_low, low, high)
        };
        let shifted = self.bin(SHR, I64, word, byte);
        let (bit, is_inside) = (self.un(TRUNC, I32, 0, shifted), self.cmp(C_B, byte, limit));
        Some(self.bin(AND, I32, bit, is_inside))
    }
}

impl Calls<'_> {
    /// Ahead of the call.
    fn add(&mut self, d: Inst) -> V {
        self.at += 1;
        self.f.insert(self.b, self.at - 1, d)
    }
    fn load(&mut self, mt: u8, address: V, offset: u32) -> V {
        let address = self.f.plus(address, offset as i64);
        let d = Inst::new(LOAD, vt_of(mt), mt, address, 0, 0).with(STAYS);
        self.world
            .constant_at(self.f, &d)
            .unwrap_or_else(|| self.add(d))
    }
    fn store(&mut self, mt: u8, address: V, offset: u32, value: V) {
        let address = self.f.plus(address, offset as i64);
        self.add(Inst::new(STORE, VOID, mt, address, value, 0));
    }
    fn difference(&mut self, a: V, b: V, offset: u32) -> V {
        let (x, y) = (self.load(U8, a, offset), self.load(U8, b, offset));
        self.f.bin(SUB, I32, x, y)
    }
    /// Without the zero at the end.
    fn string(&self, v: V) -> Option<Vec<u8>> {
        let mut bytes = self.world.constant_bytes(self.f, v, 4096)?;
        bytes.truncate(index_of_char(&bytes, 0)?);
        Some(bytes)
    }
    fn call_instead(&mut self, call: V, which: u8, ty: u8, arguments: &[V]) -> Option<V> {
        let symbol = Some(self.world.library[which as usize])
            .filter(|&it| it != 0 && it != self.f.symbol)?;
        let d = self.f.call_of(self.world, symbol, ty, arguments);
        self.f.extra[d.b + 2] = self.f.extra[self.f.at(call).b + 2];
        Some(self.add(d))
    }
    /// From here on the call stands in the block to which the branch leads if the condition does not hold. Returns the other one.
    fn branch_off(&mut self, condition: V, hint: u8) -> B {
        let (rest, off) = (self.f.split_block(self.b, self.at), self.f.new_block());
        self.f.branch(self.b, condition, hint, [off, rest]);
        (self.b, self.at) = (rest, 0);
        off
    }
    /// These blocks go on behind the call, with results of their own.
    fn join(&mut self, call: V, others: &[(B, V)], last: Option<V>) {
        let f = &mut *self.f;
        let d = *f.at(call);
        let rest = f.split_block(self.b, self.at + 1);
        f.block_mut(self.b).insts.pop();
        let last = last.unwrap_or_else(|| f.append(self.b, d.with(d.fl | HAS_BEEN_SHORTENED)));
        others.iter().for_each(|it| f.jump(it.0, rest));
        f.jump(self.b, rest);
        let values: Vec<V> = others.iter().map(|it| it.1).chain([last]).collect();
        let phi = f.phi_of(rest, d.ty, &values);
        f.replace(call, phi);
        (self.b, self.at) = (rest, 0);
    }
    fn compare_one_by_one(&mut self, call: V, a: V, b: V, count: u32) {
        let mut others = Vec::new();
        for i in 0..count - 1 {
            let difference = self.difference(a, b, i);
            let differ = self.f.truth(difference);
            others.push((self.branch_off(differ, 0), difference));
        }
        let last = self.difference(a, b, count - 1);
        self.join(call, &others, Some(last));
    }
    /// More often than not the first byte tells.
    fn compare_first(&mut self, call: V, a: V, b: V, count: Option<V>) {
        let length = count.filter(|&n| {
            let (d, insts) = (self.f.at(n), &self.f.block(self.b).insts[..self.at]);
            let mut since = insts
                .iter()
                .rev()
                .take(8)
                .skip_while(|&&it| it != n && self.f.leaves_no_trace(it));
            d.op == CALL
                && self.world.traits_of(d).is == STRLEN
                && self.f.uses[n] == 1
                && [a, b].contains(&self.f.arguments(n)[0][0])
                && since.next() == Some(&n)
        });
        let mut skip = None;
        if let Some(n) = count.filter(|&n| length.is_none() && !self.f.known[n].excludes(0)) {
            let zero = self.f.int(I64, 0);
            let is_empty = self.f.cmp(C_EQ, n, zero);
            skip = Some((self.branch_off(is_empty, 0), self.f.int(I32, 0)));
        } else if let Some(n) = length {
            self.f.block_mut(self.b).insts.retain(|&it| it != n);
            self.at -= 1;
            let first = self.load(U8, self.f.arguments(n)[0][0], 0);
            let is_empty = self.f.negated(first);
            skip = Some((self.branch_off(is_empty, 0), self.f.int(I32, 0)));
        }
        let difference = self.difference(a, b, 0);
        let differ = self.f.truth(difference);
        let others: Vec<(B, V)> = skip
            .into_iter()
            .chain([(self.branch_off(differ, 0), difference)])
            .collect();
        if let Some(n) = length {
            self.f.block_mut(self.b).insts.insert(0, n);
            (self.f.block_of[n], self.at) = (self.b, 1);
        }
        self.join(call, &others, None);
    }
    fn compare_memory(&mut self, call: V, a: V, b: V, size: u32, is_tested: bool) -> Option<V> {
        if let (Some(x), Some(y)) = [a, b]
            .map(|it| self.world.constant_bytes(self.f, it, size))
            .into()
            && x.len().min(y.len()) == size as usize
        {
            return Some(self.f.int(I32, x.cmp(&y) as i64));
        } else if is_tested && size <= 32 {
            let piece = 8u32.min(1 << size.ilog2());
            let mt = [U8, U16, I32, I64][piece.ilog2() as usize];
            let mut all = self.f.int(vt_of(mt), 0);
            for i in 0..size.div_ceil(piece) {
                let offset = (i * piece).min(size - piece);
                let (x, y) = (self.load(mt, a, offset), self.load(mt, b, offset));
                let difference = self.f.bin(XOR, vt_of(mt), x, y);
                all = self.f.bin(OR, vt_of(mt), all, difference);
            }
            return Some(self.f.truth(all));
        } else if size == 1 {
            return Some(self.difference(a, b, 0));
        } else if !matches!(size, 2 | 4 | 8) || self.f.at(call).ty != I32 {
            return None;
        }
        let mt = [U8, U16, I32, I64][size.ilog2() as usize];
        let [x, y] = [a, b].map(|it| {
            let bits = self.load(mt, it, 0);
            self.f.un(BSWAP, vt_of(mt), mt, bits)
        });
        let (is_above, is_below) = (self.f.cmp(C_A, x, y), self.f.cmp(C_B, x, y));
        Some(self.f.bin(SUB, I32, is_above, is_below))
    }
    fn print(&mut self, call: V, is: u8, arguments: &[V]) -> Option<V> {
        let (stream, rest) = arguments.split_at((is != PRINTF) as usize);
        let format = self.string(rest[0])?;
        let is_plain = index_of_char(&format, b'%').is_none();
        let has = |ty: u8| matches!(rest, &[_, it] if self.f.ty(it) == ty);
        let (which, first) = match &format[..] {
            [c] if is_plain => (PUTCHAR, self.f.int(I32, *c as i64)),
            b"%c" if has(I32) => (PUTCHAR, rest[1]),
            b"%s\n" if has(I64) && is == PRINTF => (PUTS, rest[1]),
            b"%s" if has(I64) && is != PRINTF => (PUTS, rest[1]),
            [_, ..] if is_plain && is != PRINTF => {
                let (one, size) = (self.f.int(I64, 1), self.f.int(I64, format.len() as i64));
                return self.call_instead(call, FWRITE, VOID, &[rest[0], one, size, stream[0]]);
            }
            _ => return None,
        };
        match stream {
            &[stream] => self.call_instead(
                call,
                if which == PUTS { FPUTS } else { FPUTC },
                VOID,
                &[first, stream],
            ),
            _ => self.call_instead(call, which, VOID, &[first]),
        }
    }

    /// What takes the place of the result, if the call goes away. Zero if it has been dealt with.
    fn simplify(&mut self, call: V) -> Option<V> {
        let d = *self.f.at(call);
        let is = self.world.traits_of(&d).is;
        let all = self.f.arguments(call);
        if is == 0 || all.iter().any(|it| it[1] >= A_STACK) {
            return None;
        }
        let arguments: Vec<V> = all.iter().map(|it| self.f.find(it[0])).collect();
        let types: Vec<u8> = arguments.iter().map(|&it| self.f.ty(it)).collect();
        let size = arguments
            .get(2)
            .and_then(|&it| self.f.constant(it))
            .and_then(|it| u32::try_from(it).ok());
        let (is_used, may_grow) = (
            self.f.uses[call] != 0,
            self.is_warm && d.fl & HAS_BEEN_SHORTENED == 0,
        );
        let result = match (
            is,
            &arguments[..],
            &types[..],
            if is_used { d.ty } else { VOID },
        ) {
            (MEMCPY | MEMMOVE, &[to, from, _], [I64, I64, I64], I64 | VOID) => {
                let size = size.filter(|&it| it < 1 << 30)?;
                if is == MEMCPY || size == 0 || self.world.constant_bytes(self.f, from, 1).is_some()
                {
                    self.add(Inst::new(COPY, VOID, 0, to, from, size));
                } else if size <= 32 {
                    let pieces: Vec<(u32, u8)> = self.f.pieces_of(size).collect();
                    let values: Vec<V> = pieces
                        .iter()
                        .map(|it| self.load(it.1, from, it.0))
                        .collect();
                    pieces
                        .iter()
                        .zip(values)
                        .for_each(|(it, value)| self.store(it.1, to, it.0, value));
                } else {
                    return None;
                }
                to
            }
            (MEMSET, &[to, byte, _], [I64, I32, I64], I64 | VOID) => {
                let size = size.filter(|&it| it < 1 << 30)?;
                if let Some(byte) = self.f.constant(byte).or_else(|| (size == 0).then_some(0)) {
                    self.add(Inst::new(ZERO, VOID, 0, to, byte as u32 & 255, size));
                } else if size <= 32 {
                    let piece = 8u32.min(1 << size.ilog2());
                    let byte = self.f.with_constant(AND, byte, 255);
                    let byte = if piece == 8 {
                        self.f.un(ZEXT, I64, 0, byte)
                    } else {
                        byte
                    };
                    let value = self.f.with_constant(MUL, byte, 0x0101_0101_0101_0101);
                    for i in 0..size.div_ceil(piece) {
                        let mt = [U8, U16, I32, I64][piece.ilog2() as usize];
                        self.store(mt, to, (i * piece).min(size - piece), value);
                    }
                } else {
                    return None;
                }
                to
            }
            (STRCPY | STPCPY, &[to, from], [I64, I64], I64 | VOID) => {
                let length = self.string(from)?.len() as u32;
                self.add(Inst::new(COPY, VOID, 0, to, from, length + 1));
                self.f
                    .plus(to, if is == STPCPY { length as i64 } else { 0 })
            }
            (MEMCMP | BCMP | STRNCMP, _, _, I32) if size == Some(0) => self.f.int(I32, 0),
            (MEMCMP | BCMP | STRCMP | STRNCMP, &[a, b, ..], _, I32) if a == b => self.f.int(I32, 0),
            (MEMCMP | BCMP, &[a, b, n], [I64, I64, I64], I32) => {
                let is_tested = is == BCMP || self.f.is_merely_tested(call);
                let inline = size.and_then(|size| self.compare_memory(call, a, b, size, is_tested));
                if inline.is_none() && may_grow && size.is_none() {
                    self.compare_first(call, a, b, Some(n));
                    return Some(0);
                }
                inline?
            }
            (STRCMP, &[a, b], [I64, I64], I32) | (STRNCMP, &[a, b, _], [I64, I64, I64], I32) => {
                let most = if is == STRCMP {
                    Some(usize::MAX)
                } else {
                    size.map(|it| it as usize)
                };
                let (x, y) = (self.string(a), self.string(b));
                let count = most.map(|most| {
                    x.iter()
                        .chain(&y)
                        .fold(most, |all, it| all.min(it.len() + 1))
                });
                match (x, y, count) {
                    (Some(x), Some(y), Some(n)) => self
                        .f
                        .int(I32, x[..n.min(x.len())].cmp(&y[..n.min(y.len())]) as i64),
                    (.., Some(1)) => self.difference(a, b, 0),
                    (Some(_), _, Some(n)) | (_, Some(_), Some(n))
                        if may_grow && n <= MOST_BYTES_COMPARED_ONE_BY_ONE =>
                    {
                        self.compare_one_by_one(call, a, b, n as u32);
                        return Some(0);
                    }
                    _ if may_grow => {
                        self.compare_first(call, a, b, arguments.get(2).copied());
                        return Some(0);
                    }
                    _ => return None,
                }
            }
            (STRLEN, &[s], [I64], I64) => {
                let choice = *self.f.at(s);
                if let Some(it) = self.string(s) {
                    self.f.int(I64, it.len() as i64)
                } else if choice.op == SELECT
                    && let (Some(x), Some(y)) = (self.string(choice.b), self.string(choice.c))
                {
                    let (x, y) = (
                        self.f.int(I64, x.len() as i64),
                        self.f.int(I64, y.len() as i64),
                    );
                    self.f.select(choice.a, x, y)
                } else if self.f.is_merely_tested(call) {
                    let first = self.load(U8, s, 0);
                    self.f.un(ZEXT, I64, 0, first)
                } else {
                    return None;
                }
            }
            (STRCHR, &[s, c], [I64, I32], I64) | (MEMCHR, &[s, c, _], [I64, I32, I64], I64) => {
                let bytes = match is {
                    STRCHR => [self.string(s)?, vec![0]].concat(),
                    _ => self
                        .world
                        .constant_bytes(self.f, s, size?)
                        .filter(|it| Some(it.len() as u32) == size)?,
                };
                if let Some(c) = self.f.constant(c) {
                    match index_of_char(&bytes, c as u8) {
                        Some(at) => self.f.plus(s, at as i64),
                        None => self.f.int(I64, 0),
                    }
                } else if self.f.is_merely_tested(call) {
                    let is_found = self.f.is_among(c, &bytes)?;
                    self.f.un(ZEXT, I64, 0, is_found)
                } else {
                    return None;
                }
            }
            (ISDIGIT, &[c], [I32], I32) => self.f.is_within(c, b'0' as u64, b'9' as u64),
            (FREE, &[it], _, VOID) if self.f.constant(it) == Some(0) => it,
            (PRINTF, [_, ..], _, VOID) | (FPRINTF, [_, _, ..], _, VOID) => {
                self.print(call, is, &arguments)?
            }
            (FPUTS, &[s, stream], [I64, I64], VOID) => {
                let (one, length) = (self.f.int(I64, 1), self.string(s)?.len());
                let length = self.f.int(I64, length as i64);
                self.call_instead(call, FWRITE, VOID, &[s, one, length, stream])?
            }
            _ if self.f.flags & FN_STRICT != 0
                || types.iter().any(|&it| it != d.ty)
                || !is_used =>
            {
                return None;
            }
            _ if !matches!(d.ty, F32..=F80) || (d.ty == F80 && self.f.is_arm64()) => return None,
            (SQUARE_ROOT, &[x], ..) => {
                let root = self.f.un(SQRT, d.ty, 0, x);
                let zero = self.f.zero(d.ty);
                let is_negative = self.f.cmp(C_LT, x, zero);
                if self.f.at(is_negative).op != CONST || self.f.at(is_negative).imm() != 0 {
                    // The call remains for the sake of `errno`.
                    let off = self.branch_off(is_negative, UNLIKELY);
                    let between = self.f.split_edge(self.f.block(off).preds[0], self.b);
                    let copy = self.f.append(off, d);
                    self.f.uses[copy] = 0;
                    (
                        self.f.block_mut(off).is_cold,
                        self.f.block_mut(between).is_cold,
                    ) = (true, false);
                    self.f.jump(off, self.b);
                }
                root
            }
            (POWER, &[x, y], ..) => match self.f.number_in(y)? {
                1.0 => x,
                2.0 => self.f.bin(MUL, d.ty, x, x),
                _ => return None,
            },
            (MAXIMUM | MINIMUM, &[x, y], ..) if d.ty != F80 => {
                let op = if is == MAXIMUM { FMAX } else { FMIN };
                if self.f.is_arm64() {
                    return Some(self.f.intern(Inst::new(op, d.ty, 0, x, y, 0)));
                }
                let (x, y) = if self.f.number_in(y).is_some() {
                    (y, x)
                } else {
                    (x, y)
                };
                let (is_none, either) = (
                    self.f.cmp(C_UNORD, x, x),
                    self.f.intern(Inst::new(op, d.ty, 0, y, x, 0)),
                );
                self.f.select(is_none, y, either)
            }
            _ => return None,
        };
        Some(result)
    }
}

/// Uses have just been counted, and a sweep has to follow.
pub(super) fn simplify_calls(f: &mut Func, c: &Cfg, world: &World<'_>, may_grow: bool) -> bool {
    let is_known = |&v: &V| f.at(v).op == CALL && world.traits_of(f.at(v)).is != 0;
    if !c
        .order
        .iter()
        .any(|&b| f.block(b).insts.iter().any(is_known))
    {
        return false;
    }
    let often = if may_grow {
        frequencies(f, c)
    } else {
        Vec::new()
    };
    let (mut it, mut has_changed) = (
        Calls {
            f,
            world,
            b: 0,
            at: 0,
            is_warm: false,
        },
        false,
    );
    for &b in &c.order {
        (it.b, it.at) = (b, 0);
        it.is_warm = may_grow && often[b as usize] >= 0.05 && !it.f.block(b).is_cold;
        while let Some(&v) = it.f.block(it.b).insts.get(it.at) {
            let is_call = it.f.at(v).op == CALL && may!(it.f, "call {v}");
            let Some(result) = is_call.then(|| it.simplify(v)).flatten() else {
                it.at += 1;
                continue;
            };
            has_changed = true;
            if result != 0 {
                it.f.block_mut(it.b).insts.remove(it.at);
                if it.f.uses[v] != 0 {
                    it.f.replace(v, result);
                }
            }
        }
    }
    has_changed
}
