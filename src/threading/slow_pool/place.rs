use bun_paths::Path;
use bun_sys::mounts::MountTable;

use crate::work_pool::{Target, Work};

#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
enum Responder {
    Fd(u64),
    /// The hash of the mount point.
    Mount(u64),
    Unknown,
}

/// What a file job waits for. A job between two mounts is held against neither.
#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub(super) struct Place(Responder, Responder);

impl Place {
    pub(super) fn of(work: &Work<'_>, mounts: &MountTable) -> Place {
        let (first, second) = match *work {
            Work::File(target) => (target, None),
            Work::Files(first, second) => (first, Some(second)),
            Work::Source(path) => (Target::Path(path), None),
            Work::Fast | Work::Slow(_) => (Target::Many, None),
        };
        let first = Responder::of(first, mounts);
        Place(first, second.map_or(first, |it| Responder::of(it, mounts)))
    }
}

impl Responder {
    fn of(target: Target<'_>, mounts: &MountTable) -> Responder {
        let cwd = bun_core::top_level_dir();
        let mut path = match target {
            Target::Many => return Responder::Unknown,
            Target::Fd(fd) => return Responder::Fd(fd.0 as u64),
            Target::PathAt(dir, path) if !bun_paths::is_absolute(path) => {
                return Responder::Fd(dir.0 as u64);
            }
            Target::Path(path) | Target::PathAt(_, path) => Path::resolve(&[cwd, path]),
            Target::PathIn(dir, path) => Path::resolve(&[cwd, dir, path]),
            Target::OsPath(path) => Path::resolve(&[cwd, &Path::from(path)]),
        };
        if cfg!(windows) {
            path.strip_nt_prefix();
            path.as_mut_slice().make_ascii_lowercase();
        }
        Responder::Mount(bun_wyhash::hash(mounts.mount_point_of(&path)))
    }
}
