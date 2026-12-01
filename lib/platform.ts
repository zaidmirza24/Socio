import type { PlatformFilter } from "@/lib/supabase/queries";

/** Parses a `?platform=` query value; anything unknown means "all". */
export function parsePlatformFilter(raw: string | undefined | null): PlatformFilter {
  return raw === "instagram" || raw === "facebook" || raw === "x" ? raw : "all";
}

export const PLATFORM_LABEL: Record<string, string> = {
  instagram: "Instagram",
  facebook: "Facebook",
  x: "X",
};

export function platformLabel(platform: string): string {
  return PLATFORM_LABEL[platform] ?? platform;
}

/**
 * Column names for the comments/shares metrics. On X these are replies and retweets; a list that
 * mixes platforms keeps the generic names (with a hint for X).
 */
export function engagementLabels(platform: string): { comments: string; shares: string; hint: string | undefined } {
  if (platform === "x") return { comments: "Replies", shares: "Retweets", hint: undefined };
  if (platform === "all") {
    return { comments: "Comments", shares: "Shares", hint: "On X: comments are replies and shares are retweets." };
  }
  return { comments: "Comments", shares: "Shares", hint: undefined };
}
