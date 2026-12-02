//! GitHub for the PR tab (W10), through the user's `gh` CLI. `gh` owns auth
//! and picks the host (github.com or Enterprise) from the repo's remote;
//! Forge never stores tokens.

use std::path::Path;
use std::process::Command;
use std::time::Duration;

use serde::Serialize;
use serde_json::Value;
use ts_rs::TS;

const READ: Duration = Duration::from_secs(15);
const WRITE: Duration = Duration::from_secs(60);
const NOT_GITHUB: [&str; 3] = ["gitlab.com", "bitbucket.org", "dev.azure.com"];

#[derive(Debug, Clone, Default, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct GhStatus {
    pub installed: bool,
    pub host: Option<String>,
    pub logged_in: bool,
    /// `owner/name`
    pub repo: Option<String>,
    /// Why there's no GitHub info ("No remote", "Not a GitHub remote (…)").
    pub reason: Option<String>,
    /// github.com, *.ghe.com, or a host `gh` already has configured. An
    /// unknown host may still be Enterprise; the UI offers "sign in anyway".
    pub known_host: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[ts(export)]
pub enum PrState {
    Open,
    Draft,
    Merged,
    Closed,
}

#[derive(Debug, Clone, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct Check {
    pub name: String,
    /// pass | fail | pending | skipping | cancel
    pub bucket: String,
    pub link: String,
    #[ts(type = "number | null")]
    pub duration_secs: Option<u64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct Review {
    pub author: String,
    pub state: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct PullRequest {
    #[ts(type = "number")]
    pub number: u64,
    pub title: String,
    pub url: String,
    pub state: PrState,
    pub head: String,
    pub base: String,
    pub author: String,
    #[ts(type = "number")]
    pub additions: u64,
    #[ts(type = "number")]
    pub deletions: u64,
    #[ts(type = "number")]
    pub changed_files: u64,
    pub review_decision: Option<String>,
    pub updated_at: String,
    pub checks: Vec<Check>,
    pub reviews: Vec<Review>,
}

#[derive(Debug, Clone, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct PrSummary {
    #[ts(type = "number")]
    pub number: u64,
    pub title: String,
    pub url: String,
    pub state: PrState,
    pub updated_at: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct ReviewComment {
    #[ts(type = "number")]
    pub id: u64,
    pub author: String,
    pub path: String,
    #[ts(type = "number | null")]
    pub line: Option<u64>,
    pub body: String,
    pub url: String,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct BranchInfo {
    /// None when HEAD is detached.
    pub branch: Option<String>,
    /// The remote's default branch (e.g. "main"), when known.
    pub base: Option<String>,
    #[ts(type = "number")]
    pub ahead: u64,
    pub has_upstream: bool,
}

/// `(host, owner/name)` from a git remote URL (ssh, scp-style or https).
pub fn parse_remote(url: &str) -> Option<(String, String)> {
    let url = url.trim().trim_end_matches('/');
    let url = url.strip_suffix(".git").unwrap_or(url);
    let (host, path) = if let Some(rest) = url.split_once("://").map(|(_, r)| r) {
        // ssh://git@host:port/owner/name or https://host/owner/name
        let rest = rest.rsplit_once('@').map(|(_, r)| r).unwrap_or(rest);
        let (host_port, path) = rest.split_once('/')?;
        (host_port.split(':').next()?.to_string(), path.to_string())
    } else {
        // git@host:owner/name
        let rest = url.rsplit_once('@').map(|(_, r)| r).unwrap_or(url);
        let (host, path) = rest.split_once(':')?;
        (host.to_string(), path.to_string())
    };
    let parts: Vec<&str> = path.split('/').filter(|p| !p.is_empty()).collect();
    (parts.len() == 2 && !host.is_empty()).then(|| (host, format!("{}/{}", parts[0], parts[1])))
}

struct Out {
    ok: bool,
    stdout: String,
    stderr: String,
}

fn gh_run(folder: &Path, gh: &Path, args: &[&str], timeout: Duration) -> Option<Out> {
    let mut cmd = Command::new(gh);
    cmd.args(args)
        .current_dir(folder)
        .env("PATH", crate::env::login_path())
        .env("GH_PROMPT_DISABLED", "1")
        .env("GH_NO_UPDATE_NOTIFIER", "1")
        .env("NO_COLOR", "1");
    let (ok, stdout, stderr) = crate::env::run_with_timeout(&mut cmd, timeout)?;
    Some(Out {
        ok,
        stdout: String::from_utf8_lossy(&stdout).into_owned(),
        stderr,
    })
}

fn git_out(folder: &Path, args: &[&str]) -> Option<String> {
    let mut cmd = Command::new("git");
    cmd.arg("-C")
        .arg(folder)
        .args(args)
        .env("PATH", crate::env::login_path())
        .env("GIT_TERMINAL_PROMPT", "0");
    crate::env::output_with_timeout(&mut cmd, READ)
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
}

fn origin_url(folder: &Path) -> Option<String> {
    git_out(folder, &["remote", "get-url", "origin"]).or_else(|| {
        let first = git_out(folder, &["remote"])?.lines().next()?.to_string();
        git_out(folder, &["remote", "get-url", &first])
    })
}

/// The real host behind an SSH host alias (`Host github-work` →
/// `HostName ghe.corp.com` in ~/.ssh/config), via `ssh -G`.
pub fn resolve_ssh_host(alias: &str, config: Option<&Path>) -> String {
    let normalize = |h: &str| {
        if h == "ssh.github.com" {
            "github.com".to_string()
        } else {
            h.to_string()
        }
    };
    let mut cmd = Command::new("ssh");
    cmd.arg("-G");
    if let Some(c) = config {
        cmd.arg("-F").arg(c);
    }
    cmd.arg(alias);
    let resolved =
        crate::env::output_with_timeout(&mut cmd, Duration::from_secs(3)).and_then(|out| {
            out.lines()
                .find_map(|l| l.strip_prefix("hostname "))
                .map(|h| h.trim().to_string())
        });
    normalize(resolved.as_deref().unwrap_or(alias))
}

/// Whether `gh` has this host configured (from `gh auth status`).
fn gh_known(folder: &Path, gh: &Path, host: &str) -> bool {
    gh_run(folder, gh, &["auth", "status"], READ).is_some_and(|o| {
        format!("{}\n{}", o.stdout, o.stderr)
            .split(char::is_whitespace)
            .any(|w| w == host)
    })
}

pub fn status(folder: &Path, gh: &Path) -> GhStatus {
    let mut s = GhStatus {
        installed: gh.is_file(),
        ..Default::default()
    };
    let Some(url) = origin_url(folder) else {
        s.reason = Some("No remote".into());
        return s;
    };
    let Some((raw_host, repo)) = parse_remote(&url) else {
        s.reason = Some("Can't read the remote URL".into());
        return s;
    };
    let is_ssh = !url.contains("://") || url.starts_with("ssh://");
    let host = if is_ssh {
        resolve_ssh_host(&raw_host, None)
    } else {
        raw_host
    };
    if NOT_GITHUB.contains(&host.as_str()) {
        s.reason = Some(format!("Not a GitHub remote ({host})"));
        return s;
    }
    s.host = Some(host.clone());
    s.repo = Some(repo);
    if !s.installed {
        return s;
    }
    s.logged_in =
        gh_run(folder, gh, &["auth", "status", "--hostname", &host], READ).is_some_and(|o| o.ok);
    s.known_host = host == "github.com"
        || host.ends_with(".ghe.com")
        || s.logged_in
        || gh_known(folder, gh, &host);
    if !s.known_host {
        s.reason = Some(format!(
            "Not a known GitHub host ({host}) — if it's GitHub Enterprise, sign in with gh"
        ));
    }
    s
}

/// Short, actionable messages for common `gh` failures.
fn friendly_gh_error(stderr: &str) -> String {
    let lower = stderr.to_lowercase();
    if lower.contains("saml") || lower.contains("sso") {
        return "Your GitHub token isn't authorized for this organization's SSO. Run `gh auth refresh` for this host (or authorize the token for SSO on GitHub), then Refresh.".into();
    }
    if lower.contains("rate limit") {
        return "GitHub's API rate limit was hit. Try again in a few minutes.".into();
    }
    if lower.contains("error connecting")
        || lower.contains("could not resolve")
        || lower.contains("connection refused")
        || lower.contains("timeout")
    {
        return "Can't reach GitHub. Check your connection or VPN, then Refresh.".into();
    }
    stderr
        .trim()
        .lines()
        .next()
        .unwrap_or("gh failed")
        .to_string()
}

fn str_of(v: &Value, k: &str) -> String {
    v[k].as_str().unwrap_or("").to_string()
}

fn state_of(v: &Value) -> PrState {
    match v["state"].as_str() {
        Some("MERGED") => PrState::Merged,
        Some("CLOSED") => PrState::Closed,
        _ if v["isDraft"].as_bool() == Some(true) => PrState::Draft,
        _ => PrState::Open,
    }
}

fn duration(started: &str, completed: &str) -> Option<u64> {
    let s = chrono::DateTime::parse_from_rfc3339(started).ok()?;
    let c = chrono::DateTime::parse_from_rfc3339(completed).ok()?;
    let secs = (c - s).num_seconds();
    (secs >= 0 && c.timestamp() > 0).then_some(secs as u64)
}

const PR_FIELDS: &str = "number,title,url,state,isDraft,headRefName,baseRefName,author,additions,deletions,changedFiles,reviewDecision,latestReviews,updatedAt";

/// The PR for the folder's current branch, or None.
pub fn pr_for_branch(folder: &Path, gh: &Path) -> Result<Option<PullRequest>, String> {
    // A detached HEAD has no branch, so no PR.
    if branch_info(folder).branch.is_none() {
        return Ok(None);
    }
    let out = gh_run(folder, gh, &["pr", "view", "--json", PR_FIELDS], READ)
        .ok_or("GitHub didn't answer in time. Refresh to try again.")?;
    if !out.ok {
        if out.stderr.contains("no pull requests found") {
            return Ok(None);
        }
        return Err(friendly_gh_error(&out.stderr));
    }
    let v: Value = serde_json::from_str(&out.stdout).map_err(|e| e.to_string())?;
    let number = v["number"].as_u64().unwrap_or(0);
    // `gh pr checks` exits non-zero while checks are pending; read stdout anyway.
    let checks = gh_run(
        folder,
        gh,
        &[
            "pr",
            "checks",
            &number.to_string(),
            "--json",
            "name,bucket,link,startedAt,completedAt",
        ],
        READ,
    )
    .and_then(|o| serde_json::from_str::<Vec<Value>>(&o.stdout).ok())
    .unwrap_or_default()
    .iter()
    .map(|c| Check {
        name: str_of(c, "name"),
        bucket: str_of(c, "bucket"),
        link: str_of(c, "link"),
        duration_secs: duration(&str_of(c, "startedAt"), &str_of(c, "completedAt")),
    })
    .collect();
    Ok(Some(PullRequest {
        number,
        title: str_of(&v, "title"),
        url: str_of(&v, "url"),
        state: state_of(&v),
        head: str_of(&v, "headRefName"),
        base: str_of(&v, "baseRefName"),
        author: v["author"]["login"].as_str().unwrap_or("").to_string(),
        additions: v["additions"].as_u64().unwrap_or(0),
        deletions: v["deletions"].as_u64().unwrap_or(0),
        changed_files: v["changedFiles"].as_u64().unwrap_or(0),
        review_decision: v["reviewDecision"]
            .as_str()
            .filter(|s| !s.is_empty())
            .map(str::to_string),
        updated_at: str_of(&v, "updatedAt"),
        checks,
        reviews: v["latestReviews"]
            .as_array()
            .into_iter()
            .flatten()
            .map(|r| Review {
                author: r["author"]["login"].as_str().unwrap_or("").to_string(),
                state: str_of(r, "state"),
            })
            .collect(),
    }))
}

pub fn recent_prs(folder: &Path, gh: &Path, limit: u32) -> Result<Vec<PrSummary>, String> {
    let out = gh_run(
        folder,
        gh,
        &[
            "pr",
            "list",
            "--state",
            "all",
            "--limit",
            &limit.to_string(),
            "--json",
            "number,title,url,state,isDraft,updatedAt",
        ],
        READ,
    )
    .ok_or("gh timed out")?;
    if !out.ok {
        return Err(out.stderr.trim().to_string());
    }
    let list: Vec<Value> = serde_json::from_str(&out.stdout).map_err(|e| e.to_string())?;
    Ok(list
        .iter()
        .map(|v| PrSummary {
            number: v["number"].as_u64().unwrap_or(0),
            title: str_of(v, "title"),
            url: str_of(v, "url"),
            state: state_of(v),
            updated_at: str_of(v, "updatedAt"),
        })
        .collect())
}

/// `(host, owner/name, number)` from a PR URL like
/// `https://host/owner/name/pull/57`.
fn parse_pr_url(url: &str) -> Option<(String, String, u64)> {
    let rest = url.split_once("://")?.1;
    let parts: Vec<&str> = rest.split('/').collect();
    match parts.as_slice() {
        [host, owner, name, "pull", n, ..] => {
            Some((host.to_string(), format!("{owner}/{name}"), n.parse().ok()?))
        }
        _ => None,
    }
}

/// Review comments for a PR, read from the PR's own repo (a fork's PR lives
/// in the parent repo, not the folder's origin).
pub fn review_comments(
    folder: &Path,
    gh: &Path,
    pr_url: &str,
) -> Result<Vec<ReviewComment>, String> {
    let (host, repo, number) = parse_pr_url(pr_url).ok_or("Can't read the pull request URL")?;
    let path = format!("repos/{repo}/pulls/{number}/comments");
    let out =
        gh_run(folder, gh, &["api", "--hostname", &host, &path], READ).ok_or("gh timed out")?;
    if !out.ok {
        return Err(friendly_gh_error(&out.stderr));
    }
    let list: Vec<Value> = serde_json::from_str(&out.stdout).map_err(|e| e.to_string())?;
    Ok(list
        .iter()
        .map(|c| ReviewComment {
            id: c["id"].as_u64().unwrap_or(0),
            author: c["user"]["login"].as_str().unwrap_or("").to_string(),
            path: str_of(c, "path"),
            line: c["line"].as_u64().or_else(|| c["original_line"].as_u64()),
            body: str_of(c, "body"),
            url: str_of(c, "html_url"),
        })
        .collect())
}

/// Opens a PR for the current branch. Returns its URL.
pub fn create_pr(
    folder: &Path,
    gh: &Path,
    title: &str,
    body: &str,
    draft: bool,
    base: Option<&str>,
) -> Result<String, String> {
    if title.trim().is_empty() {
        return Err("Give the pull request a title.".into());
    }
    let mut args = vec!["pr", "create", "--title", title, "--body", body];
    if draft {
        args.push("--draft");
    }
    if let Some(b) = base {
        args.extend(["--base", b]);
    }
    let out = gh_run(folder, gh, &args, WRITE).ok_or("gh timed out")?;
    if !out.ok {
        return Err(out.stderr.trim().to_string());
    }
    out.stdout
        .lines()
        .rev()
        .find(|l| l.starts_with("http"))
        .map(|l| l.trim().to_string())
        .ok_or_else(|| "gh didn't return the pull request URL".into())
}

pub fn branch_info(folder: &Path) -> BranchInfo {
    let branch = git_out(folder, &["symbolic-ref", "--short", "-q", "HEAD"]);
    let has_upstream = git_out(folder, &["rev-parse", "--abbrev-ref", "@{upstream}"]).is_some();
    let ahead = if has_upstream {
        git_out(folder, &["rev-list", "--count", "@{upstream}..HEAD"])
    } else {
        git_out(
            folder,
            &["rev-list", "--count", "HEAD", "--not", "--remotes"],
        )
    }
    .and_then(|n| n.parse().ok())
    .unwrap_or(0);
    let base = git_out(
        folder,
        &["symbolic-ref", "--short", "-q", "refs/remotes/origin/HEAD"],
    )
    .map(|r| r.trim_start_matches("origin/").to_string());
    BranchInfo {
        branch,
        base,
        ahead,
        has_upstream,
    }
}

/// Pushes the current branch, setting its upstream when it has none.
pub fn push(folder: &Path) -> Result<bool, String> {
    let info = branch_info(folder);
    let branch = info.branch.ok_or("Not on a branch (detached HEAD).")?;
    let mut cmd = Command::new("git");
    cmd.arg("-C")
        .arg(folder)
        .env("PATH", crate::env::login_path())
        .env("GIT_TERMINAL_PROMPT", "0");
    if info.has_upstream {
        cmd.arg("push");
    } else {
        cmd.args(["push", "-u", "origin", &branch]);
    }
    match crate::env::run_with_timeout(&mut cmd, WRITE) {
        Some((true, _, _)) => Ok(true),
        Some((false, _, err)) => Err(err.trim().to_string()),
        None => Err("Push timed out.".into()),
    }
}

/// Subjects of the commits on this branch that aren't on `base`, oldest
/// first (to prefill a pull request).
pub fn commits_since(folder: &Path, base: &str) -> Vec<String> {
    let range = format!("{base}..HEAD");
    git_out(folder, &["log", "--reverse", "--format=%s", &range])
        .map(|s| s.lines().map(str::to_string).collect())
        .unwrap_or_default()
}
