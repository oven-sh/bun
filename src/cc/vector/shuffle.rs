//! Puts the bytes of vectors in another order.
use super::{Kept, Registers, in_register, size_of};
use crate::expr::*;
use crate::features::*;
use crate::ir::*;
use crate::lex::*;
use crate::target::Arch;
use crate::types::*;
use crate::*;

/// For each byte of the result, which byte it is of what lies in a row. Below zero: any.
type Order = [i32];

fn agrees(order: &Order, with: impl Fn(i32) -> i32) -> bool {
    (0..).zip(order).all(|(i, &it)| it < 0 || it == with(i))
}

/// If it leaves units of so many bytes as they are.
fn in_units(order: &Order, size: i32) -> Option<Vec<i32>> {
    let unit = |it: &Order| {
        let Some((i, &known)) = (0..).zip(it).find(|it| *it.1 >= 0) else {
            return Some(-1);
        };
        let start = known - i;
        (start % size == 0 && agrees(it, |i| start + i)).then_some(start / size)
    };
    order.chunks(size as usize).map(unit).collect()
}

/// Two bits for each of four.
fn as_number(units: &[i32]) -> i32 {
    (0..).zip(units).fold(0, |all, (i, &it)| {
        all | (if it < 0 { i } else { it & 3 }) << (i * 2)
    })
}

/// The bytes of the second operand come first.
fn turned(order: &Order, size: i32) -> Vec<i32> {
    (order.iter())
        .map(|&it| if it < 0 { it } else { it ^ size })
        .collect()
}

/// What one instruction does to each 16 bytes of two operands.
fn instruction_of_x64(order: &Order) -> Option<String> {
    for (size, name) in [(1, "bw"), (2, "wd"), (4, "dq"), (8, "qdq")] {
        for (start, half) in [(0, 'l'), (8, 'h')] {
            if agrees(order, |i| {
                start + i / (size * 2) * size + i % size + ((i / size) & 1) * 16
            }) {
                return Some(format!("punpck{half}{name}"));
            }
        }
    }
    let words = in_units(order, 2);
    if let Some(words) = words.filter(|it| (0..).zip(it).all(|(i, &it)| it < 0 || it & 7 == i)) {
        let second = (0..)
            .zip(words)
            .fold(0, |all, (i, it)| all | ((it >= 8) as i32) << i);
        return Some(format!("pblendw ${second},"));
    }
    if let Some(units) = in_units(order, 4)
        && units[..2].iter().all(|&it| it < 4)
        && units[2..].iter().all(|&it| !(0..4).contains(&it))
    {
        return Some(format!("shufps ${},", as_number(&units)));
    }
    let by = (1..16).find(|by| agrees(order, |i| (i + by) ^ 16))?;
    Some(format!("palignr ${by},"))
}

/// The same for one operand.
fn instruction_of_x64_for_one(order: &Order) -> Option<String> {
    if let Some(units) = in_units(order, 4) {
        return Some(format!("pshufd ${},", as_number(&units)));
    }
    let words = in_units(order, 2)?;
    let (low, high) = words.split_at(4);
    if agrees(high, |i| i + 4) && low.iter().all(|&it| it < 4) {
        Some(format!("pshuflw ${},", as_number(low)))
    } else if agrees(low, |i| i) && high.iter().all(|&it| !(0..4).contains(&it)) {
        Some(format!("pshufhw ${},", as_number(high)))
    } else {
        None
    }
}

/// What one instruction brings together from two operands, and the order into which that has to be put.
fn in_two_steps(order: &Order, arch: Arch) -> Option<(Vec<i32>, Vec<i32>)> {
    let by_turns = |size: i32, start: i32| {
        (0..16).map(move |i| start + i / (size * 2) * size + i % size + ((i / size) & 1) * 16)
    };
    let mut candidates: Vec<Vec<i32>> = Vec::new();
    for size in [8, 4, 2, 1] {
        candidates.extend([0, 8].map(|start| by_turns(size, start).collect()));
    }
    if arch == Arch::X64 {
        candidates.push(
            (0..16)
                .map(|i| i + order.iter().any(|&it| it / 2 == i / 2 + 8) as i32 * 16)
                .collect(),
        );
        let (units, mut pairs) = (
            in_units(order, 4).unwrap_or_default(),
            [Vec::new(), Vec::new()],
        );
        for &it in units.iter().filter(|&&it| it >= 0) {
            if !pairs[it as usize / 4].contains(&it) {
                pairs[it as usize / 4].push(it);
            }
        }
        if let ([a, ..], [b, ..]) = (&pairs[0][..], &pairs[1][..]) {
            let four = [
                *a,
                pairs[0][pairs[0].len() - 1],
                *b,
                pairs[1][pairs[1].len() - 1],
            ];
            candidates.push((0..16).map(|i| four[i as usize / 4] * 4 + i % 4).collect());
        }
    }
    candidates.into_iter().find_map(|first| {
        let place = |&it: &i32| {
            if it < 0 {
                Some(it)
            } else {
                Some(first.iter().position(|&other| other == it)? as i32)
            }
        };
        let then = order.iter().map(place).collect::<Option<Vec<i32>>>()?;
        Some((first, then))
    })
}

impl dyn Registers + '_ {
    pub(crate) fn shuffle_16_bytes(&mut self, operands: &[u32], order: &Order) -> u32 {
        let one = match *operands {
            [] => return self.repeated(V128, &[0]),
            [a] if agrees(order, |i| i) => return a,
            [a] => self.shuffle_at_once(a, None, order),
            [a, b] => (self.shuffle_at_once(a, Some(b), order))
                .or_else(|| self.shuffle_at_once(b, Some(a), &turned(order, 16))),
            _ => None,
        };
        if let Some(n) = one {
            return n;
        } else if let [_, _] = operands
            && let Some((first, then)) = in_two_steps(order, self.arch())
        {
            let both = self.shuffle_16_bytes(operands, &first);
            return self.shuffle_16_bytes(&[both], &then);
        }
        let mut all = 0;
        for (i, &it) in (0..).zip(operands) {
            let own = order
                .iter()
                .map(|&it| if it >> 4 == i { it as u8 & 15 } else { 128 });
            let indices = self.value_of_bytes(V128, &own.collect::<Vec<_>>());
            all = match (self.arch(), i) {
                (Arch::X64, 0) => self.sse("pshufb", false, it, indices),
                (Arch::X64, _) => {
                    let n = self.sse("pshufb", false, it, indices);
                    self.bitwise("or", all, n)
                }
                (_, 0) => self.insn(V128, "=rr tbl %0.16b,{%1.16b},%2.16b", &[it, indices]),
                _ => self.insn(V128, "=tRR tbx %0.16b,{%2.16b},%3.16b", &[all, it, indices]),
            };
        }
        all
    }

    fn shuffle_at_once(&mut self, a: u32, b: Option<u32>, order: &Order) -> Option<u32> {
        if self.arch() == Arch::Arm64 {
            return self.shuffle_on_arm64(a, b, order);
        }
        let Some(b) = b else {
            let name = instruction_of_x64_for_one(order)?;
            return Some(self.sse1(&name, self.type_of(a), a));
        };
        if let Some(name) = instruction_of_x64(order) {
            return Some(self.sse(&name, false, a, b));
        }
        let units = (0..).zip(in_units(order, 4)?);
        let [(to, from @ 4..)] = units
            .filter(|&(i, it)| it >= 0 && it != i)
            .collect::<Vec<_>>()[..]
        else {
            return None;
        };
        let text = format!("=0r ~insertps ${},%2,[%1,]%0", (from & 3) << 6 | to << 4);
        Some(self.insn(V128, &text, &[a, b]))
    }

    fn shuffle_on_arm64(&mut self, a: u32, b: Option<u32>, order: &Order) -> Option<u32> {
        let (mask, second) = if b.is_some() { (31, '2') } else { (15, '1') };
        let operands = [a, b.unwrap_or(a)];
        let (letters, operands) =
            [("=r", &operands[..1]), ("=rr", &operands[..])][b.is_some() as usize];
        for size in [8, 4, 2, 1] {
            let (t, lane) = (super::arm64::lanes(V128, size as u32), |i| i / size);
            let letter = &t[t.len() - 1..];
            let is = |unit: &dyn Fn(i32) -> i32| {
                agrees(order, |i| (unit(lane(i)) * size + i % size) & mask)
            };
            let count = 16 / size;
            for half in 0..2 {
                let name = if is(&|i| half * count / 2 + i / 2 + (i & 1) * count) {
                    "zip"
                } else if is(&|i| i * 2 + half) {
                    "uzp"
                } else if is(&|i| (i & !1) + half + (i & 1) * count) {
                    "trn"
                } else {
                    continue;
                };
                let text = format!("{letters} {name}{} %0.{t},%1.{t},%{second}.{t}", half + 1);
                return Some(self.insn(V128, &text, operands));
            }
            let Some(units) = in_units(order, size) else {
                continue;
            };
            let first = *units.iter().find(|&&it| it >= 0)?;
            if agrees(&units, |_| first) {
                let text = format!("=r dup %0.{t},%1.{letter}[{first}]");
                return Some(self.insn(V128, &text, &[a]));
            }
            for within in [2, 4, 8] {
                if within > size && agrees(&units, |i| i ^ (within / size - 1)) {
                    return Some(self.neon1(&format!("rev{}", within * 8), size as u32, a));
                }
            }
            let mut moved = (0..).zip(&units).filter(|&(i, &it)| it >= 0 && it != i);
            if let (Some((to, from)), None) = (moved.next(), moved.next()) {
                let letters = if b.is_some() { "=tR" } else { "=t" };
                if b.is_none() || *from >= count {
                    let from = from % count;
                    let text =
                        format!("{letters} mov %0.{letter}[{to}],%{second}.{letter}[{from}]");
                    return Some(self.insn(V128, &text, operands));
                }
            }
        }
        let by = (1..16).find(|by| agrees(order, |i| (i + by) & mask))?;
        let text = format!("{letters} ext %0.16b,%1.16b,%{second}.16b,#{by}");
        Some(self.insn(V128, &text, operands))
    }

    /// With registers of more than 128 bits.
    pub(crate) fn shuffle_wide(
        &mut self,
        a: u32,
        b: u32,
        is_one: bool,
        order: &Order,
    ) -> Option<u32> {
        let ty = self.type_of(a);
        let size = size_of(ty) as i32;
        if agrees(order, |i| i) {
            return Some(a);
        }
        let stays = (0..)
            .zip(order)
            .all(|(i, &it)| it < 0 || it % size / 16 == i / 16);
        let mut common = [-1; 16];
        for (i, &it) in order.iter().enumerate().filter(|it| *it.1 >= 0) {
            common[i % 16] = it / size * 16 + it % 16;
        }
        let is_common =
            |i: i32| common[i as usize % 16] / 16 * size + common[i as usize % 16] % 16 + (i & !15);
        if stays && agrees(order, is_common) {
            let is_there = |it: &Self, name: &String| match name.as_bytes() {
                [b's', ..] => true,
                [b'p', b'b', ..] => ty == V256 && it.computes_integers(1, ty),
                [b'p', b's', b'h', b'u', b'f', b'd', ..] | [.., b'd', b'q'] => {
                    it.computes_integers(4, ty)
                }
                _ => it.computes_integers(1, ty),
            };
            if is_one {
                if let Some(name) =
                    instruction_of_x64_for_one(&common).filter(|it| is_there(self, it))
                {
                    return Some(self.sse1(&name, ty, a));
                }
            } else if let Some(name) = instruction_of_x64(&common).filter(|it| is_there(self, it)) {
                return Some(self.sse(&name, false, a, b));
            } else if let Some(name) =
                instruction_of_x64(&turned(&common, 16)).filter(|it| is_there(self, it))
            {
                return Some(self.sse(&name, false, b, a));
            }
        }
        if ty == V256
            && let Some(halves) = in_units(order, 16)
        {
            let number = halves[0].max(0) | halves[1].max(0) << 4;
            return Some(self.sse(&format!("perm2f128 ${number},"), false, a, b));
        }
        let indices = |it: &mut Self, unit: usize| {
            let (units, mut bytes) = (in_units(order, unit as i32)?, [0; 64]);
            for (i, index) in units.into_iter().enumerate() {
                bytes[i * unit] = index.max(0) as u8;
            }
            Some(it.value_of_bytes(ty, &bytes))
        };
        if ty == V512 {
            let has_words = self.features_with(ty) & AVX512BW != 0;
            let (indices, text) = if let Some(indices) = indices(self, 4) {
                (indices, "=tro vpermt2d %3,%2,%0")
            } else if let Some(indices) = indices(self, 2).filter(|_| has_words) {
                (indices, "=tro vpermt2w %3,%2,%0")
            } else {
                return self
                    .shuffle_within_lanes(a, b, order)
                    .filter(|_| stays && has_words);
            };
            return Some(self.insn(ty, text, &[a, indices, b]));
        } else if !self.computes_integers(4, ty) {
            return None;
        }
        if let Some(units) = in_units(order, 8).filter(|_| is_one) {
            return Some(self.sse1(&format!("permq ${},", as_number(&units)), ty, a));
        } else if let Some(indices) = indices(self, 4) {
            let indices = self.rereadable(indices);
            let first = self.sse("permd", false, indices, a);
            if is_one {
                return Some(first);
            }
            let units = in_units(order, 4)?.into_iter();
            let number = (0..)
                .zip(units)
                .fold(0, |all, (i, it)| all | ((it >= 8) as i32) << i);
            let second = self.sse("permd", false, indices, b);
            return Some(self.sse(&format!("pblendd ${number},"), false, first, second));
        }
        self.shuffle_within_lanes(a, b, order).filter(|_| stays)
    }

    fn shuffle_within_lanes(&mut self, a: u32, b: u32, order: &Order) -> Option<u32> {
        let ty = self.type_of(a);
        let mut picked =
            [a, b]
                .into_iter()
                .zip([0, size_of(ty) as i32])
                .filter_map(|(n, start)| {
                    let is_own = |it: i32| (start..start + size_of(ty) as i32).contains(&it);
                    let own = order
                        .iter()
                        .map(|&it| if is_own(it) { it as u8 & 15 } else { 128 });
                    let indices = self.value_of_bytes(ty, &own.collect::<Vec<_>>());
                    (order.iter().any(|&it| is_own(it)))
                        .then(|| self.sse("pshufb", false, n, indices))
                });
        let (first, second) = (picked.next()?, picked.next());
        Some(second.map_or(first, |it| self.bitwise("or", first, it)))
    }
}

impl Tu {
    /// Each source counts as large as the largest.
    pub(super) fn shuffle(&mut self, sources: &[Kept], order: &Order, to: Ty) -> Ex {
        let sizes = || sources.iter().map(|it| self.t(it.ty).size as u32);
        let (from, least) = (sizes().fold(0, u32::max), sizes().fold(u32::MAX, u32::min));
        let size = order.len() as u32;
        let known = sources.iter().map(|it| match it.is_address {
            true => None,
            false => self.bytes_of_constant(it.n),
        });
        if let Some(known) = known.collect::<Option<Vec<_>>>() {
            let byte = |&it: &i32| {
                known[it.max(0) as usize / from as usize][it.max(0) as usize % from as usize]
            };
            let mut bytes = order.iter().map(byte).collect::<Vec<_>>();
            bytes.resize(bytes.len().max(4), 0);
            let each = (bytes.len() as u32).min(16);
            let parts = (bytes.chunks(16))
                .map(|it| self.value_of_bytes(in_register(each), it))
                .collect();
            return self.vector_of_parts(to, parts, each.min(size));
        }
        let mut each = self.size_of_parts(to);
        while each > 16 {
            let (mut parts, count) = (Vec::new(), from / each);
            for order in order.chunks(each as usize).filter(|_| each <= least) {
                let (used, order) = Self::parts_used(order, each);
                let mut read = |i: usize| {
                    let part = *used.get(i).or_else(|| used.first())?;
                    Some(self.bytes_of(sources[(part / count) as usize], each, part % count))
                };
                let operands = read(0).zip(read(1)).filter(|_| used.len() <= 2);
                let (it, is_one) = (self.registers(), used.len() == 1);
                let part = operands.and_then(|(a, b)| it.shuffle_wide(a, b, is_one, &order));
                parts.extend(part);
            }
            if parts.len() as u32 == size / each {
                return self.vector_of_parts(to, parts, each);
            }
            each /= 2;
        }
        let (unit, mut parts) = (least.min(16), Vec::new());
        for order in order.chunks(16) {
            let (used, relative) = Self::parts_used(order, unit);
            let mut order = [-1; 16];
            for (to, it) in order.iter_mut().zip(relative).filter(|it| it.1 >= 0) {
                *to = it / unit as i32 * 16 + it % unit as i32;
            }
            let count = from / unit;
            let operands = (used.iter())
                .map(|it| self.bytes_of(sources[(it / count) as usize], unit, it % count))
                .collect::<Vec<_>>();
            let operands = (operands.into_iter())
                .map(|it| self.same_bits(it, V128))
                .collect::<Vec<_>>();
            let part = self.registers().shuffle_16_bytes(&operands, &order);
            parts.push(self.same_bits(part, in_register(size.min(16))));
        }
        self.vector_of_parts(to, parts, size.min(16))
    }

    /// And the order if these lie in a row.
    fn parts_used(order: &Order, size: u32) -> (Vec<u32>, Vec<i32>) {
        let mut used = Vec::new();
        let relative = order.iter().map(|&it| {
            let Ok(byte) = u32::try_from(it) else {
                return it;
            };
            let known = used.iter().position(|&part| part == byte / size);
            let at = known.unwrap_or(used.len());
            if known.is_none() {
                used.push(byte / size);
            }
            (at as u32 * size + byte % size) as i32
        });
        let relative = relative.collect();
        (used, relative)
    }

    fn shuffle_elements(&mut self, sources: &[Kept], indices: &[i64], to: Ty) -> Ex {
        let (size, first) = (self.t(self.t(to).base).size, self.t(sources[0].ty).len);
        let largest = (sources.iter().map(|it| self.t(it.ty).size)).fold(0, i64::max);
        let mut order = vec![-1; self.t(to).size as usize];
        for (i, &it) in indices.iter().enumerate().filter(|it| *it.1 >= 0) {
            let start = match it - first {
                ..0 => it * size,
                in_second => largest + in_second * size,
            };
            (0..size)
                .for_each(|byte| order[i * size as usize + byte as usize] = (start + byte) as i32);
        }
        self.shuffle(sources, &order, to)
    }

    fn vector_arg(&mut self) -> Res<Kept> {
        let e = self.arg()?;
        if !self.is_vector(e.ty) {
            return self.err("vector required");
        }
        Ok(self.keep_vector(e))
    }

    /// `__builtin_shufflevector`
    pub(crate) fn shufflevector(&mut self) -> Res<Ex> {
        let (a, b, mut indices) = (self.vector_arg()?, self.vector_arg()?, Vec::new());
        let t = *self.t(a.ty);
        if self.t(self.t(b.ty).base).size != self.t(t.base).size {
            return self.err("the elements differ in size");
        }
        while self.tok.k() != RP {
            indices.push(self.const_int()?);
            if indices[indices.len() - 1] >= t.len + self.t(b.ty).len {
                return self.err("there is no such element");
            }
            self.eat(lex::COMMA)?;
        }
        let (x, y) = (*self.nd(a.n), *self.nd(b.n));
        if self.is_simple(a.n) && (x.op, x.a, x.b, x.c) == (y.op, y.a, y.b, y.c) {
            indices.iter_mut().for_each(|it| *it %= t.len);
        }
        let mut to = self.vector_like(t.base, indices.len() as i64, a.ty)?;
        if t.fl & TF_SPREADS != 0 {
            to = self.clone_type(to);
            self.tm(to).fl |= TF_SPREADS;
        }
        Ok(self.shuffle_elements(&[a, b], &indices, to))
    }

    /// `__builtin_shuffle`
    pub(crate) fn shuffle_by_vector(&mut self) -> Res<Ex> {
        let mut sources = vec![self.vector_arg()?, self.vector_arg()?];
        if self.tok.k() != RP {
            sources.push(self.vector_arg()?);
        }
        let mask = sources.remove(sources.len() - 1);
        let (ty, t) = (sources[0].ty & !3, *self.t(sources[0].ty));
        let is_alike = |it: &Kept| (self.t(it.ty).size, self.t(it.ty).len) == (t.size, t.len);
        if !is_alike(&mask) || !sources.iter().all(is_alike) || !self.is_int(self.t(mask.ty).base) {
            return self.err("the vectors differ in size");
        }
        let (last, mut indices) = (t.len * sources.len() as i64 - 1, Vec::new());
        for i in 0..t.len as u32 {
            let e = self.element_at(mask, i)?;
            indices.push(self.conv(e, T_INT)?);
        }
        if indices.iter().all(|&it| self.is_const(it)) {
            let known = indices.iter().map(|&it| self.nd(it).imm() & last);
            return Ok(self.shuffle_elements(&sources, &known.collect::<Vec<_>>(), ty));
        }
        if let ([a], 16, V128) = (&sources[..], t.len, t.mt) {
            let (mask, it) = (self.part_of(mask, V128, 0), self.registers());
            let low = it.repeated(V128, &[15]);
            let n = match it.arch() {
                Arch::X64 => {
                    let mask = it.bitwise("and", mask, low);
                    it.sse("pshufb", false, a.n, mask)
                }
                Arch::Arm64 => {
                    let mask = it.neon("and", 1, mask, low);
                    it.insn(V128, "=rr tbl %0.16b,{%1.16b},%2.16b", &[a.n, mask])
                }
            };
            return Ok(rvx(n, ty));
        }
        let row = self.array_of(t.base, last + 1)?;
        let row = self.address_of_temp(row);
        self.escapes(row);
        for (i, &it) in (0..).zip(&sources) {
            let (to, from) = (self.add_off(row, i * t.size), self.address_of_vector(it));
            let s = self.copy(to, from, t.size);
            self.eval(s);
        }
        let (first, mut elements) = (rvx(row, self.ptr_to(t.base)), Vec::new());
        for index in indices {
            let last = self.iconst(I32, last);
            let index = rvx(self.bin(AND, I32, index, last), T_UINT);
            let address = self.ptr_add(first, index, ADD)?.n;
            elements.push(self.rv(memx(address, t.base))?);
        }
        self.vector_from(ty, &elements)
    }
}
