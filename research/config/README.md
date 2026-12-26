# Research configuration

protocol.json is the versioned source of truth for the seven-case producer catalogue, approved origins, calibration sweep count and fixed capture coverage. These are protocol constants, not user-editable run settings. A change to scientific timing, sampling or case definitions requires compatible analyzer configuration and fresh qualification. The desktop build copies this file into its trusted app archive; the native runner uses the packaged original. Executable discovery lives in research/shared/runtime/executables.mjs.
