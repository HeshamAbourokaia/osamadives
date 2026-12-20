import type { Triage } from "./triage";

export type EntryStatus = "pending" | "approved" | "hidden";

export const SITE_KEYS = [
  "lighthouse-reef-dahab",
  "eel-garden-dahab",
  "three-pools-dahab",
  "the-canyon-dahab",
  "blue-hole-dahab",
  "elsewhere",
] as const;
export type SiteKey = (typeof SITE_KEYS)[number];

export const STAMP_KEYS = [
  // The certification ladder, youngest and earliest to most advanced.
  "seal-team",
  "bubblemaker",
  "introduction",
  "dsd",
  "open-water",
  "advanced",
  "deep-specialty",
  "nitrox",
  "rescue",
  "divemaster",
  "dpv-diver",
  "night-diver-specialty",
  "peak-performance-buoyancy",
  // Sites and moments, not courses.
  "blue-hole",
  "canyon",
  "night",
  "family-shore",
] as const;
export type StampKey = (typeof STAMP_KEYS)[number];

export const COURSES = [
  "",
  "Intro dive",
  "Open Water",
  "Advanced",
  "Rescue Diver",
  "Divemaster",
  "Specialty",
  "Fun dives",
] as const;
export type Course = (typeof COURSES)[number];

export type ModeratedBy = "link" | "admin" | "app" | "";

/**
 * Students often did several courses with Osama over a week, and several sites in a
 * day. These read every one off an entry whatever shape the row is: the arrays when
 * they are there, the old single value wrapped when they are not.
 */
export function sitesOf(e: { site?: SiteKey | ""; sites?: SiteKey[] }): SiteKey[] {
  const many = e.sites?.filter(Boolean) ?? [];
  return many.length ? many : e.site ? [e.site] : [];
}
export function coursesOf(e: { course?: Course; courses?: Course[] }): Course[] {
  const many = (e.courses ?? []).filter(Boolean) as Course[];
  return many.length ? many : e.course ? [e.course] : [];
}

export interface LogbookEntry {
  id: string;
  createdAt: string;
  status: EntryStatus;
  name: string;
  country: string;
  /** Where they dived. Kept as the first of `sites` so rows written before a review
      could name more than one still read correctly everywhere. */
  site: SiteKey;
  sites: SiteKey[];
  divedOn: string;
  /** The first of `courses`, for the same reason. */
  course: Course;
  courses: Course[];
  /** What Osama chose to mark this dive with. One at first; he can add more later. */
  stamps: StampKey[];
  note: string;
  photoUrl: string | null;
  flags: string[];
  moderatedAt: string | null;
  /** How it was approved or hidden: the signed link in the phone notification, or the password page. */
  moderatedBy: ModeratedBy;
  /** Where from, in words: "a phone in Dahab, Egypt". Coarse, and blank on older rows. */
  moderatedFrom: string;
  ipHash: string;
  reply: string;
  featured: boolean;
  /** What Jev made of the note when it arrived. Missing on older rows and when no key is set. */
  triage?: Triage | null;
  videoUrl: string | null;
}

export interface EntryPatch {
  reply?: string;
  featured?: boolean;
  videoUrl?: string | null;
  photoUrl?: string | null;
  stamps?: StampKey[];
  /** Jev's reading, filled in later for a review that arrived without one. */
  triage?: Triage | null;
}

// Every reaction is a good one; there is no thumbs down. The diving set is the closest
// Unicode gets to a scuba diver (a mask, not a diver) and renders on iOS 12+ and Android 9+.
export const REACTIONS = ["👍", "❤️", "😂", "👏", "🤿", "🦈", "🐢", "🐙", "🌊", "🐠"] as const;
export type Reaction = (typeof REACTIONS)[number];

// One scan of the QR code on Osama's card (or a sticker, a table card: the source names it).
export interface QrScan {
  id: string;
  createdAt: string;
  source: string;
  ua: string;
  ipHash: string;
  /** For a WhatsApp tap, the page it was tapped on, so a message can be matched to it by the clock. */
  page?: string;
}

/** Which sources a count should cover. Left out, it covers all of them. */
export interface ScanPick { only?: string[]; except?: string[] }

/** One recent tap, for the list on the moderation page. */
export interface RecentScan { createdAt: string; page: string }

export interface ScanStats {
  total: number;
  week: number;
  today: number;
  last: string | null;
  bySource: Record<string, number>;
}

export const LIMITS = {
  name: { min: 2, max: 40 },
  country: { max: 40 },
  note: { min: 12, max: 600 },
  reply: { max: 280 },
  photoBytes: 4 * 1024 * 1024,     // under Vercel's 4.5 MB for the whole form; the browser shrinks it first
  mediaBytes: 200 * 1024 * 1024,   // Osama uploading straight from his phone
  clipBytes: 80 * 1024 * 1024,     // a reviewer's clip: about a minute of phone video
} as const;
