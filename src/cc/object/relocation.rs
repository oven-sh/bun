use crate::a64::NO_OPERATION;
use crate::link::*;
use crate::target::Arch;
use crate::util::lossy;

#[derive(Copy, Clone, PartialEq)]
pub(crate) enum Kind {
    Address64,
    Address32,
    /// From the start of the program.
    Offset32,
    Distance64,
    /// In data it is `Near32`, in code `Operand32`.
    Distance32,
    Near32,
    Operand32,
    Branch32,
    /// These four change what is there, and come in pairs.
    Add32,
    Add64,
    Subtract32,
    Subtract64,
    Branch26,
    Branch19,
    Branch14,
    Near21,
    Page21,
    OffsetInPage,
    OffsetInTable,
    /// These three are about the table of the words that hold addresses.
    PlaceInTable32,
    PlaceInTable64,
    FromTable64,
}

impl Kind {
    pub(super) fn bytes(self) -> u64 {
        match self {
            Kind::Address64 | Kind::Distance64 | Kind::Add64 | Kind::Subtract64 => 8,
            Kind::PlaceInTable64 | Kind::FromTable64 => 8,
            _ => 4,
        }
    }

    /// The others do not get as far as another area, or as another page.
    fn depends(self) -> Option<Depends> {
        Some(match self {
            Kind::Distance32 | Kind::Near32 | Kind::Operand32 | Kind::Branch32 => {
                Depends::Distance32
            }
            Kind::Distance64 => Depends::Distance64,
            Kind::Page21 => Depends::Page21,
            Kind::Offset32 | Kind::Add32 => Depends::Add32,
            Kind::Add64 | Kind::FromTable64 => Depends::Add64,
            Kind::Subtract32 => Depends::Subtract32,
            Kind::Subtract64 => Depends::Subtract64,
            _ => return None,
        })
    }
}

#[derive(Copy, Clone)]
pub(crate) struct Relocation {
    pub(super) at: u32,
    pub(super) kind: Kind,
    pub(super) symbol: u32,
    pub(super) addend: i64,
}

fn fits(value: i64, bits: u32) -> bool {
    value >> (bits - 1) == value >> 63
}

/// By which the immediate of a load, a store or an addition is scaled.
pub(super) fn shift_of_offset(instruction: u32) -> u32 {
    if instruction & 0x3b00_0000 != 0x3900_0000 {
        0
    } else if instruction & 0xc480_0000 == 0x0480_0000 {
        4
    } else {
        instruction >> 30
    }
}

impl Link {
    pub(crate) fn relocate_later(&mut self, at: u32, kind: Kind, symbol: u32, addend: i64) {
        self.objects.relocations.push(Relocation {
            at,
            kind,
            symbol,
            addend,
        });
    }

    pub(crate) fn word_with_address(&mut self, g: u32, addend: i64) -> u32 {
        let word = self.bump(SLOTS, 8, 8);
        self.write(word, &addend.to_le_bytes());
        self.pending.push([word, g]);
        word
    }

    fn way_to_function(&mut self, g: u32) -> u32 {
        let known = &mut self.objects.ways_to_functions;
        known.resize(known.len().max(g as usize + 1), 0);
        if known[g as usize] == 0 {
            let word = self.word_with_address(g, 0);
            self.objects.ways_to_functions[g as usize] = self.write_jump_through(CODE, word);
        }
        self.objects.ways_to_functions[g as usize]
    }

    fn change_instruction(&mut self, at: u32, kept: u32, bits: u32) {
        let instruction = u32::from_le_bytes(self.read_array(at));
        self.write(at, &(instruction & kept | bits & !kept).to_le_bytes());
    }

    fn aim_adr(&mut self, at: u32, distance: i64) -> bool {
        let bits = (distance as u32 & 3) << 29 | (distance as u32 >> 2 & 0x7_ffff) << 5;
        self.change_instruction(at, 0x9f00_001f, bits);
        fits(distance, 21)
    }

    /// `b` to `ldr register, page; b back`
    fn load_distant_page(&mut self, at: u32, page: u64) -> bool {
        let register = u32::from_le_bytes(self.read_array(at)) & 31;
        let detour = self.bump(CODE, 16, 8);
        let jump = |from: u32, to: u32| 0x1400_0000 | to.wrapping_sub(from) >> 2 & 0x3ff_ffff;
        self.write(detour, &(0x5800_0040 | register).to_le_bytes());
        self.write(detour + 4, &jump(detour + 4, at + 4).to_le_bytes());
        self.write(detour + 8, &page.to_le_bytes());
        self.write(at, &jump(at, detour).to_le_bytes());
        true
    }

    pub(super) fn needs_no_detour(&self, it: Relocation) -> bool {
        if it.symbol == 0 {
            return area_near(it.addend) == Some(CODE);
        }
        let s = &self.syms[self.aliased(it.symbol)];
        let target = (s.addr.wrapping_sub(self.base) as i64).wrapping_add(it.addend);
        let bits = if it.kind == Kind::Branch14 { 15 } else { 20 };
        s.fl & (G_DEFINED | G_OF_OBJECT | G_YIELDS) == G_DEFINED | G_OF_OBJECT
            && area_near(target) == Some(CODE)
            && (-1 << bits..1 << bits).contains(&(target - it.at as i64))
    }

    /// For an instruction that does not get far. False if it is none that can make one.
    pub(super) fn make_short_detour(&mut self, it: Relocation) -> bool {
        const JUMP: u32 = 0x1400_0000;
        let instruction = u32::from_le_bytes(self.read_array(it.at));
        let (register, is_load) = (instruction & 31, instruction & 0x3f00_0000 == 0x1800_0000);
        if it.kind != Kind::Near21 && instruction & 0x3b00_0000 != 0x1800_0000 {
            let detour = self.bump(CODE, 4, 4);
            self.write(detour, &JUMP.to_le_bytes());
            self.relocate_later(detour, Kind::Branch26, it.symbol, it.addend);
            self.relocate_later(it.at, it.kind, 0, detour as i64);
            return true;
        }
        // ldr w, ldr x, ldrsw
        let load = match instruction >> 30 {
            _ if register == 31 => return false,
            _ if it.kind == Kind::Near21 => NO_OPERATION,
            0 if is_load => 0xb940_0000 | register << 5 | register,
            1 if is_load => 0xf940_0000 | register << 5 | register,
            2 if is_load => 0xb980_0000 | register << 5 | register,
            _ => return false,
        };
        let detour = self.bump(CODE, 16, 4);
        let (page, rest) = (
            0x9000_0000 | register,
            0x9100_0000 | register << 5 | register,
        );
        for (at, word) in (detour..).step_by(4).zip([page, rest, load, JUMP]) {
            self.write(at, &word.to_le_bytes());
        }
        self.write(it.at, &JUMP.to_le_bytes());
        self.relocate_later(detour, Kind::Page21, it.symbol, it.addend);
        self.relocate_later(detour + 4, Kind::OffsetInPage, it.symbol, it.addend);
        self.relocate_later(detour + 12, Kind::Branch26, 0, it.at as i64 + 4);
        self.relocate_later(it.at, Kind::Branch26, 0, detour as i64);
        true
    }

    /// False if the target is out of reach.
    fn apply(&mut self, it: Relocation) -> bool {
        let Relocation { at, kind, .. } = it;
        let address = self.final_address(it.symbol);
        if kind == Kind::Address32 && self.syms[self.aliased(it.symbol)].is_number {
            let number = address.wrapping_add(it.addend as u64);
            self.write(at, &(number as u32).to_le_bytes());
            return true;
        }
        let offset = address.wrapping_sub(self.base);
        let is_near = offset < BYTES_OF_PROGRAM as u64;
        let mut target = (offset as i64).wrapping_add(it.addend);
        let mut area = match is_near {
            true => self.area_meant(it.symbol, offset, it.addend),
            false => ORIGIN,
        };
        let names_handler = matches!(kind, Kind::Offset32 | Kind::FromTable64) && !is_near;
        // Variables are reached through `__imp_`.
        let names_import = matches!(kind, Kind::Page21 | Kind::OffsetInPage)
            && !is_near
            && !self.runs_here()
            && self.target.follows_microsoft();
        let mut is_branch =
            names_handler || names_import || matches!(kind, Kind::Branch32 | Kind::Branch26);
        if kind == Kind::Operand32 && !is_near {
            let [ahead] = self.read_array(at - 1);
            if ahead & 0xc7 == 5 {
                return self.make_detour_for_operand(it);
            }
            is_branch = true;
        }
        let reach = if self.target.arch == Arch::X64 {
            32
        } else {
            28
        };
        if is_branch && !(is_near && fits(target.wrapping_sub(at as i64), reach)) {
            target = it
                .addend
                .wrapping_add(self.way_to_function(it.symbol) as i64);
            area = CODE;
        } else if !is_near {
            let address = address.wrapping_add(it.addend as u64);
            match kind {
                _ if !self.runs_here() => return false,
                Kind::Page21 => return self.load_distant_page(at, address & !0xfff),
                Kind::OffsetInPage => {}
                _ => return false,
            }
        }
        if let Some(how) = kind.depends() {
            self.note(at, how, area);
        }
        let distance = target.wrapping_sub(at as i64);
        let (old32, old64) = (
            |l: &mut Link| u32::from_le_bytes(l.read_array(at)),
            |l: &mut Link| u64::from_le_bytes(l.read_array(at)),
        );
        match kind {
            Kind::Address32 | Kind::Address64 => return false,
            Kind::Offset32 | Kind::PlaceInTable32 => self.write(at, &(target as u32).to_le_bytes()),
            Kind::PlaceInTable64 => self.write(at, &target.to_le_bytes()),
            Kind::Distance64 => self.write(at, &distance.to_le_bytes()),
            Kind::Distance32 | Kind::Near32 | Kind::Operand32 | Kind::Branch32 => {
                self.write(at, &(distance as i32).to_le_bytes());
                return fits(distance, 32);
            }
            Kind::Add32 | Kind::Subtract32 => {
                let new = match kind {
                    Kind::Add32 => old32(self).wrapping_add(target as u32),
                    _ => old32(self).wrapping_sub(target as u32),
                };
                self.write(at, &new.to_le_bytes());
            }
            Kind::Add64 | Kind::Subtract64 | Kind::FromTable64 => {
                let new = match kind {
                    Kind::Subtract64 => old64(self).wrapping_sub(target as u64),
                    _ => old64(self).wrapping_add(target as u64),
                };
                self.write(at, &new.to_le_bytes());
            }
            Kind::Branch26 => {
                self.change_instruction(at, 0xfc00_0000, (distance >> 2) as u32);
                return fits(distance, 28);
            }
            Kind::Branch19 => {
                self.change_instruction(at, 0xff00_001f, (distance << 3) as u32);
                return fits(distance, 21);
            }
            Kind::Branch14 => {
                self.change_instruction(at, 0xfff8_001f, (distance << 3) as u32);
                return fits(distance, 16);
            }
            Kind::Near21 => return self.aim_adr(at, distance),
            Kind::Page21 => return self.aim_adr(at, (target >> 12) - (at as i64 >> 12)),
            Kind::OffsetInPage | Kind::OffsetInTable => {
                let within = if kind == Kind::OffsetInPage {
                    0xfff
                } else {
                    !0
                };
                let scaled = (target as u32 & within) >> shift_of_offset(old32(self));
                self.change_instruction(at, 0xffc0_03ff, scaled << 10);
                return scaled < 1 << 12;
            }
        }
        true
    }

    pub(crate) fn has_to_relocate(&self) -> bool {
        !self.objects.relocations.is_empty() && self.error.is_none()
    }

    pub(crate) fn relocate_objects(&mut self) {
        while let Some(it) = self.objects.relocations.pop()
            && self.error.is_none()
        {
            if !self.apply(it) {
                let g = self.aliased(it.symbol);
                if self.knows_what_is_missing() && self.is_missing(g) && !self.may_be_null(g) {
                    return self.fail_for_want_of(g);
                }
                let name = lossy(self.name(g));
                let what = if name.is_empty() { "its data" } else { &name };
                self.fail(format!(
                    "an object file cannot reach {what}. It has to be compiled with -fPIC"
                ));
            }
        }
    }
}
