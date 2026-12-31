// Each level refers to the one below many times.

macro_rules! tower {
    ($width:literal, $below:ident: $of:ty,) => {
        pub static TOP: $of = &$below;
    };
    ($width:literal, $below:ident: $of:ty, $this:ident $($above:ident)*) => {
        static $this: [$of; $width] = [&$below; $width];
        tower!($width, $this: &[$of; $width], $($above)*);
    };
}

mod wide {
    static PAIR: [u8; 2] = [1, 2];
    tower!(32, PAIR: &[u8; 2], A B C D E F G H);
}

mod narrow {
    static PAIR: [u8; 2] = [1, 2];
    tower!(8, PAIR: &[u8; 2], A B C D E F G H);
}

#[mordant::ensures(result == 3)]
pub fn right() -> u8 {
    wide::TOP[31][0][0][0][0][0][0][7][0] + narrow::TOP[7][0][0][0][0][0][0][3][1]
}

#[mordant::ensures(result == 3)] //~ not proved
pub fn wrong() -> u8 { //~ `ensures` may not hold
    wide::TOP[31][0][0][0][0][0][0][7][1] + narrow::TOP[7][0][0][0][0][0][0][3][1]
}
