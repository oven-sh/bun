// edition:2024
// Instances that repeat code which is the same in all of them.

pub struct Log(Vec<u32>);

// Flagged: it calls the closure once, and each closure gets a copy of the rest.
fn framed(log: &mut Log, id: u32, write: impl FnOnce(&mut Log)) {
    let start = log.0.len() as u32;
    log.0.push(id.rotate_left(3) ^ start);
    log.0.push(id.wrapping_mul(31).wrapping_add(start >> 2));
    log.0.push((id & 0xff) | (start << 8));
    write(log);
    let end = log.0.len() as u32;
    log.0.push(end.wrapping_sub(start).rotate_right(5));
    log.0.push((end ^ id).wrapping_mul(17));
    log.0.push(end.count_ones() + id.leading_zeros());
}

// Fine: the copies were asked for.
#[inline(always)]
fn framed_inline(log: &mut Log, id: u32, write: impl FnOnce(&mut Log)) {
    let start = log.0.len() as u32;
    log.0.push(id.rotate_left(4) ^ start);
    log.0.push(id.wrapping_mul(37).wrapping_add(start >> 3));
    log.0.push((id & 0x7f) | (start << 9));
    write(log);
    let end = log.0.len() as u32;
    log.0.push(end.wrapping_sub(start).rotate_right(6));
    log.0.push((end ^ id).wrapping_mul(19));
    log.0.push(end.count_zeros() + id.trailing_zeros());
}

// Fine: the closure runs for each item.
fn kept(log: &mut Log, mut keeps: impl FnMut(u32) -> bool) -> u32 {
    let (mut at, mut count) = (0, 0u32);
    while at < log.0.len() {
        if keeps(log.0[at]) {
            log.0[at] = log.0[at].rotate_left(7) ^ count;
            count = count.wrapping_mul(3).wrapping_add(1);
        } else {
            log.0[at] = count;
        }
        at += 1;
    }
    count
}

// Fine: what it hands the closure to runs it for each item.
fn kept_twice(log: &mut Log, id: u32, mut keeps: impl FnMut(u32) -> bool) -> u32 {
    let first = kept(log, &mut keeps).wrapping_mul(id) ^ id.rotate_left(9);
    let second = kept(log, &mut keeps).wrapping_add(id >> 4) | id.swap_bytes();
    let third = kept(log, &mut keeps).wrapping_sub(id << 2) & id.reverse_bits();
    let fourth = kept(log, &mut keeps).rotate_right(id & 7) ^ first;
    kept(log, keeps) ^ first.min(second) ^ third.max(fourth)
}

pub trait Sink {
    fn put(&mut self, word: u32);
}

impl Sink for Log {
    fn put(&mut self, word: u32) {
        self.0.push(word);
    }
}

impl Sink for u32 {
    fn put(&mut self, word: u32) {
        *self ^= word;
    }
}

impl Sink for u64 {
    fn put(&mut self, word: u32) {
        *self += u64::from(word);
    }
}

// Flagged: `&mut dyn Sink` has the one method that it calls.
fn header<S: Sink>(sink: &mut S, id: u32, len: u32) {
    sink.put(id.rotate_left(3) ^ len);
    sink.put(id.wrapping_mul(29).wrapping_add(len >> 2));
    sink.put((id & 0xf0) | (len << 8));
    sink.put(len.wrapping_sub(id).rotate_right(5));
    sink.put((len ^ id).wrapping_mul(13));
    sink.put(len.count_ones() + id.leading_zeros());
    sink.put(len.swap_bytes() & id.reverse_bits());
}

// Flagged: past `as_ref`, nothing names `B`.
fn checksum<B: AsRef<[u8]>>(bytes: B) -> u32 {
    let (src, mut acc, mut run) = (bytes.as_ref(), 17u32, 0u32);
    for byte in src {
        let v = u32::from(*byte);
        acc = acc.wrapping_mul(31).wrapping_add(v);
        if v & 1 == 0 {
            run += 1;
        } else {
            run = 0;
        }
        acc ^= run << 3;
    }
    (acc ^ (src.len() as u32)).rotate_left(7)
}

// Fine: two copies cost too little.
fn weight<B: AsRef<[u8]>>(bytes: B) -> u32 {
    let (src, mut acc, mut odd) = (bytes.as_ref(), 3u32, 0u32);
    for byte in src {
        let v = u32::from(*byte);
        acc = acc.rotate_left(2).wrapping_add(v);
        if v & 1 == 1 {
            odd += 1;
        } else {
            odd >>= 1;
        }
        acc ^= odd << 5;
    }
    acc.wrapping_sub(src.len() as u32)
}

fn main() {
    let mut log = Log(Vec::new());
    framed(&mut log, 1, |log| log.0.push(1));
    framed(&mut log, 2, |log| log.0.clear());
    framed(&mut log, 3, |log| log.0.reverse());
    framed_inline(&mut log, 1, |log| log.0.push(2));
    framed_inline(&mut log, 2, |log| log.0.clear());
    framed_inline(&mut log, 3, |log| log.0.reverse());
    let _ = kept_twice(&mut log, 1, |it| it > 1);
    let _ = kept_twice(&mut log, 2, |it| it < 2);
    let _ = kept_twice(&mut log, 3, |it| it == 3);
    let _ = kept_twice(&mut log, 4, |it| it != 4);
    header(&mut log, 1, 2);
    header(&mut 0u32, 1, 2);
    header(&mut 0u64, 1, 2);
    let _ = checksum("a") + checksum(vec![1u8]) + checksum([9u8; 4]) + checksum(String::new());
    let _ = weight("a") + weight(vec![1u8]);
    padded_by::<1>(&mut log);
    padded_by::<2>(&mut log);
    padded_by::<3>(&mut log);
    padded_by::<4>(&mut log);
    hooks(&mut log);
    asks(&mut log);
}

// Fine: there is one closure, and its copies are the cost of the generic caller.
fn padded(log: &mut Log, id: u32, write: impl FnOnce(&mut Log)) {
    let start = log.0.capacity() as u32;
    log.0.insert(0, id.swap_bytes() | start);
    log.0.insert(1, id.wrapping_sub(41).wrapping_mul(start << 1));
    log.0.insert(2, (id ^ 0x3f) & (start >> 5));
    write(log);
    let end = log.0.capacity() as u32;
    log.0.insert(3, end.wrapping_add(start).reverse_bits());
    log.0.insert(4, (end | id).wrapping_sub(23));
    log.0.insert(5, end.leading_ones() ^ id.trailing_ones());
}

fn padded_by<const N: u32>(log: &mut Log) {
    padded(log, N, |log| log.0.push(N));
}

// Fine: the signature needs the parameter.
fn framed_hook<W: Fn(&mut Log)>(log: &mut Log, id: u32, write: &W) -> fn(&W) {
    let start = log.0.len() as u32;
    log.0.push(id.rotate_left(9) ^ start);
    log.0.push(id.wrapping_mul(37).wrapping_add(start >> 2));
    log.0.push((id & 0x7f) | (start << 8));
    write(log);
    let end = log.0.len() as u32;
    log.0.push(end.wrapping_sub(start).rotate_right(11));
    log.0.push((end ^ id).wrapping_mul(19));
    log.0.push(end.count_ones() + id.leading_zeros());
    |_| ()
}

fn framed_boxed<W: Fn(&mut Log)>(log: &mut Log, id: u32, write: &W) -> Box<dyn Fn(&W)> {
    let start = log.0.len() as u32;
    log.0.push(id.rotate_left(13) ^ start);
    log.0.push(id.wrapping_mul(43).wrapping_add(start >> 2));
    log.0.push((id & 0x1f) | (start << 8));
    write(log);
    let end = log.0.len() as u32;
    log.0.push(end.wrapping_sub(start).rotate_right(15));
    log.0.push((end ^ id).wrapping_mul(29));
    log.0.push(end.count_ones() + id.leading_zeros());
    Box::new(|_| ())
}

fn hooks(log: &mut Log) {
    let _ = framed_hook(log, 1, &|log: &mut Log| log.0.push(1));
    let _ = framed_hook(log, 2, &|log: &mut Log| log.0.push(2));
    let _ = framed_hook(log, 3, &|log: &mut Log| log.0.push(3));
    let _ = framed_hook(log, 4, &|log: &mut Log| log.0.push(4));
    let _ = framed_boxed(log, 1, &|log: &mut Log| log.0.push(1));
    let _ = framed_boxed(log, 2, &|log: &mut Log| log.0.push(2));
    let _ = framed_boxed(log, 3, &|log: &mut Log| log.0.push(3));
    let _ = framed_boxed(log, 4, &|log: &mut Log| log.0.push(4));
}

// Fine: a call asks about the type itself.
fn framed_sized<W: Fn(&mut Log)>(log: &mut Log, id: u32, write: &W) -> usize {
    let start = log.0.len() as u32;
    log.0.push(id.rotate_left(17) ^ start);
    log.0.push(id.wrapping_mul(47).wrapping_add(start >> 2));
    log.0.push((id & 0x2f) | (start << 8));
    write(log);
    let end = log.0.len() as u32;
    log.0.push(end.wrapping_sub(start).rotate_right(19));
    log.0.push((end ^ id).wrapping_mul(31));
    log.0.push(end.count_ones() + id.leading_zeros());
    size_of::<W>()
}

fn once(log: &mut Log, run: impl FnOnce(&mut Log)) {
    run(log);
}

// Fine: its closure does.
fn framed_late<W: Fn(&mut Log)>(log: &mut Log, id: u32, write: &W) {
    let start = log.0.len() as u32;
    log.0.push(id.rotate_left(21) ^ start);
    log.0.push(id.wrapping_mul(53).wrapping_add(start >> 2));
    log.0.push((id & 0x4f) | (start << 8));
    once(log, |log| {
        write(log);
        log.0.reserve(size_of::<W>());
    });
    let end = log.0.len() as u32;
    log.0.push(end.wrapping_sub(start).rotate_right(23));
    log.0.push((end ^ id).wrapping_mul(41));
    log.0.push(end.count_ones() + id.leading_zeros());
}

fn asks(log: &mut Log) {
    let _ = framed_sized(log, 1, &|log: &mut Log| log.0.push(1));
    let _ = framed_sized(log, 2, &|log: &mut Log| log.0.push(2));
    let _ = framed_sized(log, 3, &|log: &mut Log| log.0.push(3));
    let _ = framed_sized(log, 4, &|log: &mut Log| log.0.push(4));
    let _ = framed_late(log, 1, &|log: &mut Log| log.0.push(1));
    let _ = framed_late(log, 2, &|log: &mut Log| log.0.push(2));
    let _ = framed_late(log, 3, &|log: &mut Log| log.0.push(3));
    let _ = framed_late(log, 4, &|log: &mut Log| log.0.push(4));
}

macro_rules! puts {
    ($sink:expr, $id:expr) => {
        puts!($sink, $id; 1 2 3 4 5 6 7 8 9 10 11 12)
    };
    ($sink:expr, $id:expr; $($n:literal)*) => {
        $($sink.put($id.rotate_left($n).wrapping_mul($n) ^ $n);)*
    };
}

macro_rules! sinks {
    ($($name:ident)*) => {$(
        impl $name for u16 { fn put(&mut self, word: u32) { *self ^= word as u16; } }
        impl $name for u32 { fn put(&mut self, word: u32) { *self ^= word; } }
        impl $name for u64 { fn put(&mut self, word: u32) { *self += u64::from(word); } }
    )*};
}

trait Put { fn put(&mut self, word: u32); }
trait PutSized { fn put(&mut self, word: u32) where Self: Sized; }
trait PutClone: Clone { fn put(&mut self, word: u32); }
sinks!(Put PutSized PutClone);

trait Id { const ID: u32; }
impl<T> Id for T { const ID: u32 = size_of::<T>() as u32; }

fn width<S>(_: &S) -> u32 { size_of::<S>() as u32 }
fn flush<S: Put>(sink: &mut S) { sink.put(0); }

// Fine: `dyn` cannot stand in.
fn put_sized<S: PutSized>(sink: &mut S, id: u32) { puts!(sink, id); }
fn put_clone<S: PutClone>(sink: &mut S, id: u32) { puts!(sink, id); }
fn put_id<S: Put + Id>(sink: &mut S, id: u32) { if id.ne(&S::ID) { puts!(sink, id); } }
fn put_inline<A, S: Put>(_: A, sink: &mut S, id: u32) { let id = id + const { size_of::<S>() as u32 }; puts!(sink, id); }
fn put_width<S: Put>(sink: &mut S, id: u32) { let id = id + width(sink); puts!(sink, id); }
fn put_swap<S: Put>(sink: &mut S, other: &mut S, id: u32) { puts!(sink, id); std::mem::swap(sink, other); }

fn put_less<T: PartialOrd>(a: &T, b: &T, id: u32, sink: &mut u32) { puts!(if a < b { &mut *sink } else { return } as &mut dyn Put, id); }

// Flagged: its callee does nothing else either.
fn put_flush<S: Put>(sink: &mut S, id: u32) { puts!(sink, id); flush(sink); }

macro_rules! put_all {
    ($($it:literal)*) => {$(
        put_sized(&mut $it, 1);
        put_clone(&mut $it, 1);
        put_id(&mut $it, 1);
        put_inline(1, &mut $it, 1);
        put_width(&mut $it, 1);
        put_swap(&mut $it, &mut $it, 1);
        put_less(&$it, &$it, 1, &mut 0);
        put_flush(&mut $it, 1);
    )*};
}

// Fine: the loop reads the parameter through a reference.
fn runs<T: Id>(src: &[u8]) -> u32 {
    let (mut acc, mut run) = (17u32, 0u32);
    for byte in src {
        let v = u32::from(*byte);
        acc = acc.wrapping_mul(31).wrapping_add(v);
        if v.eq(&T::ID) { run += 1; } else { run = 0; }
        acc ^= run << 3;
        acc = acc.rotate_left(run & 7) ^ v.wrapping_mul(5);
    }
    acc
}

fn puts() -> u32 {
    put_all!(0u16 0u32 0u64);
    runs::<u8>(b"a") + runs::<u16>(b"a") + runs::<u32>(b"a") + runs::<u64>(b"a")
}
