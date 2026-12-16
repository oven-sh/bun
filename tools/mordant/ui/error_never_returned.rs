// edition:2024
// A function that returns a `Result` and never an `Err`.
#![allow(mordant_state, mordant_checks, mordant_duplication, discarded_error, stringly_error)]

use std::cell::Cell;
use std::convert::Infallible;

#[derive(Debug, Clone)]
struct Bad;
type Res<T> = Result<T, Bad>;
const STRICT: bool = false;
const FALLBACK: Res<u8> = Ok(1);

fn fails(n: u8) -> Res<u8> {
    if n > 9 { Err(Bad) } else { Ok(n) }
}

// Flagged.
fn leaf(n: u8) -> Res<u8> {
    Ok(n)
}
fn chain(n: u8) -> Result<u16, Bad> {
    Ok(u16::from(leaf(n)?))
}
fn recursive(n: u8) -> Res<u8> {
    if n == 0 { Ok(0) } else { Ok(recursive(n - 1)? + 1) }
}
fn ping(n: u8) -> Res<()> {
    if n == 0 { Ok(()) } else { pong(n - 1) }
}
fn pong(n: u8) -> Res<()> {
    ping(n)
}
fn dead_arm(n: u8) -> Result<u8, String> {
    match leaf(n) {
        Ok(it) => Ok(it),
        Err(_) => Err("no".to_string()),
    }
}
fn handled(n: u8) -> Res<u8> {
    Ok(fails(n).unwrap_or(0))
}
fn through_locals(n: u8) -> Res<u8> {
    let a = Ok(n);
    let b = a;
    b.map(|it| it / 2).and_then(|it| leaf(it))
}
fn in_loop(items: &[u8]) -> Res<u8> {
    let mut last = Ok(0);
    for &it in items {
        last = leaf(it);
    }
    last
}
fn generic<T: Clone>(it: &T) -> Res<T> {
    debug_assert!(size_of::<T>() > 0);
    Ok(it.clone())
}
fn opaque(n: u8) -> Res<impl Iterator<Item = u8>> {
    Ok(0..n)
}
fn inner_error(n: u8) -> Res<Res<u8>> {
    Ok(fails(n))
}

// Fine: these can fail.
fn hands_on(n: u8) -> Res<u8> {
    Ok(fails(n)? + leaf(n)?)
}
fn fails_in_loop(items: &[u8]) -> Res<u8> {
    let mut last = Ok(0);
    for &it in items {
        last = fails(it);
    }
    last
}
fn fails_in_ok_arm(n: u8) -> Res<u8> {
    match leaf(n) {
        Ok(0) | Err(_) => Err(Bad),
        Ok(it) => Ok(it),
    }
}
fn fails_under_guard(n: u8) -> Res<u8> {
    match leaf(n) {
        Ok(it) if it > 0 => Ok(it),
        _ => Err(Bad),
    }
}
fn written_by_closure(n: u8) -> Res<u8> {
    let mut result = Ok(n);
    let mut fail = || result = Err(Bad);
    fail();
    result
}
fn written_by_callee(n: u8) -> Res<u8> {
    let mut result = Ok(n);
    let _ = std::mem::replace(&mut result, fails(n));
    result
}
fn written_by_pointer(n: u8) -> Res<u8> {
    let mut result = Ok(n);
    unsafe { (&raw mut result).write(Err(Bad)) };
    result
}
fn from_cell(cell: &Cell<Res<u8>>) -> Res<u8> {
    cell.replace(Ok(0))
}
fn from_argument(it: Res<u8>) -> Res<u8> {
    it
}
fn from_payload(n: u8) -> Res<u8> {
    inner_error(n)?
}
fn from_callback(it: impl Fn() -> Res<u8>) -> Res<u8> {
    it()
}
fn from_pointer(it: fn(u8) -> Res<u8>) -> Res<u8> {
    it(1)
}
fn from_trait<T: Read>(it: &T) -> Res<u8> {
    it.read()
}
fn err_as_function(n: Option<u8>) -> Res<u8> {
    n.ok_or(Bad).map_or_else(Err, Ok)
}
fn err_in_variable() -> Res<u8> {
    let make = Err;
    make(Bad)
}
fn map_ok(n: Option<u8>) -> Res<u8> {
    n.map(Ok).unwrap_or(Err(Bad))
}
fn then_fails(n: u8) -> Res<u8> {
    leaf(n).and_then(|it| fails(it))
}
fn punned(n: u16) -> Res<u8> {
    unsafe { std::mem::transmute(n) }
}
macro_rules! ensure {
    ($it:expr) => {
        if !$it {
            return Err(Bad);
        }
    };
}
fn fails_in_macro(n: u8) -> Res<u8> {
    ensure!(n > 0);
    Ok(n)
}
fn breaks_with_error(n: u8) -> Res<u8> {
    'find: {
        if n > 3 {
            break 'find Err(Bad);
        }
        Ok(n)
    }
}
async fn later(n: u8) -> Res<u8> {
    fails(n)
}
fn collected(items: &[u8]) -> Res<Vec<u8>> {
    items.iter().map(|&it| fails(it)).collect()
}

// Fine: another build can fail.
fn under_attribute(n: u8) -> Res<u8> {
    #[cfg(feature = "strict")]
    fails(n)?;
    Ok(n)
}
fn under_macro(n: u8) -> Res<u8> {
    if cfg!(feature = "strict") { fails(n) } else { Ok(n) }
}
fn under_constant(n: u8) -> Res<u8> {
    if STRICT {
        return Err(Bad);
    }
    Ok(n)
}
macro_rules! check {
    () => {
        #[cfg(feature = "strict")]
        return Err(Bad);
    };
}
fn under_empty_macro(n: u8) -> Res<u8> {
    check!();
    Ok(n)
}
fn is_constant() -> Res<u8> {
    FALLBACK
}
#[cfg(not(feature = "strict"))]
fn twin(n: u8) -> Res<u8> {
    Ok(n)
}
#[cfg(feature = "strict")]
fn twin(n: u8) -> Res<u8> {
    fails(n)
}
fn calls_twin(n: u8) -> Res<u8> {
    twin(n)
}

// Fine: the signature is not the function's to choose.
trait Read {
    fn read(&self) -> Res<u8>;
    fn peek(&self) -> Res<u8> {
        Ok(0)
    }
}
impl Read for u8 {
    fn read(&self) -> Res<u8> {
        Ok(*self)
    }
}
fn calls_impl(n: u8) -> Res<u8> {
    n.read()
}
fn as_value(n: u8) -> Res<u8> {
    Ok(n)
}
fn in_table(n: u8) -> Res<u8> {
    Ok(n)
}
static TABLE: [fn(u8) -> Res<u8>; 2] = [in_table, fails];
#[unsafe(no_mangle)]
fn by_symbol(n: u8) -> Res<u8> {
    Ok(n)
}
macro_rules! getter {
    ($name:ident) => {
        fn $name() -> Res<u8> {
            Ok(1)
        }
    };
}
getter!(from_macro);
macro_rules! run {
    ($name:ident) => {
        $name(1).is_ok()
    };
}
fn called_by_macro(n: u8) -> Res<u8> {
    Ok(n)
}

// Fine: says so in its type, or does not return.
fn infallible(n: u8) -> Result<u8, Infallible> {
    Ok(n)
}
fn unfinished() -> Res<u8> {
    todo!()
}
#[allow(unconditional_recursion)]
fn endless(n: u8) -> Res<u8> {
    endless(n)
}

fn main() {
    let n = std::env::args().count() as u8;
    let _ = (chain(n), recursive(n), ping(n), dead_arm(n), handled(n), through_locals(n));
    let _ = (in_loop(&[n]), generic(&n), opaque(n), hands_on(n), fails_in_loop(&[n]));
    let _ = (fails_in_ok_arm(n), fails_under_guard(n), written_by_closure(n), written_by_callee(n));
    let _ = (written_by_pointer(n), from_cell(&Cell::new(Ok(n))), from_argument(Ok(n)));
    let _ = (from_payload(n), from_callback(|| Ok(n)), from_pointer(as_value), from_trait(&n));
    let _ = (err_as_function(None), err_in_variable(), map_ok(None), then_fails(n), punned(0));
    let _ = (fails_in_macro(n), breaks_with_error(n), later(n), collected(&[n]));
    let _ = (under_attribute(n), under_macro(n), under_constant(n), is_constant(), calls_twin(n));
    let _ = under_empty_macro(n);
    let _ = (n.peek(), calls_impl(n), as_value(n), in_table(n), TABLE[0](n), by_symbol(n));
    let _ = (from_macro(), run!(called_by_macro), infallible(n), unfinished(), endless(n));
}

// Flagged.
enum Never {}
struct Wrap<T>(T);
fn never(n: u8) -> Result<u8, Never> {
    Ok(n)
}
fn from_never(n: u8) -> Res<u8> {
    never(n).map_err(|_| Bad)
}
#[cfg(not(feature = "strict"))]
fn without_twin(n: u8) -> Res<u8> {
    Ok(n)
}
fn name(n: u8) -> Res<u8> {
    Ok(n)
}
impl Wrap<u8> {
    fn put(&self) -> Res<u8> {
        Ok(self.0)
    }
    fn get(&self) -> Res<u8> {
        Ok(self.0)
    }
}

// Fine: shares its path with one of those, or says so in its type.
impl Wrap<u16> {
    fn put(&self) -> Res<u8> {
        Ok(0)
    }
    fn get<T>(&self, it: T) -> T {
        it
    }
}
fn same_path() -> Res<u8> {
    Wrap(1u16).get(Err(Bad))
}
fn wrapped(n: u8) -> Result<u8, Wrap<[Infallible; 1]>> {
    Ok(n)
}

// Fine: another build can fail.
enum Full {
    #[cfg(feature = "strict")]
    Disk,
}
#[cfg(not(feature = "strict"))]
type Late = Infallible;
#[cfg(feature = "strict")]
type Late = Bad;
#[cfg(not(feature = "strict"))]
fn late(n: u8) -> Result<u8, Late> {
    Ok(n)
}
#[cfg(feature = "strict")]
use fails as late;
fn empty_here(it: Result<u8, Full>) -> Res<u8> {
    it.map_err(|_| Bad)
}
fn alias_here(n: u8) -> Res<u8> {
    late(n).map_err(|_| Bad)
}
#[cfg(not(feature = "strict"))]
fn imported_twin(n: u8) -> Res<u8> {
    Ok(n)
}
#[cfg(feature = "strict")]
use fails as imported_twin;
mod lax {
    pub fn verify(n: u8) -> super::Res<u8> {
        Ok(n)
    }
}
#[cfg(feature = "strict")]
use fails as verify;
#[cfg(not(feature = "strict"))]
use lax::verify;
fn make() -> impl Fn(u8) -> Res<u8> {
    |n| if STRICT { Err(Bad) } else { Ok(n) }
}
fn closure_of_other(n: u8) -> Res<u8> {
    make()(n)
}

// Fine, and each step is looked at once.
macro_rules! retry {
    ($it:ident: $($n:tt)*) => {
        $(let $it = if $it.is_err() { $it } else { Ok($n) };)*
    };
}
fn retried() -> Res<u8> {
    let it: Res<u8> = Err(Bad);
    retry!(it: 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0);
    it
}

// Flagged: a target compiles the macro that the macro is given.
macro_rules! show {
    ($it:expr) => {
        println!("{}", $it)
    };
}
fn nested_call() -> Res<u8> {
    show!(std::concat!("a", "b").len());
    Ok(1)
}

fn more(n: u8) {
    let _ = nested_call();
    let _ = (retried(), name(n));
    let _ = (from_never(n), without_twin(n), Wrap(n).put(), Wrap(n).get(), same_path(), wrapped(n));
    let _ = (empty_here(Ok(n)), alias_here(n), imported_twin(n), verify(n), closure_of_other(n));
}

// Fine: another build has more of the macro.
macro_rules! require {
    ($it:expr) => {
        #[cfg(feature = "strict")]
        if !$it {
            return Err(Bad);
        }
        std::hint::black_box($it);
    };
}
macro_rules! require_both {
    ($a:expr, $b:expr) => {
        require!($a);
        require!($b);
    };
}
fn partly_compiled(n: u8) -> Res<u8> {
    require!(n > 0);
    Ok(n)
}
fn partly_compiled_below(n: u8) -> Res<u8> {
    require_both!(n > 0, n > 1);
    Ok(n)
}

// Fine: a setting chooses between two imports among the same tokens.
macro_rules! items {
    ($($it:item)*) => { $($it)* };
}
mod lenient {
    pub fn inspect(n: u8) -> super::Res<u8> {
        Ok(n)
    }
}
items! {
    #[cfg(feature = "strict")]
    use fails as inspect;
    #[cfg(not(feature = "strict"))]
    use lenient::inspect;
}

// Flagged: gated tokens that repeat a name do not import it.
struct Counter(u8);
macro_rules! twice {
    () => {
        fn both(&self) -> u8 {
            #[cfg(feature = "strict")]
            std::process::abort();
            self.0 + self.0
        }
    };
}
impl Counter {
    twice!();
    fn leaf(&self) -> Res<u8> {
        Ok(self.0)
    }
    fn read(&self) -> u8 {
        self.leaf().unwrap_or(0)
    }
}

fn last(n: u8) {
    let _ = (partly_compiled(n), partly_compiled_below(n), inspect(n));
}

// Flagged: a target compiles each call of the macro that has a function of its name.
macro_rules! sized {
    ($it:ident) => {
        impl $it {
            fn size(&self) -> Res<u8> {
                fails(1)
            }
        }
    };
}
struct Small;
struct Large;
sized!(Small);
impl Large {
    fn size(&self) -> Res<u8> {
        Ok(1)
    }
}

// Fine: the macro writes its twin.
macro_rules! strict {
    () => {
        pub fn weigh() -> Res<u8> {
            Err(Bad)
        }
    };
}
#[cfg(feature = "strict")]
strict!();
#[cfg(not(feature = "strict"))]
fn weigh() -> Res<u8> {
    Ok(1)
}
mod near {
    pub fn fetch() -> super::Res<u8> {
        Ok(1)
    }
}
macro_rules! far {
    () => {
        pub fn fetch() -> super::Res<u8> {
            Err(super::Bad)
        }
    };
}
#[cfg(target_os = "none")]
mod far {
    far!();
}
#[cfg(target_os = "none")]
use far::fetch;
#[cfg(not(target_os = "none"))]
use near::fetch;

// Fine: a setting chooses what the path, the type or the glob stands for.
mod easy {
    pub fn by_path() -> super::Res<u8> {
        Ok(1)
    }
    pub fn by_export() -> super::Res<u8> {
        Ok(1)
    }
    pub struct Quick;
    impl Quick {
        pub fn run(&self) -> super::Res<u8> {
            Ok(1)
        }
    }
    pub mod all {
        pub fn by_glob() -> crate::Res<u8> {
            Ok(1)
        }
    }
    // Flagged.
    pub fn beside() -> super::Res<u8> {
        Ok(1)
    }
}
#[cfg(not(feature = "strict"))]
use easy::all::*;
#[cfg(not(feature = "strict"))]
use easy::{Quick as Backend, by_export as exported, by_path};
#[cfg(feature = "strict")]
use hard::all::*;
#[cfg(feature = "strict")]
use hard::{Backend, by_path, exported};
use self::exported as renamed;

fn chosen(backend: &Backend) {
    let _ = (Small.size(), Large.size(), weigh(), fetch());
    let _ = (self::by_path(), renamed(), backend.run(), by_glob(), easy::beside());
}
