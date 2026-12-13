//! What is known at one point of a body, on the paths that agree on it.

use crate::states::domain::{FALSE, Set, Slots, TRUE};
use crate::states::paths::Path;
use crate::states::record::Map;

/// A value that the body did not make: a field of an object as it was found, a parameter, or
/// with [`OWN`] whatever the path was last given.
pub type Key = (Path, u32);

pub const OWN: u32 = u32::MAX;
pub const PARAMS: Path = Path::MAX;

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Val {
    /// A field that the body has written.
    Own,
    Alias(Key, Map),
}

/// An object without an entry is in any state that its group can be seen in.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Object {
    Entry { arg: u32, stale: Slots },
    Built,
}

#[derive(Clone, PartialEq, Eq, Debug)]
pub struct Sorted<K, V>(pub Vec<(K, V)>);

impl<K: Ord + Copy, V: Copy> Sorted<K, V> {
    pub fn get(&self, key: K) -> Option<V> {
        let at = self.0.binary_search_by_key(&key, |it| it.0).ok()?;
        Some(self.0[at].1)
    }

    pub fn insert(&mut self, key: K, value: V) {
        match self.0.binary_search_by_key(&key, |it| it.0) {
            Ok(at) => self.0[at].1 = value,
            Err(at) => self.0.insert(at, (key, value)),
        }
    }

    pub fn remove(&mut self, key: K) -> Option<V> {
        let at = self.0.binary_search_by_key(&key, |it| it.0).ok()?;
        Some(self.0.remove(at).1)
    }
}

#[derive(Clone, PartialEq, Eq, Debug)]
pub struct State {
    pub vals: Sorted<Path, Val>,
    /// The classes that a value can be in, where that is not all of them.
    pub guards: Sorted<Key, Set>,
    pub objects: Sorted<Path, Object>,
    /// For each object with writes that are not shown yet, the slots read since.
    pub peeked: Sorted<Path, Slots>,
}

impl State {
    pub fn new() -> State {
        State {
            vals: Sorted(Vec::new()),
            guards: Sorted(Vec::new()),
            objects: Sorted(Vec::new()),
            peeked: Sorted(Vec::new()),
        }
    }

    /// The keys that some path is an alias of.
    pub fn aliased(&self) -> impl Iterator<Item = Key> {
        self.vals.0.iter().filter_map(|it| match it.1 {
            Val::Alias(key, _) => Some(key),
            Val::Own => None,
        })
    }

    pub fn aliases(&self, key: Key) -> Vec<(Path, Map)> {
        let of_key = |&(path, val): &(Path, Val)| match val {
            Val::Alias(to, map) if to == key => Some((path, map)),
            _ => None,
        };
        self.vals.0.iter().filter_map(of_key).collect()
    }

    pub fn refers_to(&self, source: Path) -> bool {
        (self.vals.0.iter()).any(|it| matches!(it.1, Val::Alias(key, _) if key.0 == source))
    }

    /// The keys whose guards differ, with both guards.
    fn differences(&self, other: &State, all: &impl Fn(Key) -> Set) -> Vec<(Key, Set, Set)> {
        let mut found = Vec::new();
        for &(key, set) in &self.guards.0 {
            let theirs = other.guards.get(key).unwrap_or_else(|| all(key));
            if theirs != set {
                found.push((key, set, theirs));
            }
        }
        let only_theirs = (other.guards.0.iter()).filter(|it| self.guards.get(it.0).is_none());
        found.extend(only_theirs.map(|&(key, set)| (key, all(key), set)));
        found
    }

    pub fn covers(&self, other: &State, all: &impl Fn(Key) -> Set) -> bool {
        let covers_object = |&(path, ours): &(Path, Object)| match (ours, other.objects.get(path)) {
            (Object::Entry { stale, .. }, Some(Object::Entry { stale: theirs, .. })) => {
                stale.has_all(theirs)
            }
            (ours, theirs) => Some(ours) == theirs,
        };
        self.vals == other.vals
            && self.objects.0.iter().all(covers_object)
            && (other.objects.0.iter())
                .all(|it| it.1 != Object::Built || self.objects.get(it.0).is_some())
            && (self.guards.0.iter())
                .all(|&(key, set)| other.guards.get(key).unwrap_or_else(|| all(key)) & !set == 0)
    }

    /// One state that stands for both and for nothing else, if there is one.
    pub fn merged(
        &self,
        other: &State,
        all: &impl Fn(Key) -> Set,
        is_bool: &impl Fn(Path) -> bool,
    ) -> Option<State> {
        if self.vals != other.vals || self.objects != other.objects {
            return None;
        }
        let mut differences = self.differences(other, all);
        // After `x = matches!(y, A)`, `x` is a function of `y`.
        let follows = |&(key, ours, theirs): &(Key, Set, Set)| {
            key.1 == OWN && is_bool(key.0) && ours | theirs == TRUE | FALSE && ours & theirs == 0
        };
        let lead = differences.iter().position(|it| !follows(it)).unwrap_or(0);
        let (key, ours, theirs) = differences.swap_remove(lead);
        if !differences.iter().all(follows) || (!differences.is_empty() && ours & theirs != 0) {
            return None;
        }
        let mut merged = self.clone();
        merged.set_guard(key, ours | theirs, all(key));
        for (follower, value, _) in differences {
            let map = Map::In(if value == TRUE { ours } else { theirs });
            merged.guards.remove(follower);
            for (path, then) in merged.aliases(follower) {
                merged.vals.insert(path, Val::Alias(key, map.then(then)));
            }
            merged.vals.insert(follower.0, Val::Alias(key, map));
        }
        Some(merged)
    }

    pub fn distance(&self, other: &State, all: &impl Fn(Key) -> Set) -> usize {
        let only = |a: &State, b: &State| {
            a.vals
                .0
                .iter()
                .filter(|it| b.vals.get(it.0) != Some(it.1))
                .count()
        };
        self.differences(other, all).len() + 2 * (only(self, other) + only(other, self))
    }

    pub fn set_guard(&mut self, key: Key, set: Set, all: Set) {
        if set & all == all {
            self.guards.remove(key);
        } else {
            self.guards.insert(key, set & all);
        }
    }
}
