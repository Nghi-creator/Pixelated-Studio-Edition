import { createRoot } from "react-dom/client";
import { MemoryRouter, Routes, Route } from "react-router";
import { RequireEngineConnection } from "../../src/features/local-engine/RequireEngineConnection";
import { setEngineConnectionStatus } from "../../src/lib/engine/engineConnectionState";
import ResearchRunSetup from "../../src/features/research-mode/pages/ResearchRunSetup";

setEngineConnectionStatus("online");
createRoot(document.getElementById("root")!).render(
  <>
  <button onClick={() => setEngineConnectionStatus("offline")}>Health probe failed</button>
  <button onClick={() => setEngineConnectionStatus("checking")}>Checking engine</button>
  <button onClick={() => setEngineConnectionStatus("online")}>Health recovered</button>
  <button onClick={() => setEngineConnectionStatus("rejected")}>Access rejected</button>
  <MemoryRouter initialEntries={["/research/games/synthetic/setup"]}>
    <Routes>
      <Route element={<RequireEngineConnection />}>
        <Route path="/research/games/:id/setup" element={<ResearchRunSetup />} />
      </Route>
      <Route path="/engine" element={<p>Engine access required</p>} />
    </Routes>
  </MemoryRouter>
  </>,
);
