use std::path::PathBuf;

use rusqlite::params;
use serde::{Deserialize, Serialize};
use ts_rs::TS;

use super::{new_id, now, Result, Store, StoreError};

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct NewFolder {
    #[ts(type = "string")]
    pub path: PathBuf,
    pub read_only: bool,
}

/// A workspace's project notes: a folder of notes its chats can read and
/// update; `helm` when it is a Helm project (see `notes.rs`).
#[derive(Debug, Clone, Serialize, Deserialize, TS, PartialEq)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct ProjectNotes {
    #[ts(type = "string")]
    pub path: PathBuf,
    pub helm: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct NewWorkspace {
    pub name: String,
    pub folders: Vec<NewFolder>,
    pub model_override: Option<String>,
    pub dev_command: Option<String>,
    /// Block Commit & Push unless commits will be signed.
    #[serde(default)]
    pub require_signed: bool,
    #[serde(default)]
    pub notes: Option<ProjectNotes>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS, PartialEq)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct Folder {
    pub id: String,
    #[ts(type = "string")]
    pub path: PathBuf,
    pub read_only: bool,
    /// The first folder; terminals and the agent start here.
    pub is_primary: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS, PartialEq)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct Workspace {
    pub id: String,
    pub name: String,
    pub folders: Vec<Folder>,
    pub model_override: Option<String>,
    pub dev_command: Option<String>,
    pub require_signed: bool,
    pub notes: Option<ProjectNotes>,
}

fn clean_name(name: &str) -> Result<String> {
    let name = name.trim();
    if name.is_empty() {
        return Err(StoreError::Invalid("Give the workspace a name.".into()));
    }
    Ok(name.to_string())
}

fn notes_columns(notes: &Option<ProjectNotes>) -> Result<(Option<String>, bool)> {
    match notes {
        None => Ok((None, false)),
        Some(n) if !n.path.is_absolute() => Err(StoreError::Invalid(format!(
            "The notes folder path must be absolute: {}",
            n.path.display()
        ))),
        Some(n) => Ok((Some(n.path.to_string_lossy().into_owned()), n.helm)),
    }
}

fn check_path(folder: &NewFolder) -> Result<String> {
    if !folder.path.is_absolute() {
        return Err(StoreError::Invalid(format!(
            "Folder path must be absolute: {}",
            folder.path.display()
        )));
    }
    Ok(folder.path.to_string_lossy().into_owned())
}

impl Store {
    pub fn create_workspace(&self, input: NewWorkspace) -> Result<Workspace> {
        let name = clean_name(&input.name)?;
        let (notes_path, notes_helm) = notes_columns(&input.notes)?;
        if input.folders.is_empty() {
            return Err(StoreError::Invalid("Add at least one folder.".into()));
        }
        let paths = input
            .folders
            .iter()
            .map(check_path)
            .collect::<Result<Vec<_>>>()?;
        let id = new_id();
        let at = now();
        {
            let mut conn = self.conn();
            let tx = conn.transaction()?;
            let order: i64 = tx.query_row(
                "SELECT COALESCE(MAX(sort_order), -1) + 1 FROM workspaces",
                [],
                |r| r.get(0),
            )?;
            tx.execute(
                "INSERT INTO workspaces(id, name, model_override, dev_command, created_at, updated_at, sort_order, require_signed, notes_path, notes_helm)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?5, ?6, ?7, ?8, ?9)",
                params![id, name, input.model_override, input.dev_command, at, order, input.require_signed, notes_path, notes_helm],
            )?;
            for (position, (folder, path)) in input.folders.iter().zip(paths).enumerate() {
                tx.execute(
                    "INSERT INTO folders(id, workspace_id, path, read_only, position) VALUES (?1, ?2, ?3, ?4, ?5)",
                    params![new_id(), id, path, folder.read_only, position as i64],
                )?;
            }
            tx.commit()?;
        }
        self.get_workspace(&id)
    }

    /// Replaces a workspace's name and folders in one transaction. Folders
    /// whose path is unchanged keep their id; order sets the primary.
    pub fn update_workspace(&self, id: &str, input: NewWorkspace) -> Result<Workspace> {
        let name = clean_name(&input.name)?;
        let (notes_path, notes_helm) = notes_columns(&input.notes)?;
        if input.folders.is_empty() {
            return Err(StoreError::Invalid("Add at least one folder.".into()));
        }
        let paths = input
            .folders
            .iter()
            .map(check_path)
            .collect::<Result<Vec<_>>>()?;
        {
            let mut conn = self.conn();
            let tx = conn.transaction()?;
            let n = tx.execute(
                "UPDATE workspaces SET name = ?2, model_override = ?3, dev_command = ?4, updated_at = ?5, require_signed = ?6, notes_path = ?7, notes_helm = ?8 WHERE id = ?1",
                params![id, name, input.model_override, input.dev_command, now(), input.require_signed, notes_path, notes_helm],
            )?;
            found(n, "workspace", id)?;
            let existing: Vec<(String, String)> = {
                let mut stmt =
                    tx.prepare("SELECT id, path FROM folders WHERE workspace_id = ?1")?;
                let rows = stmt
                    .query_map([id], |r| Ok((r.get(0)?, r.get(1)?)))?
                    .collect::<rusqlite::Result<Vec<_>>>()?;
                rows
            };
            for (folder_id, path) in &existing {
                if !paths.contains(path) {
                    tx.execute("DELETE FROM folders WHERE id = ?1", [folder_id])?;
                }
            }
            for (position, (folder, path)) in input.folders.iter().zip(&paths).enumerate() {
                match existing.iter().find(|(_, p)| p == path) {
                    Some((folder_id, _)) => tx.execute(
                        "UPDATE folders SET read_only = ?2, position = ?3 WHERE id = ?1",
                        params![folder_id, folder.read_only, position as i64],
                    )?,
                    None => tx.execute(
                        "INSERT INTO folders(id, workspace_id, path, read_only, position) VALUES (?1, ?2, ?3, ?4, ?5)",
                        params![new_id(), id, path, folder.read_only, position as i64],
                    )?,
                };
            }
            tx.commit()?;
        }
        self.get_workspace(id)
    }

    pub fn get_workspace(&self, id: &str) -> Result<Workspace> {
        self.list_workspaces()?
            .into_iter()
            .find(|w| w.id == id)
            .ok_or_else(|| StoreError::NotFound(format!("workspace {id}")))
    }

    pub fn list_workspaces(&self) -> Result<Vec<Workspace>> {
        let conn = self.conn();
        let mut stmt = conn.prepare(
            "SELECT id, name, model_override, dev_command, require_signed, notes_path, notes_helm FROM workspaces ORDER BY sort_order, created_at",
        )?;
        let mut workspaces = stmt
            .query_map([], |r| {
                Ok(Workspace {
                    id: r.get(0)?,
                    name: r.get(1)?,
                    model_override: r.get(2)?,
                    dev_command: r.get(3)?,
                    require_signed: r.get(4)?,
                    notes: r.get::<_, Option<String>>(5)?.map(|p| ProjectNotes {
                        path: PathBuf::from(p),
                        helm: r.get(6).unwrap_or(false),
                    }),
                    folders: Vec::new(),
                })
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        let mut folders = conn.prepare(
            "SELECT id, path, read_only, position FROM folders WHERE workspace_id = ?1 ORDER BY position",
        )?;
        for w in &mut workspaces {
            w.folders = folders
                .query_map([&w.id], |r| {
                    let path: String = r.get(1)?;
                    let position: i64 = r.get(3)?;
                    Ok(Folder {
                        id: r.get(0)?,
                        path: PathBuf::from(path),
                        read_only: r.get(2)?,
                        is_primary: position == 0,
                    })
                })?
                .collect::<rusqlite::Result<Vec<_>>>()?;
            // Positions can have gaps after removals; the first folder is primary.
            for (i, f) in w.folders.iter_mut().enumerate() {
                f.is_primary = i == 0;
            }
        }
        Ok(workspaces)
    }

    pub fn rename_workspace(&self, id: &str, name: &str) -> Result<()> {
        let name = clean_name(name)?;
        let n = self.conn().execute(
            "UPDATE workspaces SET name = ?2, updated_at = ?3 WHERE id = ?1",
            params![id, name, now()],
        )?;
        found(n, "workspace", id)
    }

    pub fn delete_workspace(&self, id: &str) -> Result<()> {
        let n = self
            .conn()
            .execute("DELETE FROM workspaces WHERE id = ?1", [id])?;
        found(n, "workspace", id)
    }

    pub fn add_folder(&self, workspace_id: &str, folder: NewFolder) -> Result<Folder> {
        let path = check_path(&folder)?;
        let id = new_id();
        {
            let conn = self.conn();
            let position: i64 = conn.query_row(
                "SELECT COALESCE(MAX(position), -1) + 1 FROM folders WHERE workspace_id = ?1",
                [workspace_id],
                |r| r.get(0),
            )?;
            conn.execute(
                "INSERT INTO folders(id, workspace_id, path, read_only, position) VALUES (?1, ?2, ?3, ?4, ?5)",
                params![id, workspace_id, path, folder.read_only, position],
            )?;
        }
        self.get_workspace(workspace_id)?
            .folders
            .into_iter()
            .find(|f| f.id == id)
            .ok_or_else(|| StoreError::NotFound(format!("folder {id}")))
    }

    pub fn remove_folder(&self, folder_id: &str) -> Result<()> {
        let conn = self.conn();
        let siblings: i64 = conn.query_row(
            "SELECT COUNT(*) FROM folders WHERE workspace_id =
               (SELECT workspace_id FROM folders WHERE id = ?1)",
            [folder_id],
            |r| r.get(0),
        )?;
        if siblings == 1 {
            return Err(StoreError::Invalid(
                "A workspace needs at least one folder.".into(),
            ));
        }
        let n = conn.execute("DELETE FROM folders WHERE id = ?1", [folder_id])?;
        found(n, "folder", folder_id)
    }

    pub fn set_folder_read_only(&self, folder_id: &str, read_only: bool) -> Result<()> {
        let n = self.conn().execute(
            "UPDATE folders SET read_only = ?2 WHERE id = ?1",
            params![folder_id, read_only],
        )?;
        found(n, "folder", folder_id)
    }

    /// The workspace a folder belongs to.
    pub fn folder_workspace(&self, folder_id: &str) -> Result<String> {
        self.conn()
            .query_row(
                "SELECT workspace_id FROM folders WHERE id = ?1",
                [folder_id],
                |r| r.get(0),
            )
            .map_err(|_| StoreError::NotFound(format!("folder {folder_id}")))
    }
}

pub(super) fn found(rows: usize, what: &str, id: &str) -> Result<()> {
    if rows == 0 {
        Err(StoreError::NotFound(format!("{what} {id}")))
    } else {
        Ok(())
    }
}
