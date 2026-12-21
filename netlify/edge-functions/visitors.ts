import { getDatabase } from "@netlify/database";
import type { Config, Context } from "@netlify/edge-functions";

// Counts unique visitors (one random first-party cookie id each, no IP stored)
// and writes the total into index.html on the server. The browser runs no JS.
const BOT = /bot|crawl|spider|slurp|preview|facebookexternalhit|embedly|curl|wget|python|go-http|headless|lighthouse|monitor|uptime/i;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export default async (req: Request, context: Context) => {
  const res = await context.next();
  const type = res.headers.get("content-type") ?? "";
  if (req.method !== "GET" || !type.includes("text/html")) return res;

  const ua = req.headers.get("user-agent") ?? "";
  const prefetch = /prefetch|prerender/i.test(
    (req.headers.get("sec-purpose") ?? "") + (req.headers.get("purpose") ?? ""),
  );
  const counts = ua !== "" && !BOT.test(ua) && !prefetch;

  const cookie = context.cookies.get("vid");
  const isNew = counts && !UUID.test(cookie ?? "");
  const id = isNew ? crypto.randomUUID() : cookie ?? "";

  let line = "";
  try {
    const db = getDatabase();
    // One statement: add this visitor if unseen, then return the total.
    // The CTE's rows are invisible to the outer count, so add them back.
    const rows = counts
      ? await db.sql`
        WITH ins AS (
          INSERT INTO visitors (id) VALUES (${id})
          ON CONFLICT DO NOTHING RETURNING 1
        )
        SELECT (SELECT count(*) FROM visitors) + (SELECT count(*) FROM ins) AS total`
      : await db.sql`SELECT count(*) AS total FROM visitors`; // bots see the number but don't add to it
    const total = Number(rows[0].total);
    line = `<p><font color="#999999">${total.toLocaleString("en-US")} visitors</font></p>`;
  } catch (err) {
    console.error("visitor counter failed", err); // page still loads, without the line
  }

  const html = (await res.text()).replace("<!--VISITORS-->", line);
  const out = new Response(html, res);
  out.headers.set("cache-control", "no-store");
  if (isNew) {
    context.cookies.set({
      name: "vid",
      value: id,
      path: "/",
      maxAge: 60 * 60 * 24 * 365,
      httpOnly: true,
      secure: true,
      sameSite: "Lax",
    });
  }
  return out;
};

export const config: Config = { path: ["/", "/index.html"] };
