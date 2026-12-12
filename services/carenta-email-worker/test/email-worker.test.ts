import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import worker, { type Env, type ForwardableEmailMessageLike } from "../src/index.js";

function loadFixtureStream(filename: string): ReadableStream<Uint8Array> {
  const bytes = readFileSync(resolve(import.meta.dirname, "fixtures", filename));
  return new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new Uint8Array(bytes));
      controller.close();
    },
  });
}

function makeEnv(overrides: Partial<Env> = {}): Env {
  return {
    WEBHOOK_URL: "https://api.carenta.example/api/v1/ingest/email-webhook",
    WEBHOOK_SECRET: "test-webhook-secret-123",
    ...overrides,
  };
}

describe("carenta-email-worker", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("parses a Gmail-forwarded Shopee order MIME email with UTF-8 Vietnamese subject and HTML table", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ status: "ok" }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    const message: ForwardableEmailMessageLike = {
      from: "student+caf_=alias-abc123=ingest.carenta.vn@gmail.com",
      to: "alias-abc123@ingest.carenta.vn",
      raw: loadFixtureStream("shopee-order.eml"),
    };

    await worker.email(message, makeEnv());

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://api.carenta.example/api/v1/ingest/email-webhook");
    expect(init.method).toBe("POST");
    expect(init.headers).toMatchObject({
      "Content-Type": "application/json",
      "X-Webhook-Secret": "test-webhook-secret-123",
    });

    const payload = JSON.parse(String(init.body));
    expect(payload).toEqual({
      to: "alias-abc123@ingest.carenta.vn",
      from: "no-reply@shopee.vn",
      subject: "Xác nhận đơn hàng Shopee #261210ABC",
      date: "2026-12-10T07:30:00.000Z",
      message_id: "<shopee-261210ABC@mail.shopee.vn>",
      html_body: expect.stringContaining("<td>Bút bi Thiên Long TL-027</td>"),
      text_body: expect.stringContaining("Đơn hàng #261210ABC đã được xác nhận."),
    });
  });

  it("forwards a Gmail forwarding verification MIME email with code and link", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ status: "ok" }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    await worker.email(
      {
        from: "forwarding-noreply@google.com",
        to: "alias-abc123@ingest.carenta.vn",
        raw: loadFixtureStream("gmail-forwarding-verification.eml"),
      },
      makeEnv(),
    );

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    const payload = JSON.parse(String(init.body));
    expect(payload).toEqual({
      to: "alias-abc123@ingest.carenta.vn",
      from: "forwarding-noreply@google.com",
      subject: "Gmail Forwarding Confirmation - Receive Mail from student@gmail.com",
      date: "2026-12-10T14:00:00.000Z",
      message_id: "<gmail-fwd-verify-991@mail.gmail.com>",
      html_body: "",
      text_body: expect.stringContaining("Confirmation code: 12345678"),
    });
    expect(payload.text_body).toContain("https://mail-settings.google.com/mail/vf-abc-xyz");
  });

  it("forwards non-Shopee emails as-is without edge filtering", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ status: "ignored" }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    await worker.email(
      {
        from: "newsletter@example.com",
        to: "alias-abc123@ingest.carenta.vn",
        raw: loadFixtureStream("non-shopee-newsletter.eml"),
      },
      makeEnv(),
    );

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    const payload = JSON.parse(String(init.body));
    expect(payload).toEqual({
      to: "alias-abc123@ingest.carenta.vn",
      from: "newsletter@example.com",
      subject: "Weekly Digest #42",
      date: "2026-12-10T09:00:00.000Z",
      message_id: "<digest-42@example.com>",
      html_body: expect.stringContaining("<h1>Weekly Digest #42</h1>"),
      text_body: "",
    });
  });

  it("logs structured JSON without PII and throws on non-2xx webhook responses", async () => {
    const fetchMock = vi.fn(async () => new Response("upstream bad gateway", { status: 502 }));
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubGlobal("fetch", fetchMock);

    await expect(
      worker.email(
        {
          from: "student+caf_=alias-abc123=ingest.carenta.vn@gmail.com",
          to: "alias-abc123@ingest.carenta.vn",
          raw: loadFixtureStream("shopee-order.eml"),
        },
        makeEnv(),
      ),
    ).rejects.toThrow(/502/);

    expect(errorSpy).toHaveBeenCalledTimes(1);
    const logged = JSON.parse(String(errorSpy.mock.calls[0][0]));
    expect(logged).toEqual({
      level: "error",
      event: "email_webhook_failed",
      status: 502,
      message_id: "<shopee-261210ABC@mail.shopee.vn>",
    });
    const rawLog = JSON.stringify(errorSpy.mock.calls[0]);
    expect(rawLog).not.toContain("Nguyễn Văn A");
    expect(rawLog).not.toContain("test-webhook-secret-123");
  });

  it("fails closed with structured error log when webhook config is missing", async () => {
    const fetchMock = vi.fn();
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubGlobal("fetch", fetchMock);

    await expect(
      worker.email(
        {
          from: "newsletter@example.com",
          to: "alias-abc123@ingest.carenta.vn",
          raw: loadFixtureStream("non-shopee-newsletter.eml"),
        },
        makeEnv({ WEBHOOK_SECRET: "" }),
      ),
    ).rejects.toThrow(/WEBHOOK_SECRET/);

    expect(fetchMock).not.toHaveBeenCalled();
    expect(errorSpy).toHaveBeenCalledTimes(1);
    const logged = JSON.parse(String(errorSpy.mock.calls[0][0]));
    expect(logged).toEqual({
      level: "error",
      event: "email_worker_misconfigured",
      missing: ["WEBHOOK_SECRET"],
    });
  });
});
