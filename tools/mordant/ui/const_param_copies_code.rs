// edition:2024
// A const parameter that few places read, on code that is compiled for each of its values.

macro_rules! work {
    ($acc:expr, $word:expr) => {
        work!($acc, $word; 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20 21 22 23 24 25 26)
    };
    ($acc:expr, $word:expr; $($n:literal)*) => {
        $($acc = $acc.rotate_left($n) ^ $word.wrapping_mul($n).wrapping_add($n);)*
    };
}

// Flagged: one place reads it, and every method is compiled twice.
struct Reader<const STRICT: bool> {
    acc: u32,
}

impl<const STRICT: bool> Reader<STRICT> {
    fn start(&mut self, word: u32) {
        if STRICT {
            self.acc = 0;
        }
        work!(self.acc, word);
        finish(self, word);
    }

    fn step(&mut self, word: u32) {
        work!(self.acc, word);
    }
}

fn finish<const S: bool>(reader: &mut Reader<S>, word: u32) {
    reader.step(word);
    reader.acc = reader.acc.swap_bytes().wrapping_add(word);
}

// Fine: each value keeps code of its own.
struct Mixer<const WIDE: bool> {
    acc: u32,
}

impl<const WIDE: bool> Mixer<WIDE> {
    fn mix(&mut self, word: u32) {
        if !WIDE {
            return;
        }
        work!(self.acc, word);
    }
}

// Fine: it is read for each item.
struct Scanner<const SIGNED: bool> {
    acc: u32,
}

impl<const SIGNED: bool> Scanner<SIGNED> {
    fn scan(&mut self, words: &[u32], word: u32) {
        for it in words {
            if SIGNED {
                self.acc ^= it;
            }
        }
        work!(self.acc, word);
    }
}

// Fine: a number.
struct Window<const BITS: u32> {
    acc: u32,
}

impl<const BITS: u32> Window<BITS> {
    fn slide(&mut self, word: u32) {
        self.acc >>= BITS;
        work!(self.acc, word);
    }
}

// Fine: a trait tells the values apart.
struct Port<const OPEN: bool> {
    acc: u32,
}

trait Named {
    fn name(&self) -> u32;
}

impl Named for Port<true> {
    fn name(&self) -> u32 {
        1
    }
}

impl<const OPEN: bool> Port<OPEN> {
    fn send(&mut self, word: u32) {
        if OPEN {
            self.acc = 1;
        }
        work!(self.acc, word);
    }
}

fn main() {
    Reader::<true> { acc: 0 }.start(1);
    Reader::<false> { acc: 0 }.start(1);
    Mixer::<true> { acc: 0 }.mix(1);
    Mixer::<false> { acc: 0 }.mix(1);
    Scanner::<true> { acc: 0 }.scan(&[], 1);
    Scanner::<false> { acc: 0 }.scan(&[], 1);
    Window::<1> { acc: 0 }.slide(1);
    Window::<2> { acc: 0 }.slide(1);
    Port::<true> { acc: 0 }.send(1);
    Port::<false> { acc: 0 }.send(1);
    traced::<true>(0);
    traced::<false>(0);
    checked::<true>(0);
    checked::<false>(0);
}

macro_rules! trace {
    () => {{
        let (mut acc, word) = std::hint::black_box((1u32, 2u32));
        work!(acc, word);
        std::hint::black_box(acc);
    }};
}

// Fine: a release build leaves out what repeats.
fn traced<const RESET: bool>(mut acc: u32) -> u32 {
    if RESET {
        acc = 2;
    }
    trace!();
    trace!();
    acc
}

fn check_owner(_: &u32, _: u32) {}

macro_rules! check {
    ($acc:expr; $($n:literal)*) => {
        $(check_owner(&$acc, $n); check_owner(&$acc, $n); check_owner(&$acc, $n); check_owner(&$acc, $n);)*
    };
}

// Fine: the same for calls of a function.
fn checked<const RESET: bool>(mut acc: u32) -> u32 {
    if RESET {
        acc = 2;
    }
    check!(acc; 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20 21 22 23 24 25 26);
    acc
}
