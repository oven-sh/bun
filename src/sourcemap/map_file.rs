//! The map of a `// @bun` file on disk: the file that its `sourceMappingURL` comment names, or else `<file>.map`.

use std::sync::Arc;

use bun_core::strings::{self, PathByte};
use bun_core::{Utf8Bytes, ZStr};
use bun_paths::Path;
use bun_sys::{Fd, File, FileKind, O, SizeHint};

use crate::{ParseUrl, ParseUrlResultHint, ParsedSourceMap, SourceMapLoadHint};

/// A `sourceMappingURL` comment whose URL is not a `data:` URL.
pub(crate) struct Link<'a> {
    /// The text of the file that has the comment.
    pub source: &'a bun_core::String,
    /// The index in `source` of the line break before the comment.
    pub line_break: usize,
    /// The bytes of the file, if `source` is 8-bit: the loader does not decode a `// @bun` file.
    pub url: Utf8Bytes<'a>,
}

impl Link<'_> {
    /// The file that the comment names. `None` if that is `<source_filename>.map`, or no file.
    fn path(&self, source_filename: &[u8]) -> Option<Path> {
        // The name of a module that a plugin made has no directory to resolve against.
        if !bun_paths::is_absolute(source_filename) {
            return None;
        }
        // What `bun build` writes without `publicPath`.
        if self.url.strip_suffix(b".map") == Some(bun_paths::basename(source_filename)) {
            return None;
        }
        let dir = bun_paths::dirname_or_root(source_filename);
        let url = strings::split_any(&self.url, b"?#").next()?;
        let path = crate::url::file_path_from_url(dir, url)?;
        let is_file = path.strip_suffix(b".map") != Some(source_filename)
            && !strings::contains_char(&path, 0);
        is_file.then_some(path)
    }

    /// The id on a `//# debugId=` line directly above the comment, which is where `bun build` writes it.
    fn debug_id(&self) -> Option<Utf8Bytes<'_>> {
        if self.source.is_8bit() {
            debug_id_above(self.source.latin1(), self.line_break).map(Utf8Bytes::Borrowed)
        } else {
            debug_id_above(self.source.utf16(), self.line_break)
                .map(|id| Utf8Bytes::Owned(strings::to_utf8_alloc(id)))
        }
    }
}

fn debug_id_above<T: PathByte>(text: &[T], line_break: usize) -> Option<&[T]> {
    const PREFIX: &[u8] = b"//# debugId=";
    let above = text.get(..line_break)?;
    let line = match strings::last_index_of_char_t(above, T::from_u8(b'\n')) {
        Some(line_break) => &above[line_break + 1..],
        None => above,
    };
    let (prefix, mut id) = line.split_at_checked(PREFIX.len())?;
    if !prefix
        .iter()
        .zip(PREFIX)
        .all(|(unit, byte)| *unit == T::from_u8(*byte))
    {
        return None;
    }
    while let [rest @ .., last] = id
        && (*last == T::from_u8(b' ') || *last == T::from_u8(b'\r'))
    {
        id = rest;
    }
    (!id.is_empty()).then_some(id)
}

/// A debug id is a UUID, which tools write with or without dashes and in either case.
pub(crate) fn is_same_debug_id(a: &[u8], b: &[u8]) -> bool {
    fn digits(id: &[u8]) -> impl Iterator<Item = u8> + '_ {
        id.iter()
            .filter(|byte| **byte != b'-')
            .map(u8::to_ascii_lowercase)
    }
    digits(a).eq(digits(b))
}

/// `None` for anything but a regular file. The text of a module can name any path, and to open a named pipe or to
/// read a device can block.
fn read(path: &ZStr) -> Option<Vec<u8>> {
    let does_not_block = if cfg!(windows) {
        0
    } else {
        O::NONBLOCK | O::NOCTTY
    };
    let file = File::openat(Fd::cwd(), path, O::RDONLY | O::CLOEXEC | does_not_block, 0).ok()?;
    let mut contents = Vec::new();
    #[cfg(windows)]
    let size_hint = {
        if file.kind().ok()? != FileKind::File {
            return None;
        }
        SizeHint::UnknownSize
    };
    // One `fstat` gives the kind and the size.
    #[cfg(not(windows))]
    let size_hint = {
        let stat = file.stat().ok()?;
        if bun_sys::kind_from_mode(stat.st_mode as bun_sys::Mode) != FileKind::File {
            return None;
        }
        let size = usize::try_from(stat.st_size).ok()?;
        contents.try_reserve_exact(size.saturating_add(16)).ok()?;
        SizeHint::ProbablySmall
    };
    file.read_to_end_with_array_list(&mut contents, size_hint)
        .ok()?;
    Some(contents)
}

/// A map names its sources relative to itself, and a frame resolves the name against the directory of the generated
/// file. So the names of a map in another directory become absolute, once.
fn resolve_sources(map: &mut ParsedSourceMap, generated_file: &[u8], map_path: &[u8]) {
    if bun_paths::dirname_or_root(map_path) == bun_paths::dirname_or_root(generated_file) {
        return;
    }
    for name in &mut map.external_source_names {
        if strings::contains(name, b"://") {
            continue;
        }
        let path = crate::mapping::path_of_source(map_path, name);
        *name = crate::url::source_from_path(&path).into_boxed_slice();
    }
}

/// The map of `source_filename` and where it came from. `Ok(None)` if there is no map file. `Err` if the only map
/// file there is cannot be parsed.
///
/// The file that `link` names goes first. If it is missing, is not a map, or has the debug id of another file,
/// `<source_filename>.map` is next: `publicPath` puts a prefix on the URL that is not a path on this disk.
pub(crate) fn load(
    source_filename: &[u8],
    link: Option<&Link<'_>>,
    load_hint: SourceMapLoadHint,
    result: ParseUrlResultHint,
) -> crate::Result<Option<(SourceMapLoadHint, ParseUrl)>> {
    let mut link_err = None;
    if load_hint != SourceMapLoadHint::IsExternalMap
        && let Some(link) = link
        && let Some(path) = link.path(source_filename)
        && let Some(data) = read(&path)
    {
        match crate::parse_json_of(&data, result, link.debug_id().as_deref()) {
            Ok(mut parsed) => {
                if let Some(map) = parsed.map.as_mut().and_then(Arc::get_mut) {
                    resolve_sources(map, source_filename, &path);
                }
                return Ok(Some((SourceMapLoadHint::IsLinkedMap, parsed)));
            }
            Err(crate::Error::DebugIdMismatch) => {}
            Err(err) => link_err = Some(err),
        }
    }

    let sidecar = if load_hint == SourceMapLoadHint::IsLinkedMap {
        None
    } else {
        let mut path = Path::from(source_filename);
        path.extend_from_slice(b".map");
        read(&path)
    };
    match sidecar {
        Some(data) => {
            let parsed = crate::parse_json(&data, result)?;
            Ok(Some((SourceMapLoadHint::IsExternalMap, parsed)))
        }
        None => link_err.map_or(Ok(None), Err),
    }
}
