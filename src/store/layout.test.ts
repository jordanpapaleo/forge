import { createLayoutStore, LEFT_BOUNDS } from "./layout";

it("uses the design defaults", () => {
  const s = createLayoutStore().getState();
  expect(s.leftOpen).toBe(true);
  expect(s.leftWidth).toBe(264);
  expect(s.rightOpen).toBe(true);
  expect(s.rightWidth).toBe(500);
  expect(s.rightTab).toBe("terminal");
});

it("persists toggles and widths across store re-creation", () => {
  const a = createLayoutStore();
  a.getState().toggleLeft();
  a.getState().resizeLeft(300);
  a.getState().setRightTab("changes");
  const b = createLayoutStore().getState();
  expect(b.leftOpen).toBe(false);
  expect(b.leftWidth).toBe(300);
  expect(b.rightTab).toBe("changes");
});

it("clamps the left width", () => {
  const s = createLayoutStore();
  s.getState().resizeLeft(5000);
  expect(s.getState().leftWidth).toBe(LEFT_BOUNDS.max);
});

it("survives garbage in storage", () => {
  localStorage.setItem("forge.layout", "{not json");
  expect(createLayoutStore().getState().leftWidth).toBe(264);
});
