// Every response typedef in src/types.js against its schema in the OpenAPI snapshot: no key the API does not send, and
// every key the schema has (except shapes documented as a partial view). A new typedef must be added to a map below.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import snapshot from "./openapi.snapshot.json" with { type: "json" };

/** @type {any} */
const spec = snapshot;
const source = readFileSync(
  new URL("../src/types.js", import.meta.url),
  "utf8"
);

/** @param {string} path */
const ok = (path) =>
  `/paths/${path.replaceAll("~", "~0").replaceAll("/", "~1")}/get/responses/200/content/application~1json/schema`;

/** Typedef name -> JSON pointer of its schema (a bare name is `/components/schemas/<name>`). */
const EXACT = {
  TeamRole: "Role",
  GroupDistributed: `${ok("/groups/{id}")}/properties/distributed`,
  GroupDistributedNode: `${ok("/groups/{id}")}/properties/distributed/properties/nodes/items`,
  ServerEvent: "Event",
  GpuBenchmarkMetric:
    "/components/schemas/GpuBenchmark/properties/metrics/items",
  WebhookDelivery: `${ok("/webhooks/{id}/deliveries")}/properties/deliveries/items`,
  EndpointModelCache: "/components/schemas/Endpoint/properties/modelCache",
  EndpointWarmupCheck: "/components/schemas/Endpoint/properties/warmupCheck",
  TopupBonus: `${ok("/billing/topup-bonus")}/properties/topupBonus`,
  BillingSummary: `${ok("/billing/summary")}/properties/summary`,
  PortableTemplate: ok("/templates/{id}/export"),
  OrgDefaults: `${ok("/organization/defaults")}/properties/defaults`,
  LaunchConstraints:
    "/paths/~1servers/post/requestBody/content/application~1json/schema/properties/constraints",
  ReviewNotice:
    "/paths/~1servers/post/responses/201/content/application~1json/schema/properties/review",
};
/** Shapes documented as a part of a larger object. */
const SUBSET = {
  EndpointInfo: "Endpoint",
  CreateServerParams:
    "/paths/~1servers/post/requestBody/content/application~1json/schema",
};
/** Request options, query parameters and free-form objects: not response shapes. */
const UNCHECKED = new Set([
  "TemplateConstraints",
  "PlanListParamsExtra",
  "RequestOptions",
  "ClientOptions",
  "EndpointGroupInput",
  "EndpointJobInput",
  "FunctionDeployInput",
]);

/** @param {string} pointer @returns {any} */
function at(pointer) {
  const p = pointer.startsWith("/")
    ? pointer
    : `/components/schemas/${pointer}`;
  return p
    .split("/")
    .slice(1)
    .reduce(
      (node, part) => node[part.replaceAll("~1", "/").replaceAll("~0", "~")],
      spec
    );
}

/** @param {any} schema @returns {Set<string>} */
function props(schema) {
  if (schema.$ref) {
    return props(at(schema.$ref.slice(1)));
  }
  const keys = new Set(Object.keys(schema.properties ?? {}));
  for (const k of ["allOf", "anyOf", "oneOf"]) {
    for (const part of schema[k] ?? []) {
      for (const key of props(part)) {
        keys.add(key);
      }
    }
  }
  return keys;
}

/** `@typedef {object} Name` blocks with their `@property` names. */
function typedefs() {
  /** @type {Map<string, Set<string>>} */
  const out = new Map();
  for (const block of source.match(/\/\*\*[\s\S]*?\*\//g) ?? []) {
    const name = block.match(/@typedef \{object\} (\w+)/)?.[1];
    if (name) {
      const keys = [
        ...block.matchAll(
          /@property \{(?:[^{}]|\{(?:[^{}]|\{[^{}]*\})*\})*\} \[?(\w+)/g
        ),
      ].map((m) => /** @type {string} */ (m[1]));
      out.set(name, new Set(keys));
    }
  }
  return out;
}

describe("typedefs match the OpenAPI snapshot", () => {
  it("parses the typedefs", () => {
    expect(typedefs().get("Server")?.has("status")).toBe(true);
  });

  it("every response typedef has the keys of its schema", () => {
    /** @type {string[]} */
    const problems = [];
    for (const [name, have] of typedefs()) {
      if (UNCHECKED.has(name)) {
        continue;
      }
      const pointer =
        /** @type {Record<string, string>} */ (EXACT)[name] ??
        /** @type {Record<string, string>} */ (SUBSET)[name] ??
        (spec.components.schemas[name] ? name : undefined);
      if (!pointer) {
        problems.push(
          `${name}: no schema mapped (add it to EXACT, SUBSET or UNCHECKED)`
        );
        continue;
      }
      const want = props(at(pointer));
      expect(want.size, `${name}: no properties at ${pointer}`).toBeGreaterThan(
        0
      );
      const extra = [...have].filter((k) => !want.has(k));
      if (extra.length) {
        problems.push(
          `${name}: keys the API does not send: ${extra.join(", ")}`
        );
      }
      const missing = [...want].filter((k) => !have.has(k));
      if (missing.length && !(name in SUBSET)) {
        problems.push(
          `${name}: keys missing from the typedef: ${missing.join(", ")}`
        );
      }
    }
    expect(problems).toEqual([]);
  });

  it("a key the schema requires is not optional, and enums match", () => {
    /** @type {Record<string, string>} */
    const aliases = {};
    for (const m of source.matchAll(
      /@typedef \{((?:"[^"]+"(?: \| )?)+)\} (\w+)/g
    )) {
      aliases[/** @type {string} */ (m[2])] = /** @type {string} */ (m[1]);
    }
    /** @type {Record<string, string>} */
    const pointers = { ...SUBSET, ...EXACT };
    /** @type {string[]} */
    const problems = [];
    for (const block of source.match(/\/\*\*[\s\S]*?\*\//g) ?? []) {
      const name = block.match(/@typedef \{object\} (\w+)/)?.[1];
      const pointer =
        name &&
        (pointers[name] ?? (spec.components.schemas[name] ? name : undefined));
      // EndpointModelCache is both the request and the answer (`enabled: false` has no other keys).
      if (
        !(name && pointer) ||
        UNCHECKED.has(name) ||
        name === "EndpointModelCache"
      ) {
        continue;
      }
      const schema = at(pointer);
      const target = schema.$ref ? at(schema.$ref.slice(1)) : schema;
      const required = new Set(target.required ?? []);
      for (const m of block.matchAll(
        /@property \{((?:[^{}]|\{(?:[^{}]|\{[^{}]*\})*\})*)\} (\[)?(\w+)/g
      )) {
        const [, type, optional, key] = m;
        if (optional && required.has(key)) {
          problems.push(`${name}.${key}: optional, but the schema requires it`);
        }
        const values = target.properties?.[key]?.enum;
        if (values && type) {
          const bare = type.replace(/ \| null$/, "").trim();
          const literal = aliases[bare] ?? bare;
          const have = [...literal.matchAll(/"([^"]+)"/g)].map((x) => x[1]);
          if (
            have.length &&
            JSON.stringify([...new Set(have)].sort()) !==
              JSON.stringify(
                values
                  .filter((/** @type {unknown} */ v) => v !== null)
                  .map(String)
                  .sort()
              )
          ) {
            problems.push(`${name}.${key}: enum differs (${type})`);
          }
        }
      }
    }
    expect(problems).toEqual([]);
  });

  it("a key the schema marks nullable admits null, and enums behind a $ref or in an array match", () => {
    /** @type {Record<string, string>} */
    const aliases = {};
    for (const m of source.matchAll(/@typedef \{([^\n]+)\} (\w+)/g)) {
      aliases[/** @type {string} */ (m[2])] = /** @type {string} */ (m[1]);
    }
    /** @param {any} s @returns {any} */
    const deref = (s) => (s?.$ref ? deref(at(s.$ref.slice(1))) : (s ?? {}));
    /** @param {any} s @returns {boolean} */
    const nullable = (s) => {
      const d = deref(s);
      return (
        d.type === "null" ||
        (Array.isArray(d.type) && d.type.includes("null")) ||
        (Array.isArray(d.enum) && d.enum.includes(null)) ||
        [...(d.anyOf ?? []), ...(d.oneOf ?? [])].some(nullable)
      );
    };
    /** @param {any} s @returns {string[] | null} */
    const enumOf = (s) => {
      const d = deref(s);
      if (Array.isArray(d.enum)) {
        return [
          ...new Set(
            d.enum.filter((/** @type {unknown} */ v) => v !== null).map(String)
          ),
        ].sort();
      }
      for (const part of [...(d.anyOf ?? []), ...(d.oneOf ?? [])]) {
        const found = enumOf(part);
        if (found) {
          return found;
        }
      }
      return null;
    };
    /** @type {Record<string, string>} */
    const pointers = { ...SUBSET, ...EXACT };
    /** @type {string[]} */
    const problems = [];
    for (const block of source.match(/\/\*\*[\s\S]*?\*\//g) ?? []) {
      const name = block.match(/@typedef \{object\} (\w+)/)?.[1];
      const pointer =
        name &&
        (pointers[name] ?? (spec.components.schemas[name] ? name : undefined));
      if (!(name && pointer) || UNCHECKED.has(name)) {
        continue;
      }
      const target = deref(at(pointer));
      /** @type {Record<string, any>} */
      const properties = { ...target.properties };
      for (const k of ["allOf", "anyOf", "oneOf"]) {
        for (const part of target[k] ?? []) {
          Object.assign(properties, deref(part).properties);
        }
      }
      for (const m of block.matchAll(
        /@property \{((?:[^{}]|\{(?:[^{}]|\{[^{}]*\})*\})*)\} \[?(\w+)/g
      )) {
        const [, type = "", key = ""] = m;
        const schema = properties[key];
        if (!schema) {
          continue;
        }
        // A named alias of literals counts as those literals (`WebhookEventType[]`, `ServerStatus | null`).
        const expanded = type.replace(/\b[A-Z]\w*\b/g, (w) =>
          aliases[w] && aliases[w] !== "object" ? aliases[w] : w
        );
        if (
          nullable(schema) &&
          !/\bnull\b|\bany\b|\bunknown\b|\?/.test(expanded)
        ) {
          problems.push(`${name}.${key}: the API may send null (${type})`);
        }
        const want = enumOf(schema) ?? enumOf(deref(schema).items);
        const have = [
          ...new Set([...expanded.matchAll(/"([^"]+)"/g)].map((x) => x[1])),
        ].sort();
        if (
          want &&
          have.length &&
          JSON.stringify(have) !== JSON.stringify(want)
        ) {
          problems.push(`${name}.${key}: enum differs (${type})`);
        }
      }
    }
    expect(problems).toEqual([]);
  });

  it("WebhookEventType lists every event a subscription may name", () => {
    const body =
      spec.paths["/webhooks"].post.requestBody.content["application/json"]
        .schema;
    const want = [...body.properties.events.items.enum].sort();
    const alias = source.match(/@typedef \{([^\n]+)\} WebhookEventType\b/)?.[1];
    const have = [...(alias ?? "").matchAll(/"([^"]+)"/g)]
      .map((x) => x[1])
      .sort();
    expect(have).toEqual(want);
  });

  it("every schema of the document has a typedef", () => {
    const have = new Set(typedefs().keys());
    const mapped = new Set(
      [...Object.values(EXACT), ...Object.values(SUBSET)].filter(
        (p) => !p.startsWith("/")
      )
    );
    const missing = Object.keys(spec.components.schemas).filter(
      (n) => !(have.has(n) || mapped.has(n))
    );
    expect(missing, "schemas without a typedef in src/types.js").toEqual([]);
  });
});
