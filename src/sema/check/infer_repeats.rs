//! FOR SPEED: tsgo caches nothing about an inference, and walks the same two types again for every call. Here an `inferTypes`
//! that has been made before, and has nothing left to resolve, only repeats its calls of `add_candidate`.

use super::*;

/// A walk of fewer pairs of types isn't worth the memory. A recursive conditional type makes millions, each once.
const LEAST_PAIRS: usize = 4;

/// See `is_large_and_repeatable`.
const PAIRS_OF_LARGE_WALK: usize = 1024;

/// The arguments of `inferTypes`, and what a walk reads of its context.
#[derive(PartialEq, Eq, Hash)]
struct InferenceCall {
    types: InferenceKey,
    params: SmallVec<[TypeId; 4]>,
    sig: Option<SigId>,
    is_of_call: bool,
    instantiation_depth: u32,
}

/// A call of `add_candidate`. Twice in a row is the same as once. With another in between it isn't, because that one may
/// reset `Candidate::top_level`.
#[derive(Copy, Clone, PartialEq, Eq)]
pub(super) struct FoundCandidate {
    pub(super) index: u32,
    pub(super) candidate: TypeId,
    pub(super) target: TypeId,
    pub(super) priority: u32,
    pub(super) contra: bool,
}

#[derive(Copy, Clone)]
struct KnownInference {
    /// A range of `KnownInferences::known`.
    candidates: (u32, u32),
    /// What it adds to `instantiation_count` while no mapper is active.
    instantiations: u32,
}

/// The inferences of one visit of a file. A later visit makes them again, for `note_member_type_asked`.
#[derive(Default)]
pub(in super::super) struct KnownInferences {
    calls: FxHashMap<InferenceCall, KnownInference>,
    known: Vec<FoundCandidate>,
    /// `Checker::unsettled_at` when they were made.
    unsettled_at: u64,
    /// What the inferences in progress have found, the innermost last.
    pub(super) found: Vec<FoundCandidate>,
    /// FOR SPEED: one entry for each type on their source stacks, and on their target stacks, the innermost last.
    /// Boxed, because `note_expanding_sides` takes them right after a push, and to copy a length that was just stored stalls.
    pub(in super::super) on_stacks: Option<Box<[Vec<OnStack>; 2]>>,
}

impl KnownInferences {
    pub(in super::super) fn clear(&mut self) {
        self.calls.clear();
        self.known.clear();
    }
}

impl Checker<'_, '_> {
    /// Grows whenever something is evaluated, or something is read that depends on what's in progress.
    fn evaluations_and_provisional_reads(&self) -> u64 {
        self.work
            + self.instantiations_computed
            + self.active_mappers.hits.get()
            + self.task.held_back()
            + self.in_progress_variance_reads
            + self.comparisons_of_deeply_nested_types
            + self.instantiation_limit_hits
            + self.times_cut_short.get()
    }

    /// True if the walk that `n` has just made for a call is long, and the same walk for that call would find the same
    /// candidates. From a union of n instantiations of one type to another, a walk has n * n pairs.
    pub(in super::super) fn is_large_and_repeatable(&self, n: &Inference) -> bool {
        n.visited.len() >= PAIRS_OF_LARGE_WALK
            && self.is_all_settled()
            && self.has_no_partial_types()
            && !self.relation_too_complex
            // Near the limit the second walk is made, because a skipped one is not counted toward it.
            && self.instantiation_count < 5_000_000 / 2
            // There a type stops counting as deeply nested once a type node has named it, which the walk can bring about.
            && !self.files().is_compile_build()
    }

    /// The call of `inferFromTypes` in `inferTypes`.
    pub(super) fn infer_or_repeat(&mut self, n: &mut Inference, source: TypeId, target: TypeId) {
        let first = self.known_inferences.found.len();
        let flags = self.types().object_flags(source) | self.types().object_flags(target);
        // The type of a function expression or of an object literal is the source of one call only.
        let is_one_off = match self.data(source) {
            TypeData::Fns { decls, .. } => decls.first().is_some_and(|&(file, func)| {
                let kind = self.trees_of_any_file(file).hir[func].kind;
                matches!(kind, FnKind::Arrow | FnKind::Expr)
            }),
            TypeData::Anon { origin, .. } => matches!(origin, Origin::ObjectLiteral(..)),
            _ => false,
        };
        if is_one_off
            || self.is_type_param(target)
            // A comparison resets `instantiation_count` then.
            || self.stack.is_empty()
            // A comparison of marker types sets `reliability` for the variance that's being measured.
            || self.in_variance_computation
            || flags.contains(ObjectFlags::HAS_MARKER)
        {
            self.infer_types(n, source, target);
        } else {
            self.infer_or_add_known_candidates(n, source, target);
        }
        self.known_inferences.found.truncate(first);
    }

    #[inline(never)]
    fn infer_or_add_known_candidates(&mut self, n: &mut Inference, source: TypeId, target: TypeId) {
        if self.known_inferences.unsettled_at != self.unsettled_at.get() {
            self.known_inferences.unsettled_at = self.unsettled_at.get();
            self.known_inferences.clear();
        }
        let call = InferenceCall {
            types: n.key(source, target),
            params: SmallVec::from_slice(&n.params),
            sig: n.sig,
            is_of_call: n.is_of_call,
            instantiation_depth: self.instantiation_depth,
        };
        let count = self.instantiation_count;
        // Under an active mapper only the first instantiation of a type counts.
        let counts_all = self.active_mappers.is_empty();
        if let Some(&known) = self.known_inferences.calls.get(&call)
            && (counts_all || known.instantiations == 0)
            && count + known.instantiations < 5_000_000
        {
            self.instantiation_count += known.instantiations;
            for at in known.candidates.0..known.candidates.1 {
                let found = self.known_inferences.known[at as usize];
                (n.priority, n.contra) = (found.priority, found.contra);
                self.add_candidate(n, found.index as usize, found.candidate, found.target);
            }
            return;
        }
        let first = self.known_inferences.found.len();
        let state = |c: &Self| {
            (
                c.evaluations_and_provisional_reads(),
                c.non_cacheable_mark(),
            )
        };
        let (before, scope) = (state(self), self.begin_scope());
        // It's no trace: see `traces_of_inference`.
        self.scopes_begun -= 1;
        n.is_unrepeatable = false;
        self.infer_types(n, source, target);
        if self.end_scope(scope).is_ok()
            && n.visited.len() >= LEAST_PAIRS
            && !n.is_unrepeatable
            && !self.relation_too_complex
            && state(self) == before
            && let Some(instantiations) = self.instantiation_count.checked_sub(count)
            && (counts_all || instantiations == 0)
            && self.is_all_settled()
        {
            let memo = &mut self.known_inferences;
            let start = memo.known.len() as u32;
            let in_a_row = memo.found[first..].chunk_by(|a, b| a == b);
            memo.known.extend(in_a_row.map(|same| same[0]));
            let known = KnownInference {
                candidates: (start, memo.known.len() as u32),
                instantiations,
            };
            memo.calls.insert(call, known);
        }
    }
}
