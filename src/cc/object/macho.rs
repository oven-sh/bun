use super::*;

const LC_SYMTAB: u32 = 2;
const LC_SEGMENT_64: u32 = 0x19;
const LC_LINKER_OPTION: u32 = 0x2d;
const UNSIGNED: u32 = 0;

fn processor(arch: Arch) -> u32 {
    match arch {
        Arch::X64 => 0x0100_0007,
        Arch::Arm64 => 0x0100_000c,
    }
}

/// Of a file for several processors.
fn parts(bytes: &[u8]) -> Option<impl Iterator<Item = (u32, Option<&[u8]>)>> {
    let file = Bytes(bytes);
    let count = u32::from_be_bytes(file.array(4)?);
    Some(file.records(8, count as u64, 20)?.map(move |it| {
        let word = |at| it.u32(at).unwrap_or(0).swap_bytes();
        (word(0), file.part(word(8) as u64, word(12) as u64))
    }))
}

pub(super) fn any_part(bytes: &[u8]) -> Option<&[u8]> {
    parts(bytes)?.next()?.1.filter(|it| !it.is_empty())
}

/// None if the file has no parts.
pub(super) fn part_for(bytes: &[u8], arch: Arch) -> Result<Option<&[u8]>, Unreadable> {
    if !bytes.starts_with(&[0xca, 0xfe, 0xba, 0xbe]) {
        return Ok(None);
    }
    let found = parts(bytes).sound()?.find(|it| it.0 == processor(arch));
    let found = found.ok_or(Unreadable::ForAnotherPlatform)?;
    found.1.sound().map(Some)
}

fn contents_of(segment: &[u8], name: &[u8], flags: u32) -> Contents {
    const S_ATTR_DEBUG: u32 = 0x0200_0000;
    const INSTRUCTIONS: u32 = 0x8000_0400;
    const THREAD_LOCAL: core::ops::RangeInclusive<u32> = 0x11..=0x15;
    if flags & S_ATTR_DEBUG != 0
        || name == b"__eh_frame"
        || matches!(segment, b"__LD" | b"__LLVM" | b"__DWARF")
    {
        Contents::Ignored
    } else if THREAD_LOCAL.contains(&(flags & 0xff)) {
        Contents::ForEachThread
    } else if flags & INSTRUCTIONS != 0 {
        Contents::Code
    } else if segment == b"__TEXT" {
        Contents::Constants
    } else {
        Contents::Data
    }
}

struct Loaded<'a> {
    address: u64,
    relocations: Bytes<'a>,
}

fn read_relocations(
    section: &mut Section<'_>,
    own: &Loaded<'_>,
    all: &[Loaded<'_>],
    first_for_sections: usize,
    arch: Arch,
) -> Result<(), Unreadable> {
    use Kind::*;
    let (mut next_addend, mut follows_subtraction) = (0, false);
    for it in own.relocations.0.as_chunks::<8>().0 {
        let [offset, info] = [0, 4].map(|at| Bytes(it).u32(at).unwrap_or(0));
        let (number, is_long) = (info & 0xff_ffff, info >> 25 & 3 == 3);
        let (offset, names_symbol) = (offset as u64, info >> 27 & 1 != 0);
        let stored = match is_long {
            true => Bytes(section.bytes).u64(offset).sound()? as i64,
            false => Bytes(section.bytes).u32(offset).sound()? as i32 as i64,
        };
        let is_second_of_pair = core::mem::take(&mut follows_subtraction);
        let addend = core::mem::take(&mut next_addend);
        let (kind, is_indirect, mut addend) = match (arch, info >> 28) {
            (_, UNSIGNED) if is_second_of_pair => (if is_long { Add64 } else { Add32 }, false, 0),
            (_, UNSIGNED) => (if is_long { Address64 } else { Address32 }, false, stored),
            (Arch::X64, 5) | (Arch::Arm64, 1) => {
                follows_subtraction = true;
                (if is_long { Subtract64 } else { Subtract32 }, false, 0)
            }
            (Arch::X64, 1 | 6..=8) => (Distance32, false, stored.wrapping_sub(4)),
            (Arch::X64, 2) => (Branch32, false, stored.wrapping_sub(4)),
            (Arch::X64, 3 | 4) => (Near32, true, stored.wrapping_sub(4)),
            (Arch::Arm64, 2) => (Branch26, false, addend),
            (Arch::Arm64, 3) => (Page21, false, addend),
            (Arch::Arm64, 4) => (OffsetInPage, false, addend),
            (Arch::Arm64, 5) => (Page21, true, 0),
            (Arch::Arm64, 6) => (OffsetInPage, true, 0),
            (Arch::Arm64, 7) if !is_long => (Near32, true, 0),
            (Arch::Arm64, 7) => (Address64, true, 0),
            (Arch::Arm64, 10) => {
                next_addend = ((number << 8) as i32 >> 8) as i64;
                continue;
            }
            (Arch::X64, 9) | (Arch::Arm64, 8 | 9) => return unsupported_thread_local(),
            (_, kind) => return unsupported_relocation(kind),
        };
        let mut symbol = number as usize;
        // What is stored goes by the addresses in the file.
        if !names_symbol {
            let index = symbol.checked_sub(1).sound()?;
            addend = addend.wrapping_sub(all.get(index).sound()?.address as i64);
            if matches!(kind, Distance32 | Branch32) {
                addend = addend.wrapping_add(own.address.wrapping_add(offset + 4) as i64);
            }
            symbol = first_for_sections + index;
        }
        section.relocations.push(Pending {
            offset,
            kind,
            is_indirect,
            symbol,
            addend,
        });
    }
    Ok(())
}

fn read_symbol<'a>(it: Bytes<'a>, names: Bytes<'a>, all: &[Loaded<'_>]) -> Option<Symbol<'a>> {
    const N_STAB: u8 = 0xe0;
    const N_PEXT: u8 = 0x10;
    const N_EXT: u8 = 1;
    const N_ABS: u8 = 2;
    const N_SECT: u8 = 0xe;
    const N_WEAK_REF_OR_DEF: u16 = 0xc0;
    let (kind, more, value) = (it.u8(4)?, it.u16(6)?, it.u64(8)?);
    let name = names.string(it.u32(0)? as u64)?;
    let is_common = kind & !N_PEXT == N_EXT && value != 0;
    Some(Symbol {
        name: name.strip_prefix(b"_").unwrap_or(name),
        binding: if kind & N_STAB != 0 || kind & N_EXT == 0 {
            Binding::Local
        } else if more & N_WEAK_REF_OR_DEF != 0 && !is_common {
            Binding::Weak
        } else {
            Binding::Global
        },
        place: match kind & (N_STAB | N_SECT) {
            _ if is_common => Place::Common {
                size: value,
                align: 1 << (more >> 8 & 15).max(4),
            },
            N_ABS => Place::Absolute(value),
            N_SECT => {
                let section = (it.u8(5)? as usize).checked_sub(1)?;
                let offset = value.checked_sub(all.get(section)?.address)?;
                Place::In { section, offset }
            }
            _ => Place::Undefined,
        },
    })
}

pub(super) fn read(bytes: &[u8], arch: Arch) -> Result<Object<'_>, Unreadable> {
    let file = Bytes(part_for(bytes, arch)?.unwrap_or(bytes));
    if file.u32(0) != Some(0xfeed_facf) || file.u32(4) != Some(processor(arch)) {
        return Err(Unreadable::ForAnotherPlatform);
    }
    let (mut object, mut loaded, mut symbols) = (Object::default(), Vec::new(), None);
    let mut at = 32;
    for _ in 0..file.u32(16).sound()? {
        let size = file.u32(at + 4).filter(|&it| it >= 8).sound()? as u64;
        let command = Bytes(file.part(at, size).sound()?);
        at += size;
        match command.u32(0).sound()? {
            LC_SYMTAB => symbols = Some(command),
            LC_LINKER_OPTION => {
                let first = command.string(12).sound()?;
                let second = command.string(13 + first.len() as u64);
                if let Some(name) = first.strip_prefix(b"-l") {
                    object.libraries.push(name.to_vec());
                } else if first == b"-framework" {
                    (object.libraries).push([second.sound()?, b".framework"].concat());
                }
            }
            LC_SEGMENT_64 => {
                let count = command.u32(64).sound()? as u64;
                for it in command.records(72, count, 80).sound()? {
                    const ZEROS: [u32; 3] = [1, 0xc, 0x12];
                    let (name, segment) = (up_to_zero(&it.0[..16]), up_to_zero(&it.0[16..32]));
                    let word = |at| it.u32(at).unwrap_or(0);
                    let (size, flags) = (it.u64(40).sound()?, word(64));
                    object.sections.push(Section {
                        name: match flags & 0xff {
                            9 => b"__DATA,__mod_init_func".to_vec(),
                            10 => b"__DATA,__mod_term_func".to_vec(),
                            _ => [segment, b",", name].concat(),
                        },
                        contents: contents_of(segment, name, flags),
                        bytes: match ZEROS.contains(&(flags & 0xff)) {
                            true => &[],
                            false => file.part(word(48) as u64, size).sound()?,
                        },
                        size,
                        align: 1u64.checked_shl(word(52)).sound()?,
                        group: None,
                        relocations: Vec::new(),
                    });
                    let relocations = file.part(word(56) as u64, word(60) as u64 * 8);
                    loaded.push(Loaded {
                        address: it.u64(32).sound()?,
                        relocations: Bytes(relocations.sound()?),
                    });
                }
            }
            _ => {}
        }
    }
    if let Some(table) = symbols {
        let word = |at| table.u32(at).map(u64::from).sound();
        let names = Bytes(file.part(word(16)?, word(20)?).sound()?);
        let (mut of_c, mut others) = (BTreeSet::new(), Vec::new());
        for it in file.records(word(8)?, word(12)?, 16).sound()? {
            const N_INDR: u8 = 0xa;
            let symbol = read_symbol(it, names, &loaded).sound()?;
            if it.u8(4).sound()? & 0xee == N_INDR {
                let to = names.string(it.u64(8).sound()?).sound()?;
                (object.alternates).push([symbol.name, to.strip_prefix(b"_").unwrap_or(to)]);
            }
            if symbol.binding != Binding::Local && matches!(symbol.place, Place::In { .. }) {
                match names.u8(it.u32(0).sound()? as u64) {
                    Some(b'_') => drop(of_c.insert(symbol.name)),
                    _ => others.push(object.symbols.len()),
                }
            }
            object.symbols.push(symbol);
        }
        // Portable code has both, of which C means the other one.
        for i in others {
            if of_c.contains(object.symbols[i].name) {
                object.symbols[i].binding = Binding::Local;
            }
        }
    }
    let first_for_sections = object.symbols.len();
    for (section, own) in loaded.iter().enumerate() {
        object.symbols.push(Symbol {
            name: b"",
            binding: Binding::Local,
            place: Place::In { section, offset: 0 },
        });
        let section = &mut object.sections[section];
        if section.contents != Contents::Ignored {
            read_relocations(section, own, &loaded, first_for_sections, arch)?;
        }
    }
    Ok(object)
}
