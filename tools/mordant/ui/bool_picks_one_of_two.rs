// edition:2024
// A `bool` whose `false` is the other of two named things.
#![allow(bool_cluster)]

struct Counts {
    read_count: u32,
    write_count: u32,
    apples: u32,
    pears: u32,
}

enum Shape {
    Circle,
    Square,
    Line,
}

impl Counts {
    // Flagged: it picks between two fields that are opposites.
    fn note(&mut self, is_write: bool) {
        if is_write {
            self.write_count += 1;
        } else {
            self.read_count += 1;
        }
    }

    // Flagged: one field has its name, the other has a name of its own.
    fn stock(&self, is_apple: bool) -> u32 {
        if is_apple { self.apples } else { self.pears }
    }
}

// Flagged: the caller that passes `false` names the other case.
fn pad(text: &str, is_left: bool) -> usize {
    text.len() + usize::from(is_left)
}

fn pad_left(text: &str) -> usize {
    pad(text, true)
}

fn pad_right(text: &str) -> usize {
    pad(text, false)
}

// Flagged for its name, and the message says so.
fn greet(is_server: bool) {
    if is_server { println!("hello") } else { eprintln!("hi") }
}

// Flagged: a pair from `opposite-names`.
fn steer(is_port: bool) -> &'static str {
    if is_port { "port" } else { "starboard" }
}

// Fine: the configuration has this word in parentheses.
fn dock(is_starboard: bool) {
    if is_starboard { println!("a") }
}

// Flagged: a part of a condition is still one of two.
fn gate(is_request: bool, n: usize) -> bool {
    is_request && n > 1
}

// Flagged: a const parameter can be turned into the enum.
fn dial(is_client: bool) {
    if is_client { println!("a") }
}

fn wire<const CLIENT: bool>() {
    dial(CLIENT)
}

fn is_upper(n: usize) -> bool {
    n > 2
}

// Flagged: other code picks with the result of the same function.
fn moor(is_upper: bool) -> bool {
    is_upper
}

fn deck(n: usize) -> &'static str {
    if is_upper(n) { "upper" } else { "lower" }
}

// Flagged: it picks between opposites, whatever its name.
fn scheme(is_safe: bool) -> &'static str {
    if is_safe { "high" } else { "low" }
}

// Fine: any word turns up in a sentence.
fn advice(is_start: bool) -> &'static str {
    if is_start { "never start what nobody else would ever finish" } else { "no good story comes near its end so soon" }
}

// Fine: this is where the `bool` becomes an enum.
fn outline(_size: u8, is_circle: bool) -> Shape {
    if is_circle { Shape::Circle } else { Shape::Square }
}

// Flagged: callers give the item of the tuple its name.
fn accessor(name: &str) -> (usize, bool) {
    (name.len(), name.starts_with("get"))
}

// Flagged: two of three variants.
fn shape(_size: u8, is_circle: bool) -> Shape {
    if is_circle { Shape::Circle } else { Shape::Square }
}

struct Brew {
    // Flagged: the two functions that build it differ in one word.
    is_tea: bool,
    // Fine: it changes.
    is_hot: bool,
}

fn make_tea() -> Brew {
    Brew { is_tea: true, is_hot: true }
}

fn make_coffee() -> Brew {
    Brew { is_tea: false, is_hot: true }
}

// Flagged: the callers differ in one word.
fn pour(is_milk: bool, is_full: bool) -> bool {
    is_milk || is_full
}

fn pour_milk(full: bool) -> bool {
    pour(true, full)
}

fn pour_cream(full: bool) -> bool {
    pour(false, full)
}

// Fine: one text is the other with something added.
fn keyword(is_const: bool) -> &'static str {
    if is_const { "const fn" } else { "fn" }
}

// Fine: another test leads to the same arm.
fn bound(a: u8, b: u8, is_capped: bool) -> &'static str {
    if a > b || is_capped { "max" } else { "min" }
}

// Fine: it only skips.
fn finish(is_end: bool) {
    if is_end {
        println!();
    }
}

// Fine: a bare verb asks for something.
fn store(compress: bool) -> u8 {
    if compress { 1 } else { 7 }
}

// Fine: both can be set.
struct Access {
    is_reader: bool,
    is_writer: bool,
}

fn set_bit(bits: &mut Vec<u8>) {
    bits.push(1);
}

fn unset_bit(bits: &mut Vec<u8>) {
    bits.clear();
}

// Fine: a setter.
fn toggle(bits: &mut Vec<u8>, value: bool) {
    if value { set_bit(bits) } else { unset_bit(bits) }
}

fn main() {
    let many = std::env::args().count() > 1;
    let mut counts = Counts { read_count: 0, write_count: 0, apples: 1, pears: 2 };
    counts.note(many);
    let _ = counts.stock(many) + counts.read_count + counts.write_count;
    let _ = pad_left("a") + pad_right("b");
    greet(many);
    let _ = (steer(many), moor(is_upper(1)), deck(1), scheme(many), advice(many));
    let _ = (outline(1, many), dock(many), gate(many, 1), wire::<true>());
    let (len, is_getter) = accessor("get");
    println!("{len} {}", if is_getter { "getter" } else { "setter" });
    let _ = [shape(1, true), shape(1, false), Shape::Line];
    let mut brew = if many { make_tea() } else { make_coffee() };
    brew.is_hot = false;
    if brew.is_tea {
        println!("{}", brew.is_hot);
    }
    let _ = pour_milk(many) && pour_cream(many);
    let _ = (keyword(many), bound(1, 2, many));
    finish(many);
    let _ = store(many);
    let access = Access { is_reader: many, is_writer: many };
    let _ = access.is_reader && access.is_writer;
    toggle(&mut Vec::new(), many);
    let _ = (label(many), side(many));
}

// Flagged: an `Option` is not what the flag is converted to.
fn label(is_server: bool) -> Option<&'static str> {
    if is_server { Some("server") } else { Some("client") }
}

// Flagged: the pick is in a function whose signature is given.
fn side(is_port: bool) -> usize {
    draw(is_port)
}

#[unsafe(no_mangle)]
extern "C" fn draw(is_port: bool) -> usize {
    (if is_port { "port" } else { "starboard" }).len()
}
