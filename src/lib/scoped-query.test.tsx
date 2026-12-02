import { act, render, screen } from "@testing-library/react";
import { emitRefresh, useScopedQuery } from "./scoped-query";

function Probe({
  workspaceId,
  load,
}: {
  workspaceId: string;
  load: (id: string) => Promise<string>;
}) {
  const { data } = useScopedQuery("probe", workspaceId, load);
  return <div>{data ?? "…"}</div>;
}

it("shows data for the current workspace", async () => {
  render(<Probe workspaceId="w1" load={async (id) => `data:${id}`} />);
  expect(await screen.findByText("data:w1")).toBeInTheDocument();
});

it("discards a response that arrives after the workspace changed", async () => {
  let resolveOld: (v: string) => void = () => {};
  const load = (id: string) =>
    id === "w1"
      ? new Promise<string>((r) => {
          resolveOld = r;
        })
      : Promise.resolve("data:w2");
  const { rerender } = render(<Probe workspaceId="w1" load={load} />);
  rerender(<Probe workspaceId="w2" load={load} />);
  expect(await screen.findByText("data:w2")).toBeInTheDocument();
  await act(async () => resolveOld("data:w1"));
  expect(screen.queryByText("data:w1")).not.toBeInTheDocument();
  expect(screen.getByText("data:w2")).toBeInTheDocument();
});

it("reloads when its workspace is refreshed, not when another is", async () => {
  let n = 0;
  render(<Probe workspaceId="w1" load={async () => `n${++n}`} />);
  await screen.findByText("n1");
  await act(async () => emitRefresh("w2"));
  expect(screen.getByText("n1")).toBeInTheDocument();
  await act(async () => emitRefresh("w1"));
  expect(await screen.findByText("n2")).toBeInTheDocument();
});

it("an older reload that resolves last doesn't overwrite newer data", async () => {
  const resolvers: ((v: string) => void)[] = [];
  const load = () => new Promise<string>((r) => resolvers.push(r));
  render(<Probe workspaceId="w1" load={load} />);
  await act(async () => emitRefresh("w1"));
  await act(async () => resolvers[1]("new"));
  await act(async () => resolvers[0]("old"));
  expect(screen.getByText("new")).toBeInTheDocument();
});

it("never renders the previous workspace's data after a switch", async () => {
  let resolveW2: (v: string) => void = () => {};
  const load = (id: string) =>
    id === "w1" ? Promise.resolve("data:w1") : new Promise<string>((r) => (resolveW2 = r));
  const { rerender } = render(<Probe workspaceId="w1" load={load} />);
  await screen.findByText("data:w1");
  rerender(<Probe workspaceId="w2" load={load} />);
  expect(screen.queryByText("data:w1")).not.toBeInTheDocument();
  await act(async () => resolveW2("data:w2"));
  expect(screen.getByText("data:w2")).toBeInTheDocument();
});
