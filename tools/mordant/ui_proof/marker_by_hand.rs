// Proof modules can't call the functions that the attributes expand to.

#[cfg(proof)]
mod proof {
    #[mordant::ensures(false)] //~ not proved
    pub fn anything() { //~ `ensures` may not hold
        mordant_ghost::__mordant_trusted(|| "no lint sees this"); //~ don't call this directly. Use the attribute
    }
}
