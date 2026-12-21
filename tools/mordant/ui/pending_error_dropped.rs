// edition:2024
#![allow(dead_code, mordant_state, mordant_checks)]
include!("auxiliary/host.in");

fn returns_early(host: &Host, f: Item) {
    let Ok(_) = host.run(f, f) else { return };
}

fn runs_after_early_return(host: &Host, f: Item) -> Result<Item, Fault> {
    returns_early(host, f);
    host.run(f, f)
}

fn replaced(host: &Host, f: Item) -> Result<Item, Fault> {
    host.run(f, f).map_err(|_| host.raise(f))
}

#[unsafe(no_mangle)]
extern "C" fn on_event(bits: usize) {
    let _ = Item(bits).text(&Host(0));
}

fn returns_ok(host: &Host, f: Item) -> Result<Item, Fault> {
    let _ = host.raise(f);
    Ok(f)
}

fn cleared(host: &Host, f: Item) -> Result<bool, Fault> {
    if host.run(f, f).is_err() {
        host.clear_fault();
        return Ok(false);
    }
    Ok(true)
}

enum Outer {
    Host,
    Other,
}

impl From<Fault> for Outer {
    fn from(fault: Fault) -> Outer {
        if fault == Fault::Raised { Outer::Host } else { Outer::Other }
    }
}

fn relabelled(host: &Host, f: Item) -> Result<Item, Outer> {
    host.run(f, f).map_err(|_| Outer::Host)
}

fn send(host: &Host, f: Item) -> Option<Item> {
    host.run(f, f).ok()
}

fn careless(host: &Host, f: Item) -> Result<Item, Fault> {
    send(host, f);
    host.run(f, f)
}

#[unsafe(no_mangle)]
extern "C" fn reports_three(bits: usize) -> usize {
    Item(bits).text(&Host(0)).map_or(3, |it| it.0)
}

fn handles_or_fails(host: &Host, f: Item, failed: &mut bool) -> Result<Item, Fault> {
    if host.has_fault() {
        return Err(Fault::Raised);
    }
    if host.run(f, f).is_err() {
        *failed = true;
    }
    Ok(f)
}

fn drops_that(host: &Host, f: Item) -> Result<Item, Fault> {
    let _ = handles_or_fails(host, f, &mut false);
    host.run(f, f)
}

fn handles_or_clones(host: &Host, f: Item, slot: &mut Option<Fault>) -> Result<Item, Fault> {
    let fault = Fault::Raised;
    if host.has_fault() {
        return Err(fault.clone());
    }
    *slot = host.run(f, f).err();
    Ok(f)
}

fn drops_the_clone(host: &Host, f: Item) -> Result<Item, Fault> {
    let _ = handles_or_clones(host, f, &mut None);
    host.run(f, f)
}

fn ping(host: &Host, n: u8) -> bool {
    n > 0 && pong(host, n - 1) && host.is_stopping()
}

fn pong(host: &Host, n: u8) -> bool {
    ping(host, n)
}

fn runs_after_ping(host: &Host, f: Item, n: u8) -> Result<Item, Fault> {
    let _ = host.run(f, f);
    ping(host, n);
    host.run(f, f)
}

fn calls_pong(host: &Host, n: u8) -> bool {
    pong(host, n)
}

fn runs_after_calls_pong(host: &Host, f: Item, n: u8) -> Result<Item, Fault> {
    let _ = host.run(f, f);
    calls_pong(host, n);
    host.run(f, f)
}

fn runs_after_pong(host: &Host, f: Item, n: u8) -> Result<Item, Fault> {
    let _ = host.run(f, f);
    pong(host, n);
    host.run(f, f)
}

macro_rules! chain {
    ($last:ident) => {
        fn $last(host: &Host, f: Item) -> Result<Item, Fault> {
            host.run(f, f)
        }
    };
    ($first:ident $next:ident $($rest:ident)*) => {
        fn $first(host: &Host, f: Item) -> Result<Item, Fault> {
            $next(host, f)
        }
        chain!($next $($rest)*);
    };
}

chain!(a0 a1 a2 a3 a4 a5 a6 a7 a8 a9 b0 b1 b2 b3 b4 b5 b6 b7 b8 b9 c0 c1 c2 c3 c4 c5 c6 c7 c8 c9);

fn runs_at_end_of_chain(host: &Host, f: Item, far: bool) -> Result<Item, Fault> {
    let _ = host.run(f, f);
    if far { a0(host, f) } else { b5(host, f) }
}

// Quiet from here on.

// The whole chain is too deep to follow, also after its end was followed.
fn too_deep(host: &Host, f: Item) -> Result<Item, Fault> {
    let _ = host.run(f, f);
    a0(host, f)
}

fn describe(fault: Fault) -> usize {
    fault as usize
}

fn names_the_fault(host: &Host, f: Item, slot: &mut Option<Fault>) -> Result<Item, Fault> {
    *slot = host.run(f, f).err();
    if f.is_plain() { Err(Fault::NoMemory) } else { Ok(Item(describe(Fault::Raised))) }
}

fn drops_another_fault(host: &Host, f: Item) -> Result<Item, Fault> {
    let _ = names_the_fault(host, f, &mut None);
    host.run(f, f)
}

fn careful(host: &Host, f: Item) -> Result<Item, Fault> {
    if send(host, f).is_none() && host.has_fault() {
        return Err(Fault::Raised);
    }
    host.run(f, f)
}

fn passed_on(host: &Host, f: Item) -> Result<Item, Outer> {
    host.run(f, f)?;
    host.run(f, f).map_err(Outer::from)?;
    let kept = host.run(f, f).map_err(Some);
    kept.map_err(|it| it.map_or(Outer::Other, Outer::from))
}

struct Clears<'a>(&'a Host);

impl Drop for Clears<'_> {
    fn drop(&mut self) {
        self.0.clear_fault();
    }
}

fn settles(host: &Host, f: Item, slot: &mut Option<Fault>, failed: &mut bool) {
    *slot = host.run(f, f).err();
    if host.run(f, f).is_err() {
        *failed = true;
    }
    {
        let _guard = Clears(host);
        let _ = host.run(f, f);
    }
    let _ = host.alloc();
    if host.run(f, f).is_err() {
        std::process::exit(1);
    }
    let _ = host.settle(f);
}

fn keeps_or_takes(host: &Host, f: Item, take: bool) -> Option<Item> {
    if host.run(f, f).is_err() && take { host.take_wrapper().open() } else { None }
}

fn runs_after_those(host: &Host, f: Item) -> Result<Item, Fault> {
    settles(host, f, &mut None, &mut false);
    keeps_or_takes(host, f, true);
    host.run(f, f)
}

struct Held(Option<Fault>);

fn takes_last(host: &Host, n: u8) -> Option<Item> {
    if n == 0 { host.take_wrapper().open() } else { takes_last(host, n - 1) }
}

fn handled_later(host: &Host, f: Item, report: fn(&Host)) -> Result<Item, Fault> {
    let (mut held, mut failures) = (Held(None), 0);
    held.0 = host.run(f, f).err();
    held.0.map_or(Ok(()), Err)?;
    if host.run(f, f).is_err() {
        failures += 1;
    }
    if failures > 0 || host.run(f, f).map_or(-1, |_| 1) < 0 {
        takes_last(host, 2);
    }
    if host.run(f, f).is_err() {
        report(host);
    }
    host.run(f, f)
}

fn asks_why(host: &Host, f: Item) -> Result<bool, Fault> {
    match host.run(f, f) {
        Err(fault) if host.is_stopping() => Err(fault),
        Err(_) => {
            host.clear_fault();
            Ok(false)
        }
        Ok(_) => Ok(true),
    }
}

#[unsafe(no_mangle)]
extern "C" fn reports_zero(host: &Host, bits: usize) -> usize {
    Item(bits).text(host).map_or(0, |it| it.0)
}

#[unsafe(no_mangle)]
extern "C" fn reports_minus_one(bits: usize) -> i32 {
    Item(bits).text(&Host(0)).map_or(-1, |_| 1)
}

fn raises_and_says_so(host: &Host, f: Item) -> Result<Item, Fault> {
    Err(host.raise(f))
}

fn main() {}
