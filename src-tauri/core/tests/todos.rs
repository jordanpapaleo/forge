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
            notes: Vec::new(),
        })
        .unwrap();
    // Chats live in Voltron's chat store, so this is just an id.
    (dir, store, w.id, "01CHAT".into())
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

#[test]
fn an_item_can_come_from_a_chat_forge_db_does_not_hold() {
    // Chats now live in chats.sqlite, so a to-do's chat id is not a
    // foreign key into forge.db's old chats table.
    let (_d, store, ws, _) = setup();
    let a = store
        .add_todo(&ws, Some("01NOT_IN_FORGE_DB"), task("Check it"))
        .unwrap();
    assert_eq!(a.chat_id.as_deref(), Some("01NOT_IN_FORGE_DB"));
}

#[test]
fn unlinking_a_chat_keeps_its_items_without_the_chat() {
    let (_d, store, ws, chat) = setup();
    let mine = store.add_todo(&ws, Some(&chat), task("Mine")).unwrap();
    let other = store.add_todo(&ws, Some("01OTHER"), task("Other")).unwrap();
    assert_eq!(store.unlink_chat_todos(&chat).unwrap(), 1);
    assert_eq!(store.get_todo(&mine.id).unwrap().chat_id, None);
    assert_eq!(store.get_todo(&mine.id).unwrap().title, "Mine");
    assert_eq!(
        store.get_todo(&other.id).unwrap().chat_id.as_deref(),
        Some("01OTHER")
    );
}

#[test]
fn items_survive_the_upgrade_that_drops_the_chat_foreign_key() {
    // A v6 database (to-dos referencing forge.db chats) opened by this
    // version keeps every item and its chat id.
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("forge.db");
    {
        let conn = rusqlite::Connection::open(&path).unwrap();
        for sql in [
            include_str!("../migrations/001_init.sql"),
            include_str!("../migrations/002_chat_events.sql"),
            include_str!("../migrations/003_git_github.sql"),
            include_str!("../migrations/004_chat_connection.sql"),
            include_str!("../migrations/005_project_notes.sql"),
            include_str!("../migrations/006_todos.sql"),
        ] {
            conn.execute_batch(sql).unwrap();
        }
        conn.execute_batch(
            "PRAGMA user_version = 6;
             INSERT INTO workspaces(id, name, created_at, updated_at) VALUES ('w', 'w', 't', 't');
             INSERT INTO chats(id, workspace_id, title, created_at, updated_at) VALUES ('c', 'w', 'c', 't', 't');
             INSERT INTO todos(id, workspace_id, chat_id, kind, title, detail, file, line, severity, status, note, created_at, updated_at)
               VALUES ('t1', 'w', 'c', 'finding', 'Fix it', 'why', 'a.rs', 3, 'minor', 'resolved', 'done', 't0', 't1');",
        )
        .unwrap();
    }
    let store = Store::open(&path).unwrap();
    let t = store.get_todo("t1").unwrap();
    assert_eq!(t.chat_id.as_deref(), Some("c"));
    assert_eq!(t.kind, TodoKind::Finding);
    assert_eq!(t.line, Some(3));
    assert_eq!(t.status, TodoStatus::Resolved);
    assert_eq!(t.note.as_deref(), Some("done"));
    assert_eq!(store.list_todos("w", true).unwrap().len(), 1);
    store.add_todo("w", Some("01NEW"), task("New")).unwrap();
}
