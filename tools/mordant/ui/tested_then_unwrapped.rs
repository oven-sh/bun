// edition:2024
// An `unwrap` of what a test further up has established.
#![allow(mordant_state, mordant_enums, mordant_duplication, mordant_errors, never_set)]

use std::cell::{Cell, RefCell};
use std::collections::VecDeque;

const STRICT: bool = true;

enum Shape {
    Text(String),
    Number(u8),
}

impl Shape {
    fn text(&self) -> Option<&str> {
        match self {
            Shape::Text(it) => Some(it),
            _ => None,
        }
    }
    fn short_text(&self) -> Option<&str> {
        match self {
            Shape::Text(it) if it.len() < 4 => Some(it),
            _ => None,
        }
    }
    fn is_text(&self) -> bool {
        matches!(self, Shape::Text(_))
    }
}

struct Job {
    name: Option<String>,
    id: Option<u8>,
    seen: Cell<Option<u8>>,
    next: *mut Job,
}

impl Job {
    fn has_name(&self) -> bool {
        self.name.is_some()
    }
    fn reset(&mut self) {
        self.name = None;
    }
    fn reset_and_tell(&mut self) -> bool {
        self.name.take().is_some()
    }
    fn seen(&self) -> Option<u8> {
        self.seen.get()
    }
}

fn other() -> bool {
    std::env::args().count() > 1
}

// Flagged.
fn matched_twice(shape: &Shape) -> usize {
    if let Shape::Number(_) = shape {
        return 0;
    }
    match shape {
        Shape::Text(it) => it.len(),
        Shape::Number(_) => unreachable!(),
    }
}
fn taken_out(shape: &mut Shape) -> String {
    if !matches!(shape, Shape::Text(_)) {
        return String::new();
    }
    let Shape::Text(it) = std::mem::replace(shape, Shape::Number(0)) else {
        unreachable!()
    };
    it
}
fn early_return(job: &Job) -> usize {
    if job.name.is_none() {
        return 0;
    }
    other();
    job.name.as_ref().unwrap().len()
}
fn same_condition(id: Option<u8>) -> bool {
    id.is_some() && id.unwrap() > 1
}
fn accessor(shape: &Shape) -> bool {
    matches!(shape, Shape::Text(_)) && shape.text().expect("text").is_empty()
}
fn predicate(shape: &Shape, job: &mut Job) -> usize {
    if shape.is_text() && job.has_name() {
        job.id = None;
        return shape.text().unwrap().len() + job.name.take().unwrap().len();
    }
    0
}
fn filled_in(job: &mut Job) -> &mut String {
    if job.name.is_none() {
        job.name = Some(String::new());
    }
    job.name.as_mut().unwrap()
}
fn drained(items: &mut Vec<u8>, queue: &mut VecDeque<u8>) {
    while !items.is_empty() {
        items.pop().unwrap();
    }
    while queue.len() > 1 {
        queue.pop_front().unwrap();
    }
}
fn ends(items: &[u8]) -> u8 {
    if items.is_empty() { 0 } else { items.first().unwrap() + items.last().unwrap() }
}
fn in_range(n: i32, len: u64) -> (u32, u8) {
    if n < 0 || len > u8::MAX as u64 {
        return (0, 0);
    }
    (u32::try_from(n).unwrap(), u8::try_from(len).unwrap())
}
fn remembered<T: Clone>(it: &Option<T>) -> Option<T> {
    let is_set = it.is_some();
    if is_set { Some(it.clone().unwrap()) } else { None }
}
fn item(jobs: &Vec<Job>, at: usize) -> u8 {
    if jobs[at].id.is_none() {
        return 0;
    }
    jobs[at].id.unwrap()
}

// Flagged, as by clippy's `unnecessary_unwrap`.
fn plain(id: Option<u8>) -> u8 {
    if id.is_some() { id.unwrap() } else { 0 }
}

// Fine: the value can change in between.
fn assigned(mut id: Option<u8>, to: Option<u8>) -> u8 {
    if id.is_none() {
        return 0;
    }
    id = to;
    id.unwrap()
}
fn reset_by_call(job: &mut Job) -> usize {
    if !job.has_name() {
        return 0;
    }
    job.reset();
    job.name.as_ref().unwrap().len()
}
fn reset_by_test(job: &mut Job) -> usize {
    if job.reset_and_tell() { job.name.as_deref().unwrap().len() } else { 0 }
}
fn taken_in_loop(job: &mut Job) {
    if job.name.is_none() {
        return;
    }
    while other() {
        job.name.take().unwrap();
    }
}
fn popped_twice(items: &mut Vec<u8>) -> u8 {
    if items.is_empty() {
        return 0;
    }
    items.pop();
    items.pop().unwrap()
}
fn reset_by_closure(mut id: Option<u8>) -> u8 {
    if id.is_none() {
        return 0;
    }
    let mut reset = || id = None;
    reset();
    id.unwrap()
}
fn reset_by_alias(job: &mut Job) -> u8 {
    if job.id.is_none() {
        return 0;
    }
    let alias = &mut job.id;
    *alias = None;
    job.id.unwrap()
}
fn old_answer(job: &mut Job) -> usize {
    let had_name = job.name.is_some();
    job.reset();
    if had_name { job.name.as_deref().unwrap().len() } else { 0 }
}
fn old_length(items: &mut Vec<u8>) -> u8 {
    let len = items.len();
    items.clear();
    if len > 0 { items.pop().unwrap() } else { 0 }
}
fn two_phase(items: &mut Vec<u8>) -> u8 {
    items.truncate(if items.is_empty() { return 0 } else { 0 });
    items.pop().unwrap()
}
fn in_cell(job: &Job) -> u8 {
    if job.seen().is_none() || job.seen.get().is_none() {
        return 0;
    }
    job.seen.set(None);
    job.seen().unwrap() + job.seen.get().unwrap()
}
fn in_ref_cell(id: &RefCell<Option<u8>>) -> u8 {
    if id.borrow().is_none() {
        return 0;
    }
    other();
    id.borrow().unwrap()
}
unsafe fn behind_pointer(job: &Job, alias: *mut Job) -> u8 {
    unsafe {
        if (*job.next).id.is_none() {
            return 0;
        }
        (*alias).id = None;
        (*job.next).id.unwrap()
    }
}
fn pointer_to_local(mut id: Option<u8>) -> u8 {
    let alias = &raw mut id;
    if id.is_none() {
        return 0;
    }
    unsafe { alias.write(None) };
    id.unwrap()
}
fn moved_on<'a>(mut job: &'a Job, next: &'a Job) -> u8 {
    let old = job;
    job = next;
    if old.id.is_none() {
        return 0;
    }
    job.id.unwrap()
}
fn other_item(jobs: &mut [Job], mut at: usize, to: usize) -> u8 {
    if jobs[at].id.is_none() || jobs[to].id.is_none() {
        return 0;
    }
    jobs[0].id = None;
    let first = jobs[to].id.unwrap();
    if jobs[at].id.is_none() {
        return 0;
    }
    at += 1;
    first + jobs[at].id.unwrap()
}
fn replaced(shape: &mut Shape) -> usize {
    if !shape.is_text() {
        return 0;
    }
    *shape = Shape::Number(1);
    shape.text().unwrap().len()
}
async fn awaited(id: &RefCell<Option<u8>>, job: *mut Job) -> u8 {
    if unsafe { (*job).id.is_none() } {
        return 0;
    }
    std::future::ready(id).await;
    unsafe { (*job).id.unwrap() }
}

// Fine: the test does not say enough.
fn either(id: Option<u8>) -> u8 {
    if id.is_none() && other() {
        return 0;
    }
    id.unwrap()
}
fn wrong_way(id: Option<u8>) -> bool {
    id.is_none() && id.unwrap() > 1
}
fn other_field(job: &Job) -> bool {
    job.name.is_some() && job.id.unwrap() > 1
}
fn narrower_accessor(shape: &Shape) -> bool {
    shape.is_text() && shape.short_text().unwrap().is_empty()
}
fn filtered(id: Option<u8>) -> bool {
    id.is_some() && id.filter(|&it| it > 1).unwrap() > 2
}
fn half_a_range(n: i64, len: usize) -> bool {
    n >= 0 && u32::try_from(n).unwrap() > 1 && len <= 256 && u8::try_from(len).unwrap() > 1
}
fn no_lower_bound(items: &[u8]) -> bool {
    items.len() < 4 && *items.last().unwrap() > 1
}
fn cast_first(n: i64) -> bool {
    (n as u8) < 9 && u8::try_from(n).unwrap() > 1
}

// Fine: another build skips the test, or does more after it.
fn index_is_not_length(rows: &Vec<Vec<u8>>, at: usize) -> bool {
    at > 0 && *rows[at].last().unwrap() > 1
}
macro_rules! check {
    ($it:expr) => {
        #[cfg(debug_assertions)]
        if $it {
            return 0;
        }
    };
}
fn in_macro(id: Option<u8>) -> u8 {
    check!(id.is_none());
    id.unwrap()
}
fn in_debug(id: Option<u8>) -> u8 {
    debug_assert!(id.is_some());
    id.unwrap()
}
fn under_constant(id: Option<u8>) -> u8 {
    if STRICT && id.is_none() {
        return 0;
    }
    id.unwrap()
}
fn beside_constant(id: Option<u8>) -> bool {
    (cfg!(feature = "lax") || id.is_some()) && id.unwrap() > 1
}
fn under_attribute(id: Option<u8>) -> u8 {
    #[cfg(not(feature = "lax"))]
    if id.is_none() {
        return 0;
    }
    id.unwrap()
}
fn reset_under_attribute(job: &mut Job) -> u8 {
    if job.id.is_none() {
        return 0;
    }
    #[cfg(feature = "lax")]
    job.id.take();
    job.id.unwrap()
}

// Flagged: what is lent out cannot replace the value.
fn lends_other_field(job: &mut Job, ids: &[Option<u8>], at: usize) -> u8 {
    if job.name.is_none() || ids[at].is_none() {
        return 0;
    }
    *job.slot() = None;
    println!("{:?}", job.name);
    job.name.as_ref().unwrap().len() as u8 + ids[at].unwrap()
}
#[cfg(not(target_os = "none"))]
const SOME: usize = 1;
#[cfg(target_os = "none")]
const SOME: usize = 2;
fn platform_bound(items: &[u8]) -> bool {
    items.len() >= SOME && *items.last().unwrap() > 1
}

// Fine: written through what a call returns or keeps.
thread_local!(static LAST: Cell<*mut Job> = const { Cell::new(std::ptr::null_mut()) });
struct Handle(Option<std::ptr::NonNull<Job>>);
struct Flip(Cell<bool>, [Option<u8>; 2]);
impl std::ops::Deref for Flip {
    type Target = Option<u8>;
    fn deref(&self) -> &Option<u8> {
        &self.1[usize::from(self.0.replace(true))]
    }
}
impl Job {
    fn slot(&mut self) -> &mut Option<u8> {
        &mut self.id
    }
    fn handle(&mut self) -> (Handle, u8) {
        (Handle(Some(self.into())), 0)
    }
    fn register(&mut self) {
        LAST.set(self);
    }
}
fn lent(job: &mut Job) -> u8 {
    if job.id.is_none() {
        return 0;
    }
    *job.slot() = None;
    job.id.unwrap()
}
fn named_slice(ids: &mut Vec<Option<u8>>, at: usize) -> u8 {
    if ids[at].is_none() {
        return 0;
    }
    let all = ids.as_mut_slice();
    all[0] = None;
    ids[at].unwrap()
}
fn nested_pointer(job: &mut Job, reset: fn(&Handle)) -> u8 {
    let handle = job.handle();
    if job.id.is_none() {
        return 0;
    }
    reset(&handle.0);
    job.id.unwrap()
}
fn registered(job: &mut Job) -> u8 {
    job.register();
    if job.id.is_none() {
        return 0;
    }
    unsafe { (*LAST.get()).id = None };
    job.id.unwrap()
}
fn pinned(id: &std::pin::Pin<Flip>) -> bool {
    id.is_some() && id.unwrap() > 1
}

// Fine: another build has another method, constant or macro.
#[cfg(not(feature = "lax"))]
const LEAST: usize = 1;
#[cfg(feature = "lax")]
const LEAST: usize = 0;
impl Job {
    #[cfg(not(feature = "lax"))]
    fn has_id(&self) -> bool {
        self.id.is_some()
    }
    #[cfg(feature = "lax")]
    fn has_id(&self) -> bool {
        true
    }
}
macro_rules! wipe {
    ($it:expr) => {
        #[cfg(feature = "lax")]
        $it.take();
    };
}
fn twin_method(job: &Job) -> bool {
    job.has_id() && job.id.unwrap() > 1
}
fn twin_constant(items: &[u8]) -> bool {
    items.len() >= LEAST && *items.last().unwrap() > 1
}
fn empty_macro(job: &mut Job) -> u8 {
    if job.id.is_none() {
        return 0;
    }
    wipe!(job.id);
    job.id.unwrap()
}

// Fine: a macro is given the choice between builds.
macro_rules! pass {
    ($($it:tt)*) => { $($it)* };
}
fn selected(job: &mut Job) -> u8 {
    if job.id.is_none() {
        return 0;
    }
    cfg_select! {
        feature = "lax" => { job.id.take(); }
        _ => {}
    }
    job.id.unwrap()
}
pass! {
    fn passed_with_attribute(job: &mut Job) -> u8 {
        if job.id.is_none() {
            return 0;
        }
        #[cfg(feature = "lax")]
        job.id.take();
        job.id.unwrap()
    }
    fn passed_with_constant(id: Option<u8>) -> u8 {
        if STRICT && id.is_none() {
            return 0;
        }
        id.unwrap()
    }
}
fn asserted_or_lax(id: Option<u8>) -> u8 {
    assert!(cfg!(feature = "lax") || id.is_some());
    id.unwrap()
}

// Flagged: the words are not code.
fn mentions(id: Option<u8>) -> u8 {
    if id.is_none() {
        return 0;
    }
    // #[cfg(feature = "lax")]
    let text = "#[cfg(feature = \"lax\")] wipe!(id)";
    id.unwrap() + text.len() as u8
}
pass! {
    fn passed(id: Option<u8>) -> u8 {
        if id.is_none() {
            return 0;
        }
        id.unwrap()
    }
}

fn matched_once(shape: &mut Shape) -> String {
    let Shape::Text(it) = std::mem::replace(shape, Shape::Number(0)) else {
        unreachable!()
    };
    it
}
fn checked_again(shape: &Shape) {
    if shape.is_text() {
        assert!(matches!(shape, Shape::Text(_)));
    }
}

fn main() {}

// Fine: the constant comes after the test.
fn before_constant(id: Option<u8>) -> u8 {
    if id.is_some() || cfg!(feature = "lax") { id.unwrap() } else { 0 }
}
fn leaves_by_constant(id: Option<u8>) -> u8 {
    if id.is_none() && cfg!(not(feature = "lax")) {
        return 0;
    }
    id.unwrap()
}
const LAX: bool = cfg!(feature = "lax");
fn before_item(id: Option<u8>) -> u8 {
    if id.is_some() || LAX { id.unwrap() } else { 0 }
}
fn leaves_by_item(id: Option<u8>) -> u8 {
    if id.is_none() && !LAX {
        return 0;
    }
    id.unwrap()
}
fn leaves_under_item(id: Option<u8>) -> u8 {
    if id.is_none() {
        if !LAX {
            return 0;
        }
    }
    id.unwrap()
}

// Fine: another build has more of the macro.
macro_rules! touch {
    ($it:expr) => {
        #[cfg(feature = "lax")]
        $it.take();
        let _seen = $it.is_some();
    };
}
fn partly_compiled(mut id: Option<u8>) -> u8 {
    if id.is_none() {
        return 0;
    }
    touch!(id);
    id.unwrap()
}

// Fine: another build has less or more of the macro around the use, or before the next round.
macro_rules! guarded {
    ($it:expr, $then:expr) => {{
        #[cfg(not(feature = "lax"))]
        if $it.is_none() {
            return 0;
        }
        $then
    }};
}
fn tested_by_macro(id: Option<u8>) -> u8 {
    guarded!(id, id.unwrap())
}
macro_rules! after {
    ($it:expr, $then:expr) => {{
        #[cfg(feature = "lax")]
        $it.take();
        $then
    }};
}
fn used_in_macro(mut id: Option<u8>) -> u8 {
    if id.is_none() {
        return 0;
    }
    after!(id, id.unwrap())
}
fn macro_in_loop(mut id: Option<u8>) {
    if id.is_none() {
        return;
    }
    while other() {
        id.unwrap();
        touch!(id);
    }
}
fn attribute_in_loop(mut id: Option<u8>) {
    if id.is_none() {
        return;
    }
    while other() {
        id.unwrap();
        #[cfg(feature = "lax")]
        id.take();
    }
}

// Flagged: what another build has comes after the use.
fn attribute_after(id: Option<u8>) -> u8 {
    if id.is_none() {
        return 0;
    }
    let it = id.unwrap();
    #[cfg(feature = "lax")]
    other();
    it
}
fn macro_after(mut id: Option<u8>) -> u8 {
    if id.is_none() {
        return 0;
    }
    let it = id.unwrap();
    touch!(id);
    it
}

// Fine: another value leads to the arm as well.
fn nested_pattern(shape: &Option<Shape>) -> usize {
    if shape.is_none() {
        return 0;
    }
    let Some(Shape::Text(it)) = shape else { unreachable!() };
    it.len()
}
fn failed_guard(id: Option<u8>) -> u8 {
    if id.is_none() {
        return 0;
    }
    match id {
        Some(it) if matches!(it, 1 | 2) => it,
        _ => unreachable!(),
    }
}
fn second_arm(side: Option<Side>) -> u8 {
    if side.is_none() {
        return 0;
    }
    match side {
        Some(Side::Left) => 1,
        Some(Side::Up) => panic!(),
        _ => unreachable!(),
    }
}

// Flagged: each value that leads to the arm is tested.
fn two_fields(job: &Job) -> usize {
    if job.name.is_none() || job.id.is_none() {
        return 0;
    }
    match job {
        Job { name: Some(name), id: Some(_), .. } => name.len(),
        _ => unreachable!(),
    }
}

// Fine: the result replaces what it says something about.
#[derive(Clone, Copy)]
enum Side {
    Left,
    Right,
    Up,
}
impl Side {
    fn flipped(self) -> Side {
        match self {
            Side::Left => Side::Right,
            _ => Side::Left,
        }
    }
    fn left(&self) -> Option<u8> {
        match self {
            Side::Left => Some(1),
            _ => None,
        }
    }
}
fn flip(it: &Option<u8>) -> Option<u8> {
    match it {
        Some(_) => None,
        None => Some(1),
    }
}
fn replaced_by_tag(mut side: Side) -> u8 {
    side = side.flipped();
    if let Side::Right = side {
        return side.left().unwrap();
    }
    1
}
fn replaced_by_answer(mut id: Option<u8>) -> u8 {
    id = flip(&id);
    if let None = id {
        return id.unwrap();
    }
    1
}

// Fine: not the value that the guard has seen.
fn assigned_in_arm(id: Option<Option<u8>>) -> u8 {
    match id {
        Some(mut id) if id.is_some() => {
            id = None;
            id.unwrap()
        }
        _ => 0,
    }
}
macro_rules! shadow {
    ($it:ident, $to:expr, $test:expr, $then:expr) => {{
        let $it: &Option<u8> = $to;
        let holds = matches!($test, true);
        let $it: Option<u8> = None;
        if holds { $then } else { 0 }
    }};
}
fn shadowed(to: &Option<u8>) -> u8 {
    shadow!(id, to, id.is_some(), id.unwrap())
}

// Fine: another build changes the list before the next round tests the old answer.
fn old_answer_in_loop(items: &mut Vec<u8>) {
    let is_empty = items.is_empty();
    while other() {
        if !is_empty {
            items.last().unwrap();
        }
        #[cfg(feature = "lax")]
        items.clear();
    }
}
fn used_on_the_way_out(mut id: Option<u8>) -> u8 {
    if id.is_none() {
        return 0;
    }
    loop {
        if other() {
            return id.unwrap();
        }
        #[cfg(feature = "lax")]
        id.take();
    }
}

// Flagged: the next round asks again, or the loop is over.
fn new_answer_in_loop(items: &mut Vec<u8>) {
    while other() {
        if !items.is_empty() {
            items.last().unwrap();
        }
        #[cfg(feature = "lax")]
        items.clear();
    }
}
fn loop_before(id: Option<u8>) -> u8 {
    if id.is_none() {
        return 0;
    }
    while other() {}
    let it = id.unwrap();
    #[cfg(feature = "lax")]
    other();
    it
}
