// `yes_*` gets to `run_script` before it returns, and `no_*` does not.
#![allow(dead_code, unexpected_cfgs)]

use std::marker::PhantomData;
use std::mem::ManuallyDrop;
use std::rc::Rc;

fn run_script() {}
fn quiet() {}

fn yes_direct() {
    run_script();
}
fn yes_two_calls() {
    yes_direct();
}
fn no_call() {
    quiet();
}

fn barrier() {
    run_script();
}
fn no_barrier() {
    barrier();
}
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
fn no_on_the_way_to_a_panic(fails: bool) {
    check(fails);
}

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
fn yes_generic() {
    generic(&Script);
}
fn no_generic() {
    generic(&Quiet);
}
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
fn yes_closure_of_another_generic() {
    wraps(Quiet);
}
fn yes_dyn(jobs: &[Box<dyn Job>]) {
    jobs[0].go();
}

fn call(with: impl Fn()) {
    with();
}
fn call_pointer(with: fn()) {
    with();
}
fn keep(with: fn()) -> fn() {
    with
}
fn yes_closure() {
    call(|| run_script());
}
fn no_closure() {
    call(|| quiet());
}
fn yes_pointer() {
    call_pointer(run_script);
}
fn no_pointer() {
    call_pointer(quiet);
}
fn no_pointer_that_is_kept() {
    keep(run_script);
}
fn yes_closure_in_std(items: &[u8]) {
    items.iter().for_each(|_| run_script());
}

struct ScriptHook {
    run: fn(),
}
struct QuietHook {
    run: fn(),
}
const TABLE: [fn(); 20] = [run_script; 20];
fn yes_field(hook: &ScriptHook) {
    (hook.run)();
}
fn no_field(hook: &QuietHook) {
    (hook.run)();
}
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
fn yes_drop_call(guard: Guard) {
    drop(guard);
}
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
fn yes_flag() {
    on_flag::<true>();
}
fn no_flag() {
    on_flag::<false>();
}
fn yes_not() {
    on_not::<false>();
}
fn no_not() {
    on_not::<true>();
}
fn yes_complement() {
    on_complement::<0>();
}
fn yes_mode() {
    on_mode::<Script>();
}
fn no_mode() {
    on_mode::<Quiet>();
}
fn yes_mode_of_another_build() {
    on_mode::<Guard>();
}
fn yes_build_option() {
    on_build_option::<u8>();
}
fn no_other_target() {
    on_target::<u8>();
}

unsafe extern "C" {
    safe fn each_now(with: extern "C" fn());
    safe fn each_later(with: extern "C" fn());
    safe fn close_socket();
    safe fn exported();
}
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
}
fn yes_foreign_runner() {
    each_now(script_callback);
}
fn no_foreign_later() {
    each_later(script_callback);
}
fn yes_foreign_call() {
    close_socket();
}
fn yes_linked() {
    exported();
}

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

fn main() {
    yes_dyn(&[Box::new(Script), Box::new(Quiet)]);
    yes_field(&ScriptHook { run: run_script });
    no_field(&QuietHook { run: quiet });
}
