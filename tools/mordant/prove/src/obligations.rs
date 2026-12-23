//! The proof obligations of one function.
use crate::ir::SpanId;
use crate::refusal::Failure;
use crate::term::{Term, Terms};

/// An assumption that applies under its path condition.
#[derive(Hash)]
pub struct Fact {
    pub path: Vec<Term>,
    pub claim: Term,
    /// Applies only if this candidate invariant is proved.
    pub candidate: Option<usize>,
}

#[derive(Clone)]
pub struct Goal {
    pub path: Vec<Term>,
    pub claim: Term,
    /// How many facts precede it.
    pub facts: usize,
    pub kind: GoalKind,
    pub at: SpanId,
    /// The clause that may not hold.
    pub clause: Option<SpanId>,
    pub failure: Failure,
}

#[derive(Clone, Copy, PartialEq, Eq, Hash)]
pub enum GoalKind {
    Required,
    /// The candidate invariant or termination measure is discarded if this is not proved.
    Candidate(usize),
    /// The claim is `false`, and the solver must find an input that reaches this point.
    Reachable,
}

/// A loop without `decreases` terminates if one of these candidates is proved.
pub struct Termination {
    pub candidates: Vec<usize>,
    /// For a function or a trusted call, the candidate "no execution continues after it". It is
    /// accepted if that candidate is refuted or the call is unreachable.
    pub never_returns: Option<usize>,
    pub at: SpanId,
}

pub struct Obligations {
    pub terms: Terms,
    pub facts: Vec<Fact>,
    pub goals: Vec<Goal>,
    pub candidates: usize,
    pub terminations: Vec<Termination>,
    /// The parameters, for printing a counterexample.
    pub inputs: Vec<(String, Term)>,
}
