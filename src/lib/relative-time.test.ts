import { relativeTime } from "./relative-time";

const now = new Date("2026-12-01T12:00:00Z");

it.each([
  ["2026-12-01T11:59:30Z", "now"],
  ["2026-12-01T11:55:00Z", "5m"],
  ["2026-12-01T10:00:00Z", "2h"],
  ["2026-11-30T12:00:00Z", "1d"],
  ["2026-11-01T12:00:00Z", "30d"],
])("%s → %s", (iso, label) => {
  expect(relativeTime(iso, now)).toBe(label);
});
