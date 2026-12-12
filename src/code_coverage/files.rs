use std::sync::Arc;

use bun_ast::Loader;
use bun_collections::StringArrayHashMap;
use bun_core::strings::{BOM, contains_char};
use bun_paths::Path;
use bun_sys::{Fd, File};

use crate::language;

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Origin {
    /// The name can be relative.
    Disk,
    /// The name can be made up.
    Memory,
}

/// What the counters are numbered by.
pub(crate) struct Text {
    pub(crate) path: Box<[u8]>,
    pub(crate) origin: Origin,
    pub(crate) loader: Loader,
    pub(crate) bytes: Box<[u8]>,
}

impl Text {
    pub(crate) fn new(path: &[u8], origin: Origin, loader: Loader, bytes: &[u8]) -> Arc<Text> {
        Arc::new(Text {
            path: path.into(),
            origin,
            loader,
            bytes: bytes.into(),
        })
    }

    pub(crate) fn is_same(&self, other: &Text) -> bool {
        language(self.loader) == language(other.loader) && self.bytes == other.bytes
    }
}

/// Plugins make up names.
pub(crate) fn can_be_on_disk(path: &[u8]) -> bool {
    bun_paths::is_fully_qualified(path) && !contains_char(path, 0)
}

/// Not a pipe, which would block.
pub(crate) fn is_file(path: &[u8]) -> bool {
    can_be_on_disk(path)
        && bun_sys::stat(&Path::from(path))
            .is_ok_and(|it| bun_sys::is_regular_file(it.st_mode as _))
}

/// As the module loader reads it.
pub(crate) fn read(path: &[u8]) -> bun_sys::Result<Vec<u8>> {
    let bytes = File::read_from(Fd::cwd(), path)?;
    Ok(match BOM::detect(&bytes) {
        Some(mark) => mark.remove_and_convert_to_utf8_and_free(bytes),
        None => bytes,
    })
}

pub(crate) fn read_if_file(path: &[u8]) -> Option<Vec<u8>> {
    is_file(path).then(|| read(path).ok())?
}

#[derive(Clone)]
pub(crate) struct Counts {
    pub(crate) text: Arc<Text>,
    pub(crate) counts: Vec<u64>,
}

/// By path. A file can be loaded with one text and then with another.
#[derive(Default)]
pub(crate) struct Files(StringArrayHashMap<Vec<Counts>>);

impl Files {
    pub(crate) fn add(&mut self, new: Counts) {
        let versions = bun_core::handle_oom(self.0.get_or_put(&new.text.path)).value_ptr;
        let Some(same) = (versions.iter_mut())
            .find(|it| it.text.is_same(&new.text) && it.counts.len() == new.counts.len())
        else {
            return versions.push(new);
        };
        for (sum, count) in same.counts.iter_mut().zip(new.counts) {
            *sum = count.saturating_add(*sum);
        }
    }

    pub(crate) fn all(&self) -> impl Iterator<Item = &Counts> {
        self.0.values().iter().flatten()
    }

    pub(crate) fn by_path(&self) -> impl Iterator<Item = &[Counts]> {
        self.0.values().iter().map(|it| &**it)
    }
}

fn write_number(out: &mut Vec<u8>, mut number: u64) {
    while number >= 0x80 {
        out.push(number as u8 | 0x80);
        number >>= 7;
    }
    out.push(number as u8);
}

fn read_number(bytes: &mut &[u8]) -> Option<u64> {
    let (mut number, mut shift) = (0, 0);
    loop {
        let byte = *bytes.split_off_first()?;
        number |= u64::from(byte & 0x7F).checked_shl(shift)?;
        shift += 7;
        if byte < 0x80 {
            return Some(number);
        }
    }
}

fn read_bytes<'a>(bytes: &mut &'a [u8]) -> Option<&'a [u8]> {
    let length = usize::try_from(read_number(bytes)?).ok()?;
    bytes.split_off(..length)
}

fn loader_with_number(number: u8) -> Option<Loader> {
    ([Loader::Jsx, Loader::Js, Loader::Ts, Loader::Tsx].into_iter()).find(|&it| it as u8 == number)
}

impl Counts {
    /// For another process.
    pub(crate) fn encode(&self, out: &mut Vec<u8>) {
        out.extend([self.text.loader as u8, self.text.origin as u8]);
        for part in [&self.text.path, &self.text.bytes] {
            write_number(out, part.len() as u64);
            out.extend_from_slice(part);
        }
        for &count in &self.counts {
            write_number(out, count);
        }
    }

    pub(crate) fn decode(bytes: &[u8]) -> Option<Counts> {
        let (&[loader, origin], mut bytes) = bytes.split_first_chunk()?;
        let origin = *[Origin::Disk, Origin::Memory].get(origin as usize)?;
        let (path, text) = (read_bytes(&mut bytes)?, read_bytes(&mut bytes)?);
        let text = Text::new(path, origin, loader_with_number(loader)?, text);
        let mut counts = Vec::with_capacity(bytes.len());
        while !bytes.is_empty() {
            counts.push(read_number(&mut bytes)?);
        }
        Some(Counts { text, counts })
    }
}
