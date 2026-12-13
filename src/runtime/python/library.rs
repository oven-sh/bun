//! The files below `/$bunfs`: the standard library, bundled modules, and what else a compiled program embeds.

use core::ffi::c_void;
use core::iter::{from_fn, successors};
use core::mem::MaybeUninit;
use std::borrow::Cow;
use std::sync::{LazyLock, OnceLock};

use bun_ast::python::label_of;
use bun_core::{ZBox, ZStr, strings};
use bun_standalone_graph::Graph;
use bun_sys::{Dir, File, O};
use bun_threading::Guarded;
#[cfg(unix)]
use {bun_ast::python::name_of_site, bun_core::env_var, bun_install::RunCommand};

unsafe extern "C" {
    static bun_python_library: u8;
    static bun_python_library_end: u8;
}

/// Written by `src/codegen/pack-python-library.ts` and `lib/_bun_build.py`.
#[derive(Clone, Copy, Default)]
struct Archive {
    /// Only the names, if there is a path.
    contents: &'static [u8],
    path: Option<&'static ZStr>,
    hash: u64,
    modified: i64,
}

/// Offset and length of the name and of what is stored, and the size of the file.
type Entry = [[u8; 4]; 5];

fn is_program(entry: &Entry) -> bool {
    entry[1][3] & 0x80 != 0
}

/// Of what a plugin makes of the file.
fn holds_place(entry: &Entry) -> bool {
    entry[1][3] & 0x40 != 0
}

fn len_of_name(&[_, [a, b, c, _], ..]: &Entry) -> [u8; 4] {
    [a, b, c, 0]
}

impl Archive {
    fn checked(self) -> Option<Self> {
        let (count, words) = self.contents.as_chunks::<4>().0.split_first()?;
        let entries = (words.as_chunks::<5>().0).get(..u32::from_le_bytes(*count) as usize)?;
        let fits = |offset, len| {
            u64::from(u32::from_le_bytes(offset)) + u64::from(u32::from_le_bytes(len))
                <= self.contents.len() as u64
        };
        let is_part = |it: &[u8]| !matches!(it, b"" | b"..") && !strings::contains_char(it, 0);
        let is_sound = |it: &Entry| {
            fits(it[0], len_of_name(it))
                && (self.path.is_some() || fits(it[2], it[3]))
                && strings::split(self.name(it), b"/").all(is_part)
        };
        entries.iter().all(is_sound).then_some(self)
    }

    fn entries(self) -> &'static [Entry] {
        let words = self.contents.as_chunks::<4>().0;
        &words[1..].as_chunks::<5>().0[..u32::from_le_bytes(words[0]) as usize]
    }

    fn bytes(self, offset: [u8; 4], len: [u8; 4]) -> &'static [u8] {
        &self.contents[u32::from_le_bytes(offset) as usize..][..u32::from_le_bytes(len) as usize]
    }

    fn name(self, entry: &Entry) -> &'static [u8] {
        self.bytes(entry[0], len_of_name(entry))
    }

    fn find(self, name: &[u8]) -> Option<(Self, &'static Entry)> {
        let index = (self.entries()).binary_search_by(|entry| self.name(entry).cmp(name));
        Some((self, &self.entries()[index.ok()?]))
    }

    fn stored(self, &[_, _, offset, len, _]: &Entry) -> Option<Cow<'static, [u8]>> {
        Some(match self.path {
            Some(path) => read(path, u32::from_le_bytes(offset), u32::from_le_bytes(len))?.into(),
            None => self.bytes(offset, len).into(),
        })
    }

    fn read(self, entry: &Entry, out: &mut [MaybeUninit<u8>]) -> Option<()> {
        let stored = self.stored(entry)?;
        if stored.len() != out.len() {
            return bun_zstd::decompress_exact(out, &stored).then_some(());
        }
        out.write_copy_of_slice(&stored);
        Some(())
    }

    /// Other processes may do the same.
    fn extract_file(self, entry: &Entry, site: &Dir) -> Option<()> {
        let (_, name) = strings::split_once(self.name(entry), b"/site-packages/")?;
        let mut contents = Box::new_uninit_slice(u32::from_le_bytes(entry[4]) as usize);
        self.read(entry, &mut contents)?;
        // SAFETY: `read` has filled it.
        let contents = unsafe { contents.assume_init() };
        let directory = bun_paths::dirname(name).unwrap_or(b".");
        let draft = format!("/.{:x}{entry:p}", bun_core::fast_random());
        let draft = ZBox::from_vec([directory, draft.as_bytes()].concat());
        let mode = if is_program(entry) { 0o755 } else { 0o644 };
        let create = || File::openat(site, &draft, O::WRONLY | O::CREAT | O::CLOEXEC, mode).ok();
        let file = create().or_else(|| {
            bun_sys::mkdir_recursive_at_mode(site.fd(), directory, 0o755).ok()?;
            create()
        });
        file?.write_all(&contents).ok()?;
        bun_sys::renameat(site, &draft, site, &ZBox::from_bytes(name)).ok()
    }

    fn extract(self, site: &Dir) -> Option<()> {
        let parts = Guarded::new(self.entries().chunks(32));
        let next = || parts.lock().next();
        let work = || (from_fn(next).flatten()).try_for_each(|it| self.extract_file(it, site));
        let count = (self.entries().len() / 32).min(bun_core::get_thread_count().into());
        std::thread::scope(|scope| {
            let spawn = |_| std::thread::Builder::new().spawn_scoped(scope, work).ok();
            let helpers: Vec<_> = (0..count).filter_map(spawn).collect();
            work().and(helpers.into_iter().try_for_each(|it| it.join().ok()?))
        })
    }

    fn contradicts(self, other: Self) -> bool {
        let counts = |it: &&Entry| !holds_place(it) && !self.name(it).ends_with(b".pyc");
        self.entries().iter().filter(counts).any(|entry| {
            let found = other.find(self.name(entry));
            found.is_some_and(|it| !holds_place(it.1) && other.stored(it.1) != self.stored(entry))
        })
    }

    /// The names of the files below a directory, relative to it.
    fn below(self, directory: &[u8]) -> impl Iterator<Item = &'static [u8]> {
        let prefix = [directory, &b"/"[..directory.len().min(1)]].concat();
        let first = (self.entries()).partition_point(|entry| self.name(entry) < &prefix[..]);
        let rest = self.entries()[first..].iter();
        rest.map_while(move |entry| self.name(entry).strip_prefix(&prefix[..]))
    }
}

fn read(path: &ZStr, offset: u32, len: u32) -> Option<Vec<u8>> {
    let file = File::open(path, O::RDONLY | O::CLOEXEC, 0).ok()?;
    let end = u64::from(offset) + u64::from(len);
    let mut bytes = (end <= file.stat().ok()?.st_size as u64).then(|| vec![0; len as usize])?;
    (file.pread_all(&mut bytes, offset.into()).ok()? == bytes.len()).then_some(bytes)
}

static ARCHIVES: LazyLock<Guarded<Vec<Archive>>> = LazyLock::new(|| {
    let start = &raw const bun_python_library;
    let len = (&raw const bun_python_library_end).addr() - start.addr();
    // SAFETY: library.S puts the archive between the two symbols.
    let contents = unsafe { core::slice::from_raw_parts(start, len) };
    Guarded::new(vec![Archive {
        contents,
        ..Default::default()
    }])
});

static EXECUTABLE: LazyLock<(i64, u64)> = LazyLock::new(|| {
    let path = bun_core::self_exe_path().ok();
    let status = path.and_then(|it| bun_sys::stat(it).ok());
    status.map_or((0, 0), |it| (modified(&it), it.st_ino as u64))
});

fn modified(status: &bun_sys::Stat) -> i64 {
    bun_sys::PosixStat::init(status).mtime().sec
}

pub(super) fn lock() -> impl Sized {
    ARCHIVES.lock()
}

#[unsafe(no_mangle)]
extern "C" fn Bun__Python__versionOfLibrary() -> u64 {
    u64::from_le_bytes(*ARCHIVES.lock()[0].contents.last_chunk().unwrap_or(&[0; 8]))
}

fn name_in_archives(path: &[u8]) -> Option<&[u8]> {
    match path.strip_prefix(b"/$bunfs")? {
        [] => Some(&[]),
        rest => rest.strip_prefix(b"/"),
    }
}

/// What Python calls the root directory of the executable, if that lies in a package.
static ALIAS_OF_ROOT: OnceLock<Vec<u8>> = OnceLock::new();
const ROOT: &[u8] = b"/$bunfs/root";

#[unsafe(no_mangle)]
extern "C" fn Bun__Python__setAliasOfRoot(alias: &bun_core::String) {
    ALIAS_OF_ROOT.get_or_init(|| alias.to_utf8()[1..].to_vec());
}

/// `/_.._/_.._/a/b` stands for nothing, and `/_.._/_.._/a` for `/_.._`.
fn respell_alias(path: &[u8], is_for_python: bool) -> Option<Vec<u8>> {
    let aliases = successors(Some(&ALIAS_OF_ROOT.get()?[..]), |it| bun_paths::dirname(it));
    let aliases = aliases.take_while(|it| !it.ends_with(b"/_.._"));
    let found = aliases.enumerate().map(|(levels, alias)| {
        let plain = &[ROOT, &b"/_.._".repeat(levels)].concat()[..];
        let (from, to) = if is_for_python {
            (plain, alias)
        } else {
            (alias, plain)
        };
        let rest = path.strip_prefix(from)?;
        let fits = matches!(rest, [] | [b'/', ..]) && !rest.starts_with(b"/_.._");
        fits.then(|| [to, rest].concat())
    });
    found.flatten().next()
}

fn respell(path: &[u8], is_for_python: bool) -> Cow<'_, [u8]> {
    let mut steps = [respell_alias, bun_jsc::compiled_program::respell];
    steps.rotate_left(is_for_python.into());
    (steps.iter()).fold(path.into(), |path, step| {
        step(&path, is_for_python).map_or(path, Cow::Owned)
    })
}

#[unsafe(no_mangle)]
extern "C" fn Bun__Python__respell(
    path: &bun_core::String,
    is_for_python: bool,
) -> bun_core::String {
    bun_core::String::clone_utf8(&respell(&path.to_utf8(), is_for_python))
}

/// Empty if the installed packages stay in their archives.
#[unsafe(no_mangle)]
#[cfg(unix)]
extern "C" fn Bun__Python__findSite(name: &bun_core::String) -> bun_core::String {
    let files = Graph::get_ref().map_or(&[][..], |graph| graph.files.values());
    let archives = files.iter().filter(|file| file.is_python_archive());
    let name = match &*name.to_utf8() {
        b"*" => name_of_site(archives.map(|it| it.utf8_contents())).map(String::into_bytes),
        name => (name.len() == 16 && name.iter().all(u8::is_ascii_hexdigit)).then(|| name.to_vec()),
    };
    let below = |parent: Option<&[u8]>, cache: &[u8]| {
        let site = [parent?, cache, b"/@py@/", name.as_ref()?, b"/site-packages"].concat();
        (site.starts_with(b"/") && bun_sys::mkdir_recursive(&site).is_ok()).then_some(site)
    };
    let in_home: &[u8] = match cfg!(target_os = "macos") {
        true => b"/Library/Caches/bun",
        false => b"/.bun/install/cache",
    };
    let site = below(env_var::XDG_CACHE_HOME.get(), b"/bun")
        .or_else(|| below(env_var::HOME.get(), in_home))
        .or_else(|| {
            below(
                name.as_ref().and_then(|_| RunCommand::private_shim_dir()),
                b"",
            )
        });
    bun_core::String::clone_utf8(&site.unwrap_or_default())
}

/// Whether it has taken the place of another archive.
fn mount(path: ZBox, site: &[u8], note: Option<impl Fn(&[u8])>) -> Option<bool> {
    let embedded = Graph::get_ref().and_then(|graph| Some(graph.find(&path)?.utf8_contents()));
    let ((hash, kind), modified) = match embedded {
        Some(contents) => (label_of(contents)?, EXECUTABLE.0),
        None => {
            let status = bun_sys::stat(&path).ok()?;
            let end = u32::try_from(status.st_size).ok()?.checked_sub(9)?;
            (label_of(&read(&path, end, 9)?)?, modified(&status))
        }
    };
    let open = || {
        let names = || {
            let end = u32::from_le_bytes(*read(&path, 0, 16)?.last_chunk()?);
            Some(&*read(&path, 0, end)?.leak())
        };
        Archive {
            contents: embedded.or_else(names)?,
            path: embedded.is_none().then(|| &**Box::leak(Box::new(path))),
            hash,
            modified,
        }
        .checked()
    };
    let mut archives = ARCHIVES.lock();
    if kind == 0 || site.is_empty() {
        let known = archives[1..].iter().position(|it| it.hash == hash);
        let known = known.map(|it| archives.remove(it + 1));
        let is_there = |it: &Archive| it.path.is_none_or(|it| bun_sys::exists(it.as_bytes()));
        let archive = known
            .filter(|it| note.is_none() || is_there(it))
            .or_else(open)?;
        let count = archives.len();
        if let Some(note) = note.filter(|_| kind == 0) {
            (archive.entries().iter()).for_each(|it| note(archive.name(it)));
            archives.retain(|&it| it.path.is_none() || !archive.contradicts(it));
        }
        archives.push(archive);
        return Some(archives.len() <= count);
    }
    let receipt = [site, format!("/../{hash:016x}").as_bytes()].concat();
    if !bun_sys::exists(&receipt) {
        open()?.extract(&Dir::open(site).ok()?)?;
        File::open(&ZBox::from_vec(receipt), O::WRONLY | O::CREAT, 0o644).ok()?;
    }
    Some(false)
}

#[unsafe(no_mangle)]
extern "C" fn Bun__Python__mount(
    path: &bun_core::String,
    site: &bun_core::String,
    replaces: &mut bool,
    context: *mut c_void,
    note: Option<extern "C" fn(*mut c_void, *const u8, usize)>,
) -> bool {
    let note = note.map(|note| move |name: &[u8]| note(context, name.as_ptr(), name.len()));
    let path = Some(path.to_utf8()).filter(|it| !strings::contains_char(it, 0));
    let result = path.and_then(|path| mount(ZBox::from_bytes(&path), &site.to_utf8(), note));
    result.inspect(|it| *replaces |= it).is_some()
}

/// Where the files below `/$bunfs`, as they are now, have real counterparts.
#[unsafe(no_mangle)]
#[cfg(unix)]
extern "C" fn Bun__Python__directoryOfCopies(version: &mut u64) -> *const core::ffi::c_char {
    let (modified, number) = *EXECUTABLE;
    let start = number ^ (modified as u64) << 32;
    *version = (ARCHIVES.lock().iter()).fold(start, |sum, it| sum.wrapping_add(it.hash));
    RunCommand::private_shim_dir().map_or(core::ptr::null(), |it| it.as_ptr().cast())
}

/// The last one counts.
fn find(archives: &[Archive], name: &[u8]) -> Option<(Archive, &'static Entry)> {
    let (library, others) = archives.split_first()?;
    library.find(name).or_else(|| {
        let found = others.iter().filter_map(|archive| archive.find(name));
        found.max_by_key(|it| !holds_place(it.1))
    })
}

const MISSING: i64 = -1;
const DIRECTORY: i64 = -2;

/// The size of the file. `contents` is set if they need not be read, `modified` if it is known.
#[unsafe(no_mangle)]
unsafe extern "C" fn Bun__Python__findFile(
    path: *const u8,
    len: usize,
    contents: &mut *const u8,
    modified: &mut i64,
    is_executable: &mut bool,
) -> i64 {
    // SAFETY: the caller passes a string.
    let path = unsafe { core::slice::from_raw_parts(path, len) };
    let Some(name) = name_in_archives(path) else {
        return MISSING;
    };
    let archives = ARCHIVES.lock();
    let graph = Graph::get_ref();
    if let Some((archive, entry @ &[_, _, offset, stored_len, len])) = find(&archives, name) {
        (*modified, *is_executable) = (archive.modified, is_program(entry));
        if stored_len == len && archive.path.is_none() {
            *contents = archive.bytes(offset, len).as_ptr();
        }
        return u32::from_le_bytes(len).into();
    }
    let path = &respell(path, false)[..];
    if let Some(asset) = graph.and_then(|graph| graph.find_ref(path)) {
        let asset = asset.utf8_contents();
        let programs = [
            &b"#!"[..],
            b"\x7fELF",
            b"\xcf\xfa\xed\xfe",
            b"\xca\xfe\xba\xbe",
        ];
        *is_executable = programs.iter().any(|start| asset.starts_with(start));
        (*contents, *modified) = (asset.as_ptr(), EXECUTABLE.0);
        return asset.len() as i64;
    }
    let is_directory = (archives.iter()).any(|archive| archive.below(name).next().is_some())
        || graph.is_some_and(|graph| graph.find_dir(path));
    if is_directory { DIRECTORY } else { MISSING }
}

#[unsafe(no_mangle)]
unsafe extern "C" fn Bun__Python__readFile(
    path: *const u8,
    len: usize,
    out: *mut MaybeUninit<u8>,
    size: usize,
) -> bool {
    // SAFETY: the caller passes a string.
    let name = name_in_archives(unsafe { core::slice::from_raw_parts(path, len) });
    let found = name.and_then(|name| find(&ARCHIVES.lock(), name));
    // SAFETY: the caller passes a buffer.
    let out = unsafe { core::slice::from_raw_parts_mut(out, size) };
    (found.and_then(|(archive, entry)| archive.read(entry, out))).is_some()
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
    let assets = Graph::get_ref().and_then(|graph| graph.readdir(&respell(path, false), false));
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
