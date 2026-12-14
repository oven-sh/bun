//! The body of the loop without branches, and what goes from one turn to the next.
use super::*;

const MOST_VALUES: usize = 300;
const MOST_LEVELS: u32 = 48;

impl Func {
    /// The lesser one (`C_LT` or `C_B`) or the greater one (`C_GT` or `C_A`) of two integers.
    pub(in crate::opt) fn as_extreme(&self, v: V) -> Option<(u8, V, V)> {
        let d = self.at(v);
        let test = self.at(d.a * (d.op == SELECT) as u32);
        if test.op != CMP || test.x <= C_NE || self.ty(test.a) != d.ty || d.ty > I64 {
            return None;
        }
        let is_less = orders_of(test.x) & LESS != 0;
        let is_bound = |v: V| {
            let next = |it: i64| wrap(d.ty, it.wrapping_add(if is_less { -1 } else { 1 }));
            v == test.b
                || (orders_of(test.x) & EQUAL == 0
                    && (self.constant(test.b).map(next))
                        .is_some_and(|it| self.constant(v) == Some(it)))
        };
        let conditions = [[C_GT, C_LT], [C_A, C_B]][is_unsigned(test.x) as usize];
        // It may have been limited on the other side as well.
        let is_tested = |v: V, bound: V, takes_lesser: bool| {
            let is_beyond = |other: V| {
                let order = self.known[other].compare(
                    conditions[takes_lesser as usize] ^ 1,
                    self.known[bound],
                    d.ty,
                );
                order == Some(false) || other == bound
            };
            v == test.a
                || (self.at(v).op == SELECT && self.at(self.at(v).a).a == test.a)
                    && (self.as_extreme(v)).is_some_and(|(cc, x, y)| {
                        cc == conditions[!takes_lesser as usize]
                            && [x, y].contains(&test.a)
                            && is_beyond(x + y - test.a)
                    })
        };
        let takes_lesser = match () {
            () if is_bound(d.c) && is_tested(d.b, d.c, is_less) => is_less,
            () if is_bound(d.b) && is_tested(d.c, d.b, !is_less) => !is_less,
            () => return None,
        };
        Some((conditions[takes_lesser as usize], d.b, d.c))
    }
    /// What a load finds where the value has been stored in as many bytes.
    fn as_read(&mut self, v: V, mt: u8) -> V {
        match (self.ty(v), mt) {
            (I64, ..=I32 | F32) => {
                let low = self.un(TRUNC, I32, 0, v);
                self.as_read(low, mt)
            }
            _ => self.part_of(v, 0, mt),
        }
    }
    /// Numbers that are only chosen if they are small need no more than 32 bits.
    fn with_small_conversions(&mut self, v: V, bounds: &mut Vec<(V, Known)>, depth: u32) -> V {
        let mut d = *self.at(v);
        let noted = |v: V| {
            (bounds.iter().filter(|it| it.0 == v))
                .fold(Known::nothing(I64), |all, it| all.and(it.1))
        };
        match d.op {
            _ if depth == 0 || !d.floats() || d.ty > I64 => return v,
            F2I if d.ty == I64 && self.fits_32_bits(d.a, &noted) => {
                let low = self.un(F2I, I32, d.x & ROUNDING, d.a);
                return self.un(SEXT, I64, 0, low);
            }
            SELECT => {
                for (it, holds) in [(&mut d.b, true), (&mut d.c, false)] {
                    let count = bounds.len();
                    bounds.extend(self.bound_set_by(d.a, holds));
                    *it = self.with_small_conversions(*it, bounds, depth - 1);
                    bounds.truncate(count);
                }
            }
            TRUNC | EXT | AND | ADD => d.a = self.with_small_conversions(d.a, bounds, depth - 1),
            _ => {}
        }
        if d == *self.at(v) { v } else { self.remake(d) }
    }
    fn combined(&mut self, how: Combine, a: V, b: V) -> V {
        match how {
            Combine::By(op) => self.bin(op, self.ty(a), a, b),
            Combine::Extreme(cc) => {
                let holds = self.cmp(cc, a, b);
                self.select(holds, a, b)
            }
        }
    }
}

impl Combine {
    /// What changes nothing, among numbers of so many bytes.
    pub(super) fn neutral(self, size: u32) -> i64 {
        match self {
            Combine::By(MUL) => 1,
            Combine::By(AND) | Combine::Extreme(C_B) => -1,
            Combine::Extreme(C_GT) => -1 << (size * 8 - 1),
            Combine::Extreme(C_LT) => !(-1 << (size * 8 - 1)),
            _ => 0,
        }
    }
}

impl Total {
    /// From what it has been ahead of the loop and what has come since, which is right in the lowest `width` bytes.
    pub(super) fn of(&self, f: &mut Func, first: V, more: V) -> V {
        let v = f.combined(self.how, first, more);
        match self.wrapper {
            0 => v,
            wrapper => f.remake(Inst {
                a: v,
                ..*f.at(wrapper)
            }),
        }
    }
}

impl Plan<'_> {
    pub(super) fn varies(&self, f: &Func, v: V) -> bool {
        f.rank[v] >= self.rank
    }
    fn number_of_block(&self, b: B) -> usize {
        let at = self.blocks().iter().position(|&it| it == b);
        at.expect("is in the loop")
    }
    fn find_what_lies_on_all_ways(&mut self, f: &Func) {
        self.on_all_ways = vec![0; self.blocks().len()];
        for (i, &b) in self.blocks().iter().enumerate().rev() {
            let succs = f.block(b).succs.iter();
            let inside = succs.filter(|&&to| to != self.shape.head && to != self.shape.exit);
            let behind = inside.map(|&to| self.on_all_ways[self.number_of_block(to)]);
            self.on_all_ways[i] = behind.reduce(|a, b| a & b).unwrap_or(0) | 1 << i;
        }
    }
    /// On what it depends whether the way from a block that dominates this one leads there. Zero if it always does.
    fn is_reached(&mut self, f: &mut Func, from: B, b: B) -> Option<V> {
        self.patience = self.patience.checked_sub(1)?;
        let above = self.c.idom(b);
        if b == from {
            return Some(0);
        } else if self.on_all_ways[self.number_of_block(above)] >> self.number_of_block(b) & 1 != 0
        {
            return self.is_reached(f, from, above);
        }
        let mut any = None;
        for i in 0..f.block(b).preds.len() {
            let p = f.block(b).preds[i];
            let mut holds = self.is_reached(f, from, p)?;
            if f.end(p).op == BR {
                let mut taken = self.flat.value(f, f.end(p).a);
                if f.block(p).succs[0] != b {
                    taken = f.negated(taken);
                }
                holds = if holds == 0 {
                    taken
                } else {
                    f.bin(AND, I32, holds, taken)
                };
            }
            if holds == 0 {
                return Some(0);
            }
            any = Some(any.map_or(holds, |it| f.bin(OR, I32, it, holds)));
        }
        any
    }
    fn choose_for_phis(&mut self, f: &mut Func, b: B, always_runs: bool) -> Option<()> {
        let (above, mut ways) = (self.c.idom(b), Vec::new());
        for i in 0..f.block(b).preds.len() * !f.block(b).phis.is_empty() as usize {
            ways.push(self.is_reached(f, above, f.block(b).preds[i])?);
        }
        for i in 0..f.block(b).phis.len() {
            let (phi, mut chosen) = (f.block(b).phis[i], 0);
            for (index, &is_taken) in ways.iter().enumerate().rev() {
                let v = f.incoming_or_zero(phi, index as u32);
                let (v, first_new) = (self.flat.value(f, v), f.insts.n());
                chosen = if chosen == 0 || is_taken == 0 {
                    v
                } else {
                    f.select(is_taken, v, chosen)
                };
                if index == 0 && chosen >= first_new && always_runs && self.varies(f, chosen) {
                    f.narrow(chosen, f.known[phi]);
                }
            }
            self.flat.note(phi, chosen);
        }
        Some(())
    }
    /// Unless the loop writes to where it has been read.
    fn would_stay_the_same(&self, f: &Func, v: V, depth: u32) -> bool {
        let d = f.at(v);
        match d.op {
            _ if !self.varies(f, v) => true,
            _ if depth == 0 => false,
            PHI if f.block_of[v] == self.shape.head => {
                let next = f.incoming(v, self.shape.index_of_back);
                f.at(next).op == LOAD && self.would_stay_the_same(f, next, depth - 1)
            }
            PHI => false,
            _ => (f.operands(v)).all(|it| self.would_stay_the_same(f, it, depth - 1)),
        }
    }
    fn is_made_of_late_loads(&self, f: &Func, v: V, depth: u32) -> bool {
        match f.at(v).floats() {
            true => {
                depth == 0 || (f.operands(v)).any(|it| self.is_made_of_late_loads(f, it, depth - 1))
            }
            false => self.late.contains(&v),
        }
    }
    /// Ahead of the checks, the address may not be what it is by the time it is used.
    fn may_mislead(&self, f: &Func, access: &Inst, address: V) -> bool {
        self.is_made_of_late_loads(f, address, 8)
            || (self.relies_on_checks && self.varies(f, access.a))
    }
    /// Stands for a value that differs from turn to turn.
    pub(super) fn stand_in(&self, f: &mut Func, d: Inst, known: Known) -> V {
        let v = f.push(d.with(d.fl | STAYS), self.shape.head);
        (f.known[v], f.rank[v]) = (known, self.rank);
        v
    }
    fn has_written(&self) -> bool {
        self.accesses.iter().any(Access::is_store) || !self.kept.is_empty()
    }
    fn read_ahead_of_loop(&mut self, f: &mut Func, d: Inst) -> V {
        let copy = f.push(d, self.shape.ahead);
        (f.known[copy], f.rank[copy]) = (f.known_of(&d), self.c.rank(self.shape.ahead));
        if self.has_written() {
            self.late.push(copy);
        }
        self.hoisted.push(copy);
        copy
    }
    fn is_always_there(&self, f: &Func, address: V, mt: u8) -> bool {
        let place = self.objects.place(f, address, f.bytes_of(mt));
        self.objects.is_always_there(f, &place)
    }
    /// By another thread, which would notice a store that the program does not make.
    pub(super) fn may_be_watched(&self, f: &Func, store: V) -> bool {
        let root = self.objects.root(f, f.at(store).a);
        !f.is_local(root) || self.objects.escapes(root)
    }
    /// False if it is not about such a place.
    fn keep(&mut self, f: &mut Func, v: V, address: V, holds: V) -> Option<bool> {
        let d = *f.at(v);
        let is_same = |f: &Func, other: V| f.bytes_of(f.at(other).x) == f.bytes_of(d.x);
        let known = (self.kept.iter()).position(|it| it.address == address && is_same(f, it.store));
        let number = match known {
            Some(known) => known,
            None => {
                let mut insts = self.blocks().iter().flat_map(|&b| &f.block(b).insts);
                let Some(&store) =
                    insts.find(|&&it| (f.at(it).op, f.at(it).a) == (STORE, d.a) && is_same(f, it))
                else {
                    return Some(false);
                };
                let (mut phi, mut first, x) = (0, 0, f.at(store).x);
                if d.op == LOAD || holds != 0 {
                    let is_there = holds == 0 || self.is_always_there(f, address, d.x);
                    if !is_there || self.may_mislead(f, &d, address) {
                        return no();
                    }
                    first = self.read_ahead_of_loop(
                        f,
                        Inst::new(LOAD, vt_of(x), x, address, 0, 0).with(STAYS),
                    );
                    phi = self.stand_in(f, Inst::new(PHI, vt_of(x), 0, 0, 0, 0), f.known[first]);
                }
                self.kept.push(Kept {
                    address,
                    store,
                    phi,
                    first,
                    now: phi,
                    is_read: false,
                    is_written_for_sure: false,
                });
                self.kept.len() - 1
            }
        };
        let (now, x) = (self.kept[number].now, f.at(self.kept[number].store).x);
        if d.op == LOAD {
            let value = f.as_read(now, d.x);
            self.flat.note(v, value);
            self.kept[number].is_read = true;
            self.relies_on_checks |= now != self.kept[number].phi;
        } else {
            let value = self.flat.value(f, d.b);
            let value = f.as_read(value, x);
            self.kept[number].now = if holds == 0 {
                value
            } else {
                f.select(holds, value, now)
            };
            self.kept[number].is_written_for_sure |= holds == 0;
        }
        Some(true)
    }
    fn write_what_is_kept(&mut self, f: &mut Func) -> Option<()> {
        for it in &self.kept {
            if !it.is_written_for_sure && self.may_be_watched(f, it.store) {
                return no();
            }
            f.keep_apart(it.address);
            self.accesses.push(Access {
                v: it.store,
                at: Affine {
                    start: it.address,
                    step: 0,
                },
                size: f.bytes_of(f.at(it.store).x) as i64,
                value: it.now,
                holds: 0,
                is_certain: true,
                is_harmless: true,
                number: self.accesses.len() as u32 + 1,
                place: self.accesses.len() as u32 + 1,
                manner: Manner::Stays,
            });
        }
        Some(())
    }
    fn access(&mut self, f: &mut Func, v: V, holds: V) -> Option<()> {
        const MOST_ACCESSES: usize = 192;
        if self.accesses.len() + self.kept.len() >= MOST_ACCESSES {
            return no();
        }
        let d = *f.at(v);
        let address = self.flat.value(f, d.a);
        if !self.varies(f, address) && self.keep(f, v, address, holds)? {
            return Some(());
        }
        let ((base, offset), size) = (f.parts_of_address(address), MT_SIZE[d.x as usize] as i64);
        let overlaps = |it: &&Access| {
            let (other, at) = f.parts_of_address(it.at.start);
            let distance = at.wrapping_sub(offset);
            it.is_store() && other == base && -it.size < distance && distance < size
        };
        if let Some(&last) = self.accesses.iter().rfind(overlaps)
            && (d.op, last.at.start, last.holds, last.size) == (LOAD, address, 0, size)
        {
            self.relies_on_checks = true;
            let since = self.accesses[last.number as usize..].iter();
            (self.apart).extend(since.filter(|it| it.is_store()).map(|it| [last.v, it.v]));
            let value = f.as_read(last.value, d.x);
            self.flat.note(v, value);
            return Some(());
        }
        let mut it = Access {
            v,
            holds: 0,
            is_certain: holds == 0,
            is_harmless: holds == 0 || self.is_always_there(f, address, d.x),
            value: 0,
            size,
            at: Affine {
                start: address,
                step: 0,
            },
            number: self.accesses.len() as u32 + 1,
            place: self.accesses.len() as u32 + 1,
            manner: Manner::InARow,
        };
        if d.op == STORE {
            let value = self.flat.value(f, d.b);
            (it.value, it.holds) = (f.with_small_conversions(value, &mut Vec::new(), 6), holds);
        } else if !self.varies(f, address) {
            if !it.is_harmless || self.may_mislead(f, &d, address) {
                return no();
            }
            let is_same = |&&it: &&V| {
                (f.at(it).a, f.at(it).x) == (address, d.x)
                    && !self.kept.iter().any(|kept| kept.first == it)
            };
            if let Some(&known) = self.hoisted.iter().find(is_same) {
                self.flat.note(v, known);
                self.same.push((v, known));
                self.relies_on_checks |= self.has_written();
                return Some(());
            }
            let copy = self.read_ahead_of_loop(f, Inst { a: address, ..d });
            self.flat.note(v, copy);
            self.same.push((v, copy));
        }
        self.accesses.push(it);
        Some(())
    }
    pub(super) fn flatten(&mut self, f: &mut Func) -> Option<()> {
        let Shape {
            head,
            back,
            index_of_back,
            ..
        } = self.shape;
        self.find_what_lies_on_all_ways(f);
        self.flat.begin();
        let phis = f.block(head).phis.clone();
        let (same, others): (Vec<V>, Vec<V>) =
            (phis.iter()).partition(|&&it| self.would_stay_the_same(f, it, 8));
        for &phi in &same {
            let first = f.incoming_or_zero(phi, 1 - index_of_back);
            self.flat.note(phi, first);
            self.same.push((phi, first));
        }
        for &b in self.blocks().iter().filter(|&&b| b != back) {
            let holds = self.is_reached(f, head, b)?;
            if b != head {
                self.choose_for_phis(f, b, holds == 0)?;
            }
            for i in 0..f.block(b).insts.len() {
                let v = f.block(b).insts[i];
                let d = *f.at(v);
                if matches!(d.op, LOAD | STORE) {
                    self.access(f, v, holds)?;
                } else if matches!(d.op, DIV..=UMOD) {
                    let (a, mut b) = (self.flat.value(f, d.a), self.flat.value(f, d.b));
                    if !self.varies(f, a) && !self.varies(f, b) {
                        return no();
                    } else if holds != 0 {
                        let one = f.int(d.ty, 1);
                        b = f.select(holds, b, one);
                    }
                    let quotient = f.intern(Inst {
                        a,
                        b,
                        fl: FINAL,
                        ..d
                    });
                    self.flat.note(v, quotient);
                    self.divisions.push(quotient);
                }
            }
        }
        self.write_what_is_kept(f)?;
        for phi in same {
            let (first, next) = (self.flat.value(f, phi), f.incoming(phi, index_of_back));
            let next = self.flat.value(f, next);
            if self.varies(f, next) {
                return no();
            }
            let [a, b] = [first, next].map(|it| match f.ty(it) {
                ..=I64 => it,
                ty => f.un(BITCAST, ty - 2, 0, it),
            });
            let is_same = f.cmp(C_EQ, a, b);
            self.conditions.push(is_same);
        }
        for phi in others {
            let as_written = f.incoming_or_zero(phi, index_of_back);
            let (first, next) = (
                f.incoming_or_zero(phi, 1 - index_of_back),
                self.flat.value(f, as_written),
            );
            let kind = self.as_counter(f, phi, next);
            self.carried.push(Carried {
                phi,
                first,
                next,
                as_written,
                kind,
                is_in_memory: false,
            });
        }
        for i in 0..self.kept.len() {
            let Kept {
                phi,
                first,
                now: next,
                ..
            } = self.kept[i];
            if phi != 0 {
                let kind = self.as_counter(f, phi, next);
                self.carried.push(Carried {
                    phi,
                    first,
                    next,
                    as_written: next,
                    kind,
                    is_in_memory: true,
                });
            }
        }
        Some(())
    }
    fn as_counter(&mut self, f: &mut Func, phi: V, next: V) -> Kind {
        let d = *f.at(next);
        match f.base_and_offset(next) {
            _ if f.ty(phi) > I64 => Kind::Former,
            (from, step) if from == phi && is_moderate(step) => Kind::Counter(step),
            _ if d.op == ADD && d.b == phi && !self.varies(f, d.a) => {
                let mut at_phi = self
                    .accesses
                    .iter()
                    .filter(|it| f.parts_of_address(it.at.start).0 == phi);
                let first = at_phi.next().copied();
                let is_address = (self.accesses.iter()).any(|it| f.is_made_of(it.at.start, phi, 6));
                if !is_address
                    || at_phi.any(|it| Some((it.at, it.size)) != first.map(|it| (it.at, it.size)))
                {
                    return Kind::Former;
                }
                let step = first.map_or(1, |it| it.size);
                match self.take_for_granted(f, d.a, step) {
                    true => Kind::Counter(step),
                    false => Kind::Former,
                }
            }
            _ => Kind::Former,
        }
    }
    /// That a distance is what it mostly is. False if it cannot be.
    pub(super) fn take_for_granted(&mut self, f: &mut Func, v: V, number: i64) -> bool {
        let number = f.int(f.ty(v), number);
        let holds = f.cmp(C_EQ, v, number);
        if !self.conditions.contains(&holds) && f.at(holds).op != CONST {
            self.conditions.push(holds);
        }
        f.constant(holds) != Some(0)
    }

    /// Of all that changes and goes into these. Returns what it costs.
    fn survey(&mut self, f: &Func, mut work: Vec<V>) -> Option<u32> {
        let mut found: Vec<V> = Vec::new();
        while let Some(v) = work.pop() {
            if self.varies(f, v)
                && f.at(v).floats()
                && let Err(at) = found.binary_search(&v)
            {
                found.insert(at, v);
                work.extend(f.operands(v));
            }
            if found.len() > MOST_VALUES {
                return no();
            }
        }
        let mut cost = 0;
        for v in found {
            let d = f.at(v);
            cost += match d.op {
                ZEXT | TRUNC => 0,
                DIV..=UMOD | SQRT => 5,
                SELECT | CMP | I2F | U2F | F2I | F2U | F2F => 2,
                _ => 1,
            };
            if let Err(at) = self.made_of.binary_search_by_key(&v, |it| it.v) {
                let level = |v: V| {
                    self.made_of
                        .binary_search_by_key(&v, |it| it.v)
                        .map_or(0, |at| self.made_of[at].level)
                };
                let it = MadeOf {
                    v,
                    phis: f.operands(v).fold(0, |all, it| all | self.phis_in(f, it)),
                    level: 1 + f.operands(v).map(level).fold(0, u32::max),
                };
                if it.level > MOST_LEVELS {
                    return no();
                }
                self.made_of.insert(at, it);
            }
        }
        Some(cost)
    }
    /// A bit for each of `carried`.
    pub(super) fn phis_in(&self, f: &Func, v: V) -> u64 {
        if !self.varies(f, v) {
            0
        } else if !f.at(v).floats() {
            let in_address = || {
                self.in_addresses
                    .iter()
                    .find(|it| it.0 == v)
                    .map_or(0, |it| it.1)
            };
            (self.carried.iter().position(|it| it.phi == v)).map_or_else(in_address, |at| 1 << at)
        } else if let Ok(at) = self.made_of.binary_search_by_key(&v, |it| it.v) {
            self.made_of[at].phis
        } else {
            f.operands(v).fold(0, |all, it| all | self.phis_in(f, it))
        }
    }
    /// What has been combined with the phi that has this number. Zero if nothing has.
    fn contribution(
        &mut self,
        f: &mut Func,
        v: V,
        number: usize,
        how: &mut Option<Combine>,
    ) -> Option<V> {
        let d = *f.at(v);
        self.patience = self.patience.checked_sub(1)?;
        let has = |f: &Func, v: V| self.phis_in(f, v) >> number & 1 != 0;
        if v == self.carried[number].phi {
            return Some(0);
        } else if !d.floats() || d.ty > I64 {
            return None;
        }
        let (this, x, y) = match (f.as_extreme(v), d.op) {
            (Some((cc, x, y)), _) if has(f, x) != has(f, y) => (Combine::Extreme(cc), x, y),
            (_, ADD | MUL | AND | OR | XOR) if has(f, d.a) != has(f, d.b) => {
                (Combine::By(d.op), d.a, d.b)
            }
            (_, SUB) if !has(f, d.b) => (Combine::By(ADD), d.a, f.un(NEG, d.ty, 0, d.b)),
            (_, SELECT) if !has(f, d.a) && has(f, d.b) && has(f, d.c) => {
                let (yes, no) = (
                    self.contribution(f, d.b, number, how)?,
                    self.contribution(f, d.c, number, how)?,
                );
                let neutral = f.int(d.ty, (*how)?.neutral(MT_SIZE[d.ty as usize] as u32));
                let [yes, no] = [yes, no].map(|it| if it == 0 { neutral } else { it });
                return Some(f.select(d.a, yes, no));
            }
            _ => return None,
        };
        if *how.get_or_insert(this) != this {
            return None;
        }
        let (own, other) = if has(f, x) { (x, y) } else { (y, x) };
        Some(match self.contribution(f, own, number, how)? {
            0 => other,
            inner => f.combined(this, inner, other),
        })
    }
    fn as_total(&mut self, f: &mut Func, number: usize) -> Option<Total> {
        let next = self.carried[number].next;
        let (d, mut how) = (*f.at(next), None);
        let is_mask = |c: i64| c > 0 && c & c.wrapping_add(1) == 0;
        if d.op == EXT || f.as_op(next, AND).is_some_and(|it| is_mask(it.1)) {
            if let Some(more) = self.contribution(f, d.a, number, &mut how)
                && let Some(how @ Combine::By(_)) = how
            {
                return Some(Total {
                    how,
                    more,
                    wrapper: next,
                    ..Total::default()
                });
            }
            how = None;
        }
        let more = self.contribution(f, next, number, &mut how)?;
        Some(Total {
            how: how?,
            more,
            ..Total::default()
        })
    }
    /// Finds out what the phis are good for.
    pub(super) fn look_at_phis(&mut self, f: &mut Func) -> Option<()> {
        if self.carried.len() > 64 {
            return no();
        }
        for i in 0..self.accesses.len() {
            let it = self.accesses[i];
            self.survey(f, vec![it.at.start])?;
            self.in_addresses.push((it.v, self.phis_in(f, it.at.start)));
        }
        let stored = self.accesses.iter().flat_map(|it| [it.value, it.holds]);
        let kept = self.kept.iter().filter(|it| it.is_read).count();
        let handed_on = self
            .carried
            .iter()
            .filter(|it| !matches!(it.kind, Kind::Counter(_)));
        let data: Vec<V> = stored.chain(handed_on.map(|it| it.next)).collect();
        let branches = self.blocks().iter().filter(|&&b| f.end(b).op == BR).count();
        let moved = self
            .accesses
            .iter()
            .filter(|it| it.is_store() || self.varies(f, it.at.start));
        self.cost_of_turn = (moved.count() + kept + branches * 2) as u32 + self.survey(f, data)?;
        self.survey(f, vec![self.goes_on])?;
        let mut totals = 0;
        self.patience = 400;
        for i in 0..self.carried.len() {
            let it = &self.carried[i];
            if it.kind == Kind::Former && self.phis_in(f, it.next) >> i & 1 != 0 {
                self.carried[i].kind = match f.ty(it.phi) {
                    ..=I64 => Kind::Total(self.as_total(f, i).or_else(|| no())?),
                    _ => Kind::InOrder,
                };
                totals |= 1 << i;
            }
        }
        let mut used = self.phis_in(f, self.goes_on);
        for it in self.accesses.iter().filter(|it| it.manner != Manner::Stays) {
            used |= self.phis_in(f, it.at.start)
                | self.phis_in(f, it.holds)
                | self.phis_in(f, it.value);
        }
        for (it, i) in self.carried.iter().zip(0..) {
            used |= match it.kind {
                Kind::Total(total) => self.phis_in(f, total.more),
                Kind::InOrder => self.phis_in(f, it.next) & !(1 << i),
                _ => self.phis_in(f, it.next),
            };
        }
        if used & totals != 0 {
            return no();
        }
        Some(())
    }
}
