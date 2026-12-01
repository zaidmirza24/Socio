import { describe, it } from "node:test";
import assert from "node:assert";
import fs from "node:fs";
import path from "node:path";
import {
  TwitterAdapter,
  normalizeTwitterDataset,
  extractTwitterHandle,
  buildTwitterProfileUrl,
} from "../lib/scrapers/twitter/adapter.ts";

describe("Twitter/X Adapter & Normalizer Tests", () => {
  it("extractTwitterHandle extracts clean handles from various URL formats", () => {
    assert.strictEqual(extractTwitterHandle("volunteer_anita"), "volunteer_anita");
    assert.strictEqual(extractTwitterHandle("@volunteer_anita"), "volunteer_anita");
    assert.strictEqual(extractTwitterHandle("https://x.com/volunteer_anita"), "volunteer_anita");
    assert.strictEqual(extractTwitterHandle("https://twitter.com/@rohit_activist"), "rohit_activist");
    assert.strictEqual(
      extractTwitterHandle("https://x.com/volunteer_anita/status/1938336472253534273"),
      "volunteer_anita"
    );
  });

  it("buildTwitterProfileUrl normalizes to x.com profile URLs", () => {
    assert.strictEqual(buildTwitterProfileUrl("volunteer_anita"), "https://x.com/volunteer_anita");
    assert.strictEqual(buildTwitterProfileUrl("@volunteer_anita"), "https://x.com/volunteer_anita");
    assert.strictEqual(
      buildTwitterProfileUrl("https://twitter.com/volunteer_anita"),
      "https://x.com/volunteer_anita"
    );
  });

  it("Parses realistic Twitter/X dataset fixture including views and filters error rows", () => {
    const fixturePath = path.join(process.cwd(), "tests/fixtures/apify_twitter_dataset.json");
    const rawData = JSON.parse(fs.readFileSync(fixturePath, "utf-8"));

    const result = normalizeTwitterDataset(rawData);

    // 4 rows in fixture: 3 valid posts, 1 error row (PAGE_UNAVAILABLE)
    assert.strictEqual(result.posts.length, 3);
    assert.strictEqual(result.accounts.size, 3);

    // Post 1: Anita Roy (Discovery item with views on general post)
    const post1 = result.posts[0];
    assert.strictEqual(post1.platform, "x");
    assert.strictEqual(post1.platform_post_id, "1938336472253534273");
    assert.strictEqual(post1.account_handle, "volunteer_anita");
    assert.strictEqual(post1.metrics.likes, 145);
    assert.strictEqual(post1.metrics.comments, 18);
    assert.strictEqual(post1.metrics.shares, 35);
    // Views present on all Twitter/X post types
    assert.strictEqual(post1.metrics.views, 2450);
    assert.strictEqual(post1.metrics.quotes, 4);
    assert.strictEqual(result.accounts.get("volunteer_anita")?.following, 310);
    assert.strictEqual(post1.thumbnail_url, "https://pbs.twimg.com/media/sample_tweet_pic.jpg");
    assert.strictEqual(post1.media_type, "IMAGE");

    // Post 2: Rohit Das (Explicit 0 counts preserved)
    const post2 = result.posts[1];
    assert.strictEqual(post2.account_handle, "rohit_activist");
    assert.strictEqual(post2.metrics.likes, 0);
    assert.strictEqual(post2.metrics.comments, 0);
    assert.strictEqual(post2.metrics.shares, 0);
    assert.strictEqual(post2.metrics.views, 112);
    assert.strictEqual(post2.metrics.quotes, null); // quoteCount absent -> null, never 0
    assert.strictEqual(result.accounts.get("rohit_activist")?.following, null);
    assert.strictEqual(post2.media_type, "TEXT");

    // Post 3: Sneha Action (Refresh item format)
    const post3 = result.posts[2];
    assert.strictEqual(post3.platform_post_id, "1938336472253534275");
    assert.strictEqual(post3.account_handle, "sneha_action");
    assert.strictEqual(post3.metrics.likes, 88);
    assert.strictEqual(post3.metrics.comments, 12);
    assert.strictEqual(post3.metrics.views, null); // Refresh actor doesn't return viewCount
  });

  it("Parses xquik/x-tweet-scraper items and drops the volunteer's retweets", () => {
    const fixturePath = path.join(process.cwd(), "tests/fixtures/apify_twitter_xquik_dataset.json");
    const rawData = JSON.parse(fs.readFileSync(fixturePath, "utf-8"));

    const result = normalizeTwitterDataset(rawData);

    // 3 rows: own tweet, a retweet (someone else's post: dropped), own reply
    assert.strictEqual(result.posts.length, 2);
    assert.ok(!result.posts.some((p) => p.platform_post_id === "2127259999856656825"));

    const tweet = result.posts[0];
    assert.strictEqual(tweet.platform_post_id, "2127327504860115292");
    assert.strictEqual(tweet.account_handle, "volunteer_anita"); // lower-cased
    assert.strictEqual(tweet.posted_at, "2026-11-30T09:02:55.000Z"); // Twitter date format parsed
    assert.strictEqual(tweet.metrics.likes, 31);
    assert.strictEqual(tweet.metrics.comments, 2); // replies
    assert.strictEqual(tweet.metrics.shares, 4); // retweets of this tweet
    assert.strictEqual(tweet.metrics.quotes, 1);
    assert.strictEqual(tweet.metrics.views, 640);
    assert.strictEqual(tweet.media_type, "VIDEO");
    assert.strictEqual(tweet.thumbnail_url, "https://pbs.twimg.com/amplify_video_thumb/1/img/thumb.jpg");
    assert.strictEqual(result.accounts.get("volunteer_anita")?.followers, 2817);
    assert.strictEqual(result.accounts.get("volunteer_anita")?.following, 414);

    const reply = result.posts[1];
    assert.strictEqual(reply.account_handle, "ravi_x");
    assert.strictEqual(reply.metrics.shares, 0); // genuine zero stays 0
    assert.strictEqual(reply.media_type, "TEXT");
  });

  it("TwitterAdapter generates compliant discovery and refresh inputs", () => {
    const adapter = new TwitterAdapter();
    assert.strictEqual(adapter.platform, "x");

    // Discovery input
    const discoveryInput = adapter.buildDiscoveryInput(["volunteer_anita", "rohit_activist"]);
    assert.deepStrictEqual(discoveryInput.profileUrls, [
      "https://x.com/volunteer_anita",
      "https://x.com/rohit_activist",
    ]);
    assert.strictEqual(discoveryInput.resultsLimit, 10);
    assert.strictEqual(discoveryInput.skipPinnedPosts, true); // pinned old posts would waste a daily slot

    // xquik/x-tweet-scraper fields: every handle in one run, retweets excluded at the source
    assert.deepStrictEqual(discoveryInput.twitterHandles, ["volunteer_anita", "rohit_activist"]);
    assert.strictEqual(discoveryInput.maxItemsPerTarget, 10);
    // Run-wide cap must cover every handle (xquik treats resultsLimit/count as run-wide aliases)
    assert.strictEqual(discoveryInput.maxItems, 20);
    assert.deepStrictEqual(discoveryInput.tweetTypes, { excludeRetweets: true });
    // No date (frozen Apify Schedule input) -> relative window; a date -> since
    assert.strictEqual(discoveryInput.within_time, "2d");
    const dated = adapter.buildDiscoveryInput(["@volunteer_anita"], "2026-11-29", 6);
    assert.strictEqual(dated.since, "2026-11-29");
    assert.strictEqual(dated.within_time, undefined);
    assert.strictEqual(dated.maxItemsPerTarget, 6);
    assert.deepStrictEqual(dated.twitterHandles, ["volunteer_anita"]);

    // Refresh input (Part B per-tweet URLs)
    const refreshInput = adapter.buildRefreshInput([
      "https://x.com/volunteer_anita/status/1938336472253534273",
    ]);
    assert.deepStrictEqual(refreshInput.tweets, [
      "https://x.com/volunteer_anita/status/1938336472253534273",
    ]);
  });
});
