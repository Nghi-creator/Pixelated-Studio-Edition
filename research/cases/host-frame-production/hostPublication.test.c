// No game or camera. Exercise the public Libretro video refresh callback.
#include "hostPublication.h"
#include <assert.h>
#include <stdio.h>

static unsigned frames;
static uint64_t first, last;

static void publish(const void *pixels, unsigned w, unsigned h, size_t pitch) {
    assert(w == 1 && h == 1 && pitch == sizeof(unsigned));
    assert(*(const unsigned *)pixels == frames);
    struct timespec ts;
    assert(clock_gettime(CLOCK_MONOTONIC, &ts) == 0);
    uint64_t now = (uint64_t)ts.tv_sec * 1000000000 + ts.tv_nsec;
    if (frames == 0) first = now;
    last = now;
    frames++;
}

int main(void) {
    struct publication_clock clock = {0};
    for (unsigned i = 0; i < 16; ++i)
        assert(publish_at_30hz(&clock, publish, &i, 1, 1, sizeof(i)));
    assert(frames == 16 && last - first >= 490000000 && last - first < 800000000);
    printf("%u callbacks over %.1f ms\n", frames, (last - first) / 1e6);
}
