import type { Chat } from "../bindings/Chat";
import type { WorkspaceView } from "../bindings/WorkspaceView";

export function workspace(overrides: Partial<WorkspaceView> = {}): WorkspaceView {
  return {
    id: "w1",
    name: "reno-fitness-lab",
    modelOverride: null,
    devCommand: null,
    requireSigned: false,
    notes: null,
    folders: [
      {
        id: "f1",
        path: "/code/reno-fitness-lab",
        readOnly: false,
        isPrimary: true,
        exists: true,
        gitBranch: "main",
      },
      {
        id: "f2",
        path: "/code/rfl-infra",
        readOnly: false,
        isPrimary: false,
        exists: true,
        gitBranch: null,
      },
    ],
    ...overrides,
  };
}

export function chat(overrides: Partial<Chat> = {}): Chat {
  return {
    id: "c1",
    workspaceId: "w1",
    title: "OAuth consent screen",
    runtime: "claude-code",
    runtimeSessionId: null,
    model: null,
    connection: null,
    status: "idle",
    updatedAt: new Date().toISOString(),
    prNumber: null,
    prUrl: null,
    prState: null,
    ...overrides,
  };
}

export const unsigned = {
  enabled: false,
  format: "Gpg" as const,
  program: null,
  keyConfigured: false,
  onePassword: false,
};
