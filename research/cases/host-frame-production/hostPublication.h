#ifndef PIXELATED_HOST_PUBLICATION_H
#define PIXELATED_HOST_PUBLICATION_H
#include <errno.h>
#include <stdbool.h>
#include <stdint.h>
#include <stddef.h>
#include <time.h>

// Research core only. Pace the synchronous Libretro publication callback
// before the frontend renders to X11. One clock per game, no catch-up bursts.
typedef void (*video_refresh)(const void *, unsigned, unsigned, size_t);
struct publication_clock { uint64_t next_ns; };

static inline bool publish_at_30hz(struct publication_clock *clock, video_refresh refresh,
                                  const void *pixels, unsigned width, unsigned height, size_t pitch) {
    if (!clock || !refresh) return false;
    for (;;) {
        struct timespec now;
        if (clock_gettime(CLOCK_MONOTONIC, &now) != 0) return false;
        uint64_t ns = (uint64_t)now.tv_sec * 1000000000 + now.tv_nsec;
        if (ns >= clock->next_ns) {
            clock->next_ns = ns + 33333334;
            refresh(pixels, width, height, pitch);
            return true;
        }
        struct timespec sleep_for = {0, (long)(clock->next_ns - ns)};
        if (nanosleep(&sleep_for, NULL) != 0 && errno != EINTR) return false;
    }
}
#include <stdio.h>
#include <stdlib.h>

// The research image runs one core per process. Never append to another trial.
static inline void publish_trial_frame(video_refresh refresh, const void *pixels,
                                       unsigned width, unsigned height, size_t pitch) {
    static struct publication_clock clock;
    static FILE *witness;
    static unsigned count;
    if (!witness) witness = fopen("/tmp/research-publication.csv", "wx");
    if (!witness || ++count > 6000 ||
        !publish_at_30hz(&clock, refresh, pixels, width, height, pitch)) abort();
    struct timespec wall, mono;
    if (clock_gettime(CLOCK_REALTIME, &wall) || clock_gettime(CLOCK_MONOTONIC, &mono) ||
        fprintf(witness, "%lld%09ld,%lld%09ld,%u\n", (long long)wall.tv_sec, wall.tv_nsec,
                (long long)mono.tv_sec, mono.tv_nsec, count) < 0 || fflush(witness)) abort();
}
#endif
