//! "Open in VS Code": a generated multi-root `.code-workspace` file.

use std::path::{Path, PathBuf};

use serde_json::{json, Value};

use crate::store::Workspace;

pub fn code_workspace_json(ws: &Workspace) -> Value {
    let folders: Vec<Value> = ws
        .folders
        .iter()
        .map(|f| {
            let name = f
                .path
                .file_name()
                .map(|n| n.to_string_lossy().into_owned())
                .unwrap_or_else(|| f.path.display().to_string());
            json!({ "path": f.path.display().to_string(), "name": name })
        })
        .collect();
    json!({ "folders": folders })
}

/// Writes `<dir>/<workspace-id>.code-workspace` (overwriting) and opens it.
pub fn open(ws: &Workspace, dir: &Path, path_env: &str) -> Result<(), String> {
    std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let file = dir.join(format!("{}.code-workspace", ws.id));
    let body = serde_json::to_string_pretty(&code_workspace_json(ws)).map_err(|e| e.to_string())?;
    std::fs::write(&file, body).map_err(|e| e.to_string())?;
    let (program, args) = open_command(&file, path_env);
    let ok = std::process::Command::new(program)
        .args(args)
        .env("PATH", path_env)
        .status()
        .map(|s| s.success())
        .unwrap_or(false);
    if ok {
        Ok(())
    } else {
        Err("VS Code isn't installed.".into())
    }
}

/// The program and arguments that open `file`: `code` when it is on the
/// login PATH, otherwise `open -a "Visual Studio Code"`.
pub fn open_command(file: &Path, path_env: &str) -> (PathBuf, Vec<String>) {
    let file = file.display().to_string();
    match crate::env::which("code", path_env) {
        Some(code) => (code, vec![file]),
        None => (
            PathBuf::from("/usr/bin/open"),
            vec!["-a".into(), "Visual Studio Code".into(), file],
        ),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::store::Folder;

    fn ws() -> Workspace {
        Workspace {
            id: "w".into(),
            name: "RFL".into(),
            model_override: None,
            dev_command: None,
            require_signed: false,
            notes: Vec::new(),
            pinned: false,
            folders: vec![
                Folder {
                    id: "1".into(),
                    path: "/code/reno-fitness-lab".into(),
                    read_only: false,
                    is_primary: true,
                },
                Folder {
                    id: "2".into(),
                    path: "/code/rfl-infra".into(),
                    read_only: true,
                    is_primary: false,
                },
            ],
        }
    }

    #[test]
    fn lists_every_folder_in_order_with_basenames() {
        assert_eq!(
            code_workspace_json(&ws()),
            json!({ "folders": [
                { "path": "/code/reno-fitness-lab", "name": "reno-fitness-lab" },
                { "path": "/code/rfl-infra", "name": "rfl-infra" },
            ]})
        );
    }

    #[test]
    fn uses_code_when_on_path() {
        let dir = tempfile::tempdir().unwrap();
        let code = dir.path().join("code");
        std::fs::write(&code, "#!/bin/sh\n").unwrap();
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&code, std::fs::Permissions::from_mode(0o755)).unwrap();
        let (program, args) = open_command(
            Path::new("/x/w.code-workspace"),
            &dir.path().display().to_string(),
        );
        assert_eq!(program, code);
        assert_eq!(args, vec!["/x/w.code-workspace"]);
    }

    #[test]
    fn falls_back_to_open_a() {
        let (program, args) = open_command(Path::new("/x/w.code-workspace"), "");
        assert_eq!(program, PathBuf::from("/usr/bin/open"));
        assert_eq!(
            args,
            vec!["-a", "Visual Studio Code", "/x/w.code-workspace"]
        );
    }
}
