// edition:2024
// An `Option<bool>` whose three values are three cases.
#![allow(field_valid_only_when)]

// Flagged: one match tells all three apart.
fn connection(header: &str) -> Option<bool> {
    match header {
        "close" => Some(false),
        "keep" => Some(true),
        _ => None,
    }
}

struct Run {
    // Flagged: two tests in two places do.
    saved: Option<bool>,
    // Fine: a setting with a default.
    color: Option<bool>,
    // Fine: a cache.
    slow_answer: Option<bool>,
    // Fine: `None` and `Some(false)` are the same to every reader.
    loud: Option<bool>,
    // Fine: a copy of a `bool`.
    forced: Option<bool>,
}

impl Run {
    fn answer(&mut self, input: usize) -> u8 {
        if self.slow_answer.is_none() {
            self.slow_answer = Some(input > 3);
        }
        if self.slow_answer == Some(false) { 0 } else { 1 }
    }

    fn force(&mut self, on: bool) {
        self.forced = Some(on);
    }
}

// Fine: `None` says that the answer is not known.
fn is_even(text: &str) -> Option<bool> {
    Some(text.parse::<u8>().ok()? % 2 == 0)
}

// Flagged: missing, a file or a directory.
fn is_directory(path: &str) -> Option<bool> {
    Some(std::fs::metadata(path).ok()?.is_dir())
}

fn main() {
    let count = std::env::args().count();
    match connection("close") {
        Some(true) => println!("keep"),
        Some(false) => println!("close"),
        None => {}
    }
    let mut run = Run {
        saved: (count > 1).then(|| count > 2),
        color: (count > 3).then(|| count > 4),
        slow_answer: None,
        loud: (count > 5).then(|| count > 6),
        forced: None,
    };
    run.force(count > 7);
    let _ = (run.saved == Some(true), run.saved != Some(false));
    let _ = (run.color.is_some(), run.color == Some(true), run.color.unwrap_or(true));
    let _ = (run.answer(count), matches!(run.loud, Some(true)), run.loud == Some(true));
    let _ = (run.forced == Some(true), run.forced == Some(false));
    let _ = (is_even("1") == Some(true), is_even("2") == Some(false));
    let _ = (is_directory("a").is_some(), is_directory("b") == Some(true));
}
