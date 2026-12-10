//! Sorts that are compiled once for the whole program. `slice::sort*` is compiled anew for every element type and every
//! key or comparison: five to seventeen kilobytes each time.
//!
//! - [`SortByNumber`] is for a key that is a number, an id, or a few of them side by side. It makes no call for a comparison.
//! - [`SharedSort`] is for everything else. It makes a call for every comparison.
//!
//! test/internal/source-lints/shared-sorts.test.ts refuses the standard library's.
mod by_number;
pub mod index_sort;
mod shared;

pub use by_number::{NumberKey, SortByNumber, number_of_pair, number_of_signed, sort_list_of_ids};
pub use shared::SharedSort;
