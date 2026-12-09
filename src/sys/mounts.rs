//! Which file system a path names, found without asking one that may not answer.

use bun_sort::SharedSort;

/// A snapshot. Empty on Windows, where the root of a path names its volume.
#[derive(Default)]
pub struct MountTable {
    /// Sorted.
    points: Vec<Box<[u8]>>,
}

impl MountTable {
    pub fn read() -> MountTable {
        imp::read()
    }

    pub fn new(points: impl IntoIterator<Item = Box<[u8]>>) -> MountTable {
        let mut points: Vec<_> = points.into_iter().collect();
        points.shared_sort();
        MountTable { points }
    }

    /// The start of `path` that names its file system. `path` is absolute and normalized. Links are not followed.
    pub fn mount_point_of<'a>(&self, path: &'a [u8]) -> &'a [u8] {
        let is_mount_point =
            |dir: &&[u8]| (self.points.binary_search_by(|it| (**it).cmp(dir))).is_ok();
        (bun_paths::ancestors(path).find(is_mount_point)).unwrap_or_else(|| bun_paths::volume(path))
    }
}

#[cfg(any(target_os = "linux", target_os = "android"))]
mod imp {
    use bun_core::{strings, zstr};

    use super::MountTable;
    use crate::{File, O};

    fn unescape(mut rest: &[u8]) -> Box<[u8]> {
        let mut text = Vec::with_capacity(rest.len());
        loop {
            rest = match rest {
                [
                    b'\\',
                    a @ b'0'..=b'3',
                    b @ b'0'..=b'7',
                    c @ b'0'..=b'7',
                    rest @ ..,
                ] => {
                    text.push((a - b'0') << 6 | (b - b'0') << 3 | (c - b'0'));
                    rest
                }
                [byte, rest @ ..] => {
                    text.push(*byte);
                    rest
                }
                [] => return text.into(),
            };
        }
    }

    /// `proc_pid_mountinfo(5)`
    pub(super) fn parse(text: &[u8]) -> MountTable {
        let lines = strings::split(text, b"\n");
        MountTable::new(lines.filter_map(|line| Some(unescape(strings::split(line, b" ").nth(4)?))))
    }

    pub(super) fn read() -> MountTable {
        let mut text = Vec::new();
        let _ = File::open_above_stdio(zstr!("/proc/self/mountinfo"), O::RDONLY)
            .and_then(|file| file.read_to_end_into(&mut text));
        parse(&text)
    }
}

#[cfg(any(target_os = "macos", target_os = "freebsd"))]
mod imp {
    use bun_core::ffi::c_field_bytes;

    use super::MountTable;

    pub(super) fn read() -> MountTable {
        let mut mounts = Vec::<libc::statfs>::new();
        loop {
            // SAFETY: without a buffer it only counts.
            let count = unsafe { libc::getfsstat(core::ptr::null_mut(), 0, libc::MNT_NOWAIT) };
            // A buffer that comes back full may have been too small.
            mounts.reserve(count.max(0) as usize + 1);
            let size = mounts.capacity() * size_of::<libc::statfs>();
            // SAFETY: the spare capacity is writable for `size` bytes.
            let count =
                unsafe { libc::getfsstat(mounts.as_mut_ptr(), size as _, libc::MNT_NOWAIT) };
            let count = count.max(0) as usize;
            if count < mounts.capacity() {
                // SAFETY: the result is how many it wrote.
                unsafe { mounts.set_len(count) };
                break;
            }
        }
        MountTable::new((mounts.iter()).map(|it| c_field_bytes(&it.f_mntonname).into()))
    }
}

#[cfg(windows)]
mod imp {
    pub(super) fn read() -> super::MountTable {
        Default::default()
    }
}

#[cfg(all(test, any(target_os = "linux", target_os = "android")))]
mod tests {
    use super::*;

    #[test]
    fn the_longest_mount_point_has_the_path() {
        let table = imp::parse(
            b"22 21 0:3 / /mnt/a/b rw - nfs s:/ rw\n\
              20 1 0:1 / / rw - ext4 /dev/a rw\n\
              21 20 0:2 / /mnt/a rw shared:1 - nfs s:/ rw\n\
              23 20 0:4 / /mnt/a-b rw - nfs s:/ rw\n\
              24 20 0:5 /sub /mnt/with\\040space rw - nfs s:/ rw\n\
              not a line\n",
        );
        assert_eq!(table.mount_point_of(b"/"), b"/");
        assert_eq!(table.mount_point_of(b"/mnt"), b"/");
        assert_eq!(table.mount_point_of(b"/mnt/a"), b"/mnt/a");
        assert_eq!(table.mount_point_of(b"/mnt/ab"), b"/");
        assert_eq!(table.mount_point_of(b"/mnt/a/bb/c"), b"/mnt/a");
        assert_eq!(table.mount_point_of(b"/mnt/a/b/c"), b"/mnt/a/b");
        assert_eq!(table.mount_point_of(b"/mnt/a-b/c"), b"/mnt/a-b");
        assert_eq!(
            table.mount_point_of(b"/mnt/with space/c"),
            b"/mnt/with space"
        );
    }

    #[test]
    fn a_root_that_is_no_mount_point_has_no_name() {
        let table = imp::parse(b"21 20 0:2 / /proc rw - proc proc rw\n");
        assert_eq!(table.mount_point_of(b"/x"), b"");
        assert_eq!(table.mount_point_of(b"/proc/x"), b"/proc");
    }

    #[test]
    fn reads_the_table_of_this_process() {
        assert_eq!(MountTable::read().mount_point_of(b"/proc/self"), b"/proc");
    }
}
