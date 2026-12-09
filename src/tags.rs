use super::*;
use std::{collections::hash_map::DefaultHasher, hash::{Hash, Hasher}};

const PAGE_SIZE: usize = 50;

struct TagRef {
    name: String,
    object: String,
}

fn legacy(repo: &Path) -> Result<Response> {
    let data = run(repo, &["for-each-ref", "--sort=-creatordate",
        "--format=%(refname:lstrip=2)%00%(objecttype)%00%(objectname)%00%(*objecttype)%00%(*objectname)%00%(subject)",
        "refs/tags"])?;
    let mut tags = Vec::new();
    for line in data.lines() {
        let fields: Vec<_> = line.splitn(6, '\0').collect();
        let [name, kind, object, target_kind, target, subject] = fields.as_slice() else { continue; };
        let id = match (*kind, *target_kind) {
            ("commit", _) => object,
            ("tag", "commit") => target,
            _ => continue,
        };
        tags.push(format!("{{\"name\":{},\"id\":{},\"subject\":{}}}", json(name), json(id), json(subject)));
    }
    Ok(answer(JSON, format!("[{}]", tags.join(","))))
}

enum Order { Recent, Version, Name }

impl Order {
    fn from_query(value: &str) -> Result<Self> {
        match value {
            "" | "recent" => Ok(Self::Recent), "version" => Ok(Self::Version), "name" => Ok(Self::Name),
            _ => Err("Choose a tag sort order.".into()),
        }
    }

    fn flag(&self) -> &str {
        match self {
            Self::Recent => "--sort=-creatordate", Self::Version => "--sort=-version:refname",
            Self::Name => "--sort=refname",
        }
    }
}

fn page(repo: &Path, r: &Request) -> Result<Response> {
    let param = |name| r.query.get(name).map(String::as_str).unwrap_or("");
    let order = Order::from_query(param("sort"))?;
    let typed = param("q").trim();
    let query = typed.to_lowercase();
    let exact = param("match") == "exact";
    let at = param("at");
    if !at.is_empty() && !full_oid(at) { return Err("Choose a commit to find its tags.".into()); }
    let offset = if param("offset").is_empty() { 0 } else {
        param("offset").parse::<usize>().ok().filter(|offset| offset % PAGE_SIZE == 0)
            .ok_or("Invalid tag page.")?
    };
    let points_at = format!("--points-at={at}");
    let mut git = cmd(repo);
    git.args(["for-each-ref", "--sort=refname", order.flag(), "--format=%(refname:lstrip=2)%00%(objectname)"]);
    if !at.is_empty() { git.arg(&points_at); }
    git.arg("refs/tags");
    let (mut items, same_name, total, matches, version) = read_git_stream(&mut git, None, |stdout| {
        let mut items = Vec::with_capacity(PAGE_SIZE);
        let mut same_name = None;
        let mut count = 0;
        let mut matches = 0;
        let mut hash = DefaultHasher::new();
        (repo, typed, exact, at, order.flag()).hash(&mut hash);
        let mut page_start = 0;
        for row in stdout.lines() {
            let row = row.map_err(|error| error.to_string())?;
            let (name, object) = row.split_once('\0').ok_or("Invalid Git tag record.")?;
            row.hash(&mut hash);
            count += 1;
            if !query.is_empty() {
                let lower = name.to_lowercase();
                let matches = if exact { lower == query } else { lower.contains(&query) };
                if !matches { continue; }
                if !exact && name == typed { same_name = Some(TagRef { name: name.to_owned(), object: object.to_owned() }); }
            }
            // Keep only the requested page. If it no longer exists after
            // removals, keep the last available page to clamp the offset.
            if matches <= offset && matches % PAGE_SIZE == 0 {
                page_start = matches;
                items.clear();
            }
            if matches - page_start < PAGE_SIZE {
                items.push(TagRef { name: name.to_owned(), object: object.to_owned() });
            }
            matches += 1;
        }
        Ok(((items, same_name, count, matches, format!("{:016x}", hash.finish())), false))
    })?;
    if !param("version").is_empty() && param("version") != version {
        return Ok(answer(JSON, "{\"changed\":true}".into()));
    }
    let actual = offset.min(matches.saturating_sub(1) / PAGE_SIZE * PAGE_SIZE);
    let page_len = items.len();
    let exact_index = same_name.map(|tag| {
        items.iter().position(|item| item.name == tag.name).unwrap_or_else(|| {
            items.push(tag);
            page_len
        })
    });
    let mut rows = Vec::new();
    if !items.is_empty() {
        let spec = items.iter().map(|tag| format!("{}^{{commit}}\n", tag.object)).collect::<String>();
        let ids = with_input(repo, &["cat-file", "--batch-check=%(objectname)"], spec.as_bytes())?;
        let mut ids = ids.lines();
        for item in items.drain(..) {
            let id = ids.next().filter(|id| full_oid(id));
            rows.push(format!("{{\"name\":{},\"id\":{}}}", json(&item.name),
                id.map_or("null".into(), json)));
        }
    }
    let exact_row = exact_index.and_then(|index| rows.get(index)).map(String::as_str).unwrap_or("null");
    Ok(answer(JSON, format!(
        "{{\"items\":[{}],\"exact\":{exact_row},\"total\":{total},\"matches\":{matches},\"offset\":{actual},\"version\":{}}}",
        rows[..page_len].join(","), json(&version),
    )))
}

pub(super) fn handle(repo: &Path, r: &Request) -> Result<Response> {
    match r.query.get("mode").map(String::as_str) {
        None => legacy(repo),
        Some("count") => {
            let mut command = cmd(repo);
            command.args(["for-each-ref", "--format=%(refname)", "refs/tags"]);
            let count = read_git_stream(&mut command, None, |stdout| {
                let count = stdout.lines().try_fold(0usize, |count, line| line.map(|_| count+1))
                    .map_err(|error| error.to_string())?;
                Ok((count, false))
            })?;
            Ok(answer(JSON, format!("{{\"total\":{count}}}")))
        }
        Some("page") => page(repo, r),
        _ => Err("Choose a tag view.".into()),
    }
}
