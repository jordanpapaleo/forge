import { fireEvent, render } from "@testing-library/react";
import { useUIStore } from "../store/ui";
import { useWorkspacesStore } from "../store/workspaces";
import { useShortcuts } from "./useShortcuts";

function Harness() {
  useShortcuts();
  return (
    <div>
      <input aria-label="field" />
      {/* biome-ignore lint/a11y/useSemanticElements: the test needs a contenteditable, not a textarea */}
      <div contentEditable role="textbox" tabIndex={0} aria-label="editor" />
    </div>
  );
}

const a = { view: "chat", workspaceId: "w1", chatId: "a" } as const;
const b = { view: "chat", workspaceId: "w1", chatId: "b" } as const;

beforeEach(() => {
  useWorkspacesStore.setState({
    workspaces: [{ id: "w1" }] as never,
    chatsByWorkspace: { w1: [{ id: "a" }, { id: "b" }] as never },
  });
  useUIStore.getState().reset();
  useUIStore.getState().navigate(a);
  useUIStore.getState().navigate(b);
});

it("⌘← goes back when focus is on the page", () => {
  render(<Harness />);
  fireEvent.keyDown(document.body, { key: "ArrowLeft", metaKey: true });
  expect(useUIStore.getState().current()).toEqual(a);
});

it("⌘← does nothing inside an input or contenteditable", () => {
  const { getByLabelText } = render(<Harness />);
  fireEvent.keyDown(getByLabelText("field"), { key: "ArrowLeft", metaKey: true });
  fireEvent.keyDown(getByLabelText("editor"), { key: "ArrowLeft", metaKey: true });
  expect(useUIStore.getState().current()).toEqual(b);
});

it("⌘, opens settings and Esc closes settings and the flyout", () => {
  render(<Harness />);
  fireEvent.keyDown(document.body, { key: ",", metaKey: true });
  expect(useUIStore.getState().settingsOpen).toBe(true);
  useUIStore.setState({ flyoutWorkspaceId: "w1" });
  fireEvent.keyDown(document.body, { key: "Escape" });
  expect(useUIStore.getState().settingsOpen).toBe(false);
  expect(useUIStore.getState().flyoutWorkspaceId).toBeNull();
});

it("⌘N starts a new chat in the current workspace", () => {
  const createChat = vi.fn(async () => ({}) as never);
  useWorkspacesStore.setState({ createChat });
  render(<Harness />);
  fireEvent.keyDown(document.body, { key: "n", metaKey: true });
  expect(createChat).toHaveBeenCalledWith("w1");
});

it("⌘[ and ⌘] step back and forward, and mouse buttons 3/4 too", () => {
  render(<Harness />);
  fireEvent.keyDown(document.body, { key: "[", metaKey: true });
  expect(useUIStore.getState().current()).toEqual(a);
  fireEvent.keyDown(document.body, { key: "]", metaKey: true });
  expect(useUIStore.getState().current()).toEqual(b);
  fireEvent.mouseUp(document.body, { button: 3 });
  expect(useUIStore.getState().current()).toEqual(a);
  fireEvent.mouseUp(document.body, { button: 4 });
  expect(useUIStore.getState().current()).toEqual(b);
});

it("⌘[ and ⌘→ do nothing while typing", () => {
  const { getByLabelText } = render(<Harness />);
  fireEvent.keyDown(getByLabelText("field"), { key: "[", metaKey: true });
  fireEvent.keyDown(getByLabelText("editor"), { key: "ArrowRight", metaKey: true });
  expect(useUIStore.getState().current()).toEqual(b);
});
