//! Why a function isn't proved.
use crate::construct::Construct;
use crate::ir::SpanId;
use crate::solver::SolverError;
use thiserror::Error;

pub struct Refusal {
    pub at: SpanId,
    pub clause: Option<SpanId>,
    pub why: Why,
}

#[derive(Debug, Error)]
pub enum Why {
    #[error("{failure}")]
    NotProved {
        failure: Failure,
        /// A counterexample, or empty if there is none.
        input: String,
    },
    #[error("{0}")]
    ResourceLimit(Failure),
    #[error("this function never returns")]
    NeverReturns,
    #[error("no result of this trusted call satisfies its `ensures`")]
    TrustedCallHasNoResult,
    #[error("z3 failed, so this isn't proved: {0}")]
    Solver(SolverError),
    #[error("not supported by `prove`: {what}")]
    Unsupported {
        what: Construct,
        /// The calls that lead to it, outermost first.
        calls: Vec<String>,
    },
    #[error("internal error in the prover, so this function isn't proved. Please report it")]
    Internal,
}

impl Why {
    pub const TOO_LARGE: Why = Why::Unsupported {
        what: Construct::TooManySteps,
        calls: Vec::new(),
    };

    /// Whether the assumptions contradict each other.
    pub(crate) fn is_vacuous(&self) -> bool {
        matches!(self, Why::NeverReturns | Why::TrustedCallHasNoResult)
    }
}

/// What it means that a goal isn't proved.
#[derive(Clone, Debug, Error)]
pub enum Failure {
    #[error("{0}, because {1}")]
    Because(Box<Failure>, Cause),
    #[error("{0}: a `forall` is false for {1}")]
    AtIndex(Box<Failure>, i128),
    #[error("`requires` of `{0}` may not hold")]
    Requires(String),
    #[error("`ensures` may not hold")]
    Ensures,
    #[error("the invariant of `{0}` may not hold")]
    TypeInvariant(String),
    #[error("the invariant of `{0}` may stop holding when what is behind a reference changes")]
    InvariantBehindReference(String),
    #[error("this `leaf` function may write a cell or call code that isn't `leaf`")]
    NotLeaf,
    #[error("the invariant may not hold before the first iteration")]
    InvariantBeforeLoop,
    #[error("the invariant may not hold after an iteration")]
    InvariantAfterIteration,
    #[error("a guessed invariant or measure may not hold")]
    Candidate,
    #[error("this assertion may not hold")]
    Assertion,
    #[error("the condition assumed here may not hold")]
    Assumption,
    #[error("no input was found that satisfies `requires` and the type invariants")]
    NoInput,
    #[error("no result was found that satisfies `ensures`")]
    NoResult,
    #[error(
        "this recursion may not terminate, because the `decreases` value may be negative or may not decrease"
    )]
    EndlessRecursion,
    #[error(
        "this loop may not terminate, because the `decreases` value may be negative or may not decrease"
    )]
    EndlessLoop,
    #[error("this loop may not terminate. Add `#[mordant::decreases(..)]`")]
    LoopWithoutMeasure,
    #[error("this function has too many loops and calls. Split it")]
    TooManyLoopsAndCalls,
    #[error("this may panic")]
    Panic,
    #[error("computing this value may panic")]
    ValuePanics,
    #[error("computing the `decreases` value may panic")]
    MeasurePanics,
    #[error("the closure may panic")]
    ClosurePanics,
    #[error("code marked unreachable may be reached")]
    Unreachable,
    #[error("possible index out of bounds")]
    IndexOutOfBounds,
    #[error("possible split index out of bounds")]
    SplitOutOfBounds,
    #[error("possible copy out of bounds")]
    CopyOutOfBounds,
    #[error("the slices may have different lengths")]
    DifferentLengths,
    #[error("the range may be exhausted")]
    ExhaustedRange,
    #[error("possible arithmetic overflow")]
    Overflow,
    #[error("`pow` may overflow")]
    PowOverflow,
    #[error("the division may overflow")]
    DivisionOverflow,
    #[error("the capacity may overflow")]
    CapacityOverflow,
    #[error("an unchecked operation may overflow")]
    UncheckedOverflow,
    #[error("an unchecked shift may overflow")]
    UncheckedShiftOverflow,
    #[error("possible division by zero")]
    DivisionByZero,
    #[error("the argument may be zero")]
    ZeroArgument,
    #[error("an argument may be outside the range of its type")]
    ArgumentOutOfRange,
    #[error("this may not be a valid `char`")]
    InvalidChar,
}

/// What made the prover forget a fact.
#[derive(Clone, Debug, Error)]
pub enum Cause {
    #[error("an earlier iteration may {0}")]
    Iteration(Effect),
    #[error("a call through a pointer may {0}")]
    CallThroughPointer(Effect),
    #[error("a write through a pointer may {0}")]
    WriteThroughPointer(Effect),
    #[error("an earlier call may {0} (`{chain}`)", chain = .1.join(" > "))]
    Call(Effect, Vec<String>),
}

#[derive(Clone, Copy, Debug, Error)]
pub enum Effect {
    #[error("change the foreign object")]
    ChangeForeignObject,
    #[error("write any cell")]
    WriteAnyCell,
    #[error("write the cell")]
    WriteCell,
    #[error("write behind a reference")]
    WriteBehindReference,
}
