// Other crates can't implement the traits of `mordant_ghost`.

#[cfg(proof)]
mod proof {
    use mordant_ghost::*;

    #[derive(Clone, Copy)]
    struct Mine;

    impl Whole for Mine {} //~ the trait bound `proof::Mine: mordant_ghost::sealed::Sealed` is not satisfied //~ unsatisfied trait bound

    impl View<u8> for Mine { //~ the trait bound `proof::Mine: mordant_ghost::sealed::Sealed` is not satisfied //~ unsatisfied trait bound
        fn view(&self) -> Seq<u8> {
            Seq::empty()
        }
    }

    impl Same for Mine { //~ conflicting implementations of trait `mordant_ghost::Same` for type `proof::Mine`
        fn same(&self, _: &Mine) -> bool {
            true
        }
    }
}
