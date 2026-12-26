// Fetch's header deadline alone does not bound streamed response bodies.
// Keep both time and actual streamed bytes bounded, and cancel incomplete reads.
export async function readBoundedJsonResponse(
  response: Response,
  { timeoutMs, maximumBytes, timeoutError }: {
    timeoutMs: number;
    maximumBytes: number;
    timeoutError: () => Error;
  },
): Promise<unknown> {
  if (!response.body) throw Error("Missing research response");
  if (timeoutMs <= 0) {
    void response.body.cancel().catch(() => {});
    throw timeoutError();
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let timer: ReturnType<typeof setTimeout> | undefined;
  let completed = false;
  try {
    const read = async () => {
      let body = "", size = 0;
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > maximumBytes) throw Error("Research response exceeds size limit");
        body += decoder.decode(value, { stream: true });
      }
      body += decoder.decode();
      return JSON.parse(body) as unknown;
    };
    const value = await Promise.race([
      read(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(timeoutError()), Math.ceil(timeoutMs));
      }),
    ]);
    completed = true;
    return value;
  } finally {
    clearTimeout(timer);
    if (!completed) void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
