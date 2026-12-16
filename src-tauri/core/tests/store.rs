use std::path::PathBuf;

use forge_core::store::{NewFolder, NewWorkspace, Store, StoreError};

fn temp_store() -> (tempfile::TempDir, Store) {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(&dir.path().join("forge.db")).unwrap();
    (dir, store)
}

fn folder(dir: &tempfile::TempDir, name: &str) -> PathBuf {
    let p = dir.path().join(name);
    std::fs::create_dir_all(&p).unwrap();
    p
}

fn ws(name: &str, paths: Vec<PathBuf>) -> NewWorkspace {
    NewWorkspace {
        name: name.into(),
        folders: paths
            .into_iter()
            .map(|path| NewFolder {
                path,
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
fn create_workspace_rejects_empty_name() {
    let (dir, store) = temp_store();
    let err = store
        .create_workspace(ws("  ", vec![folder(&dir, "a")]))
        .unwrap_err();
    assert!(matches!(err, StoreError::Invalid(_)), "{err}");
}

#[test]
fn create_workspace_rejects_zero_folders() {
    let (_dir, store) = temp_store();
    let err = store.create_workspace(ws("RFL", vec![])).unwrap_err();
    assert!(matches!(err, StoreError::Invalid(_)), "{err}");
}

#[test]
fn create_workspace_rejects_relative_path() {
    let (_dir, store) = temp_store();
    let err = store
        .create_workspace(ws("RFL", vec!["relative/path".into()]))
        .unwrap_err();
    assert!(matches!(err, StoreError::Invalid(_)), "{err}");
}

#[test]
fn first_folder_is_primary() {
    let (dir, store) = temp_store();
    let w = store
        .create_workspace(ws("RFL", vec![folder(&dir, "app"), folder(&dir, "infra")]))
        .unwrap();
    assert_eq!(w.folders.len(), 2);
    assert!(w.folders[0].is_primary);
    assert!(!w.folders[1].is_primary);
    assert!(w.folders[0].path.ends_with("app"));
}

#[test]
fn read_only_flag_is_kept() {
    let (dir, store) = temp_store();
    let mut input = ws("RFL", vec![folder(&dir, "app"), folder(&dir, "docs")]);
    input.folders[1].read_only = true;
    let w = store.create_workspace(input).unwrap();
    assert!(!w.folders[0].read_only);
    assert!(w.folders[1].read_only);
}

#[test]
fn same_folder_allowed_in_two_workspaces() {
    let (dir, store) = temp_store();
    let shared = folder(&dir, "shared");
    store
        .create_workspace(ws("One", vec![shared.clone()]))
        .unwrap();
    store.create_workspace(ws("Two", vec![shared])).unwrap();
    assert_eq!(store.list_workspaces().unwrap().len(), 2);
}

#[test]
fn missing_folder_still_lists() {
    let (dir, store) = temp_store();
    let gone = folder(&dir, "gone");
    store
        .create_workspace(ws("RFL", vec![gone.clone()]))
        .unwrap();
    std::fs::remove_dir_all(&gone).unwrap();
    let list = store.list_workspaces().unwrap();
    assert_eq!(list.len(), 1);
    assert_eq!(list[0].folders.len(), 1);
}

#[test]
fn add_and_remove_folder() {
    let (dir, store) = temp_store();
    let w = store
        .create_workspace(ws("RFL", vec![folder(&dir, "app")]))
        .unwrap();
    let added = store
        .add_folder(
            &w.id,
            NewFolder {
                path: folder(&dir, "infra"),
                read_only: true,
            },
        )
        .unwrap();
    assert!(!added.is_primary);
    assert!(added.read_only);
    store.remove_folder(&added.id).unwrap();
    assert_eq!(store.list_workspaces().unwrap()[0].folders.len(), 1);
}

#[test]
fn rename_workspace_trims_and_rejects_empty() {
    let (dir, store) = temp_store();
    let w = store
        .create_workspace(ws("RFL", vec![folder(&dir, "app")]))
        .unwrap();
    store.rename_workspace(&w.id, "  Reno  ").unwrap();
    assert_eq!(store.list_workspaces().unwrap()[0].name, "Reno");
    assert!(store.rename_workspace(&w.id, "").is_err());
}

#[test]
fn settings_round_trip() {
    let (_dir, store) = temp_store();
    assert_eq!(store.get_setting("chatTextSize").unwrap(), None);
    store.set_setting("chatTextSize", "16").unwrap();
    store.set_setting("chatTextSize", "15").unwrap();
    assert_eq!(
        store.get_setting("chatTextSize").unwrap().as_deref(),
        Some("15")
    );
}

#[test]
fn reopen_db_keeps_data_and_user_version_matches_migrations() {
    let dir = tempfile::tempdir().unwrap();
    let db = dir.path().join("forge.db");
    let app = folder(&dir, "app");
    {
        let store = Store::open(&db).unwrap();
        store.create_workspace(ws("RFL", vec![app])).unwrap();
    }
    let store = Store::open(&db).unwrap();
    assert_eq!(store.list_workspaces().unwrap().len(), 1);
    assert_eq!(store.schema_version().unwrap(), 8);
}

#[test]
fn upgrading_moves_the_one_notes_folder_into_the_list() {
    use forge_core::store::ProjectNotes;
    let dir = tempfile::tempdir().unwrap();
    let db = dir.path().join("forge.db");
    let notes = folder(&dir, "notes");
    {
        // A version-7 database with one linked notes folder.
        let conn = rusqlite::Connection::open(&db).unwrap();
        for sql in [
            include_str!("../migrations/001_init.sql"),
            include_str!("../migrations/002_chat_events.sql"),
            include_str!("../migrations/003_git_github.sql"),
            include_str!("../migrations/004_chat_connection.sql"),
            include_str!("../migrations/005_project_notes.sql"),
            include_str!("../migrations/006_todos.sql"),
            include_str!("../migrations/007_todos_chat_unlinked.sql"),
        ] {
            conn.execute_batch(sql).unwrap();
        }
        conn.execute_batch(&format!(
            "INSERT INTO workspaces(id, name, created_at, updated_at, notes_path, notes_helm)
               VALUES ('W1', 'RFL', 't', 't', '{}', 1);
             INSERT INTO workspaces(id, name, created_at, updated_at) VALUES ('W2', 'Bare', 't', 't');
             PRAGMA user_version = 7;",
            notes.display()
        ))
        .unwrap();
    }
    let store = Store::open(&db).unwrap();
    let list = store.list_workspaces().unwrap();
    let rfl = list.iter().find(|w| w.id == "W1").unwrap();
    assert_eq!(
        rfl.notes,
        vec![ProjectNotes {
            path: notes,
            helm: true
        }]
    );
    assert!(!rfl.pinned);
    assert!(list.iter().find(|w| w.id == "W2").unwrap().notes.is_empty());
}

#[test]
fn folder_read_only_can_be_toggled() {
    let (dir, store) = temp_store();
    let w = store
        .create_workspace(ws("RFL", vec![folder(&dir, "app"), folder(&dir, "docs")]))
        .unwrap();
    let docs = &w.folders[1];
    store.set_folder_read_only(&docs.id, true).unwrap();
    assert!(store.get_workspace(&w.id).unwrap().folders[1].read_only);
    store.set_folder_read_only(&docs.id, false).unwrap();
    assert!(!store.get_workspace(&w.id).unwrap().folders[1].read_only);
}

#[test]
fn the_last_folder_cannot_be_removed() {
    let (dir, store) = temp_store();
    let w = store
        .create_workspace(ws("RFL", vec![folder(&dir, "app")]))
        .unwrap();
    let err = store.remove_folder(&w.folders[0].id).unwrap_err();
    assert!(err.to_string().contains("at least one folder"), "{err}");
}

#[test]
fn update_workspace_renames_and_syncs_folders_in_one_go() {
    let (dir, store) = temp_store();
    let app = folder(&dir, "app");
    let docs = folder(&dir, "docs");
    let infra = folder(&dir, "infra");
    let w = store
        .create_workspace(ws("RFL", vec![app.clone(), docs.clone()]))
        .unwrap();
    let kept_id = w.folders[0].id.clone();
    let updated = store
        .update_workspace(
            &w.id,
            NewWorkspace {
                name: "  Reno  ".into(),
                folders: vec![
                    NewFolder {
                        path: app,
                        read_only: true,
                    },
                    NewFolder {
                        path: infra.clone(),
                        read_only: false,
                    },
                ],
                model_override: None,
                dev_command: None,
                require_signed: false,
                notes: Vec::new(),
            },
        )
        .unwrap();
    assert_eq!(updated.name, "Reno");
    let paths: Vec<_> = updated.folders.iter().map(|f| f.path.clone()).collect();
    assert_eq!(paths, vec![dir.path().join("app"), infra]);
    assert_eq!(
        updated.folders[0].id, kept_id,
        "unchanged folders keep their id"
    );
    assert!(updated.folders[0].read_only && updated.folders[0].is_primary);
    assert!(!updated.folders.iter().any(|f| f.path == docs));
}

#[test]
fn update_workspace_validates_like_create() {
    let (dir, store) = temp_store();
    let w = store
        .create_workspace(ws("RFL", vec![folder(&dir, "app")]))
        .unwrap();
    assert!(store
        .update_workspace(&w.id, ws("", vec![folder(&dir, "app")]))
        .is_err());
    assert!(store.update_workspace(&w.id, ws("RFL", vec![])).is_err());
    assert_eq!(store.get_workspace(&w.id).unwrap().name, "RFL");
}

#[test]
fn require_signed_round_trips_and_defaults_off() {
    let (dir, store) = temp_store();
    let w = store
        .create_workspace(ws("RFL", vec![folder(&dir, "app")]))
        .unwrap();
    assert!(!w.require_signed);
    let mut input = ws("RFL", vec![folder(&dir, "app")]);
    input.require_signed = true;
    let updated = store.update_workspace(&w.id, input).unwrap();
    assert!(updated.require_signed);
    assert!(store.get_workspace(&w.id).unwrap().require_signed);
}

#[test]
fn a_workspace_keeps_its_project_notes_and_can_drop_them() {
    use forge_core::store::ProjectNotes;
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(&dir.path().join("forge.db")).unwrap();
    let app = folder(&dir, "app");
    let notes = folder(&dir, "notes");
    let mut input = ws("RFL", vec![app]);
    input.notes = vec![ProjectNotes {
        path: notes.clone(),
        helm: true,
    }];
    let w = store.create_workspace(input.clone()).unwrap();
    assert_eq!(
        w.notes,
        vec![ProjectNotes {
            path: notes.clone(),
            helm: true
        }]
    );
    input.notes = Vec::new();
    let w = store.update_workspace(&w.id, input.clone()).unwrap();
    assert!(w.notes.is_empty());
    input.notes = vec![ProjectNotes {
        path: "relative/notes".into(),
        helm: false,
    }];
    assert!(store.update_workspace(&w.id, input).is_err());
}

#[test]
fn a_workspace_keeps_several_notes_folders_in_order() {
    use forge_core::store::ProjectNotes;
    let (dir, store) = temp_store();
    let app = folder(&dir, "app");
    let plan = folder(&dir, "plan");
    let docs = folder(&dir, "docs");
    let mut input = ws("RFL", vec![app]);
    input.notes = vec![
        ProjectNotes {
            path: plan.clone(),
            helm: true,
        },
        ProjectNotes {
            path: docs.clone(),
            helm: false,
        },
    ];
    let w = store.create_workspace(input.clone()).unwrap();
    let paths: Vec<_> = w.notes.iter().map(|n| n.path.clone()).collect();
    assert_eq!(paths, vec![plan.clone(), docs.clone()]);
    // Reordered and one dropped: the list is replaced as given.
    input.notes = vec![ProjectNotes {
        path: docs.clone(),
        helm: false,
    }];
    let w = store.update_workspace(&w.id, input).unwrap();
    assert_eq!(
        w.notes,
        vec![ProjectNotes {
            path: docs,
            helm: false
        }]
    );
    // Deleting the workspace drops its notes folders.
    store.delete_workspace(&w.id).unwrap();
    assert!(store.list_workspaces().unwrap().is_empty());
}

#[test]
fn workspaces_can_be_reordered_by_hand() {
    let (dir, store) = temp_store();
    let a = store
        .create_workspace(ws("A", vec![folder(&dir, "a")]))
        .unwrap();
    let b = store
        .create_workspace(ws("B", vec![folder(&dir, "b")]))
        .unwrap();
    let c = store
        .create_workspace(ws("C", vec![folder(&dir, "c")]))
        .unwrap();
    store
        .reorder_workspaces(&[c.id.clone(), a.id.clone(), b.id.clone()])
        .unwrap();
    let names: Vec<_> = store
        .list_workspaces()
        .unwrap()
        .into_iter()
        .map(|w| w.name)
        .collect();
    assert_eq!(names, vec!["C", "A", "B"]);
    // A new workspace goes to the end.
    store
        .create_workspace(ws("D", vec![folder(&dir, "d")]))
        .unwrap();
    let names: Vec<_> = store
        .list_workspaces()
        .unwrap()
        .into_iter()
        .map(|w| w.name)
        .collect();
    assert_eq!(names, vec!["C", "A", "B", "D"]);
}

#[test]
fn pinned_workspaces_list_first_and_unpinning_restores_their_place() {
    let (dir, store) = temp_store();
    let a = store
        .create_workspace(ws("A", vec![folder(&dir, "a")]))
        .unwrap();
    store
        .create_workspace(ws("B", vec![folder(&dir, "b")]))
        .unwrap();
    let c = store
        .create_workspace(ws("C", vec![folder(&dir, "c")]))
        .unwrap();
    assert!(!a.pinned);
    store.set_workspace_pinned(&c.id, true).unwrap();
    let list = store.list_workspaces().unwrap();
    let names: Vec<_> = list.iter().map(|w| w.name.as_str()).collect();
    assert_eq!(names, vec!["C", "A", "B"]);
    assert!(list[0].pinned);
    store.set_workspace_pinned(&c.id, false).unwrap();
    let names: Vec<_> = store
        .list_workspaces()
        .unwrap()
        .into_iter()
        .map(|w| w.name)
        .collect();
    assert_eq!(names, vec!["A", "B", "C"]);
    assert!(store.set_workspace_pinned("nope", true).is_err());
}

#[test]
fn an_older_forge_resetting_the_version_does_not_break_the_upgrade() {
    use forge_core::store::ProjectNotes;
    let dir = tempfile::tempdir().unwrap();
    let db = dir.path().join("forge.db");
    let notes = folder(&dir, "notes");
    let mut input = ws("RFL", vec![folder(&dir, "app")]);
    input.notes = vec![ProjectNotes {
        path: notes.clone(),
        helm: false,
    }];
    {
        let store = Store::open(&db).unwrap();
        store.create_workspace(input).unwrap();
    }
    // Forge 2.0.0 knows 7 migrations and wrote that back over 8, keeping
    // the old notes column filled in as it did.
    {
        let conn = rusqlite::Connection::open(&db).unwrap();
        conn.execute_batch(&format!(
            "UPDATE workspaces SET notes_path = '{}', notes_helm = 0; PRAGMA user_version = 7;",
            notes.display()
        ))
        .unwrap();
    }
    let store = Store::open(&db).unwrap();
    assert_eq!(store.schema_version().unwrap(), 8);
    let w = &store.list_workspaces().unwrap()[0];
    // The notes folder is not copied a second time.
    assert_eq!(
        w.notes,
        vec![ProjectNotes {
            path: notes,
            helm: false
        }]
    );
}

#[test]
fn opening_never_lowers_a_newer_forges_version() {
    let dir = tempfile::tempdir().unwrap();
    let db = dir.path().join("forge.db");
    Store::open(&db).unwrap();
    {
        let conn = rusqlite::Connection::open(&db).unwrap();
        conn.execute_batch("PRAGMA user_version = 99;").unwrap();
    }
    let store = Store::open(&db).unwrap();
    assert_eq!(store.schema_version().unwrap(), 99);
}
