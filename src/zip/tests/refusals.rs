use std::alloc::{GlobalAlloc, Layout, System};
use std::cell::Cell;
use std::fmt::Debug;

use bun_zip::{
    Archive, Checksum, CodePage, Compression, Compressor, Directory, Kind, Member, NewEntry,
    Problem, Reader, Sizes, ZstdStream,
};
use bun_zlib::inflate::free_spare_memory;
use bun_zlib::one_shot::Level;

use crate::build::*;
use crate::contents::{contents, each_method, on_any_cpu};
use crate::encryption::{each_encrypted, no_limit, with_password};
use crate::writer::{member, new_entry};

thread_local! {
    /// How many allocations are granted, and how many are refused after them.
    static GRANTS: Cell<Option<(usize, usize)>> = const { Cell::new(None) };
    pub(crate) static BYTES_GRANTED: Cell<usize> = const { Cell::new(0) };
}

struct Refusing;

// SAFETY: what is not refused is left to `System`.
unsafe impl GlobalAlloc for Refusing {
    unsafe fn alloc(&self, layout: Layout) -> *mut u8 {
        match GRANTS.get() {
            Some((0, refusals)) => {
                GRANTS.set((refusals > 1).then_some((0, refusals - 1)));
                return std::ptr::null_mut();
            }
            Some((grants, refusals)) => GRANTS.set(Some((grants - 1, refusals))),
            None => {}
        }
        BYTES_GRANTED.update(|bytes| bytes + layout.size());
        // SAFETY: the caller's promises are passed on.
        unsafe { System.alloc(layout) }
    }

    unsafe fn dealloc(&self, pointer: *mut u8, layout: Layout) {
        // SAFETY: as above.
        unsafe { System.dealloc(pointer, layout) }
    }
}

#[global_allocator]
static ALLOCATOR: Refusing = Refusing;

/// For what stands in for code that does not allocate.
pub(crate) fn uncounted<T>(run: impl FnOnce() -> T) -> T {
    let grants = GRANTS.take();
    let result = run();
    GRANTS.set(grants);
    result
}

/// Each allocation alone, and with all that follow. One that cannot be refused ends the process.
fn refuse_each_allocation<T: PartialEq + Debug>(run: impl Fn() -> Result<T, Problem>) {
    let expected = run();
    for refusals in [1, usize::MAX] {
        for grants in 0.. {
            free_spare_memory();
            GRANTS.set(Some((grants, refusals)));
            let result = run();
            let was_refused = GRANTS.take().is_none_or(|it| it.1 < refusals);
            let is_refusal = |it: &Problem| it.kind() == Kind::OutOfMemory;
            assert!(result == expected || (was_refused && result.err().iter().any(is_refusal)));
            if !was_refused {
                assert!(grants > 0);
                break;
            }
        }
    }
}

#[test]
fn listing() {
    let old = Raw::stored(b"\x94", "").with(|it| {
        (it.local.extra, it.comment) = (unicode_path(b"\x94", "ö".as_bytes()), vec![0x94]);
    });
    let flagged = Raw::stored(vec![0x80; 600], "").both(|it| it.flags = UTF8);
    let few = bytes!["stub", commented(&[old.clone(), flagged], b"comment")];
    let many = archive(&vec![Raw::stored("a", ""); 65537]);
    let overlapping = archive(&[old.both(|it| it.compressed_size = 1)]);
    let (front, directory) = halves(&[Raw::stored("a", ""), Raw::stored("b", "")], 0);
    let last = end(2, directory.len(), front.len(), b"");
    let swapped = bytes![front, &directory[47..], &directory[..47], last];
    let respelled = Raw::stored("a/b", "").with(|it| it.local.name = b"a\\b".to_vec());
    for bytes in [few, many, overlapping, swapped, archive(&[respelled])] {
        let file = <Sparse>::of(&bytes);
        refuse_each_allocation(|| {
            let archive = located(&file).map_err(Failure::problem)?;
            archive.entries().try_fold(0, |len, entry| {
                entry.contents()?;
                Ok(len + entry.header.name()?.len() + entry.header.comment()?.len())
            })
        });
        refuse_each_allocation(|| located(&bytes[..]).map(drop).map_err(|it| it.problem));
    }
}

#[test]
fn decompressing() {
    let data = Random(1).text(2000).repeat(100);
    let text = Random(1).text(20_000);
    let shrinking = each_method(&data)
        .into_iter()
        .filter(|it| it.0 != 9)
        .map(|it| (it, &data));
    for ((method, compressed), data) in shrinking.chain(each_method(&text).map(|it| (it, &text))) {
        let (contents, file) = (
            contents(method, &compressed, data),
            <Sparse>::of(&compressed),
        );
        let read_twice = || {
            let (mut reader, mut out) = (Reader::default(), Vec::new());
            let read = reader.read_all(&file, contents, Checksum::Verify, &mut out);
            read.map_err(Failure::problem)?;
            reader.start(contents, Checksum::Verify)?;
            let read = reader.read(&compressed[..], &mut Vec::new(), 10_000);
            read.map_err(|it| it.problem)
        };
        on_any_cpu(|| refuse_each_allocation(read_twice));
    }
}

#[test]
fn decrypting() {
    let (text, limit) = (Random(1).text(20_000), no_limit());
    for (bytes, contents) in each_encrypted(&text) {
        refuse_each_allocation(|| {
            let mut reader = with_password(&limit);
            let read = reader.read_all(&bytes[..], contents, Checksum::Verify, &mut Vec::new());
            read.map_err(|it| it.problem)
        });
    }
}

#[test]
fn decoding_names() {
    let entries: Vec<Raw> = (0x80..0xc0u8).map(|it| Raw::stored([it; 9], "")).collect();
    let (bytes, page) = (archive(&entries), CodePage::with_number(850).unwrap());
    refuse_each_allocation(|| {
        let mut archive = Archive::open(&bytes[..]).map_err(|it| it.problem)?;
        let decoded = archive.decode_names(&|name, out| page.decode(name, out));
        decoded.map_err(|it| it.problem)?;
        (archive.entries()).try_fold(0, |len, entry| Ok(len + entry.header.name()?.len()))
    });
}

#[test]
fn compressing() {
    let text = Random(1).text(20_000);
    refuse_each_allocation(|| {
        let (mut compressor, mut out) = (Compressor::default(), Vec::new());
        compressor.whole(&text, Compression::Deflate(Level::DEFAULT), &mut out)?;
        compressor.whole(&text, Compression::Zstd(3), &mut out)?;
        compressor.part(&text, Level::DEFAULT, false, &mut out)?;
        let mut stream = ZstdStream::new(3, None);
        stream.write(&text, &mut out)?;
        stream.finish(&mut out).map(|()| out)
    });
}

#[test]
fn writing() {
    for (len, modified_precisely) in [
        (100, Some(0)),
        (100, Some(1 << 45)),
        (1000, None),
        (1, None),
    ] {
        let (long, in_front) = ("-".repeat(len), archive64(&[], b""));
        for size in [0, 4 * GIB] {
            refuse_each_allocation(|| {
                let (mut header, mut local, mut descriptor) = (Vec::new(), Vec::new(), Vec::new());
                let (comment, mut directory) = (long.as_bytes(), Directory::default());
                NewEntry {
                    comment,
                    modified_precisely,
                    ..new_entry(&long)
                }
                .write_header(&mut header)?;
                let member = Member {
                    size,
                    sizes: Sizes::InBoth,
                    ..member(&header)
                };
                member.write_local_header(&mut local)?;
                member.write_descriptor(&mut descriptor)?;
                directory.add(&member, size)?;
                (directory.finish(size, &in_front, comment)).map(<[u8]>::len)
            });
        }
    }
}
