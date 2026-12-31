//! `path.posix` for 8-bit characters. What looks at all of them is a kernel of `bun_highway`.

#[cfg(proof)]
mod proof;

use core::mem::MaybeUninit;
use core::ops::Range;

const SLASH: u8 = b'/';
const DOT: u8 = b'.';

/// `<[u8]>::is_ascii` for a path or a part of one: a few characters or a few dozen.
#[inline(always)]
pub fn is_ascii(text: &[u8]) -> bool {
    const HIGHEST_BITS: u128 = u128::from_ne_bytes([0x80; 16]);
    let (start, len) = (text.as_ptr(), text.len());
    // SAFETY: every read lies in `text`. One that ends with it may overlap the one before it.
    unsafe {
        let block = |at: usize| start.add(at).cast::<u128>().read_unaligned();
        if len > 32 {
            let mut seen = block(len - 32) | block(len - 16);
            let mut at = 0;
            while at + 32 < len {
                seen |= block(at) | block(at + 16);
                at += 32;
            }
            return seen & HIGHEST_BITS == 0;
        }
        if len >= 16 {
            return (block(0) | block(len - 16)) & HIGHEST_BITS == 0;
        }
        if len >= 8 {
            let first = start.cast::<u64>().read_unaligned();
            let last = start.add(len - 8).cast::<u64>().read_unaligned();
            return (first | last) & HIGHEST_BITS as u64 == 0;
        }
        if len >= 4 {
            let first = start.cast::<u32>().read_unaligned();
            let last = start.add(len - 4).cast::<u32>().read_unaligned();
            return (first | last) & HIGHEST_BITS as u32 == 0;
        }
        len == 0 || (*start | *start.add(len / 2) | *start.add(len - 1)) < 0x80
    }
}

/// Whether the part of `path` that starts at `start` is "." or "..".
#[inline(always)]
fn is_dots_at(path: &[u8], start: usize) -> bool {
    matches!(
        &path[start..],
        [DOT] | [DOT, SLASH, ..] | [DOT, DOT] | [DOT, DOT, SLASH, ..]
    )
}

/// Whether every character of `path` is ASCII and no part between two slashes is empty, "." or "..".
#[inline(always)]
pub fn is_tidy_ascii_posix(path: &[u8]) -> bool {
    !path.is_empty()
        && !(path[0] == DOT && is_dots_at(path, 0))
        && bun_highway::index_of_untidy_slash_or_non_ascii(path).is_none()
}

/// Where the parts from `start` on that are kept as they are end: at a '/' in front of a part that is empty, "." or "..", or at `limit`, which is not behind a slash.
#[inline(always)]
fn end_of_tidy_parts(path: &[u8], start: usize, limit: usize) -> usize {
    // Only slashes follow `limit`, so a part that ends there ends there in `path` too.
    bun_highway::index_of_untidy_slash(&path[start..limit]).map_or(limit, |found| start + found)
}

/// `normalize_string_t` in the crate root, with '/'.
#[inline(always)]
fn normalize_string_posix_latin1(
    path: &[u8],
    allow_above_root: bool,
    to: &mut [MaybeUninit<u8>],
) -> usize {
    assert!(to.len() >= path.len());
    let to = to.as_mut_ptr().cast::<u8>();
    let limit = end_without_slashes(path, 0);
    let mut length = 0;
    let mut at = 0;
    while at < limit {
        if path[at] == SLASH {
            at += 1;
            continue;
        }
        if path[at] == DOT {
            if at + 1 == limit || path[at + 1] == SLASH {
                at += 2;
                continue;
            }
            if path[at + 1] == DOT && (at + 2 == limit || path[at + 2] == SLASH) {
                at += 3;
                // SAFETY: that many are written.
                let written = unsafe { core::slice::from_raw_parts(to, length) };
                if length != 0 && !matches!(written, [DOT, DOT] | [.., SLASH, DOT, DOT]) {
                    length = last_slash(written, length).unwrap_or(0);
                } else if allow_above_root {
                    // SAFETY: what is written is no longer than what was read.
                    unsafe {
                        if length != 0 {
                            to.add(length).write(SLASH);
                            length += 1;
                        }
                        to.add(length).write(DOT);
                        to.add(length + 1).write(DOT);
                    }
                    length += 2;
                }
                continue;
            }
        }
        let end = end_of_tidy_parts(path, at, limit);
        // SAFETY: what is written is no longer than what was read.
        unsafe {
            if length != 0 {
                to.add(length).write(SLASH);
                length += 1;
            }
            to.add(length)
                .copy_from_nonoverlapping(path.as_ptr().add(at), end - at);
        }
        length += end - at;
        at = end + 1;
    }
    length
}

/// [`crate::normalize_posix_t`]. `buffer` has room for two characters more than `path` has.
#[inline]
pub fn normalize_posix_latin1<'b>(path: &[u8], buffer: &'b mut [MaybeUninit<u8>]) -> &'b [u8] {
    if path.is_empty() {
        return b".";
    }
    assert!(buffer.len() >= path.len() + 2);
    let is_absolute = path[0] == SLASH;
    let ends_with_slash = path[path.len() - 1] == SLASH;
    let mut length = normalize_string_posix_latin1(path, !is_absolute, &mut buffer[1..]);
    if length == 0 {
        return match (is_absolute, ends_with_slash) {
            (true, _) => b"/",
            (false, true) => b"./",
            (false, false) => b".",
        };
    }
    buffer[0].write(SLASH);
    if ends_with_slash {
        buffer[1 + length].write(SLASH);
        length += 1;
    }
    let start = usize::from(!is_absolute);
    // SAFETY: the first character and `length` after it are written.
    unsafe {
        core::slice::from_raw_parts(buffer.as_ptr().cast::<u8>().add(start), 1 + length - start)
    }
}

/// [`crate::resolve_posix_t`] of one path that is absolute. `buffer` has room for one character more than `path` has.
#[inline]
pub fn resolve_absolute_posix_latin1<'b>(
    path: &[u8],
    buffer: &'b mut [MaybeUninit<u8>],
) -> &'b [u8] {
    debug_assert!(path[0] == SLASH);
    assert!(buffer.len() > path.len());
    let length = normalize_string_posix_latin1(path, false, &mut buffer[1..]);
    buffer[0].write(SLASH);
    // SAFETY: the first character and `length` after it are written.
    unsafe { core::slice::from_raw_parts(buffer.as_ptr().cast::<u8>(), 1 + length) }
}

#[inline(always)]
#[mordant::trusted("calls C++")]
#[mordant::leaf]
#[mordant::requires(int(end) <= path.view().len())]
#[mordant::ensures(proof::is_before(result, proof::start(path.view(), int(end))))]
fn last_slash(path: &[u8], end: usize) -> Option<usize> {
    bun_highway::last_index_of_slash(&path[..end])
}

#[inline(always)]
#[mordant::trusted("calls C++")]
#[mordant::leaf]
#[mordant::requires(int(end) <= path.view().len())]
#[mordant::ensures(proof::is_before(result, proof::mark(path.view(), int(end))))]
fn last_slash_or_dot(path: &[u8], end: usize) -> Option<usize> {
    bun_highway::last_index_of_slash_or_dot(&path[..end])
}

/// `path.len()` less the slashes at its end, but at least `least`.
#[inline(always)]
#[mordant::ensures(int(result) == proof::trimmed(path.view(), path.view().len(), int(least)))]
fn end_without_slashes(path: &[u8], least: usize) -> usize {
    let mut end = path.len();
    #[mordant::invariant(proof::trimmed(path.view(), int(end), int(least))
        == proof::trimmed(path.view(), path.view().len(), int(least)))]
    while end > least && path[end - 1] == SLASH {
        end -= 1;
    }
    end
}

/// [`crate::basename_posix_t`] without a suffix.
#[inline(always)]
#[mordant::ensures(proof::cuts(path.view(), &result, proof::basename(path.view())))]
#[mordant::ensures(int(result.end) == proof::trimmed(path.view(), path.view().len(), int(0)))]
#[mordant::ensures(int(result.start) == proof::start(path.view(), int(result.end)))]
pub fn basename_posix_latin1(path: &[u8]) -> Range<usize> {
    #[mordant::by(let all = path.view(); let len = all.len())]
    #[mordant::by(let last = proof::trimmed(all, len, int(0)))]
    #[mordant::by(proof::trims(all, len, int(0)))]
    #[mordant::by(proof::under(all, last))]
    #[mordant::by(proof::names(all, len))]
    let end = end_without_slashes(path, 0);
    last_slash(path, end).map_or(0, |slash| slash + 1)..end
}

/// [`crate::basename_posix_t`] with a suffix that is not empty and no longer than `path`.
#[inline(always)]
#[mordant::ensures(implies!(
    suffix.len() <= path.len(),
    proof::cuts(path.view(), &result, proof::basename_without(path.view(), suffix.view()))
))]
#[mordant::ensures(result.start <= result.end && result.end <= path.len())]
pub fn basename_without_suffix_posix_latin1(path: &[u8], suffix: &[u8]) -> Range<usize> {
    debug_assert!(!suffix.is_empty() && suffix.len() <= path.len());
    #[mordant::by(let all = path.view(); let len = all.len(); let tail = suffix.view())]
    #[mordant::by(let last = proof::trimmed(all, len, int(0)))]
    #[mordant::by(if 0 < tail.len() && tail.len() <= len {
        proof::trims(all, len, int(0));
        proof::under(all, last);
        proof::stems(all, tail, len);
        proof::within(all, tail, last, tail.len(), proof::start(all, last));
    })]
    if suffix == path {
        return 0..0;
    }
    let name = basename_posix_latin1(path);
    // Node looks for the suffix and for the start of the name at once, from the end.
    if name.len() < suffix.len() {
        return if suffix.ends_with(&path[name.clone()]) {
            name.start..path.len()
        } else {
            name
        };
    }
    if name.len() > suffix.len() && path[..name.end].ends_with(suffix) {
        return name.start..name.end - suffix.len();
    }
    name
}

/// [`crate::dirname_posix_t`]: that many of the first characters, or a literal.
#[inline(always)]
#[mordant::ensures(match result {
    Ok(end) => end < path.len() && path.view().take(int(end)).same(&proof::dirname(path.view())),
    Err(text) => text.view().same(&proof::dirname(path.view())),
})]
pub fn dirname_posix_latin1(path: &[u8]) -> Result<usize, &'static [u8]> {
    #[mordant::by(let all = path.view(); let len = all.len())]
    #[mordant::by(let last = proof::trimmed(all, len, int(1)))]
    #[mordant::by(proof::trims(all, len, int(1)))]
    #[mordant::by(proof::under(all, last))]
    #[mordant::by(proof::folder(all, len))]
    if path.is_empty() {
        return Err(b".");
    }
    match last_slash(path, end_without_slashes(path, 1)) {
        None => Err(b"."),
        Some(0) => Err(b"/"),
        Some(1) if path[0] == SLASH => Err(b"//"),
        Some(end) => Ok(end),
    }
}

/// [`crate::extname_posix_t`]: from the last dot of the name, unless the name starts with it or is "..".
#[inline(always)]
#[mordant::ensures(proof::cuts(path.view(), &result, proof::extname(path.view())))]
pub fn extname_posix_latin1(path: &[u8]) -> Range<usize> {
    #[mordant::by(let all = path.view(); let len = all.len())]
    #[mordant::by(let last = proof::trimmed(all, len, int(0)))]
    #[mordant::by(proof::trims(all, len, int(0)))]
    #[mordant::by(proof::looks(all, int(0), len))]
    #[mordant::by(proof::marks(all, last))]
    #[mordant::by(if proof::mark(all, last) > 1 {
        proof::under(all, proof::mark(all, last) - 2);
    })]
    let end = end_without_slashes(path, 0);
    let Some(dot) = last_slash_or_dot(path, end) else {
        return 0..0;
    };
    if path[dot] == SLASH || dot == 0 || path[dot - 1] == SLASH {
        return 0..0;
    }
    if dot + 1 == end && path[dot - 1] == DOT && (dot == 1 || path[dot - 2] == SLASH) {
        return 0..0;
    }
    dot..end
}

/// [`crate::parse_posix_t`].
pub struct ParsedPosixLatin1 {
    pub root: Range<usize>,
    pub dir: Range<usize>,
    pub base: Range<usize>,
    pub ext: Range<usize>,
    pub name: Range<usize>,
}

#[inline(always)]
#[mordant::ensures(proof::cuts(path.view(), &result.root, proof::parse(path.view()).0))]
#[mordant::ensures(proof::cuts(path.view(), &result.dir, proof::parse(path.view()).1))]
#[mordant::ensures(proof::cuts(path.view(), &result.base, proof::parse(path.view()).2))]
#[mordant::ensures(proof::cuts(path.view(), &result.ext, proof::parse(path.view()).3))]
#[mordant::ensures(proof::cuts(path.view(), &result.name, proof::parse(path.view()).4))]
pub fn parse_posix_latin1(path: &[u8]) -> ParsedPosixLatin1 {
    #[mordant::by(let all = path.view(); let len = all.len())]
    #[mordant::by(let end_0 = proof::trimmed(all, len, int(0)))]
    #[mordant::by(let end_1 = proof::trimmed(all, len, int(1)))]
    #[mordant::by(proof::trims(all, len, int(0)); proof::looks(all, int(0), len))]
    #[mordant::by(proof::trims(all, len, int(1)); proof::looks(all, int(1), len))]
    #[mordant::by(proof::marks(all, end_0); proof::marks(all, end_1))]
    let root = usize::from(!path.is_empty() && path[0] == SLASH);
    let end = end_without_slashes(path, root);
    // The slash that is the root ends no folder.
    let slash = last_slash(path, end).filter(|&slash| slash >= root);
    let start = slash.map_or(root, |slash| slash + 1);
    // Node's `startPart`, which stays 0 for a name right behind the root: "/.." has the extension ".".
    let start_part = slash.map_or(0, |slash| slash + 1);
    let dot = last_slash_or_dot(path, end).filter(|&dot| {
        dot > start
            && path[dot] == DOT
            && !(dot + 1 == end && dot == start_part + 1 && path[start_part] == DOT)
    });
    ParsedPosixLatin1 {
        root: 0..root,
        dir: 0..slash.unwrap_or(root),
        base: start..end,
        ext: dot.map_or(0..0, |dot| dot..end),
        name: start..dot.unwrap_or(end),
    }
}

/// Whether every character of `path` is ASCII and [`crate::resolve_posix_t`] answers `path` as it is.
#[inline(always)]
pub fn is_resolved_ascii_posix(path: &[u8]) -> bool {
    !path.is_empty()
        && path[0] == SLASH
        && (path[path.len() - 1] != SLASH || path.len() == 1)
        && is_tidy_ascii_posix(path)
}

/// The answer is ".." `ups` times with slashes between them and then `to[rest..]`, which is empty or starts with a slash unless `ups` is 0.
pub struct RelativePosixLatin1 {
    pub ups: usize,
    pub rest: usize,
}

/// [`crate::relative_posix_t`] of two paths that are [`is_resolved_ascii_posix`].
#[inline(always)]
pub fn relative_posix_latin1(from: &[u8], to: &[u8]) -> RelativePosixLatin1 {
    debug_assert!(is_resolved_ascii_posix(from) && is_resolved_ascii_posix(to));
    // Where the names of `from` start that are not in `to`, if there are any, and `rest`.
    let (left_from, rest) = 'found: {
        let common = bun_highway::common_prefix_length(from, to);
        if common == from.len() {
            if common == to.len() {
                break 'found (None, common);
            }
            // `to` is in the folder `from`.
            if to[common] == SLASH {
                break 'found (None, common + 1);
            }
            if common == 1 {
                break 'found (None, 1);
            }
        } else if common == to.len() {
            // `from` is in the folder `to`.
            if from[common] == SLASH {
                break 'found (Some(common + 1), common);
            }
            if common == 1 {
                break 'found (Some(1), 1);
            }
        }
        // In front of the first name that is not in both. At the least it is the root.
        let slash = last_slash(from, common).unwrap_or(0);
        (Some(slash + 1), slash)
    };
    RelativePosixLatin1 {
        ups: match left_from {
            Some(start) => 1 + bun_highway::count_slashes(&from[start..]),
            None => 0,
        },
        rest,
    }
}
