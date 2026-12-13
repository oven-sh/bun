//! From lanes of one size to those of another.
use super::*;

/// Integers of so many bytes.
pub(super) fn whole(size: u32, is_unsigned: bool) -> Element {
    let signed = [I8, I16, I32, I64][size.ilog2() as usize];
    Element {
        mt: signed + (is_unsigned && size < 4) as u8,
        size,
        is_unsigned,
    }
}
pub(super) fn real(ty: u8) -> Element {
    Element {
        mt: ty,
        size: size_of(ty),
        is_unsigned: false,
    }
}

impl Known {
    pub(super) fn fits(self, size: u32, is_unsigned: bool) -> bool {
        match is_unsigned {
            true => self.lo >= 0 && (size == 8 || self.hi >> (size * 8) == 0),
            false => self.lo >> (size * 8 - 1) >= -1 && self.hi >> (size * 8 - 1) <= 0,
        }
    }
    /// The fewest bytes that tell it all.
    pub(super) fn least_size(self) -> u32 {
        let is_enough = |&it: &u32| self.fits(it, true) || self.fits(it, false);
        [1, 2, 4].into_iter().find(is_enough).unwrap_or(8)
    }
}

impl Stage<'_, '_> {
    pub(super) fn is_arm64(&self) -> bool {
        self.m.f.is_arm64()
    }
    pub(super) fn r(&mut self) -> &mut dyn Registers {
        &mut self.m
    }
    /// How many bytes of a register are in use.
    pub(super) fn bytes_in_part(&self, size: u32) -> u32 {
        (self.lanes * size).min(self.bytes)
    }
    pub(super) fn count_of_parts(&self, size: u32) -> u32 {
        self.lanes * size / self.bytes_in_part(size)
    }
    pub(super) fn type_for(&self, size: u32) -> u8 {
        if self.bytes_in_part(size) > 16 {
            V256
        } else {
            V128
        }
    }
    /// The bytes from this one on, of all the parts in a row, at the beginning of a register of 128 bits.
    fn piece(&mut self, parts: &[V], at: u32, count: u32) -> V {
        let size = size_of(self.m.f.ty(parts[0]));
        let half = self
            .r()
            .lane(parts[(at / size) as usize], V128, at % size / 16);
        let order: [i32; 16] = core::array::from_fn(|i| match (i as u32) < count {
            true => (at % 16) as i32 + i as i32,
            false => -1,
        });
        self.r().shuffle_16_bytes(&[half], &order)
    }
    pub(super) fn converted_to_wider(
        &mut self,
        parts: &[V],
        from: Element,
        to: Element,
    ) -> Option<Parts> {
        let (ty, count) = (
            self.type_for(to.size),
            self.bytes_in_part(to.size) / to.size * from.size,
        );
        let all = 0..self.count_of_parts(to.size);
        if self.is_arm64() {
            let name = match (from.is_float(), from.is_unsigned) {
                (true, _) => "fcvtl",
                (_, true) => "uxtl",
                _ => "sxtl",
            };
            let wide = lanes(V128, to.size);
            let half = |i: u32| {
                let (suffix, narrow) =
                    [("", lanes(F64, from.size)), ("2", lanes(V128, from.size))][i as usize % 2];
                let text = format!("=r {name}{suffix} %0.{wide},%1.{narrow}");
                self.m.insn(V128, &text, &[parts[i as usize / 2]])
            };
            return Some(all.map(half).collect());
        }
        let unpacks = ty == V128 && from.is_unsigned && !to.is_float() && to.size == from.size * 2;
        let part = |i: u32| {
            if unpacks && i % 2 == 1 {
                let (zero, name) = (self.m.f.zero(V128), ["punpckhbw", "punpckhwd", "punpckhdq"]);
                return Some(self.r().sse(
                    name[from.size.ilog2() as usize],
                    false,
                    parts[i as usize / 2],
                    zero,
                ));
            }
            let piece = self.piece(parts, i * count, count);
            self.r().convert(from, to, ty, piece)
        };
        all.map(part).collect()
    }
    pub(super) fn extended(
        &mut self,
        mut parts: Parts,
        mut from: u32,
        to: u32,
        is_unsigned: bool,
    ) -> Option<Parts> {
        let goes_by_steps = self.is_arm64()
            || (is_unsigned && self.type_for(to) == V128 && self.count_of_parts(to) > 1);
        while from < to {
            let next = if goes_by_steps { from * 2 } else { to };
            parts = self.converted_to_wider(
                &parts,
                whole(from, is_unsigned),
                whole(next, is_unsigned),
            )?;
            from = next;
        }
        Some(parts)
    }
    /// From floating point numbers of eight bytes to numbers of four.
    pub(super) fn converted_to_narrower(&mut self, parts: &[V], to: Element) -> Option<Parts> {
        let halves = parts
            .iter()
            .map(|&it| self.r().convert(real(F64), to, V128, it));
        let halves = halves.collect::<Option<Parts>>()?;
        Some(self.joined(halves))
    }
    /// Each fills half a register.
    pub(super) fn joined(&mut self, halves: Parts) -> Parts {
        let size = self.bytes / 2;
        match halves.as_chunks().0 {
            [] => halves,
            pairs => (pairs.iter())
                .map(|&[low, high]| self.r().join(low, high, size))
                .collect(),
        }
    }
    /// `pack` makes one register of two, and treats each 16 bytes by themselves. True if these are out of order then.
    fn packed(
        &mut self,
        parts: &[V],
        pack: &dyn Fn(&mut dyn Registers, V, V) -> V,
    ) -> (Parts, bool) {
        let is_wide = self.m.f.ty(parts[0]) == V256;
        match *parts {
            [only] if is_wide => {
                let (low, high) = (self.r().lane(only, V128, 0), self.r().lane(only, V128, 1));
                (vec![pack(self.r(), low, high)], false)
            }
            [only] => (vec![pack(self.r(), only, only)], false),
            _ => {
                let pairs = parts.as_chunks().0.iter();
                (pairs.map(|&[a, b]| pack(self.r(), a, b)).collect(), is_wide)
            }
        }
    }
    /// With saturation, if the range of the values leaves room for it.
    pub(super) fn packed_on_x64(
        &mut self,
        mut parts: Parts,
        mut from: u32,
        to: u32,
        is_unsigned: bool,
    ) -> Parts {
        let mut is_out_of_order = false;
        while from > to {
            let name = match from {
                8 => "shufps $136,",
                4 if is_unsigned && to == 2 => "packusdw",
                4 => "packssdw",
                _ if is_unsigned => "packuswb",
                _ => "packsswb",
            };
            let (count, was_out_of_order) = (parts.len(), is_out_of_order);
            (parts, is_out_of_order) = self.packed(&parts, &|r, a, b| r.sse(name, false, a, b));
            from /= 2;
            if was_out_of_order {
                let order: [u8; 32] =
                    core::array::from_fn(|i| [0, 4, 1, 5, 2, 6, 3, 7][i / 4] * (i % 4 == 0) as u8);
                let order = self.m.value_of_bytes(V256, &order);
                parts
                    .iter_mut()
                    .for_each(|it| *it = self.r().sse("permd", false, order, *it));
                is_out_of_order = false;
            } else if is_out_of_order && (from == to || count < 4) {
                parts
                    .iter_mut()
                    .for_each(|it| *it = self.r().sse1("permq $216,", V256, *it));
                is_out_of_order = false;
            }
        }
        parts
    }
    fn truncated(&mut self, mut parts: Parts, mut from: u32, to: u32, range: Known) -> Parts {
        if self.is_arm64() {
            while from > to {
                from /= 2;
                parts = self.packed(&parts, &|r, a, b| r.neon("uzp1", from, a, b)).0;
            }
            return parts;
        }
        if from == 8 && to < 8 {
            parts = self.packed_on_x64(parts, 8, 4, false);
            from = 4;
        }
        let is_unsigned = !range.fits(to, false) || range.fits(to, true);
        if from > to && is_unsigned && !range.fits(to, true) {
            let low = self.filled_with((1 << (to * 8)) - 1, from)[0];
            parts
                .iter_mut()
                .for_each(|it| *it = self.r().bitwise("and", *it, low));
        }
        self.packed_on_x64(parts, from, to, is_unsigned)
    }
    /// The lanes hold what is lowest of values in this range. They can only grow if that is all there is.
    pub(super) fn resized(
        &mut self,
        parts: Parts,
        from: u32,
        to: u32,
        range: Known,
    ) -> Option<Parts> {
        match from < to {
            true => self.extended(parts, from, to, range.fits(from, true)),
            false => Some(self.truncated(parts, from, to, range)),
        }
    }
    /// The lanes of a part, of which each has so many bytes.
    pub(super) fn reversed(&mut self, part: V, size: u32) -> Option<V> {
        let (bytes, size) = (self.bytes_in_part(size) as i32, size as i32);
        let from = |i: i32| {
            if i < bytes {
                bytes - size - i / size * size + i % size
            } else {
                -1
            }
        };
        let order: Vec<i32> = (0..bytes.max(16)).map(from).collect();
        if bytes <= 16 {
            return Some(self.r().shuffle_16_bytes(&[part], &order));
        } else if size >= 4 {
            return self.r().shuffle_wide(part, part, true, &order);
        }
        let within: Vec<i32> = order.iter().map(|it| it ^ 16).collect();
        let part = self.r().shuffle_wide(part, part, true, &within)?;
        Some(self.r().sse1("permq $78,", V256, part))
    }
}
