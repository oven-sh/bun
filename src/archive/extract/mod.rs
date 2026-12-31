//! What `Bun.Archive` makes of an entry on disk, whatever the format. Packages go by the rules of npm, see [`crate::Archiver`].

mod destination;
mod tar;

#[cfg(unix)]
pub use destination::replace_file_with_symlink;
pub(crate) use destination::{
    DIRECTORY_LEN, DeferredSymlinks, Destination, Identity, MAX_DEPTH, identity, is_excluded,
    most_contents_of, path_for, selects, with_path,
};
pub use destination::{Filter, Verdict, destination_of, folded, resolved};
pub use tar::tarball;
