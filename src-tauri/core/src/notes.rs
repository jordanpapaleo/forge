//! A workspace's project notes: one folder of notes (any folder; a Helm
//! project when marked so) that its chats can read and update. Forge tells
//! the agent where it is and, for Helm, the rules for editing Helm notes.

use std::path::Path;

use serde::Serialize;
use ts_rs::TS;

use crate::store::ProjectNotes;

/// What the workspace dialog and toolbar show.
#[derive(Debug, Clone, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct NotesView {
    pub path: String,
    pub exists: bool,
    pub helm: bool,
    /// The Helm project's name, else the folder's name.
    pub name: String,
}

/// A folder just picked in the dialog: does it exist, and is it a Helm project?
#[derive(Debug, Clone, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct NotesInspect {
    pub exists: bool,
    /// The name in `helm-project.json`, when the folder has one.
    pub helm_name: Option<String>,
}

/// The `name` in a Helm project's `helm-project.json`.
pub fn helm_project_name(path: &Path) -> Option<String> {
    let text = std::fs::read_to_string(path.join("helm-project.json")).ok()?;
    let json: serde_json::Value = serde_json::from_str(&text).ok()?;
    json["name"]
        .as_str()
        .map(str::trim)
        .filter(|n| !n.is_empty())
        .map(str::to_string)
}

pub fn inspect(path: &Path) -> NotesInspect {
    NotesInspect {
        exists: path.is_dir(),
        helm_name: helm_project_name(path),
    }
}

fn folder_name(path: &Path) -> String {
    path.file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_else(|| path.display().to_string())
}

fn name(notes: &ProjectNotes) -> String {
    notes
        .helm
        .then(|| helm_project_name(&notes.path))
        .flatten()
        .unwrap_or_else(|| folder_name(&notes.path))
}

pub fn view(notes: &ProjectNotes) -> NotesView {
    NotesView {
        path: notes.path.display().to_string(),
        exists: notes.path.is_dir(),
        helm: notes.helm,
        name: name(notes),
    }
}

/// The standing instruction every chat in the workspace starts with.
pub fn instruction(notes: &ProjectNotes) -> String {
    let path = notes.path.display();
    if !notes.helm {
        return format!(
            "This workspace's project notes are in {path}. Read them for context on what we're \
             building and why, and update them when asked. They are notes, not code."
        );
    }
    format!(
        "This workspace's project notes are in {path}: Helm project \"{name}\". Helm plans the \
         work (features/, bugs/, thinking/, context/; kanban and Eisenhower boards); this \
         workspace builds it. Read the notes a task links to for context. When asked to update \
         planning, edit the notes' YAML frontmatter as the helm-notes skill describes: never \
         change `id` or `created`; set `updated` to the current UTC time ('YYYY-MM-DDTHH:MM:SSZ'); \
         kanban `state` is Prepare, Doing, Maintain or Done; Eisenhower uses `urgent` and \
         `important` booleans; don't edit a note with `locked: true`. Helm reloads edits live.",
        name = name(notes)
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    fn helm_dir(name: &str) -> tempfile::TempDir {
        let d = tempfile::tempdir().unwrap();
        std::fs::write(
            d.path().join("helm-project.json"),
            format!(r#"{{"id":"01X","name":"{name}","links":[]}}"#),
        )
        .unwrap();
        d
    }

    #[test]
    fn inspect_finds_a_helm_project_and_its_name() {
        let d = helm_dir("Forge");
        assert_eq!(
            inspect(d.path()),
            NotesInspect {
                exists: true,
                helm_name: Some("Forge".into())
            }
        );
        let plain = tempfile::tempdir().unwrap();
        assert_eq!(
            inspect(plain.path()),
            NotesInspect {
                exists: true,
                helm_name: None
            }
        );
        assert!(!inspect(&plain.path().join("gone")).exists);
    }

    #[test]
    fn the_view_names_a_helm_project_or_the_folder() {
        let d = helm_dir("Forge");
        let helm = ProjectNotes {
            path: d.path().into(),
            helm: true,
        };
        assert_eq!(view(&helm).name, "Forge");
        // Marked as plain notes, the folder name is used even in a Helm folder.
        let plain = ProjectNotes {
            path: d.path().into(),
            helm: false,
        };
        assert_eq!(view(&plain).name, folder_name(d.path()));
        // Marked Helm without helm-project.json: still the folder name.
        let e = tempfile::tempdir().unwrap();
        let marked = ProjectNotes {
            path: e.path().into(),
            helm: true,
        };
        assert_eq!(view(&marked).name, folder_name(e.path()));
    }

    #[test]
    fn the_instruction_names_the_folder_and_adds_helm_rules_only_for_helm() {
        let d = helm_dir("Forge");
        let path = d.path().display().to_string();
        let helm = instruction(&ProjectNotes {
            path: d.path().into(),
            helm: true,
        });
        assert!(helm.contains(&path));
        assert!(helm.contains("Helm project \"Forge\""));
        assert!(helm.contains("never change `id`"));
        assert!(helm.contains("locked: true"));
        let plain = instruction(&ProjectNotes {
            path: d.path().into(),
            helm: false,
        });
        assert!(plain.contains(&path));
        assert!(plain.contains("project notes"));
        assert!(!plain.contains("Helm"));
    }
}
