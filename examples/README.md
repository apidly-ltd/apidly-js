# Examples

Runnable scripts for the Apidly JavaScript SDK. Set an API key first (console, **API keys**) and install the SDK as
described in the [main README](../README.md):

```bash
export APIDLY_API_KEY=...
node examples/01-quickstart.mjs
```

| File | Shows |
| --- | --- |
| [`01-quickstart.mjs`](./01-quickstart.mjs) | Who you are, balance, GPU plans |
| [`02-launch-server.mjs`](./02-launch-server.mjs) | Price a server, launch it at that price, wait, read logs, stop |
| [`03-serverless-endpoint.mjs`](./03-serverless-endpoint.mjs) | Create an endpoint from a model, call it OpenAI-style, queue an async job |
| [`04-webhook-receiver.mjs`](./04-webhook-receiver.mjs) | Verify webhook signatures in a plain `node:http` server |
| [`05-pagination-and-errors.mjs`](./05-pagination-and-errors.mjs) | Walk every page, branch on error classes |
| [`06-timeouts-and-cancel.mjs`](./06-timeouts-and-cancel.mjs) | Set timeouts and retries, catch connection failures, cancel with `AbortSignal` |

Scripts that start billable resources (`02`, `03`) price them first and stop or pause them at the end. Read each before running it.
Full reference: https://apidly.com/docs.
