//! Stamp the CLI with the source revision so a dev install can show which build is running.
use std::process::Command;

fn git(args: &[&str]) -> Option<String> {
    let out = Command::new("git").args(args).output().ok()?;
    out.status
        .success()
        .then(|| String::from_utf8_lossy(&out.stdout).trim().to_owned())
}

fn main() {
    // Release builds from an archive set the revision explicitly.
    let revision = std::env::var("JOINBUD_BUILD_REVISION")
        .ok()
        .unwrap_or_else(|| {
            let sha = git(&["rev-parse", "--short=12", "HEAD"]).unwrap_or_else(|| "unknown".into());
            let dirty = git(&["status", "--porcelain", "--untracked-files=no"])
                .is_some_and(|s| !s.is_empty());
            if dirty { format!("{sha}-dirty") } else { sha }
        });
    println!("cargo:rustc-env=JOINBUD_BUILD_REVISION={revision}");
    println!(
        "cargo:rustc-env=JOINBUD_BUILD_PROFILE={}",
        std::env::var("PROFILE").unwrap_or_default()
    );
    println!("cargo:rerun-if-env-changed=JOINBUD_BUILD_REVISION");
    for path in [
        "../../.git/HEAD",
        "../../.git/index",
        "src",
        "../joinbud-analysis/src",
        "../joinbud-compiler/src",
    ] {
        println!("cargo:rerun-if-changed={path}");
    }
}
