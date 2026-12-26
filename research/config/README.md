# Research configuration

protocol.json is the versioned source of truth for the seven-case producer catalogue, approved origins, calibration sweep count and fixed capture coverage. These are protocol constants, not user-editable run settings. A change to scientific timing, sampling or case definitions requires compatible analyzer configuration and fresh qualification. The desktop build copies this file into its trusted app archive; the native runner uses the packaged original. Executable discovery lives in research/shared/runtime/executables.mjs.

Before collecting held-out runs, use the offline verification command `npm run research:check-contract -- /path/to/latency_fingerprinting/src/latency_fingerprinting/config`. It compares the checked-out consumer catalogue, capture windows and minimum training groups without coupling packaged Pixelated to a sibling checkout.
