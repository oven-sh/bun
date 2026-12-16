//! Functions that are written more than once.

use std::cmp::Reverse;
use std::collections::{BTreeMap, BTreeSet};

use crate::ir::*;
use crate::lints::Config;
use crate::outline::{Outline, outlines};
use crate::{Finding, Lint, Location, Pass, World};

/// Flags a function with the signature and the control flow of another function of the
/// workspace, closures included. Nothing ties the copies together, so a fix to one misses the
/// other. Two types count as one if they have the same name, variants and fields, and only
/// derived impls. What is not recorded, such as code that a `cfg` leaves out, has to be written
/// the same.
///
/// Quiet for fewer than `reimplemented-helper-min-statements` MIR statements (default 12), for
/// what a macro wrote, for a function that a trait or a foreign caller requires, for copies that
/// differ in a target or are not in the same ones, and for copies in crates of which neither uses
/// the other, unless they are as large as [`DUPLICATE_BODY`] asks for.
pub const REIMPLEMENTED_HELPER: Lint = Lint {
    name: "reimplemented_helper",
    group: "duplication",
    summary: "a function whose signature and body repeat another function of the workspace",
};

/// Flags functions that are the same but for up to four constants, fields, variants or callees,
/// which one function could take as parameters. One finding for all the copies.
///
/// Quiet unless the copies add `duplicate-body-min-bytes` of source (default 600), each is half
/// of that, and they share 15 MIR statements for each difference: wrappers that pass a constant
/// on have a common function already, and two tables differ in every row.
pub const DUPLICATE_BODY: Lint = Lint {
    name: "duplicate_body",
    group: "duplication",
    summary: "large functions that are the same but for a few constants or callees",
};

pub const LINTS: &[Lint] = &[REIMPLEMENTED_HELPER, DUPLICATE_BODY];

const MAX_DIFFERENCES: usize = 4;
const STATEMENTS_PER_DIFFERENCE: usize = 15;

struct Function {
    path: String,
    krate: String,
    bytes: usize,
    /// A trait or a foreign caller asks for it.
    has_to_stay: bool,
    is_exported: bool,
    /// By the number of the target.
    outlines: BTreeMap<usize, Outline>,
}

impl Function {
    fn statements(&self) -> usize {
        let each = self.outlines.values().map(|it| it.statements);
        each.min().unwrap_or(0)
    }

    fn is_near(&self, other: &Function) -> bool {
        let mut pairs = self.outlines.values().zip(other.outlines.values());
        pairs.all(|(a, b)| {
            let count = a.differences(b);
            count <= MAX_DIFFERENCES && count * STATEMENTS_PER_DIFFERENCE <= a.statements
        })
    }
}

pub struct DuplicateBody<'a> {
    pub config: &'a Config,
    pub seen: Seen,
}

#[derive(Default)]
pub struct Seen {
    targets: usize,
    functions: BTreeMap<Location, Function>,
    /// The crates whose items a crate names.
    uses: BTreeMap<String, BTreeSet<String>>,
}

impl Pass for DuplicateBody<'_> {
    fn check(&mut self, world: &World, _found: &mut Vec<Finding>) {
        let (roots, uses) = outlines(world);
        let name = |it| world.str(it).to_string();
        for (user, used) in uses {
            let known = self.seen.uses.entry(name(user)).or_default();
            known.insert(name(used));
        }
        self.seen.targets += 1;
        for (def, outline) in roots {
            let (info, Some(func)) = (world.def(def), world.func(def)) else {
                continue;
            };
            if !matches!(info.kind, DefKind::Fn | DefKind::Method)
                || (info.flags)
                    .has(DefFlags::DERIVED | DefFlags::INCLUDED | DefFlags::TARGET_FEATURE)
                || (info.span.expn, func.span.expn) != Default::default()
            {
                continue;
            }
            let at = world.location(info.span);
            let function = self.seen.functions.entry(at).or_insert_with(|| Function {
                path: world.path(def).to_string(),
                krate: name(info.krate),
                bytes: func.span.hi.saturating_sub(func.span.lo) as usize,
                has_to_stay: func.implements.or(func.declared_by).is_some()
                    || func.symbol.is_some()
                    || info.flags.has(DefFlags::EXTERN_ABI),
                is_exported: info.flags.has(DefFlags::EXPORTED),
                outlines: BTreeMap::new(),
            });
            function.outlines.insert(self.seen.targets, outline);
        }
    }

    fn finish(&mut self, found: &mut Vec<Finding>) {
        let min_statements = (self.config.reimplemented_helper_min_statements).unwrap_or(12);
        let min_bytes = self.config.duplicate_body_min_bytes.unwrap_or(600);
        let can_call = |a: &Function, b: &Function| {
            let used = self.seen.uses.get(&a.krate);
            a.krate == b.krate || used.is_some_and(|it| it.contains(&b.krate))
        };
        let mut equal = BTreeMap::<_, Vec<_>>::new();
        for (at, it) in &self.seen.functions {
            if it.statements() >= min_statements {
                equal.entry(&it.outlines).or_default().push((at, it));
            }
        }
        let mut alike = BTreeMap::<_, Vec<Vec<(&Location, &Function)>>>::new();
        // In the order of the source: that of the hashes changes with any edit.
        let mut equal = Vec::from_iter(equal);
        equal.sort_by_key(|it| it.1.first().map(|it| it.0));
        for (outlines, copies) in equal {
            // What has to stay comes first, then what most of the others can call.
            let mut ordered = copies.clone();
            ordered.sort_by_cached_key(|it| {
                let callers = copies.iter().filter(|other| can_call(other.1, it.1));
                Reverse((it.1.has_to_stay, it.1.is_exported, callers.count()))
            });
            for (n, &(at, copy)) in ordered.iter().enumerate() {
                let replaces = |it: &&(_, &Function)| {
                    !copy.has_to_stay && (can_call(copy, it.1) || copy.bytes >= min_bytes)
                };
                if let Some((original_at, original)) = ordered.iter().take(n).find(replaces) {
                    found.push(Finding {
                        lint: REIMPLEMENTED_HELPER.name,
                        at: at.clone(),
                        message: format!(
                            "`{}` has the same signature and the same body as `{}`, apart from names. A fix to one will miss the other",
                            copy.path, original.path
                        ),
                        notes: vec![((*original_at).clone(), "the other copy".to_string())],
                        help: match copy.is_exported {
                            true => "call the other function from this one",
                            false => "delete this function and call the other one",
                        }
                        .to_string(),
                    });
                } else if copy.bytes * 2 >= min_bytes {
                    let shapes = outlines.iter().map(|it| (it.0, it.1.shape));
                    let groups = alike.entry(Vec::from_iter(shapes)).or_default();
                    match (groups.iter_mut()).find(|it| it.iter().all(|it| it.1.is_near(copy))) {
                        Some(group) => group.push((at, copy)),
                        None => groups.push(vec![(at, copy)]),
                    }
                }
            }
        }
        for mut group in alike.into_values().flatten() {
            group.sort_by_key(|it| it.0);
            let [(at, first), others @ ..] = &group[..] else {
                continue;
            };
            let bytes: usize = others.iter().map(|it| it.1.bytes).sum();
            if bytes >= min_bytes {
                let note = |it: &(&Location, _)| (it.0.clone(), "a copy".to_string());
                found.push(Finding {
                    lint: DUPLICATE_BODY.name,
                    at: (*at).clone(),
                    message: format!(
                        "`{}` is written {} times, the same but for a few constants, fields or callees, which adds {bytes} bytes of source",
                        first.path,
                        group.len()
                    ),
                    notes: others.iter().map(note).collect(),
                    help: "write it once, with what differs as parameters".to_string(),
                });
            }
        }
    }
}
