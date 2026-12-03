import { createForgeLayout, LEFT_BOUNDS } from "./layout";

beforeEach(() => localStorage.clear());

it("uses the design defaults for the left panel", () => {
  expect(createForgeLayout().getState()).toEqual({ left: { open: true, width: 264 } });
  expect(createForgeLayout().bounds("left")).toEqual(LEFT_BOUNDS);
});

it("persists toggles and widths across re-creation", () => {
  const a = createForgeLayout();
  a.toggle("left");
  a.resize("left", 300);
  expect(createForgeLayout().getState().left).toEqual({ open: false, width: 300 });
});

it("keeps the left width's minimum but has no fixed maximum", () => {
  const layout = createForgeLayout();
  layout.resize("left", 5000);
  expect(layout.getState().left?.width).toBe(5000);
  layout.resize("left", 10);
  expect(layout.getState().left?.width).toBe(LEFT_BOUNDS.min);
});

it("carries over the left panel from the old forge.layout format", () => {
  localStorage.setItem(
    "forge.layout",
    JSON.stringify({ leftOpen: false, leftWidth: 333, rightOpen: true, rightWidth: 600 }),
  );
  expect(createForgeLayout().getState().left).toEqual({ open: false, width: 333 });
});

it("survives garbage in storage", () => {
  localStorage.setItem("forge.panels", "{not json");
  expect(createForgeLayout().getState().left?.width).toBe(264);
});
