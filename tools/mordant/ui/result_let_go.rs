// edition:2024
#![allow(dead_code, unused_must_use, dropping_copy_types, mordant_state, mordant_checks, mordant_enums)]
#![allow(mordant_duplication, mordant_unused, mordant_naming, error_never_returned)]

use std::sync::OnceLock;

struct LetGoError;
struct LetGoQuietly;
struct Guard;

impl Drop for Guard {
    fn drop(&mut self) {}
}

fn check(n: u8) -> Result<u8, LetGoError> {
    if n == 0 { Err(LetGoError) } else { Ok(n) }
}

fn commit_file(n: u8) -> Result<(), LetGoError> {
    if n == 1 { Err(LetGoError) } else { Ok(()) }
}

fn parse_pattern(n: u8) -> Result<u8, LetGoError> {
    if n == 2 { Err(LetGoError) } else { Ok(n) }
}

fn underscore() {
    let _ = check(0);
    _ = check(1);
}

fn dropped() {
    drop(check(2));
}

fn named_and_never_read() {
    let _result = check(3);
}

fn behind_map() {
    let _ = check(4).map(u32::from);
}

fn behind_a_blind_map_err() {
    let _ = check(4).map_err(|_| LetGoError);
}

fn could_pass_it_on() -> Result<(), LetGoError> {
    let _ = check(5);
    check(6).map(drop)
}

fn write_is_taken_as_made() {
    let _ = commit_file(0);
}

fn store(n: u8) -> Result<(), LetGoError> {
    check(n)?;
    commit_file(n)
}

fn through_a_wrapper() {
    let _ = store(0);
}

trait Sink {
    fn finish(&self) -> Result<(), LetGoError> {
        Ok(())
    }
}

impl Sink for Guard {
    fn finish(&self) -> Result<(), LetGoError> {
        Err(LetGoError)
    }
}

fn an_impl_can_fail(sink: &dyn Sink) {
    let _ = sink.finish();
}

struct Finish;

impl Drop for Finish {
    fn drop(&mut self) {
        let _ = commit_file(1);
    }
}

fn bad_input_is_no_input(n: u8) -> Option<u8> {
    parse_pattern(n).ok()
}

fn exits_afterwards(n: u8) -> Result<(), LetGoError> {
    let _ = check(n);
    commit_file(n)?;
    std::process::exit(0)
}

// Quiet from here on.

fn say(n: u8) -> Result<(), LetGoError> {
    if n == 3 { Err(LetGoError) } else { Ok(()) }
}

fn other_error(n: u8) -> Result<(), LetGoQuietly> {
    if n == 4 { Err(LetGoQuietly) } else { Ok(()) }
}

fn never_fails() -> Result<(), LetGoError> {
    Ok(())
}

fn lock(n: u8) -> Result<Guard, LetGoError> {
    if n == 5 { Err(LetGoError) } else { Ok(Guard) }
}

fn best_effort() {
    let _ = say(0);
}

fn not_listed(cell: &OnceLock<u8>) {
    let _ = other_error(0);
    let _ = cell.set(1);
}

fn only_ok() {
    let _ = never_fails();
}

fn guard_stays() {
    let _held = lock(0);
}

fn report(_: &LetGoError) {}

fn looked_at(n: u8) -> bool {
    let _ = check(n).inspect_err(|error| report(error));
    let _ = check(n).map_err(|error| {
        report(&error);
        error
    });
    let _ = check(n).or_else(|error| {
        report(&error);
        check(0)
    });
    check(n).is_ok()
}

fn fails_already(n: u8) -> Result<u8, LetGoError> {
    match check(n) {
        Ok(it) => Ok(it),
        Err(error) => {
            let _ = commit_file(n);
            Err(error)
        }
    }
}

struct Closes;

impl Drop for Closes {
    fn drop(&mut self) {
        let _ = check(7);
    }
}

fn other_ok(n: u8) -> Option<u8> {
    check(n).ok()
}

fn with_a_reason() {
    #[allow(result_let_go, reason = "the next run checks again")]
    let _ = check(8);
    #[allow(failed_write_let_go, reason = "a cache, which the next run writes")]
    let _ = commit_file(2);
}

fn main() {}
