// edition:2024
#![allow(dead_code, mordant_state, mordant_checks)]
include!("auxiliary/host.in");

use std::fmt::{self, Display, Write as _};

struct Full;

fn renamed(host: &Host, item: Item) -> Result<Item, Full> {
    item.text(host).map_err(|_| Full)
}

fn panics_above(host: &Host, item: Item) -> Item {
    renamed(host, item).unwrap_or_else(|_| panic!("full"))
}

struct Shown<'a>(&'a Host, Item);

impl Display for Shown<'_> {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let text = self.1.text(self.0).map_err(|_| fmt::Error)?;
        write!(f, "{}", text.0)
    }
}

fn written(shown: &Shown<'_>, out: &mut Vec<u8>) {
    let _ = std::io::Write::write_fmt(out, format_args!("{shown}"));
}

// Quiet from here on.

fn plain(host: &Host, item: Item) -> Option<Item> {
    if item.is_plain() { Some(item.text(host).expect("a text")) } else { None }
}

fn only_memory(host: &Host) -> Item {
    host.alloc().expect("memory")
}

fn by_kind(host: &Host, item: Item) -> Result<Item, Fault> {
    match item.text(host) {
        Err(Fault::NoMemory) => panic!("no memory"),
        other => other,
    }
}

struct Careful<'a>(Shown<'a>);

impl Display for Careful<'_> {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        self.0.fmt(f).or_else(|_| write!(f, "{}", self.0.0.take_wrapper().is_plain()))
    }
}

fn never_fails(careful: &Careful<'_>) -> String {
    careful.to_string()
}

fn looked_at(shown: &Shown<'_>, n: u8) -> Option<String> {
    let mut out = String::new();
    write!(out, "{shown}").ok()?;
    Some(format!("{out}{n}"))
}

fn main() {}
