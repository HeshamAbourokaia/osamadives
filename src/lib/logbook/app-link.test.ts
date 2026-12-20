import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { actForApp, appKeyOk, reviewsForApp } from "./app-link";
import { FileStore } from "./store";
import type { LogbookEntry } from "./types";

const ID = (n: number) => `${"0".repeat(9)}${n}`; // valid ids: 10 characters of Crockford base32
const entry = (n: number, over: Partial<LogbookEntry> = {}): LogbookEntry => ({
  id: ID(n), createdAt: `2026-12-1${n}T10:00:00.000Z`, status: "pending", name: `Diver ${n}`, country: "Germany", site: "the-canyon-dahab", sites: ["the-canyon-dahab"],
  divedOn: "2026-12", course: "Open Water", courses: ["Open Water"], stamps: ["open-water"], note: "Osama kept me calm the whole way down.",
  photoUrl: "https://example.com/p.jpg", flags: [], moderatedAt: null, moderatedBy: "", moderatedFrom: "", ipHash: "ip", reply: "", featured: false, videoUrl: "https://example.com/v.mp4",
  ...over,
});

describe("the app's key", () => {
  const before = process.env.OSAMA_APP_KEY;
  afterEach(() => (before === undefined ? delete process.env.OSAMA_APP_KEY : (process.env.OSAMA_APP_KEY = before)));
  it("opens the doorway only with the key the site holds", () => {
    process.env.OSAMA_APP_KEY = "right-key";
    expect(appKeyOk("Bearer right-key")).toBe(true);
    expect(appKeyOk("Bearer wrong-key")).toBe(false);
    expect(appKeyOk("right-key")).toBe(false);
    expect(appKeyOk(null)).toBe(false);
  });
  it("keeps it shut when the site has no key at all", () => {
    delete process.env.OSAMA_APP_KEY;
    expect(appKeyOk("Bearer ")).toBe(false);
    expect(appKeyOk("Bearer anything")).toBe(false);
  });
});

describe("what the app is shown and may do", () => {
  let dir: string;
  let store: FileStore;
  const now = "2026-12-20T09:00:00.000Z";
  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), "app-link-"));
    store = new FileStore(path.join(dir, "logbook.json"));
    await store.create(entry(1));
    await store.create(entry(2, { status: "approved", featured: true, reply: "Shukran!" }));
    await store.create(entry(3, { status: "approved" }));
  });
  afterEach(() => fs.rm(dir, { recursive: true, force: true }));

  it("lists the waiting reviews and the latest on the site, with names a person reads", async () => {
    const got = await reviewsForApp(store, "https://www.osamadives.com");
    expect(got.counts).toEqual({ waiting: 1, onTheSite: 2 });
    expect(got.waiting.map((r) => r.id)).toEqual([ID(1)]);
    expect(got.recent.map((r) => r.id)).toEqual([ID(3), ID(2)]);
    expect(got.waiting[0]).toMatchObject({ sites: ["The Canyon"], courses: ["Open Water"], photo: true, video: true, url: `https://www.osamadives.com/logbook/${ID(1)}` });
    // The photo and video addresses and the hashed address of the writer stay on the site.
    expect(JSON.stringify(got)).not.toContain("example.com");
    expect(JSON.stringify(got)).not.toContain("ipHash");
  });
  it("approves and hides, and says it was the app", async () => {
    const done = await actForApp(store, { id: ID(1), action: "approve" }, now);
    expect(done.ok && done.review).toMatchObject({ status: "approved", moderatedBy: "app", moderatedFrom: "Osama's app", moderatedAt: now });
    expect((await actForApp(store, { id: ID(1), action: "hide" }, now)).ok).toBe(true);
    expect((await store.get(ID(1)))?.status).toBe("hidden");
  });
  it("saves a reply and leaves the photo, the video and the pin alone", async () => {
    await actForApp(store, { id: ID(2), action: "reply", reply: "  Thank you Lena,\n\n\n\nsee you next winter  " }, now);
    expect(await store.get(ID(2))).toMatchObject({ reply: "Thank you Lena,\n\nsee you next winter", photoUrl: "https://example.com/p.jpg", videoUrl: "https://example.com/v.mp4", featured: true });
  });
  it("pins one page of the month, and the old one steps down", async () => {
    expect((await actForApp(store, { id: ID(3), action: "feature" }, now)).ok).toBe(true);
    expect([(await store.get(ID(2)))?.featured, (await store.get(ID(3)))?.featured]).toEqual([false, true]);
  });
  it("refuses what it cannot do, and says why", async () => {
    expect(await actForApp(store, { id: ID(1), action: "feature" }, now)).toEqual({ ok: false, status: 409, error: "not_on_the_site" });
    expect(await actForApp(store, { id: "nope", action: "approve" }, now)).toEqual({ ok: false, status: 400, error: "bad_id" });
    expect(await actForApp(store, { id: ID(9), action: "approve" }, now)).toEqual({ ok: false, status: 404, error: "not_found" });
    expect(await actForApp(store, { id: ID(1), action: "delete" }, now)).toEqual({ ok: false, status: 400, error: "bad_action" });
    expect(await actForApp(store, null, now)).toEqual({ ok: false, status: 400, error: "bad_id" });
  });
});
