#[mordant::trusted("runs a script")]
#[mordant::ensures(true)]
fn script() {}

#[mordant::ensures(true)]
pub fn runs_script() {
    script()
}
