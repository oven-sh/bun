use super::*;
use std::collections::BTreeMap;

const CODE: u32 = 0x20;
const ZEROS: u32 = 0x80;
const INFORMS: u32 = 0x200;
const REMOVED: u32 = 0x800;
const COMDAT: u32 = 0x1000;
const MANY_RELOCATIONS: u32 = 0x0100_0000;
const DISCARDABLE: u32 = 0x0200_0000;
const WRITABLE: u32 = 0x8000_0000;
const EXTERNAL: u8 = 2;
const STATIC: u8 = 3;
const WEAK_EXTERNAL: u8 = 105;
const ASSOCIATIVE: u8 = 5;

pub(super) fn is_about_imports(bytes: &[u8]) -> bool {
    let file = Bytes(bytes);
    let sections = || file.records(20 + file.u16(16)? as u64, file.u16(2)? as u64, 40);
    bytes.starts_with(&[0, 0, 0xff, 0xff, 0, 0])
        || sections().is_some_and(|mut all| all.any(|it| it.0.starts_with(b".idata$")))
}

/// Tells which library has a symbol.
fn read_import(file: Bytes<'_>) -> Option<Object<'_>> {
    const ORDINAL: u16 = 0;
    const NO_PREFIX: u16 = 2;
    const UNDECORATE: u16 = 3;
    const EXPORT_AS: u16 = 4;
    let name = file.string(20)?;
    let library = file.string(21 + name.len() as u64)?;
    let mut object = Object::default();
    object.libraries.push(library.to_vec());
    let bare = match name {
        [b'?' | b'@' | b'_', rest @ ..] => rest,
        _ => name,
    };
    let exported = match file.u16(18)? >> 2 & 7 {
        ORDINAL => {
            object.import = Import::Numbered(name, file.u16(16)?);
            name
        }
        NO_PREFIX => bare,
        UNDECORATE => &bare[..bun_highway::narrow::index_of_char(bare, b'@').unwrap_or(bare.len())],
        EXPORT_AS => file.string(22 + (name.len() + library.len()) as u64)?,
        _ => name,
    };
    (object.alternates).extend((exported != name).then_some([name, exported]));
    Some(object)
}

/// GNU tools have an object for each symbol. It names one that names one with the name of the library.
fn as_import<'a>(object: &Object<'a>) -> Object<'a> {
    let bytes_of = |name: &[u8]| {
        let found = object.sections.iter().find(|it| it.name == name);
        found.map_or(&b""[..], |it| it.bytes)
    };
    let mut import = Object::default();
    let is_global = |it: &&Symbol<'_>| it.binding != Binding::Local;
    for &Symbol { name, place, .. } in object.symbols.iter().filter(is_global) {
        if let Place::Undefined = place {
            import.import = Import::LeadsTo(name);
        } else if let Some(name) = name.strip_prefix(b"__imp_") {
            let exported = bytes_of(b".idata$6").get(2..).map_or(name, up_to_zero);
            (import.alternates).extend((exported != name).then_some([name, exported]));
        } else if name.ends_with(b"_iname") {
            (import.libraries).push(up_to_zero(bytes_of(b".idata$7")).to_vec());
        }
    }
    import
}

pub(super) fn read_directives<'a>(mut text: &'a [u8], object: &mut Object<'a>) {
    while !text.is_empty() {
        let end = bun_highway::narrow::index_of_char(text, b' ').unwrap_or(text.len());
        let word = up_to_zero(&text[..end]);
        text = text.get(end + 1..).unwrap_or_default();
        let value = |name: &[u8]| {
            let (start, value) = word.get(1..)?.split_at_checked(name.len())?;
            start.eq_ignore_ascii_case(name).then_some(value)
        };
        if let Some(library) = value(b"defaultlib:") {
            let unquoted = library.iter().copied().filter(|&it| it != b'"');
            object.libraries.push(unquoted.collect());
        } else if let Some(names) = value(b"alternatename:")
            && let Some(at) = bun_highway::narrow::index_of_char(names, b'=')
        {
            object.alternates.push([&names[..at], &names[at + 1..]]);
        } else if let Some(rest) = value(b"aligncomm:")
            && let Some(at) = bun_highway::narrow::last_index_of_char(rest, b',')
            && let Ok(power @ ..29) = lossy(&rest[at + 1..]).parse::<u32>()
        {
            let name = (rest[..at].strip_prefix(b"\"")).and_then(|it| it.strip_suffix(b"\""));
            (object.alignments).push((name.unwrap_or(&rest[..at]), 1 << power));
        }
    }
}

fn contents_of(name: &[u8], flags: u32) -> Contents {
    if flags & (INFORMS | REMOVED | DISCARDABLE) != 0
        || matches!(
            name,
            b".gfids$y" | b".giats$y" | b".gljmp$y" | b".gehcont$y"
        )
        || name.starts_with(b".idata")
    {
        Contents::Ignored
    } else if name.starts_with(b".tls") {
        Contents::ForEachThread
    } else if name.starts_with(b".pdata") {
        Contents::Functions
    } else if flags & CODE != 0 {
        Contents::Code
    } else if flags & WRITABLE != 0 {
        Contents::Data
    } else {
        Contents::Constants
    }
}

/// With what is to be added. None if there is nothing to do.
fn kind_of(
    number: u16,
    at: u64,
    stored: Bytes<'_>,
    arch: Arch,
) -> Result<Option<(Kind, i64)>, Unreadable> {
    use Kind::*;
    if number == 0 {
        return Ok(None);
    }
    let word = stored.u32(at).sound()?;
    let signed = word as i32 as i64;
    let of_adr = ((word << 8 & !0x1fff | word >> 18 & 0x1800) as i32 >> 11) as i64;
    let of_offset = (word >> 10 & 0xfff) as i64;
    Ok(Some(match (arch, number) {
        (Arch::X64, 1) | (Arch::Arm64, 14) => (Address64, stored.u64(at).sound()? as i64),
        (Arch::X64, 2) | (Arch::Arm64, 1) => (Address32, signed),
        (Arch::X64, 3) | (Arch::Arm64, 2) => (Offset32, signed),
        (Arch::X64, 4..=9) => (Distance32, signed - number as i64),
        (Arch::Arm64, 3) => (Branch26, 0),
        (Arch::Arm64, 4) => (Page21, of_adr),
        (Arch::Arm64, 5) => (Near21, of_adr),
        (Arch::Arm64, 6) => (OffsetInPage, of_offset),
        (Arch::Arm64, 7) => (OffsetInPage, of_offset << relocation::shift_of_offset(word)),
        (Arch::Arm64, 15) => (Branch19, 0),
        (Arch::Arm64, 16) => (Branch14, 0),
        (Arch::Arm64, 17) => (Near32, signed - 4),
        (Arch::X64, 10 | 11) | (Arch::Arm64, 8..=13) => return unsupported_thread_local(),
        _ => return unsupported_relocation(number.into()),
    }))
}

struct Layout {
    sections: u64,
    count_of_sections: u64,
    symbols: u64,
    count_of_symbols: u64,
    /// For `/bigobj`, where the number of a section has four bytes.
    bytes_more: u64,
}

fn layout_of(file: Bytes<'_>, machine: u16) -> Option<Layout> {
    let word = |at| file.u32(at).map(u64::from);
    if file.u16(0)? == machine {
        return Some(Layout {
            sections: 20 + file.u16(16)? as u64,
            count_of_sections: file.u16(2)? as u64,
            symbols: word(8)?,
            count_of_symbols: word(12)?,
            bytes_more: 0,
        });
    }
    Some(Layout {
        sections: 56,
        count_of_sections: word(44)?,
        symbols: word(48)?,
        count_of_symbols: word(52)?,
        bytes_more: 2,
    })
}

pub(super) fn read(bytes: &[u8], arch: Arch) -> Result<Object<'_>, Unreadable> {
    const BIG: [u8; 4] = [0xc7, 0xa1, 0xba, 0xd1];
    let file = Bytes(bytes);
    let machine = if arch == Arch::X64 { 0x8664 } else { 0xaa64 };
    if file.u32(0) == Some(0xffff_0000) {
        if file.u16(4) == Some(0) {
            return read_import(file).sound();
        } else if file.array(12) != Some(BIG) {
            return Err(Unreadable::Unsupported("code for /GL".into()));
        }
    }
    let is_big = file.u32(0) == Some(0xffff_0000);
    if file.u16(if is_big { 6 } else { 0 }) != Some(machine) {
        return Err(Unreadable::ForAnotherPlatform);
    }
    let layout = layout_of(file, machine).sound()?;
    let bytes_of_symbol = 18 + layout.bytes_more;
    let names = layout.symbols + layout.count_of_symbols * bytes_of_symbol;
    let names = Bytes(bytes.get(names as usize..).unwrap_or_default());

    let mut object = Object::default();
    let mut awaits_name_of_group = Vec::new();
    for it in (file.records(layout.sections, layout.count_of_sections, 40)).sound()? {
        let word = |at| it.u32(at).unwrap_or(0);
        let mut name = up_to_zero(&it.0[..8]);
        if let Some(digits) = name.strip_prefix(b"/") {
            let at = core::str::from_utf8(digits)
                .ok()
                .and_then(|it| it.parse().ok());
            name = names.string(at.sound()?).sound()?;
        }
        let (size, flags) = (word(16) as u64, word(36));
        let stored = match flags & ZEROS {
            0 => file.part(word(20) as u64, size).sound()?,
            _ => &[],
        };
        if name == b".drectve" {
            read_directives(stored, &mut object);
        }
        let contents = contents_of(name, flags);
        let (mut first, mut count) = (word(24) as u64, it.u16(32).sound()? as u64);
        if flags & MANY_RELOCATIONS != 0 {
            count = (file.u32(first).sound()? as u64).checked_sub(1).sound()?;
            first += 10;
        }
        let mut relocations = Vec::new();
        if contents != Contents::Ignored {
            for it in file.records(first, count, 10).sound()? {
                let offset = it.u32(0).sound()? as u64;
                let kind = kind_of(it.u16(8).sound()?, offset, Bytes(stored), arch)?;
                relocations.extend(kind.map(|(kind, addend)| Pending {
                    offset,
                    kind,
                    is_indirect: false,
                    symbol: it.u32(4).unwrap_or(u32::MAX) as usize,
                    addend,
                }));
            }
        }
        awaits_name_of_group.push(flags & COMDAT != 0);
        object.sections.push(Section {
            name: name.to_vec(),
            contents,
            bytes: stored,
            size,
            align: match flags >> 20 & 15 {
                0 => 16,
                n => 1 << (n - 1),
            },
            group: None,
            relocations,
        });
    }

    let mut associated = Vec::new();
    let mut all =
        (file.records(layout.symbols, layout.count_of_symbols, bytes_of_symbol)).sound()?;
    while let Some(it) = all.next() {
        let name = match it.u32(0).sound()? {
            0 => names.string(it.u32(4).sound()? as u64).sound()?,
            _ => up_to_zero(&it.0[..8]),
        };
        let value = it.u32(8).sound()? as u64;
        let number = match is_big {
            true => it.u32(12).sound()? as i32,
            false => match it.u16(12).sound()? {
                special @ 0xff00.. => special as i16 as i32,
                number => number as i32,
            },
        };
        let [class, records] = it.array(16 + layout.bytes_more).sound()?;
        let more: Vec<_> = all.by_ref().take(records as usize).collect();
        let place = match number {
            0 if class == WEAK_EXTERNAL => {
                Place::OrElse(more.first().and_then(|it| it.u32(0)).sound()? as usize)
            }
            0 if value != 0 => Place::Common {
                size: value,
                align: (object.alignments.iter().find(|it| it.0 == name))
                    .map_or_else(|| value.min(32).next_power_of_two() as u32, |it| it.1),
            },
            -1 => Place::Absolute(value),
            ..=0 => Place::Undefined,
            _ => Place::In {
                section: number as usize - 1,
                offset: value,
            },
        };
        // The symbol of the section comes first, and the next one has the name.
        if let Place::In { section, .. } = place
            && *awaits_name_of_group.get(section).sound()?
        {
            match more.first().filter(|_| class == STATIC) {
                Some(it) if it.u8(14) == Some(ASSOCIATIVE) => {
                    let high = if is_big { it.u16(16).sound()? } else { 0 };
                    let number = it.u16(12).sound()? as usize | (high as usize) << 16;
                    associated.push([section, number.checked_sub(1).sound()?]);
                    awaits_name_of_group[section] = false;
                }
                Some(_) => {}
                None => {
                    object.sections[section].group = (class == EXTERNAL).then_some(name);
                    awaits_name_of_group[section] = false;
                }
            }
        }
        let binding = match class {
            EXTERNAL | WEAK_EXTERNAL => Binding::Global,
            _ => Binding::Local,
        };
        object.symbols.push(Symbol {
            name,
            binding,
            place,
        });
        object.symbols.extend(more.iter().map(|_| Symbol {
            name: b"",
            binding: Binding::Local,
            place: Place::Undefined,
        }));
    }
    // MinGW tells by the name what belongs to a function.
    let mut functions = BTreeMap::new();
    for (i, it) in object.sections.iter().enumerate() {
        functions.extend(it.name.strip_prefix(b".text$").map(|name| (name, i)));
    }
    for (i, it) in object.sections.iter().enumerate() {
        let starts: [&[u8]; 2] = [b".pdata$", b".xdata$"];
        let name = starts.iter().find_map(|start| it.name.strip_prefix(*start));
        let function = name.and_then(|it| functions.get(it));
        associated.extend(
            function
                .filter(|_| awaits_name_of_group[i])
                .map(|&it| [i, it]),
        );
    }
    for [section, with] in associated {
        object.sections[section].group = object.sections.get(with).sound()?.group;
    }
    let is_import = object.sections.iter().any(|it| it.name == b".idata$5");
    Ok(if is_import {
        as_import(&object)
    } else {
        object
    })
}
