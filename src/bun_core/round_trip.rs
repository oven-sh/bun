//! With `BUN_INTERNAL_CHECK_COMPRESSION=1`, debug and ASAN builds decompress all that they compress.

use crate::env_var::feature_flag::BUN_INTERNAL_CHECK_COMPRESSION;

const IS_BUILT: bool = cfg!(any(bun_debug, bun_asan));
/// The rest of a stream goes unchecked.
const MAX_LEN: usize = 64 << 20;

pub enum Failure {
    OutOfMemory,
    Damaged,
}

/// What the output so far is.
#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Written {
    /// Memory was refused.
    Nothing,
    Part,
    /// Enough for all of the input so far.
    Flushed,
    Whole,
}

type Decode = dyn FnMut(&mut &[u8], &mut Vec<u8>, usize) -> Result<bool, Failure> + Send + Sync;

#[derive(Default, PartialEq, Eq, Debug)]
struct Sum {
    len: usize,
    crc: u32,
}

impl Sum {
    fn add(&mut self, bytes: &[u8]) {
        self.len += bytes.len();
        self.crc = bun_highway::crc32(self.crc, bytes);
    }
}

struct Stream {
    decode: Box<Decode>,
    out: Vec<u8>,
    read: Sum,
    decoded: Sum,
    has_ended: bool,
}

/// Input that changes while it is compressed fails the check.
#[derive(Default)]
pub struct RoundTrip(Option<Box<Stream>>);

impl RoundTrip {
    /// `decode` advances the input, appends no more than so many bytes, and tells whether the stream has ended.
    #[inline(always)]
    pub fn new<D: Send + Sync + 'static>(
        decoder: impl FnOnce() -> Option<D>,
        decode: fn(&mut D, &mut &[u8], &mut Vec<u8>, usize) -> Result<bool, Failure>,
    ) -> Self {
        if !IS_BUILT || BUN_INTERNAL_CHECK_COMPRESSION.get() != Some(true) {
            return Self(None);
        }
        Self(decoder().map(|mut decoder| {
            Box::new(Stream {
                decode: Box::new(move |input, out, max| decode(&mut decoder, input, out, max)),
                out: Vec::new(),
                read: Sum::default(),
                decoded: Sum::default(),
                has_ended: false,
            })
        }))
    }

    /// After a call of the encoder.
    #[inline(always)]
    pub fn check(&mut self, read: &[u8], written: &[u8], so_far: Written) {
        if IS_BUILT {
            self.0.take_if(|it| !it.check(read, written, so_far));
        }
    }
}

impl Stream {
    /// Whether to go on.
    fn check(&mut self, read: &[u8], mut written: &[u8], so_far: Written) -> bool {
        const ROOM: usize = 16 * 1024;
        let out = &mut self.out;
        out.clear();
        if so_far == Written::Nothing
            || self.read.len + read.len() > MAX_LEN
            || out.try_reserve_exact(ROOM).is_err()
        {
            return false;
        }
        self.read.add(read);
        while !self.has_ended && !(written.is_empty() && out.is_empty()) {
            let left = written.len();
            out.clear();
            match (self.decode)(&mut written, out, ROOM) {
                Ok(has_ended) => self.has_ended = has_ended,
                Err(Failure::OutOfMemory) => return false,
                Err(Failure::Damaged) => panic!("compressed to a damaged stream"),
            }
            self.decoded.add(out);
            if left == written.len() && out.is_empty() {
                break;
            }
        }
        assert!(written.is_empty(), "compressed to more than a stream");
        if so_far != Written::Part {
            assert_eq!(self.decoded, self.read, "compressed to something else");
        }
        assert!(
            self.has_ended || so_far != Written::Whole,
            "compressed to less than a stream"
        );
        true
    }
}
