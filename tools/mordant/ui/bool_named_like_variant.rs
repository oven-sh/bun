// edition:2024
// A `bool` named after a variant of an enum that the file uses.
#![allow(bool_cluster)]

#[derive(Clone, Copy)]
enum Fuel {
    Petrol,
    Diesel,
}

fn price(fuel: Fuel) -> u32 {
    match fuel {
        Fuel::Petrol => 3,
        Fuel::Diesel => 4,
    }
}

struct Pump {
    // Flagged, and so is the parameter that it gets its value from.
    is_diesel: bool,
}

fn pump(is_diesel: bool) -> Pump {
    Pump { is_diesel }
}

// Flagged: the name of the variant, then the name of the enum.
fn label(is_petrol_fuel: bool) -> bool {
    is_petrol_fuel
}

// Fine: the name describes the pump, it does not say what the pump is.
fn sells(has_petrol: bool) -> bool {
    has_petrol
}

// Fine: each has a `bool`, so a station can be both.
struct Station {
    is_petrol: bool,
    is_diesel: bool,
}

#[derive(Clone, Copy)]
enum Wash {
    Wax,
    Plain,
}

// Fine: the other variant only says "not".
fn book(is_wax: bool, _: Wash) -> bool {
    is_wax
}

#[derive(Clone, Copy)]
enum Turn {
    Middle,
    Last,
}

// Fine: anything can be the last.
fn separator(is_last: bool, _: Turn) -> bool {
    is_last
}

#[derive(Clone, Copy)]
enum Move {
    Left,
    Back,
}

// Not `Back`: the branch names the other case.
fn side(is_left: bool, _: Move) -> &'static str {
    if is_left { "left" } else { "right" }
}

struct Walk {
    // Fine: it changes.
    is_back: bool,
}

fn main() {
    let mut walk = Walk { is_back: false };
    walk.is_back = side(walk.is_back, Move::Left) == side(walk.is_back, Move::Back);
    let many = std::env::args().count() > 1;
    let _ = price(Fuel::Petrol) + price(Fuel::Diesel);
    let _ = pump(many).is_diesel && sells(many) && label(many);
    let station = Station { is_petrol: many, is_diesel: many };
    let _ = station.is_petrol && station.is_diesel;
    let _ = book(many, Wash::Wax) && book(many, Wash::Plain);
    let _ = separator(many, Turn::Middle) && separator(many, Turn::Last);
}
