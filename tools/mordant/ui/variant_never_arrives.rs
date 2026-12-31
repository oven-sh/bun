// edition:2024
#![allow(mordant_state, mordant_naming, mordant_duplication, mordant_errors, mordant_enums)]

enum Low {
    Empty,
    Broken,
}

enum High {
    Empty,
    Low(Low),
}

impl From<Low> for High {
    fn from(it: Low) -> High {
        High::Low(it)
    }
}

fn low(n: u32) -> Result<u32, Low> {
    if n == 0 { Err(Low::Empty) } else { Err(Low::Broken) }
}

fn wraps(n: u32) -> Result<u32, High> {
    Ok(low(n)? + 1)
}

fn makes(n: u32) -> Result<u32, High> {
    if n == 1 { Err(High::Empty) } else { wraps(n) }
}

fn maps(n: u32) -> Result<u32, High> {
    wraps(n)?;
    low(n).map_err(|_| High::Empty)
}

fn changes(n: u32) -> Result<u32, High> {
    let mut error = High::Low(Low::Empty);
    if n > 1 {
        error = High::Empty;
    }
    Err(error)
}

fn recurses(n: u32) -> Result<u32, High> {
    if n > 9 { wraps(n) } else { recurses(makes(n)?) }
}

fn makes_in_tests(n: u32) -> Result<u32, High> {
    #[cfg(test)]
    return makes(n);
    wraps(n)
}

fn handles(n: u32) -> u32 {
    let flagged = match wraps(n) {
        Ok(it) => it,
        Err(High::Empty) => 0,
        Err(_) => 1,
    };
    let mut count = flagged;
    count += u32::from(matches!(makes(n), Err(High::Empty)));
    count += u32::from(matches!(makes_in_tests(n), Err(High::Empty)));
    count += u32::from(matches!(maps(n), Err(High::Empty)));
    count += u32::from(matches!(changes(n), Err(High::Empty)));
    count += u32::from(matches!(recurses(n), Err(High::Empty)));
    count
}

fn main() {}
