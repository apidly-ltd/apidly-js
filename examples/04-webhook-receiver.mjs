import { createServer } from "node:http";
import { verifyWebhookRequest } from "@apidly/sdk";

const secret = process.env.APIDLY_WEBHOOK_SECRET; // shown once when the webhook is created

createServer((req, res) => {
  const chunks = [];
  req.on("data", (c) => chunks.push(c));
  req.on("end", () => {
    const raw = Buffer.concat(chunks); // verify the raw bytes, before any JSON parsing
    if (!verifyWebhookRequest(raw, req.headers, secret, { toleranceSeconds: 300 })) {
      res.writeHead(400).end();
      return;
    }
    const event = JSON.parse(raw.toString("utf8"));
    console.log("received", event.type ?? event);
    res.writeHead(200).end();
  });
}).listen(8787, () => console.log("listening on :8787"));
