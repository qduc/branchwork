use std::{env, fs, path::PathBuf};

fn main() {
    let manifest = PathBuf::from(env::var_os("CARGO_MANIFEST_DIR").expect("manifest directory"));
    let root = manifest.parent().expect("repository root");
    let frontend = manifest.join("frontend");
    fs::create_dir_all(&frontend).expect("create packaged frontend directory");

    for (source, asset) in [
        ("index.html", "index.html"),
        ("workspace.html", "workspace.html"),
        ("icons.js", "icons.js"),
        ("desktop.js", "desktop.js"),
        ("desktop.css", "desktop.css"),
        ("ui.css", "ui.css"),
        ("objects.js", "objects.js"),
        ("rewrite.js", "rewrite.js"),
        ("network.js", "network.js"),
        ("inspect.js", "inspect.js"),
        ("workspace.js", "workspace.js"),
        ("tags.js", "tags.js"),
        ("stashes.js", "stashes.js"),
        ("recovery.js", "recovery.js"),
        ("conflict-blocks.js", "conflict-blocks.js"),
        ("worktrees.js", "worktrees.js"),
        ("branch-cleanup.js", "branch-cleanup.js"),
        ("branch-picker.js", "branch-picker.js"),
        ("batch.js", "batch.js"),
        ("ACTIONS.md", "actions.txt"),
    ] {
        println!("cargo:rerun-if-changed=../{source}");
        fs::copy(root.join(source), frontend.join(asset))
            .unwrap_or_else(|error| panic!("copy {source} to the packaged frontend: {error}"));
    }

    tauri_build::build();
}
