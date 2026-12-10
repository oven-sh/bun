//! What is to be learned from a library in ELF without loading it.
use super::{Arch, Bytes, Link, elf};
use crate::link::hash;
use bun_sort::SortByNumber;

const SHT_DYNAMIC: u32 = 6;
const SHT_DYNSYM: u32 = 11;
const SHT_GNU_VERSYM: u32 = 0x6fff_ffff;

/// The records in the section of that kind, and the names to which they refer.
fn table(
    file: Bytes<'_>,
    kind: u32,
    size: u64,
) -> Option<(impl Iterator<Item = Bytes<'_>>, Bytes<'_>)> {
    let headers = || file.records(file.u64(40)?, file.u16(60)? as u64, 64);
    let it = headers()?.find(|it| it.u32(4) == Some(kind))?;
    let names = headers()?.nth(it.u32(40)? as usize)?;
    Some((
        file.records(it.u64(24)?, it.u64(32)? / size, size)?,
        Bytes(file.part(names.u64(24)?, names.u64(32)?)?),
    ))
}

/// By which programs ask for it.
pub(crate) fn own_name(library: &[u8]) -> Option<&[u8]> {
    const DT_SONAME: u64 = 14;
    let (mut entries, names) = table(Bytes(library), SHT_DYNAMIC, 16)?;
    names.string(entries.find(|it| it.u64(0) == Some(DT_SONAME))?.u64(8)?)
}

pub(super) struct Shared {
    path: Vec<u8>,
    position: u32,
    /// Its contents, and by ascending hash where the names of what it defines lie.
    read: Option<(Vec<u8>, Vec<(u32, usize)>)>,
}

fn names_defined(library: &[u8], arch: Arch) -> Option<Vec<(u32, usize)>> {
    elf::is_for(library, arch).then_some(())?;
    let (symbols, names) = table(Bytes(library), SHT_DYNSYM, 24)?;
    let start = names.0.as_ptr().addr() - library.as_ptr().addr();
    let versions = table(Bytes(library), SHT_GNU_VERSYM, 2).into_iter();
    let are_hidden = versions.flat_map(|it| it.0).map(|it| it.0[1] >> 7 != 0);
    let all = symbols.zip(are_hidden.chain(core::iter::repeat(false)));
    let defined = all.filter(|it| it.0.u16(6) != Some(0) && !it.1);
    let defined = defined.map(|(it, _)| {
        let at = it.u32(0)? as usize;
        Some((hash(names.string(at as u64)?), start + at))
    });
    let mut all = defined.collect::<Option<Vec<_>>>()?;
    all.sort_by_number(|it| it.0);
    Some(all)
}

impl Link {
    pub(crate) fn note_shared_library(&mut self, path: &[u8]) {
        let (path, position, read) = (path.to_vec(), self.next_position(), None);
        (self.objects.shared).push(Shared {
            path,
            position,
            read,
        });
    }

    pub(super) fn read_shared_libraries_ahead_of(&mut self, position: u32) {
        for i in 0..self.objects.shared.len() {
            let it = &self.objects.shared[i];
            if it.position < position && it.read.is_none() {
                let bytes = self.read_file(&it.path).unwrap_or_default();
                let names = names_defined(&bytes, self.target.arch).unwrap_or_default();
                self.objects.shared[i].read = Some((bytes, names));
            }
        }
    }

    pub(super) fn is_in_shared_library_ahead_of(&self, position: u32, name: &[u8]) -> bool {
        let ahead = self
            .objects
            .shared
            .iter()
            .filter(|it| it.position < position);
        ahead.flat_map(|it| &it.read).any(|(bytes, names)| {
            let hash = hash(name);
            let rest = &names[names.partition_point(|it| it.0 < hash)..];
            let mut same = rest.iter().take_while(|it| it.0 == hash);
            same.any(|it| Bytes(bytes).string(it.1 as u64) == Some(name))
        })
    }
}
