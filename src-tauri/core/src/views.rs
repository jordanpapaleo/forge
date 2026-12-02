//! Shapes sent to the UI that combine stored data with live checks.

use serde::Serialize;
use ts_rs::TS;

use crate::folder_meta::{self, FolderMeta};
use crate::store::{Folder, Workspace};

#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct FolderView {
    #[serde(flatten)]
    #[ts(flatten)]
    pub folder: Folder,
    #[serde(flatten)]
    #[ts(flatten)]
    pub meta: FolderMeta,
}

#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct WorkspaceView {
    pub id: String,
    pub name: String,
    pub folders: Vec<FolderView>,
    pub model_override: Option<String>,
    pub dev_command: Option<String>,
}

impl From<Workspace> for WorkspaceView {
    fn from(w: Workspace) -> Self {
        WorkspaceView {
            id: w.id,
            name: w.name,
            folders: w
                .folders
                .into_iter()
                .map(|folder| FolderView {
                    meta: folder_meta::inspect(&folder.path),
                    folder,
                })
                .collect(),
            model_override: w.model_override,
            dev_command: w.dev_command,
        }
    }
}
