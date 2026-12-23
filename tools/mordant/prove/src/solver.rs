//! Sends each goal to the solver and reports the goals that it doesn't prove.
mod search;

use crate::budget::{limited, spend};
use crate::obligations::{Fact, Goal, GoalKind, Obligations, Termination};
use crate::smt::{Printer, sort_name};
use crate::term::{FALSE, Op, Sort, TRUE, Term};
use crate::triggers::split_forall;
use crate::{Options, Refusal, RefusalKind};
use std::collections::{BTreeMap, HashMap, HashSet, VecDeque};
use std::io::{BufRead, BufReader, Write};
use std::path::PathBuf;
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::mpsc::{Receiver, channel};
use std::sync::{Condvar, Mutex};
use std::time::{Duration, Instant};

/// The checks for candidate invariants of a function without attributes. After that, none are inferred.
const MAX_CANDIDATE_CHECKS: usize = 150;
const COMMON: &str =
    "(set-option :auto_config false)\n(set-option :smt.mbqi false)\n(set-option :smt.case_split 3)
(set-option :smt.qi.max_instances 50000)
(set-option :smt.qi.eager_threshold 20)\n(set-option :smt.delay_units true)\n(set-option :timeout 30000)\n(set-option :memory_max_size 2048)\n";
/// The same for each attempt.
const CONTRADICTION_RLIMIT: u64 = 15_625;
const QUICK: &str = "(set-option :smt.arith.nl false)\n";
const STRONG: &str = "(set-option :smt.arith.nl true)\n(set-option :smt.random_seed 1)\n";
const DEEP: &str = "(set-option :smt.arith.nl true)\n(set-option :smt.qi.eager_threshold 100)\n";
const RESEEDED: &str = "(set-option :smt.arith.nl false)\n(set-option :smt.random_seed 2)\n";
const LAST: &str = "(set-option :smt.arith.nl true)\n(set-option :smt.random_seed 3)\n";
/// How long to wait for a line from a solver that ignores its own timeout.
const TIMEOUT: Duration = Duration::from_secs(40);
/// The number of goals for one solver process.
const GOALS_PER_PROCESS: usize = 40;
/// How many fields of a value are searched for lists.
const MOST_PLACES: usize = 500;
const END_MARKER: &str = "-end-";

/// Other versions find different proofs and have different bugs.
pub fn pinned_version() -> &'static str {
    let (_, pin) = (include_str!("../../z3.txt").split_once("\nz3-solver=="))
        .expect("z3.txt pins the package");
    // The package has one more number than the program.
    let package = pin.split(' ').next().and_then(|it| it.rsplit_once('.'));
    package.expect("z3.txt names a version").0
}

/// The macOS build adds a hash after the number.
fn is_pinned(version: &str) -> bool {
    version.split(['"', ' ']).nth(2) == Some(pinned_version())
}

#[derive(Clone, PartialEq, Eq)]
enum Answer {
    Proved,
    Unproved,
    ResourceLimit,
    SolverError(String),
}

/// The number of solvers that work on a part of a function's goals.
static HELPERS: (Mutex<usize>, Condvar) = (Mutex::new(0), Condvar::new());

struct Permit;

impl Permit {
    fn wait(limit: usize) -> Permit {
        let is_full = |count: &mut usize| *count >= limit.max(1);
        *HELPERS
            .1
            .wait_while(HELPERS.0.lock().unwrap(), is_full)
            .unwrap() += 1;
        Permit
    }
}

impl Drop for Permit {
    fn drop(&mut self) {
        *HELPERS.0.lock().unwrap() -= 1;
        HELPERS.1.notify_one();
    }
}

struct Session {
    program: PathBuf,
    /// Everything sent to the solver, except queries.
    history: String,
    solver: Option<(Child, ChildStdin, Receiver<String>)>,
    log: Option<String>,
    /// The resources that the process has counted.
    used: u64,
    /// After an error the push/pop scopes may be wrong, so no later answer counts as a proof.
    solver_error: Option<String>,
    path: Vec<Term>,
    /// For each fact, the length of the path when it was asserted.
    asserted: Vec<Option<usize>>,
}

impl Session {
    fn start(options: &Options, preamble: &str, mode: &str) -> Session {
        let (program, log) = (
            options.solver.clone(),
            options.smt_dir.as_ref().map(|_| String::new()),
        );
        let mut session = Session {
            program,
            history: String::new(),
            solver: None,
            log,
            used: 0,
            solver_error: None,
            path: vec![],
            asserted: vec![],
        };
        session.restart(&format!("{COMMON}{mode}{preamble}"));
        session
    }

    fn stop(&mut self) {
        if let Some((mut child, ..)) = self.solver.take() {
            _ = child.kill();
            _ = child.wait();
        }
    }

    fn restart(&mut self, history: &str) {
        self.stop();
        self.used = 0;
        let mut command = Command::new(&self.program);
        match command
            .arg("-in")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
        {
            Err(why) => self.solver_error = Some(format!("couldn't start it ({why})")),
            Ok(mut child) => {
                let (input, lines) = (
                    child.stdin.take().unwrap(),
                    BufReader::new(child.stdout.take().unwrap()).lines(),
                );
                let (sender, output) = channel();
                std::thread::spawn(move || {
                    lines
                        .map_while(Result::ok)
                        .try_for_each(|it| sender.send(it))
                });
                self.solver = Some((child, input, output));
            }
        }
        let version = self.ask("(get-info :version)\n").concat();
        if !is_pinned(&version) {
            self.solver_error.get_or_insert(format!(
                "it reports {version}, but version {} is required",
                pinned_version()
            ));
        }
        self.send(history);
    }

    fn ask(&mut self, text: &str) -> Vec<String> {
        spend(1_000 + 2 * text.len() as u64);
        if let Some(log) = &mut self.log {
            log.push_str(text);
        }
        if let (Some((_, input, output)), None) = (&mut self.solver, &self.solver_error)
            && writeln!(input, "{text}(echo \"{END_MARKER}\")").is_ok()
        {
            let mut lines = vec![];
            while let Ok(line) = output.recv_timeout(TIMEOUT) {
                if line == END_MARKER {
                    return lines;
                }
                lines.push(line);
            }
        }
        self.solver_error
            .get_or_insert("it stopped responding".into());
        vec![]
    }

    /// Sends commands that print nothing. Any output is an error.
    fn send(&mut self, text: &str) {
        self.history += text;
        if let Some(line) = self.ask(text).into_iter().next() {
            self.solver_error.get_or_insert(line);
        }
    }

    fn check(&mut self, text: &str, rlimit: u64) -> Answer {
        let began = Instant::now();
        self.history += text;
        let mut lines = self.ask(&format!(
            "{text}(set-option :rlimit {rlimit})\n(check-sat)\n(set-option :rlimit 0)\n(get-info :rlimit)\n"
        ));
        let count = lines.pop().unwrap_or_default();
        let used: u64 = (count.trim_matches(|it: char| !it.is_ascii_digit()).parse()).unwrap_or(0);
        spend(20 * used.saturating_sub(std::mem::replace(&mut self.used, used)));
        let answer = match lines.iter().map(String::as_str).collect::<Vec<_>>()[..] {
            ["unsat"] => Answer::Proved,
            ["sat"] => Answer::Unproved,
            ["unknown"] => match self
                .ask("(get-info :reason-unknown)\n")
                .concat()
                .contains("incomplete")
            {
                true => Answer::Unproved,
                false => Answer::ResourceLimit,
            },
            _ => Answer::SolverError(self.solver_error.get_or_insert(lines.concat()).clone()),
        };
        if let Some(log) = &mut self.log {
            *log += &format!("; {lines:?} {count} in {:?}\n", began.elapsed());
        }
        // An interrupted search can leave the solver in a state where it answers incorrectly.
        if answer == Answer::ResourceLimit {
            let history = std::mem::take(&mut self.history);
            self.ask("(reset)\n");
            self.restart(&history);
        }
        self.solver_error
            .clone()
            .map_or(answer, Answer::SolverError)
    }

    /// The value in the model of the last check.
    fn value(&mut self, of: &str) -> Option<String> {
        let reply = self
            .ask(&format!("(eval {of} :completion true)\n"))
            .join(" ");
        (!reply.is_empty() && !reply.starts_with("(error")).then_some(reply)
    }
}

impl Drop for Session {
    fn drop(&mut self) {
        self.stop();
    }
}

type Remaining<'g> = (&'g Goal, Answer, String);

struct Verifier<'a> {
    printer: Printer,
    facts: Vec<Fact>,
    choices: BTreeMap<Term, (Term, Term)>,
    /// Checks that exhausted the solver in the search for the current input.
    failures: AtomicU32,
    inputs: Vec<(String, Term)>,
    surviving: Vec<bool>,
    candidate_checks_left: usize,
    /// The negation of each path condition.
    opposites: HashMap<Term, Term>,
    function: &'a str,
    options: &'a Options,
}

impl Verifier<'_> {
    fn name(&self, term: Term) -> &str {
        self.printer.name(term)
    }

    /// The goals of one pass must be sorted by the number of facts before them.
    fn begin_pass(&self, session: &mut Session, axioms: &[&str]) {
        session.send(&format!("(push)\n{}", axioms.concat()));
        session.asserted = vec![None; self.facts.len()];
    }

    fn end_pass(&self, session: &mut Session) {
        let depth = std::mem::take(&mut session.path).len();
        session.send(&format!("(pop {})\n", depth + 1));
    }

    /// The commands that assert the goal's path and the facts that apply there.
    fn script_for(&self, session: &mut Session, goal: &Goal) -> String {
        let common = session
            .path
            .iter()
            .zip(&goal.path)
            .take_while(|it| it.0 == it.1)
            .count();
        let mut text = String::new();
        if common < session.path.len() {
            text += &format!("(pop {})\n", session.path.len() - common);
            session.path.truncate(common);
            session
                .asserted
                .iter_mut()
                .for_each(|it| *it = it.filter(|&depth| depth <= common));
        }
        assert!(
            session.asserted[goal.facts..].iter().all(Option::is_none),
            "a fact from after this goal was already asserted"
        );
        let opposites: Vec<Term> = goal.path.iter().map(|it| self.opposites[it]).collect();
        for depth in common..=goal.path.len() {
            if depth > common {
                text += &format!("(push)\n(assert {})\n", self.name(goal.path[depth - 1]));
                session.path.push(goal.path[depth - 1]);
            }
            for at in 0..goal.facts {
                let fact = &self.facts[at];
                if session.asserted[at].is_some()
                    || fact.candidate.is_some_and(|it| !self.surviving[it])
                {
                    continue;
                }
                let open: Vec<Term> = fact
                    .path
                    .iter()
                    .copied()
                    .filter(|it| !session.path.contains(it))
                    .collect();
                if !open.is_empty()
                    && (depth < goal.path.len() || open.iter().any(|it| opposites.contains(it)))
                {
                    continue;
                }
                let claim = self.name(fact.claim);
                let tests: Vec<&str> = open.into_iter().map(|it| self.name(it)).collect();
                text += &match tests.is_empty() {
                    true => format!("(assert {claim})\n"),
                    false => format!("(assert (=> (and {}) {claim}))\n", tests.join(" ")),
                };
                session.asserted[at] = Some(depth);
            }
        }
        text
    }

    /// Doesn't pop the scope of the claim, so that the model can be queried.
    fn open_check(
        &self,
        session: &mut Session,
        goal: &Goal,
        claims: &[Term],
        rlimit: u64,
    ) -> Answer {
        let script = self.script_for(session, goal);
        let claims: Vec<&str> = claims.iter().map(|&it| self.name(it)).collect();
        session.check(
            &format!(
                "; {}\n{script}(push)\n(assert (not (and {})))\n",
                goal.message.replace('\n', " "),
                claims.join(" ")
            ),
            rlimit,
        )
    }

    /// One pass over the goals of candidate invariants.
    /// A model may break axioms that were not instantiated, so it refutes candidates only if `is_quick`.
    fn try_candidates(
        &mut self,
        session: &mut Session,
        candidates: &[(&Goal, usize)],
        axioms: &[&str],
        is_quick: bool,
    ) {
        let rlimit = self.options.rlimit / 8;
        self.begin_pass(session, axioms);
        for group in candidates
            .chunk_by(|one, other| one.0.path == other.0.path && one.0.facts == other.0.facts)
        {
            let mut group: Vec<_> = group.iter().filter(|it| self.surviving[it.1]).collect();
            while !group.is_empty() {
                self.candidate_checks_left = self.candidate_checks_left.saturating_sub(1);
                if self.candidate_checks_left == 0 {
                    self.surviving.fill(false);
                    break;
                }
                let claims: Vec<Term> = group.iter().map(|it| it.0.claim).collect();
                // A search for a contradiction uses up any limit where there is none.
                let rlimit = if claims == [FALSE] {
                    CONTRADICTION_RLIMIT
                } else {
                    rlimit
                };
                let answer = self.open_check(session, group[0].0, &claims, rlimit);
                if answer == Answer::ResourceLimit && claims != [FALSE] {
                    self.candidate_checks_left = self.candidate_checks_left.saturating_sub(9);
                }
                let mut is_false =
                    |it: &Term| session.value(self.name(*it)).as_deref() == Some("false");
                let refuted: Vec<bool> = claims
                    .iter()
                    .map(|it| is_quick && answer == Answer::Unproved && is_false(it))
                    .collect();
                session.send("(pop)\n");
                if answer == Answer::Proved {
                    break;
                }
                if claims.len() == 1 {
                    self.surviving[group[0].1] = false;
                } else if refuted.contains(&true) {
                    group
                        .iter()
                        .zip(&refuted)
                        .for_each(|(it, refuted)| self.surviving[it.1] &= !refuted);
                } else {
                    self.candidate_checks_left =
                        (self.candidate_checks_left).saturating_sub(group.len());
                    for (goal, candidate) in group.drain(..) {
                        self.surviving[*candidate] &=
                            self.open_check(session, goal, &[goal.claim], rlimit) == Answer::Proved;
                        session.send("(pop)\n");
                    }
                }
                group.retain(|it| self.surviving[it.1]);
            }
        }
        self.end_pass(session);
    }

    /// Drops candidates until the rest are inductive together. With `is_quick`, those without
    /// functions or quantifiers are checked without the axioms.
    fn drop_candidates(&mut self, session: &mut Session, goals: &[Goal], is_quick: bool) {
        let definitions = self.printer.definitions.clone();
        let asked = goals.iter().filter(|it| it.claim != TRUE);
        let candidates = asked.filter_map(|it| {
            if let GoalKind::Candidate(candidate) = it.kind {
                Some((it, candidate))
            } else {
                None
            }
        });
        let (plain, others): (Vec<_>, Vec<_>) =
            candidates.partition(|it| is_quick && self.is_plain(it.0.claim));
        self.surviving.fill(true);
        loop {
            let before = self.surviving.clone();
            self.try_candidates(session, &plain, &[], is_quick);
            if before == self.surviving {
                self.try_candidates(session, &others, &[&definitions], is_quick);
            }
            if before == self.surviving {
                return;
            }
        }
    }

    fn is_plain(&self, claim: Term) -> bool {
        let (mut seen, mut todo) = (HashSet::from([claim]), vec![claim]);
        while let Some(term) = todo.pop() {
            let node = self.printer.terms.node(term);
            if matches!(node.op, Op::Apply(_) | Op::Forall) {
                return false;
            }
            todo.extend(node.args.iter().filter(|&&it| seen.insert(it)));
        }
        true
    }

    /// The counterexample of the last check, or one with short lists if there is one.
    fn short_counterexample(&self, session: &mut Session) -> String {
        let first = self.input(session);
        let mut lengths = vec![];
        for &(_, term) in &self.inputs {
            self.lengths_in(
                self.name(term),
                self.printer.terms.sort(term),
                3,
                &mut lengths,
            );
        }
        let limits: String = lengths
            .iter()
            .map(|it| format!("(assert (<= {it} 4))\n"))
            .collect();
        let is_open = !limits.is_empty()
            && session.check(&format!("(push)\n{limits}"), self.options.rlimit / 8)
                == Answer::Unproved;
        let input = if is_open { self.input(session) } else { first };
        session.send(if limits.is_empty() { "" } else { "(pop)\n" });
        input
    }

    fn lengths_in(&self, of: &str, sort: Sort, depth: u32, lengths: &mut Vec<String>) {
        let mut todo = VecDeque::from([(of.to_string(), sort, depth)]);
        for _ in 0..MOST_PLACES {
            match todo.pop_front() {
                Some((of, sort @ Sort::List(_), _)) => {
                    lengths.push(format!("(len{} {of})", sort_name(sort)));
                }
                Some((of, Sort::Data(data), depth @ 1..)) => {
                    let cases = &self.printer.terms.data[data as usize].cases;
                    for (case, it) in cases.iter().enumerate() {
                        for (at, part) in it.parts.iter().enumerate() {
                            let of = format!("(p{data}_{case}_{at} {of})");
                            todo.push_back((of, part.1, depth - 1));
                        }
                    }
                }
                _ => {}
            }
        }
    }

    fn input(&self, session: &mut Session) -> String {
        let mut asserted = vec![];
        for &(ref name, term) in &self.inputs {
            let of = self.name(term);
            asserted.push(format!(
                "{name} = {}",
                self.format_value(session, of, self.printer.terms.sort(term), 4)
            ));
        }
        asserted.join(", ")
    }

    fn format_value(&self, session: &mut Session, of: &str, sort: Sort, depth: u32) -> String {
        let unknown = || "_".to_string();
        match sort {
            Sort::Bool => session.value(of).unwrap_or_else(unknown),
            Sort::Int => session
                .value(of)
                .map_or_else(unknown, |it| it.replace("(- ", "-").replace(')', "")),
            Sort::List(_) if depth > 0 => {
                let list = sort_name(sort);
                let Some(count) = session
                    .value(&format!("(len{list} {of})"))
                    .and_then(|it| it.parse::<u128>().ok())
                else {
                    return unknown();
                };
                let item = self.printer.terms.item_sort(sort);
                let mut items: Vec<String> = (0..count.min(8))
                    .map(|at| {
                        self.format_value(
                            session,
                            &format!("(at{list} {of} {at})"),
                            item,
                            depth - 1,
                        )
                    })
                    .collect();
                items.extend((count > 8).then(|| format!(".. {count} items")));
                format!("[{}]", items.join(", "))
            }
            Sort::Data(data) if depth > 0 => {
                let cases = &self.printer.terms.data[data as usize].cases;
                let mut is = |case| {
                    session
                        .value(&format!("((_ is c{data}_{case}) {of})"))
                        .as_deref()
                        == Some("true")
                };
                let Some(case) = (0..cases.len()).find(|&it| is(it)) else {
                    return unknown();
                };
                let (name, parts) = (&cases[case].name, &cases[case].parts);
                let has_names = parts.iter().any(|it| {
                    !it.0.starts_with(|it: char| it.is_ascii_digit()) && !it.0.is_empty()
                });
                let mut asserted = vec![];
                for (at, (name, sort)) in parts.iter().enumerate() {
                    let part = self.format_value(
                        session,
                        &format!("(p{data}_{case}_{at} {of})"),
                        *sort,
                        depth - 1,
                    );
                    asserted.push(if has_names {
                        format!("{name}: {part}")
                    } else {
                        part
                    });
                }
                match (asserted.is_empty() && !name.is_empty(), has_names) {
                    (true, _) => name.clone(),
                    (_, true) => format!("{name} {{ {} }}", asserted.join(", ")),
                    _ => format!("{name}({})", asserted.join(", ")),
                }
            }
            _ => unknown(),
        }
    }

    /// The goals that remain, each with a counterexample if the solver has one.
    fn pass<'g>(
        &self,
        session: &mut Session,
        goals: &[&'g Goal],
        axioms: &[&str],
        rlimit: u64,
    ) -> Vec<Remaining<'g>> {
        let mut left = vec![];
        self.begin_pass(session, axioms);
        for &goal in goals {
            // After a failure at the full limit the function is likely to be rejected, so later
            // goals get a lower limit.
            let already_failed = rlimit == self.options.rlimit && !left.is_empty();
            let answer = self.open_check(
                session,
                goal,
                &[goal.claim],
                rlimit / if already_failed { 8 } else { 1 },
            );
            let input = if answer == Answer::Unproved {
                self.short_counterexample(session)
            } else {
                String::new()
            };
            session.send("(pop)\n");
            let answer = session
                .solver_error
                .clone()
                .map_or(answer, Answer::SolverError);
            if answer != Answer::Proved {
                left.push((goal, answer, input));
            }
        }
        self.end_pass(session);
        left
    }

    fn start(&self, mode: &str) -> Session {
        Session::start(self.options, &self.printer.preamble, mode)
    }

    fn dump(&self, session: &Session, part: &str) {
        if let (Some(folder), Some(log)) = (&self.options.smt_dir, &session.log) {
            let file = folder.join(format!("{}{part}.smt2", self.function));
            if let Err(err) = std::fs::write(&file, log) {
                eprintln!("mordant: could not write {}: {err}", file.display());
            }
        }
    }

    /// Retries with increasing limits, because restarting a stuck search is faster than waiting for
    /// it.
    fn prove_with_retries<'g>(
        &self,
        goals: &[&'g Goal],
        session: &mut Session,
        part: &str,
    ) -> Vec<Remaining<'g>> {
        let (definitions, slow_axioms, rlimit) = (
            &self.printer.definitions[..],
            &self.printer.slow_axioms[..],
            self.options.rlimit,
        );
        let mut left = self.pass(session, goals, &[definitions], rlimit / 8);
        let mut open: Vec<Remaining> = vec![];
        for (mode, rlimit) in [
            (QUICK, rlimit / 8),
            (STRONG, rlimit / 8),
            (RESEEDED, rlimit / 4),
            (LAST, rlimit),
        ] {
            let should_retry = |it: &Remaining| match it.1 {
                Answer::Unproved => {
                    mode == QUICK && !slow_axioms.is_empty()
                        || mode == STRONG && self.printer.is_nonlinear
                }
                Answer::ResourceLimit => mode != QUICK,
                _ => false,
            };
            let again: Vec<Remaining> = left.extract_if(.., |it| should_retry(it)).collect();
            if again.is_empty() {
                continue;
            }
            let goals: Vec<&Goal> = again.iter().map(|it| it.0).collect();
            let mut new = (mode != QUICK).then(|| self.start(mode));
            left.extend(self.pass(
                new.as_mut().unwrap_or(session),
                &goals,
                &[definitions, slow_axioms],
                rlimit,
            ));
            left.sort_by_key(|it| it.0.facts);
            open.extend(again.into_iter().filter(|it| it.1 == Answer::Unproved));
            new.iter()
                .for_each(|it| self.dump(it, &format!("{part}.again{rlimit}")));
        }
        // A counterexample is more useful than a resource-limit result.
        for it in left.iter_mut().filter(|it| it.1 == Answer::ResourceLimit) {
            *it = open
                .iter()
                .rfind(|one| std::ptr::eq(one.0, it.0))
                .unwrap_or(it)
                .clone();
        }
        left
    }

    /// How goals are divided among solver processes doesn't depend on the number of cores.
    fn prove_all<'g>(&self, goals: &[&'g Goal], first: &mut Session) -> Vec<Remaining<'g>> {
        let mut parts = goals.chunks(GOALS_PER_PROCESS).enumerate();
        let Some((_, own)) = parts.next() else {
            return vec![];
        };
        std::thread::scope(|scope| {
            let apart = |(number, part): (usize, &[&'g Goal])| {
                let _permit = Permit::wait(self.options.jobs);
                let (mut session, name) = (self.start(QUICK), format!(".{number}"));
                let left = self.prove_with_retries(part, &mut session, &name);
                self.dump(&session, &name);
                left
            };
            let others: Vec<_> = parts
                .map(|it| scope.spawn(move || limited(self.function, || apart(it))))
                .collect();
            let mut left = self.prove_with_retries(own, first, "");
            for it in others {
                left.extend(it.join().unwrap().unwrap_or_else(|| {
                    spend(u64::MAX);
                    vec![]
                }));
            }
            left
        })
    }
}

pub fn verify(obligations: Obligations, function: &str, options: &Options) -> Vec<Refusal> {
    let Obligations {
        mut terms,
        facts,
        mut goals,
        candidates,
        terminations,
        inputs,
    } = obligations;
    for at in 0..goals.len() {
        let parts = split_forall(&mut terms, goals[at].claim)
            .filter(|_| goals[at].kind == GoalKind::Required);
        for (number, claim) in parts.into_iter().flatten().enumerate() {
            if number > 0 {
                goals.push(goals[at].clone());
            }
            let part = if number > 0 { goals.len() - 1 } else { at };
            goals[part].claim = claim;
        }
    }
    goals.sort_by_key(|it| it.facts);
    let opposites = goals
        .iter()
        .flat_map(|it| &it.path)
        .map(|&it| (it, terms.not(it)))
        .collect();
    let searched = goals.iter().filter(|it| it.kind == GoalKind::Reachable);
    let assumed = &facts[..searched.map(|it| it.facts).max().unwrap_or(0)];
    let searched = goals.iter().filter(|it| it.kind == GoalKind::Reachable);
    let claims = assumed
        .iter()
        .flat_map(|it| it.path.iter().chain([&it.claim]));
    let claims = claims.chain(searched.flat_map(|it| &it.path));
    let choices = search::choices(&mut terms, claims.copied().collect());
    let chosen: Vec<Term> = choices.values().flat_map(|it| [it.0, it.1]).collect();
    let is_of_trusted_call =
        |it: &Termination| !it.candidates.is_empty() && it.never_returns.is_some();
    let mut verifier = Verifier {
        choices,
        failures: AtomicU32::new(0),
        printer: Printer::new(terms),
        facts,
        inputs,
        surviving: vec![true; candidates],
        candidate_checks_left: match terminations.iter().all(is_of_trusted_call) {
            true => MAX_CANDIDATE_CHECKS,
            false => usize::MAX,
        },
        opposites,
        function,
        options,
    };
    let needs_check = |it: &&Goal| it.claim != TRUE || it.kind == GoalKind::Reachable;
    let refusal = |kind, at, clause, message, input| Refusal {
        kind,
        at,
        clause,
        message,
        input,
        calls: vec![],
    };
    let may_not_terminate = |verifier: &Verifier, it: &Termination| {
        !it.candidates
            .iter()
            .any(|&candidate| verifier.surviving[candidate])
            && it.never_returns.is_none_or(|it| verifier.surviving[it])
    };
    let mut refusals = vec![];
    if let Some(first) = goals.iter().find(needs_check) {
        let of_facts = verifier
            .facts
            .iter()
            .flat_map(|it| it.path.iter().chain([&it.claim]));
        let of_goals = goals
            .iter()
            .flat_map(|it| it.path.iter().chain([&it.claim]));
        let all = of_facts
            .chain(of_goals)
            .chain(&chosen)
            .chain(verifier.inputs.iter().map(|it| &it.1));
        all.for_each(|&it| verifier.printer.define(it));
        for list in 0..verifier.printer.terms.lists.len() {
            verifier
                .printer
                .list_operation(Op::Length, Sort::List(list as u32), 0);
        }
        let mut session = verifier.start(QUICK);
        let asked: Vec<&Goal> = goals
            .iter()
            .filter(needs_check)
            .filter(|it| it.kind == GoalKind::Required)
            .collect();
        // Inferring loop invariants is slow, and a caller often doesn't need them.
        verifier.surviving.fill(false);
        let definitions = [&verifier.printer.definitions[..]];
        let mut left = vec![];
        if candidates == 0
            || !terminations.is_empty()
            || !(verifier.pass(&mut session, &asked, &definitions, options.rlimit / 8)).is_empty()
        {
            verifier.drop_candidates(&mut session, &goals, true);
            if verifier.candidate_checks_left > 0 || terminations.is_empty() {
                left = verifier.prove_all(&asked, &mut session);
            }
        }
        if candidates > 0
            && (!left.is_empty()
                || terminations
                    .iter()
                    .any(|it| may_not_terminate(&verifier, it)))
        {
            let survived = verifier.surviving.clone();
            verifier.drop_candidates(&mut session, &goals, false);
            verifier
                .surviving
                .iter_mut()
                .zip(&survived)
                .for_each(|(now, before)| *now |= before);
            if verifier.surviving != survived {
                let mut again: Vec<&Goal> = left.iter().map(|it| it.0).collect();
                again.sort_by_key(|it| it.facts);
                left = verifier.prove_all(&again, &mut session);
            }
        }
        for goal in goals.iter().filter(|it| it.kind == GoalKind::Reachable) {
            verifier.failures.store(0, Ordering::Relaxed);
            let mut answer = verifier.find_input(&mut session, goal);
            for mode in [STRONG, DEEP] {
                if answer == Answer::Unproved && (mode == DEEP || verifier.printer.is_nonlinear) {
                    let mut session = verifier.start(mode);
                    answer = verifier.find_input(&mut session, goal);
                    verifier.dump(&session, &format!(".input{}{}", goal.facts, mode.len()));
                }
            }
            if answer != Answer::Proved {
                left.push((goal, answer, String::new()));
            }
        }
        verifier.dump(&session, "");
        for (goal, answer, input) in left {
            let (kind, message) = match answer {
                Answer::SolverError(reply) => (
                    RefusalKind::SolverError,
                    format!("z3 failed, so this isn't proved: {reply}"),
                ),
                Answer::ResourceLimit => (RefusalKind::ResourceLimit, goal.message.clone()),
                _ => (RefusalKind::NotProved, goal.message.clone()),
            };
            refusals.push(refusal(kind, goal.at, goal.clause, message, input));
        }
        if verifier.candidate_checks_left == 0 && !terminations.is_empty() {
            refusals.push(refusal(
                RefusalKind::ResourceLimit,
                first.at,
                None,
                "this function has too many loops and calls. Split it".into(),
                String::new(),
            ));
        }
        if let Some(reply) = session.solver_error.clone().filter(|_| refusals.is_empty()) {
            refusals.push(refusal(
                RefusalKind::SolverError,
                first.at,
                None,
                format!("z3 failed, so this isn't proved: {reply}"),
                String::new(),
            ));
        }
    }
    for termination in terminations
        .iter()
        .filter(|it| may_not_terminate(&verifier, it))
    {
        refusals.push(refusal(
            match termination.never_returns {
                Some(_) => RefusalKind::Vacuous,
                None => RefusalKind::NotProved,
            },
            termination.at,
            None,
            match termination.never_returns {
                Some(_) if termination.candidates.is_empty() => {
                    "this function never returns".into()
                }
                Some(_) => "no result of this trusted call satisfies its `ensures`".into(),
                None => "this loop may not terminate. Add `#[mordant::decreases(..)]`".into(),
            },
            String::new(),
        ));
    }
    refusals
}

#[cfg(test)]
mod tests;
