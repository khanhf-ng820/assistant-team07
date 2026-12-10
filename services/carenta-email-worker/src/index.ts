import PostalMime from "postal-mime";

export interface Env {
  WEBHOOK_URL: string;
  WEBHOOK_SECRET: string;
}

export interface ForwardableEmailMessageLike {
  readonly from: string;
  readonly to: string;
  readonly raw: ReadableStream<Uint8Array>;
  readonly headers?: Headers;
  readonly rawSize?: number;
}

export interface NormalizedEmailPayload {
  to: string;
  from: string;
  subject: string;
  date: string;
  message_id: string;
  html_body: string;
  text_body: string;
}

async function readRawStream(raw: ReadableStream<Uint8Array>): Promise<Uint8Array> {
  const reader = raw.getReader();
  const chunks: Uint8Array[] = [];
  let totalLength = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }
    if (value) {
      chunks.push(value);
      totalLength += value.byteLength;
    }
  }

  const combined = new Uint8Array(totalLength);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return combined;
}

function normalizeAddress(value: string | undefined): string {
  return value ? value.trim() : "";
}

function assertWebhookConfig(env: Env): void {
  const missing: string[] = [];
  if (!env.WEBHOOK_URL?.trim()) {
    missing.push("WEBHOOK_URL");
  }
  if (!env.WEBHOOK_SECRET?.trim()) {
    missing.push("WEBHOOK_SECRET");
  }
  if (missing.length > 0) {
    console.error(
      JSON.stringify({
        level: "error",
        event: "email_worker_misconfigured",
        missing,
      }),
    );
    throw new Error(`Missing required worker configuration: ${missing.join(", ")}`);
  }
}

export default {
  async email(
    message: ForwardableEmailMessageLike,
    env: Env,
    _ctx?: ExecutionContext,
  ): Promise<void> {
    assertWebhookConfig(env);

    const rawBytes = await readRawStream(message.raw);
    const parsed = await PostalMime.parse(rawBytes);

    const payload: NormalizedEmailPayload = {
      to: normalizeAddress(message.to) || normalizeAddress(parsed.to?.[0]?.address),
      from: normalizeAddress(parsed.from?.address) || normalizeAddress(message.from),
      subject: parsed.subject ?? "",
      date: parsed.date ?? "",
      message_id: parsed.messageId ?? "",
      html_body: parsed.html ?? "",
      text_body: parsed.text ?? "",
    };

    const response = await fetch(env.WEBHOOK_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Webhook-Secret": env.WEBHOOK_SECRET,
      },
      body: JSON.stringify(payload),
    });

    await response.text().catch(() => "");

    if (!response.ok) {
      console.error(
        JSON.stringify({
          level: "error",
          event: "email_webhook_failed",
          status: response.status,
          message_id: payload.message_id,
        }),
      );
      throw new Error(`Webhook failed with status ${response.status}`);
    }
  },
};
