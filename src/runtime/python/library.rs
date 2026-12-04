//! The files below `/$bunfs`: the standard library, bundled modules, and what else a compiled program embeds.

use core::ffi::c_void;
use core::mem::MaybeUninit;
use std::sync::LazyLock;

use bun_core::strings;
use bun_standalone_graph::Graph;
use bun_threading::Guarded;

unsafe extern "C" {
    static bun_python_library: u8;
    static bun_python_library_end: u8;
}

/// Written by `src/codegen/pack-python-library.ts` and `lib/_bun_build.py`.
#[derive(Clone, Copy)]
struct Archive(&'static [u8]);

type Entry = [[u8; 4]; 5];

impl Archive {
    fn checked(contents: &'static [u8]) -> Option<Self> {
        let (count, words) = contents.as_chunks::<4>().0.split_first()?;
        let entries = (words.as_chunks::<5>().0).get(..u32::from_le_bytes(*count) as usize)?;
        let fits = |offset, len| {
            u64::from(u32::from_le_bytes(offset)) + u64::from(u32::from_le_bytes(len))
                <= contents.len() as u64
        };
        (entries.iter())
            .all(|it| fits(it[0], it[1]) && fits(it[2], it[3]))
            .then_some(Self(contents))
    }

    fn entries(self) -> &'static [Entry] {
        let words = self.0.as_chunks::<4>().0;
        &words[1..].as_chunks::<5>().0[..u32::from_le_bytes(words[0]) as usize]
    }

    fn bytes(self, offset: [u8; 4], len: [u8; 4]) -> &'static [u8] {
        &self.0[u32::from_le_bytes(offset) as usize..][..u32::from_le_bytes(len) as usize]
    }

    fn name(self, entry: &Entry) -> &'static [u8] {
        self.bytes(entry[0], entry[1])
    }

    /// What is stored, and the size of the file.
    fn find(self, name: &[u8]) -> Option<(&'static [u8], usize)> {
        let index = (self.entries()).binary_search_by(|entry| self.name(entry).cmp(name));
        let [_, _, offset, stored_len, len] = self.entries()[index.ok()?];
        let len = u32::from_le_bytes(len) as usize;
        Some((self.bytes(offset, stored_len), len))
    }

    /// The names of the files below a directory, relative to it.
    fn below(self, directory: &[u8]) -> impl Iterator<Item = &'static [u8]> {
        let prefix = [directory, &b"/"[..directory.len().min(1)]].concat();
        let first = (self.entries()).partition_point(|entry| self.name(entry) < &prefix[..]);
        let rest = self.entries()[first..].iter();
        rest.map_while(move |entry| self.name(entry).strip_prefix(&prefix[..]))
    }
}

static ARCHIVES: LazyLock<Guarded<Vec<Archive>>> = LazyLock::new(|| {
    let start = &raw const bun_python_library;
    let len = (&raw const bun_python_library_end).addr() - start.addr();
    // SAFETY: library.S puts the archive between the two symbols.
    let mut archives = vec![Archive(unsafe { core::slice::from_raw_parts(start, len) })];
    let embedded = Graph::get_ref().into_iter();
    let embedded = embedded.flat_map(|graph| graph.files.values());
    let embedded = embedded.filter(|file| file.name.ends_with(b".pya"));
    archives.extend(embedded.filter_map(|file| Archive::checked(file.utf8_contents())));
    Guarded::new(archives)
});

#[unsafe(no_mangle)]
extern "C" fn Bun__Python__versionOfLibrary() -> u64 {
    u64::from_le_bytes(*ARCHIVES.lock()[0].0.last_chunk().unwrap_or(&[0; 8]))
}

fn name_in_archives(path: &[u8]) -> Option<&[u8]> {
    match path.strip_prefix(b"/$bunfs")? {
        [] => Some(&[]),
        rest => rest.strip_prefix(b"/"),
    }
}

/// For an archive that lies beside a bundle.
#[unsafe(no_mangle)]
extern "C" fn Bun__Python__mount(path: &bun_core::String) -> bool {
    let contents = bun_sys::File::read_from(bun_sys::Fd::cwd(), &path.to_utf8());
    contents.is_ok_and(|contents| {
        let mut archives = ARCHIVES.lock();
        archives.iter().any(|it| it.0 == contents)
            || (Archive::checked(contents.leak()).map(|it| archives.push(it))).is_some()
    })
}

const MISSING: i64 = -1;
const DIRECTORY: i64 = -2;

/// The size of the file. `contents` is set if they need not be read.
#[unsafe(no_mangle)]
unsafe extern "C" fn Bun__Python__findFile(
    path: *const u8,
    len: usize,
    contents: &mut *const u8,
) -> i64 {
    // SAFETY: the caller passes a string.
    let path = unsafe { core::slice::from_raw_parts(path, len) };
    let Some(name) = name_in_archives(path) else {
        return MISSING;
    };
    let archives = ARCHIVES.lock();
    let graph = Graph::get_ref();
    let asset = || Some(graph?.find_ref(path)?.utf8_contents());
    let found = (archives.iter().find_map(|archive| archive.find(name)))
        .or_else(|| asset().map(|contents| (contents, contents.len())));
    if let Some((stored, len)) = found {
        if stored.len() == len {
            *contents = stored.as_ptr();
        }
        return len as i64;
    }
    let is_directory = (archives.iter()).any(|archive| archive.below(name).next().is_some())
        || graph.is_some_and(|graph| graph.find_dir(path));
    if is_directory { DIRECTORY } else { MISSING }
}

#[unsafe(no_mangle)]
unsafe extern "C" fn Bun__Python__readFile(path: *const u8, len: usize, out: *mut u8) -> bool {
    // SAFETY: the caller passes a string.
    let name = name_in_archives(unsafe { core::slice::from_raw_parts(path, len) });
    let found = (ARCHIVES.lock().iter()).find_map(|archive| archive.find(name?));
    found.is_some_and(|(stored, len)| {
        // SAFETY: `out` has the size that `Bun__Python__findFile` returned.
        let out = unsafe { core::slice::from_raw_parts_mut(out.cast::<MaybeUninit<u8>>(), len) };
        bun_zstd::decompress_exact(out, stored)
    })
}

#[unsafe(no_mangle)]
unsafe extern "C" fn Bun__Python__listDirectory(
    path: *const u8,
    len: usize,
    context: *mut c_void,
    visit: extern "C" fn(*mut c_void, *const u8, usize, bool),
) {
    // SAFETY: the caller passes a string.
    let path = unsafe { core::slice::from_raw_parts(path, len) };
    let assets = Graph::get_ref().and_then(|graph| graph.readdir(path, false));
    let assets = assets.unwrap_or_default();
    let mut listed: Vec<_> = assets.iter().map(|it| (&*it.0, it.1)).collect();
    for archive in ARCHIVES.lock().iter() {
        for name in archive.below(name_in_archives(path).unwrap_or_default()) {
            let end = strings::index_of_char_usize(name, b'/');
            listed.push((&name[..end.unwrap_or(name.len())], end.is_some()));
        }
    }
    listed.dedup();
    listed.sort_unstable();
    listed.dedup();
    for (name, is_directory) in listed {
        visit(context, name.as_ptr(), name.len(), is_directory);
    }
}
