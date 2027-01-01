//! What the driver rejects before the prover runs.

use std::io;
use std::path::Path;

use rustc_middle::ty::{Ty, TyCtxt};
use rustc_span::{ErrorGuaranteed, Ident, Span, Symbol};

use super::{MAX_GIBIBYTES, MAX_MINUTES};
use crate::protocol::PROOF_SMT_ENV;

pub(super) fn refuse(tcx: TyCtxt<'_>, at: Span, why: Rejection<'_>) -> ErrorGuaranteed {
    tcx.dcx().span_err(at, why.to_string())
}

pub(super) fn refuse_crate(tcx: TyCtxt<'_>, why: Rejection<'_>) {
    tcx.dcx().err(why.to_string());
}

#[derive(Debug, thiserror::Error)]
pub(super) enum Rejection<'a> {
    #[error(
        "`prove` gave up on `{0}`, which takes more than {MAX_MINUTES} minutes or {MAX_GIBIBYTES} GiB"
    )]
    GaveUp(&'a str),
    #[error("`prove` reached too many functions from this crate")]
    TooManyFunctions,
    #[error("could not compile the crate without `cfg(proof)`")]
    NormalBuildFailed,
    #[error("could not write {}: {err}", .path.display())]
    RecordNotWritten { path: &'a Path, err: io::Error },
    #[error("could not create a folder in {PROOF_SMT_ENV}: {0}")]
    SmtFolderNotCreated(io::Error),
    #[error("this toolchain's standard library has no `{0}` to model")]
    NothingToModel(&'a str),
    #[error("`prove` doesn't support big-endian targets")]
    BigEndian,
    #[error("`prove` doesn't model unwinding. Set `panic = \"abort\"` in the profile")]
    Unwinding,
    #[error("`prove` doesn't support `-Zrandomize-layout`, because layouts differ between builds")]
    RandomLayout,
    #[error(
        "`prove` builds std itself. Pass `-Zbuild-std` as one argument, not in a configuration"
    )]
    ConfiguredBuildStd,

    #[error(
        "`prove` only checks workspace members that are compiled for the target and register the tool in their root file"
    )]
    ToolInUncheckedCrate,
    #[error("attributes of this tool aren't checked. Did you mean `mordant`?")]
    MisspelledTool,
    #[error("`{0}` isn't the crate that comes with `prove`")]
    ImpostorCrate(Symbol),
    #[error("`{0}` wasn't compiled by `prove`")]
    PrecompiledCrate(Symbol),
    #[error(
        "`{0}` has a name that is reserved for std or `prove`, or is such a crate and was renamed"
    )]
    ReservedCrateName(Symbol),
    #[error(
        "`prove` doesn't support this feature, because it lets safe code break the compiler's rules"
    )]
    InternalFeature,
    #[error("`prove` doesn't support this feature")]
    UnknownFeature,

    #[error(
        "this compiles differently under `prove`, so the proof wouldn't apply to a normal build"
    )]
    DiffersFromNormalBuild,
    #[error("this crate reads `{0}` at compile time, so proofs wouldn't apply to a normal build")]
    ReadsVariable(Symbol),
    #[error("a normal build may pick another method. Add `extern crate {0}`")]
    MissingExternCrate(Symbol),
    #[error(
        "`prove` doesn't support `cfg(overflow_checks)`, because it always turns overflow checks on"
    )]
    CfgOverflowChecks,
    #[error("`prove` doesn't support `cfg_accessible`, because it can see proof modules")]
    CfgAccessible,
    #[error(
        "this isn't allowed in a `#[cfg(proof)]` module, because it could change what ordinary code means"
    )]
    ChangesOrdinaryCode,
    #[error("only `mordant` attributes and `#[cfg(proof)]` modules can refer to this")]
    ReferenceToProofModule,
    #[error("this name is reserved for `#[cfg(proof)] mod proof` and `#[mordant::..]` attributes")]
    ReservedName,
    #[error(
        "this crate can see `#[cfg(proof)] mod proof`, so nothing else can have the name `proof` here"
    )]
    ItemNamedProof,
    #[error("the dependency `proof`: {}", Self::ItemNamedProof)]
    DependencyNamedProof,

    #[error("this attribute wasn't checked, so nothing is proved about it")]
    UncheckedAttribute,
    #[error("callers wouldn't see all attributes. Put `decreases` above the others")]
    HiddenAttributes,
    #[error("a macro changed this after a `mordant` attribute was expanded. Put it above")]
    ChangedAfterAttribute,
    #[error("this calls a macro with `mordant` attributes, and could drop some of the calls")]
    MacroAroundAttributes,
    #[error(
        "a macro with `mordant` attributes can't pass them to another macro, and neither it nor its arguments can contain `cfg`"
    )]
    CfgInMacro,
    #[error("don't call this directly. Use the attribute")]
    MarkerCalledDirectly,
    #[error("this pattern matches any value, and `{0}` is unused")]
    UnusedBinding(Ident),
    #[error("this pattern matches any value, because `{0}` shadows another variable")]
    ShadowsVariable(Ident),
    #[error("this pattern matches any value, because `{0}` isn't a constant or variant in scope")]
    UnknownConstant(Ident),
    #[error("this is the parameter, but the function binds the name again")]
    ReboundParameter,
    #[error(
        "this is bound outside `old(..)`, which doesn't affect it. Put `old(..)` around a parameter"
    )]
    BoundOutsideOld,
    #[error(
        "`old(..)` is evaluated at the start of the function, where it can't see the items of this block"
    )]
    OldBesideItems,
    #[error("this counts the iterations of an outer loop. Put an `invariant` on the inner `for`")]
    IterationsOfOuterLoop,
    #[error("this literal is out of range for `{0}`")]
    LiteralOutOfRange(Ty<'a>),
    #[error("this value is unused, so nothing is proved about it. Use `assert!`")]
    UnusedValue,
    #[error("this name is ambiguous, because the module defines it too")]
    AmbiguousName,

    #[error("`main` can't have a `requires`")]
    RequiresOnMain,
    #[error(
        "`requires` isn't allowed on what is exported to C, part of a trait, or `pub` in a crate without `publish = false`, because those callers aren't checked"
    )]
    RequiresOnExport,
    #[error(
        "this has to satisfy a `requires` or an invariant, but `prove` only checks workspace members"
    )]
    ObligationOutsideWorkspace,
    #[error("`prove` can't check a `requires` or an invariant inside a constant yet")]
    ObligationInConstant,
    #[error("`prove` can't check a `requires` or an invariant inside a closure yet")]
    ObligationInClosure,
    #[error(
        "this has a `requires` or builds a type with an invariant, so it can only be called directly"
    )]
    ObligationAsValue,
    #[error("a lemma can't be `trusted`")]
    TrustedLemma,
    #[error(
        "another thread may change the state of this type, because it is generic, `Send` or `Sync`"
    )]
    SharedBetweenThreads,
    #[error(
        "other crates can write this and break the invariant. Make it private. If the type isn't generic and has no cell, `publish = false` also works"
    )]
    WritableByOtherCrates,
    #[error("`prove` doesn't support invariants on types that may contain a cell or a `&mut` yet")]
    InvariantWithCell,
    #[error("this `unsafe impl` may let safe code create a value that breaks an invariant")]
    UnsafeImpl,
    #[error(
        "an `unsafe impl` relies on this trait, so this may let safe code create a value that breaks an invariant"
    )]
    ImplBehindUnsafeImpl,
    #[error("this kind of macro can let other crates reach private items")]
    MacroExposesPrivateItems,
    #[error("this exposes the fields of a type with an invariant through reflection")]
    Reflection,
    #[error("a constant exposes the fields of this type through reflection")]
    Reflected,

    #[error("`prove` doesn't support generic functions yet")]
    GenericFunction,
    #[error("a type in this signature is too large for `prove`")]
    LargeTypeInSignature,
    #[error("`prove` doesn't support functions that take or return closures yet")]
    ClosureInSignature,
    #[error("`prove` doesn't support functions that return or may store a `&mut` yet")]
    MutRefInSignature,
}
