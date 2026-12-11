use std::{env, fs::OpenOptions, path::Path, process::Command};

pub fn prepare(root: &Path, relative_root: &str) {
    println!("cargo:rerun-if-env-changed=BRANCHWORK_SKIP_FRONTEND_BUILD");
    println!("cargo:rerun-if-changed={relative_root}scripts/build_frontend.rs");
    for path in [
        ".gitignore",
        "build.mjs",
        "index.html",
        "package.json",
        "pnpm-lock.yaml",
        "src",
        "tsconfig.json",
        "vite.config.ts",
        "dist",
    ] {
        println!("cargo:rerun-if-changed={relative_root}ui/{path}");
    }

    if env::var_os("BRANCHWORK_SKIP_FRONTEND_BUILD").is_some() {
        return;
    }

    // Cargo can run the browser and desktop build scripts in parallel.
    let lock = OpenOptions::new()
        .write(true)
        .create(true)
        .truncate(false)
        .open(root.join("ui/.dist-lock"))
        .expect("open frontend build lock");
    lock.lock().expect("lock frontend build");

    let status = Command::new("node")
        .arg("build.mjs")
        .current_dir(root.join("ui"))
        .status()
        .expect("run Node.js to build the frontend");
    assert!(status.success(), "frontend build failed with {status}");
}
