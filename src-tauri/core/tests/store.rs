use std::path::PathBuf;

use forge_core::store::{ChatStatus, NewFolder, NewWorkspace, Store, StoreError};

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
        notes: None,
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
fn delete_workspace_cascades_chats() {
    let (dir, store) = temp_store();
    let w = store
        .create_workspace(ws("RFL", vec![folder(&dir, "app")]))
        .unwrap();
    store.create_chat(&w.id, "New chat").unwrap();
    store.delete_workspace(&w.id).unwrap();
    assert!(store.list_workspaces().unwrap().is_empty());
    assert!(store.list_chats(&w.id).unwrap().is_empty());
}

#[test]
fn list_chats_newest_first() {
    let (dir, store) = temp_store();
    let w = store
        .create_workspace(ws("RFL", vec![folder(&dir, "app")]))
        .unwrap();
    let first = store.create_chat(&w.id, "first").unwrap();
    std::thread::sleep(std::time::Duration::from_millis(5));
    store.create_chat(&w.id, "second").unwrap();
    std::thread::sleep(std::time::Duration::from_millis(5));
    store.rename_chat(&first.id, "first, renamed").unwrap();
    let titles: Vec<_> = store
        .list_chats(&w.id)
        .unwrap()
        .into_iter()
        .map(|c| c.title)
        .collect();
    assert_eq!(titles, vec!["first, renamed", "second"]);
}

#[test]
fn chat_session_and_status_round_trip() {
    let (dir, store) = temp_store();
    let w = store
        .create_workspace(ws("RFL", vec![folder(&dir, "app")]))
        .unwrap();
    let chat = store.create_chat(&w.id, "New chat").unwrap();
    assert_eq!(chat.status, ChatStatus::Idle);
    assert_eq!(chat.runtime, "claude-code");
    store.set_chat_session(&chat.id, "sess-123").unwrap();
    store
        .set_chat_status(&chat.id, ChatStatus::Running)
        .unwrap();
    let got = store.get_chat(&chat.id).unwrap();
    assert_eq!(got.runtime_session_id.as_deref(), Some("sess-123"));
    assert_eq!(got.status, ChatStatus::Running);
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
    assert_eq!(store.schema_version().unwrap(), 6);
}

#[test]
fn reset_running_chats_closes_turns_left_open_by_a_quit() {
    let (dir, store) = temp_store();
    let w = store
        .create_workspace(ws("RFL", vec![folder(&dir, "app")]))
        .unwrap();
    let busy = store.create_chat(&w.id, "busy").unwrap();
    let calm = store.create_chat(&w.id, "calm").unwrap();
    store
        .set_chat_status(&busy.id, ChatStatus::Running)
        .unwrap();
    assert_eq!(store.reset_running_chats().unwrap(), 1);
    assert_eq!(store.get_chat(&busy.id).unwrap().status, ChatStatus::Idle);
    let events = store.list_events(&busy.id, None).unwrap();
    assert!(matches!(
        events.last().unwrap().event,
        forge_core::events::ForgeEvent::TurnFinished { stopped: true, .. }
    ));
    assert!(store.list_events(&calm.id, None).unwrap().is_empty());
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
fn delete_chat_removes_it_and_its_events() {
    let (dir, store) = temp_store();
    let w = store
        .create_workspace(ws("RFL", vec![folder(&dir, "app")]))
        .unwrap();
    let chat = store.create_chat(&w.id, "c").unwrap();
    store
        .append_events(
            &chat.id,
            &[forge_core::events::ForgeEvent::TextDone { text: "x".into() }],
        )
        .unwrap();
    store.delete_chat(&chat.id).unwrap();
    assert!(store.list_chats(&w.id).unwrap().is_empty());
    assert!(store.list_events(&chat.id, None).unwrap().is_empty());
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
                notes: None,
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
fn chat_pr_link_round_trips() {
    let (dir, store) = temp_store();
    let w = store
        .create_workspace(ws("RFL", vec![folder(&dir, "app")]))
        .unwrap();
    let chat = store.create_chat(&w.id, "c").unwrap();
    assert_eq!(chat.pr_number, None);
    store
        .set_chat_pr(&chat.id, 142, "https://github.com/o/r/pull/142", "Open")
        .unwrap();
    let got = store.get_chat(&chat.id).unwrap();
    assert_eq!(got.pr_number, Some(142));
    assert_eq!(
        got.pr_url.as_deref(),
        Some("https://github.com/o/r/pull/142")
    );
    assert_eq!(got.pr_state.as_deref(), Some("Open"));
}

#[test]
fn a_chat_runtime_can_change_only_before_its_session_exists() {
    let (d, store) = temp_store();
    let w = store
        .create_workspace(ws("w", vec![folder(&d, "a")]))
        .unwrap();
    let chat = store.create_chat(&w.id, "New chat").unwrap();
    assert_eq!(chat.runtime, "claude-code");
    store.set_chat_runtime(&chat.id, "codex").unwrap();
    assert_eq!(store.get_chat(&chat.id).unwrap().runtime, "codex");
    store.set_chat_session(&chat.id, "t1").unwrap();
    assert!(store.set_chat_runtime(&chat.id, "claude-code").is_err());
    assert_eq!(store.get_chat(&chat.id).unwrap().runtime, "codex");
}

#[test]
fn a_workspace_keeps_its_project_notes_and_can_drop_them() {
    use forge_core::store::ProjectNotes;
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(&dir.path().join("forge.db")).unwrap();
    let app = folder(&dir, "app");
    let notes = folder(&dir, "notes");
    let mut input = ws("RFL", vec![app]);
    input.notes = Some(ProjectNotes {
        path: notes.clone(),
        helm: true,
    });
    let w = store.create_workspace(input.clone()).unwrap();
    assert_eq!(
        w.notes,
        Some(ProjectNotes {
            path: notes.clone(),
            helm: true
        })
    );
    input.notes = None;
    let w = store.update_workspace(&w.id, input.clone()).unwrap();
    assert_eq!(w.notes, None);
    input.notes = Some(ProjectNotes {
        path: "relative/notes".into(),
        helm: false,
    });
    assert!(store.update_workspace(&w.id, input).is_err());
}
