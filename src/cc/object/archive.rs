use super::{Bytes, OrDamaged, Unreadable, Version, macho, up_to_zero};
use crate::library::inside;
use crate::link::hash;
use crate::pp::directory_of;
use crate::target::{System, Target};
use bun_sort::SortByNumber;
use core::ops::Range;

pub(super) const MAGIC: &[u8] = b"!<arch>\n";
pub(super) const MAGIC_OF_THIN: &[u8] = b"!<thin>\n";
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
    pub(super) position: u32,
    /// Then it makes no difference when a member is taken.
    pub(super) only_names_libraries: bool,
    pub(super) is_whole: bool,
    first_member: usize,
    /// Of a thin one: where the headers of the members are, and where their copies.
    copies: Vec<[usize; 2]>,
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

/// The name of an archive, and where the member is in it.
fn place_in_nested(name: &[u8]) -> Option<(&[u8], &[u8])> {
    let at = bun_highway::narrow::index_of_char(name, b':').filter(|_| name[0] == b'/')?;
    Some((&name[..at], &name[at + 1..]))
}

fn in_full<'a>(name: &'a [u8], long_names: &'a [u8]) -> &'a [u8] {
    let place = (place_in_nested(name).map_or(name, |it| it.0))
        .strip_prefix(b"/")
        .map(|it| it.strip_suffix(b"/").unwrap_or(it));
    let long = place.and_then(number).and_then(|at| {
        let rest = up_to_zero(long_names.get(at..)?);
        Some(&rest[..bun_highway::narrow::index_of_char(rest, b'\n').unwrap_or(rest.len())])
    });
    let name = long.unwrap_or(name);
    name.strip_suffix(b"/").unwrap_or(name)
}

/// They are files of their own, or members of such. Returns where their headers are, and where the copies.
fn append_members(
    path: &[u8],
    bytes: &mut Vec<u8>,
    read: &mut dyn FnMut(&[u8]) -> Option<Vec<u8>>,
) -> Result<Vec<[usize; 2]>, Unreadable> {
    let (end, mut at, mut long_names) = (bytes.len(), MAGIC.len(), 0..0);
    let (mut copies, mut last) = (Vec::new(), (Vec::new(), None));
    while at < end {
        let header = *bytes[at..end].first_chunk::<BYTES_OF_HEADER>().sound()?;
        let name = header[..16].trim_ascii_end();
        if let b"/" | b"/SYM64/" | b"//" = name {
            long_names = member_at(&bytes[..end], at).sound()?.contents;
            at = long_names.end.next_multiple_of(2);
            continue;
        }
        let directory = [directory_of(path), b"."].concat();
        let file = inside(&directory, in_full(name, &bytes[long_names.clone()]));
        if last.0 != file {
            last.1 = read(&file);
            last.0 = file;
        }
        let contents = (last.1.as_deref()).and_then(|all| match place_in_nested(name) {
            Some((_, at)) => Some(&all[member_at(all, number(at)?)?.contents]),
            None => Some(all),
        });
        // What is not there is missed when it is needed.
        let contents = contents.filter(|it| bytes.len() + it.len() <= u32::MAX as usize);
        copies.push([at, contents.map_or(usize::MAX, |_| bytes.len())]);
        if let Some(contents) = contents {
            bytes.extend(&header[..48]);
            bytes.extend(format!("{:<10}`\n", contents.len()).as_bytes());
            bytes.extend(contents);
        }
        at += BYTES_OF_HEADER;
    }
    Ok(copies)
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
            let start = within.start + at as usize;
            Some(Entry {
                hash: hash(text),
                name: start..start + text.len(),
                member: number(pair, width)? as usize,
            })
        })
        .collect()
}

/// The contents of the members.
pub(super) fn all_but_tables(bytes: &[u8]) -> impl Iterator<Item = &[u8]> {
    let mut at = MAGIC.len();
    let all = core::iter::from_fn(move || {
        let it = member_at(bytes, at)?;
        at = it.contents.end.next_multiple_of(2);
        Some(it)
    });
    let is_table = |name: &[u8]| {
        matches!(name, b"/" | b"//" | b"/SYM64/" | [b'/', b'<', ..])
            || name.starts_with(b"__.SYMDEF")
    };
    (all.filter(move |it| !is_table(it.name))).map(|it| &bytes[it.contents])
}

impl Archive {
    pub(super) fn open(
        path: &[u8],
        mut bytes: Vec<u8>,
        target: Target,
        read: &mut dyn FnMut(&[u8]) -> Option<Vec<u8>>,
    ) -> Result<Archive, Unreadable> {
        if target.system == System::MacOs
            && let Some(part) = macho::part_for(&bytes, target.arch)?
        {
            bytes = part.to_vec();
        }
        let mut copies = Vec::new();
        if bytes.starts_with(MAGIC_OF_THIN) {
            copies = append_members(path, &mut bytes, read)?;
        } else if !bytes.starts_with(MAGIC) {
            return Err(Unreadable::Damaged);
        }
        let copy_of = |at: usize| match copies.binary_search_by_key(&at, |it| it[0]) {
            Ok(i) => copies[i][1],
            Err(_) => at,
        };
        let (mut index, mut long_names, mut at) = (None, 0..0, MAGIC.len());
        let mut first_member = bytes.len();
        while at < bytes.len() && copy_of(at) != usize::MAX {
            let start = at;
            let Member { name, contents } = member_at(&bytes, copy_of(at)).sound()?;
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
                _ if index.is_some() => {
                    first_member = start;
                    break;
                }
                _ => return Err(Unreadable::Unsupported("no index of symbols".into())),
            };
            index = Some(found.sound()?);
        }
        let mut index = index.unwrap_or_default();
        index
            .iter_mut()
            .for_each(|it| it.member = copy_of(it.member));
        for it in &mut index {
            let name = &bytes[it.name.clone()];
            if let Some(rest) = name.strip_prefix(target.prefix_of_labels()) {
                (it.hash, it.name.start) = (hash(rest), it.name.end - rest.len());
            }
            if target.is_linux()
                && let (plain, Version::Default) = Version::of(name)
            {
                (it.hash, it.name.end) = (hash(plain), it.name.start + plain.len());
            }
        }
        index.sort_by_number(|it| it.hash);
        Ok(Archive {
            path: path.to_vec(),
            only_names_libraries: target.system == System::Windows
                && copies.is_empty()
                && all_but_tables(&bytes).all(super::coff::is_about_imports),
            bytes,
            long_names,
            index,
            taken: Vec::new(),
            position: 0,
            is_whole: false,
            first_member,
            copies,
        })
    }

    pub(super) fn mentions(&self, name: &[u8]) -> bool {
        bun_highway::narrow::memmem(&self.bytes, name).is_some()
    }

    fn describe(&self, name: &[u8]) -> Vec<u8> {
        let name = in_full(name, &self.bytes[self.long_names.clone()]);
        [&self.path[..], b"(", name, b")"].concat()
    }

    pub(super) fn entries_in_order(&self) -> Vec<usize> {
        let mut all: Vec<usize> = (0..self.index.len()).collect();
        all.sort_by_number(|&it| self.index[it].name.start);
        all
    }

    /// With its hash.
    pub(super) fn name_of(&self, entry: usize) -> (&[u8], u32) {
        let it = &self.index[entry];
        (&self.bytes[it.name.clone()], it.hash)
    }

    pub(super) fn member_with(&self, symbol: &[u8]) -> Option<usize> {
        let hash = hash(symbol);
        let first = self.index.partition_point(|it| it.hash < hash);
        let mut same = (first..self.index.len()).take_while(|&it| self.index[it].hash == hash);
        Some(self.member_of(same.find(|&it| self.name_of(it).0 == symbol)?))
    }

    pub(super) fn member_of(&self, entry: usize) -> usize {
        self.index[entry].member
    }

    /// Those that define nothing too.
    pub(super) fn members(&self) -> Vec<usize> {
        if !self.copies.is_empty() {
            return self.copies.iter().map(|it| it[1]).collect();
        }
        let (mut all, mut at) = (Vec::new(), self.first_member);
        while at < self.bytes.len() {
            all.push(at);
            at = member_at(&self.bytes, at)
                .map_or(usize::MAX, |it| it.contents.end.next_multiple_of(2));
        }
        all
    }

    pub(super) fn is_taken(&self, member: usize) -> bool {
        self.taken.binary_search(&member).is_ok()
    }

    pub(super) fn contents_of(&self, member: usize) -> Option<&[u8]> {
        Some(&self.bytes[member_at(&self.bytes, member)?.contents])
    }

    /// The path of the archive and, unless it is damaged, what to call the member and its contents.
    pub(super) fn take(&mut self, at: usize) -> (&[u8], Option<(Vec<u8>, &[u8])>) {
        self.taken
            .insert(self.taken.partition_point(|&it| it < at), at);
        let member = member_at(&self.bytes, at);
        let member = member.map(|it| (self.describe(it.name), &self.bytes[it.contents]));
        (&self.path, member)
    }
}
