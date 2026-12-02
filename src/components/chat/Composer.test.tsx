import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useToastStore } from "../../store/toast";
import { handle } from "../../test/backend";
import { Composer } from "./Composer";

function setup(props: Partial<Parameters<typeof Composer>[0]> = {}) {
  const onSend = vi.fn();
  render(<Composer chatId="C1" contextPercent={38} onSend={onSend} {...props} />);
  return { onSend, box: screen.getByRole("textbox", { name: "Message the agent" }) };
}

function pasteImage(target: Element, type: string, size: number, name = "shot.png") {
  const file = new File([new Uint8Array(size)], name, { type });
  fireEvent.paste(target, {
    clipboardData: { items: [{ kind: "file", type, getAsFile: () => file }], getData: () => "" },
  });
}

beforeEach(() => {
  handle("attachment_save", ({ mediaType }) => ({
    path: `/data/attachments/C1/${Math.random()}.png`,
    mediaType,
    width: 4,
    height: 4,
  }));
});

it("Enter sends; Shift+Enter makes a new line", async () => {
  const { onSend, box } = setup();
  expect(box).toHaveAttribute(
    "placeholder",
    "Send a follow-up — @ to add files, folders or Helm notes",
  );
  await userEvent.type(box, "one{Shift>}{Enter}{/Shift}two");
  expect(box).toHaveValue("one\ntwo");
  await userEvent.type(box, "{Enter}");
  expect(onSend).toHaveBeenCalledWith("one\ntwo", [], { model: null, mode: "agent" });
  expect(box).toHaveValue("");
});

it("Send is disabled for empty or whitespace and Enter does nothing", async () => {
  const { onSend, box } = setup();
  expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();
  await userEvent.type(box, "   {Enter}");
  expect(onSend).not.toHaveBeenCalled();
});

it("a fast double Enter sends once", async () => {
  const { onSend, box } = setup();
  await userEvent.type(box, "hi");
  fireEvent.keyDown(box, { key: "Enter" });
  fireEvent.keyDown(box, { key: "Enter" });
  expect(onSend).toHaveBeenCalledTimes(1);
});

it("mode and model pickers pass their values", async () => {
  const { onSend, box } = setup();
  await userEvent.click(screen.getByRole("button", { name: "Mode: Agent" }));
  await userEvent.click(screen.getByRole("menuitemradio", { name: "Plan" }));
  await userEvent.click(screen.getByRole("button", { name: "Model: Default model" }));
  await userEvent.click(screen.getByRole("menuitemradio", { name: "Claude Sonnet 5.5" }));
  expect(screen.getByRole("button", { name: "Model: Claude Sonnet 5.5" })).toBeInTheDocument();
  await userEvent.type(box, "go{Enter}");
  expect(onSend).toHaveBeenCalledWith("go", [], { model: "claude-sonnet-5-5", mode: "plan" });
});

it("shows the context meter", () => {
  setup();
  expect(screen.getByText("38% context")).toBeInTheDocument();
});

it("pasting an image adds a removable thumbnail and allows sending with no text", async () => {
  const { onSend, box } = setup();
  pasteImage(box, "image/png", 100);
  const remove = await screen.findByRole("button", { name: "Remove image 1" });
  expect(screen.getByRole("button", { name: "Send" })).toBeEnabled();
  await userEvent.click(remove);
  expect(screen.queryByRole("button", { name: "Remove image 1" })).not.toBeInTheDocument();
  pasteImage(box, "image/png", 100);
  await screen.findByRole("button", { name: "Remove image 1" });
  fireEvent.keyDown(box, { key: "Enter" });
  expect(onSend).toHaveBeenCalledWith("", [expect.objectContaining({ mediaType: "image/png" })], {
    model: null,
    mode: "agent",
  });
  expect(screen.queryByRole("button", { name: "Remove image 1" })).not.toBeInTheDocument();
});

it("rejects a 6 MB image and a BMP with a toast naming the limit", async () => {
  const { box } = setup();
  pasteImage(box, "image/png", 6 * 1024 * 1024);
  pasteImage(box, "image/bmp", 10, "x.bmp");
  const messages = useToastStore.getState().toasts.map((t) => t.message);
  expect(messages.some((m) => m.includes("5 MB"))).toBe(true);
  expect(messages.some((m) => m.includes("PNG, JPEG, GIF or WebP"))).toBe(true);
  expect(screen.queryByRole("button", { name: /Remove image/ })).not.toBeInTheDocument();
});

it("rejects a 21st image", async () => {
  const { box } = setup();
  for (let i = 0; i < 21; i++) pasteImage(box, "image/png", 10);
  await screen.findByRole("button", { name: "Remove image 20" });
  expect(screen.queryByRole("button", { name: "Remove image 21" })).not.toBeInTheDocument();
  expect(useToastStore.getState().toasts.some((t) => t.message.includes("20 images"))).toBe(true);
});

it("pasting plain text still pastes text", async () => {
  const { box } = setup();
  box.focus();
  await userEvent.paste("hello");
  expect(box).toHaveValue("hello");
});

it("the attach button opens a picker and dropped image files attach", async () => {
  setup();
  const input = screen.getByLabelText("Attach images") as HTMLInputElement;
  expect(input).toHaveAttribute("accept", "image/png,image/jpeg,image/gif,image/webp");
  await userEvent.upload(input, new File([new Uint8Array(10)], "a.png", { type: "image/png" }));
  await screen.findByRole("button", { name: "Remove image 1" });
  const zone = screen.getByRole("group", { name: "Composer" });
  fireEvent.drop(zone, {
    dataTransfer: { files: [new File([new Uint8Array(10)], "b.png", { type: "image/png" })] },
  });
  await screen.findByRole("button", { name: "Remove image 2" });
});

it("picker menus have a solid background and mark the current choice", async () => {
  setup();
  await userEvent.click(screen.getByRole("button", { name: "Mode: Agent" }));
  const menu = screen.getByRole("menu");
  expect(menu).toHaveClass("bg-base-200");
  expect(screen.getByRole("menuitemradio", { name: "Agent" })).toHaveAttribute(
    "aria-checked",
    "true",
  );
});

describe("slash menu", () => {
  const slash = [
    { name: "compact", kind: "command" as const },
    { name: "code-review", kind: "command" as const },
    { name: "helm-notes", kind: "skill" as const },
  ];
  function setupSlash() {
    const onSend = vi.fn();
    render(<Composer chatId="C1" contextPercent={null} onSend={onSend} slashItems={slash} />);
    return { onSend, box: screen.getByRole("textbox", { name: "Message the agent" }) };
  }

  it("typing / at the start lists commands and skills", async () => {
    const { box } = setupSlash();
    await userEvent.type(box, "/");
    const list = screen.getByRole("listbox", { name: "Commands" });
    expect(
      within(list)
        .getAllByRole("option")
        .map((o) => o.textContent),
    ).toEqual(["/compactcommand", "/code-reviewcommand", "/helm-notesskill"]);
  });

  it("typing narrows the list; Enter picks instead of sending", async () => {
    const { box, onSend } = setupSlash();
    await userEvent.type(box, "/cod");
    expect(screen.getAllByRole("option")).toHaveLength(1);
    await userEvent.keyboard("{Enter}");
    expect(box).toHaveValue("/code-review ");
    expect(onSend).not.toHaveBeenCalled();
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
  });

  it("arrow keys move the selection and Tab picks", async () => {
    const { box } = setupSlash();
    await userEvent.type(box, "/");
    await userEvent.keyboard("{ArrowDown}{ArrowDown}");
    expect(screen.getAllByRole("option")[2]).toHaveAttribute("aria-selected", "true");
    await userEvent.keyboard("{Tab}");
    expect(box).toHaveValue("/helm-notes ");
  });

  it("Escape closes the menu and Enter then sends", async () => {
    const { box, onSend } = setupSlash();
    await userEvent.type(box, "/compact");
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    await userEvent.keyboard("{Enter}");
    expect(onSend).toHaveBeenCalledWith("/compact", [], { model: null, mode: "agent" });
  });

  it("clicking an option picks it", async () => {
    const { box } = setupSlash();
    await userEvent.type(box, "/");
    await userEvent.click(screen.getByRole("option", { name: /helm-notes/ }));
    expect(box).toHaveValue("/helm-notes ");
  });

  it("no menu for a / that isn't at the start, or after a space", async () => {
    const { box } = setupSlash();
    await userEvent.type(box, "see /tmp");
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    await userEvent.clear(box);
    await userEvent.type(box, "/compact now");
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
  });
});
