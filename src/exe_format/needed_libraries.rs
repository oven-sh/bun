//! The shared libraries that an ELF or a Mach-O image needs, and where its loader searches for them.

use bun_core::{Environment, LosslessFrom, slice_to_nul, strings};

const MOST_ENTRIES: usize = 256;
const LONGEST_PATH: usize = 4096;

#[derive(Default, Debug, PartialEq, Eq)]
pub struct NeededLibraries {
    /// As the image writes them: `libvips.so.42`, `@rpath/libvips.42.dylib`.
    pub names: Vec<Vec<u8>>,
    /// ELF's `DT_RPATH` and `DT_RUNPATH`, Mach-O's `LC_RPATH`. As the image writes them.
    pub search_paths: Vec<Vec<u8>>,
}

impl NeededLibraries {
    /// `None` for what no linker writes: a damaged image can have so much of it that looking for the libraries takes forever.
    fn within_limits(self) -> Option<Self> {
        let is_path = |it: &Vec<u8>| it.len() <= LONGEST_PATH;
        let has_few_paths = |it: &Vec<Vec<u8>>| it.len() <= MOST_ENTRIES && it.iter().all(is_path);
        (has_few_paths(&self.names) && has_few_paths(&self.search_paths)).then_some(self)
    }

    /// Whether the image is made for the C library that Bun isn't linked with, musl or glibc. A package can have both installed. Alpine's compilers name musl `libc.musl-x86_64.so.1`, others `libc.so`, which is also the name of Android's own library.
    pub fn is_for_other_libc(&self) -> bool {
        let is_of_other = |name: &Vec<u8>| match Environment::IS_MUSL {
            true => name == b"libc.so.6",
            false => {
                name.starts_with(b"libc.musl-") || (cfg!(target_os = "linux") && name == b"libc.so")
            }
        };
        self.names.iter().any(is_of_other)
    }

    /// The search paths of an image in `folder`, and then those of the images that need it.
    pub fn search_paths_from(&self, folder: &[u8], inherited: &[Vec<u8>]) -> Vec<Vec<u8>> {
        let own = self.search_paths.iter();
        let own = own.filter_map(|path| expand_path(path, folder));
        let mut search_paths: Vec<Vec<u8>> = Vec::new();
        for path in own.chain(inherited.iter().cloned()) {
            if search_paths.len() < MOST_ENTRIES && !search_paths.contains(&path) {
                search_paths.push(path);
            }
        }
        search_paths
    }
}

/// `path` as a loader reads it in an image that lies in `folder`. `None` if it depends on the program that loads the image.
fn expand_path(path: &[u8], folder: &[u8]) -> Option<Vec<u8>> {
    let origins = [&b"$ORIGIN"[..], b"${ORIGIN}", b"@loader_path"];
    let below = origins.iter().find_map(|origin| path.strip_prefix(*origin));
    match below {
        Some(below) => Some([folder, below].concat()),
        None => path.starts_with(b"/").then(|| path.to_vec()),
    }
}

/// Whether the library `name` is named without a path. A loader takes one that it has loaded by the same name.
pub fn is_named_without_path(name: &[u8]) -> bool {
    !strings::contains_char(name, b'/')
}

/// Where a loader looks for the library `name` of an image in `folder`. A name without a path is also looked for in the folders of the operating system, which aren't listed.
pub fn list_places_of_library(
    name: &[u8],
    folder: &[u8],
    search_paths: &[Vec<u8>],
) -> Vec<Vec<u8>> {
    let searched = match name.strip_prefix(b"@rpath/") {
        Some(name) => Some(name),
        None => is_named_without_path(name).then_some(name),
    };
    match searched {
        Some(name) => (search_paths.iter())
            .map(|search_path| [search_path, &b"/"[..], name].concat())
            .collect(),
        None => Vec::from_iter(expand_path(name, folder)),
    }
}

pub fn is_library_of_system(path: &[u8]) -> bool {
    let folders = [
        &b"/lib/"[..],
        b"/lib64/",
        b"/usr/lib/",
        b"/usr/lib64/",
        b"/System/",
    ];
    folders.iter().any(|folder| path.starts_with(folder))
}

/// `None` for another format, for a processor that isn't 64-bit and little-endian, and for a damaged image.
pub fn read_needed_libraries(image: &[u8]) -> Option<NeededLibraries> {
    match image.get(..4)? {
        b"\x7fELF" => read_elf(image),
        b"\xcf\xfa\xed\xfe" => read_macho(image),
        b"\xca\xfe\xba\xbe" => read_macho(find_image_of_host(image)?),
        _ => None,
    }
}

fn bytes_at<const N: usize>(image: &[u8], at: u64) -> Option<[u8; N]> {
    let at = usize::try_from(at).ok()?;
    image.get(at..at.checked_add(N)?)?.try_into().ok()
}

fn u32_at(image: &[u8], at: u64) -> Option<u32> {
    bytes_at(image, at).map(u32::from_le_bytes)
}

fn u64_at(image: &[u8], at: u64) -> Option<u64> {
    bytes_at(image, at).map(u64::from_le_bytes)
}

fn text_at(image: &[u8], at: u64) -> Option<&[u8]> {
    image.get(usize::try_from(at).ok()?..).map(slice_to_nul)
}

fn read_elf(image: &[u8]) -> Option<NeededLibraries> {
    const PROGRAM_HEADER_SIZE: u64 = 56;
    const DYNAMIC_ENTRY_SIZE: u64 = 16;
    const PT_LOAD: u32 = 1;
    const PT_DYNAMIC: u32 = 2;
    const DT_NULL: u64 = 0;
    const DT_NEEDED: u64 = 1;
    const DT_STRTAB: u64 = 5;
    const DT_RPATH: u64 = 15;
    const DT_RUNPATH: u64 = 29;

    let header_size = bytes_at(image, 54).map(u16::from_le_bytes)?;
    if image.get(4..6)? != [2, 1] || u64::from(header_size) != PROGRAM_HEADER_SIZE {
        return None;
    }
    let headers = u64_at(image, 32)?;
    let header_count = u16::from_le_bytes(bytes_at(image, 56)?);
    let mut loaded: Vec<(u64, u64, u64)> = Vec::new();
    let mut dynamic = None;
    for index in 0..u64::from(header_count) {
        let header = headers.checked_add(index * PROGRAM_HEADER_SIZE)?;
        let offset = u64_at(image, header.checked_add(8)?)?;
        let address = u64_at(image, header.checked_add(16)?)?;
        let size = u64_at(image, header.checked_add(32)?)?;
        match u32_at(image, header)? {
            PT_LOAD => loaded.push((address, size, offset)),
            PT_DYNAMIC => dynamic = Some((offset, size)),
            _ => {}
        }
    }
    let Some((dynamic, dynamic_size)) = dynamic else {
        return Some(NeededLibraries::default());
    };
    let (mut names, mut search_paths, mut strings) = (Vec::new(), Vec::new(), None);
    for index in 0..dynamic_size / DYNAMIC_ENTRY_SIZE {
        let entry = dynamic.checked_add(index * DYNAMIC_ENTRY_SIZE)?;
        let value = u64_at(image, entry.checked_add(8)?)?;
        match u64_at(image, entry)? {
            DT_NULL => break,
            DT_NEEDED => names.push(value),
            DT_STRTAB => strings = Some(value),
            DT_RPATH | DT_RUNPATH => search_paths.push(value),
            _ => {}
        }
        if names.len().max(search_paths.len()) > MOST_ENTRIES {
            return None;
        }
    }
    let strings = strings?;
    let (address, _, offset) =
        (loaded.iter()).find(|it| strings >= it.0 && strings - it.0 < it.1)?;
    let strings = offset.checked_add(strings - address)?;
    // Entries can share a text, so that all of them together are longer than the image.
    let mut left = image.len();
    let mut read = |offsets: Vec<u64>| -> Option<Vec<&[u8]>> {
        let texts = offsets.into_iter().map(|at| {
            let text = text_at(image, strings.checked_add(at)?)?;
            left = left.checked_sub(text.len())?;
            Some(text)
        });
        texts.collect()
    };
    let (names, search_paths) = (read(names)?, read(search_paths)?);
    let search_paths = search_paths.into_iter();
    let search_paths = search_paths.flat_map(|paths| strings::split(paths, b":"));
    let search_paths = search_paths.filter(|path| !path.is_empty());
    let search_paths = search_paths.take(MOST_ENTRIES + 1);
    NeededLibraries {
        names: names.into_iter().map(<[u8]>::to_vec).collect(),
        search_paths: search_paths.map(<[u8]>::to_vec).collect(),
    }
    .within_limits()
}

fn read_macho(image: &[u8]) -> Option<NeededLibraries> {
    const HEADER_SIZE: u64 = 32;
    const LC_LOAD_DYLIB: u32 = 0xc;
    const LC_LOAD_WEAK_DYLIB: u32 = 0x8000_0018;
    const LC_REEXPORT_DYLIB: u32 = 0x8000_001f;
    const LC_LAZY_LOAD_DYLIB: u32 = 0x20;
    const LC_LOAD_UPWARD_DYLIB: u32 = 0x8000_0023;
    const LC_RPATH: u32 = 0x8000_001c;

    if !image.starts_with(b"\xcf\xfa\xed\xfe") {
        return None;
    }
    let mut libraries = NeededLibraries::default();
    let mut command = HEADER_SIZE;
    for _ in 0..u32_at(image, 16)? {
        let size = u32_at(image, command.checked_add(4)?)?;
        let list = match u32_at(image, command)? {
            LC_LOAD_DYLIB | LC_LOAD_WEAK_DYLIB | LC_REEXPORT_DYLIB | LC_LAZY_LOAD_DYLIB
            | LC_LOAD_UPWARD_DYLIB => Some(&mut libraries.names),
            LC_RPATH => Some(&mut libraries.search_paths),
            _ => None,
        };
        if let Some(list) = list {
            let start = usize::try_from(command).ok()?;
            let body = image.get(start..start.checked_add(usize::lossless_from(size))?)?;
            list.push(text_at(body, u64::from(u32_at(body, 8)?))?.to_vec());
        }
        if size < 8 {
            return None;
        }
        command = command.checked_add(u64::from(size))?;
    }
    libraries.within_limits()
}

/// The part of a universal image that this machine loads.
fn find_image_of_host(image: &[u8]) -> Option<&[u8]> {
    const PART_SIZE: u64 = 20;
    const PROCESSOR: u32 = match cfg!(target_arch = "aarch64") {
        true => 0x0100_000c,
        false => 0x0100_0007,
    };
    let number_at = |at: u64| bytes_at(image, at).map(u32::from_be_bytes);
    for index in 0..u64::from(number_at(4)?) {
        let part = 8 + index * PART_SIZE;
        if number_at(part)? == PROCESSOR {
            let start = usize::lossless_from(number_at(part + 8)?);
            let size = usize::lossless_from(number_at(part + 12)?);
            return image.get(start..start.checked_add(size)?);
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    fn texts(list: &[Vec<u8>]) -> Vec<String> {
        let text = |it: &Vec<u8>| String::from_utf8(it.clone()).unwrap();
        list.iter().map(text).collect()
    }

    /// An image with the program headers, the dynamic section and its strings, loaded at 0x1000.
    fn elf(names: &[&str], search_path: Option<&str>) -> Vec<u8> {
        let (mut strings, mut entries) = (vec![0u8], Vec::new());
        let mut add = |tag: u64, text: &str| {
            entries.push([tag, strings.len() as u64]);
            strings.extend_from_slice(text.as_bytes());
            strings.push(0);
        };
        names.iter().for_each(|name| add(1, name));
        search_path.into_iter().for_each(|path| add(29, path));
        let dynamic = 64 + 2 * 56;
        let start_of_strings = dynamic + (entries.len() as u64 + 2) * 16;
        entries.extend([[5, 0x1000 + start_of_strings], [0, 0]]);
        let size = start_of_strings + strings.len() as u64;
        let mut image = b"\x7fELF\x02\x01".to_vec();
        image.resize(64, 0);
        image[32..40].copy_from_slice(&64u64.to_le_bytes());
        image[54..56].copy_from_slice(&56u16.to_le_bytes());
        image[56..58].copy_from_slice(&2u16.to_le_bytes());
        for (kind, offset, size) in [(1u32, 0, size), (2, dynamic, entries.len() as u64 * 16)] {
            image.extend([kind, 0].iter().flat_map(|it| it.to_le_bytes()));
            let fields = [offset, 0x1000 + offset, 0, size, size, 8];
            image.extend(fields.iter().flat_map(|it| it.to_le_bytes()));
        }
        image.extend(entries.iter().flatten().flat_map(|it| it.to_le_bytes()));
        image.extend(strings);
        image
    }

    fn macho(commands: &[(u32, &str)]) -> Vec<u8> {
        let mut image = b"\xcf\xfa\xed\xfe".to_vec();
        image.resize(32, 0);
        image[16..20].copy_from_slice(&(commands.len() as u32).to_le_bytes());
        for &(command, text) in commands {
            let size = (24 + text.len() as u32 + 1).next_multiple_of(8);
            let start = image.len();
            image.extend([command, size, 24].iter().flat_map(|it| it.to_le_bytes()));
            image.resize(start + 24, 0);
            image.extend_from_slice(text.as_bytes());
            image.resize(start + size as usize, 0);
        }
        image
    }

    #[test]
    fn reads_the_names_and_search_paths_of_elf() {
        let image = elf(
            &["liba.so.1", "libc.so.6"],
            Some("$ORIGIN/../lib::/opt/lib"),
        );
        let found = read_needed_libraries(&image).unwrap();
        assert_eq!(texts(&found.names), ["liba.so.1", "libc.so.6"]);
        assert_eq!(texts(&found.search_paths), ["$ORIGIN/../lib", "/opt/lib"]);
    }

    #[test]
    fn knows_an_addon_for_the_other_libc() {
        let is_for_other = |names: &[&str]| {
            let image = elf(names, None);
            read_needed_libraries(&image).unwrap().is_for_other_libc()
        };
        let of_glibc = is_for_other(&["libgcc_s.so.1", "libc.so.6"]);
        let of_alpine = is_for_other(&["libgcc_s.so.1", "libc.musl-x86_64.so.1"]);
        let of_musl = is_for_other(&["libgcc_s.so.1", "libc.so"]);
        assert_eq!(of_glibc, Environment::IS_MUSL);
        assert_eq!(of_alpine, !Environment::IS_MUSL);
        assert_eq!(of_musl, cfg!(target_os = "linux") && !Environment::IS_MUSL);
        assert!(!is_for_other(&["libcrypto.so", "libc.so.7"]));
        assert!(!is_for_other(&[]));
    }

    #[test]
    fn reads_the_names_and_search_paths_of_macho() {
        let commands = [
            (0xc, "@rpath/liba.1.dylib"),
            (0x1b, "not a library"),
            (0x8000_0018, "/usr/lib/libb.dylib"),
            (0x8000_001c, "@loader_path/../lib"),
        ];
        let mut image = macho(&commands);
        let found = read_needed_libraries(&image).unwrap();
        assert_eq!(
            texts(&found.names),
            ["@rpath/liba.1.dylib", "/usr/lib/libb.dylib"]
        );
        assert_eq!(texts(&found.search_paths), ["@loader_path/../lib"]);

        let processor: u32 = match cfg!(target_arch = "aarch64") {
            true => 0x0100_000c,
            false => 0x0100_0007,
        };
        let mut universal = b"\xca\xfe\xba\xbe".to_vec();
        let part = [2, 7, 3, 0, 0, 0, processor, 3, 48, image.len() as u32, 0];
        universal.extend(part.iter().flat_map(|it| it.to_be_bytes()));
        universal.append(&mut image);
        assert_eq!(read_needed_libraries(&universal), Some(found));
    }

    #[test]
    fn looks_for_a_library_where_a_loader_does() {
        let needed = NeededLibraries {
            names: Vec::new(),
            search_paths: [
                "$ORIGIN/../lib",
                "@loader_path",
                "/opt/lib",
                "@executable_path",
                "lib",
            ]
            .map(|it| it.as_bytes().to_vec())
            .to_vec(),
        };
        let searched = needed.search_paths_from(
            b"/app/addon",
            &["/opt/lib", "/inherited"].map(|it| it.as_bytes().to_vec()),
        );
        let expected = ["/app/addon/../lib", "/app/addon", "/opt/lib", "/inherited"];
        assert_eq!(texts(&searched), expected);

        let places = |name: &str| {
            texts(&list_places_of_library(
                name.as_bytes(),
                b"/app/addon",
                &searched,
            ))
        };
        let found = expected.map(|it| format!("{it}/liba.so.1"));
        assert_eq!(places("liba.so.1"), found);
        assert_eq!(places("@rpath/liba.so.1"), found);
        assert_eq!(places("@loader_path/liba.so.1"), ["/app/addon/liba.so.1"]);
        assert_eq!(places("/opt/liba.so.1"), ["/opt/liba.so.1"]);
        assert!(places("@executable_path/liba.so.1").is_empty());
    }

    #[test]
    fn refuses_an_image_with_more_text_than_a_linker_writes() {
        let path = "a".repeat(LONGEST_PATH);
        let mut image = elf(&vec![path.as_str(); 100], None);
        assert_eq!(read_needed_libraries(&image).unwrap().names.len(), 100);
        // All of them now have the first text, and the image ends behind it.
        for index in 0..100 {
            let value = 64 + 2 * 56 + index * 16 + 8;
            image[value..value + 8].copy_from_slice(&1u64.to_le_bytes());
        }
        assert!(read_needed_libraries(&image).is_some());
        image.truncate(64 + 2 * 56 + 102 * 16 + 1 + LONGEST_PATH + 1);
        assert_eq!(read_needed_libraries(&image), None);

        let long = "a".repeat(LONGEST_PATH + 1);
        assert_eq!(read_needed_libraries(&elf(&[&long], None)), None);
        assert_eq!(read_needed_libraries(&elf(&[], Some(&long))), None);
        assert_eq!(read_needed_libraries(&macho(&[(0xc, &long)])), None);

        let many = vec!["a"; MOST_ENTRIES + 1];
        assert_eq!(read_needed_libraries(&elf(&many, None)), None);
        let paths = many.join(":");
        assert_eq!(read_needed_libraries(&elf(&[], Some(&paths))), None);
        assert!(read_needed_libraries(&elf(&many[1..], Some(&paths[2..]))).is_some());
        assert_eq!(
            read_needed_libraries(&macho(&vec![(0xc, "a"); MOST_ENTRIES + 1])),
            None
        );
    }

    #[test]
    fn a_damaged_image_has_no_answer_and_does_not_panic() {
        for image in [
            elf(&["liba.so.1"], Some("$ORIGIN")),
            macho(&[(0xc, "@rpath/liba.dylib")]),
        ] {
            for length in 0..image.len() {
                let _ = read_needed_libraries(&image[..length]);
            }
            let length = image.len() as u64;
            for at in 4..image.len() {
                for value in [0, 1, length - 1, length, u64::from(u32::MAX), u64::MAX] {
                    for size in [1, 4, 8] {
                        let mut damaged = image.clone();
                        let end = (at + size).min(damaged.len());
                        damaged[at..end].copy_from_slice(&value.to_le_bytes()[..end - at]);
                        let _ = read_needed_libraries(&damaged);
                    }
                }
            }
        }
        assert_eq!(
            read_needed_libraries(b"\xca\xfe\xba\xbe\xff\xff\xff\xff"),
            None
        );
        assert_eq!(read_needed_libraries(b"MZ\x90\x00"), None);
        assert_eq!(read_needed_libraries(b""), None);
    }
}
