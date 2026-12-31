#![no_std]

trait Repeat {
    fn repeat(&self, times: usize) -> [u8; 1];
}

impl Repeat for [u8] {
    fn repeat(&self, _: usize) -> [u8; 1] {
        [0]
    }
}

pub fn first(bytes: &[u8]) -> u8 {
    bytes.repeat(1)[0] //~ a normal build may pick another method. Add `extern crate alloc`
}
