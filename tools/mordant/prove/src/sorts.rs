//! Maps Rust types to solver sorts.
use crate::big::Big;
use crate::budget::spend;
use crate::construct::Construct;
use crate::ir::{Adt, Kind, Number, Shape, TyId};
use crate::run::{Outcome, Run};
use crate::term::{Case, DataSort, FALSE, ListSort, Sort, TRUE, Term};
use std::collections::{HashMap, HashSet};

pub const GHOST: &str = "mordant_ghost";
/// How many places of a recursive type an example input may fill with any variant.
const MOST_RECURSIVE_PLACES: usize = 64;
/// With many more, the solver runs out of memory before it reads the first goal.
const MOST_FIELDS: u64 = 4_000_000;

pub fn big(number: Number) -> Big {
    Big::new(number.negative, number.size)
}

type Fields = Vec<(String, TyId)>;

/// How the prover represents a type.
pub enum View<'a> {
    Bool,
    /// With the least and the greatest value, if it is a machine integer.
    Number(Option<(Big, Big)>),
    List {
        item: Option<TyId>,
        length: Length,
    },
    /// The same values as another type.
    Transparent(TyId),
    Fields(Vec<TyId>),
    Enum(&'a Adt),
    Empty,
    Borrow(TyId),
    Opaque,
}

pub enum Length {
    Any,
    InMemory,
    Fixed(u64),
}

pub fn range(bits: u32, signed: bool) -> (Big, Big) {
    let most = Big::power_of_two(bits - u32::from(signed))
        .plus((-1).into())
        .unwrap();
    (
        if signed {
            Big::power_of_two(bits - 1).negated()
        } else {
            Big::ZERO
        },
        most,
    )
}

#[derive(Clone, Copy, PartialEq, Eq, Hash)]
pub enum Question {
    Buffer,
    Cell,
    CheckedInvariant,
    DataOfStd,
    Handle,
    Inhabited,
    Invariant,
    Opaque,
    Pinned,
    Pointer,
    Recursive,
    ReferenceInto(Option<TyId>),
}

impl<'a> Run<'a> {
    /// Caches the answer to a question about a type.
    pub fn remembered(&self, question: Question, ty: TyId, answer: impl FnOnce() -> bool) -> bool {
        let known = self.answers.borrow().get(&(question, ty)).copied();
        known.unwrap_or_else(|| {
            let answer = answer();
            self.answers.borrow_mut().insert((question, ty), answer);
            answer
        })
    }

    pub fn view(&self, ty: TyId) -> View<'a> {
        spend(10);
        let list = |item, length| View::List {
            item: Some(item),
            length,
        };
        match &self.program.types[ty].kind {
            Kind::Bool => View::Bool,
            Kind::Char => View::Number(Some((Big::ZERO, 0x10_ffff.into()))),
            &Kind::Int { bits, signed } => View::Number(Some(range(bits, signed))),
            &Kind::Float { bits } => View::Number(Some(range(bits, false))),
            Kind::Never => View::Empty,
            Kind::Str => View::List {
                item: None,
                length: Length::InMemory,
            },
            &Kind::Slice(item) => list(item, Length::InMemory),
            &Kind::Array(item, count) => list(item, Length::Fixed(count)),
            &Kind::Ref { mutable: true, to } => View::Borrow(to),
            &Kind::Ref { to, .. } | &Kind::Pattern(to) => View::Transparent(to),
            Kind::Tuple(parts)
            | Kind::Closure {
                captures: parts, ..
            } => View::Fields(parts.clone()),
            Kind::FnDef(_) => View::Fields(vec![]),
            Kind::Ptr { .. } | Kind::Other => View::Opaque,
            Kind::Adt(adt) => {
                let (krate, name) = adt.path.split_once("::").unwrap_or_default();
                let is_global = |at: usize| {
                    adt.args
                        .get(at)
                        .is_none_or(|&it| self.program.types[it].name == "alloc::alloc::Global")
                };
                match name {
                    "Int" if krate == GHOST => View::Number(None),
                    "Seq" if krate == GHOST => list(adt.args[0], Length::Any),
                    "vec::Vec" if adt.is_std && is_global(1) => list(adt.args[0], Length::InMemory),
                    "boxed::Box" if adt.is_std && is_global(1) => View::Transparent(adt.args[0]),
                    "cell::UnsafeCell" if adt.is_std => View::Opaque,
                    _ => match adt.shape {
                        Shape::Union => View::Opaque,
                        Shape::Struct => {
                            View::Fields(adt.variants[0].fields.iter().map(|it| it.1).collect())
                        }
                        Shape::Enum if adt.variants.is_empty() => View::Empty,
                        Shape::Enum => View::Enum(adt),
                    },
                }
            }
        }
    }

    pub fn inner_types(&self, ty: TyId) -> Vec<TyId> {
        match self.view(ty) {
            View::List { item, .. } => item.into_iter().collect(),
            View::Transparent(to) | View::Borrow(to) => vec![to],
            View::Fields(parts) => parts,
            View::Enum(adt) => adt
                .variants
                .iter()
                .flat_map(|it| &it.fields)
                .map(|it| it.1)
                .collect(),
            _ => match &self.program.types[ty].kind {
                Kind::Adt(adt) if adt.has_cell => adt.args.clone(),
                _ => vec![],
            },
        }
    }

    /// Whether the type, or a type that it contains, passes the test.
    pub fn reaches(&self, ty: TyId, test: &dyn Fn(TyId) -> bool) -> bool {
        let (mut seen, mut todo) = (HashSet::from([ty]), vec![ty]);
        while let Some(it) = todo.pop() {
            if test(it) {
                return true;
            }
            let inner = self.inner_types(it).into_iter();
            todo.extend(inner.filter(|&it| seen.insert(it)));
        }
        false
    }

    pub fn contains_borrow(&mut self, ty: TyId) -> bool {
        if let Some(&known) = self.borrow_holders.get(&ty) {
            return known;
        }
        let contains_borrow = self.reaches(ty, &|it| matches!(self.view(it), View::Borrow(_)));
        self.borrow_holders.insert(ty, contains_borrow);
        contains_borrow
    }

    /// Whether it contains an uninhabited type or a pattern type.
    pub fn may_be_uninhabited(&self, ty: TyId) -> bool {
        let depths = self.least_depths(ty);
        self.reaches(ty, &|it| {
            matches!(self.program.types[it].kind, Kind::Pattern(_)) || !depths.contains_key(&it)
        })
    }

    pub fn is_inhabited(&self, ty: TyId) -> bool {
        self.remembered(Question::Inhabited, ty, || {
            self.least_depths(ty).contains_key(&ty)
        })
    }

    pub fn can_store_pointer(&self, ty: TyId) -> bool {
        // These point only to what they own.
        let owners = ["::collections::", "alloc::rcs::", "core::cell::"];
        let (mut seen, mut todo) = (HashSet::from([ty]), vec![ty]);
        while let Some(it) = todo.pop() {
            let inner = match &self.program.types[it].kind {
                Kind::Adt(adt) if adt.is_std && owners.iter().any(|it| adt.path.contains(it)) => {
                    adt.args.clone()
                }
                _ if matches!(self.view(it), View::Opaque) => return true,
                _ => self.inner_types(it),
            };
            todo.extend(inner.into_iter().filter(|&it| seen.insert(it)));
        }
        false
    }

    pub fn is_opaque(&self, ty: TyId) -> bool {
        self.remembered(Question::Opaque, ty, || {
            self.reaches(ty, &|it| matches!(self.view(it), View::Opaque))
        })
    }

    pub fn is_recursive_type(&self, ty: TyId) -> bool {
        self.inner_types(ty)
            .into_iter()
            .any(|inner| self.reaches(inner, &|it| it == ty))
    }

    pub fn drops_only_memory(&self, ty: TyId) -> bool {
        !self.reaches(ty, &|it| {
            let kind = &self.program.types[it];
            match (self.view(it), &kind.kind) {
                (View::List { .. } | View::Transparent(_), _) => false,
                (View::Opaque, Kind::Adt(adt))
                    if adt.is_std && adt.path == "core::cell::UnsafeCell" =>
                {
                    false
                }
                (View::Opaque, _) => kind.needs_drop,
                (_, Kind::Adt(adt)) => adt.has_drop_impl,
                _ => false,
            }
        })
    }

    pub fn has_no_sort(&self, ty: TyId) -> bool {
        let it = &self.program.types[ty];
        match (self.view(ty), &it.kind) {
            (View::Borrow(_), _) => true,
            (_, Kind::Ref { .. }) => self.is_recursive_type(ty),
            (_, Kind::Array(..)) => it.size.is_none(),
            _ => self.fields_in(ty) > MOST_FIELDS,
        }
    }

    /// Counts as the solver does when it declares the sort: a nested type each time it is used, and
    /// a type that leads back to an enclosing one once.
    fn fields_in(&self, ty: TyId) -> u64 {
        const UNFINISHED: u64 = 0;
        let ty = self.plain(ty);
        if !matches!(self.view(ty), View::Fields(_) | View::Enum(_)) {
            return 1;
        }
        if let Some(&known) = self.field_counts.borrow().get(&ty) {
            return known;
        }
        self.field_counts.borrow_mut().insert(ty, UNFINISHED);
        let each = self.inner_types(ty).into_iter();
        let each: Vec<u64> = each.map(|it| self.fields_in(it)).collect();
        let count = match each.contains(&UNFINISHED) {
            true => 1,
            false => each.into_iter().fold(1, u64::saturating_add),
        };
        self.field_counts.borrow_mut().insert(ty, count);
        count
    }

    pub fn sort(&mut self, ty: TyId) -> Outcome<Sort> {
        if self.is_handle(ty) {
            return Ok(Sort::Int);
        }
        if let Some(&sort) = self.sorts.get(&ty) {
            return Ok(sort);
        }
        // Checked first, so that no sort is left incomplete.
        if self.reaches(ty, &|it| self.has_no_sort(it)) {
            let name = self.program.types[ty].name.clone();
            return self.unsupported(match self.fields_in(ty) > MOST_FIELDS {
                true => Construct::TypeWithTooManyFields(name),
                false => Construct::TypeWithoutSort(name),
            });
        }
        let sort = self.new_sort(ty);
        self.sorts.insert(ty, sort);
        Ok(sort)
    }

    fn sort_unchecked(&mut self, ty: TyId) -> Sort {
        match self.sorts.get(&ty) {
            Some(&sort) => sort,
            None => self.new_sort(ty),
        }
    }

    fn new_sort(&mut self, ty: TyId) -> Sort {
        let name = &self.program.types[ty].name;
        let cases: Vec<(String, Big, Fields)> = match self.view(ty) {
            View::Bool => return Sort::Bool,
            View::Number(_) => return Sort::Int,
            View::Opaque => return Sort::Opaque(ty as u32),
            View::Borrow(_) => unreachable!(),
            View::Transparent(to) => return self.sort_unchecked(to),
            View::List { item, .. } => return self.list_sort(item),
            View::Empty => vec![(name.clone(), Big::ZERO, vec![])],
            View::Fields(parts) => match &self.program.types[ty].kind {
                Kind::Adt(adt) => vec![(
                    adt.variants[0].name.clone(),
                    Big::ZERO,
                    adt.variants[0].fields.clone(),
                )],
                _ => vec![(
                    String::new(),
                    Big::ZERO,
                    parts
                        .into_iter()
                        .enumerate()
                        .map(|(at, it)| (at.to_string(), it))
                        .collect(),
                )],
            },
            View::Enum(adt) => adt
                .variants
                .iter()
                .map(|it| (it.name.clone(), big(it.discriminant), it.fields.clone()))
                .collect(),
        };
        let at = self.terms.data.len();
        self.terms.data.push(DataSort { cases: vec![] });
        self.sorts.insert(ty, Sort::Data(at as u32));
        for (name, discriminant, fields) in cases {
            let parts = fields
                .into_iter()
                .map(|(name, it)| (name, self.sort_unchecked(it)))
                .collect();
            self.terms.data[at].cases.push(Case {
                name,
                discriminant,
                parts,
            });
        }
        Sort::Data(at as u32)
    }

    pub fn plain(&self, mut ty: TyId) -> TyId {
        while let View::Transparent(to) = self.view(ty) {
            ty = to;
        }
        ty
    }

    pub fn range_of(&self, ty: TyId) -> Option<(Big, Big)> {
        if let View::Number(range) = self.view(self.plain(ty)) {
            range
        } else {
            None
        }
    }

    /// `None` means the bytes of a `str`. Each item type or integer range has its own sort, because
    /// an out-of-range read gives one fixed value for each list and index.
    fn list_sort(&mut self, item: Option<TyId>) -> Sort {
        let (key, item, range) = match item.map(|it| self.plain(it)) {
            Some(item) if self.range_of(item).is_none() => {
                (format!("list {item}"), self.sort_unchecked(item), None)
            }
            Some(item) => (
                format!("list {:?}", self.range_of(item)),
                Sort::Int,
                self.range_of(item),
            ),
            None => (
                format!("list {:?}", Some(range(8, false))),
                Sort::Int,
                Some(range(8, false)),
            ),
        };
        let lists = &mut self.terms.lists;
        Sort::List(*self.names.entry(key).or_insert_with(|| {
            lists.push(ListSort { item, range });
            lists.len() as u32 - 1
        }))
    }

    /// The validity condition of the type. It stops at list items, at recursion and at a depth
    /// limit. The length of a slice, `Vec` or `str` is bounded only if `runs` is true.
    pub fn valid(&mut self, ty: TyId, value: Term, runs: bool, above: &mut Vec<TyId>) -> Term {
        if above.contains(&ty) || above.len() > 10 || self.is_handle(ty) {
            return TRUE;
        }
        above.push(ty);
        let valid = match self.view(ty) {
            View::Number(Some((least, most))) => self.terms.within(least, value, most),
            // An empty enum is an old way to declare a C object, so a pointer to one can exist.
            View::Empty => self.terms.bool(above.iter().any(
                |&it| matches!(self.view(it), View::Transparent(to) if !self.is_inhabited(to)),
            )),
            View::Transparent(to) => self.valid(to, value, runs, above),
            View::List {
                length: Length::Fixed(count),
                ..
            } => {
                let (length, count) = (self.terms.length(value), self.terms.int(count.into()));
                self.terms.eq(length, count)
            }
            View::List {
                length: Length::InMemory,
                item,
            } if runs => {
                let has_size = item.is_none_or(|it| self.program.types[it].size > Some(0));
                let most = range(self.program.pointer_bits, has_size).1;
                let length = self.terms.length(value);
                self.terms.within(Big::ZERO, length, most)
            }
            View::Fields(parts) => {
                let mut valid = self.valid_parts(&parts, 0, value, runs, above);
                if self.non_zero(ty).is_some() {
                    let (number, zero) = (self.number_in(ty, value), self.terms.int(0));
                    let is_zero = self.terms.eq(number, zero);
                    let not_zero = self.terms.not(is_zero);
                    valid = self.terms.and(valid, not_zero);
                }
                valid
            }
            View::Enum(adt) => {
                let mut all = vec![];
                for (case, variant) in adt.variants.iter().enumerate() {
                    let parts: Vec<TyId> = variant.fields.iter().map(|it| it.1).collect();
                    let valid = self.valid_parts(&parts, case as u32, value, runs, above);
                    let is = self.terms.is(case as u32, value);
                    all.push(self.terms.implies(is, valid));
                }
                self.terms.all(&all)
            }
            _ => TRUE,
        };
        above.pop();
        valid
    }

    fn contains_recursive_type(&self, ty: TyId) -> bool {
        self.remembered(Question::Recursive, ty, || {
            self.reaches(ty, &|it| self.is_recursive_type(it))
        })
    }

    /// For each type in `ty` that has a value, how deep its shallowest value is nested.
    fn least_depths(&self, ty: TyId) -> HashMap<TyId, u32> {
        let (mut left, mut todo) = (HashSet::from([ty]), vec![ty]);
        while let Some(it) = todo.pop() {
            let inner = self.inner_types(it).into_iter();
            todo.extend(inner.filter(|&it| left.insert(it)));
        }
        let mut depths = HashMap::new();
        for depth in 0.. {
            let is_known = |it: &TyId| depths.contains_key(it);
            let has_value = |&it: &TyId| match self.view(it) {
                View::Empty => false,
                View::List {
                    length: Length::Any | Length::InMemory | Length::Fixed(0),
                    ..
                } => true,
                View::Enum(adt) => {
                    (adt.variants.iter()).any(|it| it.fields.iter().all(|it| is_known(&it.1)))
                }
                _ => self.inner_types(it).iter().all(is_known),
            };
            let found: Vec<TyId> = left.extract_if(has_value).collect();
            if found.is_empty() {
                break;
            }
            depths.extend(found.into_iter().map(|it| (it, depth)));
        }
        depths
    }

    /// Whether `deeply_valid` may accept fields that no value of the type has.
    pub fn hides_fields(&self, ty: TyId) -> bool {
        const KNOWN: [&str; 7] = [
            "alloc::string::String",
            "core::mem::manually_drop::ManuallyDrop",
            "core::mem::maybe_dangling::MaybeDangling",
            "core::net::ip_addr::Ipv",
            "core::num::niche_types::NonZero",
            "core::ops::range::RangeInclusive",
            "core::pin::Pin",
        ];
        let is_known = |adt: &Adt| adt.is_std && KNOWN.iter().any(|it| adt.path.starts_with(it));
        matches!((self.view(ty), &self.program.types[ty].kind), (View::Fields(_), Kind::Adt(adt)) if adt.hides_fields && !is_known(adt))
            && self.non_zero(ty).is_none()
    }

    /// A sufficient condition for the value and everything nested in it to be valid.
    pub fn deeply_valid(&mut self, ty: TyId, value: Term) -> Term {
        let depths = self.least_depths(ty);
        self.valid_within(ty, value, MOST_RECURSIVE_PLACES, &depths, &mut vec![])
    }

    /// The recursive parts share `room`. Where it isn't enough, the value has to be a shallow one.
    fn valid_within(
        &mut self,
        ty: TyId,
        value: Term,
        room: usize,
        depths: &HashMap<TyId, u32>,
        above: &mut Vec<TyId>,
    ) -> Term {
        let cases: Vec<Vec<TyId>> = match self.view(ty) {
            View::Fields(parts) => vec![parts],
            View::Enum(adt) => adt
                .variants
                .iter()
                .map(|it| it.fields.iter().map(|it| it.1).collect())
                .collect(),
            _ => vec![],
        };
        let is_recursive = self.contains_recursive_type(ty);
        let sharing = cases.iter().flatten();
        let sharing = sharing.filter(|&&it| self.contains_recursive_type(it));
        let room = room / sharing.count().max(1);
        let is_cut = is_recursive && room == 0;
        if !is_cut && above.iter().filter(|&&it| it == ty).count() >= 2 {
            return FALSE;
        }
        let is_shallower = |part: &TyId| {
            (depths.get(part).zip(depths.get(&ty))).is_some_and(|(part, whole)| part < whole)
        };
        above.push(ty);
        let mut all = vec![];
        // For the others it would repeat at each level what the parts add.
        if !is_recursive || matches!(self.view(ty), View::List { .. }) {
            all.push(self.valid(ty, value, true, &mut vec![]));
        }
        let is_text = |it: &TyId| matches!(&self.program.types[*it].kind, Kind::Adt(adt) if adt.is_std && adt.path == "alloc::string::String");
        let is_text = above.iter().any(is_text);
        match self.view(ty) {
            View::Transparent(to) if is_cut && !is_shallower(&to) => all.push(FALSE),
            View::Transparent(to) => all.push(self.valid_within(to, value, room, depths, above)),
            View::Number(_) if matches!(self.program.types[ty].kind, Kind::Char) => {
                let (low, high) = (
                    self.terms.within(Big::ZERO, value, 0xd7ff.into()),
                    self.terms.within(0xe000.into(), value, 0x10_ffff.into()),
                );
                all.push(self.terms.or(low, high));
            }
            View::Fields(_) if matches!(&self.program.types[ty].kind, Kind::Adt(adt) if adt.is_std && adt.path == "core::ops::range::RangeInclusive") =>
            {
                let is_exhausted = self.terms.part(value, 0, 2);
                all.push(self.terms.not(is_exhausted));
            }
            View::List { item, .. } => {
                let (at, length) = (self.terms.bound(Sort::Int), self.terms.length(value));
                let (inside, found) = (self.inside(at, None, length), self.terms.at(value, at));
                let claim = match item {
                    Some(item)
                        if matches!(self.program.types[item].kind, Kind::Int { .. })
                            && !is_text =>
                    {
                        TRUE
                    }
                    Some(item) if is_cut && !is_shallower(&item) => FALSE,
                    Some(item) if !is_text => self.valid_within(item, found, room, depths, above),
                    _ => self.terms.within(Big::ZERO, found, 0x7f.into()),
                };
                // A `forall` that doesn't mention an item has no trigger, so the solver ignores it.
                let most = if claim == FALSE { 0 } else { 1 << 32 };
                let claim = self.terms.implies(inside, claim);
                if most > 0 {
                    all.push(self.terms.forall(&[at], claim));
                }
                all.push(self.terms.within(Big::ZERO, length, most.into()));
            }
            _ => {}
        }
        let shallowest = (cases.iter()).position(|parts| parts.iter().all(is_shallower));
        for (case, parts) in cases.into_iter().enumerate() {
            let is_deep =
                |it: &TyId| self.contains_recursive_type(*it) && depths.get(it) != Some(&0);
            if is_cut && Some(case) != shallowest && parts.iter().any(is_deep) {
                let is = self.terms.is(case as u32, value);
                all.push(self.terms.not(is));
                continue;
            }
            for (at, ty) in parts.into_iter().enumerate() {
                let (is, part) = (
                    self.terms.is(case as u32, value),
                    self.terms.part(value, case as u32, at as u32),
                );
                let claim = self.valid_within(ty, part, room, depths, above);
                all.push(self.terms.implies(is, claim));
            }
        }
        above.pop();
        self.terms.all(&all)
    }

    fn valid_parts(
        &mut self,
        parts: &[TyId],
        case: u32,
        value: Term,
        runs: bool,
        above: &mut Vec<TyId>,
    ) -> Term {
        let mut all = vec![];
        for (at, &ty) in parts.iter().enumerate() {
            let part = self.terms.part(value, case, at as u32);
            all.push(self.valid(ty, part, runs, above));
        }
        self.terms.all(&all)
    }
}
