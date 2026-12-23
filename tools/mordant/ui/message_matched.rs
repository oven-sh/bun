#![allow(dead_code, stringly_error, stringly_state, unread_error_variant)]

use std::fmt;

enum Error {
    NotFound,
    Busy,
}

impl Error {
    fn name(&self) -> &'static str {
        match self {
            Error::NotFound => "NotFound",
            Error::Busy => "Busy",
        }
    }
}

impl fmt::Display for Error {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.name())
    }
}

fn name_is_flagged(error: &Error) -> bool {
    error.name() == "NotFound"
}

fn each_arm_is_flagged(error: &Error) -> u32 {
    match error.name() {
        "NotFound" => 2,
        "Busy" => 16,
        _ => 0,
    }
}

fn display_is_flagged(error: &Error) -> bool {
    error.to_string().contains("Found")
}

fn bytes_are_flagged(error: &Error) -> bool {
    matches!(error.name().as_bytes(), b"Busy")
}

fn any_error_is_flagged(error: &dyn std::error::Error) -> bool {
    error.to_string().contains("Found")
}

fn err_is_flagged(result: Result<u32, String>) -> bool {
    matches!(&result, Err(it) if it.contains("Found")) || result.is_err_and(|it| it == "Busy")
}

fn show(text: &str, level: &str) -> bool {
    println!("{level}: {text}");
    true
}

fn showing_is_fine(error: &Error) -> bool {
    show(error.name(), "error")
}

fn variant_is_fine(error: &Error) -> bool {
    matches!(error, Error::Busy)
}

struct Failure {
    message: String,
    path: String,
}

fn fail(path: String) -> Failure {
    Failure { message: format!("cannot open {path}"), path }
}

fn is_about_opening(message: &str) -> bool {
    message.starts_with("cannot open")
}

fn is_json(text: &str) -> bool {
    text.ends_with(".json")
}

fn message_is_flagged(failure: &Failure) -> Option<&str> {
    let rest = failure.message.strip_prefix("cannot open ");
    rest.filter(|_| is_about_opening(&failure.message))
}

fn data_is_fine(failure: &Failure) -> bool {
    failure.path == "index" || is_json(&failure.path) || is_json(&failure.message)
}

fn picked_words_are_flagged(failure: &Failure, is_long: bool) -> bool {
    let start = if is_long { "cannot open" } else { "cannot" };
    failure.message.starts_with(start)
}

fn is_hopeless(error: &str) -> bool {
    error.starts_with("cannot")
}

fn one_caller_is_enough(failure: &Failure, line: &str) -> bool {
    is_hopeless(&failure.message) || is_hopeless(line)
}

struct Logged {
    text: String,
}

fn log(path: &str) -> Logged {
    Logged { text: format!("cannot open {path}") }
}

fn logged_is_flagged(logged: Option<&Logged>) -> Result<bool, Error> {
    let text = logged.map(|it| &it.text).ok_or(Error::Busy)?;
    Ok(text.starts_with("cannot"))
}

fn starts(text: &str, start: &str, ignores_case: bool) -> bool {
    text.starts_with(start) || ignores_case
}

fn more_arguments_are_flagged(failure: &Failure) -> bool {
    starts(&failure.message, "cannot", true)
}

fn another_field_is_fine<'a>(failure: &Failure, mut wanted: (&'a str, &'a str)) -> bool {
    wanted.0 = "cannot";
    failure.message.starts_with(wanted.1)
}

fn main() {}
