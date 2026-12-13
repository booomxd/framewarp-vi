//! Loads framewarp.dll and checks its error paths without a GPU:
//! `cargo run --example check -- path\to\framewarp.dll`
use framewarp::{FwResult, Framewarp};
use std::path::Path;

fn main() {
    let dll = std::env::args().nth(1).unwrap_or_else(|| "framewarp.dll".into());
    let lib = Framewarp::load(Path::new(&dll)).unwrap_or_else(|e| panic!("{e}"));
    println!("framewarp.dll {}.{}", lib.version() >> 16, lib.version() & 0xFFFF);

    let tmp = std::env::temp_dir();
    // No device: refused before anything is touched.
    let r = unsafe { lib.create(std::ptr::null_mut(), &tmp, &tmp, None, std::ptr::null_mut()) };
    assert_eq!(r.err(), Some(FwResult::InvalidArg));
    // A device pointer that is never dereferenced, and no nvngx_latewarp.dll: reported as such.
    let fake = std::ptr::dangling_mut::<std::ffi::c_void>();
    let r = unsafe { lib.create(fake, &tmp.join("no-such-folder"), &tmp, None, std::ptr::null_mut()) };
    assert_eq!(r.err(), Some(FwResult::DllNotFound));
    println!("error paths ok");
}
