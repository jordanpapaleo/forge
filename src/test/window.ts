// A fake current window for tests: `requestClose()` runs the close-requested
// handlers like Tauri does and says whether the window would close.
type CloseHandler = (event: { preventDefault(): void }) => void | Promise<void>;

const handlers = new Set<CloseHandler>();

export const fakeWindow = {
  async onCloseRequested(handler: CloseHandler) {
    handlers.add(handler);
    return () => {
      handlers.delete(handler);
    };
  },
};

/** Asks every handler; true when none prevented the close. */
export async function requestClose(): Promise<boolean> {
  let prevented = false;
  for (const h of [...handlers]) await h({ preventDefault: () => (prevented = true) });
  return !prevented;
}
