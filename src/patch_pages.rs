use super::*;
use std::{
    collections::hash_map::{DefaultHasher, RandomState},
    hash::{BuildHasher, Hash, Hasher},
    sync::OnceLock,
};

const PAGE_BYTES: usize = 64 * 1024;
const PAGE_LINES: usize = 250;
const INVALID_TEXT: &str = "This view requires UTF-8 text.";

struct Digest {
    hash: DefaultHasher,
    len: u64,
}

impl Digest {
    fn new() -> Self {
        static SEED: OnceLock<RandomState> = OnceLock::new();
        Self {
            hash: SEED.get_or_init(RandomState::new).build_hasher(),
            len: 0,
        }
    }

    fn update(&mut self, bytes: &[u8]) {
        for byte in bytes {
            self.hash.write_u8(*byte);
        }
        self.len += bytes.len() as u64;
    }

    fn token(self) -> String {
        format!("pg:{:016x}:{}", self.hash.finish(), self.len)
    }
}

pub(super) fn token(bytes: &[u8]) -> String {
    let mut digest = Digest::new();
    digest.update(bytes);
    digest.token()
}

pub(super) fn diff_token(repo: &Path, args: &[&str]) -> Result<String> {
    read_git_stream(cmd(repo).args(args), None, |mut stdout| {
        use std::io::BufRead;
        let mut digest = Digest::new();
        loop {
            let bytes = stdout.fill_buf().map_err(|error| error.to_string())?;
            if bytes.is_empty() { break; }
            digest.update(bytes);
            let length = bytes.len();
            stdout.consume(length);
        }
        Ok((digest.token(), false))
    })
}

#[derive(Clone, Default)]
struct Page {
    text: String,
    lines: usize,
    hunk_offset: usize,
    raw: bool,
    hunk: Option<(usize, String)>,
}

impl Page {
    fn fits(&self, text: &str, lines: usize) -> bool {
        self.text.len() + text.len() <= PAGE_BYTES && self.lines + lines <= PAGE_LINES
    }
}

struct Search {
    query: String,
    direction: i8,
    matched: usize,
    nearest: Option<(usize, Page)>,
    wrap: Option<(usize, Page)>,
}

impl Search {
    fn from_request(request: &Request) -> Result<Option<Self>> {
        let Some(query) = request.query.get("patchQuery").map(|query| query.trim()).filter(|query| !query.is_empty()) else {
            return Ok(None);
        };
        let direction = match request.query.get("patchDirection").map(String::as_str) {
            Some("-1") => -1,
            Some("1") => 1,
            Some("0") | None => 0,
            _ => return Err("Invalid patch search direction.".into()),
        };
        Ok(Some(Self { query: query.to_lowercase(), direction, matched: 0, nearest: None, wrap: None }))
    }

    fn observe(&mut self, number: usize, page: &Page, anchor: usize) {
        if !page.text.to_lowercase().contains(&self.query) { return; }
        self.matched += 1;
        if self.direction < 0 {
            if number < anchor { self.nearest = Some((number, page.clone())); }
            self.wrap = Some((number, page.clone()));
        } else {
            if self.wrap.is_none() { self.wrap = Some((number, page.clone())); }
            if self.nearest.is_none() && (number > anchor || (self.direction == 0 && number == anchor)) {
                self.nearest = Some((number, page.clone()));
            }
        }
    }
}

struct Listing {
    requested: usize,
    count: usize,
    selected: Option<Page>,
    combined: Page,
    header: String,
    raw_header: bool,
    search: Option<Search>,
}

impl Listing {
    fn emit(&mut self, page: Page) {
        if let Some(search) = &mut self.search { search.observe(self.count, &page, self.requested); }
        if self.count == self.requested {
            self.selected = Some(page);
        }
        self.count += 1;
    }

    fn flush_combined(&mut self) {
        if !self.combined.text.is_empty() {
            let page = std::mem::take(&mut self.combined);
            self.emit(page);
        }
    }

    fn finish_unit(&mut self, unit: Page, more: bool) {
        if unit.raw {
            if unit.hunk.is_none() {
                self.raw_header = true;
            }
            if !unit.text.is_empty() {
                self.emit(unit);
            }
        } else if let Some((index, _)) = unit.hunk {
            if !self.combined.fits(&unit.text, unit.lines) {
                self.flush_combined();
            }
            if self.combined.text.is_empty() {
                self.combined.hunk_offset = index;
            }
            self.combined.text.push_str(&unit.text);
            self.combined.lines += unit.lines;
        } else if more {
            self.header = unit.text;
        } else {
            self.emit(unit);
        }
    }

    fn add(&mut self, unit: &mut Page, text: &str) {
        if !unit.fits(text, 1) {
            self.flush_combined();
            let part = Page {
                raw: true,
                hunk: unit.hunk.clone(),
                text: std::mem::take(&mut unit.text),
                ..Page::default()
            };
            if part.hunk.is_none() {
                self.raw_header = true;
            }
            self.emit(part);
            unit.raw = true;
            unit.lines = 0;
        }
        unit.text.push_str(text);
        unit.lines += 1;
    }
}

// A Git diff line can exceed a page. Keep its fragments within the byte
// limit, with room to finish a UTF-8 character at the split.
fn fragment(reader: &mut impl BufRead, buffer: &mut Vec<u8>) -> Result<bool> {
    buffer.clear();
    let limit = PAGE_BYTES - 3;
    let count = (&mut *reader)
        .take(limit as u64)
        .read_until(b'\n', buffer)
        .map_err(|error| error.to_string())?;
    if count == 0 {
        return Ok(false);
    }
    loop {
        match std::str::from_utf8(buffer) {
            Ok(_) => return Ok(true),
            Err(error)
                if count == limit && buffer.len() < PAGE_BYTES && error.error_len().is_none() =>
            {
                let mut next = [0];
                reader.read_exact(&mut next).map_err(|_| INVALID_TEXT)?;
                buffer.push(next[0]);
            }
            Err(_) => return Err(INVALID_TEXT.into()),
        }
    }
}

fn visit_patch(
    mut stdout: impl BufRead,
    dash: bool,
    mut visit: impl FnMut(&str, bool),
) -> Result<String> {
    let mut digest = Digest::new();
    let mut buffer = Vec::new();
    let mut line_start = true;
    while fragment(&mut stdout, &mut buffer)? {
        let text = std::str::from_utf8(&buffer).map_err(|_| INVALID_TEXT)?;
        let text = if dash && line_start {
            match text {
                "diff --git a/./- b/./-\n" => "diff --git a/- b/-\n",
                "+++ b/./-\n" => "+++ b/-\n",
                _ => text,
            }
        } else {
            text
        };
        digest.update(text.as_bytes());
        visit(text, line_start);
        line_start = text.ends_with('\n');
    }
    Ok(digest.token())
}

fn scan(stdout: impl BufRead, requested: usize, dash: bool, search: Option<Search>) -> Result<(Listing, String)> {
    let mut listing = Listing {
        requested,
        count: 0,
        selected: None,
        combined: Page::default(),
        header: String::new(),
        raw_header: false,
        search,
    };
    let mut unit = Page::default();
    let mut hunk = 0;
    let token = visit_patch(stdout, dash, |text, line_start| {
        if line_start && text.starts_with("@@ ") {
            listing.finish_unit(std::mem::take(&mut unit), true);
            unit.hunk = Some((
                hunk,
                text.trim_end_matches('\n').chars().take(300).collect(),
            ));
            unit.raw = listing.raw_header;
            hunk += 1;
        }
        listing.add(&mut unit, text);
    })?;
    listing.finish_unit(unit, false);
    listing.flush_combined();
    Ok((listing, token))
}

pub(super) fn review_hunk(
    repo: &Path,
    args: &[&str],
    untracked: bool,
    index: usize,
    expected: &str,
) -> Result<String> {
    let dash = untracked && args.last() == Some(&"./-");
    read_git_stream(cmd(repo).args(args), untracked.then_some(1), |stdout| {
        let mut excerpt = String::new();
        let mut next_hunk = 0;
        let mut include = true;
        let mut files = 0;
        let actual = visit_patch(stdout, dash, |text, line_start| {
            if line_start && text.starts_with("diff --git ") {
                files += 1;
            }
            if line_start && text.starts_with("@@ ") {
                include = next_hunk == index;
                next_hunk += 1;
            }
            if include {
                excerpt.push_str(text);
            }
        })?;
        if actual != expected {
            return Err("This patch changed. Refresh and review the file again.".into());
        }
        if files != 1 {
            return Err("This action requires a single file patch.".into());
        }
        if index >= next_hunk {
            return Err("This patch has no such text hunk.".into());
        }
        Ok((excerpt, false))
    })
}

pub(super) fn requested(r: &Request) -> bool {
    r.query.contains_key("patchPage")
}

pub(super) fn read(repo: &Path, args: &[&str], r: &Request, untracked: bool) -> Result<Response> {
    if let Some(index) = r.query.get("copyHunk") {
        let index = index.parse().map_err(|_| "Invalid hunk number.")?;
        let text = review_hunk(repo, args, untracked, index, r.get("expectedPatch")?)?;
        return Ok(answer(JSON, format!("{{\"text\":{}}}", json(&text))));
    }
    let page = r
        .get("patchPage")?
        .parse::<usize>()
        .map_err(|_| "Invalid patch page.")?;
    let dash = untracked && args.last() == Some(&"./-");
    let search = Search::from_request(r)?;
    let snapshot = read_git_stream(cmd(repo).args(args), untracked.then_some(1), |stdout| {
        Ok((scan(stdout, page, dash, search)?, false))
    })?;
    render(r, snapshot)
}

pub(super) fn empty(r: &Request) -> Result<Response> {
    let page = r
        .get("patchPage")?
        .parse::<usize>()
        .map_err(|_| "Invalid patch page.")?;
    render(r, scan(io::empty(), page, false, Search::from_request(r)?)?)
}

fn render(r: &Request, (mut listing, token): (Listing, String)) -> Result<Response> {
    if r.query
        .get("expectedPatch")
        .is_some_and(|expected| expected != &token)
    {
        return Err("This patch changed. Reload it from the first page.".into());
    }
    let matched = listing.search.as_ref().map(|search| search.matched);
    let found = listing.search.take().and_then(|search| search.nearest.or(search.wrap));
    let (page, result) = found.or_else(|| listing.selected.take().map(|page| (listing.requested, page)))
        .ok_or("This patch page no longer exists. Return to the first page.")?;
    let text = if result.raw || listing.header.is_empty() {
        result.text
    } else {
        listing.header + &result.text
    };
    let (hunk, label) = result.hunk.map_or_else(
        || ("null".into(), "null".into()),
        |(index, label)| (index.to_string(), json(&label)),
    );
    let next = page + 1 < listing.count;
    let mut view = DefaultHasher::new();
    (&text, result.hunk_offset, result.raw).hash(&mut view);
    let page_fingerprint = view.finish();
    let search = matched.map_or_else(String::new, |count| format!(",\"matchingPages\":{count}"));
    Ok(answer(
        JSON,
        format!(
            concat!(
                "{{\"text\":{},\"page\":{},\"pages\":{},\"next\":{},\"token\":{},\"pageFingerprint\":\"{:016x}\",",
                "\"hunkOffset\":{},\"raw\":{},\"hunk\":{},\"label\":{}{}}}"
            ),
            json(&text),
            page,
            listing.count,
            next,
            json(&token),
            page_fingerprint,
            result.hunk_offset,
            result.raw,
            hunk,
            label,
            search
        ),
    ))
}
