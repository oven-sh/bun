// edition:2024
// A `bool` that is a two-variant enum under another type.
#![allow(bool_cluster)]

#[derive(Clone, Copy, PartialEq)]
enum Indent {
    Tabs,
    Spaces,
}

impl Indent {
    fn is_tabs(self) -> bool {
        matches!(self, Indent::Tabs)
    }
}

struct Printer {
    // Flagged: every value is a test of `Indent`, here through a method.
    uses_tabs: bool,
    // Fine: a decision that follows from the enum, under a name of its own.
    aligns_comments: bool,
    // Fine: one of its values has nothing to do with the enum.
    spaces_after: bool,
}

// Flagged: negated, and copied from the field.
fn width(with_spaces: bool) -> usize {
    if with_spaces { 4 } else { 1 }
}

fn printer(indent: Indent, columns: usize) -> Printer {
    let mut printer = Printer {
        uses_tabs: indent.is_tabs(),
        aligns_comments: indent == Indent::Spaces,
        spaces_after: indent == Indent::Spaces,
    };
    printer.spaces_after = columns > 80;
    printer
}

enum Parity {
    Even,
    Odd,
}

struct Frame {
    // Flagged: all that it does is to become a `Parity` again.
    odd_parity: bool,
    // Fine: it has another use.
    even_bits: bool,
}

fn send(frame: &Frame) -> (u8, u8) {
    let first = if frame.odd_parity { Parity::Odd } else { Parity::Even };
    let second = if frame.even_bits { Parity::Even } else { Parity::Odd };
    if frame.even_bits {
        println!("even");
    }
    (first as u8, second as u8)
}

// Fine: this is where the conversion is made.
fn parity(odd: bool) -> Parity {
    if odd { Parity::Odd } else { Parity::Even }
}

#[derive(PartialEq)]
enum Level {
    Low,
    Middle,
    Top,
}

// Fine: the enum says more than the `bool` does.
fn alarm(middle_level: bool) {
    if middle_level {
        println!("middle");
    }
}

// Fine: the layout is shared with other code.
#[repr(C)]
struct Shared {
    tabs: bool,
}

// Fine: the signature is not this crate's to choose.
extern "C" fn callback(tabs: bool) -> usize {
    usize::from(tabs)
}

// Flagged: the callers that pass a literal can name the variant.
fn fill(with_tabs: bool) -> bool {
    with_tabs
}

// Flagged: a setter can take the enum.
fn tabs(tabs: bool) -> bool {
    tabs
}

fn main() {
    // Fine: a closure converts like a function.
    let parity_of = |odd: bool| if odd { Parity::Odd } else { Parity::Even };
    let _ = (parity_of(true), parity_of(false));
    let _ = [fill(Indent::Tabs.is_tabs()), fill(true), fill(false), tabs(Indent::Tabs.is_tabs())];
    let count = std::env::args().count();
    let indent = if count > 1 { Indent::Tabs } else { Indent::Spaces };
    let printer = printer(indent, count);
    let _ = width(!printer.uses_tabs);
    let _ = printer.aligns_comments && printer.spaces_after;
    let _ = send(&Frame { odd_parity: count > 2, even_bits: count > 3 });
    let _ = parity(count > 4);
    for level in [Level::Low, Level::Middle, Level::Top] {
        alarm(level == Level::Middle);
        let _ = matches!(level, Level::Low) || matches!(level, Level::Top);
    }
    let _ = Shared { tabs: indent.is_tabs() }.tabs;
    let _ = callback(indent.is_tabs());
}
