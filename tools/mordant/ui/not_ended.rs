// edition:2024
#![allow(
    mordant_duplication,
    mordant_unused,
    mordant_errors,
    mordant_state,
    dead_code,
    unused
)]
mod own {
    pub struct Receipt(u32);
    impl Receipt {
        pub fn new() -> Receipt {
            Receipt(1)
        }
        pub fn none() -> Receipt {
            Receipt(0)
        }
        pub fn end(self) -> u32 {
            self.0
        }
    }
    impl Default for Receipt {
        fn default() -> Receipt {
            Receipt(2)
        }
    }
    pub struct Ticket {
        pub text: String,
    }
}
use own::Receipt;
fn sink<T>(_x: T) {}
fn pass<T>(x: T) -> T {
    x
}
struct Holder {
    t: Receipt,
    n: u32,
}
fn fails() -> Result<u32, ()> {
    Err(())
}
// Each `bad_` item is flagged, and no other.
pub fn bad_scope() {
    let _t = Receipt::new();
}
pub fn bad_one_way(c: bool) {
    let t = Receipt::new();
    if c {
        t.end();
    }
}
pub fn bad_question() -> Result<u32, ()> {
    let t = Receipt::new();
    let n = fails()?;
    Ok(n + t.end())
}
pub fn bad_drop() {
    drop(Receipt::new())
}
pub fn bad_forget() {
    std::mem::forget(Receipt::new())
}
pub fn bad_generic() {
    sink(Receipt::new())
}
pub fn bad_option() {
    let _o = Some(Receipt::new());
}
pub fn bad_vec() {
    let mut v = Vec::new();
    v.push(Receipt::new());
}
pub fn bad_clear(v: &mut Vec<Receipt>) {
    v.clear()
}
pub fn bad_field() -> u32 {
    let h = Holder {
        t: Receipt::new(),
        n: 1,
    };
    h.n
}
pub fn bad_over(slot: &mut Receipt) {
    *slot = Receipt::new();
}
pub fn bad_again() -> u32 {
    let mut t = Receipt::new();
    t = Receipt::new();
    t.end()
}
pub fn bad_closure() {
    let t = Receipt::new();
    let _f = move || t.end();
}
pub fn bad_dyn() {
    let _b: Box<dyn std::any::Any> = Box::new(Receipt::new());
}
pub fn bad_future() {
    let t = Receipt::new();
    let _f = async move { t.end() };
}
pub fn bad_none_arm(o: Option<Receipt>) -> bool {
    o.is_some()
}
pub fn good_end() -> u32 {
    Receipt::new().end()
}
pub fn good_both(c: bool) -> u32 {
    let t = Receipt::new();
    if c { t.end() } else { t.end() + 1 }
}
pub fn good_pass() -> u32 {
    pass(Receipt::new()).end()
}
pub fn good_match(o: Option<Receipt>) -> u32 {
    match o {
        Some(t) => t.end(),
        None => 0,
    }
}
pub fn good_holder() -> u32 {
    let Holder { t, n } = Holder {
        t: Receipt::new(),
        n: 1,
    };
    t.end() + n
}
pub fn good_push(v: &mut Vec<Receipt>) {
    v.push(Receipt::new())
}
pub fn good_pop(v: &mut Vec<Receipt>) -> u32 {
    let mut n = 0;
    while let Some(t) = v.pop() {
        n += t.end()
    }
    n
}
pub fn good_replace(slot: &mut Receipt) -> u32 {
    std::mem::replace(slot, Receipt::new()).end()
}
pub fn good_call() -> u32 {
    let t = Receipt::new();
    let f = move || t.end();
    f()
}
pub fn good_error() -> Result<u32, ()> {
    let t = Receipt::new();
    match fails() {
        Ok(n) => Ok(n + t.end()),
        Err(e) => {
            t.end();
            Err(e)
        }
    }
}
#[allow(not_ended, reason = "the loop has emptied it")]
pub fn allowed(mut v: Vec<Receipt>) -> u32 {
    let mut n = 0;
    while let Some(t) = v.pop() {
        n += t.end()
    }
    n
}
pub fn bad_pointer() {
    let f: fn(Receipt) = drop;
    f(Receipt::new())
}
pub fn bad_passed() {
    fn run<T>(x: T, f: impl FnOnce(T)) {
        f(x)
    }
    run(Receipt::new(), drop)
}
pub fn bad_second(p: (Receipt, Receipt)) -> u32 {
    p.0.end()
}
pub fn bad_box() {
    let mut b = Box::new(Receipt::new());
    std::hint::black_box(&raw mut *b);
}
pub fn bad_leak() {
    Box::leak(Box::new(Receipt::new()));
}
pub fn bad_emptied(slot: &mut Receipt) {
    *slot = Receipt::none();
}
pub struct BadOwner {
    t: Receipt,
}
impl Drop for BadOwner {
    fn drop(&mut self) {}
}
pub struct GoodOwner {
    t: Receipt,
}
impl Drop for GoodOwner {
    fn drop(&mut self) {
        std::mem::replace(&mut self.t, Receipt::none()).end();
    }
}
pub fn good_owner() {
    let _o = GoodOwner { t: Receipt::new() };
}
pub fn good_both_parts(p: (Receipt, Receipt)) -> u32 {
    p.0.end() + p.1.end()
}
pub fn good_question(r: Result<Receipt, ()>) -> Result<u32, ()> {
    Ok(r?.end())
}
pub fn bad_map(o: Option<Receipt>) {
    o.map(drop);
}
pub fn bad_map_closure(o: Option<Receipt>) -> Option<u32> {
    o.map(|_t| 1)
}
pub fn bad_ok(r: Result<u32, Receipt>) -> Option<u32> {
    r.ok()
}
pub fn good_map(o: Option<Receipt>) -> Option<u32> {
    o.map(Receipt::end)
}
pub fn good_unbox(b: Box<Receipt>) -> u32 {
    (*b).end()
}
pub struct BadRefills {
    t: Receipt,
}
impl Drop for BadRefills {
    fn drop(&mut self) {
        std::mem::replace(&mut self.t, Receipt::none()).end();
        std::hint::black_box(&mut self.t);
    }
}
pub fn bad_filled() {
    let mut t = Receipt::none();
    refill(&mut t);
}
fn refill(slot: &mut Receipt) {
    std::mem::replace(slot, Receipt::new()).end();
}
pub struct Node {
    next: Option<Box<Node>>,
    t: Receipt,
}
pub fn bad_list(_list: Option<Box<Node>>) {}
pub struct Slot<T>(Option<T>);
pub fn bad_slot() {
    let _s = Slot(Some(Receipt::new()));
}
pub fn bad_captured(o: Option<u32>) -> Option<u32> {
    let t = Receipt::new();
    o.map(move |n| n + t.end())
}
fn call<T>(_x: T) {}
pub fn bad_named_call() {
    call(Receipt::new())
}
pub struct Named {
    t: Receipt,
    name: String,
}
pub fn bad_inner(o: (Named, u32)) -> String {
    o.0.name
}
pub fn bad_half(o: Option<(Receipt, Receipt)>) {
    if let Some((a, _)) = o {
        a.end();
    }
}
pub fn good_halves(o: Option<(Receipt, Receipt)>) {
    if let Some((a, b)) = o {
        a.end();
        b.end();
    }
}
pub fn bad_array(pair: [Receipt; 2]) -> u32 {
    let [a, _] = pair;
    a.end()
}
pub fn good_array(pair: [Receipt; 2]) -> u32 {
    let [a, b] = pair;
    a.end() + b.end()
}
fn bad_field_over(mut h: Holder) -> Holder {
    h.t = Receipt::new();
    h
}
fn good_field_again(mut h: Holder) -> Holder {
    h.t.end();
    h.t = Receipt::new();
    h
}
pub fn bad_default() {
    let _t = Receipt::default();
}
fn in_closure<T>(o: Option<T>) {
    o.map(|_| ());
}
pub fn bad_in_closure() {
    in_closure(Some(Receipt::new()))
}
pub fn good_count(v: &Vec<Receipt>) -> usize {
    v.iter().count()
}
pub fn good_locked(q: &std::sync::Mutex<Vec<Receipt>>) {
    q.lock().unwrap().push(Receipt::new())
}
pub fn good_borrowed(c: &std::cell::RefCell<Vec<Receipt>>) {
    c.borrow_mut().push(Receipt::new())
}
pub enum Job {
    Run(Receipt),
    Idle,
    Done,
}
pub fn good_if_let(job: Job) {
    if let Job::Run(t) = job {
        t.end();
    }
}
fn file_away<T>(_x: T) {}
pub fn good_keeper() {
    file_away(Receipt::new())
}
pub fn good_ticket(t: own::Ticket) -> String {
    t.text
}
pub fn bad_ticket(_t: own::Ticket) {}
pub struct Two {
    a: Receipt,
    b: Receipt,
}
pub fn good_both_again(mut p: Two) -> Two {
    p.a.end();
    p.b.end();
    p.a = Receipt::new();
    p.b = Receipt::new();
    p
}
pub struct Maybe {
    t: Option<Receipt>,
}
pub fn good_take_field(mut h: Maybe) {
    if let Some(t) = h.t.take() {
        t.end();
    }
}
pub struct Defer<F: FnOnce() -> u32>(Option<F>);
impl<F: FnOnce() -> u32> Drop for Defer<F> {
    fn drop(&mut self) {
        if let Some(f) = self.0.take() {
            f();
        }
    }
}
pub fn good_defer() {
    let t = Receipt::new();
    let _d = Defer(Some(move || t.end()));
}
pub struct Sink<W>(W);
pub trait Finish {
    fn finish(self, r: Receipt);
}
impl<W> Finish for Sink<W> {
    fn finish(self, r: Receipt) {
        r.end();
    }
}
pub fn good_other_parameter() {
    Sink(String::new()).finish(Receipt::new())
}
pub fn bad_this_parameter() {
    Sink(Receipt::new()).finish(Receipt::new())
}
fn ping<T>(x: T, again: bool) {
    if again {
        pong(x)
    }
}
fn pong<T>(x: T) {
    ping(x, false)
}
pub fn bad_ping() {
    ping(Receipt::new(), true)
}
pub fn bad_pong() {
    pong(Receipt::new())
}
fn main() {}
