import { createHash, timingSafeEqual } from "node:crypto";
import { isValidId } from "./ids";
import { cleanText } from "./sanitize";
import { siteInfo } from "./sites";
import { stampInfo } from "./stamps";
import type { LogbookStore } from "./store";
import { LIMITS, coursesOf, sitesOf, type LogbookEntry } from "./types";

/**
 * Osama's own assistant app (a separate site) reads the reviews from here and acts on
 * them for him: approve, hide, reply, page of the month. It sends its own key, kept as
 * OSAMA_APP_KEY on both sites, so it can be switched off without touching the
 * password Hesham uses on the moderation page. With no key set, there is no doorway.
 */
export function appKeyOk(header: string | null): boolean {
  const expected = process.env.OSAMA_APP_KEY;
  const given = header?.startsWith("Bearer ") ? header.slice(7).trim() : "";
  if (!expected || !given) return false;
  const a = createHash("sha256").update(given).digest();
  const b = createHash("sha256").update(expected).digest();
  return timingSafeEqual(a, b);
}

export interface AppReview {
  id: string;
  createdAt: string;
  status: LogbookEntry["status"];
  name: string;
  country: string;
  sites: string[]; // as the page names them: "The Canyon"
  divedOn: string;
  courses: string[];
  stamps: string[];
  note: string;
  photo: boolean;
  video: boolean;
  reply: string;
  featured: boolean;
  /** Jev's reading, when there is one: worth a second look before it goes up. */
  check: { genuine: number; spam: number; safety: number; tone: string } | null;
  url: string; // the review's own page, once it is on the site
}

export function forApp(e: LogbookEntry, base: string): AppReview {
  return {
    id: e.id,
    createdAt: e.createdAt,
    status: e.status,
    name: e.name,
    country: e.country,
    sites: sitesOf(e).map((k) => siteInfo(k).label),
    divedOn: e.divedOn,
    courses: coursesOf(e),
    stamps: e.stamps.map((k) => stampInfo(k).label),
    note: e.note,
    photo: Boolean(e.photoUrl),
    video: Boolean(e.videoUrl),
    reply: e.reply,
    featured: e.featured,
    check: e.triage ? { genuine: e.triage.genuine, spam: e.triage.spam, safety: e.triage.safety, tone: e.triage.tone } : null,
    url: `${base}/logbook/${e.id}`,
  };
}

export async function reviewsForApp(store: LogbookStore, base: string) {
  const [waiting, recent, pending, approved] = await Promise.all([
    store.list({ status: "pending", limit: 20 }),
    store.list({ status: "approved", limit: 10 }),
    store.countStatus("pending"),
    store.countStatus("approved"),
  ]);
  return { waiting: waiting.map((e) => forApp(e, base)), recent: recent.map((e) => forApp(e, base)), counts: { waiting: pending, onTheSite: approved } };
}

export type AppAction = "approve" | "hide" | "reply" | "feature";

// Only what the action names is changed. Nothing else on the review is touched.
export async function actForApp(store: LogbookStore, body: unknown, now: string): Promise<{ ok: true; review: LogbookEntry } | { ok: false; status: number; error: string }> {
  const b = (body && typeof body === "object" ? body : {}) as { id?: unknown; action?: unknown; reply?: unknown };
  if (!isValidId(b.id)) return { ok: false, status: 400, error: "bad_id" };
  const found = await store.get(b.id);
  if (!found) return { ok: false, status: 404, error: "not_found" };
  let review: LogbookEntry | null = null;
  switch (b.action) {
    case "approve":
    case "hide":
      review = await store.setStatus(b.id, b.action === "approve" ? "approved" : "hidden", now, "app", "Osama's app");
      break;
    case "reply": {
      const reply = cleanText(b.reply, LIMITS.reply.max, true);
      review = await store.update(b.id, { reply });
      break;
    }
    case "feature": {
      // The page of the month is one page: whichever was pinned before steps down.
      if (found.status !== "approved") return { ok: false, status: 409, error: "not_on_the_site" };
      for (const e of await store.list({ status: "approved", limit: 1000 })) if (e.featured && e.id !== b.id) await store.update(e.id, { featured: false });
      review = await store.update(b.id, { featured: true });
      break;
    }
    default:
      return { ok: false, status: 400, error: "bad_action" };
  }
  return review ? { ok: true, review } : { ok: false, status: 404, error: "not_found" };
}
