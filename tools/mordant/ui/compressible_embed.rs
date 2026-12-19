// edition:2021

mod one_file {
    pub static TEXT: &str = include_str!("auxiliary/prose.txt");
}

mod in_a_function {
    pub fn text() -> &'static [u8] {
        include_bytes!("auxiliary/prose.txt")
    }
}

mod files_that_add_up {
    pub static FILES: &[&[u8]] = &[
        include_bytes!("auxiliary/prose2.txt"),
        include_bytes!("auxiliary/prose3.txt"),
    ];
}

mod through_a_macro {
    macro_rules! asset {
        ($name:literal) => {
            include_str!(concat!("auxiliary/", $name))
        };
    }
    pub static TEXT: &str = asset!("prose.txt");
}

// Silent from here on.

mod too_small {
    pub static TEXT: &str = include_str!("auxiliary/prose2.txt");
}

mod the_same_file_counts_once {
    pub static A: &str = include_str!("auxiliary/prose2.txt");
    pub static B: &str = include_str!("auxiliary/prose2.txt");
}

mod does_not_compress {
    pub static TEXT: &str = include_str!("auxiliary/noise.txt");
}

mod not_text {
    pub static TABLE: &[u8] = include_bytes!("auxiliary/table.bin");
}

mod fallback {
    macro_rules! packed {
        ($fallback:expr) => {{
            let bytes: &'static [u8] = $fallback;
            bytes
        }};
    }
    pub fn text() -> &'static [u8] {
        packed!(include_bytes!("auxiliary/prose.txt"))
    }
}

mod allowed {
    #[allow(compressible_embed)]
    pub static TEXT: &str = include_str!("auxiliary/prose.txt");
}

fn main() {}

mod only_the_compiler_reads_it {
    const TEXT: &[u8] = include_bytes!("auxiliary/prose.txt");
    pub static FIRST: [u8; 2] = [TEXT[0], TEXT[TEXT.len() - 1]];
    pub static ROOM: [u8; include_str!("auxiliary/prose.txt").len() / 9] = [1; 241];
    pub fn len() -> usize {
        debug_assert_ne!("", include_str!("auxiliary/prose.txt"));
        include_str!("auxiliary/prose.txt").len()
    }
}

mod small_numbers_are_not_text {
    pub static TABLE: &[u8] = include_bytes!("auxiliary/small_numbers.bin");
}

mod an_allowed_file_does_not_add_up {
    #[allow(compressible_embed)]
    pub static A: &str = include_str!("auxiliary/prose2.txt");
    pub static B: &str = include_str!("auxiliary/prose3.txt");
}

// Flagged from here on.

mod an_allowed_file_does_not_hide_others {
    #[allow(compressible_embed)]
    pub static A: &str = include_str!("auxiliary/prose.txt");
    pub static B: &str = include_str!("auxiliary/prose2.txt");
    pub static C: &str = include_str!("auxiliary/prose3.txt");
}

mod through_constants {
    const TEXT: &str = include_str!("auxiliary/prose.txt");
    const ALL: [&str; 1] = [TEXT];
    pub fn first() -> &'static str {
        ALL[0]
    }
}

mod in_a_pattern {
    const TEXT: &str = include_str!("auxiliary/prose.txt");
    pub fn is_it(text: &str) -> bool {
        matches!(text, TEXT)
    }
}

mod an_associated_constant {
    pub struct Read;
    impl Read {
        const TEXT: &'static str = include_str!("auxiliary/prose.txt");
        pub fn text() -> &'static str {
            Self::TEXT
        }
    }
}

mod through_a_trait {
    trait Text {
        const TEXT: &'static str;
    }
    impl Text for u8 {
        const TEXT: &'static str = include_str!("auxiliary/prose.txt");
    }
    fn text<T: Text>() -> &'static str {
        T::TEXT
    }
}

// Silent.
mod only_the_compiler_reads_the_associated_constant {
    struct Measured;
    impl Measured {
        const TEXT: &'static [u8] = include_bytes!("auxiliary/prose.txt");
        const FIRST: u8 = Self::TEXT[Self::TEXT.len() - 1];
    }
}

// Flagged, each: a file that joins the others adds to the count.
mod one_more_file {
    pub static A: &str = include_str!("auxiliary/prose.txt");
    pub static B: &str = include_str!("auxiliary/prose2.txt");
}
