import { z } from "zod";
import type { NormalizedPostItem, NormalizedAccountItem } from "../../../types/database.ts";
import type { IPlatformAdapter, AdapterResult } from "../platform-adapter.ts";

/**
 * Extracts a clean Facebook handle or username from profile URLs or handle strings.
 * e.g., "https://www.facebook.com/volunteer.rahul/" -> "volunteer.rahul"
 */
export function extractFacebookHandle(urlOrHandle: string): string {
  const trimmed = urlOrHandle.trim().replace(/^@/, "").replace(/\/+$/, "");
  if (!trimmed) return "";
  if (!trimmed.includes("/")) {
    // A display name ("Rahul Sharma") is not a handle and would never match an account.
    return /\s/.test(trimmed) ? "" : trimmed.toLowerCase();
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed.startsWith("http") ? trimmed : `https://${trimmed}`);
  } catch {
    return "";
  }
  const parts = parsed.pathname.split("/").filter(Boolean);
  if (parts.length === 0) return "";

  // Numeric-id profile forms: /profile.php?id=…, /permalink.php?id=…, /story.php?id=…
  if (["profile.php", "permalink.php", "story.php"].includes(parts[0])) {
    return (parsed.searchParams.get("id") ?? "").toLowerCase();
  }
  // /people/<Name>/<id>/ and /pages/<Name>/<id>/ -> the stable numeric id
  if ((parts[0] === "people" || parts[0] === "pages") && parts.length >= 3) {
    return parts[2].toLowerCase();
  }
  // /<handle>, /<handle>/posts/<pfbid…>, /<handle>/videos/<id>: the handle is the FIRST segment.
  // (Taking the last segment returned the post id, so the post matched no account.)
  return parts[0].toLowerCase();
}

/**
 * Builds standard Facebook profile URL from a handle.
 */
export function buildFacebookProfileUrl(handle: string): string {
  const clean = handle.trim().replace(/^@/, "");
  if (clean.startsWith("http://") || clean.startsWith("https://")) {
    return clean.endsWith("/") ? clean : `${clean}/`;
  }
  return `https://www.facebook.com/${clean}/`;
}

/**
 * Zod schema for Facebook post items. Accepts both actor shapes:
 * - socialscrapers/facebook-profile-posts-scraper (MoXlcsY3Nas2y9WS3, discovery):
 *   reactionsCount / commentsCount / sharesCount, timestamp (Unix s), authorId / profileId / inputUrl, media[]
 * - curious_coder/facebook-post-scraper (AtBpiepuIUNs2k2ku) and the refresh actor (CaeV1AcRJULMI4vJ3):
 *   reactionCount / commentCount / shareCount, createdAtUnix, user / author, attachments[]
 */
export const rawFacebookItemSchema = z.object({
  id: z.union([z.string(), z.number()]).optional().nullable(),
  postId: z.union([z.string(), z.number()]).optional().nullable(),
  url: z.string().optional().nullable(),
  postUrl: z.string().optional().nullable(),
  text: z.string().optional().nullable(),
  message: z.string().optional().nullable(),
  createdAt: z.union([z.string(), z.number()]).optional().nullable(),
  createdAtUnix: z.number().optional().nullable(),
  timestamp: z.union([z.string(), z.number()]).optional().nullable(),
  reactionCount: z.number().int().optional().nullable(),
  commentCount: z.number().int().optional().nullable(),
  shareCount: z.number().int().optional().nullable(),
  reactionsCount: z.number().int().optional().nullable(),
  commentsCount: z.number().int().optional().nullable(),
  sharesCount: z.number().int().optional().nullable(),
  authorId: z.union([z.string(), z.number()]).optional().nullable(),
  authorUrl: z.string().optional().nullable(),
  authorName: z.string().optional().nullable(),
  /** Timeline the post was read from, and the profile URL we sent for it (socialscrapers). */
  profileId: z.union([z.string(), z.number()]).optional().nullable(),
  inputUrl: z.string().optional().nullable(),
  // Loose on purpose: an unexpected shape here must not make the whole post fail validation.
  media: z.unknown().optional(),
  video: z.unknown().optional(),
  user: z.object({
    id: z.union([z.string(), z.number()]).optional().nullable(),
    name: z.string().optional().nullable(),
    url: z.string().optional().nullable(),
  }).optional().nullable(),
  author: z.object({
    id: z.union([z.string(), z.number()]).optional().nullable(),
    name: z.string().optional().nullable(),
    url: z.string().optional().nullable(),
  }).optional().nullable(),
  attachments: z.array(z.record(z.unknown())).optional().nullable(),
}).passthrough();

export type RawFacebookItem = z.infer<typeof rawFacebookItemSchema>;

/**
 * Normalizes raw Apify Facebook dataset output into canonical domain models.
 */
export function normalizeFacebookDataset(rawData: unknown[]): AdapterResult {
  const normalizedPosts: NormalizedPostItem[] = [];
  const accountsMap = new Map<string, NormalizedAccountItem>();

  for (const item of rawData) {
    const parsed = rawFacebookItemSchema.safeParse(item);
    if (!parsed.success) {
      console.warn("Skipping invalid Facebook scraper item:", parsed.error.format());
      continue;
    }

    const data = parsed.data;

    // Resolve post ID
    const rawId = data.postId ?? data.id;
    if (!rawId) {
      console.warn("Skipping Facebook item with missing post ID:", item);
      continue;
    }
    const platformPostId = String(rawId);

    // Resolve post URL
    const postUrl = data.postUrl ?? data.url;
    if (!postUrl) {
      console.warn("Skipping Facebook item with missing URL:", item);
      continue;
    }

    // Resolve author handle.
    // 1. The profile URL we sent (inputUrl) is built from the stored account handle, so it always
    //    matches the account - but only when the timeline owner wrote the post (someone else's post
    //    on their timeline belongs to that someone else).
    // 2. Otherwise the author's profile URL, then the post URL's owner segment. The display name is
    //    only usable when it is a single token (e.g. a vanity name) - "Rahul Sharma" is not a handle.
    const authorObj = data.user ?? data.author;
    const authorId = data.authorId ?? authorObj?.id ?? null;
    const ownPost =
      data.profileId == null || authorId == null || String(data.profileId) === String(authorId);
    const cleanHandle =
      (ownPost ? extractFacebookHandle(data.inputUrl ?? "") : "") ||
      extractFacebookHandle(data.authorUrl ?? authorObj?.url ?? "") ||
      extractFacebookHandle(postUrl) ||
      extractFacebookHandle(data.authorName ?? authorObj?.name ?? "");
    if (!cleanHandle) {
      console.warn("Skipping Facebook item: could not determine the author handle", postUrl);
      continue;
    }

    // Parse timestamp (could be Unix timestamp in seconds, milliseconds, or ISO string)
    let postedAt: string | null = null;
    const rawTime = data.createdAtUnix ?? data.createdAt ?? data.timestamp;
    if (typeof rawTime === "number") {
      // If seconds (10 digits), multiply by 1000
      const millis = rawTime < 1e11 ? rawTime * 1000 : rawTime;
      const parsedDate = new Date(millis);
      if (!isNaN(parsedDate.getTime())) postedAt = parsedDate.toISOString();
    } else if (typeof rawTime === "string") {
      const parsedDate = new Date(rawTime);
      if (!isNaN(parsedDate.getTime())) {
        postedAt = parsedDate.toISOString();
      }
    }
    // Never invent a date: a post without a real timestamp cannot be placed in a day window.
    if (!postedAt) {
      console.warn(`Skipping Facebook item without a valid timestamp: ${postUrl}`);
      continue;
    }

    // Likes / Reactions: preserve null if unmeasured, 0 if genuinely zero
    const count = (v: number | null | undefined): number | null => (typeof v === "number" && v >= 0 ? v : null);
    const likes = count(data.reactionCount ?? data.reactionsCount);
    const comments = count(data.commentCount ?? data.commentsCount);
    const shares = count(data.shareCount ?? data.sharesCount);
    // Facebook does NOT expose public view count on regular posts
    const views = null;

    // Extract first image thumbnail if present
    let thumbnailUrl: string | null = null;
    const mediaList = Array.isArray(data.media)
      ? data.media.filter((m): m is Record<string, unknown> => typeof m === "object" && m !== null)
      : [];
    const firstMedia = mediaList[0];
    const isVideo = (typeof data.video === "object" && data.video !== null) || firstMedia?.type === "video";
    if (firstMedia) {
      if (typeof firstMedia.thumbnailUrl === "string") thumbnailUrl = firstMedia.thumbnailUrl;
      else if (typeof firstMedia.url === "string") thumbnailUrl = firstMedia.url;
    } else if (data.attachments && data.attachments.length > 0) {
      const firstAtt = data.attachments[0];
      if (typeof firstAtt.url === "string") {
        thumbnailUrl = firstAtt.url;
      } else if (typeof firstAtt.thumbnail === "string") {
        thumbnailUrl = firstAtt.thumbnail;
      }
    }

    const postItem: NormalizedPostItem = {
      platform: "facebook",
      account_handle: cleanHandle,
      platform_post_id: platformPostId,
      url: postUrl,
      caption: data.text ?? data.message ?? null,
      media_type:
        isVideo
          ? "VIDEO"
          : mediaList.length > 1
            ? "CAROUSEL"
            : thumbnailUrl
              ? "IMAGE"
              : "TEXT",
      posted_at: postedAt,
      thumbnail_url: thumbnailUrl,
      metrics: {
        likes,
        comments,
        shares,
        views,
      },
      raw_json: data as Record<string, unknown>,
    };

    normalizedPosts.push(postItem);

    // Track active account handle
    if (cleanHandle && !accountsMap.has(cleanHandle)) {
      accountsMap.set(cleanHandle, {
        platform: "facebook",
        handle: cleanHandle,
        followers: null,
        following: null,
        post_count: null,
      });
    }
  }

  return { posts: normalizedPosts, accounts: accountsMap };
}

/**
 * Facebook Platform Adapter implementing IPlatformAdapter.
 */
export class FacebookAdapter implements IPlatformAdapter {
  readonly platform = "facebook" as const;

  /**
   * Generates input for Part A discovery. The default actor is socialscrapers/facebook-profile-posts-scraper
   * (startUrls / maxPostsPerProfile / onlyPostsNewerThan). The curious_coder/facebook-post-scraper fields
   * (urls / count / scrapeUntil) are sent too, so switching the actor back in Settings keeps working;
   * each actor ignores the other's fields.
   *
   * Without a date (Apify Schedules freeze their input, so a fixed date would go stale) the relative
   * "2 days" is used: it always covers today's IST day, and ingestion applies the exact cut.
   */
  buildDiscoveryInput(handles: string[], newerThanDate?: string, postLimit?: number): Record<string, unknown> {
    const urls = handles.map((h) => buildFacebookProfileUrl(h));
    const limit = postLimit && postLimit > 0 ? postLimit : 10;
    const input: Record<string, unknown> = {
      startUrls: urls,
      maxPostsPerProfile: limit,
      onlyPostsNewerThan: newerThanDate || "2 days",
      urls,
      count: limit,
      sortType: "new_posts",
      outputFormat: "raw",
    };
    if (newerThanDate) {
      input.scrapeUntil = newerThanDate;
    }
    return input;
  }

  /**
   * Generates input for Part B 7-day engagement refresh using CaeV1AcRJULMI4vJ3.
   */
  buildRefreshInput(postUrls: string[]): Record<string, unknown> {
    return {
      postUrls,
      maxPosts: postUrls.length,
    };
  }

  /**
   * Normalizes raw Facebook dataset items.
   */
  normalizeRawItems(items: unknown[]): AdapterResult {
    return normalizeFacebookDataset(items);
  }
}
