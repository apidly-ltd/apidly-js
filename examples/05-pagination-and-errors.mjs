import {
  Apidly,
  ApiError,
  AuthenticationError,
  InsufficientBalanceError,
  RateLimitError,
} from "@apidly/sdk";

const apidly = new Apidly({ maxRetries: 3, timeoutMs: 30_000 });

try {
  // iter* follows nextCursor for you.
  let count = 0;
  for await (const server of apidly.servers.iter({ includeDestroyed: true })) {
    count += 1;
    console.log(server.id, server.status);
  }
  console.log(count, "servers");
} catch (e) {
  if (e instanceof AuthenticationError) {
    console.error("check APIDLY_API_KEY");
  } else if (e instanceof InsufficientBalanceError) {
    console.error("add credit first");
  } else if (e instanceof RateLimitError) {
    console.error("retry after", e.retryAfter, "seconds");
  } else if (e instanceof ApiError) {
    console.error(e.status, e.code, e.message, "request id:", e.requestId);
  } else {
    throw e;
  }
}
