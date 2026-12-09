use super::{Bytes, OrDamaged, Unreadable, Version, macho, up_to_zero};
use crate::link::hash;
use crate::target::{System, Target};
use bun_sort::SortByNumber;
use core::ops::Range;

pub(super) const MAGIC: &[u8] = b"!<arch>\n";
const BYTES_OF_HEADER: usize = 60;

struct Entry {
    hash: u32,
    name: Range<usize>,
    member: usize,
}

pub(crate) struct Archive {
    path: Vec<u8>,
    bytes: Vec<u8>,
    long_names: Range<usize>,
    /// By hash. Among equals, in the order of the file.
    index: Vec<Entry>,
    taken: Vec<usize>,
}

struct Member<'a> {
    name: &'a [u8],
    contents: Range<usize>,
}

fn number(text: &[u8]) -> Option<usize> {
    core::str::from_utf8(text.trim_ascii()).ok()?.parse().ok()
}

fn member_at(bytes: &[u8], at: usize) -> Option<Member<'_>> {
    let header = bytes.get(at..)?.first_chunk::<BYTES_OF_HEADER>()?;
    let start = at + BYTES_OF_HEADER;
    let contents = start..start.checked_add(number(&header[48..58])?)?;
    let (name, all) = (header[..16].trim_ascii_end(), bytes.get(contents.clone())?);
    let Some(len) = name.strip_prefix(b"#1/") else {
        return Some(Member { name, contents });
    };
    let len = number(len)?;
    Some(Member {
        name: up_to_zero(all.get(..len)?),
        contents: start + len..contents.end,
    })
}

/// The number of symbols, their members, their names. `width` bytes make a number.
fn read_index_of_system_v(bytes: &[u8], within: Range<usize>, width: usize) -> Option<Vec<Entry>> {
    let number = |at: usize| {
        let digits = bytes[..within.end].get(at..)?.get(..width)?.iter();
        Some(digits.fold(0usize, |all, &it| all << 8 | it as usize))
    };
    let count = number(within.start)?;
    let mut name = count.checked_add(1)?.checked_mul(width)?;
    name = name.checked_add(within.start)?;
    (1..=count)
        .map(|i| {
            let text = up_to_zero(bytes[..within.end].get(name..)?);
            let start = name;
            name += text.len() + 1;
            Some(Entry {
                hash: hash(text),
                name: start..start + text.len(),
                member: number(within.start + i * width)?,
            })
        })
        .collect()
}

/// The size of the pairs of name and member, the pairs, the size of the names, the names.
fn read_index_of_bsd(bytes: &[u8], within: Range<usize>, width: u64) -> Option<Vec<Entry>> {
    let table = Bytes(&bytes[within.clone()]);
    let number = |from: Bytes<'_>, at| match width {
        4 => from.u32(at).map(u64::from),
        _ => from.u64(at),
    };
    let size = number(table, 0)?;
    let names = size.checked_add(2 * width)?;
    (table.records(width, size / (2 * width), 2 * width)?)
        .map(|pair| {
            let at = names.checked_add(number(pair, 0)?)?;
            let text = table.string(at)?;
            let skipped = text.starts_with(b"_") as usize;
            let start = within.start + at as usize;
            Some(Entry {
                hash: hash(&text[skipped..]),
                name: start + skipped..start + text.len(),
                member: number(pair, width)? as usize,
            })
        })
        .collect()
}

impl Archive {
    pub(super) fn open(
        path: &[u8],
        mut bytes: Vec<u8>,
        target: Target,
    ) -> Result<Archive, Unreadable> {
        if target.system == System::MacOs
            && let Some(part) = macho::part_for(&bytes, target.arch)?
        {
            bytes = part.to_vec();
        }
        if !bytes.starts_with(MAGIC) {
            return Err(Unreadable::Damaged);
        }
        let (mut index, mut long_names, mut at) = (None, 0..0, MAGIC.len());
        while at < bytes.len() {
            let Member { name, contents } = member_at(&bytes, at).sound()?;
            at = contents.end.next_multiple_of(2);
            let found = match name {
                // Microsoft's have a second one.
                b"/" if index.is_some() => continue,
                b"/" => read_index_of_system_v(&bytes, contents, 4),
                b"/SYM64/" => read_index_of_system_v(&bytes, contents, 8),
                b"__.SYMDEF" | b"__.SYMDEF SORTED" => read_index_of_bsd(&bytes, contents, 4),
                b"__.SYMDEF_64" | b"__.SYMDEF_64 SORTED" => read_index_of_bsd(&bytes, contents, 8),
                b"//" => {
                    long_names = contents;
                    continue;
                }
                [b'/', b'<', ..] => continue,
                _ if index.is_some() => break,
                _ => return Err(Unreadable::Unsupported("no index of symbols".into())),
            };
            index = Some(found.sound()?);
        }
        let mut index = index.unwrap_or_default();
        for it in index.iter_mut().filter(|_| target.is_linux()) {
            if let (plain, Version::Default) = Version::of(&bytes[it.name.clone()]) {
                (it.hash, it.name.end) = (hash(plain), it.name.start + plain.len());
            }
        }
        index.sort_by_number(|it| it.hash);
        Ok(Archive {
            path: path.to_vec(),
            bytes,
            long_names,
            index,
            taken: Vec::new(),
        })
    }

    pub(super) fn has_constructors(&self) -> bool {
        let names: [&[u8]; 5] = [
            b"init_array",
            b".ctors",
            b"__mod_init_func",
            b".CRT$X",
            b"_personality",
        ];
        names.iter().any(|name| self.mentions(name))
    }

    pub(super) fn mentions(&self, name: &[u8]) -> bool {
        bun_highway::memmem(&self.bytes, name).is_some()
    }

    fn describe(&self, name: &[u8]) -> Vec<u8> {
        let long = name.strip_prefix(b"/").and_then(number).and_then(|at| {
            let rest = up_to_zero(self.bytes[self.long_names.clone()].get(at..)?);
            Some(&rest[..bun_highway::index_of_char(rest, b'\n').unwrap_or(rest.len())])
        });
        let name = long.unwrap_or(name);
        let name = name.strip_suffix(b"/").unwrap_or(name);
        [&self.path[..], b"(", name, b")"].concat()
    }

    /// The path of the archive and, unless it is damaged, what to call the member and its contents.
    pub(super) fn take_member_with(
        &mut self,
        symbol: &[u8],
    ) -> Option<(&[u8], Option<(Vec<u8>, &[u8])>)> {
        let hash = hash(symbol);
        let first = self.index.partition_point(|it| it.hash < hash);
        let mut same = self.index[first..].iter().take_while(|it| it.hash == hash);
        let at = same
            .find(|it| self.bytes[it.name.clone()] == *symbol)?
            .member;
        let place = self.taken.binary_search(&at).err()?;
        self.taken.insert(place, at);
        let member = member_at(&self.bytes, at);
        let member = member.map(|it| (self.describe(it.name), &self.bytes[it.contents]));
        Some((&self.path, member))
    }
}
