// The literal only matches the first arm after an attribute has parsed it again.
macro_rules! fits {
    (5, $at:expr) => {
        matches!($at, 0..5)
    };
    ($len:expr, $at:expr) => {
        matches!($at, 0..=5)
    };
}

macro_rules! define {
    ($len:expr) => {
        #[mordant::ensures(true)]
        pub fn get(list: &[u8; 5], at: usize) -> u8 {
            if fits!($len, at) { list[at] } else { 0 }
        }
    };
}

define!(5); //~ this compiles differently under `prove`, so the proof wouldn't apply to a normal build
