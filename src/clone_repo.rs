use super::*;

pub(super) fn clone_repository(
    source: &str,
    destination: &str,
    allowed_root: Option<&Path>,
) -> Result<PathBuf> {
    // The form uses these labels only for errors we can attribute before Git runs.
    let target = worktrees::destination_path(destination, allowed_root)
        .map_err(|error| format!("New checkout path: {error}"))?;
    let mut git = cmd(target.parent().ok_or("Choose a destination folder.")?);
    git.env("GIT_TERMINAL_PROMPT", "0").stdin(Stdio::null());

    let source = configure_source(&mut git, source, allowed_root)
        .map_err(|error| format!("Git URL or source path: {error}"))?;

    let output = git
        .args(["clone", "--no-local", "--"])
        .arg(source)
        .arg(&target)
        .output()
        .map_err(|error| error.to_string())?;
    network::checked_transport(output)
        .map_err(|message| format!("Could not clone repository:\n{message}"))?;
    Ok(target)
}

fn configure_source(
    git: &mut Command,
    source: &str,
    allowed_root: Option<&Path>,
) -> Result<std::ffi::OsString> {
    if let Some(source) = local_source(source)? {
        let path = fs::canonicalize(source).map_err(|error| match error.kind() {
            io::ErrorKind::NotFound => {
                "No repository found at this path. Check the source path and try again.".to_owned()
            }
            _ => format!("Could not open the local repository: {error}"),
        })?;
        if allowed_root.is_some_and(|root| !path.starts_with(root)) {
            return Err("Choose a local clone source inside the configured workspace root.".into());
        }
        git.env("GIT_ALLOW_PROTOCOL", "file");
        Ok(path.into_os_string())
    } else {
        let protocol = remote_protocol(source)?;
        network::noninteractive_transport(git);
        git.env(
            "GIT_ALLOW_PROTOCOL",
            if protocol == "http" {
                "http:https"
            } else {
                protocol
            },
        );
        Ok(source.into())
    }
}

fn local_source(source: &str) -> Result<Option<PathBuf>> {
    if Path::new(source).is_absolute() {
        return Ok(Some(PathBuf::from(source)));
    }
    let Some(location) = source.strip_prefix("file://") else {
        return Ok(None);
    };
    let path = if location.starts_with('/') {
        location
    } else {
        location
            .strip_prefix("localhost")
            .filter(|path| path.starts_with('/'))
            .ok_or("A file URL must refer to a local absolute path.")?
    };
    if path.contains(['?', '#']) {
        return Err("Use a file URL without a query or fragment.".into());
    }
    let path = decode(&path.replace('+', "%2B")).map_err(|_| "Invalid file URL path.")?;
    #[cfg(windows)]
    let path = path.strip_prefix('/').unwrap_or(&path);
    let path = PathBuf::from(path);
    if !path.is_absolute() {
        return Err("A file URL must refer to a local absolute path.".into());
    }
    Ok(Some(path))
}

fn remote_protocol(source: &str) -> Result<&str> {
    let invalid = || {
        "Enter an HTTP, HTTPS, SSH, Git or local file URL, an SSH host:path source, or an absolute local path."
            .to_owned()
    };
    if source.is_empty()
        || source.starts_with('-')
        || source.contains('\\')
        || source
            .chars()
            .any(|character| character.is_whitespace() || character.is_control())
    {
        return Err(invalid());
    }
    if let Some((protocol, location)) = source.split_once("://") {
        if !matches!(protocol, "http" | "https" | "ssh" | "git") {
            return Err(invalid());
        }
        let authority = location.split(['/', '?', '#']).next().unwrap_or_default();
        let host = authority
            .rsplit_once('@')
            .map_or(authority, |(_, host)| host);
        if host.is_empty() || host.starts_with('-') {
            return Err(invalid());
        }
        return Ok(protocol);
    }
    let (authority, path) = source.split_once(':').ok_or_else(invalid)?;
    let (authority, path) = if authority.contains('[') {
        let (host, path) = source.split_once("]:").ok_or_else(invalid)?;
        (&source[..host.len() + 1], path)
    } else {
        (authority, path)
    };
    let host = authority
        .rsplit_once('@')
        .map_or(authority, |(_, host)| host);
    if host.is_empty()
        || host.starts_with('-')
        || host.contains('/')
        || path.is_empty()
        || path.starts_with(':')
    {
        return Err(invalid());
    }
    Ok("ssh")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn clone_validation_identifies_the_field_to_correct() {
        let parent = env::temp_dir();
        let missing = parent.join(format!("branchwork-missing-{}", std::process::id()));
        let missing = missing.to_str().unwrap();
        assert!(clone_repository(missing, parent.to_str().unwrap(), None)
            .unwrap_err()
            .starts_with("New checkout path: "));
        let error = clone_repository(missing, missing, None).unwrap_err();
        assert!(error.starts_with("Git URL or source path: No repository found"));
        for source in ["https://", "relative/path", "file://other/folder"] {
            assert!(clone_repository(source, missing, None)
                .unwrap_err()
                .starts_with("Git URL or source path: "));
        }
    }
}
