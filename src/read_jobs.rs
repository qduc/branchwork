use super::{GitRead, Request, Result};
use std::{
    collections::{HashMap, VecDeque},
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
};

const CANCELLED_REQUESTS: usize = 128;

type JobKey = (PathBuf, String);

pub(super) struct Jobs {
    state: Mutex<JobList>,
    cancel_message: &'static str,
}

#[derive(Default)]
struct JobList {
    running: HashMap<JobKey, Arc<GitRead>>,
    cancelled: VecDeque<JobKey>,
}

pub(super) struct Job<'a> {
    jobs: &'a Jobs,
    key: JobKey,
    process: Arc<GitRead>,
}

impl Jobs {
    pub(super) fn new(cancel_message: &'static str) -> Self {
        Self { state: Mutex::default(), cancel_message }
    }

    pub(super) fn for_request(&self, repo: &Path, request: &Request) -> Result<Option<Job<'_>>> {
        request.query.get("requestId").filter(|id| !id.is_empty()).map(|id| self.start(repo, id)).transpose()
    }

    fn key(repo: &Path, id: &str) -> Result<JobKey> {
        if id.len() != 32 || !id.bytes().all(|byte| byte.is_ascii_hexdigit()) {
            return Err("Invalid read request ID.".into());
        }
        Ok((repo.to_owned(), id.to_owned()))
    }

    fn start(&self, repo: &Path, id: &str) -> Result<Job<'_>> {
        let key = Self::key(repo, id)?;
        let mut jobs = self.state.lock().map_err(|_| "Read request registry failed.")?;
        if jobs.cancelled.contains(&key) {
            return Err(self.cancel_message.into());
        }
        if jobs.running.contains_key(&key) {
            return Err("Read request is already running.".into());
        }
        let process = Arc::new(GitRead::default());
        jobs.running.insert(key.clone(), Arc::clone(&process));
        Ok(Job { jobs: self, key, process })
    }

    pub(super) fn cancel(&self, repo: &Path, id: &str) -> Result<()> {
        let key = Self::key(repo, id)?;
        let process = {
            let mut jobs = self.state.lock().map_err(|_| "Read request registry failed.")?;
            // A cancellation may arrive before its request on a different connection.
            if !jobs.cancelled.contains(&key) {
                if jobs.cancelled.len() == CANCELLED_REQUESTS { jobs.cancelled.pop_front(); }
                jobs.cancelled.push_back(key.clone());
            }
            jobs.running.get(&key).cloned()
        };
        if let Some(process) = process { process.cancel(self.cancel_message); }
        Ok(())
    }
}

impl Job<'_> {
    pub(super) fn process(&self) -> &GitRead { &self.process }
}

impl Drop for Job<'_> {
    fn drop(&mut self) {
        if let Ok(mut jobs) = self.jobs.state.lock() { jobs.running.remove(&self.key); }
    }
}
