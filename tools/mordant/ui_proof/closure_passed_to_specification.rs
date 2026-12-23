#[cfg(proof)]
mod proof {
    #[mordant::requires(list.len() > 0)]
    pub fn all_pass(list: mordant_ghost::Seq<u8>) -> bool {
        list.all(super::test())
    }
}

#[mordant::requires(by != 0)] //~ not proved
fn share(by: u8) -> u8 {
    10 / by
}

pub fn test() -> impl Fn(&u8) -> bool {
    |it| {
        fn nested(by: u8) -> u8 {
            share(by) //~ `requires` of `share` may not hold //~ counterexample
        }
        nested(*it) > 1
    }
}
