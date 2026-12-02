use std::path::{Path, PathBuf};
use std::process::Command;

use forge_core::github::{self, parse_remote, PrState};

fn sh(dir: &Path, args: &[&str]) {
    let out = Command::new("git")
        .arg("-C")
        .arg(dir)
        .args(args)
        .output()
        .unwrap();
    assert!(
        out.status.success(),
        "git {args:?}: {}",
        String::from_utf8_lossy(&out.stderr)
    );
}

struct Gh {
    dir: tempfile::TempDir,
}

impl Gh {
    fn new() -> Gh {
        let g = Gh {
            dir: tempfile::tempdir().unwrap(),
        };
        std::env::set_var("FAKE_GH_DIR", g.dir.path());
        std::env::set_var("FAKE_GH_ARGS", g.dir.path().join("args.log"));
        std::env::set_var("FAKE_GH_AUTH", "0");
        std::env::set_var("FAKE_GH_HOSTS", "github.com");
        g
    }
    fn bin(&self) -> PathBuf {
        PathBuf::from(format!("{}/tests/fake-gh.sh", env!("CARGO_MANIFEST_DIR")))
    }
    fn answer(&self, name: &str, json: &str) {
        std::fs::write(self.dir.path().join(name), json).unwrap();
    }
    fn args(&self) -> String {
        std::fs::read_to_string(self.dir.path().join("args.log")).unwrap_or_default()
    }
}

fn repo(remote: Option<&str>) -> tempfile::TempDir {
    let dir = tempfile::tempdir().unwrap();
    sh(dir.path(), &["init", "-q", "-b", "feat"]);
    sh(dir.path(), &["config", "user.name", "T"]);
    sh(dir.path(), &["config", "user.email", "t@example.com"]);
    std::fs::write(dir.path().join("a.txt"), "1\n").unwrap();
    sh(dir.path(), &["add", "-A"]);
    sh(dir.path(), &["commit", "-q", "-m", "one"]);
    if let Some(r) = remote {
        sh(dir.path(), &["remote", "add", "origin", r]);
    }
    dir
}

// The fake gh reads env vars, so these tests must not run in parallel.
static LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());

#[test]
fn remotes_parse_for_github_and_enterprise() {
    let cases = [
        ("git@github.com:o/r.git", Some(("github.com", "o/r"))),
        ("https://github.com/o/r", Some(("github.com", "o/r"))),
        ("https://github.com/o/r.git", Some(("github.com", "o/r"))),
        (
            "git@ghe.corp.com:team/app.git",
            Some(("ghe.corp.com", "team/app")),
        ),
        (
            "ssh://git@ghe.corp.com/team/app.git",
            Some(("ghe.corp.com", "team/app")),
        ),
        (
            "ssh://git@ghe.corp.com:2222/team/app.git",
            Some(("ghe.corp.com", "team/app")),
        ),
    ];
    for (url, want) in cases {
        let got = parse_remote(url);
        assert_eq!(
            got.as_ref().map(|(h, r)| (h.as_str(), r.as_str())),
            want,
            "{url}"
        );
    }
}

#[test]
fn non_github_remotes_and_missing_remote_explain_why() {
    let _l = LOCK.lock().unwrap();
    let gh = Gh::new();
    let s = github::status(repo(None).path(), &gh.bin());
    assert_eq!(s.reason.as_deref(), Some("No remote"));
    let s = github::status(repo(Some("git@gitlab.com:o/r.git")).path(), &gh.bin());
    assert_eq!(
        s.reason.as_deref(),
        Some("Not a GitHub remote (gitlab.com)")
    );
}

#[test]
fn gh_missing_reports_installed_false() {
    let s = github::status(
        repo(Some("git@github.com:o/r.git")).path(),
        Path::new("/nonexistent/gh"),
    );
    assert!(!s.installed);
}

#[test]
fn logged_out_names_the_host() {
    let _l = LOCK.lock().unwrap();
    let gh = Gh::new();
    std::env::set_var("FAKE_GH_AUTH", "1");
    let s = github::status(
        repo(Some("git@ghe.corp.com:team/app.git")).path(),
        &gh.bin(),
    );
    assert!(s.installed && !s.logged_in);
    assert_eq!(s.host.as_deref(), Some("ghe.corp.com"));
    assert_eq!(s.repo.as_deref(), Some("team/app"));
    assert!(
        gh.args().contains("auth status --hostname ghe.corp.com"),
        "{}",
        gh.args()
    );
}

#[test]
fn pr_for_branch_maps_fields_and_checks() {
    let _l = LOCK.lock().unwrap();
    let gh = Gh::new();
    gh.answer(
        "pr_view.json",
        r#"{"number":142,"title":"OAuth consent","url":"https://github.com/o/r/pull/142","state":"OPEN","isDraft":false,
            "headRefName":"feat","baseRefName":"main","author":{"login":"jp"},"additions":105,"deletions":3,"changedFiles":4,
            "reviewDecision":"CHANGES_REQUESTED","updatedAt":"2026-12-02T01:00:00Z",
            "latestReviews":[{"author":{"login":"sam"},"state":"CHANGES_REQUESTED"}]}"#,
    );
    gh.answer(
        "pr_checks.json",
        r#"[{"name":"test","bucket":"pass","link":"https://ci/1","startedAt":"2026-12-02T01:00:00Z","completedAt":"2026-12-02T01:02:05Z"},
            {"name":"lint","bucket":"pending","link":"https://ci/2","startedAt":"2026-12-02T01:00:00Z","completedAt":"0001-01-01T00:00:00Z"}]"#,
    );
    let pr = github::pr_for_branch(repo(Some("git@github.com:o/r.git")).path(), &gh.bin())
        .unwrap()
        .expect("a PR");
    assert_eq!((pr.number, pr.state), (142, PrState::Open));
    assert_eq!((pr.additions, pr.deletions, pr.changed_files), (105, 3, 4));
    assert_eq!(pr.review_decision.as_deref(), Some("CHANGES_REQUESTED"));
    assert_eq!(pr.reviews[0].author, "sam");
    assert_eq!(pr.checks.len(), 2);
    assert_eq!(pr.checks[0].duration_secs, Some(125));
    assert_eq!(pr.checks[1].bucket, "pending");
    assert_eq!(pr.checks[1].duration_secs, None);
}

#[test]
fn no_pr_is_none() {
    let _l = LOCK.lock().unwrap();
    let gh = Gh::new();
    let pr = github::pr_for_branch(repo(Some("git@github.com:o/r.git")).path(), &gh.bin()).unwrap();
    assert!(pr.is_none());
}

#[test]
fn draft_and_merged_states() {
    let _l = LOCK.lock().unwrap();
    let gh = Gh::new();
    gh.answer("pr_checks.json", "[]");
    let base = r#""number":1,"title":"t","url":"u","headRefName":"feat","baseRefName":"main","author":{"login":"a"},"additions":0,"deletions":0,"changedFiles":0,"reviewDecision":"","updatedAt":"x","latestReviews":[]"#;
    gh.answer(
        "pr_view.json",
        &format!(r#"{{{base},"state":"OPEN","isDraft":true}}"#),
    );
    let r = repo(Some("git@github.com:o/r.git"));
    assert_eq!(
        github::pr_for_branch(r.path(), &gh.bin())
            .unwrap()
            .unwrap()
            .state,
        PrState::Draft
    );
    gh.answer(
        "pr_view.json",
        &format!(r#"{{{base},"state":"MERGED","isDraft":false}}"#),
    );
    assert_eq!(
        github::pr_for_branch(r.path(), &gh.bin())
            .unwrap()
            .unwrap()
            .state,
        PrState::Merged
    );
}

#[test]
fn create_pr_passes_title_body_draft_base() {
    let _l = LOCK.lock().unwrap();
    let gh = Gh::new();
    let url = github::create_pr(
        repo(Some("git@github.com:o/r.git")).path(),
        &gh.bin(),
        "Add consent page",
        "Body text",
        true,
        Some("main"),
    )
    .unwrap();
    assert_eq!(url, "https://github.com/o/r/pull/143");
    let args = gh.args();
    assert!(
        args.contains("pr create --title Add consent page --body Body text --draft --base main"),
        "{args}"
    );
}

#[test]
fn review_comments_use_the_api_for_the_repo_and_host() {
    let _l = LOCK.lock().unwrap();
    let gh = Gh::new();
    gh.answer(
        "api.json",
        r#"[{"id":7,"user":{"login":"sam"},"path":"app/route.ts","line":12,"original_line":10,"body":"Use the shared client","html_url":"https://github.com/o/r/pull/142#discussion_r7"}]"#,
    );
    let comments = github::review_comments(
        repo(Some("git@ghe.corp.com:team/app.git")).path(),
        &gh.bin(),
        "https://ghe.corp.com/team/app/pull/142",
    )
    .unwrap();
    assert_eq!(comments[0].author, "sam");
    assert_eq!(
        (comments[0].path.as_str(), comments[0].line),
        ("app/route.ts", Some(12))
    );
    assert!(
        gh.args()
            .contains("api --hostname ghe.corp.com repos/team/app/pulls/142/comments"),
        "{}",
        gh.args()
    );
}

#[test]
fn branch_info_counts_unpushed_commits_and_push_sets_upstream() {
    let bare = tempfile::tempdir().unwrap();
    sh(bare.path(), &["init", "-q", "--bare"]);
    let r = repo(Some(bare.path().to_str().unwrap()));
    let info = github::branch_info(r.path());
    assert_eq!(info.branch.as_deref(), Some("feat"));
    assert!(!info.has_upstream);
    assert_eq!(info.ahead, 1);
    let pushed = github::push(r.path()).unwrap();
    assert!(pushed);
    let info = github::branch_info(r.path());
    assert!(info.has_upstream);
    assert_eq!(info.ahead, 0);
}

#[test]
fn detached_head_has_no_branch() {
    let r = repo(None);
    sh(r.path(), &["checkout", "-q", "--detach"]);
    let info = github::branch_info(r.path());
    assert_eq!(info.branch, None);
}

#[test]
fn commits_since_base_lists_subjects_oldest_first() {
    let r = repo(None);
    sh(r.path(), &["branch", "main"]);
    for msg in ["Add page", "Wire route"] {
        std::fs::write(r.path().join(format!("{msg}.txt")), msg).unwrap();
        sh(r.path(), &["add", "-A"]);
        sh(r.path(), &["commit", "-q", "-m", msg]);
    }
    assert_eq!(
        github::commits_since(r.path(), "main"),
        vec!["Add page", "Wire route"]
    );
}

#[test]
fn fork_review_comments_come_from_the_prs_own_repo() {
    let _l = LOCK.lock().unwrap();
    let gh = Gh::new();
    gh.answer("api.json", "[]");
    // origin is the fork; the PR lives in the parent repo.
    github::review_comments(
        repo(Some("git@github.com:me/fork.git")).path(),
        &gh.bin(),
        "https://github.com/parent/app/pull/57",
    )
    .unwrap();
    assert!(
        gh.args()
            .contains("api --hostname github.com repos/parent/app/pulls/57/comments"),
        "{}",
        gh.args()
    );
}

#[test]
fn detached_head_has_no_pr_without_calling_gh() {
    let _l = LOCK.lock().unwrap();
    let gh = Gh::new();
    let r = repo(Some("git@github.com:o/r.git"));
    sh(r.path(), &["checkout", "-q", "--detach"]);
    assert_eq!(github::pr_for_branch(r.path(), &gh.bin()).unwrap(), None);
    assert!(!gh.args().contains("pr view"));
}

#[test]
fn known_gh_failures_become_short_messages() {
    let _l = LOCK.lock().unwrap();
    let gh = Gh::new();
    let r = repo(Some("git@ghe.corp.com:team/app.git"));
    gh.answer("pr_view.err", "GraphQL: Resource protected by organization SAML enforcement. You must grant your OAuth token access to this organization. (repository)");
    let e = github::pr_for_branch(r.path(), &gh.bin()).unwrap_err();
    assert!(e.contains("SSO") && e.contains("gh auth refresh"), "{e}");
    gh.answer("pr_view.err", "API rate limit exceeded for user ID 1.");
    assert!(github::pr_for_branch(r.path(), &gh.bin())
        .unwrap_err()
        .contains("rate limit"));
    gh.answer(
        "pr_view.err",
        "error connecting to ghe.corp.com\ncheck your internet connection",
    );
    assert!(github::pr_for_branch(r.path(), &gh.bin())
        .unwrap_err()
        .contains("Can't reach"));
}

#[test]
fn ssh_host_aliases_resolve_to_the_real_host() {
    let dir = tempfile::tempdir().unwrap();
    let cfg = dir.path().join("ssh_config");
    std::fs::write(&cfg, "Host github-work\n  HostName ghe.corp.com\n").unwrap();
    assert_eq!(
        github::resolve_ssh_host("github-work", Some(&cfg)),
        "ghe.corp.com"
    );
    assert_eq!(
        github::resolve_ssh_host("ssh.github.com", Some(&cfg)),
        "github.com"
    );
    assert_eq!(
        github::resolve_ssh_host("github.com", Some(&cfg)),
        "github.com"
    );
}

#[test]
fn unknown_hosts_are_not_assumed_to_be_github() {
    let _l = LOCK.lock().unwrap();
    let gh = Gh::new();
    std::env::set_var("FAKE_GH_AUTH", "1");
    let s = github::status(
        repo(Some("https://gitlab.company.com/team/app.git")).path(),
        &gh.bin(),
    );
    assert!(!s.known_host);
    assert!(
        s.reason
            .as_deref()
            .unwrap_or("")
            .contains("Not a known GitHub host"),
        "{:?}",
        s.reason
    );
    // A host gh already knows (Enterprise) is GitHub even when signed out.
    std::env::set_var("FAKE_GH_HOSTS", "github.com ghe.corp.com");
    let s = github::status(
        repo(Some("https://ghe.corp.com/team/app.git")).path(),
        &gh.bin(),
    );
    assert!(s.known_host && s.reason.is_none() && !s.logged_in);
    // github.com and *.ghe.com are always GitHub.
    std::env::set_var("FAKE_GH_HOSTS", "");
    let s = github::status(
        repo(Some("https://acme.ghe.com/team/app.git")).path(),
        &gh.bin(),
    );
    assert!(s.known_host);
}
