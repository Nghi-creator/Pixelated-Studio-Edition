"""New seed-7 X11 workload recipe, not a reconstruction of historical scene bytes."""

import ctypes
import random
import time

WIDTH, HEIGHT, SIZE, COUNT, SEED = 1280, 720, 32, 512, 7


def shapes():
    rng = random.Random(SEED)
    return tuple((rng.randrange(WIDTH - SIZE), rng.randrange(HEIGHT - SIZE),
                  rng.choice((-5, -3, 3, 5)), rng.choice((-4, -2, 2, 4)),
                  rng.randrange(0x1000000)) for _ in range(COUNT))


def positions(frame, *, pilot=False):
    if type(pilot) is not bool or type(frame) is not int or not 0 <= frame <= (16200 if pilot else 1800):
        raise ValueError("bounded nonnegative scene frame required")
    return tuple(((x + dx * frame) % (WIDTH - SIZE),
                  (y + dy * frame) % (HEIGHT - SIZE), color)
                 for x, y, dx, dy, color in shapes())


def main():
    import os
    pilot = os.environ.get("N11_N5_FIXTURE_PILOT") == "1"
    x = ctypes.CDLL("libX11.so.6")
    pointer, number, unsigned = ctypes.c_void_p, ctypes.c_int, ctypes.c_ulong
    signatures = {
        "XOpenDisplay": ([ctypes.c_char_p], pointer),
        "XDefaultScreen": ([pointer], number),
        "XRootWindow": ([pointer, number], unsigned),
        "XCreateSimpleWindow": ([pointer, unsigned, number, number, ctypes.c_uint,
                                 ctypes.c_uint, ctypes.c_uint, unsigned, unsigned], unsigned),
        "XCreateGC": ([pointer, unsigned, unsigned, pointer], pointer),
        "XMapWindow": ([pointer, unsigned], number),
        "XSetForeground": ([pointer, pointer, unsigned], number),
        "XFillRectangle": ([pointer, unsigned, pointer, number, number,
                            ctypes.c_uint, ctypes.c_uint], number),
        "XFlush": ([pointer], number), "XFreeGC": ([pointer, pointer], number),
        "XDestroyWindow": ([pointer, unsigned], number), "XCloseDisplay": ([pointer], number),
    }
    for name, (args, result) in signatures.items():
        getattr(x, name).argtypes, getattr(x, name).restype = args, result
    display = x.XOpenDisplay(b":99")
    if not display:
        raise ValueError("owned fixture display unavailable")
    window = gc = None
    try:
        window = x.XCreateSimpleWindow(display, x.XRootWindow(display, x.XDefaultScreen(display)),
                                      0, 0, WIDTH, HEIGHT, 0, 0, 0)
        gc = x.XCreateGC(display, window, 0, None)
        if not window or not gc:
            raise ValueError("scene allocation unavailable")
        x.XMapWindow(display, window)
        origin = time.monotonic()
        frames = 7201 if os.environ.get("N11_N5_WITNESS_CASE") == "1" and pilot else 16201 if pilot else 1801
        for frame in range(frames):
            x.XSetForeground(display, gc, 0)
            x.XFillRectangle(display, window, gc, 0, 0, WIDTH, HEIGHT)
            for left, top, color in positions(frame, pilot=pilot):
                x.XSetForeground(display, gc, color)
                x.XFillRectangle(display, window, gc, left, top, SIZE, SIZE)
            x.XFlush(display)
            time.sleep(max(0, origin + (frame + 1) / 30 - time.monotonic()))
    finally:
        if gc:
            x.XFreeGC(display, gc)
        if window:
            x.XDestroyWindow(display, window)
        x.XCloseDisplay(display)


if __name__ == "__main__":
    main()
