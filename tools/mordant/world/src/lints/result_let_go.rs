use super::Config;
use super::failure_as_success::{can_fail, error_of};
use crate::flow::{Graph, Origin, Origins};
use crate::ir::*;
use crate::owners::known::RESULT;
use crate::{FastMap, FastSet, Finding, Lint, Location, Pass, Patterns, World};

/// Nothing looks at the `Result` of a call whose error is one of `let-go-errors`.
///
/// - It goes to `let _ =`, `_ =`, `drop` or a name that is never read.
/// - It comes from one of `input-parsers` and goes to `.ok()`, so bad input counts as no input.
///
/// Quiet for `best-effort-fns`, for a function that only returns `Ok`, in `Drop::drop`, for a name
/// that keeps a guard alive, behind an `inspect_err`, `map_err` or `or_else` that reads the
/// error, and where every way from the call returns an `Err` already.
pub const LINT: Lint = Lint {
    name: "result_let_go",
    group: "errors",
    summary: "nothing looks at the `Result` of a call",
};

/// Like `result_let_go`, for a call of one of `writing-fns` or of a function that calls one:
/// what follows takes the change as made. It also looks into `Drop::drop`, where such a call
/// finishes the work of a guard.
pub const WRITE: Lint = Lint {
    name: "failed_write_let_go",
    group: "errors",
    summary: "nothing looks at whether a change of files or data failed",
};

pub const LINTS: &[Lint] = &[LINT, WRITE];

pub struct ResultLetGo<'a> {
    pub config: &'a Config,
    /// One finding for each call, also if only some targets take it for a write.
    pub found: FastMap<Location, Finding>,
}

/// A list of names with its exceptions.
struct Listed<'a>(&'a Patterns, Patterns);

impl<'a> Listed<'a> {
    fn new(patterns: &'a Patterns) -> Self {
        Listed(patterns, patterns.negated())
    }

    fn has(&self, path: &str) -> bool {
        self.0.matches(path) && !self.1.matches(path)
    }
}

#[derive(Clone, Copy)]
enum Use {
    /// The whole value goes to another local.
    MovedTo(Local),
    /// The whole value is the first argument of this function.
    GivenTo(Def),
    Read,
}

fn uses(body: &Body) -> Vec<Vec<Use>> {
    let mut uses = vec![Vec::new(); body.locals.len()];
    let mut add = |place: &Place, whole: Use| {
        let is_whole = place.as_local().is_some();
        uses[place.local as usize].push(if is_whole { whole } else { Use::Read });
    };
    for data in &body.blocks {
        for stmt in &data.stmts {
            let how = match &stmt.kind {
                StmtKind::Assign(to, Rvalue::Use(_)) => {
                    (to.as_local().filter(|&it| it != RETURN)).map_or(Use::Read, Use::MovedTo)
                }
                _ => Use::Read,
            };
            if let StmtKind::Assign(_, value) = &stmt.kind
                && let Some(place) = value.place()
            {
                add(place, Use::Read);
            }
            let operands = stmt.kind.operands();
            (operands.iter().filter_map(|it| it.place())).for_each(|it| add(it, how));
        }
        let first = match &data.term {
            Term::Call { callee, args, .. } => args.first().zip(callee.named()),
            _ => None,
        };
        for operand in data.term.operands() {
            let given = first.filter(|it| std::ptr::eq(it.0, operand));
            let how = given.map_or(Use::Read, |it| Use::GivenTo(it.1));
            operand.place().into_iter().for_each(|it| add(it, how));
        }
    }
    uses
}

struct Look<'a> {
    world: &'a World,
    func: &'a Func,
    body: &'a Body,
    uses: Vec<Vec<Use>>,
}

impl<'a> Look<'a> {
    /// The paths of the functions that get the value, or `None` if anything else reads it.
    fn takers(&self, start: Local) -> Option<Vec<&str>> {
        let (mut queue, mut seen, mut takers) = (vec![start], vec![start], Vec::new());
        while let Some(local) = queue.pop() {
            for &it in &self.uses[local as usize] {
                match it {
                    Use::MovedTo(to) if seen.contains(&to) => {}
                    Use::MovedTo(to) => {
                        seen.push(to);
                        queue.push(to);
                    }
                    Use::GivenTo(callee) => takers.push(self.world.path(callee)),
                    Use::Read => return None,
                }
            }
        }
        Some(takers)
    }

    /// Whether the function or closure reads the error that it is given.
    fn sees_error(&self, handler: &Operand) -> bool {
        match *self.world.ty(self.world.operand_ty(self.body, handler)) {
            TyKind::Closure(def, ..) => (self.world.body(def))
                .is_none_or(|it| uses(&it).get(2).is_none_or(|it| !it.is_empty())),
            _ => true,
        }
    }

    /// The call that made the `Result`, or `None` if a method on the way looks at the error.
    fn maker(&self, mut callee: &'a Callee, mut args: &'a [Operand]) -> Option<Def> {
        let origins = Origins::new(self.world, self.body);
        while let Some(method) = self.world.path(callee.named()?).strip_prefix(RESULT) {
            match method {
                "::map" => {}
                "::inspect_err" | "::map_err" | "::or_else" if self.sees_error(args.get(1)?) => {
                    return None;
                }
                "::inspect_err" | "::map_err" => {}
                _ => break,
            }
            let Origin::Call(_, earlier, given) = origins.of(args.first()?.as_local()?) else {
                break;
            };
            (callee, args) = (earlier, given);
        }
        callee.resolved().or(callee.named())
    }

    fn keeps_guard(&self, local: Local) -> bool {
        let decl = &self.body.locals[local as usize];
        let ok = self.world.first_arg(decl.ty);
        decl.name.is_some() && ok.is_some_and(|it| self.world.flags(it).has(TyFlags::NEEDS_DROP))
    }

    /// Whether each way from the block returns an `Err`. One that exits does not.
    fn fails_after(&self, block: Block) -> bool {
        let after = Graph::new(self.body).reachable_after(&[block], |_| false);
        let mut returned = Vec::new();
        for (_, data) in self.body.each_block().filter(|it| after[it.0 as usize]) {
            for stmt in &data.stmts {
                if let StmtKind::Assign(to, value) = &stmt.kind
                    && to.local == RETURN
                {
                    returned.push(matches!(
                        value,
                        Rvalue::Aggregate(Aggregate::Adt { variant: 1, .. }, _)
                    ));
                }
            }
            if let Term::Call {
                callee, dest, to, ..
            } = &data.term
                && (dest.local == RETURN || to.is_none())
            {
                let name = callee.named().map(|it| self.world.name(it));
                returned.push(name == Some("from_residual"));
            }
        }
        error_of(self.world, self.func.output).is_some()
            && !returned.is_empty()
            && returned.iter().all(|&it| it)
    }
}

fn is_in_drop(world: &World, func: &Func) -> bool {
    let implements = world
        .func(world.root(func.def))
        .and_then(|it| it.implements);
    implements.is_some_and(|it| world.path(it) == "core::ops::drop::Drop::drop")
}

/// Whether the function, and not one that implements it, runs and returns nothing but `Ok`.
fn never_fails(world: &World, def: Def) -> bool {
    world.implementors(def).is_empty() && world.body(def).is_some() && !can_fail(world, def)
}

/// The functions of `writing-fns`, and those that can fail and call one of them.
fn writers(world: &World, listed: &Listed) -> FastSet<Def> {
    let named = listed.0.find(world).into_iter();
    let named: Vec<Def> = named.filter(|&it| listed.has(world.path(it))).collect();
    let callers = named.iter().flat_map(|&it| world.calls().callers(it));
    let wrappers = callers.map(|it| it.0).filter(|&it| {
        (world.func(it)).is_some_and(|it| error_of(world, it.output).is_some())
            && !listed.1.matches(world.path(it))
    });
    wrappers.chain(named.iter().copied()).collect()
}

impl Pass for ResultLetGo<'_> {
    fn check(&mut self, world: &World, _found: &mut Vec<Finding>) {
        if self.config.let_go_errors.is_empty() {
            return;
        }
        let errors = Listed::new(&self.config.let_go_errors);
        let best_effort = Listed::new(&self.config.best_effort_fns);
        let writers = writers(world, &Listed::new(&self.config.writing_fns));
        let parsers = Listed::new(&self.config.input_parsers);
        let each = world.each_body(|func, body| {
            let error = |place: &Place| {
                let error = error_of(world, world.place_ty(body, place))?;
                errors.has(world.adt_path(error)).then_some(error)
            };
            if world.def(func.def).flags.has(DefFlags::DERIVED)
                || !body.calls().any(|it| error(it.3).is_some())
            {
                return Vec::new();
            }
            let uses = uses(body);
            let look = Look {
                world,
                func,
                body,
                uses,
            };
            let findings = body.calls().filter_map(|(block, callee, args, dest)| {
                let (error, local) = (error(dest)?, dest.as_local().filter(|&it| it != RETURN)?);
                let takers = look.takers(local)?;
                let is_dropped = takers.iter().all(|&it| it == "core::mem::drop");
                if !is_dropped && takers != [format!("{RESULT}::ok")] {
                    return None;
                }
                let maker = look.maker(callee, args)?;
                let (path, name) = (world.path(maker), world.name(maker));
                let finding = |lint: Lint, message, help: &str| Finding {
                    lint: lint.name,
                    at: world.location(body.block(block).span),
                    message,
                    notes: Vec::new(),
                    help: help.into(),
                };
                if !is_dropped {
                    let message = format!("`.ok()` treats input that `{name}` refuses as no input");
                    let help = "report the error to whoever wrote the input";
                    return parsers.has(path).then(|| finding(LINT, message, help));
                }
                if best_effort.has(path)
                    || never_fails(world, maker)
                    || look.keeps_guard(local)
                    || look.fails_after(block)
                    || (!writers.contains(&maker) && is_in_drop(world, func))
                {
                    return None;
                }
                let help = match error_of(world, func.output) {
                    Some(_) => {
                        "pass the error on with `?`, or allow this lint here with the reason"
                    }
                    None => "handle the error, or allow this lint here with the reason",
                };
                let error = world.adt_path(error);
                Some(match writers.contains(&maker) {
                    true => finding(
                        WRITE,
                        format!("`{name}` changes data, and nothing looks at its `{error}`"),
                        help,
                    ),
                    false => finding(
                        LINT,
                        format!("nothing looks at the `{error}` of `{name}`"),
                        help,
                    ),
                })
            });
            findings.collect::<Vec<_>>()
        });
        for finding in each.into_iter().flatten() {
            if finding.lint == WRITE.name || !self.found.contains_key(&finding.at) {
                self.found.insert(finding.at.clone(), finding);
            }
        }
    }

    fn finish(&mut self, found: &mut Vec<Finding>) {
        found.extend(self.found.drain().map(|it| it.1));
    }
}
