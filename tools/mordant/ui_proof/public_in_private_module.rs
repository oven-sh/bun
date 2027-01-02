// A type can leave the crate through an associated type of a private one.

mod posix {
    #[mordant::invariant(self.step >= 1)]
    pub struct Handle {
        pub step: u8, //~ other crates can write this and break the invariant. Make it private. If the type isn't generic and has no cell, `publish = false` also works
    }

    pub struct Timer(u8);

    impl Timer {
        #[mordant::requires(by > 0)]
        pub fn share(&self, by: u8) -> u8 { //~ `requires` isn't allowed on what is exported to C, part of a trait, or `pub` in a crate without `publish = false`, because those callers aren't checked
            self.0 / by
        }
    }
}
