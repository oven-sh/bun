#![allow(dead_code, stringified_error, never_read, mordant_enums, unread_error_variant)]

use std::borrow::Cow;
use std::fmt;
use std::str::FromStr;

pub struct Rope(Vec<Vec<u8>>);

pub fn string_is_flagged(x: u32) -> Result<u32, String> {
    if x > 0 { Ok(x) } else { Err("zero".to_owned()) }
}

fn str_is_flagged(x: u32) -> Result<u32, &'static str> {
    x.checked_sub(1).ok_or("zero")
}

fn cow_is_flagged(x: u32) -> Result<u32, Cow<'static, str>> {
    x.checked_sub(2).ok_or(Cow::Borrowed("zero"))
}

fn bytes_are_flagged(x: u32) -> Option<Result<u32, Vec<u8>>> {
    Some(x.checked_sub(3).ok_or(b"zero".to_vec()))
}

fn listed_type_is_flagged(x: u32) -> Result<u32, Rope> {
    x.checked_sub(4).ok_or(Rope(Vec::new()))
}

fn callback_is_flagged(done: impl Fn(Result<u32, String>)) {
    done(Err("it broke".into()));
}

struct Job {
    result_is_flagged: Result<u32, String>,
}

pub trait Parser {
    fn declaration_is_flagged(&self, input: &str) -> Result<u32, String>;
}

impl Parser for Job {
    fn declaration_is_flagged(&self, input: &str) -> Result<u32, String> {
        input.parse().map_err(|_| input.to_owned())
    }
}

pub struct Numeric(u32);

impl FromStr for Numeric {
    type Err = String;

    fn from_str(s: &str) -> Result<Self, String> {
        s.parse().map(Numeric).map_err(|e| e.to_string())
    }
}

struct Newtype(Vec<u8>);

fn joined(parts: &[&[u8]]) -> Newtype {
    Newtype(parts.concat())
}

fn through_a_constructor(name: &[u8]) -> Result<(), Newtype> {
    Err(joined(&[b"Cannot find ", name]))
}

enum Load {
    PathIsFine(String),
    TooLarge { size: usize },
    WhatAnotherProgramSaidIsFine(Vec<u8>),
    Formatted(String),
    Written(String),
    Flattened(String),
    Nested(Detail),
}

struct Detail {
    text: &'static str,
}

impl fmt::Display for Load {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.message_is_fine())
    }
}

impl Load {
    fn message_is_fine(&self) -> &'static str {
        match self {
            Load::TooLarge { .. } => "the file is too large",
            _ => "the file could not be loaded",
        }
    }
}

fn load(path: &str, stderr: Vec<u8>, inner: Load) -> Result<(), Load> {
    let mut written = String::new();
    written.push_str("it is empty");
    Err(match path.len() {
        0 => Load::PathIsFine(format!("{path}.json")),
        1 => Load::TooLarge { size: 1 },
        2 => Load::WhatAnotherProgramSaidIsFine(stderr),
        3 => Load::Formatted(format!("cannot open {path}")),
        4 => Load::Written(written),
        5 => Load::Flattened(inner.to_string()),
        _ => Load::Nested(Detail { text: "it is a directory" }),
    })
}

struct Download {
    title_is_fine: &'static str,
    error: Option<&'static str>,
}

fn start() -> Download {
    Download { title_is_fine: "the first one", error: Some("no network") }
}

fn beside_a_code(x: u32) -> Result<u32, (u32, &'static str)> {
    x.checked_sub(5).ok_or((1, "too small"))?;
    Err((2, "too large"))
}

fn in_a_closure(x: u32) -> u32 {
    let step = || x.checked_sub(6).ok_or("too small");
    step().unwrap_or_else(|it| it.len() as u32)
}

fn validate_port(port: u32) -> Option<String> {
    (port > 65535).then(|| format!("port {port} is out of range"))
}

fn find_invalid_name_is_fine<'a>(names: &[&'a str]) -> Option<&'a str> {
    names.iter().copied().find(|it| it.is_empty())
}

struct OpenError {
    path_is_fine: String,
}

fn open(path: &str) -> Result<(), OpenError> {
    Err(OpenError { path_is_fine: path.to_owned() })
}

fn one_path_among_many_has_a_space(a: &str, b: &str, c: &str, d: &str) -> Result<(), OpenError> {
    open(a).or(open(b)).or(open(c)).or(open(d)).or(open("Program Files"))
}

enum Connect {
    Converted(String),
    Mapped(String),
    Caught(&'static str),
}

struct Retry {
    last: Option<Connect>,
}

impl From<String> for Connect {
    fn from(it: String) -> Self {
        Connect::Converted(it)
    }
}

fn connect(port: u32) -> Result<u32, Connect> {
    str_is_flagged(port).map_err(Connect::Caught)?;
    match validate_port(port).map(Connect::Mapped) {
        Some(it) => Err(it),
        None => Err(format!("port {port} is taken").into()),
    }
}

fn out_parameter(port: u32, error: &mut String) {
    *error = format!("port {port} is taken");
}

fn in_a_foreign_error(port: u32) -> std::io::Error {
    std::io::Error::other(format!("port {port} is taken"))
}

fn function_is_flagged(_: fn(u32) -> Result<u32, String>) {}

fn closure_is_flagged(stderr: Vec<u8>) -> Box<dyn Fn() -> Result<u32, Vec<u8>>> {
    Box::new(move || Err(stderr.clone()))
}

impl Job {
    fn main(&self) -> Result<u32, String> {
        Ok(0)
    }
}

trait Convert {
    type Err;
    fn implementation_is_flagged(&self) -> Result<u32, Self::Err>;
}

impl Convert for Job {
    type Err = String;
    fn implementation_is_flagged(&self) -> Result<u32, String> {
        Ok(0)
    }
}

enum Read {
    Stdin,
    Missing(String),
    SaidByGitIsFine(Vec<u8>),
}

impl Read {
    fn path(&self) -> &str {
        match self {
            Read::Missing(it) => it,
            _ => "stdin",
        }
    }
}

fn read(home: &str, run: &dyn Fn(&str) -> Vec<u8>) -> Result<OpenError, Read> {
    match home {
        "" => Ok(OpenError { path_is_fine: Read::Stdin.path().into() }),
        "/" => Err(Read::SaidByGitIsFine(run("git status"))),
        _ => Err(Read::Missing(format!("{home}/Library/Application Support"))),
    }
}

fn read_by_pointer(run: fn(&str) -> Vec<u8>) -> Read {
    Read::SaidByGitIsFine(run("git status"))
}

fn beside_a_cause(it: Result<u32, (String, std::io::Error)>) -> Result<u32, Read> {
    it.map_err(|(path, _)| Read::Missing(path))
}

fn describing_is_fine(_: &Read, reason: &mut String) {
    reason.push_str("cannot read the file");
}

fn ping() -> impl Copy {
    pong
}

fn pong() -> impl Copy {
    ping
}

struct PortedError {
    #[allow(stringly_error)]
    reason: &'static str,
}

const ALLOWED: PortedError = PortedError { reason: "as upstream has it" };

fn main() -> Result<(), String> {
    Ok(())
}
