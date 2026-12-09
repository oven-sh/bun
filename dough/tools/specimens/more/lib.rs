//! Seat maps for a ferry.
#![allow(dead_code)]

use std::borrow::Cow;
use std::collections::{BTreeMap, HashSet};
use std::fmt::{self, Display, Write as _};
use std::{cell::RefCell, ops::*, rc::Rc, str::FromStr};

pub const ROWS: usize = 1 << 3;
static LETTERS: [char; 4] = ['A', 'B', '\'', '\u{2693}'];
const NUMS: (u8, i32, u64, f32, f64) = (b'x', -0x1F, 1_000u64, 2.5e-3, 1.);
const TEXT: [&str; 3] = ["tab\t\"é\" \
    joined", r"raw\n", r#"with "quotes""#];
type Result<T, E = Error> = std::result::Result<T, E>;

#[derive(Debug, Clone, PartialEq)]
#[non_exhaustive]
pub enum Error {
    Taken { row: u8, seat: char },
    Parse(String),
    Full,
}

impl Display for Error {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Taken { row, seat: s @ ('A' | 'B') } => write!(f, "{row}{s} is taken"),
            Error::Taken { .. } => f.write_str("taken"),
            Error::Parse(text) if text.is_empty() => write!(f, "empty"),
            Error::Parse(ref text) => write!(f, "bad seat {:?}", text),
            _ => write!(f, "{:>width$.2}|{{}}", 1.0_f64, width = 6),
        }
    }
}

impl std::error::Error for Error {}

/// A seat such as `3B`.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub struct Seat(pub u8, pub(crate) char);

impl FromStr for Seat {
    type Err = Error;
    fn from_str(s: &str) -> Result<Self> {
        let Some((at, letter)) = s.char_indices().last() else { return Err(Error::Parse(s.into())) };
        let row = s[..at].parse::<u8>().map_err(|_| Error::Parse(s.to_owned()))?;
        Ok(Seat(row, letter))
    }
}

impl Add<u8> for Seat {
    type Output = Seat;
    fn add(self, rows: u8) -> Seat { Seat(self.0.saturating_add(rows), self.1) }
}

pub trait Priced {
    const BASE: u32 = 1_100;
    fn cents(&self) -> u32;
    fn label(&self) -> Cow<'static, str> where Self: Sized { Cow::Borrowed("seat") }
}

impl Priced for Seat {
    fn cents(&self) -> u32 {
        match self.0 { 0 => 0, 1..=2 => Self::BASE * 2, n if n % 2 == 0 => Self::BASE, _ => Self::BASE - 100 }
    }
}

pub struct Deck<'a, T: Display + ?Sized, const N: usize> {
    name: &'a T,
    taken: BTreeMap<Seat, &'a str>,
    log: Rc<RefCell<Vec<String>>>,
    hooks: Vec<Box<dyn Fn(Seat) -> bool + 'a>>,
}

impl<'a, T, const N: usize> Deck<'a, T, N>
where
    T: Display + ?Sized,
{
    pub fn new(name: &'a T) -> Self {
        Deck { name, taken: BTreeMap::new(), log: Default::default(), hooks: vec![] }
    }

    pub fn free(&self) -> impl Iterator<Item = Seat> + '_ {
        (1..=N as u8)
            .flat_map(|row| LETTERS[..2].iter().map(move |&c| Seat(row, c)))
            .filter(|seat| !self.taken.contains_key(seat))
    }

    pub fn book(&mut self, who: &'a str, wish: Option<Seat>) -> Result<Seat> {
        let seat = match wish {
            Some(s @ Seat(row, seat)) if self.taken.contains_key(&s) => return Err(Error::Taken { row, seat }),
            Some(s) => s,
            None => self.free().find(|s| self.hooks.iter().all(|ok| ok(*s))).ok_or(Error::Full)?,
        };
        self.log.borrow_mut().push(format!("{}: {who} -> {seat:?}", self.name));
        self.taken.insert(seat, who);
        Ok(seat)
    }
}

#[macro_export]
macro_rules! seats {
    () => { Vec::<Seat>::new() };
    ($($row:literal => $letter:expr),+ $(,)?) => { vec![$($crate::Seat($row, $letter)),+] };
}

pub fn first_gap(rows: &[u8]) -> Option<u8> {
    let mut rest = rows;
    'scan: loop {
        match rest {
            [a, b, ..] if *b > a + 1 => break 'scan Some(a + 1),
            [_, tail @ ..] => rest = tail,
            [] => break None,
        }
    }
}

pub fn summary<I: IntoIterator>(items: I) -> String where I::Item: Priced {
    let (mut out, mut seen) = (String::new(), HashSet::new());
    let mut items = items.into_iter().peekable();
    while let Some(item) = items.next() {
        if seen.insert(item.cents()) { let _ = write!(out, "{}={:#06x} ", item.label(), item.cents()); }
    }
    out
}

#[repr(C)]
union Bits { f: f32, u: u32 }

/// # Safety
/// `p` must point to a live value.
#[inline]
pub unsafe extern "C" fn bits(p: *const f32) -> u32 { unsafe { Bits { f: *p }.u } }

pub async fn later(f: fn(u8) -> u8, r#type: u8) -> u8 { async { f(r#type) }.await }

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn books() -> Result<()> {
        let mut deck: Deck<str, 2> = Deck::new("sun");
        deck.hooks.push(Box::new(|s| s.1 != 'A'));
        assert_eq!(deck.book("gull", None)?, "1B".parse()?);
        assert_eq!(deck.book("tern", Some(Seat(0, 'B') + 1)).unwrap_err().to_string(), "1B is taken");
        assert_eq!(first_gap(&[1, 2, 5]), Some(3)); /* nested /* comment */ */
        assert_eq!(summary(seats![1 => 'A', 3 => 'B',]), "seat=0x0898 seat=0x03e8 ");
        assert!(seats![].is_empty() && unsafe { bits(&1.0) } >> 23 == 127);
        Ok(())
    }
}
