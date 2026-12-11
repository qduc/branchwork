use std::{
    env, fs,
    path::{Path, PathBuf},
    process::Command,
};

fn main() {
    println!("cargo:rerun-if-env-changed=BRANCHWORK_SKIP_FRONTEND_BUILD");
    println!("cargo:rerun-if-changed=ui/package-lock.json");
    println!("cargo:rerun-if-changed=ui/package.json");

    let root = PathBuf::from(env::var_os("CARGO_MANIFEST_DIR").expect("CARGO_MANIFEST_DIR"));
    let dist = root.join("ui/dist");
    if !dist.join("index.html").is_file() && env::var_os("BRANCHWORK_SKIP_FRONTEND_BUILD").is_none()
    {
        let npm = if cfg!(windows) { "npm.cmd" } else { "npm" };
        let status = Command::new(npm)
            .args(["--prefix", "ui", "run", "build"])
            .current_dir(&root)
            .status()
            .expect("build frontend with npm");
        assert!(status.success(), "frontend build failed with {status}");
    }

    println!("cargo:rerun-if-changed=ui/dist");
    let mut assets = Vec::new();
    if dist.is_dir() {
        collect_assets(&dist, &dist, &mut assets);
    }
    assets.sort_by(|(left, _), (right, _)| left.cmp(right));

    let out_dir = PathBuf::from(env::var_os("OUT_DIR").expect("OUT_DIR"));
    let mut generated = String::from(
        "pub fn get_asset(path: &str) -> Option<(&'static str, &'static [u8])> {\n    match path {\n",
    );
    for (url, file) in assets {
        generated.push_str(&format!(
            "        {:?} => Some(({:?}, include_bytes!({:?}))),\n",
            url,
            mime_type(&file),
            file.to_string_lossy()
        ));
    }
    generated.push_str("        _ => None,\n    }\n}\n");
    fs::write(out_dir.join("frontend_assets.rs"), generated)
        .expect("write generated frontend asset table");
}

fn collect_assets(root: &Path, directory: &Path, assets: &mut Vec<(String, PathBuf)>) {
    let entries = fs::read_dir(directory)
        .unwrap_or_else(|error| panic!("read {}: {error}", directory.display()));
    for entry in entries {
        let path = entry
            .unwrap_or_else(|error| {
                panic!("read directory entry in {}: {error}", directory.display())
            })
            .path();
        if path.is_dir() {
            collect_assets(root, &path, assets);
        } else if path.is_file() {
            let relative = path.strip_prefix(root).expect("asset below dist");
            let url = relative
                .components()
                .map(|component| component.as_os_str().to_string_lossy())
                .collect::<Vec<_>>()
                .join("/");
            assets.push((format!("/{url}"), path));
        }
    }
}

fn mime_type(path: &Path) -> &'static str {
    match path
        .extension()
        .and_then(|extension| extension.to_str())
        .map(str::to_ascii_lowercase)
        .as_deref()
    {
        Some("html" | "htm") => "text/html; charset=utf-8",
        Some("css") => "text/css; charset=utf-8",
        Some("js" | "mjs") => "text/javascript; charset=utf-8",
        Some("json" | "map") => "application/json; charset=utf-8",
        Some("webmanifest") => "application/manifest+json; charset=utf-8",
        Some("svg") => "image/svg+xml",
        Some("png") => "image/png",
        Some("jpg" | "jpeg") => "image/jpeg",
        Some("gif") => "image/gif",
        Some("webp") => "image/webp",
        Some("ico") => "image/x-icon",
        Some("woff") => "font/woff",
        Some("woff2") => "font/woff2",
        Some("ttf") => "font/ttf",
        Some("otf") => "font/otf",
        Some("wasm") => "application/wasm",
        Some("txt") => "text/plain; charset=utf-8",
        _ => "application/octet-stream",
    }
}
