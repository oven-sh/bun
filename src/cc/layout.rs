use crate::decl::{A_PACKED, Attr};
use crate::features::{AVX, AVX512F};
use crate::target::{Arch, Convention};
use crate::types::*;
use crate::util::align_up;
use crate::{Res, Tu};

pub(crate) struct Layout {
    pub(crate) size: u64,
    pub(crate) align: u64,
    pub(crate) align_of_members: u64,
    pub(crate) insists_on: u64,
}
/// Of the members that lie on the stack from `base` on.
#[derive(Copy, Clone)]
pub(crate) struct Record {
    pub(crate) base: u32,
    pub(crate) is_union: bool,
    pub(crate) pack: u64,
    pub(crate) has_units_like_microsoft: bool,
}
/// All numbers are bits.
#[derive(Copy, Clone)]
struct Field {
    width: u64,
    size_of_type: u64,
    align_of_type: u64,
    /// By an attribute of the member, or 0.
    asked: u64,
    is_packed: bool,
    is_bits: bool,
    is_in_union: bool,
    counts_for_alignment: bool,
}
/// All numbers are bits.
#[derive(Default)]
struct Cursor {
    at: u64,
    align: u64,
    pack: u64,
    pack_of_flags: u64,
    /// GCC counts such steps, and the bits behind the last one.
    stride: u64,
    /// Of the bit-field that has begun a unit: the size of its type and its width.
    first_of_unit: Option<[u64; 2]>,
    left: u64,
}
fn at_most(align: u64, pack: u64) -> u64 {
    if pack == 0 { align } else { align.min(pack) }
}

impl Cursor {
    fn is_aligned_to(&self, align: u64) -> bool {
        self.at.is_multiple_of(align)
    }
    /// The alignment that GCC gives to the member itself, and whether it takes a bit-field for a plain integer.
    fn wanted_by_gcc(&self, f: Field, is_barrier: bool) -> (u64, bool) {
        let is_plain = f.is_bits
            && matches!(f.width, 8 | 16 | 32 | 64 | 128)
            && !(f.is_packed && f.width > 8)
            && self.is_aligned_to(f.width);
        let mut wanted = f.asked.max(1);
        if is_barrier {
            return (
                at_most(wanted.max(f.align_of_type), self.pack_of_flags),
                false,
            );
        } else if is_plain {
            wanted = wanted.max(f.width);
        } else if !f.is_bits {
            wanted = wanted.max(if f.is_packed { 8 } else { f.align_of_type });
        }
        (at_most(wanted, self.pack), is_plain)
    }
    fn place_as_gcc(&mut self, f: Field) -> u64 {
        let (wanted, is_plain) = self.wanted_by_gcc(f, f.is_bits && f.width == 0);
        let of_type = match self.pack {
            _ if !f.is_bits => wanted,
            _ if f.width == 0 => at_most(f.align_of_type, self.pack_of_flags),
            0 if f.is_packed => 8,
            pack => at_most(f.align_of_type, pack),
        };
        if f.counts_for_alignment {
            self.align = self.align.max(wanted).max(of_type);
        }
        self.at = align_up(self.at, wanted);
        let spans = (self.at % f.align_of_type + f.width).div_ceil(f.align_of_type);
        if f.is_bits
            && !is_plain
            && !f.is_packed
            && self.pack == 0
            && spans > f.size_of_type / f.align_of_type
        {
            let whole = self.at - self.at % self.stride;
            self.at = whole + align_up(self.at - whole, f.align_of_type);
        }
        self.take(f.width)
    }
    #[cold]
    fn place_in_units_as_gcc(&mut self, f: Field, is_last: bool) -> u64 {
        let (wanted, _) = self.wanted_by_gcc(f, false);
        let mut former = self.first_of_unit;
        let follows_bits = former.is_some_and(|[_, width]| width != 0);
        if !f.is_bits
            || if f.width != 0 {
                !f.is_packed
            } else {
                follows_bits
            }
        {
            let of_type = match !f.is_bits && f.is_packed {
                true => wanted,
                false => wanted.max(f.align_of_type),
            };
            self.align = self.align.max(at_most(of_type, self.pack));
        }
        if f.is_in_union {
            return self.take(f.width);
        }
        let mut has_to_be_aligned = !self.is_aligned_to(wanted);
        match former {
            None => {}
            Some([size, _])
                if follows_bits && f.is_bits && f.width != 0 && size == f.size_of_type =>
            {
                if self.left < f.width {
                    self.at += self.left;
                    (self.first_of_unit, self.left) = (Some([size, f.width]), size - f.width);
                } else {
                    (self.left, has_to_be_aligned) = (self.left - f.width, false);
                }
            }
            Some([_, width]) => {
                if width != 0 {
                    self.at += self.left;
                } else {
                    former = None;
                }
                if !f.is_bits || f.width == 0 {
                    self.first_of_unit = None;
                }
            }
        }
        if has_to_be_aligned {
            self.at = align_up(self.at, wanted);
        }
        if !f.is_bits || former.map_or(f.width != 0, |[size, _]| size != f.size_of_type) {
            let align = if f.is_packed { 8 } else { f.align_of_type };
            self.at = align_up(self.at, at_most(align, self.pack));
            (self.first_of_unit, self.left) = (None, f.size_of_type - f.width);
        }
        if f.is_bits && self.first_of_unit.is_none() {
            self.first_of_unit = Some([f.size_of_type, f.width]);
        }
        let place = self.take(f.width);
        if is_last && f.is_bits && f.width != 0 {
            self.at += self.left;
        }
        place
    }
    fn place_as_clang(&mut self, f: Field) -> u64 {
        let unpacked = f.align_of_type.max(f.asked);
        let align = match (f.is_bits, f.is_packed) {
            (true, _) if f.width == 0 => unpacked,
            (true, true) if self.pack == 0 => f.asked.max(1),
            (false, true) => at_most(f.asked.max(8), self.pack),
            _ => at_most(unpacked, self.pack),
        };
        if !f.is_bits
            || f.width == 0
            || (self.pack == 0 && self.at % align + f.width > f.size_of_type)
        {
            self.at = align_up(self.at, align);
        } else if f.asked != 0 && at_most(f.asked, self.pack) == f.asked {
            self.at = align_up(self.at, f.asked);
        }
        if f.counts_for_alignment {
            self.align = self.align.max(align);
        }
        self.take(f.width)
    }
    /// `at` is where the unit ends.
    fn place_in_units_as_clang(&mut self, f: Field) -> u64 {
        let former = self.first_of_unit.take();
        if !f.is_bits {
            return self.place_as_clang(f);
        } else if f.is_in_union {
            return self.take(if f.width == 0 { 8 } else { f.size_of_type });
        }
        let mut align = f.size_of_type;
        if former.is_none_or(|[size, _]| size != f.size_of_type) || self.left < f.width {
            self.left = 0;
        }
        if match f.width {
            0 => former.is_none(),
            _ => f.is_packed && self.pack == 0,
        } {
            align = 1;
        }
        align = align.max(f.asked);
        if f.width != 0 {
            align = at_most(align, self.pack);
        }
        self.align = self.align.max(align);
        if f.width == 0 {
            (self.at, self.left) = (align_up(self.at - self.left, align), 0);
            let place = self.at;
            self.at = align_up(place, 8);
            return place;
        } else if self.left == 0 {
            self.at = align_up(self.at, align) + f.size_of_type;
            self.left = f.size_of_type;
        }
        self.first_of_unit = Some([f.size_of_type, f.width]);
        self.left -= f.width;
        self.at - self.left - f.width
    }
    fn take(&mut self, bits: u64) -> u64 {
        self.at += bits;
        self.at - bits
    }
}

impl Tu {
    fn biggest_alignment(&self) -> u32 {
        match (self.g.options.target.arch, self.features_asked_for()) {
            (Arch::X64, it) if it & AVX512F != 0 => 64,
            (Arch::X64, it) if it & AVX != 0 => 32,
            _ => 16,
        }
    }
    fn add_member(&mut self, mut m: Member, bit: u64, end: u64, align: u64) -> Res {
        if end > u32::MAX as u64 {
            return self.err("type is too large");
        }
        self.g.misplaces_vectors |= align < self.t(m.ty).align as u64 && self.t(m.ty).align >= 16;
        m.off = (bit / 8) as u32;
        m.bfo = match m.is_bf {
            true => (bit % 8) as u8,
            false => align.trailing_zeros() as u8 + 1,
        };
        self.members.push(m);
        self.member_names.push(m.name);
        Ok(())
    }
    pub(crate) fn lay_out(&mut self, record: Record, at: &Attr) -> Res<Layout> {
        let (target, end) = (self.g.options.target, self.member_stack.n());
        if record.has_units_like_microsoft && target.follows_microsoft() {
            return self.lay_out_as_microsoft(record, at);
        }
        let mut size = 0;
        let mut cursor = Cursor {
            align: 8,
            pack: record.pack * 8,
            pack_of_flags: self.g.options.pack as u64 * 8,
            stride: (at.align.max(self.biggest_alignment()) * 8) as u64,
            ..Cursor::default()
        };
        for i in record.base..end {
            let m = self.member_stack[i];
            if !m.is_bf {
                self.require_initializable_type(m.ty)?;
            }
            let t = *self.t(m.ty);
            let size_of_type = (t.size.max(0) as u64).saturating_mul(8);
            let mut f = Field {
                width: if m.is_bf { m.bfw as u64 } else { size_of_type },
                size_of_type,
                align_of_type: t.align as u64 * 8,
                asked: (m.off >> 1) as u64 * 8,
                is_packed: (m.off | at.fl) & A_PACKED != 0,
                is_bits: m.is_bf,
                is_in_union: record.is_union,
                counts_for_alignment: !m.is_bf
                    || m.name != 0
                    || self.convention == Convention::Aapcs,
            };
            if size_of_type > u32::MAX as u64 * 8 {
                return self.err("type is too large");
            } else if record.is_union {
                cursor.at = 0;
            }
            let around = core::mem::replace(&mut cursor.align, 8);
            let bit = match (target.is_linux(), record.has_units_like_microsoft) {
                (true, false) => cursor.place_as_gcc(f),
                (true, true) => cursor.place_in_units_as_gcc(f, i + 1 == end),
                (false, false) => cursor.place_as_clang(f),
                (false, true) => {
                    f.align_of_type = f.align_of_type.max(self.size_if_basic(m.ty) * 8);
                    cursor.place_in_units_as_clang(f)
                }
            };
            size = size.max(cursor.at.div_ceil(8));
            self.add_member(m, bit, size, cursor.align / 8)?;
            cursor.align = cursor.align.max(around);
        }
        let align_of_members = cursor.align / 8;
        let align = align_of_members.max(at.align as u64);
        Ok(Layout {
            size: align_up(size, align),
            align,
            align_of_members,
            insists_on: match at.align {
                0 => 1,
                asked if target.is_linux() => asked as u64,
                _ => align,
            },
        })
    }
    fn size_if_basic(&self, mut ty: Ty) -> u64 {
        while self.kind(ty) == KARRAY {
            ty = self.t(ty).base;
        }
        let t = self.t(ty);
        let is_basic = (t.origin as usize) < BASIC_TYPES && t.fl & TF_ATOMIC == 0;
        if is_basic { t.size as u64 } else { 0 }
    }
    /// Whatever `typedef` has made of it.
    fn natural_alignment(&self, ty: Ty) -> u64 {
        let t = self.t(ty);
        (match t.kind {
            KARRAY => self.t(t.base).align,
            _ if t.fl & TF_ATOMIC != 0 => t.align,
            _ => self.types[t.origin].align,
        }) as u64
    }
    fn lay_out_as_microsoft(&mut self, record: Record, at: &Attr) -> Res<Layout> {
        let is_union = record.is_union;
        let most = match record.pack {
            _ if at.fl & A_PACKED != 0 => 1,
            1..=8 => record.pack,
            _ if self.g.options.pack != 0 => self.g.options.pack as u64,
            _ => u64::MAX,
        };
        let (mut size, mut align, mut insists_on) = (0, 1, 1);
        // Of the bit-field ahead, if there is one: its bytes, and the bits that it has left.
        let (mut unit, mut left) = (0, 0);
        for i in record.base..self.member_stack.n() {
            let m = self.member_stack[i];
            let t = *self.t(m.ty);
            let (bytes, w) = (t.size.max(0) as u64, m.bfw as u64);
            let asked = ((m.off >> 1) as u64).max(1 << t.insists_on);
            let natural = match m.off & A_PACKED {
                0 => self.natural_alignment(m.ty).min(most),
                _ => 1,
            };
            let a = natural.max(asked);
            let next = if is_union { 0 } else { align_up(size, a) };
            let mut bit = next * 8;
            if !m.is_bf {
                self.require_initializable_type(m.ty)?;
                (unit, size) = (0, size.max(next + bytes));
                (align, insists_on) = (align.max(a), insists_on.max(asked));
            } else if w != 0 && !is_union && unit == bytes && w <= left {
                bit = size * 8 - left;
                left -= w;
            } else if w != 0 || unit != 0 {
                unit = if w != 0 { bytes } else { 0 };
                left = bytes * 8 - w;
                if is_union {
                    size = size.max(bytes);
                } else {
                    (size, align) = (next + unit, align.max(a));
                }
            }
            self.add_member(m, bit, size, a)?;
        }
        insists_on = insists_on.max(at.align as u64);
        size = align_up(align_up(size, align), insists_on);
        align = align.max(insists_on);
        if size == 0 {
            size = if insists_on >= 4 { align } else { 4 };
        }
        Ok(Layout {
            size,
            align,
            align_of_members: align,
            insists_on: if at.align != 0 { align } else { insists_on },
        })
    }
    /// Of the members from `first` on.
    pub(crate) fn place_bit_fields(&mut self, first: u32, size: u64, is_union: bool) -> Res {
        let (end, mut location) = (self.members.n(), 0..0);
        for i in first..end {
            let m = self.members[i];
            let place = m.off as u64;
            if !m.is_bf || m.bfw == 0 {
                let bytes = if m.is_bf { 0 } else { self.t(m.ty).size };
                location = place + bytes.max(0) as u64..0;
                continue;
            } else if is_union {
                location = 0..size;
            } else if location.end == 0 {
                let mut later = self.members.slice(i, end).iter();
                let next = later.find(|it| !it.is_bf || it.bfw == 0);
                location.end = next.map_or(size, |it| it.off as u64);
            }
            self.place_bits(i, size)?;
            let m = &mut self.members[i];
            let unit = m.off as u64..m.off as u64 + bytes_of_unit(m.unit) as u64;
            if unit.start < location.start || unit.end > location.end {
                m.unit |= HAS_NEIGHBOURS;
            }
            let (m, target) = (*m, self.g.options.target);
            if target.follows_microsoft()
                || (target.arch == crate::target::Arch::Arm64 && target.is_linux())
            {
                let (whole, bytes) = (self.in_unit_of_its_type(m), self.t(m.ty).size as u64);
                let fits = (whole.bfo + whole.bfw) as u64 <= bytes * 8
                    && bytes <= 8
                    && whole.off as u64 >= location.start
                    && whole.off as u64 + bytes <= location.end;
                self.members[i].unit |= fits as u8 * FITS_ITS_TYPE;
            }
        }
        Ok(())
    }
    #[cold]
    pub(crate) fn in_unit_of_its_type(&self, m: Member) -> Member {
        let (bit, bytes) = (m.off as u64 * 8 + m.bfo as u64, self.t(m.ty).size as u64);
        Member {
            off: (bit / (bytes * 8) * bytes) as u32,
            bfo: (bit % (bytes * 8)) as u8,
            unit: unit_of(bytes),
            ..m
        }
    }
    /// A bit-field is read in the narrowest unit that holds it and lies within the struct.
    fn place_bits(&mut self, i: u32, size: u64) -> Res {
        let m = &mut self.members[i];
        let bit = m.off as u64 * 8 + m.bfo as u64;
        let w = m.bfw as u64;
        for bytes in [1u64, 2, 4, 8] {
            let natural = bit / (bytes * 8) * bytes;
            let latest = (bit / 8).min(size.saturating_sub(bytes));
            for off in [natural, latest] {
                if bit >= off * 8 && bit + w <= (off + bytes) * 8 && off + bytes <= size {
                    (m.off, m.bfo, m.unit) = (off as u32, (bit - off * 8) as u8, unit_of(bytes));
                    return Ok(());
                }
            }
        }
        let bytes = (bit % 8 + w).div_ceil(8);
        m.unit = unit_of(bytes);
        match bytes {
            ..=16 => Ok(()),
            _ => self.err("unsupported: bit-field across seventeen bytes"),
        }
    }
}
