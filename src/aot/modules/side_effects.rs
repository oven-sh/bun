use bun_core::strings;
use bun_sema::resolve::{DeclaredSideEffects, join_unrooted, normalize_slashes, parent_directory};

pub(super) fn is_declared_free_of_side_effects(
    declared: DeclaredSideEffects<'_>,
    path: &[u8],
) -> bool {
    match declared {
        DeclaredSideEffects::Unspecified => false,
        DeclaredSideEffects::None => true,
        DeclaredSideEffects::Listed { directory, entries } => {
            let mut entries = entries.iter();
            path.starts_with(directory) && !entries.any(|entry| names(directory, entry, path))
        }
    }
}

fn is_pattern(entry: &[u8]) -> bool {
    let has_wildcard = bun_core::strings::index_of_any(entry, b"*?[{").is_some();
    has_wildcard || bun_glob::has_extglob_prefix(entry)
}

pub(crate) fn names(directory: &[u8], entry: &[u8], path: &[u8]) -> bool {
    if strings::index_of_any(entry, b"/\\").is_none() {
        return match is_pattern(entry) || matches!(entry, b"" | b"." | b"..") {
            // An entry without a slash matches at any depth: `*.css` is `**/*.css`, and `.` is `**`.
            true => names(directory, &[b"**/", entry].concat(), path),
            // `a.js` needs no glob for that. It matches `lib/a.js`, but not `lib/ba.js`.
            false => path
                .strip_suffix(entry)
                .is_some_and(|it| it.ends_with(b"/")),
        };
    }
    match is_pattern(entry) {
        true => matches_pattern(directory, entry, path),
        false => join_unrooted(directory, &normalize_slashes(entry)) == path,
    }
}

/// The glob sees only the path inside `directory`: in `/[client]/pkg`, the brackets are no pattern.
fn matches_pattern(mut directory: &[u8], entry: &[u8], path: &[u8]) -> bool {
    // Not `join_unrooted`, which reads the escapes of `./\[id\].js` as separators.
    let mut segments = Vec::new();
    for segment in strings::split(entry, b"/") {
        match segment {
            b"" | b"." => {}
            b".." if segments.is_empty() => directory = parent_directory(directory),
            b".." => _ = segments.pop(),
            _ => segments.push(segment),
        }
    }
    let pattern = [b"/", &segments.join(&b'/')[..]].concat();
    path.strip_prefix(strings::trim_right(directory, b"/"))
        .is_some_and(|inside| {
            bun_glob::Prepared::new(&pattern[..])
                .r#match(inside)
                .matches()
        })
}

#[cfg(test)]
mod tests {
    use super::*;

    const DIRECTORY: &[u8] = b"/p/node_modules/s";

    fn is_free(entries: &[&[u8]], file: &str) -> bool {
        let declared = DeclaredSideEffects::Listed {
            directory: DIRECTORY,
            entries,
        };
        let path = [DIRECTORY, b"/", file.as_bytes()].concat();
        is_declared_free_of_side_effects(declared, &path)
    }

    #[test]
    fn field_without_list_speaks_for_every_file() {
        let path = b"/p/node_modules/s/a.js";
        assert!(is_declared_free_of_side_effects(
            DeclaredSideEffects::None,
            path
        ));
        assert!(!is_declared_free_of_side_effects(
            DeclaredSideEffects::Unspecified,
            path
        ));
    }

    #[test]
    fn backslash_escapes_in_a_pattern_and_separates_in_a_path() {
        assert!(!is_free(&[br"./src/\[id\].js"], "src/[id].js"));
        assert!(is_free(&[br"./src/\[id\].js"], "src/i.js"));
        assert!(!is_free(&[br"src\a.js"], "src/a.js"));
    }

    #[test]
    fn listed_path_has_side_effects() {
        for entries in [[b"./a.js".as_slice()], [b"lib/../a.js"]] {
            assert!(
                !is_free(&entries, "a.js"),
                "{:?}",
                bstr::BStr::new(entries[0])
            );
            assert!(is_free(&entries, "b.js"));
            assert!(is_free(&entries, "lib/a.js"));
        }
    }

    #[test]
    fn name_is_found_in_a_directory_with_brackets() {
        assert!(names(b"/[p]", b"a.js", b"/[p]/lib/a.js"));
        assert!(!names(b"/[p]", b"a.js", b"/[p]/lib/ba.js"));
    }

    #[test]
    fn pattern_is_relative_to_the_directory() {
        assert!(names(b"/[p]", b"./lib/*.js", b"/[p]/lib/a.js"));
        assert!(!names(b"/[p]", b"./lib/*.js", b"/p/lib/a.js"));
        assert!(!names(b"/p", b"*.js", b"/pq/a.js"));
        assert!(names(b"/p", b"../p/src/../lib/*.js", b"/p/lib/a.js"));
        assert!(names(b"/", b"./*.js", b"/a.js"));
    }

    #[test]
    fn file_that_pattern_matches_has_side_effects() {
        let cases: [(&[u8], &[&str], &[&str]); 9] = [
            (b"", &["a.js", "lib/a.js"], &[]),
            (b".", &["a.js", "lib/a.js"], &[]),
            (b"..", &[], &["a.js", "lib/a.js"]),
            (b"a.js", &["a.js", "lib/a.js"], &["b.js", "lib/ba.js"]),
            (
                b"./lib/*.js",
                &["lib/a.js"],
                &["a.js", "lib/deep/a.js", "lib/a.mjs"],
            ),
            (
                b"**/*.setup.js",
                &["a.setup.js", "lib/deep/a.setup.js"],
                &["a.js"],
            ),
            (b"lib/{a,b}.js", &["lib/a.js", "lib/b.js"], &["lib/c.js"]),
            (b"lib/[ab].js", &["lib/a.js"], &["lib/c.js"]),
            (b"lib/@(a|b).js", &["lib/b.js"], &["lib/c.js"]),
        ];
        for (pattern, matched, others) in cases {
            for file in matched {
                assert!(
                    !is_free(&[pattern], file),
                    "{} {file}",
                    bstr::BStr::new(pattern)
                );
            }
            for file in others {
                assert!(
                    is_free(&[pattern], file),
                    "{} {file}",
                    bstr::BStr::new(pattern)
                );
            }
        }
    }

    #[test]
    fn paths_and_patterns_mix() {
        let entries: [&[u8]; 3] = [b"./a.js", b"./styles.css", b"./polyfills/*.js"];
        assert!(!is_free(&entries, "a.js"));
        assert!(!is_free(&entries, "polyfills/b.js"));
        assert!(is_free(&entries, "c.js"));
    }

    #[test]
    fn file_outside_the_directory_keeps_its_side_effects() {
        let declared = DeclaredSideEffects::Listed {
            directory: DIRECTORY,
            entries: &[b"./a.js"],
        };
        assert!(!is_declared_free_of_side_effects(
            declared,
            b"/p/elsewhere/b.js"
        ));
    }
}
