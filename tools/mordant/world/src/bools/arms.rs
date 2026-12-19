//! What differs between the two arms of a branch.

use super::Use;
use super::scan::Scan;
use crate::flow::Origin;
use crate::ir::*;
use crate::{FieldId, World};

const MAX_DEPTH: u32 = 8;
const MAX_BLOCKS: usize = 32;
/// What an arm names further in is about something else.
const BLOCKS_AT_START_OF_ARM: usize = 12;
const MAX_BLOCKS_BELOW_TEST: usize = 6;

/// What an expression names.
#[derive(Clone, PartialEq, Eq, Debug)]
pub enum Atom {
    Variant(Def, u32),
    Text(Box<[u8]>),
    Int(u128),
    Bool(bool),
    /// A constant, a static or a type.
    Item(Def),
    Field(FieldId),
    Fn(Def),
    Variable(Sym),
    Other,
}

impl Atom {
    pub fn name(&self, world: &World) -> String {
        let variant = |def, index: u32| world.adt(def)?.variants.get(index as usize);
        match self {
            Atom::Variant(def, index) => {
                (variant(*def, *index).map_or("", |it| world.str(it.name))).into()
            }
            Atom::Field(id) => world.field(*id).map_or("", |it| world.str(it.name)).into(),
            Atom::Item(def) | Atom::Fn(def) => world.name(*def).into(),
            Atom::Variable(name) => world.str(*name).into(),
            Atom::Text(text) => String::from_utf8_lossy(text).escape_debug().to_string(),
            Atom::Int(_) | Atom::Bool(_) | Atom::Other => String::new(),
        }
    }

    /// Whether the two are declared side by side, and one can stand where the other does.
    pub fn is_sibling_of(&self, other: &Atom, world: &World) -> bool {
        let parent = |def| world.path(def).rsplit_once("::").map(|it| it.0);
        let signature = |def| world.func(def).map(|it| (&it.inputs, it.output));
        let ty = |id| world.field(id).map(|it| it.ty);
        match (self, other) {
            (&Atom::Variant(a, _), &Atom::Variant(b, _)) => a == b && world.is_member(a),
            (&Atom::Field(a), &Atom::Field(b)) => a.adt == b.adt && ty(a) == ty(b),
            (&Atom::Fn(a), &Atom::Fn(b)) => parent(a) == parent(b) && signature(a) == signature(b),
            (&Atom::Item(a), &Atom::Item(b)) => parent(a) == parent(b),
            (Atom::Text(_), Atom::Text(_)) | (Atom::Variable(_), Atom::Variable(_)) => true,
            _ => false,
        }
    }
}

enum Step<'a> {
    Set(&'a Place, Atom),
    /// A call or a constructor.
    Make(Atom, Vec<Atom>),
}

#[derive(PartialEq)]
enum End {
    Joins,
    /// With code that also runs without this arm.
    Meets(Block),
    Branches,
    Diverges,
}

impl<'a> Scan<'a> {
    pub(super) fn atom(&self, operand: &Operand) -> Atom {
        self.atom_at(operand, 0)
    }

    fn atom_at(&self, operand: &Operand, depth: u32) -> Atom {
        match operand {
            Operand::Copy(place) | Operand::Move(place) => self.atom_of_place(place, depth),
            Operand::Const(it) => self.atom_of_constant(&it.value, it.item, it.ty),
        }
    }

    fn atom_of_constant(&self, value: &Value, item: Option<Def>, ty: Ty) -> Atom {
        let is_enum = |def| self.world.def(def).kind == DefKind::Enum;
        match (value.peel_refs(), item) {
            (Value::Adt(def, _, fields), None) if !self.world.is_member(*def) => {
                match &fields[..] {
                    [only] => self.atom_of_constant(only, None, self.payload(ty)),
                    _ => Atom::Other,
                }
            }
            (&Value::Adt(def, variant, _), _) if is_enum(def) => Atom::Variant(def, variant),
            (_, Some(item)) | (&Value::Static(item), _) => Atom::Item(item),
            (Value::Bytes(text, ..), _) => Atom::Text(text.clone()),
            (&Value::Fn(def), _) => Atom::Fn(def),
            (&Value::Int(bits), _) if self.is_bool(self.payload(ty)) => Atom::Bool(bits != 0),
            (&Value::Int(bits), _) => Atom::Int(bits),
            _ => Atom::Other,
        }
    }

    fn atom_of_place(&self, place: &Place, depth: u32) -> Atom {
        let place = self.origins.resolve(place);
        let field = ((1..=place.proj.len()).rev())
            .filter_map(|len| self.world.last_field(self.body, &place.prefix(len)))
            .find(|it| self.world.is_member(it.adt));
        let name = self.body.locals[place.local as usize].name;
        match (field, name, self.origins.of(place.local)) {
            (Some(field), ..) => Atom::Field(field),
            (_, Some(name), _) => Atom::Variable(name),
            _ if depth >= MAX_DEPTH => Atom::Other,
            (.., Origin::Value(_, value)) => self.atom_of_value(value, depth + 1),
            (.., Origin::Call(_, callee, [first, ..])) if self.is_view(callee) => {
                self.atom_at(first, depth + 1)
            }
            _ => Atom::Other,
        }
    }

    fn atom_of_value(&self, value: &Rvalue, depth: u32) -> Atom {
        match value {
            Rvalue::Use(it) | Rvalue::Cast(_, it, _) => self.atom_at(it, depth),
            Rvalue::Ref(_, place) | Rvalue::RawPtr(_, place) => self.atom_of_place(place, depth),
            Rvalue::Aggregate(Aggregate::Adt { def, variant, .. }, items) => match &items[..] {
                [only] if !self.world.is_member(*def) => self.atom_at(only, depth),
                _ if self.world.def(*def).kind == DefKind::Enum => Atom::Variant(*def, *variant),
                _ => Atom::Other,
            },
            _ => Atom::Other,
        }
    }

    /// Whether the call gives its first argument in another type.
    fn is_view(&self, callee: &Callee) -> bool {
        let name = self.name(callee);
        let is_conversion = [
            "as_", "to_o", "to_s", "to_v", "deref", "borrow", "from", "into",
        ]
        .iter()
        .any(|it| name.starts_with(it));
        self.member(callee).is_none() && (is_conversion || matches!(name, "clone" | "get" | "iter"))
    }

    /// What the code does from `block` on, until `join` or a branch.
    fn arm(&self, head: Block, join: Option<Block>) -> (Vec<Step<'a>>, End) {
        let (mut steps, mut block) = (Vec::new(), head);
        let has_one_entry = self.graph().predecessors[head as usize].len() == 1;
        let atoms = |all: &[Operand]| all.iter().map(|it| self.atom(it)).collect();
        let is_temporary = |place: &Place| {
            let local = place.as_local().filter(|&it| it != RETURN);
            local.is_some_and(|it| !matches!(self.origins.of(it), Origin::Many))
        };
        for _ in 0..MAX_BLOCKS {
            if Some(block) == join {
                return (steps, End::Joins);
            }
            let (data, known) = (self.body.block(block), steps.len());
            for stmt in &data.stmts {
                let StmtKind::Assign(to, value) = &stmt.kind else {
                    continue;
                };
                match (value, self.world.ty(self.world.place_ty(self.body, to))) {
                    (_, TyKind::Tuple(items)) if items.is_empty() => {}
                    (Rvalue::Aggregate(Aggregate::Tuple | Aggregate::Array, items), _) => {
                        steps.push(Step::Make(Atom::Other, atoms(items)));
                    }
                    (Rvalue::Aggregate(Aggregate::Adt { def, .. }, items), _)
                        if self.world.def(*def).kind == DefKind::Struct =>
                    {
                        steps.push(Step::Make(Atom::Item(*def), atoms(items)));
                    }
                    _ if is_temporary(to) => {}
                    _ => steps.push(Step::Set(to, self.atom_of_value(value, 0))),
                }
            }
            let next = match &data.term {
                Term::Goto(to, _) | Term::Drop { to, .. } | Term::Assert { to, .. } => Ok(*to),
                Term::Call {
                    callee,
                    args,
                    dest,
                    to: Some(to),
                } => {
                    match args.first().filter(|_| self.is_view(callee)) {
                        Some(_) if is_temporary(dest) => {}
                        Some(first) => steps.push(Step::Set(dest, self.atom(first))),
                        None => {
                            let def = callee.resolved().or(callee.named());
                            steps.push(Step::Make(def.map_or(Atom::Other, Atom::Fn), atoms(args)));
                        }
                    }
                    Ok(*to)
                }
                Term::Switch {
                    arms, otherwise, ..
                } if self.world.in_macro(data.span, &["?"]) => {
                    Ok(arms.first().map_or(*otherwise, |it| it.1))
                }
                Term::Return => Err(End::Joins),
                Term::Unreachable | Term::Call { .. } => Err(End::Diverges),
                Term::Switch { .. } | Term::Opaque(_) => Err(End::Branches),
            };
            if (steps.len() > known || next == Err(End::Branches))
                && !(has_one_entry && self.graph().dominates(head, block))
            {
                steps.truncate(known);
                return (steps, End::Meets(block));
            }
            match next {
                Ok(next) => block = next,
                Err(end) => return (steps, end),
            }
        }
        (steps, End::Branches)
    }

    /// What a branch on a `bool` does with it. Nothing, if it only copies the value.
    pub(super) fn branch(&self, at: Block, yes: Block, no: Block) -> Option<Use> {
        let join = self.reversed().immediate_dominator(at);
        let mut arms = [self.arm(yes, join), self.arm(no, join)];
        if matches!(arms, [(_, End::Meets(a)), (_, End::Meets(b))] if a == b) {
            arms.iter_mut().for_each(|it| it.1 = End::Joins);
        }
        let literals = arms.iter().filter(|(steps, end)| {
            matches!(steps[..], [Step::Set(_, Atom::Bool(_))]) && *end == End::Joins
        });
        match literals.count() {
            2 => return None,
            1 => return Some(Use::Logic),
            _ => {}
        }
        if (arms.iter()).any(|it| it.0.is_empty() && it.1 != End::Branches || it.1 == End::Diverges)
        {
            return Some(Use::Skips);
        }
        let [(yes, End::Joins), (no, End::Joins)] = arms else {
            return Some(Use::Forks);
        };
        if yes.len() != no.len() {
            return Some(Use::Forks);
        }
        let mut picks = Vec::new();
        for pair in yes.into_iter().zip(no) {
            match pair {
                (Step::Set(a, yes), Step::Set(b, no)) => {
                    picks.push([a, b].map(|it| self.atom_of_place(it, 0)));
                    picks.push([yes, no]);
                }
                (Step::Make(f, yes), Step::Make(g, no)) if yes.len() == no.len() => {
                    picks.push([f, g]);
                    picks.extend(yes.into_iter().zip(no).map(<[Atom; 2]>::from));
                }
                _ => return Some(Use::Forks),
            }
        }
        picks.retain(|[yes, no]| yes != no);
        Some(Use::Picks(picks))
    }

    /// What the first blocks name that run only after `head`.
    pub(super) fn named_under(&self, head: Block) -> Vec<Atom> {
        let mut named = Vec::new();
        if self.graph().predecessors[head as usize].len() != 1 {
            return named;
        }
        let later = (self.graph().order.iter()).skip(self.graph().rank[head as usize] as usize);
        for &block in later
            .filter(|&&it| self.graph().dominates(head, it))
            .take(BLOCKS_AT_START_OF_ARM)
        {
            let data = self.body.block(block);
            for stmt in &data.stmts {
                if let StmtKind::Assign(to, value) = &stmt.kind {
                    named.push(self.atom_of_value(value, MAX_DEPTH));
                    named.extend((!to.proj.is_empty()).then(|| self.atom_of_place(to, MAX_DEPTH)));
                }
            }
            if let Term::Call { callee, args, .. } = &data.term {
                named.extend(self.member(callee).map(|it| Atom::Fn(it.def)));
                let constants = args.iter().filter(|it| it.constant().is_some());
                named.extend(constants.map(|it| self.atom(it)));
            }
        }
        named.retain(|it| !matches!(it, Atom::Other | Atom::Bool(_) | Atom::Int(..)));
        named.dedup();
        named
    }

    /// The case that the block runs in: a variant, or what the test before it names.
    pub(super) fn case_of(&self, mut block: Block) -> Vec<Atom> {
        for _ in 0..MAX_BLOCKS_BELOW_TEST {
            let [before] = self.graph().predecessors[block as usize][..] else {
                break;
            };
            if let Term::Switch {
                on,
                arms,
                otherwise,
            } = &self.body.block(before).term
            {
                let origin = on.as_local().map(|it| self.origins.of(it));
                match (self.switched_enum(on), origin) {
                    (Some((_, adt)), _) if self.world.is_member(adt.def) => {
                        let is_arm = |it: &Variant| arms.contains(&(it.discr, block));
                        let cases = (0..).zip(&adt.variants).filter(|it| is_arm(it.1));
                        return cases.map(|it| Atom::Variant(adt.def, it.0)).collect();
                    }
                    (_, Some(Origin::Call(_, callee, args))) if *otherwise == block => {
                        let test = self.member(callee).map(|it| Atom::Fn(it.def));
                        return args.iter().map(|it| self.atom(it)).chain(test).collect();
                    }
                    _ => {}
                }
            }
            block = before;
        }
        Vec::new()
    }
}
