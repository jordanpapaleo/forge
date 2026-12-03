use forge_core::store::{NewFolder, NewTodo, NewWorkspace, Store, TodoKind, TodoStatus};

fn setup() -> (tempfile::TempDir, Store, String, String) {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(&dir.path().join("forge.db")).unwrap();
    let app = dir.path().join("app");
    std::fs::create_dir_all(&app).unwrap();
    let w = store
        .create_workspace(NewWorkspace {
            name: "w".into(),
            folders: vec![NewFolder {
                path: app,
                read_only: false,
            }],
            model_override: None,
            dev_command: None,
            require_signed: false,
            notes: None,
        })
        .unwrap();
    let chat = store.create_chat(&w.id, "c").unwrap();
    (dir, store, w.id, chat.id)
}

fn task(title: &str) -> NewTodo {
    NewTodo {
        kind: TodoKind::Task,
        title: title.into(),
        detail: String::new(),
        file: None,
        line: None,
        severity: None,
    }
}

#[test]
fn add_list_and_close_items() {
    let (_d, store, ws, chat) = setup();
    let a = store
        .add_todo(&ws, Some(&chat), task("Add the Stripe key"))
        .unwrap();
    assert_eq!(a.status, TodoStatus::Open);
    assert_eq!(a.chat_id.as_deref(), Some(chat.as_str()));
    let b = store
        .add_todo(
            &ws,
            None,
            NewTodo {
                kind: TodoKind::Finding,
                title: "Unchecked unwrap".into(),
                detail: "Panics on empty input".into(),
                file: Some("src/lib.rs".into()),
                line: Some(42),
                severity: Some("important".into()),
            },
        )
        .unwrap();
    assert_eq!(store.list_todos(&ws, false).unwrap().len(), 2);

    let done = store
        .set_todo_status(&a.id, TodoStatus::Resolved, Some("Added it"))
        .unwrap();
    assert_eq!(done.status, TodoStatus::Resolved);
    assert_eq!(done.note.as_deref(), Some("Added it"));
    let open = store.list_todos(&ws, false).unwrap();
    assert_eq!(
        open.iter().map(|t| t.id.clone()).collect::<Vec<_>>(),
        vec![b.id.clone()]
    );
    assert_eq!(store.list_todos(&ws, true).unwrap().len(), 2);
}

#[test]
fn update_changes_only_given_fields() {
    let (_d, store, ws, _) = setup();
    let a = store.add_todo(&ws, None, task("Old")).unwrap();
    let u = store
        .update_todo(&a.id, Some("New".into()), Some("More detail".into()), None)
        .unwrap();
    assert_eq!(
        (u.title.as_str(), u.detail.as_str(), u.kind),
        ("New", "More detail", TodoKind::Task)
    );
}

#[test]
fn titles_are_required_and_unknown_ids_are_errors() {
    let (_d, store, ws, _) = setup();
    assert!(store.add_todo(&ws, None, task("   ")).is_err());
    assert!(store
        .set_todo_status("nope", TodoStatus::Dismissed, None)
        .is_err());
    assert!(store.get_todo("nope").is_err());
}

#[test]
fn items_go_with_their_workspace() {
    let (_d, store, ws, _) = setup();
    store.add_todo(&ws, None, task("x")).unwrap();
    store.delete_workspace(&ws).unwrap();
    assert!(store.list_todos(&ws, true).unwrap().is_empty());
}
