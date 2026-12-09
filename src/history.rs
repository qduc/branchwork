use super::{cmd, full_oid, json, read_cancellable_git_stream, run, strings, GitRead, Request, Result};
use std::{
    collections::{hash_map::DefaultHasher, VecDeque},
    fs,
    hash::{Hash, Hasher},
    io::BufRead,
    path::Path,
    sync::{Arc, Mutex},
};

const PAGE_SIZE: usize = 100;
const WINDOW_PAGES: usize = 4;
const CACHE_PAGES: usize = 32;
const SEARCH_CACHE_PAGES: usize = 16;
const CACHE_PAGE_BYTES: usize = 128 * 1024;
const PREFETCH_BYTES: usize = 512 * 1024;
const STALE_CURSOR: &str = "History changed. Refresh to restart from the first page.";
pub(crate) const FORMAT: &str = "--format=%H%x00%P%x00%s%x00%an%x00%cI%x00%D";

pub(crate) fn row_json(row: &[&str]) -> String {
    render_row(row, row[5], 0)
}

fn render_row(row: &[&str], refs: &str, hidden_refs: usize) -> String {
    let parents = row[1]
        .split_whitespace()
        .map(str::to_owned)
        .collect::<Vec<_>>();
    format!(
        "{{\"id\":{},\"parents\":{},\"subject\":{},\"author\":{},\"date\":{},\"refs\":{},\"hiddenRefs\":{hidden_refs}}}",
        json(row[0]),
        strings(&parents),
        json(row[2]),
        json(row[3]),
        json(row[4]),
        json(refs)
    )
}

fn fingerprint(repo: &Path, args: &[&str], query: &str) -> Result<String> {
    let refs = run(
        repo,
        &[
            "for-each-ref",
            "--format=%(objectname) %(refname) %(symref)",
        ],
    )?;
    let head = run(repo, &["rev-parse", "--verify", "HEAD"]).unwrap_or_default();
    let head_ref = run(repo, &["symbolic-ref", "-q", "HEAD"]).unwrap_or_default();
    let mut hasher = DefaultHasher::new();
    (repo, args, query, refs, head, head_ref).hash(&mut hasher);
    let git_dir = run(repo, &["rev-parse", "--path-format=absolute", "--git-common-dir"])?;
    let git_dir = Path::new(git_dir.strip_suffix('\n').unwrap_or(&git_dir));
    for name in ["shallow", "info/grafts"] {
        fs::read(git_dir.join(name)).ok().hash(&mut hasher);
    }
    Ok(format!("{:016x}", hasher.finish()))
}

#[derive(Clone)]
struct CachedPage {
    rows: Arc<str>,
    offset: usize,
    next: Option<usize>,
    located: Option<String>,
}

type PageQueue = VecDeque<(String, CachedPage)>;

#[derive(Default)]
pub(super) struct Cache {
    history: PageQueue,
    searches: PageQueue,
}

impl Cache {
    fn pages(&mut self, sequential: bool) -> &mut PageQueue {
        if sequential { &mut self.history } else { &mut self.searches }
    }

    fn get(&mut self, scope: &str, offset: usize, locate: &str, sequential: bool) -> Option<CachedPage> {
        let pages = self.pages(sequential);
        let index = pages.iter().position(|(key, page)| key == scope && if locate.is_empty() {
            page.offset == offset
        } else {
            page.located.as_deref().is_some_and(|id| id.eq_ignore_ascii_case(locate))
        })?;
        let entry = pages.remove(index)?;
        let page = entry.1.clone();
        pages.push_back(entry);
        Some(page)
    }

    fn insert(&mut self, scope: &str, mut page: CachedPage, sequential: bool) {
        if page.rows.len() > CACHE_PAGE_BYTES { return; }
        let pages = self.pages(sequential);
        if let Some(index) = pages.iter().position(|(key, existing)| key == scope && existing.offset == page.offset) {
            if let Some((_, replaced)) = pages.remove(index) {
                page.located = page.located.or(replaced.located);
            }
        }
        pages.push_back((scope.to_owned(), page));
        let limit = if sequential { CACHE_PAGES } else { SEARCH_CACHE_PAGES };
        if pages.len() > limit { pages.pop_front(); }
    }
}

impl CachedPage {
    fn response(&self, scope: &str, sequential: bool, indexed: bool) -> String {
        let cursor_at = |n| json(&format!("{scope}:{n}"));
        let next = self.next.map_or_else(|| "null".to_owned(), cursor_at);
        let previous = if sequential && self.offset > PAGE_SIZE {
            cursor_at(self.offset - PAGE_SIZE)
        } else { "null".into() };
        let position = if indexed {
            let current = if self.offset == 0 { "null".into() } else { cursor_at(self.offset) };
            format!(",\"found\":true,\"page\":{},\"cursor\":{current}", self.offset / PAGE_SIZE)
        } else { String::new() };
        format!(
            "{{\"rows\":[{}],\"nextCursor\":{next},\"previousCursor\":{previous}{position}}}",
            self.rows
        )
    }
}

pub(super) fn page(
    repo: &Path, args: &[&str], request: &Request, cache: &Mutex<Cache>, process: Option<&GitRead>,
) -> Result<String> {
    let param = |key| request.query.get(key).map(String::as_str).unwrap_or("");
    let query = param("q").trim().to_lowercase();
    let (cursor, locate, number) = (param("cursor"), param("locate"), param("page"));
    let untracked = GitRead::default();
    let process = process.unwrap_or(&untracked);
    process.check()?;
    if !locate.is_empty() && (!full_oid(locate) || !query.is_empty() || !cursor.is_empty() || !number.is_empty()) {
        return Err("Choose a full commit ID in history without a text search.".into());
    }
    if !number.is_empty() && (!query.is_empty() || !cursor.is_empty()) {
        return Err("Choose a history page without a text search.".into());
    }
    let scope = fingerprint(repo, args, &query)?;
    let offset = if !number.is_empty() {
        number.parse::<usize>().ok().and_then(|page| page.checked_sub(1))
            .and_then(|page| page.checked_mul(PAGE_SIZE))
            .filter(|&offset| offset <= i32::MAX as usize).ok_or("Invalid history page.")?
    } else if cursor.is_empty() {
        0
    } else {
        let (cursor_scope, offset) = cursor.split_once(':').ok_or("Invalid history cursor.")?;
        if cursor_scope != scope {
            return Err(STALE_CURSOR.into());
        }
        offset
            .parse::<usize>()
            .ok()
            .filter(|&n| n > 0 && n <= i32::MAX as usize)
            .ok_or("Invalid history cursor.")?
    };

    let indexed = !number.is_empty() || !locate.is_empty();
    let sequential = query.is_empty();
    let windowed = sequential && offset % PAGE_SIZE == 0;
    if windowed || !sequential {
        if let Some(page) = cache.lock().ok().and_then(|mut cache| cache.get(&scope, offset, locate, sequential)) {
            return Ok(page.response(&scope, sequential, indexed));
        }
    }
    // Start one page earlier so immediate backtracking after a deep jump
    // reuses the same Git walk as forward paging.
    let start = if windowed { offset.saturating_sub(PAGE_SIZE) } else { offset };
    let capacity = if windowed { WINDOW_PAGES * PAGE_SIZE + offset - start } else { PAGE_SIZE };
    let skip = format!("--skip={start}");
    let limit = format!("--max-count={}", capacity + 1);
    let mut git = cmd(repo);
    git.args(["log", "--topo-order", "-z", "--decorate=short", FORMAT, &skip]);
    let limited = sequential && locate.is_empty();
    if limited { git.arg(&limit); }
    let page = read_cancellable_git_stream(git.args(args), None, process, |stdout| {
        let page = read_page(stdout, &query, locate, start, capacity, PAGE_SIZE + offset - start)?;
        let stopped = page.next.is_some();
        Ok((page, stopped))
    })?;
    let same_history = fingerprint(repo, args, &query)? == scope;
    if !same_history && (offset != 0 || indexed || windowed) { return Err(STALE_CURSOR.into()); }
    if !page.found { return Ok("{\"found\":false}".into()); }
    if !windowed {
        let page = CachedPage { rows:page.rows.join(",").into(), offset:page.offset, next:page.next, located:None };
        let response = page.response(&scope, sequential, indexed);
        // A first search page can still be shown if refs changed while it was read.
        // Its old cursor will trigger recovery, and the transient rows stay out of the cache.
        if !sequential && same_history {
            if let Ok(mut cache) = cache.lock() { cache.insert(&scope, page, false); }
        }
        return Ok(response);
    }
    let target = if locate.is_empty() { offset } else { page.offset };
    let mut pages = Vec::with_capacity(WINDOW_PAGES + 1);
    if let Some((offset, rows)) = page.previous {
        pages.push(CachedPage { rows:rows.join(",").into(), offset, next:Some(page.offset), located:None });
    }
    let count = page.rows.len();
    for (index, rows) in page.rows.chunks(PAGE_SIZE).enumerate() {
        let consumed = index * PAGE_SIZE + rows.len();
        let next = if consumed < count { Some(page.offset + consumed) } else { page.next };
        let offset = page.offset + index * PAGE_SIZE;
        let located = (offset == target && !locate.is_empty()).then(|| locate.to_owned());
        pages.push(CachedPage { rows:rows.join(",").into(), offset, next, located });
    }
    let result = pages.iter().find(|page| page.offset == target).map(|page| page.response(&scope, true, indexed));
    if let Ok(mut cache) = cache.lock() {
        for page in pages { cache.insert(&scope, page, true); }
    }
    Ok(result.unwrap_or_else(|| {
        if indexed { "{\"found\":false}".into() } else { "{\"rows\":[],\"nextCursor\":null}".into() }
    }))
}

struct HistoryPage {
    rows: Vec<String>,
    offset: usize,
    next: Option<usize>,
    found: bool,
    previous: Option<(usize, Vec<String>)>,
}

fn read_page(
    mut stdout: impl BufRead,
    query: &str,
    locate: &str,
    mut offset: usize,
    capacity: usize,
    required: usize,
) -> Result<HistoryPage> {
    let mut buffers: [Vec<u8>; 6] = std::array::from_fn(|_| Vec::new());
    let mut searchable = String::new();
    let mut bytes = 0;
    let mut page = HistoryPage { rows: Vec::with_capacity(capacity), offset, next: None, found: locate.is_empty(), previous: None };
    loop {
        let mut row = [""; 6];
        for (index, (buffer, field)) in buffers.iter_mut().zip(row.iter_mut()).enumerate() {
            buffer.clear();
            let bytes = stdout.read_until(0, buffer).map_err(|e| e.to_string())?;
            if index == 0 && bytes == 0 {
                return Ok(page);
            }
            if buffer.pop() != Some(0) {
                return Err("Incomplete Git history output.".into());
            }
            *field = std::str::from_utf8(buffer).map_err(|_| "This view requires UTF-8 text.")?;
        }
        offset += 1;
        if !query.is_empty() {
            searchable.clear();
            searchable.push_str(row[2]);
            for field in [row[3], row[0], row[5]] {
                searchable.push(' ');
                searchable.push_str(field);
            }
            let matches = if searchable.is_ascii() {
                searchable.make_ascii_lowercase();
                searchable.contains(query)
            } else {
                searchable.to_lowercase().contains(query)
            };
            if !matches {
                continue;
            }
        }
        // Start the next page at this lookahead match, skipping intervening misses.
        if page.found && (page.rows.len() == capacity || page.rows.len() >= required
            && page.rows.len() % PAGE_SIZE == 0 && bytes >= PREFETCH_BYTES) {
            page.next = Some(offset - 1);
            return Ok(page);
        }
        if !page.found && page.rows.len() == PAGE_SIZE {
            let mut reusable = page.previous.take().map(|(_, rows)| rows).unwrap_or_else(|| Vec::with_capacity(capacity));
            reusable.clear();
            let previous = std::mem::replace(&mut page.rows, reusable);
            page.previous = Some((page.offset, previous));
            page.offset = offset - 1;
            bytes = 0;
        }
        page.found |= row[0].eq_ignore_ascii_case(locate);
        let decorations = row[5];
        // Search the full decoration above, then bound what the log sends to
        // the renderer. Branch actions use the separate branch catalog.
        let rendered = if let Some((boundary, _)) = decorations.match_indices(", ").nth(7) {
            let hidden = decorations[boundary..].matches(", ").count();
            render_row(&row, &decorations[..boundary], hidden)
        } else {
            row_json(&row)
        };
        bytes += rendered.len();
        page.rows.push(rendered);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn search_pages_are_bounded_without_evicting_history() {
        let mut cache = Cache::default();
        let page = CachedPage { rows: "".into(), offset: 0, next: None, located: None };
        cache.insert("history", page.clone(), true);
        for query in 0..SEARCH_CACHE_PAGES + 1 {
            cache.insert(&query.to_string(), page.clone(), false);
        }
        assert!(cache.get("history", 0, "", true).is_some());
        assert!(cache.get("0", 0, "", false).is_none());
        assert!(cache.get("1", 0, "", false).is_some());
        assert_eq!(cache.searches.len(), SEARCH_CACHE_PAGES);
    }
}
