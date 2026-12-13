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

// Fine: the value picks an impl.
trait Mode<const S: bool> { type Out; fn go(&self, v: u32) -> Self::Out; }
impl Mode<true> for u8 { type Out = u64; fn go(&self, v: u32) -> u64 { v.into() } }
impl Mode<false> for u8 { type Out = String; fn go(&self, v: u32) -> String { v.to_string() } }

#[allow(generic_body_not_generic)]
fn go<const S: bool>(mut acc: u32, word: u32) -> <u8 as Mode<S>>::Out where u8: Mode<S> {
    if S {
        acc = 1;
    }
    work!(acc, word);
    work!(acc, word);
    1u8.go(acc)
}

// Fine: the same, for a reference.
struct Gate<const OPEN: bool>(u32);
trait Titled { fn title(&self) -> u32; }
impl Titled for &Gate<true> { fn title(&self) -> u32 { 1 } }
impl Titled for &Gate<false> { fn title(&self) -> u32 { 2 } }

impl<const OPEN: bool> Gate<OPEN> {
    fn send(&mut self, word: u32) {
        if OPEN {
            self.0 = 1;
        }
        work!(self.0, word);
        work!(self.0, word);
    }
}

// Fine: a number, though nothing reads it as one.
struct Buf<const N: usize>([u32; N]);

impl<const N: usize> Buf<N> {
    const BYTES: usize = size_of::<Self>();

    #[allow(generic_body_not_generic)]
    fn fill(&self, mut acc: u32, word: u32) -> u32 {
        acc += Self::BYTES as u32;
        work!(acc, word);
        work!(acc, word);
        acc
    }
}

fn more() {
    go::<true>(0, 1);
    go::<false>(0, 1);
    Gate::<true>(0).send(1);
    Gate::<false>(0).send(1);
    Buf([0; 1]).fill(0, 1);
    Buf([0; 2]).fill(0, 1);
}
