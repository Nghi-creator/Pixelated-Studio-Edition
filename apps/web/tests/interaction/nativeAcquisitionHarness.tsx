import { useState } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter, Route, Routes } from "react-router";
import { RequireEngineConnection } from "../../src/features/local-engine/RequireEngineConnection";
import { setEngineConnectionStatus } from "../../src/lib/engine/engineConnectionState";
import { saveAutomaticResearchExport } from "../../src/features/research-mode/run/automaticResearchExport";

// This is a local, isolated UI regression harness, not a live engine or research trace.
setEngineConnectionStatus("online");
export function CaptureFixture() {
  const [count, setCount] = useState(0);
  return <button onClick={() => setCount(v => v + 1)}>Capture state: {count}</button>;
}
export function Harness() {
  const [result, setResult] = useState("");
  return <>
    <button onClick={() => setEngineConnectionStatus("offline")}>Health probe failed</button>
    <button onClick={() => setEngineConnectionStatus("checking")}>Checking engine</button>
    <button onClick={() => setEngineConnectionStatus("online")}>Health recovered</button>
    <button onClick={() => setEngineConnectionStatus("rejected")}>Access rejected</button>
    <button onClick={() => void (async () => {
      try {
        // The fixture uses origin-private filesystem only. No user file permission is granted.
        const dir = await navigator.storage.getDirectory();
        const filename = `fixture-${crypto.randomUUID()}.tar`;
        const data = new Blob(["fixture bytes only"]);
        const receipt = await saveAutomaticResearchExport(dir, { filename, blob: data });
        const written = await (await dir.getFileHandle(filename)).getFile();
        if ((await written.text()) !== "fixture bytes only" || receipt.size !== data.size) throw new Error("Bytes mismatch");
        await dir.removeEntry(filename);
        setResult("Native file write verified");
      } catch (error) { setResult(String(error)); }
    })()}>Verify native file write</button>
    <p role="status">{result}</p>
    <MemoryRouter initialEntries={["/research/play/fixture"]}>
      <Routes>
        <Route element={<RequireEngineConnection />}>
          <Route path="/research/play/:id" element={<CaptureFixture />} />
        </Route>
        <Route path="/engine" element={<p>Engine access required</p>} />
      </Routes>
    </MemoryRouter>
  </>;
}
createRoot(document.getElementById("root")!).render(<Harness />);
