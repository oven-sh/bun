//! What `Bun.Archive` makes of an entry on disk, whatever the format. Packages go by the rules of npm, see [`crate::Archiver`].

mod destination;
mod links;
mod tar;

pub(crate) use destination::{
    DIRECTORY_LEN, DeferredSymlinks, Destination, Identity, Linked, identity, is_excluded,
    most_contents_of, path_for, selects, with_path,
};
pub use destination::{Filter, Verdict, destination_of, folded, resolved};
pub use links::{LinkTargets, Role, role};
pub use tar::tarball;
