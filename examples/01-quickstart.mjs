import { Apidly } from "@apidly/sdk";

const apidly = new Apidly(); // reads APIDLY_API_KEY

const { org, balance } = await apidly.me();
console.log("organization:", org?.name ?? org?.id);
console.log("balance:", balance);

const { plans } = await apidly.plans.list({ limit: 10 });
for (const plan of plans) {
  console.log(plan.id);
}
