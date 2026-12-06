//! The lanes of what stands for a bundle.
use super::bundles::{Made, Piece, Source};
use super::*;

/// The register and the number of the element.
type Element16 = Option<(V, u32)>;

impl Stage<'_, '_> {
    fn made_of(&self, v: V) -> &Made {
        &self.plan.bundles[self.m.f.at(v).b as usize].made
    }
    fn size_of_phis(&self, v: V) -> u32 {
        let (ty, range) = (self.m.f.ty(v), self.range_of(v));
        if ty > I64 || self.lanes * size_of(ty) <= 16 {
            size_of(ty)
        } else {
            range.least_size()
        }
    }
    pub(super) fn natural_size_of_bundle(&mut self, v: V) -> u32 {
        let Made::Gathered(sources) = self.made_of(v) else {
            return self.range_of(v).least_size();
        };
        sources.clone().into_iter().fold(0, |all, it| match it {
            Source::Lane(from, _) => all.max(self.natural_size(self.plan.bundles[from as usize].v)),
            Source::Element(it) => all.max(it.size.min(size_of(self.m.f.ty(v)))),
            _ => all,
        })
    }
    /// What stands for the bundles from which the lanes come.
    pub(super) fn origins_of(&self, v: V) -> Option<Vec<V>> {
        let Made::Gathered(sources) = self.varies(v).then(|| self.made_of(v))? else {
            return None;
        };
        let origin = |&it: &Source| {
            if let Source::Lane(from, _) = it {
                Some(self.plan.bundles[from as usize].v)
            } else {
                None
            }
        };
        let has_elements = sources.iter().any(|it| matches!(it, Source::Element(_)));
        (!has_elements).then(|| sources.iter().filter_map(origin).collect())
    }
    pub(super) fn size_to_gather(&mut self, v: V, wanted: u32) -> u32 {
        let Made::Gathered(sources) = self.made_of(v) else {
            return self.size_of_phis(v);
        };
        let sizes = sources.iter().map(|it| {
            if let Source::Element(it) = it {
                it.size
            } else {
                8
            }
        });
        let most = sizes.fold(wanted, u32::min);
        match self.natural_size(v) {
            size if size == 0 || self.count_of_parts(wanted) == 1 => most,
            size => most.min(size.max(self.range_of(v).least_size())),
        }
    }
    /// If it is known ahead.
    pub(super) fn number_in_lane(&mut self, v: V, lane: usize, depth: u32) -> Option<V> {
        let d = *self.m.f.at(v);
        match d.op {
            CONST | FCONST => Some(v),
            PARAM if self.varies(v) => match self.made_of(v) {
                Made::Gathered(sources) if let Source::Number(it) = sources[lane] => Some(it),
                _ => None,
            },
            ADD..=BITCAST if depth != 0 && self.varies(v) => {
                let a = self.number_in_lane(d.a, lane, depth - 1)?;
                let b = if d.arity() == 2 {
                    self.number_in_lane(d.b, lane, depth - 1)?
                } else {
                    0
                };
                let folded = self.m.f.remake(Inst { a, b, ..d });
                self.number_in_lane(folded, lane, 0)
            }
            _ => None,
        }
    }
    pub(super) fn numbers_in(&mut self, v: V) -> Option<Vec<i64>> {
        if self.plan.bundles.is_empty() {
            return None;
        }
        (0..self.lanes as usize)
            .map(|lane| {
                self.number_in_lane(v, lane, 3)
                    .map(|it| self.m.f.at(it).imm())
            })
            .collect()
    }
    pub(super) fn lanes_with(&mut self, numbers: &[i64], size: u32) -> Parts {
        let count = self.bytes_in_part(size) / size;
        let part = |numbers: &[i64]| {
            let bytes: Vec<u8> = (numbers.iter())
                .flat_map(|it| it.to_le_bytes().into_iter().take(size as usize))
                .collect();
            self.r().repeated(V128, &bytes)
        };
        numbers.chunks(count as usize).map(part).collect()
    }
    /// The lanes are negated where the number is negative.
    pub(super) fn with_signs(&mut self, a: &[V], signs: &[i64], e: Element) -> Option<Parts> {
        if e.is_float() {
            let bits: Vec<i64> = signs
                .iter()
                .map(|&it| ((it < 0) as i64) << (e.size * 8 - 1))
                .collect();
            let bits = self.lanes_with(&bits, e.size);
            return self.computed_by(XOR, whole(e.size, true), a, &bits);
        } else if e.size == 8 {
            let masks: Vec<i64> = signs.iter().map(|it| it >> 63).collect();
            let masks = self.lanes_with(&masks, 8);
            let inverse = self.computed_by(XOR, e, a, &masks)?;
            return self.computed_by(SUB, e, &inverse, &masks);
        }
        let signs: Vec<i64> = signs.iter().map(|it| it.signum()).collect();
        let (signs, name) = (
            self.lanes_with(&signs, e.size),
            format!("psign{}", letter_for(e.size)),
        );
        match self.is_arm64() {
            true => self.computed_by(MUL, e, a, &signs),
            false => self.both(a, &signs, |r, x, y| Some(r.sse(&name, false, x, y))),
        }
    }
    /// If the value is another one but for the signs of some lanes: that one, and numbers with these signs.
    pub(super) fn as_signed(&mut self, v: V) -> Option<(V, Vec<i64>)> {
        let d = *self.m.f.at(v);
        let (one, sign) = if d.ty == F32 {
            (1f32.to_bits() as i64, 1 << 31)
        } else {
            (1f64.to_bits() as i64, i64::MIN)
        };
        let numbers = self.numbers_in(d.b * (d.op == MUL) as u32)?;
        let signs = numbers.iter().map(|it| if it & sign != 0 { -1 } else { 1 });
        numbers
            .iter()
            .all(|it| it & !sign == one)
            .then(|| (d.a, signs.collect()))
    }

    fn read_from(&mut self, it: Piece, offset: u32, bytes: u32) -> V {
        let (address, mt) = (
            self.m.f.plus(it.address, offset as i64),
            Self::type_in_memory(bytes),
        );
        let key = [address, bytes, it.ahead_of];
        if let Some(known) = self.read.iter().find(|it| it.0 == key) {
            return known.1;
        }
        let (f, d) = (
            &mut *self.m.f,
            Inst::new(LOAD, vt_of(mt), mt, address, 0, 0),
        );
        let v = if it.ahead_of == 0 {
            f.intern(d.with(it.fl))
        } else {
            let v = f.push(d.with(it.fl | STAYS), f.block_of[it.ahead_of]);
            (f.rank[v], f.known[v]) = (f.rank[it.ahead_of], f.known_of(&d));
            self.inserted.push([it.ahead_of, v]);
            v
        };
        let weight_so_far = core::mem::replace(&mut self.m.most_weight, u32::MAX);
        self.m.charge(v, 1);
        self.m.most_weight = weight_so_far;
        self.read.push((key, v));
        v
    }
    pub(super) fn row(&mut self, v: V, size: u32, is_unsigned: bool) -> Option<Parts> {
        let Made::Row(pieces) = self.made_of(v) else {
            unreachable!()
        };
        let (pieces, own) = (pieces.clone(), size_of(self.m.f.at(v).x));
        let (in_part, in_piece) = (self.bytes_in_part(size) / size, pieces[0].count);
        let (at_once, parts) = (in_part.min(in_piece), 0..self.count_of_parts(size));
        let part = |part: u32| {
            let (lanes, known) = (
                (part * in_part..(part + 1) * in_part).step_by(at_once as usize),
                self.read.len(),
            );
            let read = |lane: u32| {
                Some(self.read_from(
                    *pieces.get((lane / in_piece) as usize)?,
                    lane % in_piece * own,
                    at_once * own,
                ))
            };
            let (mut all, mut bytes): (Parts, u32) =
                (lanes.map_while(read).collect(), at_once * own);
            while all.len() > 1 {
                all = (all.as_chunks().0.iter())
                    .map(|&[low, high]| self.r().join(low, high, bytes))
                    .collect();
                bytes *= 2;
            }
            match all.first() {
                Some(&read) => self.in_lanes(
                    read,
                    own,
                    size,
                    is_unsigned,
                    at_once == in_part && self.read.len() != known,
                ),
                None => Some(self.m.f.zero(V128)),
            }
        };
        parts.map(part).collect()
    }

    /// Elements of this size from anywhere.
    fn collected(&mut self, from: &[Element16], size: u32) -> V {
        let mut registers: Parts = Vec::new();
        for &(it, _) in from.iter().flatten() {
            if !registers.contains(&it) {
                registers.push(it);
            }
        }
        let have_same_place = |it: &[Element16; 2]| matches!(*it, [Some(a), Some(b)] if a.1 == b.1);
        let pairs = from.as_chunks().0;
        if registers.len() > 2 && pairs.iter().all(have_same_place) {
            let in_half = 8 / size;
            let pair = |it: &[Element16; 2]| {
                let ((a, at), (b, _)) = (it[0]?, it[1]?);
                Some((self.by_turns([a, b], size, at / in_half), at % in_half))
            };
            let pairs: Vec<Element16> = pairs.iter().map(pair).collect();
            return self.collected(&pairs, size * 2);
        } else if registers.len() > 2 && size == 4 {
            let (spread, pick) = if self.is_arm64() {
                ([0, 1], [0, 1, 0, 1])
            } else {
                ([0, 2], [0, 2, 0, 2])
            };
            let half = |it: &[Element16; 2]| {
                let mut two = [None; 4];
                (two[spread[0]], two[spread[1]]) = (it[0], it[1]);
                self.collected(&two, 4)
            };
            let halves: Parts = pairs.iter().map(half).collect();
            let both: Vec<Element16> = (0..4).map(|i| Some((halves[i / 2], pick[i]))).collect();
            return self.collected(&both, 4);
        }
        let byte = |at: u32| match from.get((at / size) as usize) {
            Some(&Some((it, element))) => {
                let number = registers
                    .iter()
                    .position(|&other| other == it)
                    .expect("is among them");
                (number as u32 * 16 + element * size + at % size) as i32
            }
            _ => -1,
        };
        let order: Vec<i32> = (0..16).map(byte).collect();
        self.r().shuffle_16_bytes(&registers, &order)
    }
    fn gathered(&mut self, sources: &[Source], ty: u8, size: u32) -> Option<V> {
        let (count, mt) = (
            sources.len() as u32,
            if ty > I64 { ty } else { whole(size, true).mt },
        );
        let number = |it: &Source| {
            if let Source::Number(v) = *it {
                self.m.f.at(v).imm()
            } else {
                0
            }
        };
        let numbers: Vec<i64> = sources.iter().map(number).collect();
        let (numbers, are_zeros) = (
            self.lanes_with(&numbers, size)[0],
            numbers.iter().all(|&it| it == 0),
        );
        let element = |(&it, i): (&Source, u32)| match it {
            Source::Lane(from, lane) => {
                let parts = self.lanes_of(self.plan.bundles[from as usize].v, size)?;
                Some(Some((parts[(lane / count) as usize], lane % count)))
            }
            Source::Element(it) => Some(Some((it.of, it.offset / size))),
            Source::Number(_) => Some(Some((numbers, i))),
            Source::Scalar(_) => Some(None),
        };
        let elements = sources
            .iter()
            .zip(0..)
            .map(element)
            .collect::<Option<Vec<Element16>>>()?;
        let has_lanes = sources
            .iter()
            .any(|it| matches!(it, Source::Lane(..) | Source::Element(_)));
        let mut all = elements.iter().any(Option::is_some).then(|| {
            if has_lanes {
                self.collected(&elements, size)
            } else {
                numbers
            }
        });
        for (&it, i) in sources.iter().zip(0..) {
            let Source::Scalar(v) = it else {
                continue;
            };
            if self.leads_to_private_object(v) {
                return no();
            }
            let (is_read, starts) = (
                self.m.f.at(v).op == LOAD,
                i == 0 && !has_lanes && (all.is_none() || are_zeros),
            );
            let scalar = if ty > I64 {
                v
            } else {
                self.m.same_bits(v, if size == 8 { I64 } else { I32 })
            };
            all = Some(match all {
                None if ty > I64 || size < 4 => {
                    self.m.charge(v, (ty <= I64) as u32);
                    self.m.same_bits(scalar, V128)
                }
                _ if starts && size >= 4 => self.r().with_zeros(V128, mt, scalar),
                _ => {
                    self.m.charge(v, (ty <= I64 && !is_read) as u32);
                    let so_far = all.unwrap_or(numbers);
                    self.r().with_lane(so_far, mt, i, scalar)
                }
            });
        }
        Some(all.unwrap_or(numbers))
    }
    pub(super) fn lanes_of_bundle(&mut self, v: V, size: u32) -> Option<Parts> {
        let ty = self.m.f.ty(v);
        if let Made::Gathered(sources) = self.made_of(v) {
            let (sources, count) = (sources.clone(), self.bytes_in_part(size) / size);
            return (sources.chunks(count as usize))
                .map(|it| self.gathered(it, ty, size))
                .collect();
        }
        let (count, f) = (self.count_of_parts(size), &mut *self.m.f);
        let first = self.plan.bundles[f.at(v).b as usize].lanes[0];
        let phi = |_| {
            let phi = f.new_phi(f.block_of[first], V128);
            f.block_mut(f.block_of[first]).phis.pop();
            f.rank[phi] = f.rank[first];
            phi
        };
        let phis: Parts = (0..count).map(phi).collect();
        self.new_phis.push((v, phis.clone()));
        Some(phis)
    }
    /// That may bring forth more of them.
    pub(super) fn fill_phis(&mut self) -> Option<()> {
        while let Some((v, phis)) = self.new_phis.get(self.filled_phis).cloned() {
            let Made::Phis(operands) = self.made_of(v) else {
                unreachable!()
            };
            for (it, i) in operands.clone().into_iter().zip(0..) {
                let from = self.m.f.block(self.m.f.block_of[phis[0]]).preds[i as usize];
                self.m.most_weight = self.m.weights[self.plan.c.rank(from) as usize];
                let parts =
                    self.lanes_of(self.plan.bundles[it as usize].v, self.size_of_phis(v))?;
                (phis.iter().zip(parts))
                    .for_each(|(&phi, part)| self.m.f.set_incoming(phi, i, part));
            }
            self.filled_phis += 1;
        }
        Some(())
    }
    /// The value of a lane.
    pub(super) fn taken_out(&mut self, bundle: u32, lane: u32) -> Option<V> {
        let it = &self.plan.bundles[bundle as usize];
        let (v, range, ty) = (it.v, self.range_of(it.v), self.m.f.ty(it.v));
        let least = if ty > I64 {
            size_of(ty)
        } else {
            range
                .least_size()
                .max(self.natural_size(v))
                .min(size_of(ty))
        };
        let at_hand = self
            .made
            .iter()
            .filter(|it| it.0[0] == v && (least..=8).contains(&it.0[1]));
        let size = at_hand.map(|it| it.0[1]).min().unwrap_or(least);
        let parts = self.lanes_of(v, size)?;
        Some(self.lane_of(&parts, lane, size, ty, range))
    }
}
