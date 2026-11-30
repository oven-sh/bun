//! The extra fields of a header (4.5, 4.6, and `extrafld.txt` of Info-ZIP).

use crate::format::{Field, flag, safe_integer, take_bytes};
use crate::{Problem, append};

pub(crate) mod id {
    pub(crate) const ZIP64: u16 = 0x0001;
    pub(crate) const NTFS: u16 = 0x000a;
    pub(crate) const PKWARE_UNIX: u16 = 0x000d;
    pub(crate) const EXTENDED_TIMESTAMP: u16 = 0x5455;
    pub(crate) const INFO_ZIP_UNIX: u16 = 0x5855;
    pub(crate) const LIBARCHIVE: u16 = 0x6c78;
    pub(crate) const UNICODE_PATH: u16 = 0x7075;
    pub(crate) const ASI_UNIX: u16 = 0x756e;
    pub(crate) const INFO_ZIP_UNIX_2: u16 = 0x7855;
    pub(crate) const INFO_ZIP_UNIX_3: u16 = 0x7875;
}

/// An id and a length.
const START_LEN: usize = 4;

/// Up to the first one that is not all there, which stays in `rest`.
pub(crate) struct Fields<'a> {
    rest: &'a [u8],
}

pub(crate) fn fields(extra: &[u8]) -> Fields<'_> {
    Fields { rest: extra }
}

impl<'a> Iterator for Fields<'a> {
    type Item = (u16, &'a [u8]);

    fn next(&mut self) -> Option<Self::Item> {
        let mut rest = self.rest;
        let (id, len) = (u16::take(&mut rest)?, u16::take(&mut rest)?);
        let body = take_bytes(&mut rest, len)?;
        self.rest = rest;
        Some((id, body))
    }
}

/// `body` is that of a field that was read, or shorter.
pub(crate) fn write(out: &mut Vec<u8>, id: u16, body: &[u8]) -> Result<(), Problem> {
    let start = [id, body.len() as u16].map(u16::to_le_bytes);
    append(out, start.as_flattened())?;
    append(out, body)
}

/// What the Zip64 field can have, in its order.
#[derive(Clone, Copy, Default)]
pub(crate) struct Wide<T, D = T> {
    pub(crate) size: T,
    pub(crate) compressed_size: T,
    pub(crate) local_offset: T,
    pub(crate) disk: D,
}

pub(crate) type Wanted = Wide<bool>;
pub(crate) type Values = Wide<Option<u64>, Option<u32>>;

#[derive(Default)]
pub(crate) struct Zip64 {
    pub(crate) values: Values,
    /// If the field can be read in two ways.
    pub(crate) other_offset: Option<u64>,
    pub(crate) other_compressed_size: Option<u64>,
}

fn take_values(mut body: &[u8], present: Wanted, wanted: Wanted) -> Values {
    let mut take = |present: bool, wanted: bool| {
        let value = present.then(|| u64::take(&mut body)).flatten();
        value.filter(|_| wanted)
    };
    Values {
        size: take(present.size, wanted.size),
        compressed_size: take(present.compressed_size, wanted.compressed_size),
        local_offset: take(present.local_offset, wanted.local_offset),
        disk: wanted.disk.then(|| u32::take(&mut body)).flatten(),
    }
}

/// None of the values if there is no such field: the largest number of 32 bits is a size like any other to some writers.
pub(crate) fn zip64(extra: &[u8], wanted: Wanted) -> Result<Zip64, Problem> {
    let wide = [wanted.size, wanted.compressed_size, wanted.local_offset];
    if !(wide.contains(&true) || wanted.disk) {
        return Ok(Zip64::default());
    }
    let mut fields = fields(extra);
    let Some((_, body)) = fields.find(|&(id, _)| id == id::ZIP64) else {
        return match fields.rest.len() {
            ..START_LEN => Ok(Zip64::default()),
            _ => Err(Problem::MalformedExtra),
        };
    };
    if fields.any(|(id, other)| id == id::ZIP64 && other != body) {
        return Err(Problem::AmbiguousZip64Extra);
    }

    let all = Wanted {
        size: true,
        compressed_size: true,
        local_offset: true,
        disk: true,
    };
    let (mut values, mut other) = (
        take_values(body, wanted, wanted),
        take_values(body, all, wanted),
    );
    // It should only have what is wanted. Some writers put in all there is, up to some point.
    let wanted_len = 8 * wide.iter().filter(|&&it| it).count() + 4 * usize::from(wanted.disk);
    if body.len() == wanted_len {
        other = values;
    } else if matches!(body.len(), 16 | 24 | 28) {
        core::mem::swap(&mut values, &mut other);
    }

    let found = [values.size, values.compressed_size, values.local_offset];
    if found.map(|value| value.is_some()) != wide || values.disk.is_some() != wanted.disk {
        return Err(Problem::TruncatedZip64Extra);
    }
    for value in found.into_iter().flatten() {
        safe_integer(value)?;
    }
    let if_not = |value, other: Option<u64>| other.filter(|_| other != value);
    Ok(Zip64 {
        values,
        other_offset: if_not(values.local_offset, other.local_offset),
        other_compressed_size: if_not(values.compressed_size, other.compressed_size),
    })
}

pub(crate) fn write_zip64(out: &mut Vec<u8>, values: [Option<u64>; 3]) -> Result<(), Problem> {
    let mut body = [[0; 8]; 3];
    let slots = body.iter_mut().zip(values.into_iter().flatten());
    match slots
        .map(|(slot, value)| *slot = value.to_le_bytes())
        .count()
    {
        0 => Ok(()),
        count => write(out, id::ZIP64, body.split_at(count).0.as_flattened()),
    }
}

/// All but Zip64, which depends on where the entry is, [`unix_modes`], and what `except` has.
pub(crate) fn write_kept(out: &mut Vec<u8>, extra: &[u8], except: &[u8]) -> Result<(), Problem> {
    fields(extra)
        .filter(|&(id, _)| !matches!(id, id::ZIP64 | id::LIBARCHIVE | id::ASI_UNIX))
        .filter(|&(id, _)| fields(except).all(|(other, _)| id != other))
        .try_for_each(|(id, body)| write(out, id, body))
}

/// What a local header tells in more detail than the central one.
pub(crate) fn write_times_and_owners(out: &mut Vec<u8>, extra: &[u8]) -> Result<(), Problem> {
    const IDS: [u16; 6] = [
        id::NTFS,
        id::PKWARE_UNIX,
        id::EXTENDED_TIMESTAMP,
        id::INFO_ZIP_UNIX,
        id::INFO_ZIP_UNIX_2,
        id::INFO_ZIP_UNIX_3,
    ];
    const MAX_LEN: usize = 48;
    fields(extra)
        .filter(|(id, body)| IDS.contains(id) && body.len() <= MAX_LEN)
        .take(IDS.len())
        .try_for_each(|(id, body)| write(out, id, body))
}

/// `st_mode`, in fields that few readers know.
pub(crate) fn unix_modes(extra: &[u8]) -> impl Iterator<Item = u16> {
    fields(extra).filter_map(|(id, body)| {
        let at = match id {
            id::ASI_UNIX => 4,
            id::LIBARCHIVE => {
                // They say which of "made by", the internal and the external attributes there are.
                let flags_len = 1 + body.iter().take_while(|&&it| it & 0x80 != 0).count();
                let flags = body.first().filter(|&&it| it & 4 != 0)?;
                flags_len + 2 * (flags & 3).count_ones() as usize + 2
            }
            _ => return None,
        };
        u16::take(&mut body.get(at..)?)
    })
}

/// 4.6.9
struct UnicodePath<'a> {
    version: u8,
    /// An empty one says that the name is UTF-8, and is not counted as one.
    is_for_name: bool,
    path: &'a [u8],
}

fn all_unicode_paths<'a>(extra: &'a [u8], name: &'a [u8]) -> impl Iterator<Item = UnicodePath<'a>> {
    let mut crc32 = None;
    let fields = fields(extra).filter(|&(id, _)| id == id::UNICODE_PATH);
    fields.filter_map(move |(_, mut path)| {
        let (version, written_for) = (u8::take(&mut path)?, u32::take(&mut path)?);
        let crc32 = *crc32.get_or_insert_with(|| bun_highway::crc32(0, name));
        Some(UnicodePath {
            version,
            is_for_name: written_for == crc32 && !path.is_empty(),
            path,
        })
    })
}

/// The names in Unicode Path fields that were written for `name`.
pub(crate) fn unicode_paths<'a>(extra: &'a [u8], name: &'a [u8]) -> impl Iterator<Item = &'a [u8]> {
    const VERSION: u8 = 1;
    let known = all_unicode_paths(extra, name).filter(|it| it.version == VERSION && it.is_for_name);
    known.map(|it| it.path)
}

/// Whether readers that look for a Unicode Path field all come to the same name.
pub(crate) fn has_one_name(extra: &[u8], name: &[u8], flags: u16) -> bool {
    let mut all = all_unicode_paths(extra, name).peekable();
    let Some(first) = all.peek().map(|it| it.path) else {
        return true;
    };
    // Some do not look if the name is flagged as UTF-8.
    let taken = unicode_paths(extra, name).next();
    let taken = taken.filter(|_| flags & flag::UTF8 == 0).unwrap_or(name);
    // Every code page has ASCII, so there is no need for another name.
    let slash = |&byte: &u8| if byte == b'\\' { b'/' } else { byte };
    if taken.is_ascii() && !taken.iter().map(slash).eq(name.iter().map(slash)) {
        return false;
    }
    // Some take any version, and some take a field to be written for the one in front of it.
    all.all(|it| it.path == first && (!it.is_for_name || it.path == taken))
}
