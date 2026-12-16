// compile-flags: --crate-type=lib --edition=2024
// Many paths meet at the head of each loop. Comparing all of them pair by pair takes minutes.
#![allow(unused)]

macro_rules! wide {
    ($last:expr; $($n:literal $field:ident)*) => {
        impl S { fn both(&self) -> bool { self.is_a && self.is_b } }
        pub fn read(keys: &[u8]) -> Option<bool> {
            let mut s = S { is_a: false, is_b: false };
            $(let mut $field: Option<u8> = None;)*
            for &key in keys {
                match key {
                    0 => s = S { is_a: true, is_b: false },
                    255 => s = S { is_a: false, is_b: true },
                    $($n => { if $field.is_some() { return None; } $field = Some(key); })*
                    _ => s = S { is_a: $last, is_b: true },
                }
            }
            $(std::hint::black_box(match $field { Some(it) => it, None => 0 });)*
            Some(s.both())
        }
    };
    ($last:expr) => {
        wide!($last;
            1 a1 2 a2 3 a3 4 a4 5 a5 6 a6 7 a7 8 a8 9 a9 10 a10 11 a11 12 a12 13 a13 14 a14 15 a15 16 a16
            17 b1 18 b2 19 b3 20 b4 21 b5 22 b6 23 b7 24 b8 25 b9 26 b10 27 b11 28 b12 29 b13 30 b14 31 b15 32 b16
            33 c1 34 c2 35 c3 36 c4 37 c5 38 c6 39 c7 40 c8 41 c9 42 c10 43 c11 44 c12 45 c13 46 c14 47 c15 48 c16
            49 d1 50 d2 51 d3 52 d4 53 d5 54 d6 55 d7 56 d8 57 d9 58 d10 59 d11 60 d12 61 d13 62 d14 63 d15 64 d16
            65 e1 66 e2 67 e3 68 e4 69 e5 70 e6 71 e7 72 e8 73 e9 74 e10 75 e11 76 e12 77 e13 78 e14 79 e15 80 e16
            81 f1 82 f2 83 f3 84 f4 85 f5 86 f6 87 f7 88 f8 89 f9 90 f10 91 f11 92 f12 93 f13 94 f14 95 f15 96 f16
            97 g1 98 g2 99 g3 100 g4 101 g5 102 g6 103 g7 104 g8 105 g9 106 g10 107 g11 108 g12 109 g13 110 g14 111 g15 112 g16
            113 h1 114 h2 115 h3 116 h4 117 h5 118 h6 119 h7 120 h8 121 h9 122 h10 123 h11 124 h12 125 h13 126 h14 127 h15 128 h16
        );
    };
}

pub mod flagged {
    struct S { is_a: bool, is_b: bool }
    wide!(false);
}

pub mod reached_in_the_last_arm {
    struct S { is_a: bool, is_b: bool }
    wide!(true);
}
