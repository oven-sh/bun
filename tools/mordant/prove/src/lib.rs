//! Verifies the contracts of functions: turns each body into proof obligations and checks them with
//! an SMT solver.
#![cfg_attr(
    mordant,
    allow(
        wildcard_over_own_enum,
        reason = "each operation matches the few shapes that it supports"
    ),
    allow(
        arg_named_like_other_param,
        reason = "negating or mirroring a formula swaps its operands"
    ),
    allow(
        tested_then_unwrapped,
        tested_then_indexed,
        tested_then_asserted,
        narrowed_two_ways,
        reason = "a term's sort isn't part of its Rust type"
    ),
    allow(
        parallel_vecs,
        field_valid_only_when,
        tuple_wants_struct,
        reason = "tables are indexed by ids that the driver assigns"
    )
)]
mod arrays;
mod big;
mod bits;
pub mod budget;
mod builtins;
mod cache;
mod callers;
mod calls;
mod cells;
mod drops;
mod evaluate;
mod graph;
mod intrinsics;
pub mod ir;
mod lists;
mod loops;
mod numbers;
mod obligations;
mod run;
mod smt;
mod solver;
mod sorts;
mod term;
mod triggers;
mod unrolled;
mod value;

pub use cache::Cache;
use calls::Generated;
use ir::{FnId, Function, Program, SpanId};
use std::path::PathBuf;
use std::sync::Mutex;
use std::sync::atomic::{AtomicUsize, Ordering};

pub use solver::pinned_version as solver_version;

const RETRY_RLIMIT_DIVISOR: u64 = 8;

#[derive(Clone)]
pub struct Options {
    pub solver: PathBuf,
    /// The largest resource limit for one solver check.
    pub rlimit: u64,
    pub jobs: usize,
    /// Where to save the SMT scripts, if anywhere.
    pub smt_dir: Option<PathBuf>,
    /// The results of earlier runs.
    pub cache: Option<Cache>,
}

pub struct Verdict {
    pub function: FnId,
    /// Empty if it is proved.
    pub refusals: Vec<Refusal>,
    pub goals: usize,
    /// How many of them were proved without the solver.
    pub evaluated: usize,
    pub assumptions: Vec<String>,
}

pub struct Refusal {
    pub kind: RefusalKind,
    pub at: SpanId,
    pub clause: Option<SpanId>,
    pub message: String,
    /// A counterexample, or empty if there is none.
    pub input: String,
    /// The calls that lead to an unsupported construct, outermost first.
    pub calls: Vec<String>,
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum RefusalKind {
    NotProved,
    /// The assumptions contradict each other.
    Vacuous,
    ResourceLimit,
    SolverError,
    /// A construct that the prover does not support.
    Unsupported,
}

/// Verifies the roots, and the local contracts and recursive definitions that they depend on.
pub fn check(program: &Program, roots: &[FnId], options: &Options) -> Vec<Verdict> {
    let graph = graph::Graph::of(program);
    let mut all = graph.to_verify(program, roots);
    let (next, verdicts) = (AtomicUsize::new(0), Mutex::new(vec![]));
    loop {
        let (count, also_verify) = (all.len(), Mutex::new(vec![]));
        std::thread::scope(|scope| {
            for _ in 0..options.jobs.max(1) {
                let work = || {
                    budget::limit_stack(240 << 20);
                    while let Some(&function) = all.get(next.fetch_add(1, Ordering::Relaxed)) {
                        let verdict =
                            verify(program, &graph, &all, function, &also_verify, options);
                        verdicts.lock().unwrap().push(verdict);
                    }
                };
                std::thread::Builder::new()
                    .stack_size(256 << 20)
                    .spawn_scoped(scope, work)
                    .unwrap();
            }
        });
        let more = graph.to_verify(program, &also_verify.into_inner().unwrap());
        all.extend(
            more.into_iter()
                .filter(|it| !all.contains(it))
                .collect::<Vec<_>>(),
        );
        if all.len() == count {
            break;
        }
        next.store(count, Ordering::Relaxed);
    }
    let mut verdicts = verdicts.into_inner().unwrap();
    verdicts.sort_by_key(|it| it.function);
    verdicts
}

fn refusals(obligations: obligations::Obligations, name: &str, options: &Options) -> Vec<Refusal> {
    let key = options
        .cache
        .as_ref()
        .map(|it| it.key(&obligations, options.rlimit));
    if key.as_ref().is_some_and(|it| it.was_proved()) {
        return vec![];
    }
    let refusals = solver::verify(obligations, name, options);
    if let (Some(key), true) = (key, refusals.is_empty()) {
        key.store();
    }
    refusals
}

fn verify(
    program: &Program,
    graph: &graph::Graph,
    all: &[FnId],
    function: FnId,
    also_verify: &Mutex<Vec<FnId>>,
    options: &Options,
) -> Verdict {
    let unsupported = |at, message, calls| Refusal {
        kind: RefusalKind::Unsupported,
        at,
        clause: None,
        message,
        input: String::new(),
        calls,
    };
    let Function { name, path, at, .. } = &program.fns[function];
    let prepare = |is_retry| {
        let mut found = calls::obligations(program, graph, all, function, is_retry)?;
        let goals = found.obligations.goals.len();
        let evaluated = budget::limited(path, || evaluate::decide(&mut found.obligations));
        Ok((found, goals, evaluated.ok_or(run::too_large(*at))?))
    };
    let decide = |prepared, options| match prepared {
        Ok((found, goals, evaluated)) => {
            let found: Generated = found;
            also_verify.lock().unwrap().extend(found.also_verify);
            Verdict {
                function,
                refusals: budget::limited(path, || refusals(found.obligations, name, options))
                    .unwrap_or_else(|| vec![unsupported(*at, budget::TOO_LARGE.into(), vec![])]),
                goals,
                evaluated,
                assumptions: found.assumptions,
            }
        }
        Err(run::Unsupported { at, what, calls }) => Verdict {
            function,
            refusals: vec![unsupported(at, what, calls)],
            goals: 0,
            evaluated: 0,
            assumptions: vec![],
        },
    };
    let is_cached = |it: &Generated, options: &Options| {
        (options.cache.as_ref())
            .is_some_and(|cache| cache.key(&it.obligations, options.rlimit).was_proved())
    };
    let limited = &Options {
        rlimit: options.rlimit / RETRY_RLIMIT_DIVISOR,
        ..options.clone()
    };
    let result = std::panic::catch_unwind(|| {
        let first = prepare(false);
        let may_retry = match &first {
            Ok(it) => it.0.may_retry && !is_cached(&it.0, options),
            Err(_) => graph.role(function) != graph::Role::Inlined,
        };
        let second = match may_retry.then(|| prepare(true).ok()).flatten() {
            Some(it) if is_cached(&it.0, limited) => return decide(Ok(it), limited),
            it => it,
        };
        let first = decide(first, options);
        let is_vacuous = |it: &Refusal| it.kind == RefusalKind::Vacuous;
        let is_decided = |it: &Refusal| it.kind == RefusalKind::NotProved || is_vacuous(it);
        (second.filter(|_| !first.refusals.is_empty() && !first.refusals.iter().any(is_vacuous)))
            .map(|it| decide(Ok(it), limited))
            .filter(|it| it.refusals.iter().all(is_decided))
            .unwrap_or(first)
    });
    result.unwrap_or_else(|_| {
        let refusals = vec![unsupported(
            *at,
            "internal error in the prover, so this function isn't proved. Please report it"
                .to_string(),
            vec![],
        )];
        Verdict {
            function,
            refusals,
            goals: 0,
            evaluated: 0,
            assumptions: vec![],
        }
    })
}
