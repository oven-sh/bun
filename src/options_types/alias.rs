//! `alias` of `Bun.build` and `--alias` of `bun build`: esbuild's package alias map.

use bstr::BStr;
use bun_core::strings;

/// Replaces a package name, or a prefix of one that ends at a `/`, in an import specifier.
#[derive(Clone, Debug)]
pub struct AliasMap {
    /// Longest name first: the first entry that matches is the longest.
    entries: Box<[Entry]>,
}

#[derive(Clone, Debug)]
struct Entry {
    name: Box<[u8]>,
    substitution: Box<[u8]>,
}

/// What `AliasMap::find` found for a specifier.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct AliasMatch<'m, 's> {
    pub substitution: &'m [u8],
    /// What the specifier has after the name, `/` first. Empty when the resolver is to get `substitution` alone.
    pub tail: &'s [u8],
}

#[derive(Clone, Debug, PartialEq, Eq, thiserror::Error)]
pub enum AliasError {
    #[error("Invalid alias name: \"{}\"", BStr::new(.0))]
    InvalidName(Box<[u8]>),
    #[error("Invalid alias substitution for \"{}\": \"\"", BStr::new(.0))]
    EmptySubstitution(Box<[u8]>),
}

impl AliasMap {
    /// `None` for no entries. Of two entries with one name, the later one stays.
    pub fn new(
        pairs: impl IntoIterator<Item = (Box<[u8]>, Box<[u8]>)>,
    ) -> Result<Option<Self>, AliasError> {
        let mut entries: Vec<Entry> = Vec::new();
        for (name, substitution) in pairs {
            if !is_valid_name(&name) {
                return Err(AliasError::InvalidName(name));
            }
            if substitution.is_empty() {
                return Err(AliasError::EmptySubstitution(name));
            }
            match entries.iter_mut().find(|entry| entry.name == name) {
                Some(entry) => entry.substitution = substitution,
                None => entries.push(Entry { name, substitution }),
            }
        }
        entries.sort_by_key(|entry| core::cmp::Reverse(entry.name.len()));
        Ok((!entries.is_empty()).then(|| Self {
            entries: entries.into_boxed_slice(),
        }))
    }

    /// The entry with the longest name that is all of `specifier`, or all of it before a `/`.
    pub fn find<'m, 's>(&'m self, specifier: &'s [u8]) -> Option<AliasMatch<'m, 's>> {
        if !bun_paths::is_package_path(specifier) {
            return None;
        }
        self.entries.iter().find_map(|entry| {
            let tail = specifier.strip_prefix(&*entry.name)?;
            let tail = match tail {
                // `util/` is how a file asks Node for the package `util` and not for the builtin.
                [] | [b'/'] => &tail[..0],
                [b'/', ..] => tail,
                _ => return None,
            };
            Some(AliasMatch {
                substitution: &entry.substitution,
                tail,
            })
        })
    }
}

/// esbuild's rule: a package path that is already in its cleaned form.
fn is_valid_name(name: &[u8]) -> bool {
    !matches!(name.first(), None | Some(b'.' | b'/'))
        && !bun_paths::portable::is_absolute(name)
        && !strings::contains_char(name, b'\\')
        && strings::split(name, b"/").all(|part| !matches!(part, b"" | b"." | b".."))
}

#[cfg(test)]
mod tests {
    use super::*;

    // The test program links without Bun's C++: these stand in for the two kernels that `is_valid_name` reaches.
    #[unsafe(no_mangle)]
    unsafe extern "C" fn highway_index_of_char(text: *const u8, len: usize, byte: u8) -> usize {
        // SAFETY: the caller passes a live slice.
        let text = unsafe { core::slice::from_raw_parts(text, len) };
        text.iter().position(|&it| it == byte).unwrap_or(len)
    }

    #[unsafe(no_mangle)]
    unsafe extern "C" fn highway_memmem(
        text: *const u8,
        len: usize,
        needle: *const u8,
        needle_len: usize,
    ) -> *const u8 {
        // SAFETY: the caller passes two live slices.
        let (text, needle) = unsafe {
            (
                core::slice::from_raw_parts(text, len),
                core::slice::from_raw_parts(needle, needle_len),
            )
        };
        match text
            .windows(needle_len.max(1))
            .position(|window| window == needle)
        {
            Some(at) => text[at..].as_ptr(),
            None => core::ptr::null(),
        }
    }

    fn map(pairs: &[(&str, &str)]) -> Result<Option<AliasMap>, AliasError> {
        AliasMap::new(pairs.iter().map(|(name, substitution)| {
            (
                Box::from(name.as_bytes()),
                Box::from(substitution.as_bytes()),
            )
        }))
    }

    fn find<'m>(map: &'m AliasMap, specifier: &'static str) -> Option<(&'m [u8], &'static [u8])> {
        map.find(specifier.as_bytes())
            .map(|found| (found.substitution, found.tail))
    }

    #[test]
    fn no_entries_is_no_map() {
        assert!(map(&[]).unwrap().is_none());
    }

    #[test]
    fn accepts_package_paths() {
        for name in [
            "foo",
            "foo/bar",
            "@foo",
            "@foo/bar",
            "@foo/bar/baz",
            "@",
            "node:fs",
            "a/.b",
            "x*",
        ] {
            assert!(map(&[(name, "./x")]).is_ok(), "{name}");
        }
    }

    #[test]
    fn rejects_names_that_are_not_clean_package_paths() {
        for name in [
            "",
            "./foo",
            "../foo",
            "/foo",
            ".foo",
            "foo/",
            "@foo/",
            "foo//bar",
            "foo/./bar",
            "foo/../bar",
            "foo\\bar",
            "C:\\foo",
            "C:/foo",
        ] {
            assert_eq!(
                map(&[(name, "./x")]).unwrap_err(),
                AliasError::InvalidName(Box::from(name.as_bytes())),
            );
        }
    }

    #[test]
    fn rejects_an_empty_substitution() {
        assert_eq!(
            map(&[("foo", "")]).unwrap_err(),
            AliasError::EmptySubstitution(Box::from(&b"foo"[..])),
        );
    }

    #[test]
    fn matches_a_whole_name_or_a_name_before_a_slash() {
        let map = map(&[("pkg", "./src/pkg")]).unwrap().unwrap();
        assert_eq!(find(&map, "pkg"), Some((&b"./src/pkg"[..], &b""[..])));
        assert_eq!(
            find(&map, "pkg/sub/file.js"),
            Some((&b"./src/pkg"[..], &b"/sub/file.js"[..]))
        );
        assert_eq!(find(&map, "pkg/"), Some((&b"./src/pkg"[..], &b""[..])));
        assert_eq!(find(&map, "pkg2"), None);
        assert_eq!(find(&map, "pk"), None);
        assert_eq!(find(&map, "node:pkg"), None);
        assert_eq!(find(&map, "./pkg"), None);
        assert_eq!(find(&map, "../pkg"), None);
        assert_eq!(find(&map, "/pkg"), None);
    }

    #[test]
    fn the_longest_name_wins() {
        let map = map(&[
            ("pkg", "alias"),
            ("pkg/foo/bar", "alias2"),
            ("pkg/foo", "alias1"),
        ])
        .unwrap()
        .unwrap();
        assert_eq!(find(&map, "pkg"), Some((&b"alias"[..], &b""[..])));
        assert_eq!(find(&map, "pkg/foo"), Some((&b"alias1"[..], &b""[..])));
        assert_eq!(
            find(&map, "pkg/foo/bar/baz"),
            Some((&b"alias2"[..], &b"/baz"[..]))
        );
        assert_eq!(
            find(&map, "pkg/foobar"),
            Some((&b"alias"[..], &b"/foobar"[..]))
        );
    }

    #[test]
    fn the_later_entry_of_one_name_stays() {
        let map = map(&[("pkg", "first"), ("pkg", "second")])
            .unwrap()
            .unwrap();
        assert_eq!(find(&map, "pkg"), Some((&b"second"[..], &b""[..])));
    }
}
