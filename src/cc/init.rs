use crate::decl::{A_THREAD, Spec};
use crate::expr::*;
use crate::float::LongDouble;
use crate::ir::*;
use crate::lex::{self, *};
use crate::link::*;
use crate::types::*;
use crate::*;
use core::ops::Range as Span;
use std::collections::BTreeMap;

#[derive(Copy, Clone)]
pub(crate) struct Level {
    ty: Ty,
    off: i64,
    i: i64,
}
#[derive(Copy, Clone)]
pub(crate) enum Initializer {
    Absent,
    InText,
    Read(Ex),
}
/// Of a designator.
#[derive(Copy, Clone)]
struct Range {
    distance: i64,
    /// How many elements lie ahead of the last one.
    more: i64,
    level: u32,
}
fn count_of(ranges: &[Range]) -> i64 {
    (ranges.iter().map(|it| it.more + 1)).fold(1, i64::saturating_mul)
}
/// The last comes first.
fn places_in(ranges: &[Range], last: i64, most: i64) -> impl Iterator<Item = i64> {
    (0..count_of(ranges).min(most)).map(move |mut i| {
        let mut place = last;
        for it in ranges {
            place -= i % (it.more + 1) * it.distance;
            i /= it.more + 1;
        }
        place
    })
}
struct Dest {
    at: u32,   // of an object that lives as long as the program
    base: u32, // or the node with the address
    covered: i64,
    end: i64,
    first_level: u32,
    room: i64,
    /// In bits: nothing has been written from there on.
    high: i64,
    revisits: bool,
    constants: u32,
    notes: Notes,
    /// The member that counts, by the place and the level of a union.
    chosen: BTreeMap<(i64, u32), i64>,
}
/// What an initializer in the frame writes, in bits.
#[derive(Copy, Clone)]
pub(crate) struct Piece {
    first: i64,
    end: i64,
    statements: Statements,
}
#[derive(Copy, Clone)]
enum Statements {
    /// From where those of the one before end.
    UpTo(u32),
    Clears(u32),
}
impl Dest {
    fn has_been_at(&self, off: i64) -> bool {
        off * 8 < self.high
    }
    fn reaches(&mut self, end: i64) {
        (self.high, self.end) = (self.high.max(end * 8), self.end.max(end));
    }
}

impl Tu {
    pub(crate) fn literal(&mut self, bytes: &[u8], align: u64) -> u32 {
        self.g.link.literal(bytes, align)
    }
    /// The symbol and the offset that a node stands for.
    fn static_value(&self, n: u32) -> Option<(u32, i64)> {
        let d = self.nd(n);
        match d.op {
            CONST => Some((u32::MAX, d.imm())),
            GADDR => Some((d.a, d.imm())),
            TRUNC | SEXT | ZEXT => self.static_value(d.a),
            _ => None,
        }
    }
    fn write_pointer(&mut self, p: u32, g: u32, offset: i64) {
        if self.g.link.syms[g].fl & G_LABELS != 0 {
            self.f.flags |= FN_ONE_CODE;
            self.f.pointers_to_tables += 1;
        }
        self.g.link.pointer(p, g, offset);
    }
    fn write_static(&mut self, p: u32, mt: u8, n: u32) -> Res {
        let d = *self.nd(n);
        let l = &mut self.g.link;
        match d.op {
            CONST => {
                let v = d.imm();
                match mt {
                    I8 | U8 => l.write(p, &[v as u8]),
                    I16 | U16 => l.write(p, &(v as u16).to_le_bytes()),
                    I32 => l.write(p, &(v as u32).to_le_bytes()),
                    _ => l.write(p, &v.to_le_bytes()),
                }
            }
            GADDR if mt == I64 => self.write_pointer(p, d.a, d.imm()),
            FCONST => {
                let v = f64::from_bits(d.imm() as u64);
                match mt {
                    F32 => l.write(p, &(v as f32).to_le_bytes()),
                    F64 => l.write(p, &v.to_le_bytes()),
                    _ => return self.write_rare(p, mt, n),
                }
            }
            _ => self.write_rare(p, mt, n)?,
        }
        Ok(())
    }
    fn without_addend(&self, n: u32) -> (Node, i64) {
        let (mut d, mut addend) = (*self.nd(n), 0i64);
        loop {
            match d.op {
                TRUNC | EXT | SEXT => {}
                ADD if self.is_const(d.b) => addend = addend.wrapping_add(self.nd(d.b).imm()),
                SUB if self.is_const(d.b) => addend = addend.wrapping_sub(self.nd(d.b).imm()),
                _ => return (d, addend),
            }
            d = *self.nd(d.a);
        }
    }
    #[cold]
    fn write_rare(&mut self, p: u32, mt: u8, n: u32) -> Res {
        let d = *self.nd(n);
        if mt >= V128 || d.op == BITCAST || (d.op == LOAD && mt != F80) {
            let Some(bytes) = self.bytes_of_constant(n) else {
                return self.err("initializer is not constant");
            };
            (self.g.link).write(p, &bytes[..MT_SIZE[mt as usize] as usize]);
            return Ok(());
        }
        if mt == F80 {
            let Some(v) = self.known_long_double(n) else {
                return self.err("initializer is not constant");
            };
            self.g.link.write(p, &v.to_bytes());
            return Ok(());
        }
        // The upper bytes stay zero.
        let (mut size, mut inner) = (MT_SIZE[mt as usize] as u32, n);
        while let it = self.nd(inner)
            && matches!(it.op, TRUNC | EXT | SEXT | ZEXT)
        {
            match (it.op, it.x) {
                (ZEXT, _) => size = size.min(4),
                (EXT, U8 | U16) => size = size.min(MT_SIZE[it.x as usize] as u32),
                _ => {}
            }
            inner = it.a;
        }
        let (d, addend) = self.without_addend(inner);
        let is_label = |n| self.nd(n).op == LABELADDR;
        let note = match d.op {
            LABELADDR if size == 8 => Some([p, d.a, 0]),
            SUB if is_label(d.a) && is_label(d.b) => {
                Some([p, self.nd(d.a).a, self.nd(d.b).a | size << 24])
            }
            _ => None,
        };
        if let Some(note) = note {
            (self.g.link).write(p, &addend.to_le_bytes()[..size as usize]);
            self.g.link.labels.push(note);
            return Ok(());
        }
        match self.static_value(n) {
            Some((g, off)) if mt == I64 && g != u32::MAX => self.write_pointer(p, g, off),
            _ => return self.err("initializer is not constant"),
        }
        Ok(())
    }
    pub(crate) fn known_long_double(&mut self, n: u32) -> Option<LongDouble> {
        let d = *self.nd(n);
        let format = self
            .g
            .options
            .target
            .long_double()
            .filter(|_| d.ty == F80)?;
        match d.op {
            FCONST => Some(LongDouble::from_f64(format, self.fval(n))),
            LOAD if self.nd(d.a).op == GADDR && self.nd(d.a).a == 0 => {
                let at = self.literal_at(d.a, 16)?;
                Some(LongDouble::from_bytes(format, self.g.link.read_array(at)))
            }
            _ => None,
        }
    }
    /// The place that an address of a literal stands for, unless arithmetic has led it astray.
    pub(crate) fn literal_at(&self, address: u32, size: u32) -> Option<u32> {
        let at = u32::try_from(self.nd(address).imm()).ok()?;
        self.g.link.holds_literals(at, size).then_some(at)
    }
    extern "C" fn is_char_array(&self, ty: Ty, e: Ex) -> bool {
        e.fl & X_STRING != 0
            && self.kind(ty) == KARRAY
            && self.is_int(self.t(ty).base)
            && self.kind(self.t(ty).base) != KBOOL
            && self.t(self.t(ty).base).size == self.t(self.t(e.ty).base).size
    }
    extern "C" fn is_array_like(&self, ty: Ty, e: Ex) -> bool {
        let (from, to) = (self.t(e.ty), self.t(ty));
        e.k == E_MEM
            && e.fl & (X_MADE_HERE | X_STRING) != 0
            && from.kind == KARRAY
            && from.size >= 0
            && self.compatible(from.base & !3, to.base & !3)
    }
    #[cold]
    extern "C" fn copy_static(&mut self, to: u32, e: Ex, size: i64) -> Res {
        let (d, l) = (*self.nd(e.n), &mut self.g.link);
        if d.op != GADDR || l.address(d.a) == 0 {
            return self.err("initializer is not constant");
        }
        let from = (l.address(d.a).wrapping_add_signed(d.imm())).wrapping_sub(l.base);
        if from >= (BYTES_OF_PROGRAM as i64 - size) as u64 {
            return self.err("bad initializer");
        }
        let noted = match self.last_literal {
            (g, since) if g == d.a => [since, l.noted()],
            _ if l.syms[d.a].fl & G_CONSTANT != 0 => [l.noted(); 2],
            _ => l.notes_of(d.a),
        };
        let from = from as u32;
        let mut notes = Notes::between(from..from + size as u32, noted);
        l.replicate(from, to, size as usize, &mut notes);
        l.note_use_in_initializer(d.a);
        l.give_away(d.a);
        Ok(())
    }
    #[inline(always)]
    fn check_room(&mut self, d: &Dest, off: i64, size: i64) -> Res {
        if off + size > d.room {
            return self.err("object is too large");
        }
        self.g.link.note_end(d.at, off + size);
        Ok(())
    }
    /// Returns the length of an array.
    extern "C" fn init_store(
        &mut self,
        d: &mut Dest,
        ty: Ty,
        off: i64,
        m: Member,
        e: Ex,
    ) -> Res<i64> {
        let t = *self.t(ty);
        if m.is_bf {
            return self.init_bits(d, ty, off, m, e).map(|()| 0);
        }
        self.check_room(
            d,
            off,
            if t.size < 0 {
                self.t(e.ty).size
            } else {
                t.size
            },
        )?;
        if d.has_been_at(off) {
            d.revisits = true;
            if t.size != 0 && (d.at != 0 || t.mt == AGG) {
                self.clear(d, off, self.bytes_so_far(d, ty, off));
            }
        }
        let is_string = self.is_char_array(ty, e);
        if is_string || (t.kind == KARRAY && self.is_array_like(ty, e)) {
            let have = self.t(e.ty).size;
            let n = if t.size < 0 { have } else { have.min(t.size) };
            d.reaches(off + n);
            if d.at != 0 && !is_string {
                self.copy_static(d.at + off as u32, e, n)?;
            } else if d.at != 0 {
                let from = self.nd(e.n).imm() as u32;
                self.g.link.copy(from, d.at + off as u32, n as usize);
                self.g.link.drop_string(from, have as u32);
            } else {
                let to = self.add_off(d.base, off);
                let c = self.copy(to, e.n, n);
                self.eval(c);
                d.covered += n;
                self.end_piece(off * 8, t.size.max(n) * 8);
            }
            return Ok(self.t(e.ty).len);
        }
        d.reaches(off + t.size);
        if d.at == 0 {
            let e = self.rv(e)?;
            if t.kind == KARRAY {
                return self.err("bad initializer");
            }
            d.covered += t.size;
            d.constants += (e.k == E_RV && self.is_const(e.n)) as u32;
            self.init_in_frame(d, ty, off, m, e)?;
            self.end_piece(off * 8, t.size * 8);
            return Ok(0);
        }
        let p = d.at + off as u32;
        if t.mt < AGG {
            let n = self.conv(e, ty)?;
            self.write_static(p, t.mt, n)?;
        } else if self.is_pair(ty) {
            let w = self.cast(e, ty)?;
            let mt = if t.kind == KCOMPLEX {
                self.t(t.base).mt
            } else {
                I64
            };
            self.write_static(p, mt, w.n)?;
            self.write_static(p + t.size as u32 / 2, mt, w.aux)?;
        } else if e.k == E_MEM && t.size >= 0 && (self.hold_the_same(e.ty, ty) || t.kind == KVECTOR)
        {
            self.copy_static(p, e, t.size)?;
        } else {
            return self.err("bad initializer");
        }
        Ok(0)
    }
    extern "C" fn init_in_frame(&mut self, d: &Dest, ty: Ty, off: i64, m: Member, e: Ex) -> Res {
        let l = member_at(self.add_off(d.base, off), ty & !Q_CONST, m);
        let s = self.assign(l, e)?;
        let at = self.ir.stmts.n();
        self.discard(s)?;
        if self.ir.stmts.n() == at + 1 {
            self.ir.stmts[at].x = INITIALIZES;
        }
        Ok(())
    }
    fn end_piece(&mut self, first: i64, bits: i64) {
        self.initialized.push(Piece {
            first,
            end: first + bits,
            statements: Statements::UpTo(self.ir.stmts.n()),
        });
    }
    /// GCC and Clang go by the place, and do not evaluate what is overridden. The object has been cleared ahead of `start`.
    #[cold]
    fn put_pieces_in_order(&mut self, pieces: u32, start: u32) {
        // With a piece goes what overrides parts of it.
        let (mut left, mut from) = (BTreeMap::<i64, (i64, Vec<Span<u32>>)>::new(), start);
        for it in self.initialized.slice(pieces, self.initialized.n()) {
            let mut around = it.first;
            while let Some((&first, &(end, _))) = left.range(..it.end).next_back()
                && end > it.first
            {
                if first >= it.first && end <= it.end {
                    left.remove(&first);
                    continue;
                } else if first > it.first || end < it.end {
                    return;
                }
                around = first;
                break;
            }
            match it.statements {
                _ if it.first == it.end => return,
                Statements::UpTo(to) => {
                    let all = left.entry(around).or_insert_with(|| (it.end, Vec::new()));
                    all.1.push(core::mem::replace(&mut from, to)..to);
                }
                _ if left.contains_key(&around) => return,
                _ => {}
            }
        }
        for i in pieces..self.initialized.n() {
            match self.initialized[i].statements {
                Statements::UpTo(to) => self.restore_label_ahead_of(to),
                Statements::Clears(at) => self.ir.stmts[at].op = S_NOP,
            }
        }
        let more = self.begin_scope_of_expression_ahead_of(start);
        let (end, parts) = (self.ir.stmts.n(), left.into_values().flat_map(|it| it.1));
        let mut all = Vec::new();
        for it in parts.chain(core::iter::once(from..end - more)) {
            all.extend_from_slice(self.ir.stmts.slice(it.start + more, it.end + more));
        }
        self.ir.stmts.truncate(start + more);
        self.ir.stmts.extend(&all);
        self.forget_places_of_statements();
    }
    extern "C" fn init_bits(&mut self, d: &mut Dest, ty: Ty, off: i64, m: Member, e: Ex) -> Res {
        self.check_room(d, off, bytes_of_unit(m.unit) as i64)?;
        let first = off * 8 + m.bfo as i64;
        d.revisits |= first < d.high;
        d.high = d.high.max(first + m.bfw as i64);
        if d.at == 0 {
            let e = self.rv(e)?;
            self.init_in_frame(d, ty, off, m, e)?;
            self.end_piece(first, m.bfw as i64);
            return Ok(());
        }
        let e = self.cast(e, ty)?;
        let halves = [e.n, if e.k == E_PAIR { e.aux } else { e.n }];
        if !halves.iter().all(|&it| self.is_const(it)) {
            return self.err("initializer is not constant");
        }
        let [low, high] = halves.map(|it| self.nd(it).imm() as u64 as u128);
        self.write_bits(d.at + off as u32, m, high << 64 | low);
        Ok(())
    }
    /// The levels from `first` on lead to what is initialized next.
    #[inline(always)]
    fn enter(&mut self, d: &mut Dest, first: u32, ranges: &[Range]) -> Res {
        for level in first..self.levels.n() {
            let t = self.t(self.levels[level].ty);
            if t.kind == KUNION || t.size < 0 {
                self.enter_union_or_open_array(d, level, ranges)?;
            }
        }
        Ok(())
    }
    #[inline(never)]
    fn enter_union_or_open_array(&mut self, d: &mut Dest, level: u32, ranges: &[Range]) -> Res {
        let l = self.levels[level];
        let t = *self.t(l.ty);
        if t.kind != KUNION {
            let size = (l.i + 1).saturating_mul(self.t(t.base).size).min(1 << 40);
            d.end = d.end.max(l.off + size);
            return self.check_room(d, d.end, 0);
        }
        let around = &ranges[..ranges.partition_point(|it| it.level < level)];
        if count_of(around) > MOST_UNIONS_IN_RANGES {
            return self.err(TOO_MANY_UNIONS);
        }
        for off in places_in(around, l.off, i64::MAX) {
            if d.chosen.insert((off, level), l.i).unwrap_or(l.i) != l.i {
                d.revisits = true;
                self.clear(d, off, t.size);
            }
        }
        Ok(())
    }
    fn element(&mut self, l: Level) -> (Ty, i64, Member) {
        let t = self.t(l.ty);
        if matches!(t.kind, KARRAY | KVECTOR) {
            let base = t.base | l.ty & 3;
            return (
                base,
                l.off + l.i.saturating_mul(self.t(base).size).min(1 << 40),
                NO_MEMBER,
            );
        }
        let m = self.members[t.first + l.i as u32];
        (m.ty | l.ty & 3, l.off + m.off as i64, m)
    }
    /// Moves past unnamed bit-fields. False if there is no element left.
    fn has_element(&mut self) -> bool {
        let l = *self.levels.last();
        let t = *self.t(l.ty);
        if matches!(t.kind, KARRAY | KVECTOR) {
            return t.len < 0 || l.i < t.len;
        }
        let mut i = l.i as u32;
        while i < t.n && self.members[t.first + i].is_bf && self.members[t.first + i].name == 0 {
            i += 1;
        }
        self.levels.last().i = i as i64;
        i < t.n
    }
    fn advance(&mut self) {
        let l = *self.levels.last();
        self.levels.last().i = if self.kind(l.ty) == KUNION {
            i32::MAX as i64
        } else {
            l.i + 1
        };
    }
    fn designate_member(&mut self, name: u32) -> bool {
        let l = *self.levels.last();
        let t = *self.t(l.ty);
        let next = l.i.min(t.n as i64) as u32;
        for i in (next..t.n).chain(0..next) {
            let m = self.members[t.first + i];
            self.levels.last().i = i as i64;
            if m.name == name {
                return true;
            }
            let names_in = |it: &Type| self.member_names.slice(it.first, it.first + it.nall);
            if m.name == 0 && !m.is_bf && names_in(self.t(m.ty)).contains(&name) {
                self.levels.push(Level {
                    ty: m.ty | l.ty & 3,
                    off: l.off + m.off as i64,
                    i: 0,
                });
                return self.designate_member(name);
            }
        }
        false
    }
    /// A range stands for its last element.
    #[inline(never)]
    fn designation(&mut self, ranges: &mut Vec<Range>) -> Res {
        let mut is_lone_index = self.tok.k() == LB;
        loop {
            if self.eat(LB)? {
                let i = self.const_int()?;
                let more = if self.eat(ELLIPSIS)? {
                    self.const_int()?.saturating_sub(i)
                } else {
                    0
                };
                self.expect(RB)?;
                let t = self.t(self.levels[self.levels.n() - 1].ty);
                if t.kind != KARRAY
                    || i < 0
                    || more < 0
                    || i.saturating_add(more) >= if t.len >= 0 { t.len } else { 1 << 28 }
                {
                    return self.err("bad array designator");
                }
                if more != 0 {
                    ranges.push(Range {
                        distance: self.t(t.base).size,
                        more,
                        level: self.levels.n() - 1,
                    });
                }
                self.levels.last().i = i + more;
            } else {
                let old = !self.eat(DOT)?;
                if !self.is_record(self.levels[self.levels.n() - 1].ty)
                    || self.tok.k() != IDENT
                    || !self.designate_member(self.tok.v())
                {
                    return self.err("bad member designator");
                }
                self.next()?;
                if old {
                    return self.expect(COLON);
                }
            }
            if self.tok.k() != LB && self.tok.k() != DOT {
                if is_lone_index && self.tok.k() != ASSIGN {
                    return Ok(());
                }
                return self.expect(ASSIGN);
            }
            is_lone_index = false;
            let (ty, off, _) = self.element(self.levels[self.levels.n() - 1]);
            self.levels.push(Level { ty, off, i: 0 });
        }
    }
    fn clear(&mut self, d: &mut Dest, off: i64, size: i64) {
        if d.at == 0 {
            let a = self.add_off(d.base, off);
            let z = self.zero(a, size);
            self.initialized.push(Piece {
                first: off * 8,
                end: (off + size) * 8,
                statements: Statements::Clears(self.ir.stmts.n()),
            });
            self.eval(z);
        } else {
            (self.g.link).clear(d.at + off as u32, size as usize, &mut d.notes);
        }
    }
    /// A flexible member has none unless nothing follows it.
    fn bytes_so_far(&self, d: &Dest, ty: Ty, off: i64) -> i64 {
        let is_last = |l: &Level| match self.t(l.ty) {
            t if t.kind == KSTRUCT => l.i + 1 == t.n as i64,
            t => t.kind == KUNION || (l.ty, l.off) == (ty, off),
        };
        let levels = self.levels.slice(d.first_level, self.levels.n());
        match self.t(ty).size {
            ..0 => levels.iter().all(is_last) as i64 * (d.end - off),
            size => size,
        }
    }
    fn initializer(&mut self, d: &mut Dest, ty: Ty, off: i64, m: Member) -> Res<i64> {
        self.check_depth()?;
        if self.tok.k() != LC {
            let e = self.assignment()?;
            return self.init_store(d, ty, off, m, e);
        }
        self.next()?;
        let t = *self.t(ty);
        if t.kind == KVECTOR
            && t.mt < AGG
            && (d.at == 0 || self.g.options.target.follows_microsoft())
        {
            let e = self.vector_in_braces(ty)?;
            return self.init_store(d, ty, off, m, e);
        }
        if t.kind == KCOMPLEX {
            let e = self.complex_in_braces(ty)?;
            return self.init_store(d, ty, off, m, e);
        }
        if (t.mt < AGG && t.kind != KVECTOR) || self.is_wide(ty) {
            if self.tok.k() == RC {
                let z = rvx(self.iconst(I32, 0), T_INT);
                self.init_store(d, ty, off, m, z)?;
            } else {
                self.initializer(d, ty, off, m)?;
            }
            self.end_braces_of_scalar()?;
            return Ok(0);
        }
        if d.has_been_at(off) && t.size != 0 {
            d.revisits = true;
            self.clear(d, off, self.bytes_so_far(d, ty, off));
        }
        let base = self.levels.add(Level { ty, off, i: 0 });
        let mut len = 0;
        while self.tok.k() != RC {
            let mut ranges = Vec::new();
            let nodes = self.ir.nodes.n();
            if self.tok.k() == DOT
                || self.tok.k() == LB
                || (self.tok.k() == IDENT && t.kind != KARRAY && self.peek()?.k() == COLON)
            {
                self.levels.truncate(base + 1);
                self.designation(&mut ranges)?;
            } else {
                let mut room = self.has_element();
                while !room && self.levels.n() > base + 1 {
                    self.levels.pop();
                    self.advance();
                    room = self.has_element();
                }
                if !room {
                    // Excess elements are dropped.
                    let mark = self.mark();
                    if self.tok.k() == LC {
                        self.skip_braces()?
                    } else {
                        self.assignment()?;
                    }
                    self.rewind(mark);
                    if !self.eat(lex::COMMA)? {
                        break;
                    }
                    continue;
                }
            }
            let level = self.levels.n() - 1;
            let (mut ety, mut eoff, mut em) = self.element(self.levels[level]);
            if level != base || t.kind == KUNION {
                self.enter(d, base + (t.kind != KUNION) as u32, &ranges)?;
            }
            if d.at != 0
                && matches!(self.tok.k(), SMALL | NUM | MINUS)
                && ranges.is_empty()
                && self.store_integers(d, ety, eoff)?
            {
                len = len.max(self.levels[base].i + (level != base) as i64);
                continue;
            }
            if self.tok.k() == LC {
                self.initializer(d, ety, eoff, em)?;
            } else {
                let (mark, mut has_room) = (self.mark(), true);
                let e = self.assignment()?;
                if level == base && self.levels[base].i == 0 && self.is_char_array(ty, e) {
                    len = self.init_store(d, ty, off, m, e)?;
                    self.eat(lex::COMMA)?;
                    break;
                }
                while has_room {
                    let k = self.kind(ety);
                    if k < KARRAY
                        || k >= KSOFT
                        || self.is_char_array(ety, e)
                        || (k == KARRAY
                            && self.g.options.target.is_linux()
                            && self.is_array_like(ety, e)
                            && self.hold_the_same(ety, e.ty))
                        || (k == KVECTOR && e.k != E_COND && self.is_vector(e.ty))
                        || (k != KARRAY && e.k == E_MEM && self.hold_the_same(ety, e.ty))
                    {
                        break;
                    }
                    self.levels.push(Level {
                        ty: ety,
                        off: eoff,
                        i: 0,
                    });
                    has_room = self.has_element();
                    if has_room {
                        (ety, eoff, em) = self.element(self.levels[self.levels.n() - 1]);
                    }
                }
                if has_room {
                    self.enter(d, level + 1, &ranges)?;
                    self.init_store(d, ety, eoff, em, e)?;
                } else {
                    self.levels.pop();
                    self.rewind(mark);
                }
            }
            if !ranges.is_empty() {
                self.repeat(d, &ranges, ety, eoff, em)?;
            }
            len = len.max(self.levels[base].i + 1);
            self.advance();
            if d.at != 0 && self.depth == 0 {
                self.ir.nodes.truncate(nodes);
            }
            if !self.eat(lex::COMMA)? {
                break;
            }
        }
        self.expect(RC)?;
        self.levels.truncate(base);
        if t.kind == KARRAY && t.len < 0 {
            d.end = d
                .end
                .max(off + len.saturating_mul(self.t(t.base).size).min(1 << 40));
            self.check_room(d, d.end, 0)?;
        }
        Ok(len)
    }
    /// Tables are long. From this element of an array on, as many as are plain integers with a comma behind them. False if there is none.
    fn store_integers(&mut self, d: &mut Dest, ty: Ty, off: i64) -> Res<bool> {
        const MOST_AT_ONCE: i64 = 1 << 14;
        let l = *self.levels.last();
        let array = *self.t(l.ty);
        let are_integers = (KBOOL + 1..KI128).contains(&self.kind(ty));
        if array.kind != KARRAY || !are_integers || d.has_been_at(off) {
            return Ok(false);
        }
        let size = self.t(ty).size;
        let left = if array.len < 0 {
            i64::MAX
        } else {
            array.len - l.i
        };
        let end = (left.min(MOST_AT_ONCE) * size) as usize;
        let mut bytes = core::mem::take(&mut self.g.link.strbuf);
        bytes.clear();
        while bytes.len() < end {
            let is_negative = self.tok.k() == MINUS;
            let at = self.cp + is_negative as u32;
            let number = if is_negative {
                self.toks[self.cp]
            } else {
                self.tok
            };
            let value = match number.k() {
                SMALL => self.idents[number.v()].sym as u64,
                NUM if !is_negative => {
                    let (s, p) = (&*self.g.text, number.v() as usize);
                    match plain_integer(s, p) {
                        Some((value, end)) if end == num_end(s, p + 1) => value,
                        _ => break,
                    }
                }
                _ => break,
            };
            let is_in_text = self.ctxs.is_empty() && self.ce == at;
            if is_negative && !number.has(DONE) {
                break;
            } else if is_in_text && self.g.text[self.p] == b',' {
                (self.cp, self.p) = (at, self.p + 1);
            } else if self.toks[at].k() == lex::COMMA && self.toks[at].has(DONE) {
                self.cp = at + 1;
            } else {
                break;
            }
            let value = if is_negative {
                value.wrapping_neg()
            } else {
                value
            };
            bytes.extend_from_slice(&value.to_le_bytes()[..size as usize]);
            if self.ctxs.is_empty() && self.ce == self.cp {
                self.p = listed_integers(&self.g.text, self.p, size as usize, end, &mut bytes);
            }
            self.next()?;
        }
        let stored = bytes.len() as i64;
        self.check_room(d, off, stored)?;
        self.g.link.write(d.at + off as u32, &bytes);
        self.g.link.strbuf = bytes;
        self.levels.last().i += stored / size;
        d.reaches(off + stored);
        Ok(stored != 0)
    }
    #[cold]
    fn end_braces_of_scalar(&mut self) -> Res {
        let mark = self.mark();
        while self.eat(lex::COMMA)? && self.tok.k() != RC {
            if self.tok.k() == LC {
                self.skip_braces()?;
            } else {
                self.assignment()?;
            }
            self.rewind(mark);
        }
        self.expect(RC)
    }
    /// What the last elements of the ranges have been given goes to the others.
    #[cold]
    fn repeat(&mut self, d: &mut Dest, ranges: &[Range], ty: Ty, off: i64, m: Member) -> Res {
        const MOST_IN_A_ROW: i64 = 8;
        let size = self.t(ty).size.max(0);
        d.revisits = true;
        if d.at == 0 {
            self.end_piece(0, 0);
        }
        if size == 0 {
            return Ok(());
        } else if !m.is_bf {
            self.check_room(d, off, size)?;
            d.reaches(off + size);
            self.repeat_choices(d, ranges, off..off + size)?;
        }
        if d.at == 0 && count_of(ranges) > MOST_IN_A_ROW {
            let from = self.add_off(d.base, off);
            return self.repeat_in_loops(from, from, ranges, ty, m);
        }
        for to in places_in(ranges, off, d.room).skip(1) {
            if d.at == 0 {
                let (to, from) = (self.add_off(d.base, to), self.add_off(d.base, off));
                self.repeat_in_loops(to, from, &[], ty, m)?;
            } else if m.is_bf {
                let (mut bytes, size) = ([0; 16], bytes_of_unit(m.unit));
                self.g.link.read(d.at + off as u32, &mut bytes[..size]);
                self.write_bits(d.at + to as u32, m, u128::from_le_bytes(bytes) >> m.bfo);
            } else {
                self.clear(d, to, size);
                let (from, to) = (d.at + off as u32, d.at + to as u32);
                (self.g.link).replicate(from, to, size as usize, &mut d.notes);
            }
        }
        Ok(())
    }
    fn repeat_choices(&mut self, d: &mut Dest, ranges: &[Range], part: Span<i64>) -> Res {
        let inside = d.chosen.range((part.start, self.levels.n())..(part.end, 0));
        let inside = Vec::from_iter(inside.map(|(&place, &member)| (place, member)));
        if count_of(ranges).saturating_mul(inside.len() as i64) > MOST_UNIONS_IN_RANGES {
            return self.err(TOO_MANY_UNIONS);
        }
        for ((off, level), member) in inside {
            let places = places_in(ranges, off, i64::MAX);
            d.chosen.extend(places.map(|it| ((it, level), member)));
        }
        Ok(())
    }
    /// `last` is the address of the last element.
    fn repeat_in_loops(
        &mut self,
        last: u32,
        from: u32,
        ranges: &[Range],
        ty: Ty,
        m: Member,
    ) -> Res {
        let Some((&Range { distance, more, .. }, inner)) = ranges.split_first() else {
            if m.is_bf {
                let s = self.assign(member_at(last, ty & !3, m), member_at(from, ty & !3, m))?;
                return self.discard(s);
            }
            let c = self.copy(last, from, self.t(ty).size.max(0));
            self.eval(c);
            return Ok(());
        };
        self.check_depth()?;
        self.escapes(last);
        let (at, left, top) = (self.temp(I64), self.temp(I64), self.label());
        let count = self.iconst(I64, more + 1);
        for (v, first) in [(at, last), (left, count)] {
            let n = self.set_var(v, first);
            self.eval(n);
        }
        self.head_of_loop_in_expression(top);
        let here = self.var_node(at);
        self.repeat_in_loops(here, from, inner, ty, m)?;
        let mut n = 0;
        for (v, step) in [(at, distance), (left, 1)] {
            let (old, step) = (self.var_node(v), self.iconst(I64, step));
            let new = self.bin(SUB, I64, old, step);
            n = self.set_var(v, new);
            self.eval(n);
            n = self.var_node(v);
        }
        let zero = self.iconst(I64, 0);
        let goes_on = self.cmp(C_NE, n, zero);
        self.stmt(S_BRT, 0, goes_on, top);
        Ok(())
    }
    fn write_bits(&mut self, p: u32, m: Member, v: u128) {
        let (mask, size) = ((u128::MAX >> (128 - m.bfw)) << m.bfo, bytes_of_unit(m.unit));
        let mut old = [0; 16];
        self.g.link.read(p, &mut old[..size]);
        let new = u128::from_le_bytes(old) & !mask | v << m.bfo & mask;
        self.g.link.write(p, &new.to_le_bytes()[..size]);
    }
    #[cold]
    pub(crate) fn skip_braces(&mut self) -> Res {
        let mut depth = 0;
        loop {
            depth += (self.tok.k() == LC) as i32 - (self.tok.k() == RC) as i32;
            self.next()?;
            if depth == 0 {
                return Ok(());
            }
        }
    }
    pub(crate) fn has_flexible_member(&self, ty: Ty) -> bool {
        self.is_record(ty) && self.t(ty).fl & TF_FLEXIBLE != 0
    }
    pub(crate) fn may_hold_address(&self, mut ty: Ty) -> bool {
        while self.kind(ty) == KARRAY {
            ty = self.t(ty).base;
        }
        self.kind(ty) == KPTR || (self.is_record(ty) && self.t(ty).fl & TF_HAS_POINTERS != 0)
    }
    pub(crate) fn constants_in(&self, ty: Ty) -> Option<Holds> {
        if self.qualifiers_of_elements(ty) != Q_CONST {
            return None;
        }
        let mut element = self.t(ty);
        while element.kind == KARRAY {
            element = self.t(element.base);
        }
        // To read it may take a compare-and-swap.
        if element.fl & TF_ATOMIC != 0 && element.size == 16 {
            return None;
        }
        Some(
            match !self.g.link.runs_here() && self.may_hold_address(ty) {
                true => Holds::ConstantAddresses,
                false => Holds::Constants,
            },
        )
    }
    /// Returns the type, which is complete by now.
    pub(crate) fn static_init(
        &mut self,
        g: u32,
        ty: Ty,
        align: u32,
        holds: Holds,
        read: Option<Ex>,
    ) -> Res<Ty> {
        self.require_initializable_type(ty)?;
        let t = *self.t(ty);
        let open = t.size < 0 || self.has_flexible_member(ty);
        let (l, depth) = (&mut self.g.link, self.init_depth);
        let is_new = l.syms[g].fl & G_DEFINED == 0;
        if open && is_new && depth != 0 {
            l.place_aside(g);
        } else if open && is_new {
            l.place(g, 0, align as u64, depth, holds);
            l.growing = area_of((l.syms[g].addr - l.base) as u32);
        } else if open || !l.place_unless_placed(g, t.size as u64, align as u64, depth, holds) {
            return self.err(DOES_NOT_FIT);
        }
        self.check_linking()?;
        let first_level = self.levels.n();
        let l = &mut self.g.link;
        let (at, noted) = ((l.syms[g].addr - l.base) as u32, l.noted());
        l.back(at, l.syms[g].size);
        let outer = l.turn_to_initializer_of(g);
        let mut d = Dest {
            at,
            base: 0,
            covered: 0,
            end: t.size,
            first_level,
            room: l.room_at(l.syms[g].addr),
            high: 0,
            revisits: false,
            constants: 0,
            notes: Notes::new(at..u32::MAX, noted),
            chosen: BTreeMap::new(),
        };
        let mark = self.mark();
        self.init_depth += open as u32;
        self.in_static += 1;
        let len = match read {
            Some(e) => self.init_store(&mut d, ty, 0, NO_MEMBER, e)?,
            None => self.initializer(&mut d, ty, 0, NO_MEMBER)?,
        };
        self.in_static -= 1;
        self.init_depth -= open as u32;
        self.g.link.turn_to_initializer_of(outer);
        self.rewind(mark);
        if open && depth != 0 {
            (self.g.link).fetch_from_aside(g, d.end as u32, align as u64, &mut d.notes);
            self.check_linking()?;
        } else if open {
            self.g.link.extend(g, d.end as u64);
        }
        if is_new {
            (self.g.link).take_no_room_for_zeros(g, align as u64, noted);
        }
        Ok(if t.size < 0 {
            self.array_of(t.base, len)? | ty & 3
        } else {
            ty
        })
    }
    fn values_have_effects_since(&self, node: u32) -> bool {
        let mut since = self.ir.nodes.slice(node, self.ir.nodes.n()).iter();
        since.any(|it| match it.op {
            STORE => self.nd(it.a).op != LADDR || self.nd(it.b).fl & F_SIDE != 0,
            COPY | ZERO => self.nd(it.a).op != LADDR,
            _ => it.fl & F_SIDE != 0,
        })
    }
    pub(crate) extern "C" fn local_init(&mut self, l: Ex) -> Res<Ty> {
        let t = *self.t(l.ty);
        if l.k == E_VAR && t.kind == KVECTOR {
            self.next()?;
            let e = self.vector_in_braces(l.ty)?;
            let s = self.assign(l, e)?;
            self.discard(s)?;
            return Ok(l.ty);
        }
        if l.k == E_VAR {
            let mut depth = 0;
            while self.eat(LC)? {
                depth += 1;
            }
            let e = if self.tok.k() == RC {
                rvx(self.iconst(I32, 0), T_INT)
            } else {
                self.assignment()?
            };
            let s = self.assign(l, e)?;
            self.discard(s)?;
            for _ in 0..depth {
                self.end_braces_of_scalar()?;
            }
            return Ok(l.ty);
        }
        let slot = self.stmt(S_NOP, 0, 0, 0);
        let marker = self.f.expr_marker;
        let (pieces, nodes, changes) =
            (self.initialized.n(), self.ir.nodes.n(), self.asm.changes());
        let mut d = Dest {
            at: 0,
            base: l.n,
            covered: 0,
            end: t.size,
            first_level: self.levels.n(),
            room: 1 << 30,
            high: 0,
            revisits: false,
            constants: 0,
            notes: Notes::default(),
            chosen: BTreeMap::new(),
        };
        let len = self.initializer(&mut d, l.ty, 0, NO_MEMBER)?;
        debug_assert!(marker <= slot || self.f.expr_marker > slot);
        if d.revisits && changes == self.asm.changes() && self.values_have_effects_since(nodes) {
            self.put_pieces_in_order(pieces, slot + 1);
        }
        self.initialized.truncate(pieces);
        let mut ty = l.ty;
        let base = *self.nd(l.n);
        if t.size < 0 {
            ty = self.array_of(t.base, len)? | l.ty & 3;
            self.take_from_frame(d.end)?;
            self.ir.vars[base.a].size = d.end as u32;
        } else if d.end > t.size {
            return self.err("only a static object has room for its flexible array member");
        }
        let size = d.end;
        if size == 0 || (d.covered == size && d.constants <= 12 && !d.revisits) {
            return Ok(ty);
        }
        const MOST_BYTES_FOR_CONSTANT: i64 = 64;
        const MOST_ZEROS_COPIED: i64 = 1024;
        let constant = |it: &Tu, i: u32| {
            let s = it.ir.stmts[i];
            let n = ((s.op, s.x) == (S_EVAL, INITIALIZES)).then(|| *it.nd(s.a))?;
            let is_plain = n.op == STORE && n.fl & F_VOL == 0 && it.is_const(n.b);
            let a = is_plain.then(|| *it.nd(n.a))?;
            (a.op == LADDR && a.a == base.a).then(|| (a.b - base.b, n, it.nd(n.b).imm() == 0))
        };
        let end = match !d.revisits && base.op == LADDR {
            true => self.ir.stmts.n(),
            false => slot + 1,
        };
        let mut copied = 0;
        if d.constants > 12 {
            let others = (slot + 1..end).filter_map(|i| constant(self, i).filter(|it| !it.2));
            let ends = others.map(|(at, n, _)| at + MT_SIZE[n.x as usize] as u32);
            copied = ends.max().unwrap_or(0).next_multiple_of(16) as i64;
            if copied > d.constants as i64 * MOST_BYTES_FOR_CONSTANT + MOST_ZEROS_COPIED {
                copied = 0;
            } else if copied != 0 && size <= copied + MOST_ZEROS_COPIED {
                copied = size;
            }
        }
        let template = match copied {
            0 => 0,
            _ => self.g.link.literal_space(copied as u64, 16),
        };
        for i in slot + 1..end {
            if let Some((at, n, is_zero)) = constant(self, i)
                && (copied != 0 || is_zero)
            {
                if !is_zero {
                    self.write_static(template + at, n.x, n.b)?;
                }
                self.ir.stmts[i].op = S_NOP;
            }
        }
        let mut n = 0;
        if copied != 0 {
            let from = self.gaddr(0, template as i64);
            n = self.copy(l.n, from, copied);
        }
        if copied != size {
            let rest = self.add_off(l.n, copied);
            let zero = self.zero(rest, size - copied);
            n = self.comma(n, zero);
        }
        self.ir.stmts[slot] = Stmt {
            op: S_EVAL,
            x: 0,
            pad: self.f.weight as u16,
            a: n,
            b: 0,
            c: 0,
        };
        Ok(ty)
    }
    pub(crate) extern "C" fn compound_literal(&mut self, s: &Spec) -> Res<Ex> {
        let (ty, t) = (s.ty, *self.t(s.ty));
        if t.kind == KVLA {
            return match self.with_fixed_length(ty)? {
                fixed if fixed != ty => self.compound_literal(&Spec { ty: fixed, ..*s }),
                _ => self.err("an array of variable length has no literal"),
            };
        }
        if s.at.fl & A_THREAD != 0 || (s.storage == K_STATIC && !self.is_outside_of_code()) {
            return self.static_literal(s);
        }
        if self.is_outside_of_code() {
            let g = self.g.link.local(b"", false);
            let noted = self.g.link.noted();
            let holds = self.constants_in(ty).unwrap_or(Holds::Variables);
            let ty = self.static_init(g, ty, t.align.max(s.at.align), holds, None)?;
            let is_constant = t.mt != AGG || t.kind == KVECTOR || ty & Q_CONST != 0;
            if noted != self.g.link.noted() {
                self.g.link.syms[g].fl |= G_HOLDS_ADDRESSES;
            } else if is_constant {
                self.g.link.syms[g].fl |= G_CONSTANT;
            }
            self.last_literal = (g, noted);
            return Ok(memx(self.gaddr(g, 0), ty));
        }
        if t.kind == KVECTOR && t.mt < AGG {
            self.next()?;
            let value = self.vector_in_braces(ty)?;
            return Ok(Ex {
                fl: X_TEMP,
                ..value
            });
        }
        self.require_initializable_type(ty)?;
        let align = (t.align.max(s.at.align)).max(self.least_alignment_of_variable(ty));
        self.take_from_frame(t.size.saturating_add(align as i64))?;
        let v = self.block_var(AGG, t.size.max(0) as u32, align);
        let l = memx(self.laddr(v, 0), ty);
        let ty = self.local_init(l)?;
        Ok(Ex { ty, ..l })
    }
    pub(crate) extern "C" fn may_initialize_static(&mut self, e: Ex) -> bool {
        if e.k == E_MEM {
            let d = self.nd(e.n);
            return d.op == GADDR
                && (d.a == 0
                    || d.a == self.last_literal.0
                    || self.g.link.syms[d.a].fl & G_CONSTANT != 0
                    || (e.ty & 3 == Q_CONST && self.g.link.address(d.a) != 0));
        }
        let parts = [e.n, if e.k == E_PAIR { e.aux } else { e.n }];
        parts.into_iter().all(|n| {
            let d = self.without_addend(n).0;
            matches!(d.op, FCONST | LABELADDR)
                || (d.op == SUB && self.nd(d.a).op == LABELADDR)
                || self.static_value(n).is_some()
                || self.known_long_double(n).is_some()
                || self.bytes_of_constant(n).is_some()
        })
    }
    /// One of whose members has that value.
    #[cold]
    pub(crate) extern "C" fn static_union(&mut self, union: Ty, member: Ty, value: Ex) -> Res<Ex> {
        let (t, l) = (*self.t(union), &mut self.g.link);
        let (g, noted, holds) = (l.local(b"", false), l.noted(), Holds::Variables);
        l.place(g, t.size as u64, t.align as u64, self.init_depth, holds);
        self.static_init(g, member, 1, holds, Some(value))?;
        let l = &mut self.g.link;
        l.syms[g].fl |= match noted == l.noted() {
            true => G_CONSTANT,
            false => G_HOLDS_ADDRESSES,
        };
        self.last_literal = (g, noted);
        Ok(Ex {
            fl: X_NO_LVALUE,
            ..memx(self.gaddr(g, 0), union)
        })
    }
    /// A variable that outlives the expression that makes it.
    pub(crate) fn block_var(&mut self, mt: u8, size: u32, align: u32) -> u32 {
        let v = self.named_var(mt, size, align);
        if self.f.expr_scope != 0 {
            self.ir.vars[v].scope = self.ir.scopes[self.f.expr_scope].parent;
        }
        v
    }
}
const MOST_UNIONS_IN_RANGES: i64 = 1 << 16;
const TOO_MANY_UNIONS: &str = "unsupported: so many unions in a range";
const NO_MEMBER: Member = Member {
    name: 0,
    ty: 0,
    off: 0,
    bfo: 0,
    bfw: 0,
    is_bf: false,
    unit: 0,
};
