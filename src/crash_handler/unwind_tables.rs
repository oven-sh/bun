//! What `.eh_frame` says about the frames of a library, which need not keep frame records.

use bun_core::debug::DistrustedMemory;
use core::ops::Range;

#[derive(Clone, Copy)]
pub(crate) struct Registers {
    /// Within an instruction.
    pub(crate) pc: usize,
    pub(crate) sp: usize,
    pub(crate) fp: usize,
}

struct Reader<'a>(&'a [u8]);

impl<'a> Reader<'a> {
    fn take(&mut self, count: usize) -> Option<Reader<'a>> {
        let (first, rest) = self.0.split_at_checked(count)?;
        self.0 = rest;
        Some(Reader(first))
    }

    fn fixed(&mut self, count: usize) -> Option<usize> {
        let bytes = self.take(count)?.0.iter().rev();
        Some(bytes.fold(0, |all, &it| all << 8 | it as usize))
    }

    fn distance(&mut self) -> Option<isize> {
        Some(self.fixed(4)? as i32 as isize)
    }

    /// And the number of bits that it has taken.
    fn leb128(&mut self) -> Option<(usize, u32)> {
        let (mut value, mut bits) = (0, 0);
        loop {
            let byte = self.fixed(1)?;
            value |= (byte & 127).checked_shl(bits)?;
            bits += 7;
            if byte < 128 {
                return Some((value, bits));
            }
        }
    }

    fn unsigned(&mut self) -> Option<usize> {
        Some(self.leb128()?.0)
    }

    fn signed(&mut self) -> Option<isize> {
        let (value, bits) = self.leb128()?;
        let unused = usize::BITS.saturating_sub(bits);
        Some((value << unused) as isize >> unused)
    }

    fn block(&mut self) -> Option<Reader<'a>> {
        let count = self.unsigned()?;
        self.take(count)
    }
}

const RBP: usize = 6;
const RSP: usize = 7;
const RETURN_ADDRESS: usize = 16;

#[derive(Clone, Copy)]
enum Saved {
    Not,
    /// From the stack pointer of the caller.
    At(isize),
    Elsewhere,
}

#[derive(Clone, Copy)]
struct Row {
    /// With `offset` it gives the stack pointer of the caller.
    base: Option<usize>,
    offset: isize,
    fp: Saved,
    pc: Saved,
}

impl Row {
    fn save(&mut self, register: usize, how: Saved) {
        match register {
            RBP => self.fp = how,
            RETURN_ADDRESS => self.pc = how,
            _ => {}
        }
    }

    fn restore(&mut self, register: usize, first: Row) {
        self.save(register, if register == RBP { first.fp } else { first.pc });
    }

    /// For the instruction so many bytes into the function.
    fn after(mut self, mut code: Reader<'_>, unit: isize, mut bytes: usize) -> Option<Row> {
        let first = self;
        let (mut remembered, mut depth) = ([self; 8], 0usize);
        while let Some(op) = code.fixed(1) {
            let step = match op {
                0x40..0x80 => op & 63,
                0x02..=0x04 => code.fixed(1 << (op - 2))?,
                _ => 0,
            };
            let Some(left) = bytes.checked_sub(step) else {
                break;
            };
            bytes = left;
            let scaled = |it: isize| it.wrapping_mul(unit);
            match op {
                0x00 | 0x02..=0x04 | 0x40..0x80 => {}
                0x80..0xc0 => self.save(op & 63, Saved::At(scaled(code.unsigned()? as isize))),
                0xc0.. => self.restore(op & 63, first),
                0x05 => self.save(
                    code.unsigned()?,
                    Saved::At(scaled(code.unsigned()? as isize)),
                ),
                0x06 => self.restore(code.unsigned()?, first),
                0x07 => self.save(code.unsigned()?, Saved::Elsewhere),
                0x08 => self.save(code.unsigned()?, Saved::Not),
                0x09 => {
                    self.save(code.unsigned()?, Saved::Elsewhere);
                    code.unsigned()?;
                }
                0x0a => {
                    *remembered.get_mut(depth)? = self;
                    depth += 1;
                }
                0x0b => {
                    depth = depth.checked_sub(1)?;
                    self = remembered[depth];
                }
                0x0c => (self.base, self.offset) = (code.unsigned(), code.unsigned()? as isize),
                0x0d => self.base = code.unsigned(),
                0x0e => self.offset = code.unsigned()? as isize,
                0x0f => {
                    self.base = None;
                    code.block()?;
                }
                0x10 | 0x16 => {
                    self.save(code.unsigned()?, Saved::Elsewhere);
                    code.block()?;
                }
                0x11 => self.save(code.unsigned()?, Saved::At(scaled(code.signed()?))),
                0x12 => (self.base, self.offset) = (code.unsigned(), scaled(code.signed()?)),
                0x13 => self.offset = scaled(code.signed()?),
                0x2e => drop(code.unsigned()?),
                _ => return None,
            }
        }
        Some(self)
    }
}

/// What the loader knows is behind a lock, and on a heap that the program may have damaged. So nothing is asked of it.
pub(crate) struct Unwinder {
    memory: DistrustedMemory,
    /// Of the library that has been found last.
    code: Range<usize>,
    index: usize,
    pages_left: usize,
}

impl Unwinder {
    pub(crate) const INIT: Unwinder = Unwinder {
        memory: DistrustedMemory::INIT,
        code: 0..0,
        index: 0,
        pages_left: 1 << 17,
    };

    /// Where `.eh_frame_hdr` is.
    fn index_for(&mut self, pc: usize) -> Option<usize> {
        const PAGE: usize = 4 << 10;
        const BYTES_OF_SEGMENT: usize = 56;
        if self.code.contains(&pc) {
            return Some(self.index);
        }
        self.memory.read(pc, &mut [0])?;
        let (mut start, mut header) = (pc & !(PAGE - 1), [0; 64]);
        while !(self.memory.read(start, &mut header)).is_some_and(|it| it.starts_with(b"\x7fELF")) {
            self.pages_left = self.pages_left.checked_sub(1)?;
            start = start.checked_sub(PAGE)?;
        }
        let segments = start.checked_add(Reader(&header[32..]).fixed(8)?)?;
        let count = Reader(&header[56..]).fixed(2)?;
        let mut room = [0; 32 * BYTES_OF_SEGMENT];
        let segments = (self.memory).read(segments, room.get_mut(..count * BYTES_OF_SEGMENT)?)?;
        let of_kind = |kind: u32| {
            let (all, _) = segments.as_chunks::<BYTES_OF_SEGMENT>();
            (all.iter().filter(move |it| it[..4] == kind.to_le_bytes())).filter_map(|it| {
                let (address, size) = (Reader(&it[16..]).fixed(8)?, Reader(&it[40..]).fixed(8)?);
                Some(address..address.checked_add(size)?)
            })
        };
        let base = start.wrapping_sub(of_kind(libc::PT_LOAD).next()?.start & !(PAGE - 1));
        let code = of_kind(libc::PT_LOAD).find(|it| it.contains(&pc.wrapping_sub(base)))?;
        self.index = base.wrapping_add(of_kind(libc::PT_GNU_EH_FRAME).next()?.start);
        self.code = base.wrapping_add(code.start)..base.wrapping_add(code.end);
        Some(self.index)
    }

    fn record<'a>(&mut self, at: usize, room: &'a mut [u8]) -> Option<Reader<'a>> {
        let count = Reader(self.memory.read(at, &mut [0; 4])?).fixed(4)?;
        (self.memory.read(at.wrapping_add(4), room.get_mut(..count)?)).map(Reader)
    }

    fn row_at(&mut self, pc: usize) -> Option<Row> {
        const AS_LINKERS_WRITE_IT: usize = 0x3b03_1b01;
        let index = self.index_for(pc)?;
        let mut room = [0; 12];
        let mut header = Reader(self.memory.read(index, &mut room)?);
        if header.fixed(4)? != AS_LINKERS_WRITE_IT {
            return None;
        }
        header.take(4)?;
        let (place, mut left, mut last_below) =
            (pc.wrapping_sub(index) as isize, 0..header.fixed(4)?, None);
        while !left.is_empty() {
            let middle = left.start.midpoint(left.end);
            let entry = self.memory.word(index.wrapping_add(12 + 8 * middle))?;
            let (start, offset) = (entry as i32 as isize, entry as isize >> 32);
            if start <= place {
                (left.start, last_below) = (middle + 1, Some((start, offset)));
            } else {
                left.end = middle;
            }
        }
        let (start, offset) = last_below?;

        let (mut room, mut other_room) = ([0; 4 << 10], [0; 256]);
        let at = index.wrapping_add_signed(offset);
        let mut own = self.record(at, &mut room)?;
        let at = at.wrapping_add(4).wrapping_sub(own.fixed(4)?);
        let mut common = self.record(at, &mut other_room)?;
        let bytes = place.wrapping_sub(start) as usize;
        // Unless addresses are written in another way.
        if offset + 8 + own.distance()? != start || bytes >= own.fixed(4)? {
            return None;
        }
        own.block()?;

        common.take(5)?;
        if common.fixed(1)? != b'z' as usize {
            return None;
        }
        while common.fixed(1)? != 0 {}
        let (unit_of_code, unit) = (common.unsigned()?, common.signed()?);
        if (unit_of_code, common.unsigned()?) != (1, RETURN_ADDRESS) {
            return None;
        }
        common.block()?;

        let nothing = Row {
            base: None,
            offset: 0,
            fp: Saved::Not,
            pc: Saved::Elsewhere,
        };
        (nothing.after(common, unit, 0)?).after(own, unit, bytes)
    }

    /// Where a handler of a signal returns to, the registers lie on the stack.
    fn returned_to(&mut self, pc: usize, sp: usize, fp: usize) -> Option<Registers> {
        const RETURN_FROM_SIGNAL: [u8; 9] = [0x48, 0xc7, 0xc0, 15, 0, 0, 0, 0x0f, 0x05];
        if self.memory.is_behind_call(pc) {
            return Some(Registers { pc: pc - 1, sp, fp });
        }
        if self.memory.read(pc, &mut [0; 9])? != RETURN_FROM_SIGNAL {
            return None;
        }
        let registers = sp.wrapping_add(core::mem::offset_of!(libc::ucontext_t, uc_mcontext));
        let mut saved = |it: i32| self.memory.word(registers.wrapping_add(8 * it as usize));
        Some(Registers {
            pc: saved(libc::REG_RIP)?,
            sp: saved(libc::REG_RSP)?,
            fp: saved(libc::REG_RBP)?,
        })
    }

    pub(crate) fn caller_by_record(&mut self, at: Registers) -> Option<Registers> {
        if at.fp < at.sp || !at.fp.is_multiple_of(8) {
            return None;
        }
        let (fp, pc) = (self.memory.word(at.fp)?, self.memory.word(at.fp + 8)?);
        self.returned_to(pc, at.fp + 16, fp)
    }

    pub(crate) fn caller_by_table(&mut self, at: Registers) -> Option<Registers> {
        let row = self.row_at(at.pc)?;
        let sp = match row.base? {
            RBP => at.fp,
            RSP => at.sp,
            _ => return None,
        }
        .wrapping_add_signed(row.offset);
        let fp = match row.fp {
            Saved::Not => at.fp,
            Saved::At(offset) => self.memory.word(sp.wrapping_add_signed(offset))?,
            Saved::Elsewhere => return None,
        };
        match row.pc {
            Saved::At(offset) if sp > at.sp => {
                let pc = self.memory.word(sp.wrapping_add_signed(offset))?;
                self.returned_to(pc, sp, fp)
            }
            _ => None,
        }
    }
}
