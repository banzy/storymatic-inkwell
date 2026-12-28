import Anthropic from "@anthropic-ai/sdk";
import { engineReplySchema, itemKinds, type EngineReply } from "./model";

const string = { type: "string" };
const nullableString = { type: ["string", "null"] };
const object = (properties: Record<string, unknown>) => ({
  type: "object",
  additionalProperties: false,
  required: Object.keys(properties),
  properties,
});
export const REPLY_JSON_SCHEMA = object({
  answer: string,
  proposals: {
    type: "array",
    items: object({
      targetId: nullableString,
      kind: { type: "string", enum: itemKinds },
      title: string,
      body: string,
      commitment: { type: "string", enum: ["tentative", "decided"] },
      origin: { type: "string", enum: ["author", "suggestion"] },
      sourceQuote: nullableString,
      rationale: string,
    }),
  },
  draft: {
    anyOf: [
      object({
        title: string,
        brief: string,
        text: string,
        reviewNotes: { type: "array", items: string },
      }),
      { type: "null" },
    ],
  },
});

export type EngineGenerator = (system: string, input: string) => Promise<EngineReply>;

type StructuredRequest = {
  system: string;
  input: string;
  schemaName: string;
  schema: Record<string, unknown>;
  /** Upper bound on output length; whole-story drafts need far more than a reply. */
  maxTokens?: number;
  effort?: "low" | "medium" | "high";
  /** Long jobs (a whole draft) may run for many minutes. */
  timeoutMs?: number;
  onOutput?: (characters: number) => void;
};

/** The model a Claude request will use, for recording alongside its output. */
export function activeModel() {
  return process.env["ANTHROPIC_API_KEY"]?.trim()
    ? process.env["ANTHROPIC_MODEL"]?.trim() || CLAUDE_DEFAULT_MODEL
    : process.env["STORYMATIC_MODEL"] || "gpt-6-astra";
}

/** Claude is used whenever ANTHROPIC_API_KEY is set; otherwise the OpenAI path below. */
export async function generateStructuredResponse(options: StructuredRequest): Promise<unknown> {
  const anthropicKey = process.env["ANTHROPIC_API_KEY"]?.trim();
  if (anthropicKey) return generateWithClaude(options, anthropicKey);
  return generateWithOpenAI(options);
}

const CLAUDE_DEFAULT_MODEL = "claude-sonnet-5-6";
// Models that accept the server-side refusal fallback ("default" routing).
const CLAUDE_FALLBACK_MODELS = new Set([
  "claude-opus-5-5",
  "claude-sonnet-5-5",
  "claude-fable-5-2",
  "claude-fable-5-1",
  "claude-opus-5",
]);

async function generateWithClaude(options: StructuredRequest, apiKey: string) {
  const model = process.env["ANTHROPIC_MODEL"]?.trim() || CLAUDE_DEFAULT_MODEL;
  const client = new Anthropic({ apiKey, timeout: options.timeoutMs ?? 300_000, maxRetries: 1 });
  let message: Anthropic.Beta.BetaMessage;
  try {
    const stream = client.beta.messages.stream({
      model,
      max_tokens: options.maxTokens ?? 32000,
      system: options.system,
      messages: [{ role: "user", content: options.input }],
      output_config: {
        effort: options.effort ?? "medium",
        format: { type: "json_schema", schema: options.schema },
      },
      ...(CLAUDE_FALLBACK_MODELS.has(model)
        ? { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const }
        : {}),
    });
    if (options.onOutput) {
      let last = 0;
      stream.on("text", (_delta, snapshot) => {
        const now = Date.now();
        if (now - last < 5000) return;
        last = now;
        options.onOutput?.(snapshot.length);
      });
    }
    message = await stream.finalMessage();
  } catch (error) {
    // Never expose response bodies, credentials or manuscript context in errors.
    if (error instanceof Anthropic.AuthenticationError)
      throw new Error("The Anthropic key was not accepted. Your writing is saved.");
    if (error instanceof Anthropic.RateLimitError)
      throw new Error(
        "Claude is busy or this account has reached its usage limit. Your message has been saved; retry later.",
      );
    if (error instanceof Anthropic.APIError && error.status === 400) {
      const message = error.message.toLowerCase();
      const category = message.includes("usage limit")
        ? "account usage limit"
        : message.includes("credit") || message.includes("balance")
          ? "account balance"
          : message.includes("token") || message.includes("context")
            ? "request size"
            : message.includes("schema") || message.includes("grammar")
              ? "structured output schema"
              : "request configuration";
      throw new Error(`Writing assistance rejected the ${category} (400). Your writing is saved.`);
    }
    if (error instanceof Anthropic.APIError)
      throw new Error(
        `Writing assistance could not complete the request (${error.status ?? "network"}). Your writing is saved.`,
      );
    throw new Error("Storymatic couldn't reach its writing assistance. Your writing is saved.");
  }
  if (message.stop_reason === "refusal")
    throw new Error(
      "The writing assistant declined this request. Your writing is saved; try rephrasing.",
    );
  if (message.stop_reason === "max_tokens")
    throw new Error(
      "The response was too long to finish. Your writing is saved; try a smaller request.",
    );
  const text = message.content
    .filter((block): block is Anthropic.Beta.BetaTextBlock => block.type === "text")
    .map((block) => block.text)
    .join("");
  if (!text)
    throw new Error("The writing assistant returned no usable response. Your writing is saved.");
  return JSON.parse(text) as unknown;
}

async function generateWithOpenAI(options: StructuredRequest): Promise<unknown> {
  const key = process.env["OPENAI_API_KEY"];
  if (!key)
    throw new Error(
      "Set OPENAI_API_KEY on the application server to connect Storymatic. Your writing is saved.",
    );
  const response = await fetch("https://api.openai.com/v1/responses", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    signal: AbortSignal.timeout(options.timeoutMs ?? 90_000),
    body: JSON.stringify({
      model: process.env["STORYMATIC_MODEL"] || "gpt-6-astra",
      store: false,
      instructions: options.system,
      input: options.input,
      max_output_tokens: options.maxTokens ?? 12000,
      text: {
        format: {
          type: "json_schema",
          name: options.schemaName,
          strict: true,
          schema: options.schema,
        },
      },
    }),
  });
  if (!response.ok) {
    // Never expose response bodies, credentials or manuscript context in errors.
    if (response.status === 401)
      throw new Error("The OpenAI key was not accepted. Your writing is saved.");
    if (response.status === 429)
      throw new Error(
        "OpenAI is busy or this account has reached its usage limit. Your message has been saved; retry later.",
      );
    throw new Error(
      `Writing assistance could not complete the request (${response.status}). Your writing is saved.`,
    );
  }
  const payload = (await response.json()) as {
    status?: string;
    output?: { type?: string; content?: { type?: string; text?: string }[] }[];
  };
  if (payload.status !== "completed")
    throw new Error("The response did not finish. Your writing is saved; try a smaller request.");
  const text = (payload.output ?? [])
    .filter((part) => part.type === "message")
    .flatMap((part) => part.content ?? [])
    .filter((part) => part.type === "output_text")
    .map((part) => part.text ?? "")
    .join("");
  if (!text)
    throw new Error("The writing assistant returned no usable response. Your writing is saved.");
  return JSON.parse(text) as unknown;
}

export const generateEngineReply: EngineGenerator = async (system, input) =>
  engineReplySchema.parse(
    await generateStructuredResponse({
      system,
      input,
      schemaName: "storymatic_collaboration",
      schema: REPLY_JSON_SCHEMA,
    }),
  );
