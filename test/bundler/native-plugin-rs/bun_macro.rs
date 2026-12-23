//! Stands in for the crate `bun-macro`, which needs syn and quote from crates.io. bun-native-plugin re-exports its
//! `bun`. plugin.rs spells out what `#[bun]` expands to.
#[macro_export]
macro_rules! bun {
    () => {};
}
