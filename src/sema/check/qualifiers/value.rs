//! Where a value can come from.

use super::vocabulary::Origins;
use crate::atom::Atom;
use crate::util::SharedSort;
use smallvec::SmallVec;
use std::rc::Rc;

/// Parts of parts are told apart down to this depth.
const MAX_DEPTH: u8 = 4;

/// The same for the number of values in one, in which one that has sources or parts counts as `STRUCTURED`.
const MAX_SIZE: u32 = 512;
const STRUCTURED: u32 = 16;

/// The sources after these aren't followed.
const MAX_SOURCES: usize = 12;

/// How deep the properties of a parameter are told apart.
const MAX_PATH: usize = 5;

/// Steps of a path that aren't properties: an element, and what a promise leads to.
pub(super) const ELEMENT: Atom = Atom(u32::MAX);
const AWAITED: Atom = Atom(u32::MAX - 1);
/// The names of the properties.
const NAMES: Atom = Atom(u32::MAX - 2);

/// Whether a step of a path is a property's name.
pub(super) fn is_name(step: Atom) -> bool {
    step.0 < NAMES.0
}

/// A parameter of the function being summarized, or a property of one.
#[derive(Copy, Clone, PartialEq, Eq, PartialOrd, Ord, Debug)]
pub(super) struct Source {
    pub(super) param: u32,
    /// `b`, `c` of `a.b.c`, filled up with `Atom::NONE`.
    path: [u32; MAX_PATH],
}

impl Source {
    pub(super) fn path(self) -> impl Iterator<Item = Atom> {
        let names = self.path.into_iter().map(Atom);
        names.take_while(|it| !it.is_none())
    }

    /// The part of the argument that it stands for.
    #[optimize(size)]
    pub(super) fn part_of(self, argument: &Value) -> Value {
        self.path()
            .fold(argument.clone(), |value, step| value.after(step))
    }

    /// Returns false if the path is too long. The source is then dropped: a shorter path would stand for other
    /// properties too, and report those.
    #[optimize(size)]
    fn enter(&mut self, name: Atom) -> bool {
        if matches!(name, AWAITED | NAMES) && self.path().last() == Some(name) {
            return true;
        }
        let free = self.path.iter_mut().find(|it| **it == Atom::NONE.0);
        free.map(|it| *it = name.0).is_some()
    }
}

/// Sorted.
pub(super) type Sources = SmallVec<[Source; 1]>;

#[optimize(size)]
pub(super) fn join_sources(all: &mut Sources, more: &[Source]) {
    for &source in more {
        if let Err(at) = all.binary_search(&source) {
            all.insert(at, source);
        }
    }
    if all.len() > MAX_SOURCES {
        all.truncate(MAX_SOURCES);
    }
}

#[derive(Clone, Default, PartialEq, Debug)]
pub(super) struct Value {
    /// Who can have chosen the value itself. Those of what an object of the program's own holds are in `parts`.
    pub(super) origins: Origins,
    pub(super) sources: Sources,
    parts: Option<Rc<Parts>>,
    pub(super) promise: Option<Rc<Promise>>,
}

#[derive(Clone, Default, PartialEq, Debug)]
struct Parts {
    /// 0: there is only `folded`.
    depth: u8,
    /// Up to `MAX_SIZE`.
    size: u32,
    /// Sorted.
    named: Vec<(u32, Value)>,
    /// The elements, and the properties that aren't in `named`.
    rest: Value,
    /// What is too deep or too much to be told apart. Reading a property by its name doesn't lead to it: it would be
    /// reported for other properties too.
    folded: Value,
}

/// What a promise leads to.
#[derive(Clone, Default, PartialEq, Debug)]
pub(super) struct Promise {
    pub(super) value: Value,
    /// `None`: nothing says that it rejects.
    pub(super) rejects: Option<Origins>,
    /// The facts that hold once it's fulfilled. Sorted.
    pub(super) gives: Vec<Box<[u8]>>,
}

impl Value {
    pub(super) fn of(origins: Origins) -> Value {
        Value {
            origins,
            ..Value::default()
        }
    }

    pub(super) fn of_param(param: usize) -> Value {
        let source = Source {
            param: param as u32,
            path: [Atom::NONE.0; MAX_PATH],
        };
        Value {
            sources: smallvec::smallvec![source],
            ..Value::default()
        }
    }

    pub(super) fn of_promise(promise: Promise) -> Value {
        Value {
            promise: Some(Rc::new(promise)),
            ..Value::default()
        }
    }

    /// An object or an array of the program's own.
    #[optimize(size)]
    pub(super) fn of_parts(named: Vec<(Atom, Value)>, rest: Value) -> Value {
        let mut all = Parts {
            depth: rest.depth() + 1,
            rest,
            ..Parts::default()
        };
        for (name, value) in named {
            all.depth = all.depth.max(value.depth() + 1);
            match all.named.binary_search_by_key(&name.0, |it| it.0) {
                Ok(at) => all.named[at].1 = value,
                Err(at) => all.named.insert(at, (name.0, value)),
            }
        }
        all.into_value(Value::default())
    }

    fn size(&self) -> u32 {
        let promised = self.promise.as_ref().map_or(0, |it| it.value.size());
        let is_plain = self.sources.is_empty() && self.parts.is_none() && self.promise.is_none();
        let own = if is_plain { 1 } else { STRUCTURED };
        own + promised + self.parts.as_ref().map_or(0, |it| it.size)
    }

    fn depth(&self) -> u8 {
        let promised = self.promise.as_ref().map_or(0, |it| it.value.depth());
        promised.max(self.parts.as_ref().map_or(0, |it| it.depth))
    }

    pub(super) fn is_unknown(&self) -> bool {
        *self == Value::default()
    }

    #[optimize(size)]
    pub(super) fn join(&mut self, other: &Value) {
        if other.is_unknown() || std::ptr::eq(self, other) {
            return;
        }
        self.parts = match (self.parts.take(), &other.parts) {
            (None, None) => None,
            (None, Some(theirs)) => {
                let own = other.without_parts();
                theirs.joined_with(&own, &self.without_parts()).bounded()
            }
            (Some(ours), None) => {
                let own = self.without_parts();
                ours.joined_with(&own, &other.without_parts()).bounded()
            }
            (Some(ours), Some(theirs)) if Rc::ptr_eq(&ours, theirs) => Some(ours),
            (Some(ours), Some(_)) => ours.joined_with(&self.without_parts(), other).bounded(),
        };
        self.promise = match (self.promise.take(), &other.promise) {
            (Some(ours), Some(theirs)) => {
                let mut both = (*ours).clone();
                both.value.join(&theirs.value);
                both.rejects = match (both.rejects, theirs.rejects) {
                    (Some(one), Some(two)) => Some(one | two),
                    (one, two) => one.or(two),
                };
                both.gives
                    .retain(|fact| theirs.gives.binary_search(fact).is_ok());
                Some(Rc::new(both))
            }
            (ours, theirs) => ours.or_else(|| theirs.clone()),
        };
        self.origins |= other.origins;
        join_sources(&mut self.sources, &other.sources);
    }

    /// The value where two paths meet. A fact that only one of two promises gives doesn't hold.
    pub(super) fn join_path(&mut self, other: &Value) {
        let has_both = self.promise.is_some() && other.promise.is_some();
        self.join(other);
        if !has_both
            && let Some(promise) = &mut self.promise
            && !promise.gives.is_empty()
        {
            Rc::make_mut(promise).gives.clear();
        }
    }

    pub(super) fn without_parts(&self) -> Value {
        Value {
            origins: self.origins,
            sources: self.sources.clone(),
            ..Value::default()
        }
    }

    /// The names of its properties. What they hold says nothing about them.
    pub(super) fn names(&self) -> Value {
        let mut names = self.without_parts();
        names.enter(NAMES);
        names
    }

    /// The value and everything in it as one.
    #[optimize(size)]
    pub(super) fn whole(&self) -> Value {
        let mut all = self.without_parts();
        if let Some(parts) = &self.parts {
            all.join(&parts.whole());
        }
        if let Some(promise) = &self.promise {
            all.join(&promise.value.whole());
        }
        all
    }

    /// The elements, and the properties that aren't known by name.
    pub(super) fn unnamed_parts(&self) -> Value {
        let parts = self.parts.as_ref();
        parts.map_or_else(Value::default, |it| it.rest.clone())
    }

    /// An object that holds `value` somewhere.
    #[optimize(size)]
    fn of_folded(value: &Value) -> Value {
        let parts = Parts {
            folded: value.whole(),
            ..Parts::default()
        };
        match parts.folded.is_unknown() {
            true => Value::default(),
            false => parts.into_value(Value::default()),
        }
    }

    /// What it holds that isn't told apart.
    pub(super) fn folded_parts(&self) -> Value {
        let parts = self.parts.as_ref();
        parts.map_or_else(Value::default, |it| Value::of_folded(&it.folded))
    }

    /// The parts below `depth` aren't told apart.
    #[optimize(size)]
    fn limited(&self, depth: u8) -> Value {
        if self.depth() <= depth {
            return self.clone();
        }
        let parts = self.parts.as_ref().map(|it| match it.depth > depth {
            true => Rc::new(it.limited(depth)),
            false => Rc::clone(it),
        });
        let promise = self.promise.as_ref().map(|it| {
            Rc::new(Promise {
                value: it.value.limited(depth),
                ..(**it).clone()
            })
        });
        Value {
            parts,
            promise,
            ..self.clone()
        }
    }

    #[optimize(size)]
    fn enter(&mut self, step: Atom) {
        self.sources.retain(|source| source.enter(step));
        self.sources.shared_sort_unstable();
        self.sources.dedup();
    }

    /// What a step of a path leads to.
    pub(super) fn after(&self, step: Atom) -> Value {
        match step {
            ELEMENT => self.property(None),
            AWAITED => self.awaited(),
            NAMES => self.names(),
            name => self.property(Some(name)),
        }
    }

    /// `None`: an element, or a property whose name isn't known.
    #[optimize(size)]
    pub(super) fn property(&self, name: Option<Atom>) -> Value {
        let mut own = self.without_parts();
        own.enter(name.unwrap_or(ELEMENT));
        let Some(parts) = &self.parts else {
            return own;
        };
        match name {
            Some(name) => match parts.named.binary_search_by_key(&name.0, |it| it.0) {
                // It has been written since.
                Ok(at) => return parts.named[at].1.clone(),
                Err(_) => own.join(&parts.rest),
            },
            None => {
                own.join(&parts.rest);
                own.join(&Value::of_folded(&parts.folded));
                parts.named.iter().for_each(|it| own.join(&it.1));
            }
        }
        own
    }

    /// An array with some of the elements.
    pub(super) fn elements(&self) -> Value {
        Value::of_parts(Vec::new(), self.property(None))
    }

    /// The elements can have changed places.
    #[optimize(size)]
    pub(super) fn mix_elements(&mut self) {
        let Some(parts) = self.parts.take() else {
            return;
        };
        let mut all = parts.rest.clone();
        parts.named.iter().for_each(|it| all.join(&it.1));
        let mixed = Parts {
            depth: all.depth() + 1,
            rest: all,
            folded: parts.folded.clone(),
            ..Parts::default()
        };
        *self = mixed.into_value(std::mem::take(self));
    }

    /// True if `property` knows the property itself.
    pub(super) fn knows_property(&self, name: Atom) -> bool {
        let parts = self.parts.as_ref();
        parts.is_some_and(|it| it.named.binary_search_by_key(&name.0, |it| it.0).is_ok())
    }

    /// What an annotation says, and for the properties that it says nothing about what `self` has.
    #[optimize(size)]
    pub(super) fn declared_as(mut self, declared: Value) -> Value {
        if declared.is_unknown() {
            return self;
        }
        if let Some(promise) = &declared.promise {
            return Value::of_promise(Promise {
                value: self.awaited().declared_as(promise.value.clone()),
                ..(**promise).clone()
            });
        }
        if declared.origins != 0 || declared.parts.is_none() {
            return declared;
        }
        for (name, value) in declared.known_properties() {
            self.set_property(&[name], value);
        }
        if let Some(parts) = &declared.parts
            && !parts.rest.is_unknown()
        {
            if let Some(own) = &mut self.parts {
                Rc::make_mut(own).rest = Value::default();
            }
            self.add_element(&parts.rest);
        }
        self.join(&declared.folded_parts());
        self
    }

    #[optimize(size)]
    pub(super) fn known_properties(&self) -> Vec<(Atom, Value)> {
        let named = self.parts.iter().flat_map(|it| &it.named);
        named.map(|it| (Atom(it.0), it.1.clone())).collect()
    }

    /// Adds a fact that holds once the promise is fulfilled.
    #[optimize(size)]
    pub(super) fn give_later(&mut self, fact: &[u8]) {
        let promise = Rc::make_mut(self.promise.get_or_insert_default());
        if let Err(at) = promise.gives.binary_search_by(|it| (**it).cmp(fact)) {
            promise.gives.insert(at, fact.into());
        }
    }

    /// Replaces the property at the end of `path`.
    #[optimize(size)]
    pub(super) fn set_property(&mut self, path: &[Atom], value: Value) {
        let Some((&name, rest)) = path.split_first() else {
            *self = value;
            return;
        };
        let mut property = self.property(Some(name));
        property.set_property(rest, value);
        let mut parts = self
            .parts
            .take()
            .map_or_else(Parts::default, |it| (*it).clone());
        parts.depth = parts.depth.max(property.depth() + 1);
        match parts.named.binary_search_by_key(&name.0, |it| it.0) {
            Ok(at) => parts.named[at].1 = property,
            Err(at) => parts.named.insert(at, (name.0, property)),
        }
        *self = parts.into_value(std::mem::take(self));
    }

    /// Joins an element, or a property whose name isn't known.
    #[optimize(size)]
    pub(super) fn add_element(&mut self, value: &Value) {
        let mut parts = self
            .parts
            .take()
            .map_or_else(Parts::default, |it| (*it).clone());
        parts.depth = parts.depth.max(value.depth() + 1);
        parts.rest.join(value);
        parts.named.iter_mut().for_each(|it| it.1.join(value));
        *self = parts.into_value(std::mem::take(self));
    }

    /// What `await` makes of it.
    pub(super) fn awaited(&self) -> Value {
        match &self.promise {
            Some(promise) => {
                let mut value = self.without_parts();
                value.enter(AWAITED);
                value.join(&promise.value);
                value
            }
            None => {
                let mut value = self.clone();
                value.enter(AWAITED);
                value
            }
        }
    }

    /// With each parameter replaced by what is passed.
    #[optimize(size)]
    pub(super) fn with_passed(&self, passed: &dyn Fn(Source) -> Value) -> Value {
        let mut all = Value {
            origins: self.origins,
            ..Value::default()
        };
        for &source in &self.sources {
            all.join(&passed(source));
        }
        if let Some(parts) = &self.parts {
            let named = parts.named.iter();
            let named = named.map(|it| (Atom(it.0), it.1.with_passed(passed)));
            all.join(&Value::of_parts(
                named.collect(),
                parts.rest.with_passed(passed),
            ));
            all.join(&Value::of_folded(&parts.folded.with_passed(passed)));
        }
        if let Some(promise) = &self.promise {
            all.join(&Value::of_promise(Promise {
                value: promise.value.with_passed(passed),
                ..(**promise).clone()
            }));
        }
        all
    }
}

impl Parts {
    #[optimize(size)]
    fn into_value(self, own: Value) -> Value {
        let mut parts = self;
        parts.measure();
        if parts.depth > MAX_DEPTH {
            parts = parts.limited(MAX_DEPTH);
        }
        while parts.size > MAX_SIZE && parts.depth > 1 {
            parts = parts.limited(parts.depth - 1);
        }
        if parts.size > MAX_SIZE {
            parts = Parts {
                depth: 1,
                folded: parts.whole(),
                rest: parts.rest,
                ..Parts::default()
            };
            parts.measure();
        }
        Value {
            parts: Some(Rc::new(parts)),
            ..own
        }
    }

    #[optimize(size)]
    fn measure(&mut self) {
        let named = self.named.iter().map(|it| it.1.size());
        let folded = u32::from(!self.folded.is_unknown());
        self.size = named.sum::<u32>() + self.rest.size() + folded;
    }

    #[optimize(size)]
    fn whole(&self) -> Value {
        let mut all = self.folded.clone();
        all.join(&self.rest.whole());
        self.named.iter().for_each(|it| all.join(&it.1.whole()));
        all
    }

    #[optimize(size)]
    fn limited(&self, depth: u8) -> Parts {
        let mut parts = match depth {
            0 => Parts {
                folded: self.whole(),
                ..Parts::default()
            },
            _ => Parts {
                depth,
                named: (self.named.iter())
                    .map(|it| (it.0, it.1.limited(depth - 1)))
                    .collect(),
                rest: self.rest.limited(depth - 1),
                folded: self.folded.clone(),
                ..Parts::default()
            },
        };
        parts.measure();
        parts
    }

    fn bounded(self) -> Option<Rc<Parts>> {
        self.into_value(Value::default()).parts
    }

    /// `own`: the value that has these parts, without them.
    #[optimize(size)]
    fn joined_with(&self, own: &Value, other: &Value) -> Parts {
        let mut both = self.clone();
        for (name, value) in &mut both.named {
            value.join(&other.property(Some(Atom(*name))));
        }
        let Some(theirs) = &other.parts else {
            both.rest.join(other);
            return both;
        };
        for (name, value) in &theirs.named {
            if let Err(at) = both.named.binary_search_by_key(name, |it| it.0) {
                let mut value = value.clone();
                value.join(&self.rest);
                value.join(&own.property(Some(Atom(*name))));
                both.named.insert(at, (*name, value));
            }
        }
        both.rest.join(&theirs.rest);
        both.folded.join(&theirs.folded);
        both.depth = both.depth.max(theirs.depth);
        both
    }
}
