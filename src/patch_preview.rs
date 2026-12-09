use super::*;

const PREVIEW_BYTES: usize = 256 * 1024;
const UTF8_ERROR: &str = "This view requires UTF-8 text.";

pub(super) fn requested(request: &Request) -> bool {
    request
        .query
        .get("preview")
        .is_some_and(|value| value == "1")
}

pub(super) fn response(text: &str, abbreviated: bool, with_token: bool) -> Response {
    let token = if with_token && !abbreviated {
        json(&patch_token(text))
    } else {
        "null".into()
    };
    answer(
        JSON,
        format!(
            "{{\"text\":{},\"abbreviated\":{abbreviated},\"token\":{token}}}",
            json(text)
        ),
    )
}

fn normalize_dash_header(text: &str) -> String {
    // Git accepts "./-" as a filename rather than stdin. Git apply expects a normalized path.
    text.replacen("diff --git a/./- b/./-\n", "diff --git a/- b/-\n", 1)
        .replacen("+++ b/./-\n", "+++ b/-\n", 1)
}

pub(super) fn read_full(repo: &Path, args: &[&str], untracked: bool) -> Result<String> {
    let output = cmd(repo)
        .args(args)
        .output()
        .map_err(|error| error.to_string())?;
    if untracked && output.status.code() == Some(1) && !output.stdout.is_empty() {
        let patch = String::from_utf8(output.stdout).map_err(|_| UTF8_ERROR)?;
        return Ok(if args.last() == Some(&"./-") {
            normalize_dash_header(&patch)
        } else {
            patch
        });
    }
    checked(output)
}

pub(super) fn bounded_output(repo: &Path, args: &[&str], limit: usize) -> Result<(Output, bool)> {
    let mut child = cmd(repo)
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|error| error.to_string())?;
    let mut stderr = child.stderr.take().unwrap();
    let diagnostics = thread::spawn(move || {
        let mut bytes = Vec::new();
        stderr.read_to_end(&mut bytes).map(|_| bytes)
    });
    let mut bytes = Vec::new();
    let read = child
        .stdout
        .take()
        .unwrap()
        .take((limit + 1) as u64)
        .read_to_end(&mut bytes);
    let abbreviated = bytes.len() > limit;
    if abbreviated || read.is_err() {
        let _ = child.kill();
    }
    let status = child.wait();
    let stderr = diagnostics
        .join()
        .map_err(|_| "Could not read Git diagnostics.")?
        .map_err(|error| error.to_string())?;
    read.map_err(|error| error.to_string())?;
    let status = status.map_err(|error| error.to_string())?;
    Ok((Output { status, stdout: bytes, stderr }, abbreviated))
}

pub(super) fn read(
    repo: &Path,
    args: &[&str],
    untracked: bool,
    with_token: bool,
) -> Result<Response> {
    let (output, abbreviated) = bounded_output(repo, args, PREVIEW_BYTES)?;
    let Output { status, stdout: mut bytes, stderr } = output;
    if !abbreviated
        && !(status.success() || untracked && status.code() == Some(1) && !bytes.is_empty())
    {
        return Err(String::from_utf8_lossy(&stderr).trim().into());
    }
    bytes.truncate(PREVIEW_BYTES);
    let text = match std::str::from_utf8(&bytes) {
        Ok(text) => text,
        Err(error) if abbreviated && error.error_len().is_none() => {
            std::str::from_utf8(&bytes[..error.valid_up_to()]).map_err(|_| UTF8_ERROR)?
        }
        Err(_) => return Err(UTF8_ERROR.into()),
    };
    if untracked && args.last() == Some(&"./-") {
        return Ok(response(
            &normalize_dash_header(text),
            abbreviated,
            with_token,
        ));
    }
    Ok(response(text, abbreviated, with_token))
}
