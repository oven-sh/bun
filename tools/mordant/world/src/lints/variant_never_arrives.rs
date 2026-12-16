use super::dead::Claim;
use crate::flow::{Origin, Origins};
use crate::ir::*;
use crate::text::is_all_compiled;
use crate::uses::Uses;
use crate::{FastMap, Finding, Lint, World};

/// Flags an arm for a variant of an error that the function which was called never returns,
/// because `?` and `From` have put that error inside another variant. The arm never runs, and the
/// case goes to the `_` arm.
///
/// Quiet unless all that the function can fail with is known and the same in every build, and
/// about an arm that panics or that a match without `_` has to have.
pub const LINT: Lint = Lint {
    name: "variant_never_arrives",
    group: "unused",
    summary: "an arm is for an error that arrives inside another variant",
};

/// The variants that functions return, as their value or in an `Err`. `None` if not known.
struct Returns<'a> {
    world: &'a World,
    known: FastMap<Def, Option<Vec<u32>>>,
    conversions: &'a FastMap<(Ty, Ty), Def>,
    /// The functions that the answer rests on.
    asked: Vec<&'a Func>,
}

impl Returns<'_> {
    fn of(&mut self, func: Def) -> Option<Vec<u32>> {
        if let Some(known) = self.known.get(&func) {
            return known.clone();
        }
        self.known.insert(func, None);
        let found = self.find(func);
        self.known.insert(func, found.clone());
        found
    }

    fn find(&mut self, func: Def) -> Option<Vec<u32>> {
        let world = self.world;
        let declared = world.func(func).filter(|it| it.declared_by.is_none())?;
        let body = world.body(func)?;
        self.asked.push(declared);
        let origins = Origins::new(world, &body);
        let mut found = Vec::new();
        for data in &body.blocks {
            for stmt in &data.stmts {
                match &stmt.kind {
                    StmtKind::Assign(to, value) if to.local == RETURN => {
                        to.as_local()?;
                        found.extend(self.value(&body, &origins, value)?);
                    }
                    StmtKind::Assign(_, value)
                        if value.place().is_some_and(|it| it.local == RETURN) =>
                    {
                        return None;
                    }
                    _ => {}
                }
            }
            match &data.term {
                Term::Call {
                    callee, args, dest, ..
                } if dest.local == RETURN => {
                    found.extend(self.call(&body, &origins, callee, args, dest)?);
                }
                Term::Opaque(_) => return None,
                _ => {}
            }
        }
        found.sort_unstable();
        found.dedup();
        Some(found)
    }

    fn value(&mut self, body: &Body, origins: &Origins<'_>, value: &Rvalue) -> Option<Vec<u32>> {
        match value {
            Rvalue::Use(it) => self.operand(body, origins, it),
            Rvalue::Aggregate(Aggregate::Adt { def, variant, .. }, items) => {
                match (self.world.path(*def), variant, &items[..]) {
                    ("core::result::Result", 0, _) => Some(Vec::new()),
                    ("core::result::Result", _, [error]) => self.operand(body, origins, error),
                    _ => Some(vec![*variant]),
                }
            }
            _ => None,
        }
    }

    fn operand(&mut self, body: &Body, origins: &Origins<'_>, it: &Operand) -> Option<Vec<u32>> {
        let place = it.place()?;
        match (origins.of(place.local), &place.proj[..]) {
            (Origin::Value(_, value), []) => self.value(body, origins, value),
            (Origin::Call(_, callee, args), []) => self.call(body, origins, callee, args, place),
            (Origin::Call(_, callee, [result]), [Proj::Downcast(1), Proj::Field(0, _)])
                if self.world.path(callee.named()?) == "core::ops::try_trait::Try::branch" =>
            {
                self.operand(body, origins, result)
            }
            _ => None,
        }
    }

    fn call(
        &mut self,
        body: &Body,
        origins: &Origins<'_>,
        callee: &Callee,
        args: &[Operand],
        dest: &Place,
    ) -> Option<Vec<u32>> {
        let world = self.world;
        let runs = callee.resolved()?;
        if world.is_member(runs) {
            return self.of(runs);
        }
        let error = |ty| match world.as_adt(ty)? {
            (of, [_, Arg::Ty(it)]) if world.path(of) == "core::result::Result" => Some(*it),
            _ => None,
        };
        let ([residual], "from_residual") = (args, world.name(runs)) else {
            return None;
        };
        let from = error(world.operand_ty(body, residual))?;
        match (from, error(world.place_ty(body, dest))?) {
            (from, to) if from == to => self.operand(body, origins, residual),
            tys => self.of(*self.conversions.get(&tys)?),
        }
    }
}

fn variant(world: &World, of: Def, index: u32) -> Option<&Variant> {
    world.adt(of)?.variants.get(index as usize)
}

/// The variant that holds an enum with a variant of the name.
fn wrapper(world: &World, of: Def, name: Sym, among: &[u32]) -> Option<Sym> {
    let has_it = |field: &Field| {
        let inner = world.as_adt(field.ty).and_then(|it| world.adt(it.0));
        inner.is_some_and(|it| it.variants.iter().any(|it| it.name == name))
    };
    let mut all = among.iter().filter_map(|&it| variant(world, of, it));
    Some(all.find(|it| it.fields.iter().any(has_it))?.name)
}

pub fn check(world: &World, uses: &Uses) -> Vec<Claim> {
    let mut found = Vec::new();
    let is_from = |it: &&Func| {
        (it.implements).is_some_and(|it| world.path(it) == "core::convert::From::from")
    };
    let conversions = world.funcs().filter(is_from);
    let conversions = conversions.filter_map(|it| Some(((*it.inputs.first()?, it.output), it.def)));
    let conversions = FastMap::from_iter(conversions);
    for &(func, of, index, arm) in &uses.handled {
        let len = world.adt(of).map_or(0, |it| it.variants.len() as u32);
        let mut returns = Returns {
            world,
            known: FastMap::default(),
            conversions: &conversions,
            asked: Vec::new(),
        };
        if let Some(it) = variant(world, of, index)
            && wrapper(world, of, it.name, &Vec::from_iter(0..len)).is_some()
            && let Some(possible) = returns.of(func).filter(|it| !it.contains(&index))
            && let Some(wrapper) = wrapper(world, of, it.name, &possible)
            && (returns.asked.iter()).all(|it| is_all_compiled(world, it))
        {
            let (of, name, callee) = (world.name(of), world.str(it.name), world.name(func));
            let message = format!(
                "`{callee}` never fails with `{of}::{name}`, but can with `{of}::{}`, which holds another `{name}`",
                world.str(wrapper)
            );
            let called = world.location(world.def(func).span);
            found.push(Claim {
                about: world.location(arm),
                subject: None,
                finding: Finding {
                    lint: LINT.name,
                    at: world.location(arm),
                    message,
                    notes: vec![(called, "the function that was called".to_string())],
                    help: "match the inner variant, or delete the arm".to_string(),
                },
            });
        }
    }
    found
}
