import Link from "next/link";
import { unstable_noStore as noStore } from "next/cache";
import ActionForm from "./ActionForm";
import MediaUpload from "./MediaUpload";
import Stamp from "../Stamp";
import { STAMPS } from "@/lib/logbook/stamps";
import SignIn from "./SignIn";
import QuickReplies from "./QuickReplies";
import { siteUrl } from "@/lib/logbook/config";
import { moderatorKey } from "@/lib/logbook/session";
import { siteInfo } from "@/lib/logbook/sites";
import { stampInfo } from "@/lib/logbook/stamps";
import { getStore } from "@/lib/logbook/store";
import { TTL, signToken } from "@/lib/logbook/tokens";
import { readCarefully, triageLine } from "@/lib/logbook/triage";
import { LIMITS, type EntryStatus, type LogbookEntry, coursesOf, sitesOf } from "@/lib/logbook/types";

export const dynamic = "force-dynamic";
export const metadata = { title: "Reviews", robots: { index: false, follow: false } };
export const viewport = { colorScheme: "only light" as const, themeColor: "#e6f6f3" };

const DONE: Record<string, string> = {
  approve: "Approved. It is on the site now.",
  hide: "Hidden. It is off the site.",
  save: "Saved.",
  delete: "Deleted for good.",
};

// "from the phone link" is the Approve button in the ntfy, Telegram or email message;
// "on this page" is the password-protected moderation page.
function moderatedHow(e: LogbookEntry) {
  const how = e.moderatedBy === "link" ? "from the phone link" : e.moderatedBy === "admin" ? "on this page" : e.moderatedBy === "app" ? "from Osama's app" : "(before this was recorded)";
  // The phone link needs no passcode, so where it was tapped is worth seeing.
  return e.moderatedFrom ? `${how}, ${e.moderatedFrom}` : how;
}
function whenExact(iso: string) {
  return new Date(iso).toLocaleString("en-GB", { timeZone: "Africa/Cairo", day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }) + " Dahab time";
}

// "just now", "3 hours ago", "2 days ago"
function ago(iso: string | null): string {
  if (!iso) return "never";
  const mins = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (mins < 2) return "just now";
  if (mins < 60) return `${mins} minutes ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours} ${hours === 1 ? "hour" : "hours"} ago`;
  const days = Math.round(hours / 24);
  return `${days} ${days === 1 ? "day" : "days"} ago`;
}

// " (card 11, taps on the screen 3)" once scans come from more than one place
const SOURCE_LABEL: Record<string, string> = { card: "card", tap: "taps on the screen", screen: "shown on a screen", sticker: "stickers", table: "table cards", wa: "WhatsApp" };

// "the gallery", "the Blue Hole page": where a WhatsApp tap came from, in words
function pageName(path: string): string {
  if (!path || path === "/") return "the homepage";
  if (path.startsWith("/dive-sites/")) return "a dive site page";
  if (path.startsWith("/dive-sites")) return "the dive sites";
  if (path.startsWith("/blog/")) return "a journal story";
  if (path.startsWith("/blog")) return "the journal";
  if (path.startsWith("/gallery")) return "the gallery";
  if (path.startsWith("/diving-with-osama")) return "the teaching page";
  if (path.startsWith("/review") || path.startsWith("/logbook")) return "the reviews";
  if (path.startsWith("/featured")) return "the featured page";
  return path;
}
// Dahab's clock, so the time can be held against the one on the WhatsApp message
function clock(iso: string): string {
  return new Date(iso).toLocaleString("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Africa/Cairo" });
}
function sourcesNote(bySource: Record<string, number>): string {
  const parts = Object.entries(bySource).sort((a, b) => b[1] - a[1]);
  if (parts.length < 2) return "";
  return ` (${parts.map(([k, n]) => `${SOURCE_LABEL[k] ?? k} ${n}`).join(", ")})`;
}

function when(e: LogbookEntry) {
  return new Date(e.createdAt).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
}

// "Blue Hole", "Blue Hole and Advanced", "Blue Hole, Advanced and Deep Specialty"
function joinAnd(items: string[]): string {
  if (items.length <= 1) return items.join("");
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

export default async function AdminPage({
  searchParams,
}: {
  searchParams: { key?: string; done?: string; wrong?: string };
}) {
  noStore();
  const key = moderatorKey(searchParams.key);
  if (!key) return <SignIn wrong={searchParams.wrong === "1"} />;

  const store = getStore({ fresh: true });
  const now = new Date().toISOString();
  const [entries, scans, wa, recent] = await Promise.all([
    store.list(),
    store.scanStats(now, { except: ["wa"] }).catch(() => null),
    store.scanStats(now, { only: ["wa"] }).catch(() => null),
    store.recentScans("wa", 5).catch(() => [] as { createdAt: string; page: string }[]),
  ]);
  const base = siteUrl();
  const card = (e: LogbookEntry, print: boolean) =>
    `${base}/api/logbook/${e.id}/card?t=${signToken("share", e.id, TTL.share)}${print ? "&format=print" : ""}`;

  const by = (s: EntryStatus) => entries.filter((e) => e.status === s);
  const waiting = by("pending");
  const live = by("approved");
  const hidden = by("hidden");
  // Jev's shortlist for review of the month: the warmest, fullest pages on the site that are
  // not already pinned. A nudge for Osama, not a decision.
  const shortlist = live
    .filter((e) => e.triage && !e.featured)
    .map((e) => ({ e, score: (e.triage!.tone === "warm" ? e.triage!.toneConfidence : 0) + Math.min(e.note.length / 400, 1) * 0.5 + e.triage!.genuine * 0.3 }))
    .sort((a, b) => b.score - a.score)
    .slice(0, 3);

  // The full editor. Only what is waiting shows this open; the rest stay folded away.
  const editor = (e: LogbookEntry) => (
    <ActionForm method="post" action="/api/logbook/admin" className="lb-admin__form">
      <input type="hidden" name="key" value={key} />
      <input type="hidden" name="id" value={e.id} />
      <label className="lb-field">
        <span className="lb-mono">Osama&apos;s reply · shows in his handwriting</span>
        <textarea
          name="reply"
          className="lb-admin__input"
          rows={2}
          maxLength={LIMITS.reply.max}
          defaultValue={e.reply}
          placeholder="Great buoyancy. Come back for Advanced."
        />
      </label>
      <MediaUpload name="photoUrl" label="Photo" accept="image/*" current={e.photoUrl} />
      <MediaUpload name="videoUrl" label="Video" accept="video/*" current={e.videoUrl} />
      <fieldset className="lb-field lb-admin__stamps">
        <legend className="lb-mono">
          Stamps, tick as many as apply.{" "}
          {e.stamps.length
            ? `${e.name} picked ${joinAnd(e.stamps.map((k) => `“${stampInfo(k).label}”`))}.`
            : `${e.name} has not picked one yet.`}
        </legend>
        <div className="lb-stamps">
          {STAMPS.map((s) => (
            <label key={s.key} className="lb-stamp-pick">
              <input type="checkbox" name="stamp" value={s.key} defaultChecked={e.stamps.includes(s.key)} className="lb-stamp-pick__radio" />
              <Stamp stamp={s.key} uid={`admin-${e.id}-${s.key}`} className="lb-stamp--static" />
              <span>{s.label}</span>
            </label>
          ))}
        </div>
      </fieldset>
      <label className="lb-consent" style={{ color: "var(--ink)" }}>
        <input type="checkbox" name="featured" value="1" defaultChecked={e.featured} />
        <span>Review of the month (pinned at the top)</span>
      </label>
      <div className="lb-admin__actions">
        <button type="submit" name="action" value="save" className="lb-btn lb-btn--paper">Save</button>
        {!e.triage ? (
          <button type="submit" name="action" value="read" className="lb-btn lb-btn--paper">Read with Jev</button>
        ) : null}
        {e.status !== "approved" ? (
          <button type="submit" name="action" value="approve" className="lb-btn">Put it on the site</button>
        ) : null}
        {e.status !== "hidden" ? (
          <button type="submit" name="action" value="hide" className="lb-btn lb-btn--quiet lb-btn--ink">Hide it</button>
        ) : null}
        <button type="submit" name="action" value="delete" className="lb-btn lb-btn--danger" data-confirm={`Delete the review from ${e.name}? This cannot be undone.`}>
          Delete
        </button>
      </div>
    </ActionForm>
  );

  const body = (e: LogbookEntry) => (
    <>
      <span className="lb-mono" style={{ color: "var(--ink-soft)" }}>
        {when(e)} · {sitesOf(e).map((k) => siteInfo(k).label).join(" + ")} · {e.stamps.map((k) => stampInfo(k).label).join(" + ")}
        {e.divedOn ? ` · ${e.divedOn}` : ""}
        {coursesOf(e).length ? ` · ${coursesOf(e).join(" + ")}` : ""}
        {e.flags.length ? ` · flags: ${e.flags.join(", ")}` : ""}
        {e.featured ? " · REVIEW OF THE MONTH" : ""}
        {e.moderatedAt ? ` · ${e.status === "approved" ? "put on the site" : e.status === "hidden" ? "hidden" : "moderated"} ${moderatedHow(e)} ${whenExact(e.moderatedAt)}` : ""}
      </span>
      {e.triage ? (
        <p className="lb-mono" style={{ margin: "0.35rem 0 0", color: readCarefully(e.triage) ? "#b45309" : "var(--ink-soft)" }}>
          Jev read it: {triageLine(e.triage)}
          {e.triage.language === "Arabic" ? <> <a href="#quick-replies">Arabic quick replies</a></> : null}
        </p>
      ) : null}
      <p className="lb-page__note">{e.note}</p>
      <div className="lb-admin__links lb-mono">
        {e.photoUrl ? <a href={e.photoUrl} target="_blank" rel="noopener noreferrer">Photo</a> : null}
        <a href={card(e, false)} target="_blank" rel="noopener noreferrer">Story image</a>
        <a href={card(e, true)} target="_blank" rel="noopener noreferrer">Keepsake</a>
        {e.status === "approved" ? (
          <a href={`/logbook/${e.id}`} target="_blank" rel="noopener noreferrer">See it on the site</a>
        ) : null}
      </div>
      {editor(e)}
    </>
  );

  // A folded row: the name, where and when, and a word for its state. Open it to work on it.
  const folded = (e: LogbookEntry) => (
    <details key={e.id} id={e.id} className={`lb-fold is-${e.status}`}>
      <summary>
        <span className="lb-fold__name">{e.name}&apos;s review</span>
        <span className="lb-fold__meta lb-mono">
          {e.country ? `${e.country} · ` : ""}
          {sitesOf(e).map((k) => siteInfo(k).label).join(" + ")} · {when(e)}
        </span>
        <span className={`lb-admin__status is-${e.status}`}>{e.status === "approved" ? "On the site" : "Hidden"}</span>
      </summary>
      <div className="lb-fold__body">{body(e)}</div>
    </details>
  );

  return (
    <>
      <header className="lb-top lb-top--solid">
        <Link href="/" className="lb-brand">Osama<span>Dives</span></Link>
        <div style={{ display: "flex", gap: ".6rem", alignItems: "center" }}>
          <Link href="/review" className="lb-btn lb-btn--quiet lb-btn--ink">The reviews</Link>
          <form method="post" action="/api/logbook/logout">
            <button type="submit" className="lb-btn lb-btn--quiet lb-btn--ink">Sign out</button>
          </form>
        </div>
      </header>

      <section className="lb-hero" style={{ minHeight: "auto", paddingBottom: "2rem" }}>
        <div className="lb-hero__inner">
          <span className="lb-mono lb-rise">Private · moderation</span>
          <h1 className="lb-h2 lb-rise">
            {waiting.length === 0
              ? "Nothing is waiting for you."
              : `${waiting.length} ${waiting.length === 1 ? "review is" : "reviews are"} waiting for you.`}
          </h1>
          {searchParams.done ? (
            <p className="lb-admin__banner" role="status">{DONE[searchParams.done] ?? "Done."}</p>
          ) : null}
          <p className="lb-stand lb-hero__stand">
            {live.length} on the site, {hidden.length} hidden. Deleting is permanent; hiding can be undone.
          </p>
          {scans ? (
            <p className="lb-stand lb-hero__stand" style={{ marginTop: "0.4rem" }}>
              {scans.total === 0
                ? "Your card has not been scanned yet."
                : `Your card has been scanned ${scans.total} ${scans.total === 1 ? "time" : "times"}${sourcesNote(scans.bySource)}: ${scans.week} this week, ${scans.today} in the last day, the last one ${ago(scans.last)}.`}
            </p>
          ) : null}
          {wa && wa.total > 0 ? (
            <p className="lb-stand">
            {`The site has sent ${wa.total} ${wa.total === 1 ? "person" : "people"} to your WhatsApp: ${wa.week} this week, ${wa.today} in the last day. `}
            {recent.length ? `The latest, on Dahab's clock: ${recent.map((r) => `${clock(r.createdAt)} from ${pageName(r.page)}`).join("; ")}. A new message that lands a minute after one of these came from the site.` : ""}
            </p>
          ) : null}
        </div>
      </section>

      <div id="quick-replies"><QuickReplies /></div>

      <section className="lb-wall" style={{ paddingTop: "2.5rem", paddingBottom: "3rem", background: "var(--bone)" }}>
        <div className="lb-wall__inner">
          <div className="lb-wall__head" style={{ marginBottom: "1.4rem" }}>
            <span className="lb-mono">Waiting for you · {waiting.length}</span>
          </div>
          {shortlist.length ? (
            <p className="lb-stand" style={{ color: "var(--ink-soft)", marginBottom: "1.2rem" }}>
              Review of the month, Jev&apos;s shortlist:{" "}
              {shortlist.map(({ e }, i) => (
                <span key={e.id}>{i ? ", " : ""}<a href={`#${e.id}`}>{e.name}</a> ({sitesOf(e).map((k) => siteInfo(k).label).join(" + ")}, {e.note.split(/\s+/).length} words)</span>
              ))}. Tick the pin on the one you like.
            </p>
          ) : null}
          {waiting.length === 0 ? (
            <p className="lb-stand" style={{ color: "var(--ink-soft)" }}>
              All caught up. New reviews land here.
            </p>
          ) : (
            <div style={{ display: "grid", gap: "1.2rem" }}>
              {waiting.map((e) => (
                <article key={e.id} id={e.id} className="lb-page lb-admin">
                  <span className="lb-admin__status is-pending">Waiting for you</span>
                  <strong className="lb-page__name" style={{ paddingRight: 0 }}>
                    {e.name}
                    {e.country ? `, ${e.country}` : ""}
                  </strong>
                  {body(e)}
                </article>
              ))}
            </div>
          )}
        </div>
      </section>

      {[
        { rows: live, label: "On the site" },
        { rows: hidden, label: "Hidden" },
      ].map(({ rows, label }) => (
        <section
          key={label}
          className="lb-wall"
          style={{ paddingTop: "2.5rem", paddingBottom: "3rem", background: "var(--bone-dim)" }}
        >
          <div className="lb-wall__inner">
            <div className="lb-wall__head" style={{ marginBottom: "1.2rem" }}>
              <span className="lb-mono">{label} · {rows.length}</span>
            </div>
            {rows.length === 0 ? (
              <p className="lb-stand" style={{ color: "var(--ink-soft)" }}>Nothing here.</p>
            ) : (
              <div className="lb-folds">{rows.map(folded)}</div>
            )}
          </div>
        </section>
      ))}
    </>
  );
}
