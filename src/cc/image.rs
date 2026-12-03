//! A compiled program as bytes. Code finds everything relative to itself, but for the pointers that are listed.
use crate::link::{AREAS, BYTES_OF_PROGRAM, CODE, Link};
use crate::os::Region;
use crate::program::{Diagnostic, Export, Host, Signature, ValueType};

const MAGIC: &[u8] = b"\0bun cc\0";
const FORMAT: &[u8] = if cfg!(target_env = "musl") {
    b"1 linux-x64-musl"
} else {
    b"1 linux-x64"
};

struct Writer(Vec<u8>);

impl Writer {
    fn word(&mut self, word: u32) {
        self.0.extend_from_slice(&word.to_le_bytes());
    }
    fn bytes(&mut self, bytes: &[u8]) {
        self.word(bytes.len() as u32);
        self.0.extend_from_slice(bytes);
    }
    fn words(&mut self, words: impl ExactSizeIterator<Item = u32>) {
        self.word(words.len() as u32);
        words.for_each(|word| self.word(word));
    }
}

pub(crate) fn write(
    link: &mut Link,
    is_entry_point: bool,
    exports: &[Export],
    constructors: &[usize],
    destructors: &[usize],
) -> Vec<u8> {
    let base = link.base as u64;
    let take = |at: u32, value: u64| {
        let p = link.at(at).cast::<u64>();
        // SAFETY: the linker has written a pointer there.
        unsafe { p.write_unaligned(p.read_unaligned().wrapping_sub(value)) };
    };
    link.absolute.all().iter().for_each(|&at| take(at, base));
    link.imports
        .all()
        .iter()
        .for_each(|&[at, symbol]| take(at, link.syms[symbol].addr));

    let mut out = Writer(MAGIC.to_vec());
    out.bytes(FORMAT);
    out.word(is_entry_point as u32);
    for (area, &start) in AREAS.iter().enumerate() {
        // SAFETY: what `bump` has given out.
        let mut used = unsafe {
            core::slice::from_raw_parts(link.at(start), (link.top[area] - start) as usize)
        };
        while let [rest @ .., 0] = used {
            used = rest;
        }
        out.word(link.top[area] - start);
        out.bytes(used);
    }
    out.words(link.absolute.all().iter().copied());
    out.word(link.imports.n());
    for &[at, symbol] in link.imports.all() {
        out.word(at);
        out.word(link.may_be_null(symbol) as u32);
        out.bytes(link.name(symbol));
    }
    out.words(constructors.iter().map(|&f| (f as u64 - base) as u32));
    out.words(destructors.iter().map(|&f| (f as u64 - base) as u32));
    out.word(exports.len() as u32);
    for export in exports {
        out.bytes(&export.name);
        out.word((export.address as u64 - base) as u32);
        out.word(export.signature.is_variadic as u32);
        out.words(
            core::iter::once(export.signature.result)
                .chain(export.signature.parameters.iter().copied())
                .map(|t| t as u32)
                .collect::<Vec<_>>()
                .into_iter(),
        );
    }
    out.0
}

struct Reader<'a>(&'a [u8]);

impl<'a> Reader<'a> {
    fn take(&mut self, n: usize) -> Option<&'a [u8]> {
        let (first, rest) = self.0.split_at_checked(n)?;
        self.0 = rest;
        Some(first)
    }
    fn word(&mut self) -> Option<u32> {
        Some(u32::from_le_bytes(self.take(4)?.try_into().ok()?))
    }
    fn bytes(&mut self) -> Option<&'a [u8]> {
        let n = self.word()?;
        self.take(n as usize)
    }
    fn words(&mut self) -> Option<impl Iterator<Item = u32> + use<'a>> {
        let n = self.word()? as usize;
        Some(
            self.take(n.checked_mul(4)?)?
                .as_chunks::<4>()
                .0
                .iter()
                .map(|&word| u32::from_le_bytes(word)),
        )
    }
}

fn value_type(word: u32) -> ValueType {
    use ValueType::*;
    const ALL: [ValueType; 14] = [
        Void, Bool, I8, U8, I16, U16, I32, U32, I64, U64, F32, F64, Pointer, String,
    ];
    ALL.get(word as usize).copied().unwrap_or(Other)
}

/// Its code may run for as long as it lives.
pub struct Image {
    region: Region,
    is_entry_point: bool,
    exports: Vec<Export>,
    constructors: Vec<usize>,
    destructors: Vec<usize>,
}

// SAFETY: nothing changes after `load`.
unsafe impl Send for Image {}
// SAFETY: as above.
unsafe impl Sync for Image {}

impl Image {
    pub fn is_image(bytes: &[u8]) -> bool {
        bytes.starts_with(MAGIC)
    }

    pub fn load(host: &dyn Host, bytes: &[u8]) -> Result<Image, Diagnostic> {
        let error = |message: String| Diagnostic {
            message,
            ..Diagnostic::default()
        };
        let region = Region::new(BYTES_OF_PROGRAM)
            .ok_or_else(|| error("could not reserve address space for compiled C code".into()))?;
        let mut image = Image {
            region,
            is_entry_point: false,
            exports: Vec::new(),
            constructors: Vec::new(),
            destructors: Vec::new(),
        };
        let mut undefined = None;
        match (image.fill(host, bytes, &mut undefined), undefined) {
            (Some(()), _) => Ok(image),
            (None, Some(name)) => Err(error(format!(
                "undefined symbol \"{}\"",
                crate::util::lossy(name)
            ))),
            (None, None) => Err(error(
                "the compiled C code is damaged, or for another platform or version of Bun".into(),
            )),
        }
    }

    fn fill<'a>(
        &mut self,
        host: &dyn Host,
        bytes: &'a [u8],
        undefined: &mut Option<&'a [u8]>,
    ) -> Option<()> {
        let mut from = Reader(bytes.strip_prefix(MAGIC)?);
        if from.bytes()? != FORMAT {
            return None;
        }
        self.is_entry_point = from.word()? != 0;
        let base = self.region.ptr;
        let mut bytes_of_code = 0;
        for (area, &start) in AREAS.iter().enumerate() {
            let (size, used) = (from.word()? as usize, from.bytes()?);
            let end = AREAS
                .get(area + 1)
                .map_or(BYTES_OF_PROGRAM, |&end| end as usize);
            if used.len() > size || size > end - start as usize {
                return None;
            }
            self.region.populate(start as usize, used.len());
            // SAFETY: the area has room.
            unsafe {
                core::ptr::copy_nonoverlapping(used.as_ptr(), base.add(start as usize), used.len())
            };
            if area == CODE {
                bytes_of_code = size;
            }
        }
        let add = |at: u32, value: u64| {
            let p = base.wrapping_add(at as usize).cast::<u64>();
            // SAFETY: the word lies in the region, all of which is still writable.
            (at as usize + 8 <= BYTES_OF_PROGRAM)
                .then(|| unsafe { p.write_unaligned(p.read_unaligned().wrapping_add(value)) })
        };
        for at in from.words()? {
            add(at, base as u64)?;
        }
        for _ in 0..from.word()? {
            let (at, may_be_null, name) = (from.word()?, from.word()?, from.bytes()?);
            let address = crate::runtime::resolve(host, name);
            if address == 0 && may_be_null == 0 {
                *undefined = Some(name);
                return None;
            }
            add(at, address)?;
        }
        self.constructors = from.words()?.map(|f| base as usize + f as usize).collect();
        self.destructors = from.words()?.map(|f| base as usize + f as usize).collect();
        for _ in 0..from.word()? {
            let (name, at, is_variadic) = (from.bytes()?, from.word()?, from.word()? != 0);
            let mut types = from.words()?.map(value_type);
            let signature = Signature {
                result: types.next()?,
                parameters: types.collect(),
                is_variadic,
            };
            self.exports.push(Export {
                name: name.to_vec(),
                address: base as usize + at as usize,
                signature,
            });
        }
        self.region
            .seal_as_code(AREAS[CODE] as usize, bytes_of_code.next_multiple_of(4096))
            .then_some(())
    }

    pub fn is_entry_point(&self) -> bool {
        self.is_entry_point
    }

    pub fn exports(&self) -> &[Export] {
        &self.exports
    }

    pub fn constructors(&self) -> &[usize] {
        &self.constructors
    }

    pub fn destructors(&self) -> &[usize] {
        &self.destructors
    }
}
