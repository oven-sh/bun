//! Follows the paths of one body from a point where the state is pending.

use std::cell::Cell;

use super::code::Code;
use super::value::*;
use super::{Answer, Query, Solver, Step};
use crate::calls::Edge;
use crate::ir::*;
use crate::{FastMap, World, first_ty};

/// More paths than this into one block are followed as one.
const PATHS: usize = 4;
/// A larger function is not run to learn what it returns.
const SMALL: usize = 16;
const DEBUG_ONLY: &[&str] = &["debug_assert", "debug_assert_eq", "debug_assert_ne"];
/// What `format_args!` calls for each argument, which stands for the later call of its `fmt`.
pub const FORMATS: &str = "core::fmt::rt::Argument::new_";

pub struct Walk<'a> {
    pub solver: &'a Solver<'a>,
    pub world: &'a World,
    pub func: Def,
    pub code: &'a Code,
    /// The state is not pending any more, and the paths follow its wrapper.
    pub is_taken: bool,
    /// The call that the walk starts after. Without one, it starts with the function.
    pub site: Option<Block>,
    /// How many more calls the walk goes into.
    pub budget: u8,
    pub out: Answer,
    /// The `bool` parameters that the paths read, as bits.
    pub flags: Cell<u32>,
}

impl Walk<'_> {
    fn ty(&self, place: &Place) -> Ty {
        self.world.place_ty(&self.code.body, place)
    }

    fn is_bool(&self, ty: Ty) -> bool {
        *self.world.ty(ty) == TyKind::Bool
    }

    fn constant(&self, value: &Value) -> Val {
        let all = |items: &[Value]| items.iter().map(|it| self.constant(it)).collect();
        match value {
            Value::Int(bits) => Val::Int(*bits),
            Value::Adt(def, variant, items) => self.solver.rules.build(*def, *variant, all(items)),
            Value::Ref(to) => self.constant(to).borrowed(),
            Value::Fn(def) => Val::Fn(*def, Vec::new()),
            _ => Val::Unknown,
        }
    }

    fn read(&self, known: &Known, place: &Place) -> Val {
        let found = known.get(place.local).map(|it| it.project(&place.proj));
        match (found.unwrap_or_default(), self.world.ty(self.ty(place))) {
            (Val::Unknown, TyKind::Closure(def, ..)) => Val::Fn(*def, Vec::new()),
            (found, _) => found,
        }
    }

    fn operand(&self, known: &mut Known, operand: &Operand) -> Val {
        match operand {
            Operand::Const(it) => self.constant(&it.value),
            Operand::Copy(place) => {
                if self.code.body.is_arg(place.local) && self.is_bool(self.ty(place)) {
                    self.flags.update(|it| it | 1 << (place.local % 32));
                }
                self.read(known, place)
            }
            Operand::Move(place) => {
                let val = self.read(known, place);
                place.as_local().map(|it| known.take(it));
                val
            }
        }
    }

    fn compare(&self, op: BinOp, of: &Operand, a: u128, b: u128) -> Option<bool> {
        let sign = match *self.world.ty(self.world.operand_ty(&self.code.body, of)) {
            TyKind::Float(_) => return None,
            TyKind::Int(Sign::Signed, 0) if a >> 31 == 1 || b >> 31 == 1 => return None,
            TyKind::Int(Sign::Signed, 0) => 1 << 63,
            TyKind::Int(Sign::Signed, size) => 1 << (size - 1),
            _ => 0,
        };
        let order = (a ^ sign).cmp(&(b ^ sign));
        Some(match op {
            BinOp::Eq => order.is_eq(),
            BinOp::Ne => order.is_ne(),
            BinOp::Lt => order.is_lt(),
            BinOp::Le => order.is_le(),
            BinOp::Gt => order.is_gt(),
            BinOp::Ge => order.is_ge(),
            _ => return None,
        })
    }

    fn rvalue(&self, known: &mut Known, to: &Place, value: &Rvalue) -> Val {
        match value {
            Rvalue::Use(it) => self.operand(known, it),
            Rvalue::Ref(_, place) => self.read(known, place).borrowed(),
            Rvalue::Cast(kind, it, _) => match (kind, self.operand(known, it)) {
                (Cast::IntToInt, Val::Int(128..)) | (Cast::Transmute, Val::Adt(..)) => Val::Unknown,
                (_, val) => val,
            },
            Rvalue::Unary(UnOp::Not, it) => match self.operand(known, it) {
                Val::Int(bits @ 0..=1) if self.is_bool(self.ty(to)) => Val::Int(1 - bits),
                _ => Val::Unknown,
            },
            Rvalue::Binary(op, a, b) => {
                match (op, self.operand(known, a), self.operand(known, b)) {
                    (BinOp::BitAnd, Val::Int(0), _) | (BinOp::BitAnd, _, Val::Int(0)) => {
                        Val::Int(0)
                    }
                    (BinOp::BitAnd, Val::Int(a), Val::Int(b)) => Val::Int(a & b),
                    (_, Val::Int(x), Val::Int(y)) => {
                        (self.compare(*op, a, x, y)).map_or(Val::Unknown, |it| Val::Int(it.into()))
                    }
                    _ => Val::Unknown,
                }
            }
            Rvalue::Discriminant(place) => {
                let discr = || {
                    let adt = self.world.adt(self.world.as_adt(self.ty(place))?.0)?;
                    let variant = self.read(known, place).variant()?;
                    Some(Val::Int(adt.variants.get(variant as usize)?.discr))
                };
                discr().unwrap_or_default()
            }
            Rvalue::Aggregate(kind, items) => {
                let items: Vec<Val> = items.iter().map(|it| self.operand(known, it)).collect();
                match *kind {
                    Aggregate::Adt { def, variant, .. } => {
                        self.solver.rules.build(def, variant, items).cut(4)
                    }
                    Aggregate::Closure(def) => Val::Fn(def, items).cut(4),
                    Aggregate::Tuple if !items.is_empty() => Val::Adt(None, 0, items).cut(4),
                    _ => items.into_iter().find(Val::has_proof).unwrap_or_default(),
                }
            }
            _ => Val::Unknown,
        }
    }

    /// Whether the proof is now in memory, or in a float, that the path does not follow.
    fn run(&self, known: &mut Known, stmt: &Stmt) -> bool {
        let StmtKind::Assign(to, value) = &stmt.kind else {
            return false;
        };
        if let Rvalue::Binary(_, it, _) | Rvalue::Cast(_, it, _) = value
            && let Some(place) = it.place()
            && matches!(self.world.ty(self.ty(place)), TyKind::Float(_))
            && self.read(known, place) != Val::Unknown
        {
            return true;
        }
        let val = self.rvalue(known, to, value);
        if let Rvalue::Ref(Mutability::Mut, place) | Rvalue::RawPtr(_, place) = value
            && !place.is_indirect()
            && !matches!(val.peel_refs(), Val::Fn(..))
        {
            known.set(to, Val::Unknown);
            return known.take(place.local).has_proof();
        }
        known.set(to, val)
    }

    /// The blocks that the switch can go to, each with what the path knows there.
    fn switch(&self, mut known: Known, data: &BlockData) -> Vec<(Block, Known)> {
        let Term::Switch {
            on,
            arms,
            otherwise,
        } = &data.term
        else {
            return Vec::new();
        };
        let tested = data.stmts.last().and_then(|it| match &it.kind {
            StmtKind::Assign(to, value) if Some(to) == on.place() => Some(value),
            _ => None,
        });
        let bits = match (self.operand(&mut known, on), tested) {
            (Val::Int(bits), _) if !self.world.in_macro(data.span, DEBUG_ONLY) => Some(bits),
            (_, Some(Rvalue::Discriminant(it))) => {
                (self.solver.rules.is_optional_owner(self.ty(it))).then_some(SOME.into())
            }
            _ => None,
        };
        if let Some(bits) = bits {
            let arm = arms.iter().find(|it| it.0 == bits);
            return vec![(arm.map_or(*otherwise, |it| it.1), known)];
        }
        let learn = |&(bits, to): &(u128, Block)| {
            let mut known = known.clone();
            if let Some(Rvalue::Use(Operand::Copy(flag))) = tested
                && flag.proj.is_empty()
                && self.is_bool(self.ty(flag))
            {
                known.set(flag, Val::Int(bits));
            }
            (to, known)
        };
        arms.iter().chain([&(1, *otherwise)]).map(learn).collect()
    }

    pub fn enter(self, args: &[Val]) -> Answer {
        let is_followed = |it: &Val| it.has_proof() || matches!(it.peel_refs(), Val::Fn(..));
        if self.code.body.blocks.len() > SMALL
            && !self.solver.rules.far.contains_key(&self.func)
            && !args.iter().any(is_followed)
        {
            return Answer::neutral();
        }
        let args = (1..).zip(args.iter().cloned());
        self.follow(0, Known(args.filter(|it| it.1 != Val::Unknown).collect()))
    }

    pub fn follow(mut self, start: Block, known: Known) -> Answer {
        let (code, rules) = (self.code, &self.solver.rules);
        let mut seen: FastMap<Block, Vec<Known>> = FastMap::default();
        let mut queue = vec![(start, known)];
        let (mut handler, mut has_looked) = (None, false);
        'paths: while let Some((block, mut known)) = queue.pop() {
            let had_proof = known.has_proof();
            known.0.retain(|it| code.is_live(block, it.0));
            if had_proof && !known.has_proof() {
                self.out.lost = self.out.lost.or(Some(block));
            }
            if known.get(RETURN).is_some_and(Val::has_proof) {
                self.out.add_exit(known.take(RETURN));
                continue;
            }
            if self.is_taken && !known.has_proof() {
                self.out.add_exit(Val::Unknown);
                continue;
            }
            let seen = seen.entry(block).or_default();
            if seen.len() >= PATHS {
                known
                    .0
                    .retain(|it| seen.iter().all(|old| old.0.contains(it)));
            }
            if seen.contains(&known) {
                continue;
            }
            seen.push(known.clone());
            let data = code.body.block(block);
            let is_handler = handler.is_some_and(|it| code.graph.dominates(it, block));
            if is_handler && !self.is_taken && self.raises_flag(data) {
                self.out.settles = true;
                continue;
            }
            for stmt in &data.stmts {
                let had_proof = known.has_proof();
                has_looked |= matches!(&stmt.kind,
                    StmtKind::Assign(_, Rvalue::Discriminant(it) | Rvalue::Ref(_, it))
                    if had_proof && self.read(&known, it).is_error());
                if self.run(&mut known, stmt) {
                    self.out.settles = true;
                    continue 'paths;
                }
                if !had_proof && known.has_proof() && !has_looked && self.out.lost.is_some() {
                    self.out.relabels = self.out.relabels.or(Some(stmt.span));
                }
            }
            match &data.term {
                Term::Return => self.out.add_exit(known.take(RETURN)),
                Term::Switch { .. } => {
                    let is_first = handler.is_none() && (known.has_proof() || self.site.is_some());
                    let next = self.switch(known, data);
                    if let ([(only, _)], true) = (&next[..], is_first) {
                        let is_apart = code.graph.predecessors[*only as usize].len() == 1;
                        handler = is_apart.then_some(*only);
                    }
                    queue.extend(next);
                }
                Term::Drop { place, to } => {
                    let goes_on = self.is_taken || self.callbacks(block, Edge::Drop);
                    place.as_local().map(|it| known.take(it));
                    // What a drop runs depends on what is left, such as other references.
                    self.out.runs.clear();
                    queue.extend(goes_on.then_some((*to, known)));
                }
                Term::Call { args, dest, to, .. } => {
                    let vals: Vec<_> = args.iter().map(|it| self.operand(&mut known, it)).collect();
                    has_looked |= vals.iter().any(Val::is_error);
                    let results = self.call(block, vals);
                    if let Some(last) = self.out.runs.last() {
                        // The call graph knows which instance of a generic function this is.
                        let can_run = rules.raisers.contains(&last.callee)
                            || rules.run.at(self.world, self.func, block);
                        if self.is_taken || (can_run && !known.has_proof()) {
                            self.out.exits.retain(Val::has_proof);
                            break;
                        }
                        self.out.runs.clear();
                    }
                    for (val, mut known) in results.into_iter().zip(std::iter::repeat(known)) {
                        match known.set(dest, val) {
                            true => self.out.settles = true,
                            false => queue.extend(to.map(|it| (it, known))),
                        }
                    }
                }
                term => queue.extend(term.successors().into_iter().map(|it| (it, known.clone()))),
            }
        }
        self.out.flags = self.flags.get();
        self.out
    }

    /// Whether the block sets a field to `true` or counts, which is how code that cannot return
    /// an error tells its caller.
    fn raises_flag(&self, data: &BlockData) -> bool {
        let ty = |it| self.world.operand_ty(&self.code.body, it);
        let is_true = |it| Operand::bits(it) == Some(1) && self.is_bool(ty(it));
        let sets = |it: &Callee| {
            let name = it.named().map_or("", |it| self.world.name(it));
            matches!(name, "set" | "store" | "replace")
        };
        (data.stmts.iter()).any(|it| match &it.kind {
            StmtKind::Assign(to, Rvalue::Use(it)) => to.is_indirect() && is_true(it),
            StmtKind::Assign(_, Rvalue::Binary(op, _, Operand::Const(_))) => {
                matches!(op, BinOp::Add | BinOp::CheckedAdd | BinOp::BitOr)
            }
            _ => false,
        }) || matches!(&data.term, Term::Call { callee, args, .. }
            if sets(callee) && args.get(1).is_some_and(is_true))
    }

    fn is_near(&self, def: Def) -> bool {
        (self.solver.rules.far.get(&def)).is_some_and(|&it| it <= self.budget)
    }

    /// Whether the state can still be pending after what the terminator runs by way of `edge`.
    fn callbacks(&mut self, block: Block, edge: Edge) -> bool {
        if !self.solver.rules.touch.at(self.world, self.func, block) {
            return true;
        }
        let mut entered = self.world.calls().entered(self.func, block);
        entered.retain(|it| it.1 == edge && self.is_near(it.0));
        let at = self.code.body.block(block).span;
        (entered.iter()).all(|it| !self.entered(it.0, Vec::new(), at).is_empty())
    }

    /// What the function can return with the state still pending.
    fn entered(&mut self, def: Def, args: Vec<Val>, at: Span) -> Vec<Val> {
        let (rules, step) = (&self.solver.rules, Step { at, callee: def });
        if self.world.func(def).is_none_or(|it| it.body.is_none()) {
            return self.unseen(&args);
        }
        let cost = if args.iter().any(Val::has_proof) {
            0
        } else {
            rules.cost(def)
        };
        let answer = self.solver.enter(Query {
            def,
            args: args.into_iter().map(|it| it.cut(3)).collect(),
            is_taken: self.is_taken,
            budget: self.budget.saturating_sub(cost),
        });
        if rules.raisers.contains(&def) && self.site.is_some() && !answer.settles {
            self.out.runs = vec![step];
        }
        self.out.settles |= answer.settles;
        if self
            .world
            .func(def)
            .is_some_and(|it| it.parent == Some(self.func))
        {
            self.out.relabels = self.out.relabels.or(answer.relabels);
        }
        if !answer.runs.is_empty() && self.out.runs.is_empty() {
            self.out.runs = [&[step], &answer.runs[..]].concat();
        }
        if answer.only_aborts() {
            self.out.aborts = self.out.aborts.or(Some(at));
        }
        match (&answer.exits[..], &answer.runs[..]) {
            ([], [_, ..]) => vec![Val::Unknown],
            (exits, _) => exits.to_vec(),
        }
    }

    /// Code that the walk cannot see deals with an error that it gets.
    fn unseen(&mut self, args: &[Val]) -> Vec<Val> {
        let hands_on = |it: &Val| it.has_proof() && !matches!(it, Val::Ref(_));
        let settles = !self.is_taken && args.iter().any(hands_on);
        self.out.settles |= settles;
        if settles {
            Vec::new()
        } else {
            vec![Val::Unknown]
        }
    }

    /// A function that the caller chose can take the state.
    fn chosen(&mut self) -> Vec<Val> {
        self.out.settles |= !self.is_taken;
        Vec::from_iter(self.is_taken.then_some(Val::Unknown))
    }

    fn invoke(&mut self, f: &Val, mut args: Vec<Val>, at: Span) -> Vec<Val> {
        let Val::Fn(def, _) = *f.peel_refs() else {
            return self.chosen();
        };
        if self.world.def(def).kind == DefKind::Closure {
            let env = self.world.func(def).and_then(|it| it.inputs.first());
            let by_ref = env.is_some_and(|&it| matches!(self.world.ty(it), TyKind::Ref(..)));
            let env = f.peel_refs().clone();
            args.insert(0, if by_ref { env.borrowed() } else { env });
        }
        self.entered(def, args, at)
    }

    fn call(&mut self, block: Block, vals: Vec<Val>) -> Vec<Val> {
        let (rules, world, data) = (&self.solver.rules, self.world, self.code.body.block(block));
        let Term::Call {
            callee,
            args,
            dest,
            to,
        } = &data.term
        else {
            return Vec::new();
        };
        let (at, ty) = (data.span, self.ty(dest));
        if self.is_taken
            && let Some(result) = self.call_with_wrapper(block, callee, &vals, ty)
        {
            return vec![result];
        }
        let Callee::Fn { def, resolved, .. } = *callee else {
            return self.chosen();
        };
        let target = resolved.unwrap_or(def);
        if rules.takers.contains(&target) {
            self.out.settles = true;
            self.out.taken.push(block);
            return Vec::new();
        }
        if rules.tests.contains(&target) {
            self.out.is_tested = true;
            return vec![rules.failure(ty).unwrap_or(self.answer(ty, true))];
        }
        if let Some(&at_shutdown) = rules.shutdown_tests.get(&target) {
            self.out.asks_why = true;
            let val = self.is_bool(ty).then_some(Val::Int((!at_shutdown).into()));
            return vec![val.unwrap_or_default()];
        }
        if rules.reentry.contains(&target) {
            self.out.runs = vec![Step { at, callee: target }];
        }
        if rules.reentry.contains(&target) || rules.tolerant.contains(&target) {
            return vec![Val::Unknown];
        }
        if to.is_none() {
            match rules.exiting.contains(&target) || vals.iter().any(Val::has_proof) {
                true => self.out.settles = true,
                false if world.in_macro(at, DEBUG_ONLY) => {}
                false => self.out.aborts = self.out.aborts.or(Some(at)),
            }
            return Vec::new();
        }
        if world.path(def).starts_with("core::ops::function::Fn") {
            let given = match vals.get(1) {
                Some(Val::Adt(_, _, items)) => items.clone(),
                _ => Vec::new(),
            };
            return self.invoke(vals.first().unwrap_or(&Val::Unknown), given, at);
        }
        let from = (args.first()).map(|it| world.operand_ty(&self.code.body, it));
        if let Some(results) = self.known_call(def, target, &vals, from, ty, at) {
            return results;
        }
        let bodies = self.bodies(block, callee, &vals);
        if bodies.is_empty() && resolved.is_none() && world.is_member(def) {
            return self.chosen();
        }
        if bodies.is_empty() {
            if world.path(def).starts_with(FORMATS) {
                self.callbacks(block, Edge::Callback);
            }
            let is_lazy = world.mentions(ty, &|it| matches!(world.ty(it), TyKind::Closure(..)));
            let mut given = vals
                .iter()
                .filter(|it| matches!(it, Val::Fn(..)) && !is_lazy);
            let goes_on = given.all(|f| !self.invoke(f, Vec::new(), at).is_empty());
            return if goes_on {
                self.unseen(&vals)
            } else {
                Vec::new()
            };
        }
        let is_told = bodies.len() == 1 && vals.iter().any(|it| *it != Val::Unknown);
        let hands_on = vals.iter().any(Val::has_proof);
        let mut results = Vec::new();
        for it in bodies {
            let touches = self.is_near(it) && rules.touch.at(world, self.func, block);
            match touches || is_told || hands_on {
                true => results.extend(self.entered(it, vals.clone(), at)),
                false => results.push(Val::Unknown),
            }
        }
        results.sort();
        results.dedup();
        results
    }

    fn answer(&self, ty: Ty, is_yes: bool) -> Val {
        match (self.is_bool(ty), is_yes) {
            (true, _) => Val::Int(is_yes.into()),
            (_, true) => Val::Unknown.wrap(SOME),
            _ => NONE,
        }
    }

    /// The workspace's functions that the call can enter with these arguments.
    fn bodies(&self, block: Block, callee: &Callee, args: &[Val]) -> Vec<Def> {
        let world = self.world;
        let fits = |(val, &ty): (&Val, &Ty)| match val.peel_refs() {
            Val::Proof(of, _) | Val::Adt(Some(of), ..) => {
                (world.as_adt(world.peel_refs(ty))).is_none_or(|it| it.0 == *of)
            }
            _ => true,
        };
        let takes = |it: &Func| it.body.is_some() && args.iter().zip(&it.inputs).all(fits);
        let mut targets = match callee.resolved() {
            Some(_) => world.targets(callee),
            None => world.calls().entered(self.func, block),
        };
        targets.retain(|it| matches!(it.1, Edge::Direct | Edge::Virtual));
        let targets = targets.into_iter().map(|it| it.0);
        targets
            .filter(|&it| world.func(it).is_some_and(takes))
            .collect()
    }

    fn call_with_wrapper(
        &mut self,
        block: Block,
        to: &Callee,
        vals: &[Val],
        ty: Ty,
    ) -> Option<Val> {
        let (rules, at) = (&self.solver.rules, self.code.body.block(block).span);
        let is_member = to.named().is_none_or(|it| self.world.is_member(it));
        if !vals.iter().any(Val::has_proof) {
            return is_member.then_some(Val::Unknown);
        }
        if let Some(&finds) = to.resolved().and_then(|it| rules.opening.get(&it)) {
            return Some(self.answer(ty, finds));
        }
        if let Callee::Pointer(_) = to {
            let entered = self.world.calls().entered(self.func, block);
            (entered.iter()).for_each(|it| drop(self.entered(it.0, vals.to_vec(), at)));
            return Some(Val::Unknown);
        }
        let callee = to.resolved()?;
        if *rules.showing.get(&callee)? && vals.iter().skip(1).any(Val::has_proof) {
            self.out.runs = vec![Step { at, callee }];
        }
        Some(Val::Unknown)
    }

    /// The functions of `core` that decide where an error goes.
    fn known_call(
        &mut self,
        named: Def,
        target: Def,
        vals: &[Val],
        from: Option<Ty>,
        to: Ty,
        at: Span,
    ) -> Option<Vec<Val>> {
        let (world, rules) = (self.world, &self.solver.rules);
        let arg = |n: usize| vals.get(n).cloned().unwrap_or_default();
        let (this, name) = (arg(0), world.name(named));
        let convert = |error: Val, to: Option<Ty>| match error.is_error() {
            true => to.and_then(|it| rules.failure(it)).unwrap_or_default(),
            false => error.cut(0),
        };
        match world.path(named) {
            "core::cmp::PartialEq::eq" | "core::cmp::PartialEq::ne" => {
                let is_equal = this.equals(&arg(1))?;
                return Some(vec![Val::Int((is_equal == (name == "eq")).into())]);
            }
            "core::clone::Clone::clone" => return Some(vec![this.project(&[Proj::Deref])]),
            "core::convert::Into::into" | "core::convert::From::from" if this.is_error() => {
                return Some(vec![convert(this, Some(to))]);
            }
            "core::mem::drop" | "core::mem::forget" => return Some(vec![Val::Unknown]),
            "core::ptr::null" | "core::ptr::null_mut" => return Some(vec![Val::Int(0)]),
            "ptr::is_null" if this == Val::Int(0) => return Some(vec![Val::Int(1)]),
            _ => {}
        }
        let of = world.peel_refs(from?);
        let is_result = world.adt_path(of) == "core::result::Result";
        if world.is_member(target) || !(is_result || world.adt_path(of) == "core::option::Option") {
            return None;
        }
        let is_ref = matches!(this, Val::Ref(_));
        let this = match this.peel_refs() {
            Val::Unknown if rules.is_optional_owner(of) => Val::Unknown.wrap(SOME),
            Val::Unknown if name == "ok_or" => NONE,
            this => this.clone(),
        };
        let variant = this.variant()?;
        let inner = this.project(&[Proj::Field(0, of)]);
        let inner = if is_ref { inner.borrowed() } else { inner };
        let wrap = |all: Vec<Val>, variant| all.into_iter().map(|it| it.wrap(variant)).collect();
        let given = Vec::from_iter(is_result.then(|| inner.clone()));
        let failed = (variant == ERR) == is_result;
        self.out.is_none |= name == "ok" && failed;
        Some(match (name, failed) {
            ("branch", true) => vec![this.wrap(1)],
            ("branch", false) => vec![inner.wrap(0)],
            ("from_residual", _) if is_result => {
                let error = (world.as_adt(to)).and_then(|it| first_ty(it.1.get(1..)?));
                vec![convert(inner, error).wrap(ERR)]
            }
            ("is_err" | "is_none", _) => vec![Val::Int(failed.into())],
            ("is_ok" | "is_some", _) => vec![Val::Int((!failed).into())],
            ("is_ok_and" | "is_some_and" | "unwrap_or_default", true) => vec![Val::Int(0)],
            ("ok", true) | ("err", false) => vec![NONE],
            ("ok", false) | ("err", true) => vec![inner.wrap(SOME)],
            ("unwrap" | "expect", true) => {
                self.out.aborts = self.out.aborts.or(Some(at));
                Vec::new()
            }
            ("unwrap_or" | "map_or" | "or", true) => vec![arg(1)],
            ("ok_or", true) => vec![arg(1).wrap(ERR)],
            ("unwrap_or_else" | "or_else" | "map_or_else" | "is_err_and", true) => {
                self.invoke(&arg(1), given, at)
            }
            ("map_err" | "ok_or_else", true) => wrap(self.invoke(&arg(1), given, at), ERR),
            ("inspect_err", true) => {
                let goes_on = self.invoke(&arg(1), vec![inner.borrowed()], at);
                Vec::from_iter(goes_on.first().map(|_| this))
            }
            ("transpose", true) if is_result => vec![this.wrap(SOME)],
            ("transpose", false) if inner.has_proof() => vec![inner],
            ("as_ref" | "as_mut", _) if inner != Val::Unknown => vec![inner.wrap(variant)],
            (
                "from_residual" | "map" | "and_then" | "and" | "copied" | "cloned" | "flatten"
                | "filter" | "inspect" | "as_ref" | "as_mut",
                true,
            )
            | ("map_err" | "or" | "or_else" | "inspect_err", false) => vec![this],
            ("unwrap" | "expect" | "unwrap_or" | "unwrap_or_else" | "flatten", false) => {
                vec![inner]
            }
            ("ok_or" | "ok_or_else", false) => vec![inner.wrap(OK)],
            ("map", false) => wrap(self.invoke(&arg(1), vec![inner], at), variant),
            ("and_then" | "is_ok_and" | "is_some_and", false) => {
                self.invoke(&arg(1), vec![inner], at)
            }
            ("map_or" | "map_or_else", false) => self.invoke(&arg(2), vec![inner], at),
            _ => return None,
        })
    }
}
