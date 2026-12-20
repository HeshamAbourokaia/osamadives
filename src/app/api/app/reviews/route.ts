import { revalidatePath } from "next/cache";
import { NextResponse } from "next/server";
import { actForApp, appKeyOk, forApp, reviewsForApp } from "@/lib/logbook/app-link";
import { siteUrl } from "@/lib/logbook/config";
import { getStore } from "@/lib/logbook/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const fresh = { headers: { "cache-control": "no-store" } };
// Without the app's key this doorway does not exist, so it answers like any page that is not there.
const missing = () => new Response("Not found", { status: 404 });

// GET: the reviews waiting for Osama, and the latest on the site.
export async function GET(req: Request) {
  if (!appKeyOk(req.headers.get("authorization"))) return missing();
  return NextResponse.json(await reviewsForApp(getStore({ fresh: true }), siteUrl()), fresh);
}

// POST {id, action, reply?}: approve, hide, reply or pin a review, from Osama's app.
export async function POST(req: Request) {
  if (!appKeyOk(req.headers.get("authorization"))) return missing();
  const result = await actForApp(getStore({ fresh: true }), await req.json().catch(() => null), new Date().toISOString());
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status, ...fresh });
  revalidatePath("/logbook");
  revalidatePath("/logbook/admin");
  revalidatePath(`/logbook/${result.review.id}`);
  revalidatePath("/");
  return NextResponse.json({ review: forApp(result.review, siteUrl()) }, fresh);
}
