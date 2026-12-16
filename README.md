# @apidly/sdk

[![License: Apache-2.0](https://img.shields.io/badge/license-Apache--2.0-blue.svg)](https://github.com/apidly-ltd/apidly-js/blob/main/LICENSE)
[![CI](https://github.com/apidly-ltd/apidly-js/actions/workflows/ci.yml/badge.svg)](https://github.com/apidly-ltd/apidly-js/actions/workflows/ci.yml)
[![CodeQL](https://github.com/apidly-ltd/apidly-js/actions/workflows/codeql.yml/badge.svg)](https://github.com/apidly-ltd/apidly-js/actions/workflows/codeql.yml)
[![OpenSSF Scorecard](https://api.securityscorecards.dev/projects/github.com/apidly-ltd/apidly-js/badge)](https://securityscorecards.dev/viewer/?uri=github.com/apidly-ltd/apidly-js)
![TypeScript](https://img.shields.io/badge/TypeScript-types%20included-3178C6?logo=typescript&logoColor=white)
[![Docs](https://img.shields.io/badge/docs-apidly.com-informational)](https://apidly.com/docs)

> **Status:** pre-1.0. Install from https://apidly.com/downloads; the API may still change between minor versions, and every change is listed in the [changelog](https://github.com/apidly-ltd/apidly-js/blob/main/CHANGELOG.md).

Part of [Apidly](https://apidly.com), the AI developer platform from APIDLY LTD: GPU servers and serverless inference, billed per second with no subscription.

![Apidly: build, deploy and serve AI. CLI, SDKs, MCP server and Terraform provider](https://raw.githubusercontent.com/apidly-ltd/apidly-js/main/docs/apidly-banner.png)

JavaScript client for the Apidly API: servers, templates, SSH keys, secrets, billing, webhooks and server groups. ES module with a CommonJS build, `fetch`-based, typed, no dependencies. Needs Node 18 or newer, or any runtime with `fetch` (browsers, workers, Deno, Bun). Both `import { Apidly } from "@apidly/sdk"` and `const { Apidly } = require("@apidly/sdk")` work on every supported Node version, with types for both. On Node the two load the same copy of the code, so `err instanceof ApiError` holds whichever way your code and its libraries loaded the package.

Install it from apidly.com (checksums and the version list are in the [SDK docs](https://apidly.com/docs/sdks); what changed in each release is in the [changelog](https://apidly.com/changelog)). The package keeps its name, so imports stay `@apidly/sdk`.

```bash
curl -fsSLO https://apidly.com/downloads/SHA256SUMS
curl -fsSLO https://apidly.com/downloads/apidly-sdk-0.1.70.tgz
grep -F apidly-sdk-0.1.70.tgz SHA256SUMS | sha256sum -c -    # macOS: shasum -a 256 -c -
npm install ./apidly-sdk-0.1.70.tgz
```

## Quick start

```js
import { Apidly } from "@apidly/sdk";

const apidly = new Apidly({ apiKey: process.env.APIDLY_API_KEY });

const { plans } = await apidly.plans.list({ limit: 20 });
const { templates } = await apidly.templates.list();

const { server, deployment } = await apidly.servers.create({
  planId: plans[0].id,
  templateId: templates[0].id,
  label: "training",
  diskGb: 80,
  sshKeyIds: ["ssh_abc123"],
});
// `server` is null while the request waits for approval; look at `deployment.status`.
```

Create an API key in the console under **API keys**. The key's scope (`read`, `servers`, `full`) decides which calls work; see the [API reference](https://apidly.com/docs/api-reference).

## Resources

| Resource | Methods |
| --- | --- |
| `apidly.me()`, `apidly.getSpendStatus()`, `apidly.openapi()` | The organization, key and wallet; the room left to spend (key, member, budget, balance); the OpenAPI document. |
| `team` | `listMembers`, `iterMembers`, `listRoles`, `listInvitations`, `iterInvitations`, `invite`, `revokeInvitation`, `updateMember`, `removeMember` |
| `plans`, `gpus`, `regions` | `list`, `iter`; `plans.history` |
| `templates` | `list`, `iter`, `get`, `create`, `update`, `delete`, `share`, `unshare` (`{ shareId }` revokes one link) |
| `sshKeys` | `list`, `iter`, `create`, `delete` |
| `servers` | `list`, `iter`, `create`, `get`, `rename`, `delete` (`{ force: true }` deletes even while a backup or copy is unfinished), `start`, `stop`, `restart`, `recreate` (`recycle` is its deprecated alias), `logs`, `exec`, `listEvents`, `iterEvents`, `listSshKeys`, `attachSshKey`, `detachSshKey`, `metrics`, `getAutomation`, `setAutomation`, `clearAutomation`, `quoteReservation`, `reserve` |
| `secrets` | `list`, `set`, `delete` (values are write-only) |
| `registries` | `list`, `iter`, `create`, `update`, `delete` (the token is write-only) |
| `deployments` | `list`, `iter`, `get`, `cancel` |
| `billing` | `balance`, `listLedger`, `iterLedger`, `listInvoices`, `iterInvoices`, `usage`, `iterUsage`, `listStatements`, `iterStatements`, `statement`, `statementCsv`, `statementPdf`, `receiptPdf`, `topup`, `getDetails`, `setDetails` |
| `budget`, `notifications` | `get`, `set` |
| `activity` | `list`, `iter` |
| `apiKeys` | `list`, `create`, `revoke` |
| `webhooks` | `list`, `create`, `delete`, `listDeliveries` |
| `groups` | `list`, `create`, `get`, `update`, `delete`, `pause`, `resume`, `distributedEnv` |
| `volumes`, `transfers` | `list`, `iter` (volumes also `offers`, `create`, `get`, `delete`; transfers also `start`, `get`, `cancel`) |
| `referrals` | `get` |
| `endpoints` | `list`, `create`, `get`, `update`, `delete`, `pause`, `resume`, `metrics`, `proxyGet`, `proxy`, `openai`, `openaiGet`, `listJobs`, `createJob`, `getJob`, `waitJob`, `cancelJob`, `retryJob`, `purgeJobs`, `health`, `listRequests` |

Methods return the API's own JSON. Every list takes `{ limit, cursor }` and returns `nextCursor`; the `iter*` twin walks every page:

```js
for await (const server of apidly.servers.iter({ includeDestroyed: true })) {
  console.log(server.id, server.status);
}
```

Pass `{ cursor }` (the `nextCursor` of an earlier page) to an `iter*` to resume a walk there.

For an endpoint the typed methods do not cover yet: `apidly.request("GET", "/something", { query: { ... } })`.

## Check the budget

`getSpendStatus()` reads this key's monthly limit and use, its member's, the organization's monthly budget and the balance in one call, in the shape of the `get_spend_status` tool of the MCP server. Every amount is a number in US dollars (`leftUsd`) and a string of micros (`leftMicros`); `leftUsd` is `null` when there is no limit, and a part the key may not read is `{ known: false, reason }`, never shown as unlimited. Limits are checked about every minute; once a limit is reached, new launches are refused.

```js
const status = await apidly.getSpendStatus();
const limit = status.key.monthlyLimit;
if (limit.known && limit.leftUsd !== null && limit.leftUsd < 5) {
  throw new Error("Less than $5 left on this key");
}
```

## Safe retries

Every operation that honours an `Idempotency-Key` (`servers.create`, `billing.topup`, `volumes.create`, `endpoints.create`, `templates.create`, `transfers.start`, `scheduledActions.create` and the other creates) sends one (a random one unless you pass `{ idempotencyKey }`), so the SDK can retry a failed attempt without running it twice. GET requests and idempotent calls are retried up to `maxRetries` (default 2) on 429, 500, 502, 503, 504 and network errors, with exponential backoff and jitter, honoring `retry-after`. A 409 `idempotency_in_progress` (an earlier attempt with the same key is still running on the server, for example after a timeout here) is waited out for its `retry-after` and repeated with the same key, so you get that attempt's answer. A bare POST such as `servers.start` is never retried. A create whose answer holds a secret shown only once (`apiKeys.create`, `apiKeys.rotate`, `webhooks.create`) is never replayed: a repeat with the same key throws `ConflictError` with `code` `already_done`. The key or webhook exists; find it with `apiKeys.list()` or `webhooks.list()`, and if the secret was lost revoke the key and create another, or rotate the webhook's secret. The wait between attempts is at most 30 seconds: a `retry-after` longer than that is not waited out but thrown to you (`RateLimitError` with `retryAfter`), so you decide when to try again. Every attempt has its own timeout (`timeoutMs`, default 60 000; pass `{ timeoutMs }` or `{ signal }` as the last argument of any method to change it for one call). `{ maxRetries }` there changes the retry count for that call only. An answer cut off mid-way counts as a network error. `iter*` stops with an `ApidlyError` if the API ever hands back a cursor it already gave.

## Errors

Every error extends `ApidlyError`. HTTP failures are `ApiError` with `status`, `code` (stable; branch on it), `message`, `requestId` (the `x-request-id` of the answer: quote it to support, and printing the error shows it), `retryAfter`, `fields` (one `{ path, message }` per invalid field on validation errors, else `null`) and `docsUrl`:

| Class | When |
| --- | --- |
| `ValidationError` | 400, and 422 `idempotency_key_reused` |
| `AuthenticationError` | 401 |
| `InsufficientBalanceError` | 402 |
| `PermissionError` | 403 |
| `NotFoundError` | 404 |
| `ConflictError` | 409 |
| `RateLimitError` | 429 |
| `ServerError` | 5xx, including `no_capacity` |
| `ConnectionError` | no HTTP answer (network, timeout) |

```js
import { InsufficientBalanceError } from "@apidly/sdk";

try {
  await apidly.servers.create({ /* ... */ });
} catch (e) {
  if (e instanceof InsufficientBalanceError) {
    // add credit with apidly.billing.topup(...)
  } else {
    throw e;
  }
}
```

## Spending limits

`apidly.me()` returns the key's own limit and use (`key.monthlyLimitMicros`, `key.monthToDateMicros`, and the same for the member while spending limits are on for your organization). A person sets these limits; code using the key cannot raise them. Limits are checked about every minute; once a limit is reached, new launches are refused. A refusal is a decision for a person, so branch on it, report it and do not retry:

```js
import { isLimitError } from "@apidly/sdk";

try {
  await apidly.servers.create({ /* ... */ });
} catch (e) {
  if (isLimitError(e)) {
    console.error(`Stopped: ${e.limitKind} limit reached. Ask a person.`); // "key", "member", "budget", "spending" or "balance"
  } else {
    throw e;
  }
}
```

The `api_key.limit_reached` webhook event tells your own systems the moment a key reaches its monthly limit (once per key and month); see the [webhook receiver example](https://github.com/apidly-ltd/apidly-examples/tree/main/22-webhook-limit-reached).

## Webhooks

```js
import express from "express";
import { verifyWebhook } from "@apidly/sdk";

app.post("/apidly", express.raw({ type: "application/json" }), (req, res) => {
  const ok = verifyWebhook(req.body, req.get("Apidly-Signature") ?? "", process.env.APIDLY_WEBHOOK_SECRET, 300);
  if (!ok) {
    return res.sendStatus(400);
  }
  const event = JSON.parse(req.body.toString("utf8"));
  res.sendStatus(200);
});
```

To check either signature scheme from the raw body and the request headers (a `Headers` object or a plain object, names case-insensitive), use `verifyWebhookRequest`. It verifies the Standard Webhooks headers (`webhook-id`, `webhook-timestamp`, `webhook-signature`, base64 `v1,` signatures, several space-separated while a secret rotates) when `webhook-signature` is present, and the legacy `Apidly-Signature` header otherwise:

```js
import { verifyWebhookRequest } from "@apidly/sdk";

const ok = verifyWebhookRequest(rawBody, req.headers, process.env.APIDLY_WEBHOOK_SECRET, { toleranceSeconds: 300 });
```

`verifyStandardWebhook({ rawBody, webhookId, timestamp, signature, secret, toleranceSeconds = 300 })` checks the Standard Webhooks values directly. Both return a boolean and run on Node 18+ and edge runtimes.

`verifyWebhook(rawBody, header, secret, toleranceSec = 300)` returns a boolean. Pass the raw body (string or bytes) before parsing it. It accepts either signature while a secret is being rotated and rejects timestamps further than `toleranceSec` from now.

## Options

`new Apidly({ apiKey, baseUrl, fetch, maxRetries, timeoutMs })`. The key is readable as `apidly.apiKey` but left out of `console.log`, `util.inspect` and `JSON.stringify` of the client, and no error message contains it. A client holds no connection or state between calls, so one instance can be shared and needs no closing. `apiKey` defaults to `APIDLY_API_KEY`. `baseUrl` defaults to `APIDLY_API_URL`, then the constant `DEFAULT_BASE_URL` in `src/constants.js`.

## Examples

The [`examples/`](https://github.com/apidly-ltd/apidly-js/tree/main/examples) folder has quickstart, launching a priced server, a serverless endpoint, a webhook receiver, pagination and errors. Full documentation: https://apidly.com/docs.

## Changelog

See [CHANGELOG.md](https://github.com/apidly-ltd/apidly-js/blob/main/CHANGELOG.md) and https://apidly.com/changelog.

## Community

Questions, ideas and things you built belong in [Discussions](https://github.com/apidly-ltd/apidly-js/discussions). Reproducible bugs go in [Issues](https://github.com/apidly-ltd/apidly-js/issues), and [good first issues](https://github.com/apidly-ltd/apidly-js/labels/good%20first%20issue) are a place to start contributing. Vulnerabilities: see [SECURITY.md](https://github.com/apidly-ltd/apidly-js/blob/main/SECURITY.md), not a public thread.

## Links

- Website: https://apidly.com
- Documentation: https://apidly.com/docs
- Source: https://github.com/apidly-ltd/apidly-js
- Issues: https://github.com/apidly-ltd/apidly-js/issues

## Contributing and license

See [CONTRIBUTING.md](https://github.com/apidly-ltd/apidly-js/blob/main/CONTRIBUTING.md), [SECURITY.md](https://github.com/apidly-ltd/apidly-js/blob/main/SECURITY.md) and [CODE_OF_CONDUCT.md](https://github.com/apidly-ltd/apidly-js/blob/main/CODE_OF_CONDUCT.md).
Licensed under the [Apache License 2.0](https://github.com/apidly-ltd/apidly-js/blob/main/LICENSE). Copyright 2026 APIDLY LTD.

<!-- apidly-family -->
---

Part of [Apidly](https://apidly.com) by APIDLY LTD. Docs: [apidly.com/docs](https://apidly.com/docs). More open source: [CLI](https://github.com/apidly-ltd/apidly-cli) · [examples](https://github.com/apidly-ltd/apidly-examples) · [GPU benchmarks](https://github.com/apidly-ltd/apidly-gpu-benchmarks) · [LangChain, LlamaIndex, Vercel AI SDK](https://github.com/apidly-ltd/apidly-integrations) · [MCP server](https://github.com/apidly-ltd/apidly-mcp) · [Python SDK](https://github.com/apidly-ltd/apidly-python) · [voice agent](https://github.com/apidly-ltd/apidly-voice-agent) · [GPU budget desk](https://github.com/apidly-ltd/gpu-budget-desk) · [n8n node](https://github.com/apidly-ltd/n8n-nodes-apidly) · [GitHub Action](https://github.com/apidly-ltd/setup-apidly) · [Terraform provider](https://github.com/apidly-ltd/terraform-provider-apidly).
