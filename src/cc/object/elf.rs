use super::*;

const SHT_PROGBITS: u32 = 1;
const SHT_SYMTAB: u32 = 2;
const SHT_RELA: u32 = 4;
const SHT_NOTE: u32 = 7;
const SHT_NOBITS: u32 = 8;
const SHT_REL: u32 = 9;
const SHT_INIT_ARRAY: u32 = 14;
const SHT_PREINIT_ARRAY: u32 = 16;
const SHT_GROUP: u32 = 17;
const SHT_SYMTAB_SHNDX: u32 = 18;
const SHT_CREL: u32 = 0x4000_0014;
const SHT_X86_64_UNWIND: u32 = 0x7000_0001;
const SHF_WRITE: u64 = 1;
const SHF_ALLOC: u64 = 2;
const SHF_EXECINSTR: u64 = 4;
const SHF_TLS: u64 = 0x400;
const SHN_X86_64_LCOMMON: u16 = 0xff02;
const SHN_ABS: u16 = 0xfff1;
const SHN_COMMON: u16 = 0xfff2;
const SHN_XINDEX: u16 = 0xffff;
const STT_GNU_IFUNC: u8 = 10;

struct Header {
    name: u32,
    kind: u32,
    flags: u64,
    offset: u64,
    size: u64,
    link: u32,
    info: u32,
    align: u64,
}

fn header(from: Bytes<'_>) -> Option<Header> {
    Some(Header {
        name: from.u32(0)?,
        kind: from.u32(4)?,
        flags: from.u64(8)?,
        offset: from.u64(24)?,
        size: from.u64(32)?,
        link: from.u32(40)?,
        info: from.u32(44)?,
        align: from.u64(48)?,
    })
}

/// With whether it is indirect. None if there is nothing to do.
fn kind_of(number: u32, arch: Arch) -> Result<Option<(Kind, bool)>, Unreadable> {
    use Kind::*;
    Ok(Some(match (arch, number) {
        (_, 0) | (Arch::Arm64, 256) => return Ok(None),
        (Arch::X64, 1) | (Arch::Arm64, 257) => (Address64, false),
        (Arch::X64, 2) => (Distance32, false),
        (Arch::X64, 4) => (Branch32, false),
        (Arch::X64, 3) => (PlaceInTable32, true),
        (Arch::X64, 9 | 41..=43) | (Arch::Arm64, 315) => (Near32, true),
        (Arch::X64, 25 | 31) => (FromTable64, false),
        (Arch::X64, 26) => (Near32, false),
        (Arch::X64, 27 | 30) => (PlaceInTable64, true),
        (Arch::X64, 28) => (Distance64, true),
        (Arch::X64, 10 | 11) | (Arch::Arm64, 258) => (Address32, false),
        (Arch::X64, 24 | 29) | (Arch::Arm64, 260) => (Distance64, false),
        (Arch::X64, 16..=23 | 34..=36 | 44 | 45) | (Arch::Arm64, 512..=573) => {
            return unsupported_thread_local();
        }
        (Arch::Arm64, 261 | 314) => (Near32, false),
        (Arch::Arm64, 273 | 280) => (Branch19, false),
        (Arch::Arm64, 274) => (Near21, false),
        (Arch::Arm64, 275 | 276) => (Page21, false),
        (Arch::Arm64, 277 | 278 | 284..=286 | 299) => (OffsetInPage, false),
        (Arch::Arm64, 279) => (Branch14, false),
        (Arch::Arm64, 282 | 283) => (Branch26, false),
        (Arch::Arm64, 309) => (Branch19, true),
        (Arch::Arm64, 311) => (Page21, true),
        (Arch::Arm64, 312) => (OffsetInPage, true),
        (Arch::Arm64, 313) => (OffsetInTable, true),
        _ => return unsupported_relocation(number),
    }))
}

fn contents_of(header: &Header, name: &[u8]) -> Contents {
    let has = |flag| header.flags & flag != 0;
    let is_loaded = matches!(
        header.kind,
        SHT_PROGBITS | SHT_NOTE | SHT_NOBITS | SHT_INIT_ARRAY
            ..=SHT_PREINIT_ARRAY | SHT_X86_64_UNWIND
    );
    if !has(SHF_ALLOC) || !is_loaded || name == b".sframe" {
        Contents::Ignored
    } else if name == b".eh_frame" {
        Contents::Frames
    } else if has(SHF_TLS) {
        Contents::ForEachThread
    } else if has(SHF_EXECINSTR) {
        Contents::Code
    } else if has(SHF_WRITE) {
        Contents::Data
    } else {
        Contents::Constants
    }
}

pub(super) fn is_for(bytes: &[u8], arch: Arch) -> bool {
    let machine = if arch == Arch::X64 { 62 } else { 183 };
    bytes.starts_with(b"\x7fELF\x02\x01") && Bytes(bytes).u16(18) == Some(machine)
}

pub(super) fn read(bytes: &[u8], arch: Arch) -> Result<Object<'_>, Unreadable> {
    let file = Bytes(bytes);
    if !is_for(bytes, arch) {
        return Err(Unreadable::ForAnotherPlatform);
    }
    let table = file.u64(40).sound()?;
    let first = header(Bytes(file.part(table, 64).sound()?)).sound()?;
    let count = match file.u16(60).sound()? {
        0 => first.size,
        count => count as u64,
    };
    let of_names = match file.u16(62).sound()? {
        SHN_XINDEX => first.link,
        index => index as u32,
    };
    let headers = file.records(table, count, 64).sound()?.map(header);
    let headers = headers.collect::<Option<Vec<_>>>().sound()?;
    let bytes_of = |it: &Header| file.part(it.offset, it.size).map(Bytes);
    let bytes_at = |index: u32| bytes_of(headers.get(index as usize)?);
    let names = bytes_at(of_names).sound()?;

    let mut object = Object::default();
    for it in &headers {
        let name = names.string(it.name as u64).sound()?;
        let contents = contents_of(it, name);
        if name == b".note.GNU-stack" && it.flags & SHF_EXECINSTR != 0 {
            return Err(Unreadable::Unsupported("code on the stack".into()));
        }
        let has_bytes = contents != Contents::Ignored && it.kind != SHT_NOBITS;
        object.sections.push(Section {
            name: name.to_vec(),
            contents,
            bytes: if has_bytes {
                bytes_of(it).sound()?.0
            } else {
                &[]
            },
            size: it.size,
            align: it.align,
            group: name.starts_with(b".gnu.linkonce.").then_some(name),
            relocations: Vec::new(),
        });
    }

    let find = |kind| headers.iter().find(|it| it.kind == kind);
    let large_indices = find(SHT_SYMTAB_SHNDX).and_then(bytes_of);
    if let Some(table) = find(SHT_SYMTAB) {
        let names = bytes_at(table.link).sound()?;
        let all = file.records(table.offset, table.size / 24, 24).sound()?;
        for (i, it) in all.enumerate() {
            let (info, value) = (it.u8(4).sound()?, it.u64(8).sound()?);
            let place = match it.u16(6).sound()? {
                0 => Place::Undefined,
                SHN_ABS => Place::Absolute(value),
                SHN_COMMON | SHN_X86_64_LCOMMON => Place::Common {
                    size: it.u64(16).sound()?,
                    align: Some(value as u32)
                        .filter(|it| it.is_power_of_two())
                        .sound()?,
                },
                index => Place::In {
                    section: match index {
                        SHN_XINDEX => large_indices.sound()?.u32(i as u64 * 4).sound()? as usize,
                        _ => index as usize,
                    },
                    offset: value,
                },
            };
            if info & 15 == STT_GNU_IFUNC {
                return Err(Unreadable::Unsupported("indirect functions".into()));
            }
            let name = names.string(it.u32(0).sound()? as u64).sound()?;
            object.symbols.push(Symbol {
                name: match Version::of(name) {
                    (plain, Version::Default) => plain,
                    _ => name,
                },
                binding: match info >> 4 {
                    0 => Binding::Local,
                    1 => Binding::Global,
                    _ => Binding::Weak,
                },
                place,
            });
        }
    }
    if object.symbols.iter().any(|it| it.name == b"__gnu_lto_slim") {
        return Err(Unreadable::Unsupported("code for -flto".into()));
    }

    let mut bytes_left = bytes.len() as u64;
    for it in &headers {
        if it.kind == SHT_GROUP {
            const GRP_COMDAT: u32 = 1;
            let name = match *object.symbols.get(it.info as usize).sound()? {
                Symbol {
                    name: b"",
                    place: Place::In { section, .. },
                    ..
                } => names
                    .string(headers.get(section).sound()?.name as u64)
                    .sound()?,
                Symbol { name, .. } => name,
            };
            let mut words = file.records(it.offset, it.size / 4, 4).sound()?;
            if words.next().and_then(|it| it.u32(0)) == Some(GRP_COMDAT) && !name.is_empty() {
                for member in words {
                    let member = member.u32(0).sound()? as usize;
                    object.sections.get_mut(member).sound()?.group = Some(name);
                }
            }
        } else if matches!(it.kind, SHT_RELA | SHT_REL | SHT_CREL) {
            let section = object.sections.get_mut(it.info as usize).sound()?;
            if section.contents == Contents::Ignored {
                continue;
            }
            if it.kind != SHT_RELA {
                return Err(Unreadable::Unsupported("this kind of relocations".into()));
            }
            bytes_left = bytes_left.checked_sub(it.size).sound()?;
            for entry in file.records(it.offset, it.size / 24, 24).sound()? {
                let info = entry.u64(8).sound()?;
                if let Some((kind, is_indirect)) = kind_of(info as u32, arch)? {
                    section.relocations.push(Pending {
                        offset: entry.u64(0).sound()?,
                        kind,
                        is_indirect,
                        symbol: (info >> 32) as usize,
                        addend: entry.u64(16).sound()? as i64,
                    });
                }
            }
        }
    }
    Ok(object)
}
