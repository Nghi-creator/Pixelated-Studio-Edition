// Dedicated loopback host only. The default player route never imports this entry.
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router";
import { PlayerExperience } from "../../../../../apps/web/src/features/player/components/shell/PlayerExperience";
import { mountPrivateHealthyHost } from "./privateHealthyPlayer.mjs";
import type { ComponentProps } from "react";

export function mountPrivateHealthyOperator(
  container: HTMLElement,
  identity: {runId: string; sourceId: string; gameId: string},
  bridge: {
    isIssued: (challenge: unknown) => Promise<boolean>;
    retain: (snapshot: unknown) => Promise<unknown>;
  },
) {
  if (!["127.0.0.1", "localhost", "[::1]"].includes(location.hostname) ||
      window !== window.top || typeof bridge.isIssued !== "function" ||
      typeof bridge.retain !== "function") throw Error("private loopback host required");
  const root = createRoot(container);
  let props: ComponentProps<typeof PlayerExperience>;
  const render = () => root.render(<MemoryRouter><PlayerExperience {...props}/></MemoryRouter>);
  mountPrivateHealthyHost({...identity, ...bridge, render(next: typeof props) {
    props = next;
    render();
  }});
  return {render, unmount: () => root.unmount()};
}
