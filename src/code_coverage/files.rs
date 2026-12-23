use std::sync::Arc;

use bun_ast::coverage::PlacedInText;
use bun_collections::StringArrayHashMap;
use bun_core::strings::{BOM, contains_char};
use bun_paths::Path;
use bun_sys::{Fd, File};

use crate::{Syntax, find_places};

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Origin {
    /// The name can be relative.
    Disk,
    /// The name can be made up.
    Memory,
}

/// What the counters are numbered by.
#[derive(Clone)]
pub(crate) struct Text {
    pub(crate) path: Box<[u8]>,
    pub(crate) origin: Origin,
    pub(crate) syntax: Syntax,
    pub(crate) bytes: Box<[u8]>,
    /// A hash of what is compiled for it: the code and the places of the counters.
    pub(crate) runs_as: u64,
}

impl Text {
    pub(crate) fn new(path: &[u8], origin: Origin, syntax: Syntax, bytes: &[u8]) -> Text {
        Text {
            path: path.into(),
            origin,
            syntax,
            bytes: bytes.into(),
            runs_as: 0,
        }
    }

    pub(crate) fn run_as(self, code: &[u8], placed: &PlacedInText) -> Text {
        let places = bun_core::slice_as_bytes(&placed.places);
        let runs_as = bun_wyhash::hash_with_seed(bun_wyhash::hash(code), places);
        Text { runs_as, ..self }
    }

    pub(crate) fn is_same(&self, other: &Text) -> bool {
        core::ptr::eq(self, other) || (self.syntax == other.syntax && self.bytes == other.bytes)
    }

    pub(crate) fn has_places_of(&self, other: &Text) -> bool {
        self.is_same(other)
            || find_places(self.syntax, &self.bytes) == find_places(other.syntax, &other.bytes)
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
    /// How many other texts the tests of a process have run since. The most if only a `Worker` has loaded it.
    pub(crate) age: u64,
    /// The tests have run it as compiled code.
    pub(crate) ran_compiled: bool,
}

fn add_up(sums: &mut [u64], counts: &[u64]) {
    for (sum, count) in sums.iter_mut().zip(counts) {
        *sum = count.saturating_add(*sum);
    }
}

/// By path. A file can be loaded with one text and then with another.
#[derive(Default)]
pub(crate) struct Files(StringArrayHashMap<Vec<Counts>>);

impl Files {
    pub(crate) fn add(&mut self, new: Counts) {
        let versions = self.0.get_or_put(&new.text.path).value_ptr;
        let Some(same) = (versions.iter_mut())
            .find(|it| it.text.is_same(&new.text) && it.counts.len() == new.counts.len())
        else {
            return versions.push(new);
        };
        add_up(&mut same.counts, &new.counts);
        same.age = same.age.min(new.age);
        same.ran_compiled |= new.ran_compiled;
    }

    pub(crate) fn all(&self) -> impl Iterator<Item = &Counts> {
        self.0.values().iter().flatten()
    }

    pub(crate) fn by_path(&mut self) -> impl Iterator<Item = &mut [Counts]> {
        self.0.values_mut().iter_mut().map(|it| &mut **it)
    }

    pub(crate) fn take(&mut self, path: &[u8]) -> Option<Vec<Counts>> {
        self.0.get_mut(path).map(core::mem::take)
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

impl Counts {
    /// `self` is one of `versions`.
    pub(crate) fn of_all_alike(&self, versions: &[Counts]) -> Vec<u64> {
        let mut sums = vec![0; self.counts.len()];
        for alike in versions
            .iter()
            .filter(|it| it.text.runs_as == self.text.runs_as)
        {
            add_up(&mut sums, &alike.counts);
        }
        sums
    }

    /// For another process.
    pub(crate) fn encode(&self, out: &mut Vec<u8>) {
        out.extend(self.text.syntax.to_bytes());
        out.push(self.text.origin as u8);
        write_number(out, self.ran_compiled.into());
        write_number(out, self.text.runs_as);
        write_number(out, self.age);
        for part in [&self.text.path, &self.text.bytes] {
            write_number(out, part.len() as u64);
            out.extend_from_slice(part);
        }
        for &count in &self.counts {
            write_number(out, count);
        }
    }

    pub(crate) fn decode(bytes: &[u8]) -> Option<Counts> {
        let (&[syntax @ .., origin], mut bytes) = bytes.split_first_chunk::<3>()?;
        let origin = *[Origin::Disk, Origin::Memory].get(origin as usize)?;
        let ran_compiled = read_number(&mut bytes)? != 0;
        let (runs_as, age) = (read_number(&mut bytes)?, read_number(&mut bytes)?);
        let (path, text) = (read_bytes(&mut bytes)?, read_bytes(&mut bytes)?);
        let text = Arc::new(Text {
            runs_as,
            ..Text::new(path, origin, Syntax::from_bytes(syntax)?, text)
        });
        let mut counts = Vec::with_capacity(bytes.len());
        while !bytes.is_empty() {
            counts.push(read_number(&mut bytes)?);
        }
        Some(Counts {
            text,
            counts,
            age,
            ran_compiled,
        })
    }
}
