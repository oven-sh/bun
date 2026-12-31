// edition:2024
#![allow(dead_code, mordant_state, mordant_checks, mordant_enums, mordant_duplication, mordant_naming, unread_error_variant)]
include!("auxiliary/disk.in");

use disk::Fault;

fn settings(name: &str) -> Option<u8> {
    let Ok(text) = disk::read(name) else {
        return None;
    };
    text.first().copied()
}

fn total(names: &[&str]) -> usize {
    let mut sum = 0;
    for name in names {
        let Ok(text) = disk::read(name) else { continue };
        sum += text.len();
    }
    sum
}

fn merged(name: &str, into: &mut Vec<u8>) -> Result<(), Fault> {
    if let Ok(text) = disk::read(name) {
        into.extend(text);
    }
    disk::lock(name).map(drop)
}

fn or_empty(name: &str) -> Vec<u8> {
    match disk::read(name) {
        Ok(text) => text,
        Err(_) => Vec::new(),
    }
}

fn is_large(name: &str) -> bool {
    let Ok(size) = disk::open(name).map(|it| it.0) else {
        return false;
    };
    size > 9
}

// Fine: only one cause means that it is not there.
fn told_apart(name: &str) -> Result<Option<u8>, Fault> {
    match disk::read(name) {
        Ok(text) => Ok(text.first().copied()),
        Err(Fault::Missing) => Ok(None),
        Err(other) => Err(other),
    }
}

// Fine: a guard reads the error.
fn guarded(name: &str) -> Result<usize, Fault> {
    match disk::read(name) {
        Ok(text) => Ok(text.len()),
        Err(it) if it == Fault::Missing => Ok(0),
        Err(it) => Err(it),
    }
}

// Fine: the caller hears of a failure.
fn fails(name: &str) -> Result<usize, Fault> {
    let Ok(text) = disk::read(name) else {
        return Err(Fault::Broken);
    };
    Ok(text.len())
}

// Fine: it says so.
fn reported(name: &str) -> Option<usize> {
    let Ok(text) = disk::read(name) else {
        warn("cannot read it");
        return None;
    };
    Some(text.len())
}

// Fine: it is written down.
fn counted(name: &str, misses: &mut u32) -> usize {
    match disk::read(name) {
        Ok(text) => text.len(),
        Err(_) => {
            *misses += 1;
            0
        }
    }
}

// Fine: it stops.
fn stops(name: &str) -> usize {
    let Ok(text) = disk::read(name) else { panic!("no text") };
    text.len()
}

// Fine: the configuration leaves these out.
fn not_named(name: &str) -> Option<usize> {
    let Ok(target) = disk::read_link(name) else { return None };
    let Ok(file) = disk::lock(name) else { return None };
    Some(target.len() + usize::from(file.0))
}

#[allow(error_taken_as_absent, reason = "a cache that cannot be read is filled again")]
fn cached(name: &str) -> Option<usize> {
    let Ok(text) = disk::read(name) else { return None };
    Some(text.len())
}

fn main() {}
