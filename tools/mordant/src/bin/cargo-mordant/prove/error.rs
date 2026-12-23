use std::io;
use std::path::PathBuf;

use mordant_prove::solver_version;
use thiserror::Error;

#[derive(Debug, Error)]
pub enum Error {
    #[error("`prove` runs no lint, so it has nothing to fix and no baseline")]
    LintOption,
    #[error("could not run z3. Put it in PATH or set MORDANT_Z3 to its path")]
    NoSolver,
    #[error("`prove` needs z3 {}, but found {found}", solver_version())]
    SolverVersion { found: String },
    #[error("`prove` doesn't take `--target-dir`. Set CARGO_TARGET_DIR")]
    TargetDir,
    #[error("`build.target` names several targets. Pass one with `--target`")]
    SeveralConfiguredTargets,
    #[error(
        "without `--target`, cargo also passes rustflags to build scripts and macros, which `prove` can't do. Build and prove with `--target`"
    )]
    FlagsWithoutTarget,
    #[error("`prove` accepts one `--target` per run")]
    SeveralTargets,
    #[error("`prove` doesn't support targets in JSON files yet")]
    JsonTarget,
    #[error("no workspace member has `#![register_tool(mordant)]`, so there is nothing to prove")]
    NoMemberRegisters,
    #[error("could not build the standard library and support crates for `prove`: {0}")]
    Sysroot(SysrootError),
    #[error("could not run cargo: {0}")]
    Cargo(io::Error),
    #[error(transparent)]
    UnlistedBuildScript(io::Error),
    #[error("could not read {0}: {1}")]
    UnreadableRecord(PathBuf, io::Error),
    #[error("{file} has changed since it was checked. Run `touch` on it and try again")]
    StaleRecord { file: PathBuf },
    #[error("cargo didn't check `{package}`")]
    Unchecked { package: String },
    #[error(
        "`{package}` could re-export an item with a `requires` or an invariant. Set `publish = false`"
    )]
    PublishedDependent { package: String },
    #[error(
        "`{package}` could re-export an item with a `requires` or an invariant. Make it a member"
    )]
    OutsideDependent { package: String },
    #[error("this run checked no crate that registers the tool, so nothing was proved")]
    NothingProved,
    #[error("{count} file(s) with attributes weren't compiled or checked, such as {first}")]
    UnreadFiles { count: usize, first: PathBuf },
}

#[derive(Debug, Error)]
pub enum SysrootError {
    #[error(transparent)]
    Io(#[from] io::Error),
    #[error("{}", String::from_utf8_lossy(.stderr))]
    ConfigRefused { stderr: Vec<u8> },
    #[error(transparent)]
    ConfigMalformed(#[from] serde_json::Error),
    #[error(transparent)]
    ManifestMalformed(#[from] toml::de::Error),
    #[error("cargo exited with an error. Check that the rust-src component is installed")]
    Build,
}
