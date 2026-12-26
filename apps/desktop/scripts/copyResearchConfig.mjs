import { copyFileSync } from "node:fs";
copyFileSync(new URL("../../../research/config/protocol.json", import.meta.url), new URL("../dist/research-config.json", import.meta.url));
