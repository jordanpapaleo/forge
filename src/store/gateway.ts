// The AI gateway connection: its saved address and the models it offered the
// last time it was checked. Shared by Settings › Models and the composer's
// model picker.
import { create } from "zustand";
import type { GatewayStatus } from "../bindings/GatewayStatus";
import { api } from "../lib/api";
import { reportError } from "./toast";

export const GATEWAY_URL_KEY = "gateway.url";

interface GatewayState {
  /** The address saved after a successful test; null when not set up. */
  url: string | null;
  status: GatewayStatus | null;
  /** Reads the saved address and checks it. */
  load: () => Promise<void>;
  /** Checks an address; on success it is saved and becomes the gateway. */
  test: (url: string) => Promise<GatewayStatus | null>;
  disconnect: () => Promise<void>;
}

export const useGatewayStore = create<GatewayState>((set) => ({
  url: null,
  status: null,
  load: async () => {
    try {
      const saved = (await api.settingsGet(GATEWAY_URL_KEY))?.trim() || null;
      if (!saved) {
        set({ url: null, status: null });
        return;
      }
      set({ url: saved, status: await api.gatewayCheck(saved) });
    } catch (e) {
      reportError("Couldn't check the AI gateway", e);
    }
  },
  test: async (url) => {
    const address = url.trim();
    try {
      const status = await api.gatewayCheck(address);
      set({ status });
      if (status.reachable) {
        await api.settingsSet(GATEWAY_URL_KEY, address);
        set({ url: address });
      }
      return status;
    } catch (e) {
      reportError("Couldn't check the AI gateway", e);
      return null;
    }
  },
  disconnect: async () => {
    try {
      await api.settingsSet(GATEWAY_URL_KEY, "");
      set({ url: null, status: null });
    } catch (e) {
      reportError("Couldn't disconnect the AI gateway", e);
    }
  },
}));
