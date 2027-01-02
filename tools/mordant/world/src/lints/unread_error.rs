use crate::flow::{Graph, Origin, Origins};
use crate::ir::*;
use crate::lints::Config;
use crate::owners::known::{OPTION, RESULT};
use crate::{Finding, Lint, Pass, Patterns, World, first_ty};

/// A call that opens or reads something fails, nothing looks at the error, and the function goes
/// on as it would if the thing were not there. A file that cannot be read for now, or not by this
/// user, then counts as a file that does not exist.
///
/// Sees `match`, `if let` and `let else`, not `.ok()`, `is_ok()` or `unwrap_or*`.
/// `lookup-fns` names the calls and `system-errors` the types that they fail with. Quiet if the way
/// of the failure ends in an `Err`, stops, prints, writes through a pointer or calls into the
/// workspace.
pub const ABSENT: Lint = Lint {
    name: "error_taken_as_absent",
    group: "errors",
    summary: "any failure to open or read something counts as its absence",
};

/// A loop takes items from a call that returns `Result<Option<T>, E>` or
/// `Option<Result<T, E>>`, and an `Err` ends it the way the last item does. What follows takes a
/// part of the items for all of them. `system-errors` names the error types. Quiet in the same
/// cases as `error_taken_as_absent`, and if the failure returns a value of its own.
/// Not seen in a `for` loop.
pub const LISTING: Lint = Lint {
    name: "listing_ends_on_error",
    group: "errors",
    summary: "an error ends a loop over items like the last item does",
};

pub const LINTS: &[Lint] = &[ABSENT, LISTING];

pub struct UnreadError<'a>(pub &'a Config);

/// A test of the variant of `place`, and where the first and the second variant lead.
struct Test<'a> {
    block: Block,
    place: &'a Place,
    arms: [Block; 2],
}

/// What the value that a block returns says.
enum Returned {
    Failure,
    /// What the function also returns if there is nothing to find.
    Nothing,
    Unknown,
}

/// How a way ends on which nothing is done about a failure.
enum End {
    Joins,
    Returns,
}

struct Look<'a> {
    world: &'a World,
    config: &'a Config,
    not_lookups: &'a Patterns,
    body: &'a Body,
    origins: Origins<'a>,
    graph: Graph,
}

fn test_in<'a>(world: &World, body: &'a Body, block: Block, of: &str) -> Option<Test<'a>> {
    let data = body.block(block);
    let StmtKind::Assign(to, Rvalue::Discriminant(place)) = &data.stmts.last()?.kind else {
        return None;
    };
    let Term::Switch {
        on,
        arms,
        otherwise,
    } = &data.term
    else {
        return None;
    };
    let arm = |discr| (arms.iter().find(|it| it.0 == discr)).map_or(*otherwise, |it| it.1);
    (on.place() == Some(to) && world.adt_path(world.place_ty(body, place)) == of).then(|| Test {
        block,
        place,
        arms: [arm(0), arm(1)],
    })
}

impl Look<'_> {
    fn is_used(&self, local: Local) -> bool {
        let stmts = self.body.blocks.iter().flat_map(|it| &it.stmts);
        let mut named = stmts.filter_map(|it| match &it.kind {
            StmtKind::Assign(_, value) => value.place(),
            _ => None,
        });
        let operands = self.body.operands();
        named.any(|it| it.local == local)
            || (operands.iter()).any(|it| it.place().is_some_and(|it| it.local == local))
    }

    /// Whether the block reads what `variant` of the tested value carries, or all of the value.
    fn reads(&self, test: &Test<'_>, variant: u32, data: &BlockData) -> bool {
        let names = [test.place.clone(), self.origins.resolve(test.place)];
        let overlaps = |place: &Place, tested: &Place| match place.starts_with(tested) {
            true => {
                (place.proj.get(tested.proj.len())).is_none_or(|&it| it == Proj::Downcast(variant))
            }
            false => {
                tested.starts_with(place) && !tested.proj[place.proj.len()..].contains(&Proj::Deref)
            }
        };
        let hits = |place: &Place| {
            let resolved = self.origins.resolve(place);
            (names.iter()).any(|it| overlaps(place, it) || overlaps(&resolved, it))
        };
        let is_kept =
            |to: &Place| (to.as_local()).is_none_or(|it| it == RETURN || self.is_used(it));
        let by_stmt = |stmt: &Stmt| match &stmt.kind {
            StmtKind::Assign(_, Rvalue::Discriminant(it)) => {
                it.proj.len() > test.place.proj.len() && hits(it)
            }
            StmtKind::Assign(to, value) => {
                let operands = value.operands();
                let mut places = operands.iter().filter_map(|it| it.place());
                (value.place().is_some_and(hits) || places.any(hits)) && is_kept(to)
            }
            _ => false,
        };
        data.stmts.iter().any(by_stmt)
            || (data.term.operands().iter()).any(|it| it.place().is_some_and(hits))
    }

    /// The blocks that `start` leads to without another round through `stop`, and itself.
    fn from(&self, start: Block, stop: impl Fn(Block) -> bool) -> Vec<bool> {
        let mut seen = vec![false; self.body.blocks.len()];
        let mut todo = vec![start];
        while let Some(block) = todo.pop() {
            if !std::mem::replace(&mut seen[block as usize], true) && !stop(block) {
                todo.extend(&self.graph.successors[block as usize]);
            }
        }
        seen
    }

    fn is_read_from(&self, test: &Test<'_>, variant: u32) -> bool {
        let after = self.from(test.arms[variant as usize], |it| it == test.block);
        let mut blocks = self.body.each_block();
        blocks.any(|(it, data)| {
            it != test.block && after[it as usize] && self.reads(test, variant, data)
        })
    }

    /// Whether the local is a `Result`, or an `Option` of one, and not what holds one somewhere.
    fn is_outcome(&self, local: Local) -> bool {
        let (world, ty) = (self.world, self.body.locals[local as usize].ty);
        let is_result = |ty| world.adt_path(ty) == RESULT;
        is_result(ty)
            || (world.adt_path(ty) == OPTION && world.first_arg(ty).is_some_and(is_result))
    }

    /// The call that made the tested value, through moves, `map` and `and_then`.
    fn maker(&self, place: &Place) -> Option<(Block, Def)> {
        let mut local = self.origins.resolve(place).local;
        for _ in 0..8 {
            local = match self.origins.of(local) {
                Origin::Value(_, Rvalue::Use(from)) => from.as_local()?,
                Origin::Call(call, callee, args) => {
                    let def = callee.resolved().or(callee.named())?;
                    match self.world.path(def).strip_prefix(RESULT) {
                        Some("::map" | "::and_then") => args.first()?.as_local()?,
                        _ => return self.is_outcome(local).then_some((call.block, def)),
                    }
                }
                _ => return None,
            };
        }
        None
    }

    fn returned(&self, data: &BlockData) -> Option<Returned> {
        let world = self.world;
        let ty = self.body.locals[RETURN as usize].ty;
        let by_variant = |variant: u32| match (world.adt_path(ty), variant) {
            (RESULT, 1) => Returned::Failure,
            (RESULT | OPTION, 0) => Returned::Nothing,
            _ => Returned::Unknown,
        };
        let value = data.stmts.iter().find_map(|it| match &it.kind {
            StmtKind::Assign(to, value) if to.as_local() == Some(RETURN) => Some(value),
            _ => None,
        });
        Some(match (value, &data.term) {
            (Some(Rvalue::Aggregate(Aggregate::Adt { variant, .. }, _)), _) => by_variant(*variant),
            (Some(Rvalue::Use(Operand::Const(it))), _) => match &it.value {
                Value::Adt(_, variant, _) => by_variant(*variant),
                _ if world.as_adt(ty).is_some() => Returned::Unknown,
                _ => Returned::Nothing,
            },
            (Some(Rvalue::Aggregate(Aggregate::Tuple, items)), _) if items.is_empty() => {
                Returned::Nothing
            }
            (Some(_), _) => Returned::Unknown,
            (
                None,
                Term::Call {
                    callee, args, dest, ..
                },
            ) if dest.as_local() == Some(RETURN) => match callee.named() {
                Some(it) if world.name(it) == "from_residual" => Returned::Failure,
                Some(it) if args.is_empty() && !world.is_member(it) => Returned::Nothing,
                _ => Returned::Unknown,
            },
            _ => return None,
        })
    }

    /// Whether the block may deal with a failure in a way that is not in sight.
    fn acts(&self, data: &BlockData) -> bool {
        let (world, config) = (self.world, self.config);
        let stores = |it: &Stmt| matches!(&it.kind, StmtKind::Assign(to, _) if to.is_indirect());
        let calls = match &data.term {
            Term::Call { callee, .. } => (callee.resolved().or(callee.named())).is_none_or(|it| {
                let path = world.path(it);
                (world.is_member(it)
                    || path.starts_with("std::io::")
                    || path.starts_with("core::fmt::"))
                    && !config.release_fns.matches(path)
                    && !config.debug_only_code.matches(path)
            }),
            _ => false,
        };
        let is_debug = (world.macros(data.span)).any(|it| config.debug_only_code.matches(it));
        (calls && !is_debug) || data.stmts.iter().any(stores)
    }

    /// Where the ways from `start` get to that do nothing: to `joined`, or to a return.
    fn quiet_ends(&self, start: Block, joined: &[bool]) -> impl Iterator<Item = End> {
        let returned = |it| self.returned(self.body.block(it));
        let met = self.from(start, |it| {
            joined[it as usize] || returned(it).is_some() || self.acts(self.body.block(it))
        });
        let ends = (self.body.each_block()).filter(move |it| met[it.0 as usize]);
        ends.filter_map(move |(block, data)| match returned(block) {
            Some(Returned::Failure) => None,
            _ if joined[block as usize] => Some(End::Joins),
            Some(Returned::Nothing) => (!self.acts(data)).then_some(End::Returns),
            Some(Returned::Unknown) | None => None,
        })
    }

    /// Whether a way from `start` returns anything but an error.
    fn can_succeed(&self, start: Block) -> bool {
        let fails = |it| matches!(self.returned(self.body.block(it)), Some(Returned::Failure));
        let met = self.from(start, fails);
        (self.body.each_block())
            .any(|(it, data)| met[it as usize] && matches!(data.term, Term::Return) && !fails(it))
    }

    /// Where the end of the items leads, if the tested value is an item of a listing.
    fn end_of_items(&self, test: &Test<'_>, options: &[Test<'_>]) -> Option<Block> {
        let len = test.place.proj.len();
        let is_part = |part: &Place, whole: &Place, variant| {
            part.proj.len() == whole.proj.len() + 2
                && part.starts_with(whole)
                && part.proj[whole.proj.len()] == Proj::Downcast(variant)
        };
        let found = options.iter().find(|it| {
            is_part(it.place, test.place, 0) || (len >= 2 && is_part(test.place, it.place, 1))
        });
        Some(found?.arms[0])
    }

    /// The blocks of the innermost loop around `block`.
    fn loop_around(&self, block: Block) -> Option<Vec<bool>> {
        let graph = &self.graph;
        let closes = |head: Block| {
            let from = graph.predecessors[head as usize].iter().copied();
            from.filter(move |&it| graph.dominates(head, it))
        };
        let heads = (graph.order.iter().rev()).filter(|&&it| graph.dominates(it, block));
        heads.copied().find_map(|head| {
            let mut inside = vec![false; self.body.blocks.len()];
            let mut todo: Vec<Block> = closes(head).collect();
            inside[head as usize] = !todo.is_empty();
            while let Some(next) = todo.pop() {
                if !std::mem::replace(&mut inside[next as usize], true) {
                    todo.extend(&graph.predecessors[next as usize]);
                }
            }
            inside[block as usize].then_some(inside)
        })
    }

    fn ends_listing(&self, failed: Block, call: Block, end: Block) -> bool {
        self.loop_around(call).is_some_and(|inside| {
            let after_end = self.from(end, |it| inside[it as usize]);
            !inside[failed as usize]
                && !inside[end as usize]
                && self.can_succeed(failed)
                && (self.quiet_ends(failed, &after_end)).any(|it| matches!(it, End::Joins))
        })
    }

    /// The blocks that a value leads to which is `Ok` and matches the rest of the pattern.
    fn after_match(&self, test: &Test<'_>) -> Vec<bool> {
        let [ok, failed] = test.arms;
        let mut after = self.from(ok, |it| it == test.block || it == failed);
        let is_plain = |&it: &Block| {
            after[it as usize] && !matches!(self.body.block(it).term, Term::Switch { .. })
        };
        after[failed as usize] = self.graph.predecessors[failed as usize]
            .iter()
            .any(is_plain);
        after
    }

    fn check(&self, test: &Test<'_>, options: &[Test<'_>]) -> Option<Finding> {
        let (world, config, [ok, failed]) = (self.world, self.config, test.arms);
        let (call, callee) = self.maker(test.place)?;
        if ok == failed || self.is_read_from(test, 1) || !self.is_read_from(test, 0) {
            return None;
        }
        let (name, path) = (world.name(callee), world.path(callee));
        let at = world.location(self.body.block(call).span);
        let end = self.end_of_items(test, options);
        if end.is_some_and(|end| self.ends_listing(failed, call, end)) {
            return Some(Finding {
                lint: LISTING.name,
                at,
                message: format!("an error of `{name}` ends this loop like the last item does"),
                notes: Vec::new(),
                help: "pass the error on, or give it an arm that says what is missing".into(),
            });
        }
        let is_lookup = config.lookup_fns.matches(path) && !self.not_lookups.matches(path);
        let joined = self.after_match(test);
        (is_lookup && self.quiet_ends(failed, &joined).next().is_some()).then(|| Finding {
            lint: ABSENT.name,
            at,
            message: format!("every error of `{name}` counts as \"not there\""),
            notes: Vec::new(),
            help: "match the error that means \"not found\", and pass on or report the others"
                .into(),
        })
    }
}

impl Pass for UnreadError<'_> {
    fn check(&mut self, world: &World, found: &mut Vec<Finding>) {
        let (config, not_lookups) = (self.0, &self.0.lookup_fns.negated());
        let is_system = |ty| {
            let error = world.as_adt(ty).and_then(|it| first_ty(it.1.get(1..)?));
            error.is_some_and(|it| config.system_errors.matches(world.adt_path(it)))
        };
        let each = world.each_body(|func, body| {
            let tests =
                |of| (body.each_block()).filter_map(move |it| test_in(world, body, it.0, of));
            let results: Vec<Test<'_>> = tests(RESULT)
                .filter(|it| is_system(world.place_ty(body, it.place)))
                .collect();
            if results.is_empty() || world.def(func.def).flags.has(DefFlags::DERIVED) {
                return Vec::new();
            }
            let look = Look {
                world,
                config,
                not_lookups,
                body,
                origins: Origins::new(world, body),
                graph: Graph::new(body),
            };
            let options: Vec<Test<'_>> = tests(OPTION).collect();
            // Dropping the value tests it again.
            let is_first = |it: &&Test<'_>| {
                !results.iter().any(|other| {
                    other.block != it.block
                        && other.place == it.place
                        && look.graph.dominates(other.block, it.block)
                })
            };
            let first = results.iter().filter(is_first);
            first.filter_map(|it| look.check(it, &options)).collect()
        });
        found.extend(each.into_iter().flatten());
    }
}
