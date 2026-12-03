import { Apidly } from "@apidly/sdk";

const apidly = new Apidly();

// The platform picks template, GPU plan and disk for a model id.
const { endpoint } = await apidly.endpoints.create({
  model: "Qwen/Qwen2.5-7B-Instruct",
  minWorkers: 0, // scale to zero when idle
  maxWorkers: 2,
  maxHourlySpendUsd: "3",
});
console.log("endpoint:", endpoint.id);

try {
  // OpenAI-style call: the first one waits for a worker to start.
  const chat = await apidly.endpoints.openai(endpoint.id, "chat/completions", {
    body: {
      model: "Qwen/Qwen2.5-7B-Instruct",
      messages: [{ role: "user", content: "Say hello in five words." }],
    },
    timeoutMs: 600_000,
  });
  console.log(chat.choices?.[0]?.message?.content);

  // Or queue an asynchronous job and wait for its answer.
  const queued = await apidly.endpoints.createJob(endpoint.id, {
    path: "/v1/chat/completions",
    input: { model: "Qwen/Qwen2.5-7B-Instruct", messages: [{ role: "user", content: "Hi" }] },
  });
  const done = await apidly.endpoints.waitJob(endpoint.id, queued.job.id, { timeoutSeconds: 600 });
  console.log("job:", done.job.status);
} finally {
  await apidly.endpoints.pause(endpoint.id); // releases the workers
}
