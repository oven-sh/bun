//! Runs the lints that compare code with the code next to it, on one walk over the bodies.

use std::collections::BTreeMap;

use super::{forgotten_field, one_sided_call, repeated_condition, unhandled_variant};
use crate::exprs::{Branch, Exprs};
use crate::fields::{Fields, OfBody, scan};
use crate::flow::Graph;
use crate::ir::*;
use crate::pure::Pure;
use crate::{Config, Finding, Lint, Location, Pass, World};

pub const LINTS: [Lint; 4] = [
    forgotten_field::LINT,
    one_sided_call::LINT,
    repeated_condition::LINT,
    unhandled_variant::LINT,
];

/// A finding, and the function that it is about.
pub type Found = (Span, Finding);

pub struct Code<'a> {
    pub world: &'a World,
    pub body: &'a Body,
    pub exprs: Exprs<'a>,
    pub branches: Vec<Branch>,
    graph: std::cell::OnceCell<Graph>,
}

impl Code<'_> {
    pub fn graph(&self) -> &Graph {
        self.graph.get_or_init(|| Graph::new(self.body))
    }
}

/// What the lints keep of a body.
pub struct Facts<'a> {
    pub func: &'a Func,
    fields: OfBody,
    repeated: Vec<Finding>,
    sites: one_sided_call::Sites,
    pub returns: Option<unhandled_variant::Flow>,
    pub arms: Vec<unhandled_variant::Arm>,
}

pub struct Siblings<'a> {
    config: &'a Config,
    targets: Vec<one_sided_call::Target>,
    /// With the function, and the number of targets that agree.
    everywhere: BTreeMap<(Location, String), (Finding, Location, usize)>,
}

impl<'a> Siblings<'a> {
    pub fn new(config: &'a Config) -> Self {
        Siblings {
            config,
            targets: Vec::new(),
            everywhere: BTreeMap::new(),
        }
    }
}

impl Pass for Siblings<'_> {
    fn check(&mut self, world: &World, found: &mut Vec<Finding>) {
        let pure = Pure::new(world);
        let all = world.each_body(|func, body| {
            let exprs = Exprs::new(world, body);
            let code = Code {
                world,
                body,
                branches: exprs.branches(world),
                exprs,
                graph: Default::default(),
            };
            let mut facts = Facts {
                func: world.func(func.def)?,
                fields: scan(world, &self.config.cell_types, &code.exprs),
                sites: code.sites(),
                returns: code.returns(func),
                repeated: Vec::new(),
                arms: Vec::new(),
            };
            if !(world.def(func.def).flags).has(DefFlags::DERIVED | DefFlags::INCLUDED) {
                facts.repeated = repeated_condition::check(&code, &pure);
                facts.arms = code.panicking_arms();
            }
            Some(Box::new(facts))
        });
        let mut all: Vec<Box<Facts<'_>>> = all.into_iter().flatten().collect();
        let sites: Vec<_> = (all.iter_mut())
            .map(|it| (it.func, std::mem::take(&mut it.sites)))
            .collect();
        let fields = Fields {
            of: all.iter().map(|it| (it.func.def, &it.fields)).collect(),
        };
        let mut agreed = std::thread::scope(|scope| {
            scope.spawn(|| (self.targets).push(one_sided_call::Target::new(world, sites)));
            forgotten_field::check(world, self.config, &fields)
        });
        for it in &all {
            agreed.extend((it.repeated.iter().cloned()).map(|found| (it.func.span, found)));
        }
        found.extend(unhandled_variant::check(world, &all));
        let by_key = |(func, it): Found| ((it.at.clone(), it.message.clone()), (it, func));
        for (key, (it, func)) in agreed.into_iter().map(by_key).collect::<BTreeMap<_, _>>() {
            let entry = self.everywhere.entry(key);
            entry.or_insert((it, world.location(func), 0)).2 += 1;
        }
    }

    fn finish(&mut self, found: &mut Vec<Finding>) {
        for (finding, func, agree) in std::mem::take(&mut self.everywhere).into_values() {
            let compile = (self.targets.iter()).filter_map(|it| it.function(&func.file, func.lo));
            if agree >= compile.count() {
                found.push(finding);
            }
        }
        one_sided_call::check(&self.targets, found);
    }
}
