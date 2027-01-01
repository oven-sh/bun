//! What the analysis found, by name, so that the targets add up.

use std::collections::BTreeMap;

use crate::ir::*;
use crate::states::domain::{Domain, Node, Set, classes};
use crate::states::solve::Table;
use crate::{FastMap, Location, Patterns, World};

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Kind {
    Fields,
    Params,
    Returns,
}

#[derive(Clone, PartialEq, Eq)]
pub enum Shape {
    Bool,
    Option,
    /// The name of the enum, and whether the workspace defines it.
    Enum(String, bool),
    /// Class 0 is a placeholder, and class 1 anything else.
    Data,
}

pub struct Class {
    pub name: String,
    /// Code that can put the member in it.
    pub set_at: Option<Location>,
}

pub struct Member {
    pub name: String,
    pub at: Location,
    pub shape: Shape,
    pub classes: Vec<Class>,
    /// A read that comes after a test of the group.
    pub read_at: Option<Location>,
    /// Whether code sets it to a constant in an object that already exists.
    pub is_switched: bool,
}

/// About members `a` and `b`, where `a` is no [`Shape::Data`].
#[derive(Default)]
pub struct Pair {
    /// For each class of `a`, the classes that `b` is in beside it.
    beside: Vec<Set>,
    /// The classes of `a` where `b` is read.
    pub read_in: Set,
    /// Whether code tests `a` before it reads `b`.
    pub is_tested: bool,
    /// Whether some code decides the two together: one from the other, or both from a third.
    pub is_linked: bool,
}

impl Pair {
    /// The classes that `a` is seen in, each with those of `b`.
    pub fn rows(&self) -> impl Iterator<Item = (u32, Set)> {
        (0..)
            .zip(self.beside.iter().copied())
            .filter(|it| it.1 != 0)
    }

    /// Whether `b` varies, and only with `a`.
    pub fn is_decided(&self) -> bool {
        let seen = self.rows().fold(0, |all, it| all | it.1);
        seen.count_ones() > 1 && self.rows().all(|it| it.1.count_ones() == 1)
    }

    /// The classes of `a` whose row passes the test.
    pub fn where_beside(&self, test: impl Fn(Set) -> bool) -> Set {
        self.rows()
            .filter(|it| test(it.1))
            .fold(0, |all, it| all | 1 << it.0)
    }
}

pub struct Group {
    pub kind: Kind,
    pub name: String,
    pub members: Vec<Member>,
    pub pairs: BTreeMap<(usize, usize), Pair>,
}

#[derive(Default)]
pub struct Groups(BTreeMap<(Location, u8), Group>);

impl Groups {
    pub fn iter(&self) -> impl Iterator<Item = &Group> {
        self.0.values()
    }

    /// `cells` are types like `Cell`. `columns` store the fields of their first type argument apart.
    pub fn add(&mut self, world: &World, cells: &Patterns, columns: &Patterns) {
        for (node, table) in super::analyse(world, cells, columns) {
            let Some((kind, name, at, slots)) = describe(world, node, table.slots.len()) else {
                continue;
            };
            let group = (self.0.entry((world.location(at), kind as u8))).or_insert(Group {
                kind,
                name,
                members: Vec::new(),
                pairs: BTreeMap::new(),
            });
            // Each target can take the names from another implementation.
            let is_by_position = matches!(node, Node::Params(it) if world.body(it).is_none());
            let known = if is_by_position {
                &group.members[..]
            } else {
                &[]
            };
            let slots: Vec<(String, Location)> = (slots.into_iter().enumerate())
                .map(|(n, (name, span))| match known.get(n) {
                    Some(it) => (it.name.clone(), it.at.clone()),
                    None => (name, world.location(span)),
                })
                .collect();
            group.add(world, slots, &table);
        }
    }
}

type Described = (Kind, String, Span, Vec<(String, Span)>);

/// None for a group whose shape is not the author's to change.
fn describe(world: &World, node: Node, len: usize) -> Option<Described> {
    let (Node::Fields(def, _) | Node::Params(def) | Node::Returns(def)) = node;
    let info = world.def(def);
    if info.flags.has(DefFlags::INCLUDED | DefFlags::DERIVED) || info.span.expn != Expn::default() {
        return None;
    }
    let name = world.name(def).to_string();
    let described: Described = match node {
        Node::Fields(_, variant) => {
            let adt = world.adt(def).filter(|it| it.repr == Repr::default())?;
            let variant = adt.variants.get(variant as usize)?;
            let fields = variant.fields.iter();
            let fields = fields.map(|it| (world.str(it.name).to_string(), it.span));
            match info.kind {
                DefKind::Enum => {
                    let name = format!("{name}::{}", world.str(variant.name));
                    (Kind::Fields, name, variant.span, fields.collect())
                }
                _ => (Kind::Fields, name, info.span, fields.collect()),
            }
        }
        Node::Params(_) => {
            let mut bodies = [def]
                .into_iter()
                .chain(world.implementors(def).iter().copied());
            let body = bodies.find_map(|it| world.body(it))?;
            let args = body.locals.iter().skip(1).take(body.arg_count as usize);
            let name_of = |it: &LocalDecl| it.name.map_or("_", |it| world.str(it)).to_string();
            (
                Kind::Params,
                name,
                info.span,
                args.map(|it| (name_of(it), it.span)).collect(),
            )
        }
        Node::Returns(_) => {
            let func = world
                .func(def)
                .filter(|it| it.implements.is_none() && it.parent.is_none())?;
            // A method that takes an enum apart has the enum already.
            let of = func.self_ty.and_then(|it| world.as_adt(it));
            of.is_none_or(|it| world.def(it.0).kind != DefKind::Enum)
                .then_some(())?;
            let items = (0..len).map(|n| (n.to_string(), info.span));
            (Kind::Returns, name, info.span, items.collect())
        }
    };
    (described.3.len() == len).then_some(described)
}

fn shape(world: &World, domain: Domain) -> (Shape, Vec<&str>) {
    match domain {
        Domain::Bool => (Shape::Bool, vec!["false", "true"]),
        Domain::Data => (Shape::Data, vec!["blank", "filled"]),
        Domain::Enum(def, _) if world.path(def) == "core::option::Option" => {
            (Shape::Option, vec!["None", "Some"])
        }
        Domain::Enum(def, _) => {
            let variants = world.adt(def).into_iter().flat_map(|it| &it.variants);
            let variants = variants.map(|it| world.str(it.name)).collect();
            let name = world.name(def).to_string();
            (Shape::Enum(name, world.is_member(def)), variants)
        }
    }
}

impl Group {
    fn add(&mut self, world: &World, slots: Vec<(String, Location)>, table: &Table) {
        let len = slots.len() as u32;
        // For each slot, its member and the member's number for each class.
        let mut mapped: Vec<(usize, Vec<u32>)> = Vec::new();
        for (slot, (name, at)) in (0..).zip(slots) {
            let (shape, names) = shape(world, table.slots[slot as usize].domain);
            let is_it = |it: &Member| it.name == name && it.at == at && it.shape == shape;
            let index = self.members.iter().position(is_it);
            let index = index.unwrap_or(self.members.len());
            if index == self.members.len() {
                self.members.push(Member {
                    name,
                    at,
                    shape,
                    classes: Vec::new(),
                    read_at: None,
                    is_switched: false,
                });
            }
            let member = &mut self.members[index];
            let mut numbers = Vec::new();
            for (class, name) in (0..).zip(names) {
                let known = member.classes.iter().position(|it| it.name == name);
                let number = known.unwrap_or(member.classes.len().min(Set::BITS as usize - 1));
                if number == member.classes.len() {
                    member.classes.push(Class {
                        name: name.to_string(),
                        set_at: None,
                    });
                }
                let at = || table.set_at(slot, class).map(|it| world.location(it));
                let known = &mut member.classes[number].set_at;
                *known = known.take().or_else(at);
                numbers.push(number as u32);
            }
            let at = || table.read_at[slot as usize].map(|it| world.location(it.1));
            member.read_at = member.read_at.take().or_else(at);
            member.is_switched |= table.switched[slot as usize];
            mapped.push((index, numbers));
        }
        let renumber = |slot: u32, set: Set| {
            let numbers = &mapped[slot as usize].1;
            let set = set & table.slots[slot as usize].domain.all();
            classes(set).fold(0, |all: Set, it| all | 1 << numbers[it as usize])
        };
        for a in (0..len).filter(|&it| table.slots[it as usize].domain.is_flag()) {
            let (member, numbers) = &mapped[a as usize];
            for b in (0..len).filter(|&it| it != a) {
                let pair = (self.pairs.entry((*member, mapped[b as usize].0))).or_default();
                pair.beside.resize(self.members[*member].classes.len(), 0);
                for (class, &number) in (0..).zip(numbers) {
                    pair.beside[number as usize] |= renumber(b, table.beside(a, class, b));
                }
                pair.read_in |= renumber(a, table.where_read(b, a));
                pair.is_tested |= table.is_read_after_test(b, a);
                pair.is_linked |= table.are_linked(a, b);
            }
        }
    }

    /// The members that `links` connects, in the order of their declarations.
    pub fn clusters(links: &[(usize, usize)]) -> Vec<Vec<usize>> {
        let mut leader: FastMap<usize, usize> = FastMap::default();
        for &(a, b) in links {
            let (a, b) = (*leader.entry(a).or_insert(a), *leader.entry(b).or_insert(b));
            leader
                .values_mut()
                .filter(|it| **it == b)
                .for_each(|it| *it = a);
        }
        let mut clusters: BTreeMap<usize, Vec<usize>> = BTreeMap::new();
        for (member, leader) in leader {
            clusters.entry(leader).or_default().push(member);
        }
        clusters.values_mut().for_each(|it| it.sort_unstable());
        clusters.into_values().collect()
    }
}
