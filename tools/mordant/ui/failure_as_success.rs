// edition:2024
#![allow(dead_code, mordant_state, mordant_checks, mordant_enums, mordant_duplication)]

use std::sync::OnceLock;

#[derive(Clone, Copy)]
enum Code {
    Success,
    Busy,
    Unknown,
}

struct Failure(Code);

impl Failure {
    fn new(code: Code) -> Failure {
        Failure(code)
    }
}

fn make(n: u8) -> Result<Option<u8>, Failure> {
    if n == 0 { Err(Failure(Code::Busy)) } else { Ok(n.checked_sub(2)) }
}

fn last() -> Result<(), Code> {
    Err(Code::Busy)
}

fn skipped(all: &[u8]) -> Result<u8, Failure> {
    let mut sum = 0;
    for &n in all {
        sum ^= match make(n) {
            Ok(Some(it)) => it,
            Ok(None) | Err(_) => continue,
        };
    }
    Ok(sum)
}

enum Wrote {
    Done,
    Later,
    Err(Failure),
}

struct Pipe(Option<Failure>, u8);

impl Pipe {
    fn write(&self) -> Wrote {
        match self.1 {
            0 => Wrote::Done,
            1 => Wrote::Later,
            _ => Wrote::Err(Failure(Code::Busy)),
        }
    }

    fn is_open(&self) -> bool {
        self.1 < 9
    }

    fn poll(&mut self) {
        match self.write() {
            Wrote::Later if self.is_open() => self.1 = 1,
            Wrote::Later | Wrote::Err(_) => self.1 = 2,
            Wrote::Done => self.1 = 0,
        }
    }

    fn end(&mut self) {
        if let Wrote::Err(failure) = self.write() {
            self.0 = Some(failure);
        }
    }
}

fn code_of(raw: u8) -> Option<Code> {
    (raw == 1).then_some(Code::Busy)
}

fn unknown_code(raw: u8) -> Code {
    code_of(raw).unwrap_or(Code::Success)
}

fn error_without_code() -> Failure {
    Failure::new(Code::Success)
}

fn cached() -> bool {
    static FILE: OnceLock<std::io::Result<Vec<u8>>> = OnceLock::new();
    FILE.get_or_init(|| std::fs::read("data")).is_ok()
}

// Quiet from here on.

impl Pipe {
    fn close(&mut self) {
        self.1 = 9;
    }

    fn gives_up(&mut self) {
        match self.write() {
            Wrote::Done | Wrote::Err(_) => self.close(),
            Wrote::Later => {}
        }
    }
}

fn fails_either_way(n: u8) -> Result<u8, Failure> {
    match make(n) {
        Ok(Some(it)) => Ok(it),
        Ok(None) | Err(_) => Err(Failure(Code::Unknown)),
    }
}

fn read_afterwards(n: u8) -> Result<u8, Failure> {
    let made = make(n);
    match made {
        Ok(Some(it)) => return Ok(it),
        Ok(None) | Err(_) => {}
    }
    if let Err(failure) = made {
        return Err(failure);
    }
    Ok(0)
}

fn unless(expected: Code, got: Code) -> Failure {
    Failure(if expected as u8 == got as u8 { Code::Unknown } else { got })
}

fn only_compared(got: Code) -> Failure {
    unless(Code::Success, got)
}

fn no_error_is_success() -> Code {
    last().err().unwrap_or(Code::Success)
}

fn same_every_time() -> bool {
    static NUMBER: OnceLock<Result<u8, std::num::ParseIntError>> = OnceLock::new();
    NUMBER.get_or_init(|| "7".parse()).is_ok()
}

fn main() {}
