# Disposable offline builds only. Both base images must be supplied explicitly.
ARG RUNTIME
ARG MGBA_BUILDER
ARG SAMPLER_RUNTIME
FROM ${SAMPLER_RUNTIME} AS corrected_sampler
FROM ${MGBA_BUILDER} AS paced_core
COPY cases/host-frame-production/hostPublication.h /tmp/mgba/src/platform/libretro/
RUN set -eu; file=/tmp/mgba/src/platform/libretro/libretro.c; \
    test "$(grep -Fc 'videoCallback(outputBuffer, width, height, BYTES_PER_PIXEL * 256);' "$file")" = 1; \
    sed -i '1i#include "hostPublication.h"' "$file"; \
    sed -i 's/videoCallback(outputBuffer, width, height, BYTES_PER_PIXEL \* 256);/publish_trial_frame(videoCallback, outputBuffer, width, height, BYTES_PER_PIXEL * 256);/' "$file"; \
    cmake --build /tmp/mgba/build --target mgba_libretro -j2; \
    find /tmp/mgba/build -name mgba_libretro.so -exec cp {} /out/ \;
FROM ${RUNTIME} AS host_frame_production_slowdown
COPY --from=paced_core /out/mgba_libretro.so /cores/mgba_libretro.so
# The installed desktop validates the base runtime fingerprint. Preserve that
# base and overlay only the independently corrected telemetry cadence module.
COPY --from=corrected_sampler /app/dist/src/telemetry/researchTelemetrySnapshot.js /app/dist/src/telemetry/researchTelemetrySnapshot.js
FROM ${RUNTIME} AS capture_pre_encode_delay
USER root
COPY cases/capture-pre-encode/captureDelay.py cases/capture-pre-encode/stageCamera.py /app/
RUN python3 /app/stageCamera.py
COPY --from=corrected_sampler /app/dist/src/telemetry/researchTelemetrySnapshot.js /app/dist/src/telemetry/researchTelemetrySnapshot.js
USER 10001:10001
