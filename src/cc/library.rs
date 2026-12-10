//! From the name of a library to its file.
use crate::asm::is_assembly;
use crate::link::{Link, hash};
use crate::object::{FileKind, kind_of};
use crate::target::{Arch, System};
use crate::util::lossy;
use bun_sort::SharedSort;

/// The process has them, and may have replaced some of their functions.
const PARTS_OF_C_LIBRARY: [&[u8]; 4] = [b"c", b"dl", b"m", b"pthread"];
const C_LIBRARIES_OF_MICROSOFT: [&[u8]; 10] = [
    b"libcmt",
    b"libcpmt",
    b"libucrt",
    b"libvcruntime",
    b"msvcprt",
    b"msvcrt",
    b"oldnames",
    b"ucrt",
    b"vcruntime",
    b"legacy_stdio_definitions",
];

#[derive(Default)]
pub(crate) struct Search {
    pub(crate) first: Vec<Vec<u8>>,
    pub(crate) of_frameworks: Vec<Vec<u8>>,
    pub(crate) of_system: Vec<Vec<u8>>,
    pub(crate) prefers_archives: bool,
    known: Vec<(Vec<u8>, bool)>,
}

pub(crate) fn is_part_of_c_library(name: &[u8]) -> bool {
    PARTS_OF_C_LIBRARY.contains(&name)
}

fn without_extension<'a>(name: &'a [u8], extension: &[u8]) -> Option<&'a [u8]> {
    let (stem, end) = name.split_at_checked(name.len().checked_sub(extension.len())?)?;
    end.eq_ignore_ascii_case(extension).then_some(stem)
}

struct Names {
    shared: Vec<u8>,
    archives: Vec<Vec<u8>>,
}

/// None if it can only be shared.
fn names_of_files(name: &[u8], system: System) -> Option<Names> {
    let with = |start: &[u8], name: &[u8], end: &[u8]| [start, name, end].concat();
    if system == System::Windows && !is_assembly(name) {
        let stem = without_extension(name, b".lib").unwrap_or(name);
        return without_extension(name, b".dll").is_none().then(|| Names {
            shared: with(b"", stem, b".dll"),
            archives: vec![with(b"", stem, b".lib"), with(b"lib", stem, b".a")],
        });
    }
    let file = name.strip_prefix(b":").unwrap_or(name);
    if file.ends_with(b".a") || file.ends_with(b".o") || is_assembly(file) {
        let (shared, archives) = (b"\n".to_vec(), vec![file.to_vec()]);
        return Some(Names { shared, archives });
    }
    let extension: &[u8] = match system {
        System::MacOs => b".dylib",
        _ => b".so",
    };
    (!name.ends_with(b".framework")).then(|| Names {
        shared: with(b"lib", name, extension),
        archives: vec![with(b"lib", name, b".a")],
    })
}

pub(crate) fn inside(directory: &[u8], file: &[u8]) -> Vec<u8> {
    match directory.is_empty() || crate::pp::is_absolute(file) {
        true => file.to_vec(),
        false => [directory, b"/", file].concat(),
    }
}

impl Link {
    fn exists(&self, path: &[u8]) -> bool {
        self.host.is_same_file(path, path)
    }

    fn find<D: AsRef<[u8]>>(&self, files: &[Vec<u8>], directories: &[D]) -> Option<Vec<u8>> {
        let mut paths = (directories.iter())
            .flat_map(|directory| files.iter().map(|file| inside(directory.as_ref(), file)));
        paths.find(|it| self.exists(it))
    }

    /// Text comes back.
    pub(crate) fn add_file(&mut self, path: &[u8], bytes: Vec<u8>) -> Result<(), Vec<u8>> {
        let kind = kind_of(&bytes);
        if matches!(kind, FileKind::Object | FileKind::Archive) {
            self.objects.files.push((path.to_vec(), hash(&bytes)));
        }
        match kind {
            FileKind::Object => {
                let units_ahead = self.objects.units_ahead;
                (self.objects.given).push(([path.to_vec(), bytes], units_ahead));
            }
            FileKind::Archive => self.add_archive(path, bytes),
            FileKind::SharedLibrary => {
                let has_slash = bun_highway::index_of_char(path, b'/').is_some();
                let start: &[u8] = if has_slash || cfg!(windows) {
                    b""
                } else {
                    b"./"
                };
                if !self.link_with_shared(&[start, path].concat(), &[b""]) {
                    let path = lossy(path);
                    self.fail(format!("could not load the library \"{path}\""));
                }
            }
            FileKind::Text => return Err(bytes),
        }
        Ok(())
    }

    fn add_file_at(&mut self, path: &[u8]) -> bool {
        if is_assembly(path) {
            self.objects.to_assemble.push(path.to_vec());
            return true;
        }
        let bytes = self.read_file(path);
        bytes.is_some_and(|bytes| self.add_file(path, bytes).is_ok())
    }

    /// False if there is none. It may not be needed.
    pub(crate) fn link_with(&mut self, library: &[u8], beside: Option<&[u8]>) -> bool {
        if let Some(known) = self.search.known.iter().find(|it| it.0 == library) {
            return known.1;
        }
        let search = core::mem::take(&mut self.search);
        let is_found = self.look_for(library, beside, &search);
        self.search = search;
        self.search.known.push((library.to_vec(), is_found));
        is_found
    }

    fn look_for(&mut self, library: &[u8], beside: Option<&[u8]>, search: &Search) -> bool {
        if is_part_of_c_library(library) {
            return true;
        }
        let first = match library.ends_with(b".framework") {
            true => &search.of_frameworks,
            false => &search.first,
        };
        let first: Vec<&[u8]> = first.iter().map(|it| &it[..]).chain(beside).collect();
        let Some(Names { shared, archives }) = names_of_files(library, self.target.system) else {
            return self.link_with_shared(library, &first);
        };
        for directory in &first {
            if !search.prefers_archives && self.exists(&inside(directory, &shared)) {
                return self.link_with_shared(library, &first);
            }
            if let Some(path) = self.find(&archives, &[directory]) {
                return self.add_file_at(&path);
            }
        }
        let Some(of_system) = self.find(&archives, &search.of_system) else {
            let is_only_an_archive =
                matches!(library, b"backtrace" | b"gcc" | b"gcc_eh" | b"supc++");
            return match is_only_an_archive.then(|| self.file_of_gcc(&archives[0])) {
                Some(Some(path)) => self.add_file_at(&path),
                _ => self.link_with_shared(library, &first),
            };
        };
        if self.target.follows_microsoft() {
            // As a rule it does no more than name the library of the same name.
            if self.runs_here() {
                self.host.link_with(library, &first);
            }
            self.add_archive_as_last_resort(of_system);
            return true;
        }
        if !search.prefers_archives && self.find(&[shared], &search.of_system).is_some() {
            return self.link_with_shared(library, &first);
        }
        self.add_file_at(&of_system)
    }

    /// With their paths.
    fn names_in(&self, directory: &[u8]) -> impl Iterator<Item = [Vec<u8>; 2]> {
        let names = self.host.names_in(directory).into_iter();
        names.map(move |it| [inside(directory, &it), it])
    }

    pub(crate) fn file_of_gcc(&self, file: &[u8]) -> Option<Vec<u8>> {
        if !self.target.is_linux() {
            return None;
        }
        let arch: &[u8] = match self.target.arch {
            Arch::X64 => b"x86_64-",
            Arch::Arm64 => b"aarch64-",
        };
        let is_for_target = |name: &[u8]| {
            name.starts_with(arch)
                && bun_highway::memmem(name, b"-linux").is_some()
                && name.ends_with(b"musl") == (self.target.system == System::LinuxMusl)
        };
        let mut found = Vec::new();
        for root in [
            &b"/usr/lib/gcc"[..],
            b"/usr/lib64/gcc",
            b"/usr/lib/gcc-cross",
        ] {
            for [path, _] in self.names_in(root).filter(|it| is_for_target(&it[1])) {
                found.extend(self.names_in(&path));
            }
        }
        self.in_latest(found, file)
    }

    fn directory_of_visual_studio(&self) -> Option<Vec<u8>> {
        let mut found = Vec::new();
        for root in [&b"C:/Program Files"[..], b"C:/Program Files (x86)"] {
            for [year, _] in self.names_in(&inside(root, b"Microsoft Visual Studio")) {
                for [edition, _] in self.names_in(&year) {
                    found.extend(self.names_in(&inside(&edition, b"VC/Tools/MSVC")));
                }
            }
        }
        match self.target.arch {
            Arch::X64 => self.in_latest(found, b"lib/x64"),
            Arch::Arm64 => self.in_latest(found, b"lib/arm64"),
        }
    }

    /// Among directories that are named for versions.
    fn in_latest(&self, mut all: Vec<[Vec<u8>; 2]>, file: &[u8]) -> Option<Vec<u8>> {
        all.shared_sort_by_cached_key(|[_, version]| {
            let runs = version.chunk_by(|a, b| a.is_ascii_digit() == b.is_ascii_digit());
            runs.flat_map(|it| lossy(it).parse::<u32>())
                .collect::<Vec<_>>()
        });
        let mut paths = all.iter().rev().map(|[path, _]| inside(path, file));
        paths.find(|it| self.exists(it))
    }

    /// False if the host has nothing more to offer for it.
    pub(crate) fn link_with_library_of_compiler(&mut self) -> bool {
        match self.target.system {
            System::MacOs => false,
            System::Windows => {
                let mut directories = self.search.of_system.clone();
                directories.extend(self.directory_of_visual_studio());
                for name in [&b"msvcrt.lib"[..], b"vcruntime.lib", b"msvcprt.lib"] {
                    if let Some(path) = self.find(&[name.to_vec()], &directories) {
                        self.add_archive_as_last_resort(path);
                    }
                }
                false
            }
            System::LinuxGnu | System::LinuxMusl => {
                if let Some(path) = self.file_of_gcc(b"libgcc.a") {
                    self.add_archive_as_last_resort(path);
                }
                self.link_with_shared(b":libgcc_s.so.1", &[]);
                true
            }
        }
    }

    pub(crate) fn link_with_what_objects_name(&mut self) {
        for [name, beside] in core::mem::take(&mut self.objects.libraries) {
            let stem = without_extension(&name, b".lib").unwrap_or(&name);
            let mut provided = C_LIBRARIES_OF_MICROSOFT.iter();
            if !provided.any(|it| it.eq_ignore_ascii_case(stem)) {
                self.link_with(&name, Some(&beside));
            }
        }
    }
}
