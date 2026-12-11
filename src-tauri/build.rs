use std::{env, path::PathBuf};

#[path = "../scripts/build_frontend.rs"]
mod build_frontend;

fn main() {
    let manifest = PathBuf::from(env::var_os("CARGO_MANIFEST_DIR").expect("manifest directory"));
    build_frontend::prepare(manifest.parent().expect("repository root"), "../");
    tauri_build::build();
}
