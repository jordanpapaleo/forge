//! `forge-file://`: images from workspace folders, for Markdown previews
//! (the code tools' `fileAssetUrl`). Each request is checked against the
//! workspace folders in the store at that moment, so adding a folder allows
//! it and removing one (or its workspace) revokes it at once. Tauri's asset
//! scope can only grow (a forbid is permanent), so it isn't used here.
//! Only image files are served. Nothing outside the folders is reachable,
//! including through symlinks.

use std::path::{Path, PathBuf};

use forge_core::store::Store;
use tauri::http::{header, Response, StatusCode};

/// The URI scheme. KEEP IN SYNC with `fileAssetUrl` in `src/lib/code-backend.ts`
/// and `img-src` in `tauri.conf.json`.
pub const SCHEME: &str = "forge-file";

/// Larger files are refused (413) rather than read into memory.
pub const MAX_IMAGE_BYTES: u64 = 50 * 1024 * 1024;

/// The image types served, by extension.
fn image_mime(path: &Path) -> Option<&'static str> {
    let ext = path.extension()?.to_str()?.to_ascii_lowercase();
    Some(match ext.as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "avif" => "image/avif",
        "bmp" => "image/bmp",
        "ico" => "image/x-icon",
        "svg" => "image/svg+xml",
        _ => return None,
    })
}

/// `%XX`-decodes a URI path (what `convertFileSrc` encodes).
fn percent_decode(s: &str) -> Option<Vec<u8>> {
    let bytes = s.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' {
            let hex = std::str::from_utf8(bytes.get(i + 1..i + 3)?).ok()?;
            out.push(u8::from_str_radix(hex, 16).ok()?);
            i += 3;
        } else {
            out.push(bytes[i]);
            i += 1;
        }
    }
    Some(out)
}

/// The file a request's URI path names: `/` + the encoded absolute path.
fn requested_path(uri_path: &str) -> Option<PathBuf> {
    let decoded = String::from_utf8(percent_decode(uri_path.strip_prefix('/')?)?).ok()?;
    let path = PathBuf::from(decoded);
    path.is_absolute().then_some(path)
}

/// The home paths a served folder must not be (or be above): Tauri's home
/// dir and the raw `$HOME`, each as given and canonicalized when it resolves.
/// Failing closed: a home that doesn't canonicalize is still guarded raw.
pub fn home_guards(home: Option<&Path>, env_home: Option<&Path>) -> Vec<PathBuf> {
    let mut guards = Vec::new();
    for h in [home, env_home].into_iter().flatten() {
        guards.push(h.to_path_buf());
        if let Ok(real) = h.canonicalize() {
            guards.push(real);
        }
    }
    guards
}

/// A folder too broad to serve from: the filesystem root, the home folder or
/// any folder above it (a workspace may hold one, but its images stay out).
fn too_broad(folder: &Path, homes: &[PathBuf]) -> bool {
    folder.parent().is_none() || homes.iter().any(|home| home.starts_with(folder))
}

/// The image at `uri_path` and its MIME type, if it is an image file inside
/// one of the store's workspace folders (after resolving symlinks). Folders
/// that are `/`, a home in `homes` (see `home_guards`) or above one serve
/// nothing, and with no home known at all nothing is served.
pub fn resolve(
    store: &Store,
    uri_path: &str,
    homes: &[PathBuf],
) -> Result<(PathBuf, &'static str), StatusCode> {
    if homes.is_empty() {
        return Err(StatusCode::FORBIDDEN);
    }
    let path = requested_path(uri_path).ok_or(StatusCode::BAD_REQUEST)?;
    let real = path.canonicalize().map_err(|_| StatusCode::NOT_FOUND)?;
    let mime = image_mime(&real).ok_or(StatusCode::FORBIDDEN)?;
    let workspaces = store
        .list_workspaces()
        .map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?;
    let inside = workspaces
        .iter()
        .flat_map(|w| &w.folders)
        .filter_map(|f| f.path.canonicalize().ok())
        .filter(|root| !too_broad(root, homes))
        .any(|root| real.starts_with(root));
    if !inside || !real.is_file() {
        return Err(StatusCode::FORBIDDEN);
    }
    Ok((real, mime))
}

/// The protocol's response to a request for `uri_path` (`homes`: see
/// `home_guards` and `resolve`).
pub fn respond(store: &Store, uri_path: &str, homes: &[PathBuf]) -> Response<Vec<u8>> {
    let refuse = |status: StatusCode| {
        Response::builder()
            .status(status)
            .header(header::CACHE_CONTROL, "no-store")
            .body(Vec::new())
            .expect("a valid response")
    };
    let (path, mime) = match resolve(store, uri_path, homes) {
        Ok(found) => found,
        Err(status) => return refuse(status),
    };
    match read_capped(&path) {
        Ok(None) => refuse(StatusCode::PAYLOAD_TOO_LARGE),
        Ok(Some(bytes)) => Response::builder()
            // Workspace files change under the app (agents, git): never cached.
            .header(header::CACHE_CONTROL, "no-store")
            .header(header::CONTENT_TYPE, mime)
            .header("X-Content-Type-Options", "nosniff")
            // An SVG opened on its own still can't run scripts.
            .header(
                header::CONTENT_SECURITY_POLICY,
                "default-src 'none'; style-src 'unsafe-inline'",
            )
            .body(bytes)
            .expect("a valid response"),
        Err(_) => refuse(StatusCode::NOT_FOUND),
    }
}

/// The file's bytes, or None when it is over `MAX_IMAGE_BYTES` (also if it
/// grew past the cap after the size check).
fn read_capped(path: &Path) -> std::io::Result<Option<Vec<u8>>> {
    use std::io::Read;
    let file = std::fs::File::open(path)?;
    if file.metadata()?.len() > MAX_IMAGE_BYTES {
        return Ok(None);
    }
    let mut bytes = Vec::new();
    file.take(MAX_IMAGE_BYTES + 1).read_to_end(&mut bytes)?;
    Ok((bytes.len() as u64 <= MAX_IMAGE_BYTES).then_some(bytes))
}

#[cfg(test)]
mod tests {
    use super::*;
    use forge_core::store::{NewFolder, NewWorkspace};

    /// A home outside the test folders.
    fn elsewhere() -> Vec<PathBuf> {
        home_guards(Some(Path::new("/nonexistent-home-for-tests")), None)
    }

    fn uri(path: &Path) -> String {
        // As `convertFileSrc` encodes it: every `/` too.
        let s = path.to_str().unwrap();
        let mut out = String::from("/");
        for b in s.bytes() {
            if b.is_ascii_alphanumeric() || b"-_.!~*'()".contains(&b) {
                out.push(b as char);
            } else {
                out.push_str(&format!("%{b:02X}"));
            }
        }
        out
    }

    fn new_workspace(folders: &[&Path]) -> NewWorkspace {
        NewWorkspace {
            name: "W".into(),
            folders: folders
                .iter()
                .map(|p| NewFolder {
                    path: p.to_path_buf(),
                    read_only: false,
                })
                .collect(),
            model_override: None,
            dev_command: None,
            require_signed: false,
            notes: Vec::new(),
        }
    }

    #[test]
    fn opening_a_workspace_allows_only_its_folders() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(&dir.path().join("forge.db")).unwrap();
        let (a, b, outside) = (
            dir.path().join("a"),
            dir.path().join("b"),
            dir.path().join("outside"),
        );
        for d in [&a, &b, &outside] {
            std::fs::create_dir_all(d.join("docs")).unwrap();
            std::fs::write(d.join("docs/pic one.png"), b"png").unwrap();
            std::fs::write(d.join("notes.md"), b"# secret").unwrap();
        }
        #[cfg(unix)]
        std::os::unix::fs::symlink(outside.join("docs/pic one.png"), a.join("link.png")).unwrap();
        let ok = |p: &Path| resolve(&store, &uri(p), &elsewhere()).map(|(_, mime)| mime);

        // Before any workspace, nothing is served.
        assert_eq!(ok(&a.join("docs/pic one.png")), Err(StatusCode::FORBIDDEN));

        let w = store.create_workspace(new_workspace(&[&a, &b])).unwrap();
        assert_eq!(ok(&a.join("docs/pic one.png")), Ok("image/png"));
        assert_eq!(ok(&b.join("docs/pic one.png")), Ok("image/png"));
        // Outside the folders, through `..`, or through a symlink: refused.
        assert_eq!(
            ok(&outside.join("docs/pic one.png")),
            Err(StatusCode::FORBIDDEN)
        );
        assert_eq!(
            ok(&a.join("../outside/docs/pic one.png")),
            Err(StatusCode::FORBIDDEN)
        );
        #[cfg(unix)]
        assert_eq!(ok(&a.join("link.png")), Err(StatusCode::FORBIDDEN));
        // Images only.
        assert_eq!(ok(&a.join("notes.md")), Err(StatusCode::FORBIDDEN));
        // Relative or malformed paths are bad requests.
        assert_eq!(
            resolve(&store, "/docs%2Fx.png", &elsewhere()).map(|_| ()),
            Err(StatusCode::BAD_REQUEST)
        );
        assert_eq!(
            resolve(&store, "/%zz", &elsewhere()).map(|_| ()),
            Err(StatusCode::BAD_REQUEST)
        );

        // Removing a folder revokes it; adding it back allows it again.
        let fb = w.folders.iter().find(|f| f.path == b).unwrap().id.clone();
        store.remove_folder(&fb).unwrap();
        assert_eq!(ok(&b.join("docs/pic one.png")), Err(StatusCode::FORBIDDEN));
        store
            .add_folder(
                &w.id,
                NewFolder {
                    path: b.clone(),
                    read_only: true,
                },
            )
            .unwrap();
        assert_eq!(ok(&b.join("docs/pic one.png")), Ok("image/png"));

        // Deleting the workspace revokes all of it.
        store.delete_workspace(&w.id).unwrap();
        assert_eq!(ok(&a.join("docs/pic one.png")), Err(StatusCode::FORBIDDEN));
    }

    #[test]
    fn respond_serves_the_bytes_with_the_image_type() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(&dir.path().join("forge.db")).unwrap();
        let a = dir.path().join("a");
        std::fs::create_dir_all(&a).unwrap();
        std::fs::write(a.join("x.SVG"), b"<svg/>").unwrap();
        store.create_workspace(new_workspace(&[&a])).unwrap();
        let r = respond(&store, &uri(&a.join("x.SVG")), &elsewhere());
        assert_eq!(r.status(), StatusCode::OK);
        assert_eq!(r.headers()[header::CONTENT_TYPE], "image/svg+xml");
        assert_eq!(r.body(), b"<svg/>");
        assert_eq!(r.headers()[header::CACHE_CONTROL], "no-store");
        let missing = respond(&store, &uri(&a.join("gone.png")), &elsewhere());
        assert_eq!(missing.status(), StatusCode::NOT_FOUND);
    }

    #[test]
    fn the_csp_allows_the_scheme_for_images_only() {
        let conf: serde_json::Value =
            serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        let security = &conf["app"]["security"];
        for key in ["csp", "devCsp"] {
            let csp = security[key].as_str().unwrap();
            for directive in csp.split(';').map(str::trim) {
                let has = directive.contains(&format!("{SCHEME}:"))
                    || directive.contains(&format!("http://{SCHEME}.localhost"));
                assert_eq!(has, directive.starts_with("img-src "), "{key}: {directive}");
            }
        }
        // The asset protocol's static scope stays the chat attachments folder.
        assert_eq!(
            security["assetProtocol"]["scope"],
            serde_json::json!(["$APPDATA/attachments/**"])
        );
    }

    #[test]
    fn a_folder_that_is_root_home_or_above_home_serves_nothing() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(&dir.path().join("forge.db")).unwrap();
        let home = dir.path().join("home");
        let project = home.join("project");
        std::fs::create_dir_all(&project).unwrap();
        for d in [dir.path(), home.as_path(), project.as_path()] {
            std::fs::write(d.join("pic.png"), b"png").unwrap();
        }
        // Folders: the filesystem root, an ancestor of home, home, and a project in it.
        store
            .create_workspace(new_workspace(&[Path::new("/"), dir.path(), &home]))
            .unwrap();
        let ok = |p: &Path| {
            resolve(&store, &uri(p), &home_guards(Some(&home), None)).map(|(_, mime)| mime)
        };
        assert_eq!(ok(&dir.path().join("pic.png")), Err(StatusCode::FORBIDDEN));
        assert_eq!(ok(&home.join("pic.png")), Err(StatusCode::FORBIDDEN));
        assert_eq!(ok(&project.join("pic.png")), Err(StatusCode::FORBIDDEN));
        // A real project folder inside home still serves.
        store.create_workspace(new_workspace(&[&project])).unwrap();
        assert_eq!(ok(&project.join("pic.png")), Ok("image/png"));
        assert_eq!(ok(&home.join("pic.png")), Err(StatusCode::FORBIDDEN));
    }

    #[test]
    fn files_over_the_cap_are_refused() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(&dir.path().join("forge.db")).unwrap();
        let a = dir.path().join("a");
        std::fs::create_dir_all(&a).unwrap();
        // Sparse: no real 50 MB on disk.
        let big = std::fs::File::create(a.join("big.png")).unwrap();
        big.set_len(MAX_IMAGE_BYTES + 1).unwrap();
        store.create_workspace(new_workspace(&[&a])).unwrap();
        let r = respond(&store, &uri(&a.join("big.png")), &elsewhere());
        assert_eq!(r.status(), StatusCode::PAYLOAD_TOO_LARGE);
        assert!(r.body().is_empty());
    }

    #[test]
    fn without_a_resolvable_home_it_fails_closed() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(&dir.path().join("forge.db")).unwrap();
        let home = dir.path().join("home");
        std::fs::create_dir_all(&home).unwrap();
        std::fs::write(home.join("pic.png"), b"png").unwrap();
        store.create_workspace(new_workspace(&[&home])).unwrap();
        // Tauri has no home dir: the raw $HOME still guards (raw and canonical).
        let from_env = home_guards(None, Some(&home));
        assert_eq!(
            resolve(&store, &uri(&home.join("pic.png")), &from_env).map(|_| ()),
            Err(StatusCode::FORBIDDEN)
        );
        // A home that doesn't canonicalize is kept raw, so its ancestors stay out.
        let raw = home_guards(Some(&dir.path().join("home/../home/gone/..")), None);
        assert!(raw.contains(&dir.path().join("home/../home/gone/..")));
        // No home known at all: nothing is served.
        assert_eq!(
            resolve(
                &store,
                &uri(&home.join("pic.png")),
                &home_guards(None, None)
            )
            .map(|_| ()),
            Err(StatusCode::FORBIDDEN)
        );
    }
}
