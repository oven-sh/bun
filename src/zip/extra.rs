//! The extra fields of a header (4.5, 4.6, and `extrafld.txt` of Info-ZIP).

use bun_core::strings;

use crate::format::{Field, SEE_ZIP64_32, flag, safe_integer, take_bytes};
use crate::{Encryption, Problem, append, text};

pub(crate) mod id {
    pub(crate) const ZIP64: u16 = 0x0001;
    pub(crate) const NTFS: u16 = 0x000a;
    pub(crate) const PKWARE_UNIX: u16 = 0x000d;
    pub(crate) const EXTENDED_TIMESTAMP: u16 = 0x5455;
    pub(crate) const INFO_ZIP_UNIX: u16 = 0x5855;
    pub(crate) const LIBARCHIVE: u16 = 0x6c78;
    pub(crate) const SIGNPOST: u16 = 0x6e42;
    pub(crate) const UNICODE_PATH: u16 = 0x7075;
    pub(crate) const ASI_UNIX: u16 = 0x756e;
    pub(crate) const INFO_ZIP_UNIX_2: u16 = 0x7855;
    pub(crate) const INFO_ZIP_UNIX_3: u16 = 0x7875;
    pub(crate) const AES: u16 = 0x9901;
}

/// An id and a length.
pub(crate) const START_LEN: usize = 4;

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
    lacks_some: bool,
    /// If the field can be read in two ways.
    pub(crate) other_offset: Option<u64>,
    pub(crate) other_compressed_size: Option<u64>,
}

impl Zip64 {
    /// For what is to be relied on.
    pub(crate) fn checked(self) -> Result<Self, Problem> {
        if self.lacks_some {
            return Err(Problem::TruncatedZip64Extra);
        }
        let values = &self.values;
        let found = [values.size, values.compressed_size, values.local_offset];
        (found.into_iter().flatten()).try_for_each(|value| safe_integer(value).map(drop))?;
        Ok(self)
    }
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

/// Of the field that most go by. None of the values if there is no such field: the largest number of 32 bits is a size like any other to some writers.
pub(crate) fn zip64(extra: &[u8], wanted: Wanted) -> Result<Zip64, Problem> {
    if !(wanted.size || wanted.compressed_size || wanted.local_offset || wanted.disk) {
        return Ok(Zip64::default());
    }
    let mut fields = fields(extra);
    let Some((_, first)) = fields.find(|&(id, _)| id == id::ZIP64) else {
        return match fields.rest.len() {
            ..START_LEN => Ok(Zip64::default()),
            _ => Err(Problem::MalformedExtra),
        };
    };
    let mut others = (fields.filter(|&(id, _)| id == id::ZIP64)).map(|(_, body)| body);
    // zip-rs 7.2 leaves in front what it has kept the place with.
    const PLACEHOLDERS: [[u8; 8]; 2] = [(SEE_ZIP64_32 as u64).to_le_bytes(); 2];
    let second = (first == PLACEHOLDERS.as_flattened()).then(|| others.next());
    let found = read_zip64(second.flatten().unwrap_or(first), wanted);
    // Some take the next field for what looks as if it were still missing.
    let looks_missing = [found.values.compressed_size, found.values.local_offset]
        .contains(&Some(SEE_ZIP64_32.into()));
    // Later versions leave one more behind with each copy.
    match others.nth(if looks_missing { 0 } else { 7 }) {
        None => Ok(found),
        Some(_) => Err(Problem::AmbiguousZip64Extra),
    }
}

/// Each field as if it were the only one.
pub(crate) fn each_zip64(
    extra: &[u8],
    wanted: Wanted,
) -> impl Iterator<Item = Result<Zip64, Problem>> {
    let mut all = fields(extra).filter(|&(id, _)| id == id::ZIP64).peekable();
    let none = all.peek().is_none().then(|| zip64(extra, wanted));
    none.into_iter()
        .chain(all.map(move |(_, body)| Ok(read_zip64(body, wanted))))
}

fn read_zip64(body: &[u8], wanted: Wanted) -> Zip64 {
    let wide = [wanted.size, wanted.compressed_size, wanted.local_offset];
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
    let if_not = |value, other: Option<u64>| other.filter(|_| other != value);
    Zip64 {
        values,
        lacks_some: found.map(|it| it.is_some()) != wide || values.disk.is_some() != wanted.disk,
        other_offset: if_not(values.local_offset, other.local_offset),
        other_compressed_size: if_not(values.compressed_size, other.compressed_size),
    }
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

/// All but what depends on where the entry is, what repeats the central header, and `except`.
pub(crate) fn write_kept(
    out: &mut Vec<u8>,
    extra: &[u8],
    except: impl Fn(u16) -> bool,
) -> Result<(), Problem> {
    fields(extra)
        .filter(|&(id, _)| !matches!(id, id::ZIP64 | id::SIGNPOST | id::LIBARCHIVE))
        .filter(|&(id, _)| !except(id))
        .try_for_each(|(id, body)| write(out, id, body))
}

/// Whether the central header only has the length of what the local one has, see `extrafld.txt`.
pub(crate) fn is_summary(id: u16) -> bool {
    matches!(id, 0x0009 | 0x334d | 0x4453 | 0x4c41 | 0x6542 | 0x7441)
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
    let max_len = |id| match id {
        // It can have a path in it.
        id::PKWARE_UNIX => 4096,
        _ => 48,
    };
    fields(extra)
        .filter(|(id, body)| IDS.contains(id) && body.len() <= max_len(*id))
        .take(IDS.len())
        .try_for_each(|(id, body)| write(out, id, body))
}

/// 4.5.7
pub(crate) fn link_targets(extra: &[u8]) -> impl Iterator<Item = &[u8]> {
    let bodies = fields(extra).filter(|it| it.0 == id::PKWARE_UNIX);
    (bodies.filter_map(|it| it.1.get(12..))).filter(|target| !target.is_empty())
}

fn aes_fields(extra: &[u8]) -> impl Iterator<Item = &[u8]> {
    (fields(extra).filter(|it| it.0 == id::AES)).map(|it| it.1)
}

/// And the compression method
pub(crate) fn aes(extra: &[u8]) -> Option<(Encryption, u16)> {
    match *aes_fields(extra).next()? {
        [
            version @ (1 | 2),
            0,
            b'A',
            b'E',
            strength @ 1..=3,
            low,
            high,
            ..,
        ] => {
            let (key_len, has_crc32) = (8 + 8 * strength, version == 1);
            let method = u16::from_le_bytes([low, high]);
            Some((Encryption::Aes { key_len, has_crc32 }, method))
        }
        _ => None,
    }
}

/// Nobody can go by one that has no strength, which is what a writer has kept the place with.
pub(crate) fn has_one_aes_field(central: &[u8], local: &[u8]) -> bool {
    let mut all = aes_fields(central).chain(aes_fields(local));
    let first = all.next();
    all.all(|it| Some(it) == first || it.get(4) == Some(&0))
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
    has_crc32_of_name: bool,
    path: &'a [u8],
}

impl UnicodePath<'_> {
    const VERSION: u8 = 1;

    /// An empty one says that the name is UTF-8, and is not counted as one.
    fn is_for_name(&self) -> bool {
        self.has_crc32_of_name && !self.path.is_empty()
    }
}

fn all_unicode_paths<'a>(extra: &'a [u8], name: &'a [u8]) -> impl Iterator<Item = UnicodePath<'a>> {
    let mut crc32 = None;
    let fields = fields(extra).filter(|&(id, _)| id == id::UNICODE_PATH);
    fields.filter_map(move |(_, mut path)| {
        let (version, written_for) = (u8::take(&mut path)?, u32::take(&mut path)?);
        let crc32 = *crc32.get_or_insert_with(|| bun_highway::crc32(0, name));
        Some(UnicodePath {
            version,
            has_crc32_of_name: written_for == crc32,
            path,
        })
    })
}

/// The names in Unicode Path fields that were written for `name`.
pub(crate) fn unicode_paths<'a>(extra: &'a [u8], name: &'a [u8]) -> impl Iterator<Item = &'a [u8]> {
    let known = all_unicode_paths(extra, name)
        .filter(|it| it.version == UnicodePath::VERSION && it.is_for_name());
    (known.map(|it| it.path)).filter(|path| strings::is_valid_utf8(path))
}

pub(crate) fn marks_as_utf8(extra: &[u8], name: &[u8]) -> bool {
    all_unicode_paths(extra, name)
        .any(|it| it.version == UnicodePath::VERSION && it.has_crc32_of_name && it.path.is_empty())
        && strings::is_valid_utf8(name)
}

/// Whether readers that look for a Unicode Path field all come to the same name.
pub(crate) fn has_one_name(extra: &[u8], name: &[u8], flags: u16) -> bool {
    fields(extra).all(|(id, _)| id != id::UNICODE_PATH) || unicode_paths_agree(extra, name, flags)
}

/// Whether it is UTF-8 to unzip, which only counts the bytes, with more of them for a character than it takes.
fn has_long_forms(mut bytes: &[u8]) -> bool {
    let mut has_one = false;
    while let Some(first) = bytes.first() {
        let len = first.leading_ones() as usize;
        match bytes.split_at_checked(len.max(1)) {
            Some(([_, more @ ..], rest))
                if len != 1 && len <= 6 && more.iter().all(|it| it.leading_ones() == 1) =>
            {
                let start = u32::from(first & (0x7f >> len));
                let value = (more.iter()).fold(start, |all, it| all << 6 | u32::from(it & 0x3f));
                has_one |= len != 0 && value >> (5 * len - 4).max(7) == 0;
                bytes = rest;
            }
            _ => return false,
        }
    }
    has_one
}

#[inline(never)]
#[optimize(size)]
fn unicode_paths_agree(extra: &[u8], name: &[u8], flags: u16) -> bool {
    let mut all = all_unicode_paths(extra, name).peekable();
    let Some(first) = all.peek().map(|it| it.path) else {
        return true;
    };
    // Some do not look if the name is flagged as UTF-8.
    let is_utf8 = flags & flag::UTF8 != 0 && strings::is_valid_utf8(name);
    let taken = unicode_paths(extra, name).next();
    let taken = taken.filter(|_| !is_utf8).unwrap_or(name);
    // zip takes two bytes for the last character of ASCII.
    let is_taken = !has_long_forms(taken)
        && (first == taken
            || strings::split(first, b"\xc1\xbf").eq(strings::split(taken, b"\x7f")));
    // Some take any version, and some take a field to be written for the one in front of it.
    (!taken.is_ascii() || text::may_stand_for(name, taken))
        && all.all(|it| it.path == first && (!it.is_for_name() || is_taken))
}
