import { Apidly, ConnectionError } from "@apidly/sdk";

// Every attempt gets a 5 s timeout, and a GET is not retried in this example.
const apidly = new Apidly({ timeoutMs: 5_000, maxRetries: 0 });

try {
  const me = await apidly.me();
  console.log("balance:", me.balance);
} catch (error) {
  if (!(error instanceof ConnectionError)) throw error;
  // Timeouts and failures before an HTTP response are both ConnectionError;
  // the message says whether the timeout elapsed.
  console.error("connection failed:", error.message);
}

// Cancel one call with an AbortController. Aborting the signal before fetch
// starts ensures this read-only request does not reach the network.
const controller = new AbortController();
controller.abort();
try {
  await apidly.plans.list(
    { limit: 1 },
    { signal: controller.signal, maxRetries: 0 },
  );
} catch (error) {
  if (!controller.signal.aborted) throw error;
  console.log("request cancelled");
}

// For a create-like operation that honours Idempotency-Key, retry with the
// SAME key and the SAME request body so the server can deduplicate the write.
// A new key can create a second resource. Do not run a billable write just to
// try this example; the read-only calls above are the executable part.
//
// await apidly.volumes.create(body, { idempotencyKey: "order-42" });
