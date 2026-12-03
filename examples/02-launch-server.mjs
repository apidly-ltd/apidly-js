import { Apidly, shownPrice } from "@apidly/sdk";

const apidly = new Apidly();

const { plans } = await apidly.plans.list({ limit: 20 });
const { templates } = await apidly.templates.list();
const request = {
  planId: plans[0].id,
  templateId: templates[0].id,
  label: "sdk-example",
  diskGb: 40,
};

// 1. Price it without creating anything.
const { quote } = await apidly.servers.estimate(request);
console.log("per running hour:", quote.totalHourlyUsd, "blockers:", quote.blockers);
if (quote.blockers.length > 0) {
  process.exit(1);
}

// 2. Launch at exactly that price: the API refuses (price_changed) if it rose in the meantime.
const { server, deployment } = await apidly.servers.create({ ...request, ...shownPrice(quote) });
if (!server) {
  console.log("waiting for approval, deployment status:", deployment.status);
  process.exit(0);
}

// 3. Wait until it runs.
let current = server;
while (current.status !== "running") {
  await new Promise((r) => setTimeout(r, 10_000));
  ({ server: current } = await apidly.servers.get(server.id));
  console.log("status:", current.status);
}

const { logs } = await apidly.servers.logs(server.id, { tail: 50 });
console.log(logs);

// 4. Stop it (the disk is kept and billed while stopped). Use servers.delete to remove it too.
await apidly.servers.stop(server.id);
