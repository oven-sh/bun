#![allow(number_as_enum)]
// A string only ever holding one of a closed set of literals, then compared against them.

// Flagged: every store of `kind` is one of two literals and readers compare it.
struct Task {
    kind: &'static str,
    id: u32,
}

fn download(id: u32) -> Task {
    Task { kind: "download", id }
}

fn extract(id: u32) -> Task {
    let mut t = Task { kind: "download", id };
    t.kind = "extract";
    t
}

fn run(t: &Task) -> u32 {
    if t.kind == "download" { t.id } else { 0 }
}

// Flagged: owned bytes built from literals, matched on with literal arms.
struct Phase {
    name: Vec<u8>,
}

fn phases() -> [Phase; 2] {
    [
        Phase {
            name: b"resolve".to_vec(),
        },
        Phase {
            name: b"link".to_vec(),
        },
    ]
}

fn is_link(p: &Phase) -> bool {
    match p.name.as_slice() {
        b"link" => true,
        _ => false,
    }
}

// Flagged: a `String` compared through a comparing method.
struct Mode {
    label: String,
}

fn modes(fast: bool) -> Mode {
    if fast {
        Mode {
            label: String::from("fast"),
        }
    } else {
        Mode {
            label: "slow".to_string(),
        }
    }
}

fn is_fast(m: &Mode) -> bool {
    m.label.eq_ignore_ascii_case("FAST")
}

// Flagged: bytes that a pattern takes apart.
pub struct Conn {
    scheme: &'static [u8],
    pub port: u16,
}

pub fn plain() -> Conn {
    Conn {
        scheme: b"ws",
        port: 80,
    }
}

pub fn secure() -> Conn {
    Conn {
        scheme: b"wss",
        port: 443,
    }
}

pub fn default_port(c: &Conn) -> bool {
    matches!(c.scheme, b"wss") == (c.port == 443)
}

// Flagged: a local assigned literals on every path and then only compared.
fn severity(major: bool, minor: bool) -> u8 {
    let mut color = "green";
    if major {
        color = "red";
    } else if minor {
        color = "yellow";
    }
    if color == "red" {
        2
    } else if color == "yellow" {
        1
    } else {
        0
    }
}

// Flagged: one store, but it chooses between two literals.
fn tier(n: u32) -> bool {
    let level = if n > 9 { "hi" } else { "lo" };
    matches!(level, "hi")
}

// Flagged: a derived `Clone` copies the field, which adds no new value.
#[derive(Clone)]
struct Stage {
    step: &'static str,
}

fn stages() -> [Stage; 3] {
    let first = Stage { step: "parse" };
    [first.clone(), Stage { step: "emit" }, first]
}

fn is_parse(s: &Stage) -> bool {
    s.step == "parse"
}

// Fine: the local is only formatted.
fn banner(wide: bool) -> String {
    let rule = if wide { "====" } else { "--" };
    format!("{rule} title {rule}")
}

// Fine: one store comes from a call, so the set is open.
fn from_env(f: fn() -> &'static str) -> bool {
    let mut mode = "auto";
    if f().is_empty() {
        mode = f();
    }
    mode == "auto"
}

// Fine: a `ref mut` binding of the local is a write the lint cannot read.
fn rebound(flip: bool, f: fn() -> &'static str) -> bool {
    let mut mode = "x";
    if flip {
        mode = "y";
    }
    {
        let ref mut r = mode;
        *r = f();
    }
    mode == "x"
}

// Fine: mutated in place through a method taking `&mut self`.
fn grown() -> bool {
    let mut s = String::from("a");
    s.push('b');
    s = "c".to_string();
    s == "ab"
}

// Flagged: the one caller passes a literal too.
struct Named {
    name: &'static str,
}

fn named(n: &'static str) -> [Named; 3] {
    [Named { name: "a" }, Named { name: "b" }, Named { name: n }]
}

fn is_a(n: &Named) -> bool {
    n.name == "a"
}

// Fine: only ever formatted, never compared.
struct Label {
    text: &'static str,
}

fn labels() -> [Label; 2] {
    [Label { text: "one" }, Label { text: "two" }]
}

fn show(l: &Label) -> String {
    format!("{}", l.text)
}

// Fine: a single literal is a constant, not a state.
struct Fixed {
    tag: &'static str,
}

fn fixed() -> [Fixed; 2] {
    [Fixed { tag: "x" }, Fixed { tag: "x" }]
}

fn is_x(f: &Fixed) -> bool {
    f.tag == "x"
}

// Fine: the field is mutated in place, so the literals are only seeds.
struct Buf {
    text: String,
}

fn bufs() -> [Buf; 2] {
    [
        Buf {
            text: "a".to_owned(),
        },
        Buf {
            text: "b".to_owned(),
        },
    ]
}

fn grow(b: &mut Buf) -> bool {
    b.text.push('!');
    b.text == "a!"
}

// Fine: part of the value is overwritten in place through an index.
struct Bytes {
    buf: Box<[u8]>,
}

fn bytes() -> [Bytes; 2] {
    [
        Bytes {
            buf: b"ab".to_vec().into_boxed_slice(),
        },
        Bytes {
            buf: b"cd".to_vec().into_boxed_slice(),
        },
    ]
}

fn poke(b: &mut Bytes) -> bool {
    b.buf[0] = b'z';
    &b.buf[..] == b"zb"
}

// Fine: destructured through `&mut`, so the binding is a `&mut` to the field.
struct Job {
    state: String,
    tries: u32,
}

fn jobs() -> [Job; 2] {
    [
        Job {
            state: "queued".into(),
            tries: 0,
        },
        Job {
            state: "done".into(),
            tries: 0,
        },
    ]
}

fn advance(js: &mut [Job], next: &str) -> bool {
    for Job { state, tries } in js.iter_mut() {
        *tries += 1;
        state.clear();
        state.push_str(next);
    }
    js[0].state == "done"
}

// Fine: an explicit `ref mut` in a match arm writes the field.
struct Step {
    kind: &'static str,
}

impl Step {
    fn set(&mut self, s: &'static str) {
        match *self {
            Step { ref mut kind } => *kind = s,
        }
    }
}

fn steps() -> [Step; 2] {
    [Step { kind: "download" }, Step { kind: "extract" }]
}

fn is_download(s: &Step) -> bool {
    s.kind == "download"
}

// Flagged: `..base` copies the field, which adds no new value.
struct Opts {
    level: &'static str,
    n: u32,
}

fn opts(base: &Opts) -> [Opts; 3] {
    [
        Opts { level: "hi", n: 0 },
        Opts { level: "lo", n: 1 },
        Opts { n: 2, ..*base },
    ]
}

fn is_hi(o: &Opts) -> bool {
    o.level == "hi" && o.n < 5
}

// Flagged: nothing outside a binary can store to it.
pub struct Public {
    pub state: &'static str,
}

pub fn publics() -> [Public; 2] {
    [Public { state: "on" }, Public { state: "off" }]
}

pub fn is_on(p: &Public) -> bool {
    p.state == "on"
}

// Fine: an explicit repr means the layout is fixed from outside.
#[repr(C)]
struct Wire {
    op: &'static str,
}

fn wires() -> [Wire; 2] {
    [Wire { op: "get" }, Wire { op: "set" }]
}

fn is_get(w: &Wire) -> bool {
    w.op == "get"
}

// Flagged: where the literals come in, not at each copy.
fn phase(n: u8) -> Option<&'static str> {
    match n {
        0 => None,
        1 => Some("defer"),
        _ => Some("source"),
    }
}
fn same(a: &[u8], b: &[u8]) -> bool {
    a.len() == b.len() && a.iter().zip(b).all(|it| it.0 == it.1)
}
fn is_deferred(name: Option<&str>) -> bool {
    name == Some("defer")
}
fn command(name: &[u8]) -> bool {
    same(name, b"check")
}

// Fine: the default and the literal are one value.
#[derive(Default)]
struct Blank {
    text: &'static str,
}
fn blank() -> bool {
    [Blank::default(), Blank { text: "" }].iter().any(|it| it.text == "x")
}

// Fine: one arm owns what it was given.
fn owned(given: Option<String>, is_test: bool) -> bool {
    let mode: std::borrow::Cow<'_, str> = match given {
        Some(it) => std::borrow::Cow::Owned(it),
        None if is_test => std::borrow::Cow::Borrowed("test"),
        None => std::borrow::Cow::Borrowed("development"),
    };
    &*mode == "test"
}

// Fine: one caller passes what is not a literal.
fn parse(name: &str) -> bool {
    name == "a"
}

fn main() {
    let arg = std::env::args().next().unwrap_or_default();
    let _ = is_deferred(phase(arg.len() as u8)) || command(b"check") || command(b"lint");
    let _ = blank() || owned(std::env::args().next(), true) || parse("a") || parse("b") || parse(&arg) || same(arg.as_bytes(), arg.as_bytes());
    let _ = run(&download(1)) + run(&extract(2));
    let _ = phases().iter().any(is_link);
    let _ = is_fast(&modes(true));
    let _ = severity(true, false) + tier(3) as u8;
    let _ = stages().iter().any(is_parse);
    let _ = banner(true);
    let _ = from_env(|| "x") || rebound(true, || "z") || grown();
    let _ = named("c").iter().any(is_a);
    let _ = labels().iter().map(show).count();
    let _ = fixed().iter().any(is_x);
    let _ = bufs().iter_mut().any(grow);
    let _ = bytes().iter_mut().any(poke);
    let _ = advance(&mut jobs(), "next");
    let mut all = steps();
    all[0].set("verify");
    let _ = all.iter().any(is_download);
    let base = Opts { level: "mid", n: 9 };
    let _ = opts(&base).iter().any(is_hi);
    let _ = publics().iter().any(is_on);
    let _ = wires().iter().any(is_get);
}

// Flagged: bytes do not make a pointer to a text.
struct Inner {
    tag: &'static str,
}
#[repr(C)]
struct Outer(Inner);
fn inner(is_first: bool) -> Inner {
    let tag = if is_first { "a" } else { "b" };
    Inner { tag }
}
fn tagged(tag: &'static str) -> Outer {
    Outer(Inner { tag })
}
fn is_first() -> bool {
    inner(true).tag == "a" || tagged("c").0.tag == "a"
}

// Fine: bytes make an array.
struct Magic([u8; 2]);
#[repr(C)]
struct Header(Magic);
fn has_magic(it: &Header) -> bool {
    [&Magic(*b"ab"), &Magic(*b"cd"), &it.0].iter().any(|it| &it.0 == b"ab")
}

// Fine: other code can store to it by its symbol.
struct Racy<T>(std::cell::UnsafeCell<T>);
unsafe impl<T> Sync for Racy<T> {}
impl<T: Copy> Racy<T> {
    const fn new(it: T) -> Self {
        Racy(std::cell::UnsafeCell::new(it))
    }
    fn get(&self) -> T {
        unsafe { *self.0.get() }
    }
    fn set(&self, it: T) {
        unsafe { *self.0.get() = it }
    }
}
#[no_mangle]
static SHARED: Racy<&str> = Racy::new("a");
// Flagged.
static OWN: Racy<&str> = Racy::new("a");
fn switched() -> bool {
    SHARED.set("b");
    OWN.set("b");
    SHARED.get() == "a" || OWN.get() == "a"
}

// Flagged: other code can only read the static.
#[no_mangle]
static FIXED: &str = "a";
fn from_fixed(is_fixed: bool) -> bool {
    let mode = if is_fixed { FIXED } else { "b" };
    mode == "a"
}

// Fine: gets what the other cell held.
fn swapped() -> bool {
    let any = std::cell::Cell::new(&*std::env::args().collect::<String>().leak());
    let few = std::cell::Cell::new("a");
    few.set("b");
    any.swap(&few);
    few.get() == "a"
}
