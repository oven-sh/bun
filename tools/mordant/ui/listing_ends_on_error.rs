// edition:2024
#![allow(dead_code, mordant_state, mordant_checks, mordant_enums, mordant_duplication, mordant_naming)]
include!("auxiliary/disk.in");

use disk::{Fault, Listing};

fn names(mut listing: Listing) -> Vec<u8> {
    let mut all = Vec::new();
    while let Ok(Some(name)) = listing.advance() {
        all.push(name);
    }
    all
}

fn of_an_iterator(mut listing: Listing) -> Vec<u8> {
    let mut all = Vec::new();
    while let Some(Ok(name)) = listing.next() {
        all.push(name);
    }
    all
}

fn in_another_loop(folders: &[u8]) -> u32 {
    let mut count = 0;
    for &folder in folders {
        let mut listing = Listing(folder);
        while let Ok(Some(name)) = listing.advance() {
            count += u32::from(name);
        }
    }
    count
}

fn by_arms(mut listing: Listing) -> u32 {
    let mut count = 0;
    loop {
        match listing.advance() {
            Ok(Some(name)) => count += u32::from(name),
            Ok(None) => break,
            Err(_) => break,
        }
    }
    count
}

// Fine: the error is passed on.
fn passed_on(mut listing: Listing) -> Result<u32, Fault> {
    let mut count = 0;
    while let Some(name) = listing.advance()? {
        count += u32::from(name);
    }
    Ok(count)
}

// Fine: the caller can tell the two ends apart.
fn all_or_nothing(mut listing: Listing) -> Option<u32> {
    let mut count = 0;
    loop {
        match listing.advance() {
            Ok(Some(name)) => count += u32::from(name),
            Ok(None) => return Some(count),
            Err(_) => return None,
        }
    }
}

// Fine: it says so.
fn reported(mut listing: Listing) -> u32 {
    let mut count = 0;
    loop {
        match listing.advance() {
            Ok(Some(name)) => count += u32::from(name),
            Ok(None) => break,
            Err(_) => {
                warn("the listing is not whole");
                break;
            }
        }
    }
    count
}

// Fine: both ends are failures.
fn searched(mut listing: Listing, wanted: u8) -> Result<u8, Fault> {
    loop {
        let Ok(Some(name)) = listing.advance() else {
            return Err(Fault::Missing);
        };
        if name == wanted {
            return Ok(name);
        }
    }
}

// Fine: there is no loop.
fn first(mut listing: Listing) -> u8 {
    if let Ok(Some(name)) = listing.advance() { name } else { 0 }
}

#[allow(listing_ends_on_error, reason = "the count is a hint")]
fn about(mut listing: Listing) -> u32 {
    let mut count = 0;
    while let Ok(Some(name)) = listing.advance() {
        count += u32::from(name);
    }
    count
}

fn main() {}
