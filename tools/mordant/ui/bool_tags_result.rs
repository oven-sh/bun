// edition:2024
// A `bool` without a name that says which kind of value it comes with.

// Flagged: the number means one thing or another, and callers have to ask which.
fn locate(text: &str) -> Option<(usize, bool)> {
    match text.find('#') {
        Some(at) => Some((at, true)),
        None => text.find('%').map(|at| (at, false)),
    }
}

// Fine: the length is of use whatever the `bool` says.
fn measure(text: &str) -> (usize, bool) {
    (text.len(), text.is_ascii())
}

// Fine: a caller ignores it.
fn split(text: &str) -> (usize, bool) {
    (text.len() / 2, text.len() % 2 == 1)
}

// Flagged: a second result.
fn write_now(bytes: &[u8], must_retry: &mut bool) -> usize {
    if bytes.len() > 8 {
        *must_retry = true;
    }
    bytes.len()
}

// Fine: it collects what several calls find.
fn check(byte: u8, failed: &mut bool) {
    if byte == 0 {
        *failed = true;
    }
}

// Fine: the function reads it too.
fn once(pending: &mut bool) {
    if *pending {
        *pending = false;
    }
}

enum Token {
    // Flagged: two kinds of comment.
    Comment(usize, bool),
    // Fine: the value is what the variant stands for.
    Boolean(bool),
    // Fine: computed.
    Word(usize, bool),
}

fn token(text: &str) -> Token {
    match text {
        "//" => Token::Comment(2, true),
        "/*" => Token::Comment(2, false),
        "yes" => Token::Boolean(true),
        "no" => Token::Boolean(false),
        _ => Token::Word(text.len(), text.is_ascii()),
    }
}

fn main() {
    match locate("a#b") {
        Some((at, true)) => println!("comment at {at}"),
        Some((at, false)) => println!("directive at {}", at + 1),
        None => {}
    }
    let (len, narrow) = measure("a");
    if narrow {
        println!("narrow");
    }
    println!("{len}");
    let (half, odd) = split("abc");
    if odd {
        println!("{half}");
    }
    let (half, _) = split("ab");
    println!("{half}");

    let mut must_retry = false;
    let written = write_now(b"abc", &mut must_retry);
    if must_retry {
        println!("{written}");
    }
    let mut failed = false;
    for byte in [0, 1] {
        check(byte, &mut failed);
    }
    let mut pending = true;
    once(&mut pending);
    if failed || pending {
        println!("failed");
    }
    match token("//") {
        Token::Comment(len, true) => println!("to the end of the line {len}"),
        Token::Comment(len, false) => println!("{}", len + 2),
        Token::Boolean(true) | Token::Word(_, true) => println!("1"),
        Token::Boolean(false) | Token::Word(_, false) => {}
    }
}
