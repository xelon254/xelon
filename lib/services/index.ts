import { createDemoAccountService } from "@/lib/services/demo/account";
import { createDemoExecutionService } from "@/lib/services/demo/execution";
import { createDemoMarketDataService } from "@/lib/services/demo/market-data";
import { createLiveAccountService } from "@/lib/services/live/account";
import { createLiveExecutionService } from "@/lib/services/live/execution";
import { createLiveMarketDataService } from "@/lib/services/live/market-data";
import { getMode } from "@/lib/services/mode";
import type { DataMode, Services } from "@/lib/services/types";

let demo: Services | null = null;
let live: Services | null = null;

export function createDemoServices(): Services {
  if (!demo) {
    const account = createDemoAccountService();
    const marketData = createDemoMarketDataService();
    demo = {
      mode: "demo",
      marketData,
      execution: createDemoExecutionService(account, marketData),
      account,
    };
  }
  return demo;
}

export function createLiveServices(): Services {
  if (!live) {
    const account = createLiveAccountService();
    live = {
      mode: "live",
      marketData: createLiveMarketDataService(),
      execution: createLiveExecutionService(account),
      account,
    };
  }
  return live;
}

/**
 * Adapter factory. Components must not call this directly — they read data
 * through the hooks in `lib/hooks`, passing the mode from `useDataMode` so the
 * runtime switch and SSR hydration agree on one adapter set.
 */
export function getServices(mode: DataMode = getMode()): Services {
  return mode === "live" ? createLiveServices() : createDemoServices();
}