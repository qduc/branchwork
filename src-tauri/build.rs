use std::{env, path::PathBuf, process::Command};

fn main() {
    let manifest = PathBuf::from(env::var_os("CARGO_MANIFEST_DIR").expect("manifest directory"));
    let root = manifest.parent().expect("repository root");
    let dist = root.join("ui/dist");
    println!("cargo:rerun-if-env-changed=BRANCHWORK_SKIP_FRONTEND_BUILD");
    println!("cargo:rerun-if-changed=../ui/dist");
    if !dist.join("index.html").is_file() && env::var_os("BRANCHWORK_SKIP_FRONTEND_BUILD").is_none()
    {
        let pnpm = if cfg!(windows) { "pnpm.cmd" } else { "pnpm" };
        let status = Command::new(pnpm)
            .args(["-C", "ui", "run", "build"])
            .current_dir(root)
            .status()
            .expect("build frontend with pnpm");
        assert!(status.success(), "frontend build failed with {status}");
    }

    tauri_build::build();
}
