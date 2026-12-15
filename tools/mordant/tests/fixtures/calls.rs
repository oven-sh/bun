// `yes_*` gets to `run_script` before it returns, and `no_*` does not.
#![allow(dead_code, unexpected_cfgs, unused_must_use, unused_assignments)]

use std::cell::{Cell, RefCell};
use std::cmp::Ordering;
use std::collections::{BTreeSet, HashMap};
use std::fmt::{self, Debug, Display};
use std::future::{Future, ready};
use std::io::Result as Wrote;
use std::marker::PhantomData;
use std::mem::{ManuallyDrop, forget, transmute};
use std::rc::Rc;
use std::sync::LazyLock;
use std::task::{Context, Waker};

fn run_script() {}
fn quiet() {}

fn yes_direct() { run_script(); }
fn yes_two_calls() { yes_direct(); }
fn no_call() { quiet(); }

fn barrier() {
    run_script();
}
fn no_barrier() { barrier(); }
fn check(fails: bool) {
    if fails {
        run_script();
        panic!();
    }
}
fn forever() -> ! {
    loop {
        run_script();
    }
}
fn no_on_the_way_to_a_panic(fails: bool) { check(fails); }

trait Job {
    fn go(&self);
}
struct Script;
struct Quiet;
impl Job for Script {
    fn go(&self) {
        run_script();
    }
}
impl Job for Quiet {
    fn go(&self) {}
}
fn generic<T: Job>(job: &T) {
    job.go();
}
fn yes_generic() { generic(&Script); }
fn no_generic() { generic(&Quiet); }
impl<T> Job for Option<T> {
    fn go(&self) {
        run_script();
    }
}
fn later<T: Job>(job: T) -> impl Fn() {
    move || job.go()
}
fn wraps<T: Job>(job: T) {
    later(Some(job))();
}
fn yes_closure_of_another_generic() { wraps(Quiet); }
fn yes_dyn(jobs: &[Box<dyn Job>]) { jobs[0].go(); }

fn call(with: impl Fn()) {
    with();
}
fn call_pointer(with: fn()) {
    with();
}
fn keep(with: fn()) -> fn() {
    with
}
fn yes_closure() { call(|| run_script()); }
fn no_closure() { call(|| quiet()); }
fn yes_pointer() { call_pointer(run_script); }
fn no_pointer() { call_pointer(quiet); }
fn no_pointer_that_is_kept() { keep(run_script); }
fn yes_closure_in_std(items: &[u8]) { items.iter().for_each(|_| run_script()); }

struct ScriptHook {
    run: fn(),
}
struct QuietHook {
    run: fn(),
}
const TABLE: [fn(); 20] = [run_script; 20];
fn yes_field(hook: &ScriptHook) { (hook.run)(); }
fn no_field(hook: &QuietHook) { (hook.run)(); }
fn yes_large_table(at: usize) {
    let table = &TABLE;
    table[at]();
}

struct Guard;
impl Drop for Guard {
    fn drop(&mut self) {
        run_script();
    }
}
struct Holder(Option<Guard>);
fn yes_drop(_: Guard) {}
fn yes_drop_of_a_field(_: Holder) {}
fn yes_drop_call(guard: Guard) { drop(guard); }
fn no_manually_drop(_: ManuallyDrop<Guard>) {}
fn no_counted(_: Rc<Guard>) {}

fn on_flag<const ON: bool>() {
    if ON {
        run_script();
    }
}
fn on_not<const OFF: bool>() {
    if !OFF {
        run_script();
    }
}
fn on_complement<const N: u8>() {
    let n = N;
    if !n != 1 {
        run_script();
    }
}
trait Mode {
    const RUNS: bool;
}
impl Mode for Script {
    const RUNS: bool = true;
}
impl Mode for Quiet {
    const RUNS: bool = false;
}
impl Mode for Guard {
    const RUNS: bool = cfg!(hardened);
}
const HARDENED: bool = cfg!(hardened);
const WINDOWS: bool = cfg!(windows);
fn on_mode<T: Mode>() {
    if T::RUNS {
        run_script();
    }
}
fn on_build_option<T>() {
    if HARDENED {
        run_script();
    }
}
fn on_target<T>() {
    if WINDOWS {
        run_script();
    }
}
fn yes_flag() { on_flag::<true>(); }
fn no_flag() { on_flag::<false>(); }
fn yes_not() { on_not::<false>(); }
fn no_not() { on_not::<true>(); }
fn yes_complement() { on_complement::<0>(); }
fn yes_mode() { on_mode::<Script>(); }
fn no_mode() { on_mode::<Quiet>(); }
fn yes_mode_of_another_build() { on_mode::<Guard>(); }
fn yes_build_option() { on_build_option::<u8>(); }
fn no_other_target() { on_target::<u8>(); }

unsafe extern "C" {
    safe fn each_now(with: extern "C" fn());
    safe fn each_later(with: extern "C" fn());
    safe fn close_socket();
    safe fn exported();
    #[link_name = "renamed"]
    safe fn alias();
    safe fn each_in(options: &Options);
    safe static LINKED: extern "C" fn();
}
#[repr(C)]
struct Options(extern "C" fn());
extern "C" fn script_callback() {
    run_script();
}
extern "C" fn from_drop() {}
#[unsafe(no_mangle)]
extern "C" fn on_close() {
    run_script();
}
mod inner {
    pub mod deep {
        pub fn leaf() {}
    }
    #[unsafe(no_mangle)]
    extern "C" fn exported() {
        super::run_script();
    }
    #[unsafe(export_name = "renamed")]
    extern "C" fn hidden() { super::run_script() }
    #[unsafe(no_mangle)]
    static LINKED: extern "C" fn() = hidden;
}
fn yes_link_name() { let it: &dyn Fn() = &alias; it() }
fn yes_linked_static() { LINKED() }
fn yes_runner_of_fields() { each_in(&Options(script_callback)) }
fn yes_foreign_runner() { each_now(script_callback); }
fn no_foreign_later() { each_later(script_callback); }
fn yes_foreign_call() { close_socket(); }
fn yes_linked() { exported(); }

struct Registers<T>(PhantomData<T>);
impl<T> Drop for Registers<T> {
    fn drop(&mut self) {
        each_later(from_drop);
    }
}
fn only_names(_: &Registers<u8>) {}

fn even(n: u8) -> bool {
    n == 0 || odd(n - 1)
}
fn odd(n: u8) -> bool {
    n != 0 && even(n - 1)
}
fn a_name_longer_than_a_key_1() {}
fn a_name_longer_than_a_key_2() {}

#[derive(PartialEq, Eq)]
struct Loud;
impl Default for Loud { fn default() -> Loud { run_script(); Loud } }
impl Clone for Loud { fn clone(&self) -> Loud { run_script(); Loud } }
impl Debug for Loud { fn fmt(&self, _: &mut fmt::Formatter<'_>) -> fmt::Result { Ok(run_script()) } }
impl Display for Loud { fn fmt(&self, _: &mut fmt::Formatter<'_>) -> fmt::Result { Ok(run_script()) } }
impl PartialOrd for Loud { fn partial_cmp(&self, to: &Loud) -> Option<Ordering> { Some(self.cmp(to)) } }
impl Ord for Loud { fn cmp(&self, _: &Loud) -> Ordering { run_script(); Ordering::Equal } }
impl std::error::Error for Loud {}

// Closures and futures that leave the generic function that makes them.
fn makes<T: Default>() -> impl Fn() { || drop(T::default()) }
fn holds<T>(held: T) -> impl Fn() { move || _ = &held }
fn hands_on<T>(held: T) { holds(held); }
fn own_pointer<T>(_: T) -> impl Fn() { let run: fn() = run_script; move || run() }
fn own_dyn<T>(_: T) -> impl Fn() { let job: Box<dyn Job> = Box::new(Script); move || job.go() }
fn poll(it: impl Future) { std::pin::pin!(it).poll(&mut Context::from_waker(Waker::noop())); }
async fn waits<F: Fn()>(with: F) { with() }
struct Saved { run: fn() }
async fn saves() { let saved = Saved { run: run_script }; ready(()).await; (saved.run)() }
async fn guards() { let _guard = Guard; ready(()).await }
fn yes_returned_closure() { makes::<Loud>()() }
fn no_returned_closure() { makes::<u8>()() }
fn yes_drop_of_a_returned_closure() { hands_on(Guard) }
fn yes_captured_own_pointer() { own_pointer(1u8)() }
fn yes_captured_own_dyn() { own_dyn(1u8)() }
fn yes_generic_future() { poll(waits(|| run_script())) }
fn no_generic_future() { poll(waits(|| quiet())) }
fn yes_field_across_await() { poll(saves()) }
fn yes_drop_of_a_waiting_future() { guards(); }
fn yes_drop_of_an_async_closure(guard: Guard) { let _it = async move || _ = &guard; }

// Associated types.
trait Family { type Of<T: Default>: Default; fn make<T: Default>() -> impl Fn(); fn base() -> impl Fn() { run_script } }
impl<T> Family for Option<T> { type Of<U: Default> = (U,); fn make<U: Default>() -> impl Fn() { makes::<U>() } }
fn of<F: Family, T: Default>() { <F::Of<T>>::default(); }
fn make<F: Family>() { F::make::<Loud>()() }
fn base<F: Family>() { F::base()() }
fn drains<I: Iterator>(items: I) { for _ in items {} }
fn shows<P: std::ops::Deref<Target: Display>>(it: P) { it.to_string(); }
trait Step { type Next; }
trait Last { type Out; }
impl<T: Step<Next: Last>> Last for T { type Out = <T::Next as Last>::Out; }
fn has_no_end<T: Last>(_: T::Out) {}
fn grows<T>(n: u8) { if n > 0 { grows::<(T,)>(0); grows::<[T; 1]>(0); grows::<*mut T>(0); grows::<&T>(0); grows::<Box<T>>(0) } }
fn yes_generic_associated_type() { of::<Option<u8>, Loud>() }
fn no_generic_associated_type() { of::<Option<Loud>, u8>() }
fn yes_impl_trait_in_trait() { make::<Option<u8>>() }
fn yes_impl_trait_in_default_method() { base::<Option<u8>>() }
fn yes_drop_of_an_item() { drains((0..1).map(|_| Guard)) }
fn no_drop_of_a_borrowed_item(all: &[Guard]) { drains(all.iter()) }
fn yes_target_of_a_box() { shows(Box::new(Loud)) }

// `dyn`.
trait Base { fn base(&self) {} }
trait Derived: Base {}
trait ForDyn { fn go(&self); }
trait Constant { fn go(&self); }
trait Callable { fn go(&self); }
impl Base for Guard { fn base(&self) { run_script() } }
impl Derived for Guard {}
impl ForDyn for dyn Derived { fn go(&self) { run_script() } }
impl<T: Derived + ?Sized> Mode for Box<T> { const RUNS: bool = true; }
impl Constant for Script { fn go(&self) { run_script() } }
impl<F: Fn()> Callable for F { fn go(&self) { self() } }
impl std::io::Write for Loud { fn write(&mut self, _: &[u8]) -> Wrote<usize> { run_script(); Ok(1) } fn flush(&mut self) -> Wrote<()> { Ok(()) } }
fn for_dyn<T: ForDyn + ?Sized>(it: &T) { it.go() }
fn calls_dyn(it: &dyn Callable) { it.go() }
fn writes(to: &mut dyn std::io::Write) { to.write_all(b"a"); }
fn yes_drop_after_an_upcast() { let it: Box<dyn Derived> = Box::new(Guard); let _it: Box<dyn Base> = it; }
fn yes_impl_for_dyn(it: &(dyn Derived + 'static)) { for_dyn(it) }
fn yes_method_of_dyn_as_a_value(it: &dyn Base) { Some(it).map(Base::base); }
fn yes_borrowed_constant() { let all: &[&dyn Constant] = &[&Script]; all[0].go() }
fn yes_closure_behind_a_blanket_impl(n: u8) { calls_dyn(&move || if n > 0 { run_script() }) }
fn yes_default_method_of_std() { writes(&mut Loud) }
fn no_default_method_of_std() { writes(&mut Vec::new()) }
fn yes_boxed_error() { Box::<dyn std::error::Error>::from(Loud).to_string(); }

// Pointers through generic code, memory and casts.
struct Holds<F>(F);
impl<F: Fn()> Holds<F> { fn go(&self) { self.0() } }
struct Defer<F: Fn()>(F);
impl<F: Fn()> Drop for Defer<F> { fn drop(&mut self) { self.0() } }
struct Hooks;
impl Iterator for Hooks { type Item = fn(); fn next(&mut self) -> Option<fn()> { Some(run_script) } }
struct Tuple(fn());
struct Projects<I: Iterator>(I::Item);
union Pun { run: fn(), address: *const () }
fn apply<T, R>(with: impl Fn(T) -> R, to: T) -> R { with(to) }
fn apply_pointer<T>(with: fn(T), to: T) { with(to) }
fn first<I: Iterator>(mut items: I) -> Option<I::Item> { items.next() }
fn consume<T>(_: T) {}
fn projected(it: &Projects<Hooks>) { it.0() }
fn fill(slot: (&mut Option<fn()>,)) { *slot.0 = Some(run_script) }
fn refills(mut slot: Option<fn()>) { fill((&mut slot,)); slot.map(|it| it()); }
fn either(with: fn(())) { None.map_or_else(|| run_script(), with) }
fn yes_between_a_closure_and_its_maker(with: impl Fn()) { with() }
fn lends(with: fn()) -> impl Fn() { yes_between_a_closure_and_its_maker(|| with()); quiet }
fn escapes(with: fn(), now: bool) -> Option<impl Fn()> { let it = move || with(); if now { it() } Some(it) }
fn kept() -> impl Fn() { fn barrier() -> impl Fn() { lends(run_script); escapes(run_script, false).unwrap() } barrier() }
fn nests<T: Job>(job: T, next: Option<&dyn Job>) { next.map_or_else(|| nests(Quiet, Some(&job)), |it| it.go()) }
fn deep<F: Fn()>(with: F) { deeper(&&&&&&&&&with) }
fn deeper<F: Fn()>(with: F) { call(&&&&&&&&&with) }
trait Erased {}
trait Fire { fn fire(self); }
impl Erased for std::ffi::c_void {}
impl<T: Erased> Fire for *const T { fn fire(self) { unsafe { transmute::<*mut (), fn()>(self as _)() } } }
impl<T> Fire for (fn(), T) { fn fire(self) { self.0() } }
fn fires<T: Erased>(it: *mut T) { (it as *const T).fire() }
fn fires_pair<A, B>(a: A, b: B) where (A, B): Fire { (a, b).fire() }
fn default<T: Default>() { T::default(); }
fn relays<T: Default>(to: Option<&dyn Fn(fn())>) -> impl Fn(fn()) + use<T> { if let Some(to) = to { to(default::<T>) } |it| it() }
fn asks<T: Default>(from: Option<&dyn Fn() -> fn()>) -> impl Fn() -> fn() + use<T> { if let Some(from) = from { from()() } || default::<T> }
fn answers() -> impl Fn() -> fn() { fn barrier() -> impl Fn() -> fn() { asks::<Loud>(None) } barrier() }
trait Hidden { fn go(&self) {} }
impl Hidden for Loud { fn go(&self) { run_script() } }
impl Hidden for u16 {}
#[derive(Debug)]
struct Two<'a>(&'a dyn Debug, &'a dyn Debug, u8);
fn hides() -> (*mut u8, *mut u8) { (Box::into_raw(Box::new(&Loud as &dyn Hidden)).cast(), Box::into_raw(Box::new(&Loud as &dyn Debug)).cast()) }
fn own_or_hidden<const OWN: bool>() { let own = 0u16; let it: &dyn Hidden = if OWN { &own } else { unsafe { *hides().0.cast() } }; it.go() }
fn yes_type_that_is_too_deep() { deep(run_script as fn()) }
fn yes_void_pointer_that_is_filled_in() { fires(run_script as fn() as *mut std::ffi::c_void) }
fn yes_bound_on_a_tuple() { fires_pair(run_script as fn(), 0u8) }
fn yes_into_a_closure_of_another_instance() { relays::<Loud>(Some(&relays::<u8>(None))); }
fn yes_out_of_a_closure_of_another_instance() { asks::<u8>(Some(&answers())); }
fn yes_second_cell_of_a_call() { format!("{:?}", Two(&0u8, unsafe { *hides().1.cast() }, 0)); }
fn yes_only_values_of_another_instance() { own_or_hidden::<false>() }
fn no_own_value() { own_or_hidden::<true>() }
fn yes_into_a_closure() { apply(|it: fn()| it(), run_script as fn()) }
fn yes_out_of_a_closure() { apply(|()| run_script as fn(), ())() }
fn yes_into_a_pointer() { apply_pointer(|it| it(), run_script as fn()) }
fn yes_held_pointer() { Holds(run_script as fn()).go() }
fn yes_deferred_pointer() { consume(Defer(run_script as fn())) }
fn yes_out_of_an_impl() { first(Hooks).unwrap()() }
fn yes_between_callbacks() { Hooks.take(1).for_each(|it| it()) }
fn yes_projected_field() { projected(&Projects::<Hooks>(run_script)) }
fn yes_constructor_as_a_value() { Some(run_script as fn()).map(Tuple).unwrap().0() }
fn yes_written_parameter() { refills(None) }
fn yes_closure_next_to_a_pointer() { either(|()| ()) }
fn yes_closure_that_escapes() { kept()() }
fn yes_made_by_another_instance() { nests(Script, None) }
fn yes_shared_cell() { let it = Rc::new(Cell::new(quiet as fn())); it.clone().set(run_script); it.get()() }
fn yes_unsized_array() { let mut all = [quiet as fn()]; all.fill(run_script); all[0]() }
fn yes_union() { unsafe { (Pun { address: run_script as fn() as _ }.run)() } }
fn yes_address() { let at = run_script as fn() as usize; unsafe { transmute::<*const u8, fn()>(at as _)() } }
fn yes_borrowed_address() { let all: &[*const ()] = &[run_script as fn() as _]; unsafe { transmute::<_, fn()>(all[0])() } }
fn yes_pointer_to_std() { let free: fn(Guard) = drop; free(Guard) }
fn yes_pointer_to_a_foreign_call() { let close: extern "C" fn() = close_socket; close() }

// What `std` calls and drops.
thread_local! {
    static LAZY: u8 = { run_script(); 0 };
    static HOOK: Cell<fn()> = const { Cell::new(quiet) };
}
static FORCED: LazyLock<()> = LazyLock::new(run_script);
#[derive(Debug)]
struct Derives(Loud);
struct Items;
struct Next;
impl IntoIterator for Items { type Item = u8; type IntoIter = Next; fn into_iter(self) -> Next { Next } }
impl Iterator for Next { type Item = u8; fn next(&mut self) -> Option<u8> { run_script(); None } }
fn once(with: impl FnOnce()) { with() }
fn yes_thread_local_init() { LAZY.with(|_| ()) }
fn yes_thread_local_hook() { HOOK.get()() }
fn no_thread_local_set() { HOOK.set(run_script) }
fn yes_force() { LazyLock::force(&FORCED); }
fn yes_unwind_safe() { std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| run_script())); }
fn yes_derived_debug() { format!("{:?}", Derives(Loud)); }
fn yes_bound_on_an_item() { [Loud, Loud].iter().max(); }
fn yes_collect_into_a_set() { forget([Loud].into_iter().collect::<BTreeSet<_>>()) }
fn yes_next_after_into_iter() { Vec::new().extend(Items) }
fn yes_clone_in_from() { Vec::from(&[Loud][..]); }
fn yes_clone_of_manually_drop() { ManuallyDrop::new(Loud).clone(); }
fn yes_clone_of_a_closure() { holds(0u8); let loud = Loud; (move || _ = &loud).clone(); }
fn yes_make_mut(it: &mut Rc<Loud>) { Rc::make_mut(it); }
fn yes_drop_of_a_writer(_: std::io::BufWriter<Loud>) {}
fn yes_values_of_a_map(all: &mut HashMap<u8, Guard>) { all.clear() }
fn yes_drop_in_place(it: *mut Guard) { unsafe { it.drop_in_place() } }
fn yes_assume_init_drop(it: &mut std::mem::MaybeUninit<Guard>) { unsafe { it.assume_init_drop() } }
fn yes_manual_drop(it: &mut ManuallyDrop<Guard>) { unsafe { ManuallyDrop::drop(it) } }
fn yes_destruct_bound() { forget(Some(1u8).ok_or(Guard)) }
fn no_destruct_bound() { forget(Ok::<_, u8>(Guard).ok()) }
fn yes_filtered_out(all: Vec<Guard>) { forget(all.into_iter().filter(|_| false).collect::<Vec<_>>()) }
fn yes_drop_as_a_callback() { (0..1).map(|_| Guard).for_each(drop) }
fn yes_drop_after_the_call(guard: Guard) { let it = move || _ = &guard; once(it) }
fn yes_drop_of_a_hidden_closure(guard: Guard) { consume::<Box<dyn FnOnce()>>(Box::new(|| drop(guard))) }
fn no_end_of_a_borrow(it: &RefCell<Guard>) { it.borrow_mut(); }

fn yes_capture_without_a_caller<T>(_: T) { let hook: fn() = run_script; let run = move || hook(); run() }
fn yes_dyn_capture_without_a_caller<T>(_: T) { let it: Box<dyn Fn()> = Box::new(|| run_script()); let run = move || it(); run() }
fn no_capture_without_a_caller<T>(_: T) { let hook: fn() = quiet; let run = move || hook(); run() }

// The callbacks of one caller are not those of another.
fn pass(with: fn()) { apply(|it| it(), with) }
fn yes_passed_into_a_closure() { pass(run_script) }
fn no_passed_into_a_closure() { pass(quiet) }
unsafe extern "C" {
    safe fn each_with(context: *mut (), with: *const ());
    safe fn each_corked(context: Corked, with: extern "C" fn(Corked));
}
fn erases<T>(context: &mut T, with: extern "C" fn(&mut T)) { each_with((context as *mut T).cast(), with as *const ()) }
fn scoped(with: impl FnOnce()) { extern "C" fn run<F: FnOnce()>(with: &mut Option<F>) { with.take().unwrap()() } erases(&mut Some(|| with()), run) }
fn yes_scoped() { scoped(|| run_script()) }
fn no_scoped() { scoped(|| quiet()) }
#[repr(transparent)]
struct Corked(*mut ());
fn cork<F: FnOnce()>(with: F, by: impl FnOnce(Corked, extern "C" fn(Corked))) { extern "C" fn run<F: FnOnce()>(it: Corked) { unsafe { it.0.cast::<F>().read()() } } let mut with = ManuallyDrop::new(with); by(Corked((&raw mut with).cast()), run::<F>) }
fn corks<F: FnOnce()>(with: F) { cork(with, |it, run| each_corked(it, run)) }
fn corked<T>(with: fn(&T), to: &T) { cork(move || with(to), |it, run| each_corked(it, run)); corks(move || with(to)) }
fn yes_corked() { corked(|_| run_script(), &0u8); corked(|_| quiet(), &0u16) }
fn no_corked() { corked(|_| quiet(), &0u8) }
macro_rules! corks { ($($n:literal)*) => { fn corks_many() { $(corked(|_| (), &[0u8; $n]); corked(|_| (), &[0u16; $n]); corked(|_| (), &[0u32; $n]); corked(|_| (), &[0u64; $n]);)* } } }
corks!(1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17);
extern "C" fn next<F: FnMut()>(each: &mut (F, u8)) { each.0() }
fn for_each<F: FnMut()>(each: F) { erases(&mut (each, 0), next) }
fn yes_for_each() { for_each(run_script as fn()) }
fn both(first: &mut dyn FnMut(), second: &mut dyn FnMut()) { None.unwrap_or_else(first); second() }
type Beside<'a> = &'a dyn Fn(&mut dyn FnMut(), &mut dyn FnMut());
fn beside(by: Beside<'_>, first: impl Fn(), second: impl Fn()) { by(&mut || first(), &mut || second()) }
fn nested_beside(by: Beside<'_>, with: impl Fn()) { beside(by, || beside(by, &with, quiet), quiet) }
fn yes_beside() { nested_beside(&both, run_script) }
fn no_beside() { nested_beside(&both, quiet) }

// What is lent to a closure and outlasts the call.
trait Go { fn go(&self); }
struct Pair<F, T>(F, T);
impl<T: Copy, F: Fn(T)> Go for Pair<F, T> { fn go(&self) { self.0(self.1) } }
fn erase<T: Copy + 'static>(with: impl Fn(T) + 'static, to: T, now: bool) -> Box<dyn Go> { if now { with(to) } Box::new(Pair(with, to)) }
fn bind<T: Copy>(with: impl Fn(T), to: T, now: bool) -> impl Fn() { if now { with(to) } move || with(to) }
fn erased() -> Box<dyn Go> { fn lend(with: fn()) -> Box<dyn Go> { erase(|it| it(), with, false) } fn barrier() -> Box<dyn Go> { lend(run_script) } barrier() }
fn bound() -> impl Fn() { fn lend(with: fn()) -> impl Fn() { bind(|it: fn()| it(), with, false) } fn barrier() -> impl Fn() { lend(run_script) } barrier() }
thread_local! {
    static LENT: Cell<Option<Box<dyn Swap>>> = const { Cell::new(None) };
    static CAPTURED: Cell<Option<Box<dyn Fn()>>> = const { Cell::new(None) };
}
trait Swap { fn go(&self); }
impl<T: Copy, F: Fn(T)> Swap for Pair<F, T> { fn go(&self) { self.0(self.1) } }
fn swap<T: Copy + 'static>(with: impl Fn(T) + 'static, to: T) -> Box<dyn Swap> { Box::new(Pair(with, to)) }
fn swaps_lent(with: fn()) { if let Some(old) = LENT.replace(Some(swap(|it| it(), with))) { old.go() } }
fn swaps_captured(with: fn()) { if let Some(old) = CAPTURED.replace(Some(Box::new(move || with()))) { old() } }
fn swapped() { fn barrier() { swaps_lent(run_script); swaps_captured(run_script) } barrier() }
fn twice<T: Copy>(with: impl Fn(T), to: T, also: impl Fn() -> T) { with(to); with(also()) }
fn or_own(with: fn()) { twice(|it| it(), with, || run_script) }
fn relay<T>(with: &dyn Fn(T), to: T) { with(to) }
fn shared(it: fn()) { it() }
fn by_name(with: fn()) { apply(shared, with) }
fn inside<F: Fn(fn())>(with: F) { apply(with, run_script as fn()) }
struct Slot(Option<Box<dyn Fn()>>);
impl Slot { fn fire<T>(&self, _: T) { self.0.as_ref().map(|it| it()); } }
fn refill(slot: &mut Slot, with: fn()) { slot.fire(0u8); slot.0 = Some(Box::new(move || with())) }
fn refilled(slot: &mut Slot) { fn barrier(slot: &mut Slot) { refill(slot, run_script) } barrier(slot) }
fn outer<F: Fn(fn())>(run: F, with: fn()) { apply(run, with) }
fn through(with: fn()) { outer(|it| it(), with) }
fn later_on(with: fn()) { fn both<F: Fn(fn())>(run: F, with: fn()) -> impl Fn() { bind(run, with, false) } both(|it| it(), with)() }
fn in_std(with: fn()) { Some(with).map(|it| it()); }
fn lends_twice(a: fn(), b: fn()) { let run = |it: fn()| it(); apply(&run, a); run(b) }
fn yes_captured_in_a_field(slot: &mut Slot) { refill(slot, quiet) }
fn yes_lent_further_down() { through(run_script) }
fn no_lent_further_down() { through(quiet) }
fn yes_lent_and_run_later_on() { later_on(run_script) }
fn yes_in_std() { in_std(run_script) }
fn no_in_std() { in_std(quiet) }
fn yes_lent_first() { lends_twice(run_script, quiet) }
fn yes_passed_second() { lends_twice(quiet, run_script) }
fn no_lent_or_passed() { lends_twice(quiet, quiet) }
fn yes_lent_to_an_erased_value() { erased().go() }
fn yes_lent_to_a_returned_closure() { bound()() }
fn yes_lent_in_an_earlier_call() { swaps_lent(quiet) }
fn yes_captured_in_an_earlier_call() { swaps_captured(quiet) }
fn yes_lent_by_another_callback() { or_own(quiet) }
fn yes_lent_to_dyn() { relay(&|it: fn()| it(), run_script as fn()) }
fn yes_lent_to_a_function() { by_name(run_script) }
fn yes_lent_on_the_way() { inside(|it| it()) }
trait InContext { fn go(&self) {} }
impl InContext for Loud { fn go(&self) { run_script() } }
impl InContext for u8 {}
fn goes(it: &dyn InContext) { it.go() }
extern "C" fn unpack<T>(it: *mut ()) { let it = unsafe { it.cast::<(fn(T), T)>().read() }; it.0(it.1) }
fn renests<T>(with: fn(), next: Option<&dyn Fn()>, _: T) { if let Some(next) = next { return next(); } renests(quiet, Some(&|| with()), 0u16) }
fn yes_argument_next_to_its_callback_in_a_context() { goes(&0u8); let mut it = (goes as fn(_), &Loud as &dyn InContext); each_with((&raw mut it).cast(), unpack::<&dyn InContext> as *const ()) }
fn yes_captured_and_run_by_another_instance() { renests(run_script, None, 0u8) }
fn yes_item_next_to_its_callback() { [run_script as fn()].into_iter().map(call_pointer as fn(fn())).count(); }

// Constants.
trait Ratio { const RATIO: f32; }
impl Ratio for Quiet { const RATIO: f32 = 0.0; }
const LEVEL: u8 = cfg!(hardened) as u8;
const fn is_hardened() -> bool { cfg!(hardened) }
const CALLED: bool = is_hardened();
fn on_ratio<T: Ratio>() { if T::RATIO == -0.0 { run_script() } }
fn on_written<const N: u8>() { let mut n = N; *(&mut n) = 1; if n == 1 { run_script() } }
fn on_negative<const N: i8, const C: char>() { if let (-1, 'a') = (N, C) { run_script() } }
fn yes_float() { on_ratio::<Quiet>() }
fn yes_written_through_a_reference() { on_written::<0>() }
fn yes_negative() { on_negative::<-1, 'a'>() }
fn yes_mode_of_dyn() { on_mode::<Box<dyn Derived>>() }
fn yes_level_of_another_build() { if let 1 = LEVEL { run_script() } }
fn yes_const_fn_of_another_build() { if CALLED { run_script() } }
fn yes_argument_of_another_build() { on_flag::<HARDENED>() }
fn on_level<const N: u8>() { if N == 1 { run_script() } }
fn yes_integer_argument_of_another_build() { on_level::<LEVEL>() }
fn no_integer_argument() { on_level::<2>() }

fn main() {
    yes_dyn(&[Box::new(Script), Box::new(Quiet)]);
    yes_field(&ScriptHook { run: run_script });
    no_field(&QuietHook { run: quiet });
    yes_method_of_dyn_as_a_value(&Guard);
    grows::<u8>(1);
}
