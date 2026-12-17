// edition:2024
// A search that is run for a yes or no, and then again for its result.
#![allow(mordant_state, mordant_enums, mordant_duplication, mordant_errors, mordant_naming)]
#![allow(tested_then_unwrapped, defaulted_failure, error_collapsed_to_bool, sentinel_integer)]

use std::cell::{Cell, RefCell};
use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};
use std::sync::Mutex;

const STRICT: bool = true;

unsafe extern "C" {
    safe fn next_ticket(queue: u32) -> u32;
    safe fn digit_sum(number: u32) -> u32;
}

fn other() -> bool {
    std::env::args().count() > 1
}

struct Table<K, V> {
    rows: Vec<(K, V)>,
}
enum Slot<'a, K, V> {
    Taken(&'a mut V),
    Free(&'a mut Table<K, V>, K),
}
impl<K: PartialEq, V> Table<K, V> {
    fn locate(&self, key: &K) -> Option<usize> {
        for (at, row) in self.rows.iter().enumerate() {
            if row.0 == *key {
                return Some(at);
            }
        }
        None
    }
    fn contains(&self, key: &K) -> bool {
        self.locate(key).is_some()
    }
    fn lacks(&self, key: &K) -> bool {
        !self.contains(key)
    }
    fn knows(&self, key: &K) -> bool {
        matches!(self.locate(key), Some(_))
    }
    fn read(&self, key: &K) -> Option<&V> {
        self.locate(key).map(|at| &self.rows[at].1)
    }
    fn row_mut(&mut self, key: &K) -> Option<&mut V> {
        let at = self.locate(key)?;
        Some(&mut self.rows[at].1)
    }
    fn pull(&mut self, key: &K) -> Option<V> {
        let Some(at) = self.locate(key) else {
            return None;
        };
        Some(self.rows.remove(at).1)
    }
    fn later(&self, key: &K) -> Option<&V> {
        self.locate(key).and_then(|at| self.rows.get(at + 1)).map(|it| &it.1)
    }
    fn copy(&self, key: &K) -> Option<V>
    where
        V: Clone,
    {
        self.read(key).cloned()
    }
    fn put(&mut self, key: K, value: V) {
        match self.locate(&key) {
            Some(at) => self.rows[at].1 = value,
            None => self.rows.push((key, value)),
        }
    }
    fn slot(&mut self, key: K) -> Slot<'_, K, V> {
        match self.locate(&key) {
            Some(at) => Slot::Taken(&mut self.rows[at].1),
            None => Slot::Free(self, key),
        }
    }
}

struct Ledger<V> {
    rows: Vec<(u8, V)>,
}
struct Line<'a, V> {
    existed: bool,
    value: &'a mut V,
}
impl<V> Ledger<V> {
    fn contains(&self, key: u8) -> bool {
        self.rows.iter().any(|it| it.0 == key)
    }
    fn put(&mut self, key: u8, value: V) {
        self.rows.retain(|it| it.0 != key);
        self.rows.push((key, value));
    }
    fn line(&mut self, key: u8) -> Line<'_, V>
    where
        V: Default,
    {
        let found = self.rows.iter().position(|it| it.0 == key);
        let at = found.unwrap_or(self.rows.len());
        if found.is_none() {
            self.rows.push((key, V::default()));
        }
        Line { existed: found.is_some(), value: &mut self.rows[at].1 }
    }
}

struct Shelf(Vec<(u8, u8)>);
struct Place<'a>(&'a mut Shelf, u8);
impl Shelf {
    fn contains(&self, key: u8) -> bool {
        self.0.iter().any(|it| it.0 == key)
    }
    fn insert(&mut self, key: u8, value: u8) {
        self.0.retain(|it| it.0 != key);
        self.0.push((key, value));
    }
    fn entry(&mut self, key: u8) -> Place<'_> {
        Place(self, key)
    }
}

struct Marks(u64);
impl Marks {
    fn contains(&self, bit: u8) -> bool {
        self.0 >> bit & 1 == 1
    }
    fn is_odd(&self, bit: u8) -> bool {
        self.0.checked_add(bit.into()).is_some()
    }
    fn insert(&mut self, bit: u8) -> bool {
        let before = self.0;
        self.0 |= 1 << bit;
        before != self.0
    }
}
struct Flags(u64);
impl Flags {
    fn contains(&self, bit: u8) -> bool {
        self.0 >> bit & 1 == 1
    }
    fn insert(&mut self, bit: u8) {
        self.0 |= 1 << bit;
    }
}

#[derive(Clone, Copy)]
struct Id(u32);
impl Id {
    fn is_some(self) -> bool {
        self.0 != u32::MAX
    }
}
fn parent(ids: &[Id], at: usize) -> Id {
    ids[at / 2]
}

fn parse(text: &str) -> Result<u8, ()> {
    text.parse().map_err(|_| ())
}
fn is_valid(text: &str) -> bool {
    parse(text).is_ok()
}
fn is_small(text: &str) -> bool {
    matches!(parse(text), Ok(0..10))
}
fn ticket(queue: u32) -> Option<u32> {
    next_ticket(queue).checked_sub(1)
}
fn checksum(number: u32) -> Option<u32> {
    digit_sum(number).checked_sub(1)
}

struct App {
    names: HashMap<u8, String>,
    seen: HashSet<u8>,
    limit: Cell<u8>,
    count: u8,
}
impl App {
    fn has(&self, id: u8) -> bool {
        self.names.contains_key(&id)
    }
    fn name(&self, id: u8) -> Option<&str> {
        self.names.get(&id).map(String::as_str)
    }
    fn below(&self, id: u8) -> Option<u8> {
        self.limit.get().checked_sub(id)
    }
    fn counted(&self, id: u8) -> Option<u8> {
        self.limit.set(id);
        id.checked_sub(1)
    }
    fn scaled(&self, id: u8) -> Option<usize> {
        Some(self.names.get(&id)?.len() * usize::from(self.count))
    }
    fn describe(&self) -> String {
        self.count.to_string()
    }
    fn reset(&mut self) {
        self.names.clear();
    }
}

// Flagged: the maps and sets of `std`.
fn get(map: &HashMap<String, u8>, key: &str) -> u8 {
    if map.contains_key(key) { *map.get(key).unwrap() } else { 0 }
}
fn index(map: &BTreeMap<u8, u8>, key: u8) -> u8 {
    if !map.contains_key(&key) {
        return 0;
    }
    other();
    map[&key]
}
fn get_mut(map: &mut HashMap<u8, u8>, key: u8) {
    if map.contains_key(&key) && other() {
        *map.get_mut(&key).unwrap() += 1;
    }
}
fn remove(set: &mut BTreeSet<u8>, key: u8) -> bool {
    let found = set.contains(&key);
    if found {
        set.remove(&key);
    }
    found
}
fn constant(map: &HashMap<&str, u8>, pairs: &HashMap<(u8, u8), u8>, a: u8) -> u8 {
    if map.contains_key("a") && pairs.contains_key(&(a, 1)) {
        return map["a"] + pairs[&(a, 1)];
    }
    0
}
fn guard(map: &HashMap<u8, u8>, key: Option<u8>) -> u8 {
    match key {
        Some(key) if map.contains_key(&key) => map[&key],
        _ => 0,
    }
}
fn other_field(app: &mut App, id: u8) -> usize {
    if !app.names.contains_key(&id) {
        return 0;
    }
    app.count += 1;
    app.seen.clear();
    app.names[&id].len()
}

// Flagged: the same needle.
fn position(items: &Vec<u8>, item: u8) -> usize {
    if items.contains(&item) { items.iter().position(|it| *it == item).unwrap() } else { 0 }
}
fn find(items: &[(u8, u8)], key: u8) -> u8 {
    if items.iter().any(|it| it.0 == key) { items.iter().find(|it| it.0 == key).unwrap().1 } else { 0 }
}
fn text(line: &str) -> Option<&str> {
    if line.contains('=') { Some(line.split_once('=')?.0) } else { None }
}

// Flagged: pairs that the workspace defines.
fn wrapped<K: PartialEq>(table: &mut Table<K, u8>, key: &K) -> u8 {
    if table.lacks(key) {
        return 0;
    }
    let first = *table.read(key).unwrap();
    if table.knows(key) && other() {
        *table.row_mut(key).unwrap() = 1;
    }
    if table.contains(key) { first + table.pull(key).unwrap() } else { first }
}
fn narrower_unwrapped(table: &Table<u8, u8>) -> u8 {
    if table.contains(&1) { *table.later(&1).unwrap() } else { 0 }
}
fn over_std(app: &App, id: u8) -> usize {
    if app.has(id) { app.name(id).unwrap().len() } else { 0 }
}
fn validator(text: &str) -> u8 {
    if is_valid(text) { parse(text).unwrap_or(0) } else { 1 }
}

// Flagged: the same call twice.
fn inline(text: &str, items: &[u8], at: usize) -> bool {
    parse(text).is_ok() && parse(text) != Ok(1) && items.get(at).is_some() && items.get(at) != Some(&1)
}
fn matched(text: &str) -> u8 {
    if matches!(parse(text), Err(_)) { 0 } else { parse(text).unwrap() }
}
fn own_option(ids: &[Id], at: usize) -> u32 {
    if parent(ids, at).is_some() { parent(ids, at).0 } else { 0 }
}
fn right_operand(items: &[u8], at: usize) -> bool {
    items.get(at).is_some() && Some(&1) == items.get(at)
}
fn cell_untouched(app: &App, id: u8) -> bool {
    app.below(id).is_some() && id.count_ones() > 1 && app.below(id) != Some(1)
}
fn listed_as_pure(number: u32) -> bool {
    checksum(number).is_some() && checksum(number) != Some(1)
}

// Flagged: not there, then added.
fn add_to_set(seen: &mut HashSet<u8>, order: &mut Vec<u8>, id: u8) {
    if !seen.contains(&id) {
        order.push(id);
        seen.insert(id);
    }
}
fn add_to_map(map: &mut HashMap<String, u8>, keys: Vec<String>) {
    for key in keys {
        if map.contains_key(&key) || other() {
            continue;
        }
        map.insert(key, 1);
    }
}
fn add_to_own(table: &mut Table<u8, u8>, ledger: &mut Ledger<u8>, shelf: &mut Shelf, marks: &mut Marks) {
    if !table.contains(&1) && other() {
        table.put(1, 2);
    }
    if !ledger.contains(1) {
        ledger.put(1, 2);
    }
    if !shelf.contains(1) {
        shelf.insert(1, 2);
    }
    if !marks.contains(1) {
        marks.insert(1);
    }
}
fn add_under_guard(map: &RefCell<HashMap<u8, u8>>) {
    let mut map = map.borrow_mut();
    if !map.contains_key(&1) {
        map.insert(1, 2);
    }
}

// Fine: other operands.
fn other_key(map: &HashMap<u8, u8>, more: &HashMap<u8, u8>, a: u8, b: u8) -> u8 {
    if map.contains_key(&a) { map[&b] + more[&a] + map[&(a + 1)] } else { 0 }
}
fn other_needle(items: &[u8], a: u8, b: u8) -> Option<usize> {
    if items.contains(&a) && items.iter().any(|it| *it > a) {
        return (items.iter().position(|it| *it == b)).or(items.iter().position(|it| *it < a));
    }
    None
}
fn other_type(text: &str) -> bool {
    text.parse::<u16>().is_ok() && text.parse::<u8>() != Ok(1)
}
trait Keyed {
    const KEY: u8;
}
fn has_kind<T: Keyed>(map: &HashMap<u8, u8>) -> bool {
    map.contains_key(&{ T::KEY })
}
fn kind<T: Keyed>(map: &HashMap<u8, u8>) -> Option<&u8> {
    map.get(&{ T::KEY })
}
fn other_kind<A: Keyed, B: Keyed>(map: &HashMap<u8, u8>) -> Option<&u8> {
    if has_kind::<A>(map) { kind::<B>(map) } else { None }
}
fn has_next(map: &HashMap<u8, u8>, mut key: u8) -> bool {
    key ^= 1;
    map.contains_key(&key)
}
fn changed_by_wrapper(map: &HashMap<u8, u8>, key: u8) -> u8 {
    if has_next(map, key) { map[&key] } else { 0 }
}
fn shadowed(map: &HashMap<u8, u8>, key: u8) -> u8 {
    if !map.contains_key(&key) {
        return 0;
    }
    let key = key + 1;
    map[&key]
}

// Fine: the operands can change in between.
fn key_assigned(map: &HashMap<u8, u8>, mut key: u8) -> u8 {
    if !map.contains_key(&key) {
        return 0;
    }
    key += 1;
    map[&key]
}
fn binding_assigned(map: &HashMap<u8, u8>, key: Option<u8>) -> u8 {
    match key {
        Some(mut key) if map.contains_key(&key) => {
            key += 1;
            map[&key]
        }
        _ => 0,
    }
}
fn index_assigned(rows: &[HashSet<u8>], mut at: usize) -> Option<&u8> {
    if !rows[at].contains(&1) {
        return None;
    }
    at += 1;
    rows[at].get(&1)
}
fn given_away(app: &mut App, id: u8) -> usize {
    if !app.has(id) {
        return 0;
    }
    app.reset();
    app.name(id).unwrap().len()
}
fn read_by_wrapper(app: &mut App, id: u8) -> usize {
    if !app.has(id) {
        return 0;
    }
    app.count += 1;
    app.scaled(id).unwrap()
}
fn two_phase(map: &mut HashMap<u8, u8>) -> u8 {
    map.insert(1, if map.contains_key(&2) { 1 } else { return 0 });
    map[&2]
}
fn removed_in_loop(map: &mut HashMap<u8, u8>) {
    if map.contains_key(&1) {
        loop {
            map.remove(&1).unwrap();
        }
    }
}
fn cell_set(app: &App, id: u8) -> u8 {
    if app.below(id).is_none() {
        return 0;
    }
    app.limit.set(0);
    app.below(id).unwrap()
}
unsafe fn behind_pointer(app: *const App, alias: &mut App) -> usize {
    unsafe {
        if !(*app).has(1) {
            return 0;
        }
        alias.reset();
        (*app).name(1).unwrap().len()
    }
}
fn pointer_to_local(mut map: HashMap<u8, u8>, clear: fn(*mut HashMap<u8, u8>)) -> u8 {
    let alias = &raw mut map;
    if !map.contains_key(&1) {
        return 0;
    }
    clear(alias);
    map[&1]
}
fn pointer_from_call(map: &mut HashMap<u8, u8>) -> u8 {
    let alias = std::ptr::from_mut(map);
    if !map.contains_key(&1) {
        return 0;
    }
    unsafe { (*alias).clear() };
    map[&1]
}
struct Child(std::ptr::NonNull<App>);
impl Child {
    fn size(&self, id: u8) -> Option<usize> {
        Some(unsafe { self.0.as_ref() }.name(id)?.len())
    }
}
fn back_pointer(child: &Child, owner: &mut App) -> usize {
    if child.size(1).is_none() {
        return 0;
    }
    owner.reset();
    child.size(1).unwrap()
}
fn borrowed_or_locked(a: &RefCell<HashSet<u8>>, b: &Mutex<HashSet<u8>>) {
    if !a.borrow().contains(&1) {
        a.borrow_mut().insert(1);
    }
    if !b.lock().unwrap().contains(&1) {
        b.lock().unwrap().insert(1);
    }
}
async fn awaited(app: *const App) -> bool {
    unsafe { (*app).has(1) && std::future::ready(true).await && (*app).name(1) != Some("") }
}

// Fine: the search has effects.
fn effects(app: &App, items: &mut Vec<u8>, ask: &dyn Fn(u8) -> Option<u8>) -> bool {
    (app.counted(1).is_some() && app.counted(1) != Some(1))
        || (ticket(1).is_some() && ticket(1) != Some(1))
        || (items.pop().is_some() && items.pop() != Some(1))
        || (ask(1).is_some() && ask(1) != Some(1))
        || (std::fs::read("a").is_ok() && std::fs::read("a").is_ok_and(|it| it.is_empty()))
}
fn last_owner(weak: &std::rc::Weak<u8>, strong: std::rc::Rc<u8>) -> bool {
    weak.upgrade().is_some() && {
        drop(strong);
        weak.upgrade() != None
    }
}
fn consumed(mut items: std::slice::Iter<'_, u8>) -> bool {
    items.any(|it| *it == 1) && items.position(|it| *it == 1) != Some(1)
}

// Fine: the test does not decide it, or says something else.
fn either(map: &HashMap<u8, u8>) -> Option<&u8> {
    if !map.contains_key(&1) && other() {
        return None;
    }
    map.get(&1)
}
fn asked_twice(map: &HashMap<u8, u8>) -> bool {
    map.contains_key(&1) && map.get(&1).is_some() && map.contains_key(&1)
}
fn by_number(map: &HashMap<u8, u8>) -> Option<&u8> {
    let step = if map.contains_key(&1) { 1 } else { 2 };
    match step {
        0 => None,
        _ => map.get(&1),
    }
}
fn value_is_used(text: &str, kinds: &[Option<u8>]) -> bool {
    matches!(parse(text), Ok(1 | 2)) && parse(text) != Ok(1)
        || matches!(kinds.first(), Some(None)) && kinds.first() != Some(&Some(1))
        || is_small(text) && parse(text) != Ok(1)
}
fn narrower(table: &Table<u8, u8>) -> Option<&u8> {
    if table.contains(&1) { table.later(&1) } else { Some(&0) }
}
fn narrower_test(table: &Table<u8, u8>) -> u8 {
    if table.later(&1).is_some() { *table.read(&1).unwrap() } else { 0 }
}
fn overwritten(map: &mut HashMap<u8, u8>, marks: &mut Marks) {
    if map.contains_key(&1) {
        map.insert(1, 2);
    }
    if !marks.is_odd(1) {
        marks.insert(1);
    }
}
fn other_arm(text: &str, kind: u8) -> u8 {
    match kind {
        1 | 2 if parse(text).is_err() => 0,
        1 => parse(text).unwrap_or(1),
        _ => 2,
    }
}

// Fine: the call cannot move up to the test.
fn not_always(set: &mut HashSet<u8>, table: &Table<u8, String>, ledger: &mut Ledger<u8>) -> Option<String> {
    if set.contains(&1) && other() {
        set.remove(&1);
    }
    if !set.contains(&2) && other() {
        set.insert(2);
    }
    if !ledger.contains(1) && other() {
        ledger.put(1, 2);
    }
    if table.contains(&1) && other() { table.copy(&1) } else { None }
}
fn owner_read(app: &mut App, id: u8) {
    if !app.names.contains_key(&id) {
        let name = app.describe();
        app.names.insert(id, name);
    }
    if app.seen.contains(&id) {
        app.count = app.seen.len() as u8;
        app.seen.remove(&id);
    }
}
fn key_copied(set: &mut HashSet<String>, key: &str) {
    if !set.contains(key) {
        set.insert(key.to_string());
    }
}
fn key_needed(set: &mut HashSet<String>, map: &mut HashMap<String, usize>, a: String, b: String) {
    if set.contains(&a) {
        drop(a);
    } else {
        set.insert(a);
    }
    if !map.contains_key(&b) {
        let len = b.len();
        map.insert(b, len);
    }
}
fn no_entry(flags: &mut Flags, ledger: &mut Ledger<Id>, shelf: &mut Shelf) -> bool {
    if !flags.contains(1) {
        flags.insert(1);
    }
    if !ledger.contains(1) {
        ledger.put(1, Id(1));
    }
    if shelf.contains(1) {
        return false;
    }
    shelf.insert(1, 2);
    true
}
fn returned_borrow(app: &mut App, id: u8) -> &str {
    if app.names.contains_key(&id) {
        return &app.names[&id];
    }
    app.reset();
    ""
}
fn returned_borrow_or_reset(app: &mut App, id: u8) -> &str {
    if !app.names.contains_key(&id) {
        return "";
    }
    if other() {
        app.reset();
        return "";
    }
    &app.names[&id]
}

// Fine: an assertion, a macro or another build.
macro_rules! check {
    ($it:expr) => {
        if $it {
            return 0;
        }
    };
}
macro_rules! both {
    ($map:expr) => {
        if $map.contains_key(&1) { $map[&1] } else { 0 }
    };
}
fn asserted(map: &HashMap<u8, u8>) -> u8 {
    assert!(map.contains_key(&1));
    debug_assert!(map.contains_key(&2));
    debug_assert!(!map.contains_key(&3) || map[&3] > 1);
    map[&1] + map[&2]
}
fn in_macro(map: &HashMap<u8, u8>) -> u8 {
    check!(!map.contains_key(&2));
    map[&2] + both!(map)
}
fn under_constant(map: &HashMap<u8, u8>) -> u8 {
    if STRICT && !map.contains_key(&1) {
        return 0;
    }
    map[&1]
}
fn under_attribute(map: &mut HashMap<u8, u8>) -> u8 {
    #[cfg(not(feature = "lax"))]
    if !map.contains_key(&1) {
        return 0;
    }
    let first = map[&1];
    if !map.contains_key(&2) {
        return 0;
    }
    #[cfg(feature = "lax")]
    map.clear();
    first + map[&2]
}
fn used_under_attribute(map: &HashMap<u8, u8>) -> u8 {
    if !map.contains_key(&1) {
        return 0;
    }
    #[cfg(not(target_os = "none"))]
    return map[&1];
}

fn main() {}

struct Counted {
    rows: Table<u8, u8>,
    pulls: u8,
}
impl Counted {
    fn has(&self, key: &u8) -> bool {
        self.rows.locate(key).is_some()
    }
    fn count(&mut self) {
        self.pulls += 1;
    }
    fn pull_and_write(&mut self, key: &u8) -> Option<u8> {
        let at = self.rows.locate(key);
        self.pulls += 1;
        Some(self.rows.rows.remove(at?).1)
    }
    fn pull_and_call(&mut self, key: &u8) -> Option<u8> {
        let Some(at) = self.rows.locate(key) else {
            self.count();
            return None;
        };
        Some(self.rows.rows.remove(at).1)
    }
    fn clear_and_call(&mut self, key: &u8) -> bool {
        if self.rows.lacks(key) {
            self.count();
            return false;
        }
        true
    }
    fn clear_if_found(&mut self, key: &u8) -> bool {
        if self.rows.lacks(key) {
            return false;
        }
        self.count();
        true
    }
    fn insert(&mut self, key: &u8, value: u8) -> Option<u8> {
        let Some(at) = self.rows.locate(key) else {
            self.rows.rows.push((*key, value));
            return None;
        };
        Some(std::mem::replace(&mut self.rows.rows[at].1, value))
    }
    fn entry(&mut self, key: &u8) -> Slot<'_, u8, u8> {
        self.rows.slot(*key)
    }
    fn pull_if_found(&mut self, key: &u8) -> Option<u8> {
        let at = self.rows.locate(key)?;
        self.pulls += 1;
        Some(self.rows.rows.remove(at).1)
    }
    fn pull_by_closure(&mut self, key: &u8) -> Option<u8> {
        self.rows.locate(key).map(|at| self.rows.rows.remove(at).1)
    }
}

// Fine: the call does something even if it finds nothing.
fn writes_anyway(it: &mut Counted) -> u8 {
    if it.has(&1) { it.pull_and_write(&1).unwrap() } else { 0 }
}
fn calls_anyway(it: &mut Counted) -> u8 {
    if it.has(&1) { it.pull_and_call(&1).unwrap() } else { 0 }
}
fn says_and_calls_anyway(it: &mut Counted) -> bool {
    it.has(&1) && it.clear_and_call(&1)
}

// Flagged: it does not, or it is called for that.
fn adds_if_missed(it: &mut Counted) {
    if !it.has(&1) {
        it.insert(&1, 1);
    }
}
fn says_and_calls_if_found(it: &mut Counted) -> bool {
    it.has(&1) && it.clear_if_found(&1)
}
fn writes_if_found(it: &mut Counted) -> u8 {
    if it.has(&1) { it.pull_if_found(&1).unwrap() } else { 0 }
}
fn calls_if_found(it: &mut Counted) -> u8 {
    if it.has(&1) { it.pull_by_closure(&1).unwrap() } else { 0 }
}
