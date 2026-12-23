//! What `cargo-mordant` hands `mordant-driver` through the environment.
//! Shared by the library, both binaries and the ui tests, so the name each
//! side reads is the name the other side sets. `cargo-mordant` includes this
//! file by path rather than depending on the library, which would link it
//! against `librustc_driver`.

/// The text of the linted workspace's `mordant.toml`. `cargo-mordant` reads
/// the file once and passes its contents, so each crate's compile neither
/// looks for the workspace root nor rereads the file, and cargo, which
/// tracks the variable's value, reruns the lints when the file changes,
/// appears or goes away. Unset means no file: every key takes its default.
pub const CONFIG_ENV: &str = "MORDANT_TOML";

/// Passed alone, asks `mordant-driver` to print every lint, one per line
/// under a `mordant` heading, indented and as `name  level  description`.
pub const LIST_ARG: &str = "--mordant-list";

/// The directory where each compilation under `cargo mordant` records the
/// `pub` items it defines and the workspace items it uses, for
/// `unused_pub` to judge once the whole run is done. Unset, each crate is
/// judged alone, against its own uses.
pub const FACTS_ENV: &str = "MORDANT_UNUSED_PUB_FACTS";

/// Set under `cargo mordant prove`, to the version of the solver: no lint
/// runs, and the `#[mordant::..]` attributes are read.
pub const PROOF_ENV: &str = "MORDANT_PROOF";

/// The path of z3.
pub const PROOF_SOLVER_ENV: &str = "MORDANT_Z3";

/// Where to keep the text that is sent to z3.
pub const PROOF_SMT_ENV: &str = "MORDANT_SMT_DIR";

/// The sysroot for `prove`, with the attribute, ghost and model crates in `crates/`.
pub const PROOF_BASE_ENV: &str = "MORDANT_PROOF_BASE";

/// The text that the root file of a crate has to contain for its attributes to be read.
pub const REGISTER_TOOL: &str = "register_tool";

/// For everything that is compiled for the target under `prove`, including std.
pub const MIR_FLAGS: [&str; 5] = [
    "-Zalways-encode-mir",
    "-Zmir-opt-level=1",
    "-Zinline-mir=no",
    "-Zmir-enable-passes=-CopyProp,-Inline",
    "-Coverflow-checks=on",
];

/// The directories of the members that can't be published.
pub const PROOF_UNPUBLISHED_ENV: &str = "MORDANT_PROOF_UNPUBLISHED";

/// The file that each crate writes next to its metadata under `prove`, and how its lines start.
pub mod record {
    use std::hash::{DefaultHasher, Hasher};
    use std::path::Path;

    pub const EXTENSION: &str = "proof";
    /// Missing if the crate was compiled for the host.
    pub const TARGET: &str = "target";
    /// An item whose users in other crates have to be checked.
    pub const OBLIGATION: &str = "obligation";
    /// The crate registers the tool.
    pub const ATTRIBUTES: &str = "attributes";
    /// A macro with attributes.
    pub const MACRO: &str = "macro";
    /// The checksum and the path of a file that was compiled.
    pub const SOURCE: &str = "source";
    pub const DEPENDENCY: &str = "dependency";

    pub fn checksum(file: &Path) -> String {
        let mut hasher = DefaultHasher::new();
        hasher.write(&std::fs::read(file).unwrap_or_default());
        format!("{:016x}", hasher.finish())
    }
}
