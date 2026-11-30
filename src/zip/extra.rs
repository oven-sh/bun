//! The extra fields of a header (4.5, 4.6, and `extrafld.txt` of Info-ZIP).

use crate::format::{Field, flag, safe_integer, take_bytes};
use crate::{Problem, append};

pub(crate) mod id {
    pub(crate) const ZIP64: u16 = 0x0001;
    pub(crate) const NTFS: u16 = 0x000a;
    pub(crate) const PKWARE_UNIX: u16 = 0x000d;
    pub(crate) const EXTENDED_TIMESTAMP: u16 = 0x5455;
    pub(crate) const INFO_ZIP_UNIX: u16 = 0x5855;
    pub(crate) const UNICODE_PATH: u16 = 0x7075;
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
    /// Another offset, if the field can be read in two ways.
    pub(crate) other_offset: Option<u64>,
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
    let other_offset = (other.local_offset).filter(|&it| Some(it) != values.local_offset);
    Ok(Zip64 {
        values,
        other_offset,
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

/// All but Zip64, which depends on where the entry is.
pub(crate) fn write_kept(out: &mut Vec<u8>, extra: &[u8]) -> Result<(), Problem> {
    fields(extra)
        .filter(|&(id, _)| id != id::ZIP64)
        .try_for_each(|(id, body)| write(out, id, body))
}

/// The names in Unicode Path fields that were written for `name` (4.6.9). An empty one says that `name` is UTF-8.
pub(crate) fn unicode_paths<'a>(extra: &'a [u8], name: &'a [u8]) -> impl Iterator<Item = &'a [u8]> {
    const VERSION: u8 = 1;
    let mut crc32 = None;
    fields(extra).filter_map(move |(id, mut body)| {
        let is_for_name = id == id::UNICODE_PATH
            && u8::take(&mut body)? == VERSION
            && u32::take(&mut body)? == *crc32.get_or_insert_with(|| bun_highway::crc32(0, name));
        (is_for_name && !body.is_empty()).then_some(body)
    })
}

/// Whether readers that look for a Unicode Path field all come to the same name.
pub(crate) fn has_one_name(extra: &[u8], name: &[u8], flags: u16) -> bool {
    let mut paths = unicode_paths(extra, name);
    // Some do not look if the name is flagged as UTF-8.
    let first = if flags & flag::UTF8 != 0 {
        Some(name)
    } else {
        paths.next()
    };
    paths.all(|path| Some(path) == first)
}
