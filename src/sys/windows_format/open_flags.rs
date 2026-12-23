//! Translates `open` flags into `NtCreateFile` parameters.

use crate::{Mode, O};

// Only `from_uv` sets these four.
const WRITE_THROUGH: i32 = 0o10000;
const DIRECT: i32 = 0o40000;
/// Hint to keep the file in memory when possible.
const SHORT_LIVED: i32 = 0o20000000;
/// Cache hint for random access.
const RANDOM: i32 = 0o40000000;

/// Cache hint for sequential access.
pub const SEQUENTIAL: i32 = 0o100000;

/// The file is deleted when its last handle closes.
pub const TEMPORARY: i32 = 0o400;

/// The values of `fs.constants` and the flags they map to.
const UV_FLAGS: [(i32, i32); 13] = [
    (0x0001, O::WRONLY),
    (0x0002, O::RDWR),
    (0x0008, O::APPEND),
    (0x0010, RANDOM),
    (0x0020, SEQUENTIAL),
    (0x0040, TEMPORARY),
    (0x0100, O::CREAT),
    (0x0200, O::TRUNC),
    (0x0400, O::EXCL),
    (0x1000, SHORT_LIVED),
    (0x0200_0000, DIRECT),
    (0x0400_0000, WRITE_THROUGH),
    (0x0800_0000, WRITE_THROUGH),
];

/// The flags of `UV_FLAGS` that `translate` reads and `openat` does not.
pub const ONLY_TRANSLATED: i32 = {
    let mut flags = 0;
    let mut row = 0;
    while row < UV_FLAGS.len() {
        flags |= UV_FLAGS[row].1;
        row += 1;
    }
    flags & !(O::WRONLY | O::RDWR | O::APPEND | O::CREAT | O::TRUNC | O::EXCL)
};

// A flag that shared a bit with one of these would delete files or fail opens that never asked for it.
#[cfg(windows)]
const _: () = {
    let read_elsewhere = O::WRONLY
        | O::RDWR
        | O::APPEND
        | O::CREAT
        | O::TRUNC
        | O::EXCL
        | O::NONBLOCK
        | O::CLOEXEC
        | O::DIRECTORY
        | O::PATH
        | O::NOFOLLOW;
    assert!(ONLY_TRANSLATED & read_elsewhere == 0);
    assert!(ONLY_TRANSLATED.count_ones() == 6);
};

/// Drops `UV_FS_O_EXLOCK` and `UV_FS_O_FILEMAP`, which have no effect.
pub fn from_uv(flags: i32) -> i32 {
    let matching = UV_FLAGS.iter().filter(|(uv_flag, _)| flags & uv_flag != 0);
    matching.fold(0, |result, (_, flag)| result | flag)
}

pub fn to_uv(flags: i32) -> i32 {
    let matching = UV_FLAGS.iter().filter(|(_, flag)| flags & flag != 0);
    matching.fold(0, |result, (uv_flag, _)| result | uv_flag)
}

const FILE_WRITE_DATA: u32 = 0x0002;
const FILE_APPEND_DATA: u32 = 0x0004;
const FILE_READ_ATTRIBUTES: u32 = 0x0080;
const DELETE: u32 = 0x0001_0000;
const FILE_GENERIC_READ: u32 = 0x0012_0089;
const FILE_GENERIC_WRITE: u32 = 0x0012_0116;

const FILE_OPEN: u32 = 1;
const FILE_CREATE: u32 = 2;
const FILE_OPEN_IF: u32 = 3;
const FILE_OVERWRITE_IF: u32 = 5;

const FILE_WRITE_THROUGH: u32 = 0x0002;
const FILE_SEQUENTIAL_ONLY: u32 = 0x0004;
const FILE_NO_INTERMEDIATE_BUFFERING: u32 = 0x0008;
const FILE_SYNCHRONOUS_IO_NONALERT: u32 = 0x0020;
const FILE_NON_DIRECTORY_FILE: u32 = 0x0040;
const FILE_RANDOM_ACCESS: u32 = 0x0800;
const FILE_DELETE_ON_CLOSE: u32 = 0x1000;
const FILE_OPEN_FOR_BACKUP_INTENT: u32 = 0x4000;
const FILE_OPEN_REPARSE_POINT: u32 = 0x0020_0000;

const FILE_ATTRIBUTE_READONLY: u32 = 0x0001;
const FILE_ATTRIBUTE_NORMAL: u32 = 0x0080;
const FILE_ATTRIBUTE_TEMPORARY: u32 = 0x0100;

#[derive(Debug, PartialEq, Eq)]
pub(crate) struct CreateParams {
    pub(crate) access: u32,
    pub(crate) disposition: u32,
    pub(crate) options: u32,
    pub(crate) attributes: u32,
    /// The caller truncates the file after opening it.
    pub(crate) should_truncate: bool,
}

/// `mode` already has the umask applied. `None` for an invalid combination of flags.
///
/// As libuv's `fs__open`: <https://github.com/libuv/libuv/blob/v1.51.0/src/win/fs.c#L413-L587>
pub(crate) fn translate(flags: i32, mode: Mode) -> Option<CreateParams> {
    let has = |flag| flags & flag != 0;
    let mut access = match (has(O::WRONLY), has(O::RDWR)) {
        (false, false) => FILE_GENERIC_READ,
        (true, false) => FILE_GENERIC_WRITE | FILE_READ_ATTRIBUTES,
        (false, true) => FILE_GENERIC_READ | FILE_GENERIC_WRITE,
        (true, true) => return None,
    };
    if has(O::APPEND) {
        access = access & !FILE_WRITE_DATA | FILE_APPEND_DATA;
    }

    let mut options = FILE_SYNCHRONOUS_IO_NONALERT | FILE_OPEN_FOR_BACKUP_INTENT;
    let disposition = match (has(O::CREAT), has(O::EXCL), has(O::TRUNC)) {
        (false, _, _) => FILE_OPEN,
        (true, false, false) => FILE_OPEN_IF,
        (true, false, true) => FILE_OVERWRITE_IF,
        (true, true, _) => {
            options |= FILE_OPEN_REPARSE_POINT;
            FILE_CREATE
        }
    };
    let should_truncate = has(O::TRUNC) && !has(O::CREAT);
    if should_truncate {
        if access & FILE_WRITE_DATA == 0 {
            return None;
        }
        options |= FILE_NON_DIRECTORY_FILE;
    }

    if has(DIRECT) {
        if has(O::APPEND) {
            return None;
        }
        access &= !FILE_APPEND_DATA;
        options |= FILE_NO_INTERMEDIATE_BUFFERING;
    }
    match (has(SEQUENTIAL), has(RANDOM)) {
        (false, false) => {}
        (true, false) => options |= FILE_SEQUENTIAL_ONLY,
        (false, true) => options |= FILE_RANDOM_ACCESS,
        (true, true) => return None,
    }
    if has(WRITE_THROUGH) {
        options |= FILE_WRITE_THROUGH;
    }

    let mut attributes = FILE_ATTRIBUTE_NORMAL;
    if has(O::CREAT) && mode & 0o200 == 0 {
        attributes |= FILE_ATTRIBUTE_READONLY;
    }
    if has(TEMPORARY) {
        access |= DELETE;
        options |= FILE_DELETE_ON_CLOSE;
    }
    if has(TEMPORARY | SHORT_LIVED) {
        attributes |= FILE_ATTRIBUTE_TEMPORARY;
    }
    Some(CreateParams {
        access,
        disposition,
        options,
        attributes,
        should_truncate,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn converts_to_and_from_uv_flags() {
        let flags = O::RDWR | O::CREAT | O::EXCL | O::TRUNC | O::APPEND;
        assert_eq!(from_uv(0x70A), flags);
        assert_eq!(to_uv(flags), 0x70A);
        assert_eq!(from_uv(0x3000_0000 | 1), O::WRONLY);

        let hints = RANDOM | SEQUENTIAL | TEMPORARY | SHORT_LIVED;
        assert_eq!(from_uv(0x1070), hints);
        assert_eq!(to_uv(hints), 0x1070);
    }

    #[test]
    fn every_uv_flag_is_mapped_or_ignored() {
        // `UV_FS_O_EXLOCK` and `UV_FS_O_FILEMAP`.
        let ignored = 0x3000_0000;
        let mapped = UV_FLAGS.iter().fold(0, |all, (uv_flag, _)| all | uv_flag);
        assert_eq!(mapped & ignored, 0);
        // Every non-zero `UV_FS_O_*` of `uv/win.h`.
        assert_eq!(mapped | ignored, 0x3E00_177B);
    }

    #[test]
    fn only_translated_holds_the_flags_that_openat_drops() {
        let hints = RANDOM | SEQUENTIAL | TEMPORARY | SHORT_LIVED;
        assert_eq!(ONLY_TRANSLATED, hints | DIRECT | WRITE_THROUGH);
    }

    #[test]
    fn translates_flags() {
        for (uv_flags, access, disposition, options) in [
            (0x000, 0x12_0089, 1, 0x4020),
            (0x400, 0x12_0089, 1, 0x4020),
            (0x002, 0x12_019F, 1, 0x4020),
            (0x201, 0x12_0196, 1, 0x4060),
            (0x301, 0x12_0196, 5, 0x4020),
            (0x701, 0x12_0196, 2, 0x20_4020),
            (0x109, 0x12_0194, 3, 0x4020),
            (0x30A, 0x12_019D, 5, 0x4020),
            (0x108, 0x12_008D, 3, 0x4020),
            (0x0200_0001, 0x12_0192, 1, 0x4028),
            (0x0400_0001, 0x12_0196, 1, 0x4022),
            (0x0C00_0001, 0x12_0196, 1, 0x4022),
        ] {
            let expected = CreateParams {
                access,
                disposition,
                options,
                attributes: 0x80,
                should_truncate: uv_flags == 0x201,
            };
            assert_eq!(translate(from_uv(uv_flags), 0o644), Some(expected));
        }
        for (uv_flags, access, options, attributes) in [
            (0x0012, 0x12_019F, 0x4820, 0x80),
            (0x0022, 0x12_019F, 0x4024, 0x80),
            (0x0040, 0x13_0089, 0x5020, 0x180),
            (0x0142, 0x13_019F, 0x5020, 0x180),
            (0x1002, 0x12_019F, 0x4020, 0x180),
        ] {
            let params = translate(from_uv(uv_flags), 0o644).unwrap();
            let actual = (params.access, params.options, params.attributes);
            assert_eq!(actual, (access, options, attributes));
        }
        for uv_flags in [0x003, 0x030, 0x200, 0x209, 0x0200_0009] {
            assert_eq!(translate(from_uv(uv_flags), 0o644), None);
        }
        assert_eq!(translate(SEQUENTIAL, 0).unwrap().options, 0x4024);
        assert_eq!(translate(O::CREAT, 0o444).unwrap().attributes, 0x81);
        assert_eq!(translate(O::RDONLY, 0).unwrap().attributes, 0x80);
    }
}
