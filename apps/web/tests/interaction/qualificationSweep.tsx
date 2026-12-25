import { createRoot } from "react-dom/client";
import { MemoryRouter, Routes, Route } from "react-router";
import ResearchRunSetup from "../../src/features/research-mode/pages/ResearchRunSetup";

createRoot(document.getElementById("root")!).render(
  <MemoryRouter initialEntries={["/research/games/synthetic/setup"]}>
    <Routes>
      <Route path="/research/games/:id/setup" element={<ResearchRunSetup />} />
    </Routes>
  </MemoryRouter>,
);
