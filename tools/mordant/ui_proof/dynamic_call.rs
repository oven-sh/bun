// Calls through `dyn` aren't supported.

#[mordant::ensures(true)]
pub fn run(n: u8) -> u8 {
    let job: &dyn Fn() -> u8 = &|| n; //~ not supported by `prove`: casting a function or closure to a pointer or `dyn`, in `dynamic_call::run`
    job()
}
