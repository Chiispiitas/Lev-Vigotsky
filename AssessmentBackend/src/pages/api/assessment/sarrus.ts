import type { APIRoute } from "astro";
import { auth } from "@wix/essentials";
import { items } from "@wix/data";
import { createHash } from "node:crypto";

export const prerender = false;
const insert = auth.elevate(items.insert);
const query = auth.elevate(items.query);
const collection = "PracticeAttempts";
const token = /^[a-f0-9]{64}$/;
const digest = (value: string) => createHash("sha256").update(value).digest("hex");
const origins = new Set(["https://ueplv.com", "https://www.ueplv.com"]);

export const ALL: APIRoute = async ({ request }) => {
  const origin = request.headers.get("Origin") ?? "";
  const headers = { "Cache-Control": "no-store", "Vary": "Origin", "Content-Type": "application/json" };
  const reply = (status: number, body: unknown) =>
    new Response(status === 204 ? null : JSON.stringify(body), { status, headers });
  if (!origins.has(origin)) return reply(403, {});
  Object.assign(headers, {
    "Access-Control-Allow-Origin": origin, "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
  });
  if (request.method === "OPTIONS") return reply(204, null);
  if (request.method !== "POST") return reply(405, {});
  try {
    const reader = request.body?.getReader();
    if (!reader) return reply(400, {});
    const decoder = new TextDecoder();
    let size = 0, raw = "";
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 2048) { await reader.cancel(); return reply(413, {}); }
      raw += decoder.decode(value, { stream: true });
    }
    let body;
    try { body = JSON.parse(raw + decoder.decode()); } catch { return reply(400, {}); }
    if (typeof body?.key !== "string" || !token.test(body.key)) return reply(400, {});
    if (body.action === "read") {
      const examId = "sarrus-" + digest(body.key);
      const { items: records } = await query(collection, {
        filter: { examId }, paging: { limit: 100 }, sort: [{ fieldName: "_createdDate", order: "DESC" }],
      }, { consistentRead: true, fields: ["title", "score", "maxScore", "group", "submittedAt"] });
      return reply(200, { records });
    }
    const name = typeof body.name === "string" ? body.name.trim() : "";
    const maxScore = body.exercise === "Sarrus" ? 9 : body.exercise === "Cramer" ? 7 : 0;
    if (body.action !== "record" || !name || name.length > 80 || !maxScore ||
        !Number.isInteger(body.score) || body.score < 0 || body.score > maxScore) return reply(400, {});
    await insert(collection, {
      examId: "sarrus-" + body.key, keyVersion: "sarrus-1", group: body.exercise, title: name,
      score: body.score, maxScore, submittedAt: new Date(),
    });
    return reply(201, { saved: true });
  } catch {
    return reply(503, { error: "Results service unavailable." });
  }
};
