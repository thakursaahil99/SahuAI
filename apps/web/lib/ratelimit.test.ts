import { describe, expect, it } from "vitest";
import { clientIp } from "@/lib/http/client-ip";
import { cleanTitle, fallbackTitle } from "@/lib/chat/title";
import { SlidingWindowLimiter, UserConcurrency } from "./ratelimit";

describe("SlidingWindowLimiter", () => {
  it("allows `limit` hits per window, then blocks until the oldest expires", () => {
    let t = 0;
    const l = new SlidingWindowLimiter(5, 15 * 60_000, () => t);
    for (let i = 0; i < 5; i++) {
      expect(l.check("ip").ok).toBe(true);
      l.hit("ip");
      t += 1000;
    }
    const blocked = l.check("ip");
    expect(blocked.ok).toBe(false);
    expect(blocked.retryAfterSec).toBe(15 * 60 - 5);
    expect(l.check("other-ip").ok).toBe(true); // keys are independent

    t = 15 * 60_000 + 1; // first hit has left the window
    expect(l.check("ip")).toMatchObject({ ok: true, remaining: 1 });
  });

  it("reset clears a key (successful login)", () => {
    const l = new SlidingWindowLimiter(1, 60_000);
    l.hit("k");
    expect(l.check("k").ok).toBe(false);
    l.reset("k");
    expect(l.check("k").ok).toBe(true);
  });
});

describe("UserConcurrency", () => {
  it("caps parallel generations per user and frees slots once", () => {
    const c = new UserConcurrency(2);
    const r1 = c.tryAcquire("u");
    const r2 = c.tryAcquire("u");
    expect(r1 && r2).toBeTruthy();
    expect(c.tryAcquire("u")).toBeNull();
    expect(c.tryAcquire("someone-else")).not.toBeNull();
    r1!();
    r1!(); // double release is ignored
    expect(c.tryAcquire("u")).not.toBeNull();
    expect(c.tryAcquire("u")).toBeNull();
  });
});

describe("clientIp", () => {
  const req = (headers: Record<string, string>) => new Request("http://x/", { headers });
  it("takes the last x-forwarded-for hop (the one our proxy added)", () => {
    expect(clientIp(req({ "x-forwarded-for": "6.6.6.6, 10.0.0.1, 203.0.113.9" }))).toBe("203.0.113.9");
    expect(clientIp(req({ "cf-connecting-ip": "198.51.100.7", "x-forwarded-for": "1.1.1.1" }), "cf-connecting-ip")).toBe(
      "198.51.100.7",
    );
    expect(clientIp(req({}))).toBe("unknown");
    // Our Vercel proxy: its visitor IP counts only together with the secret.
    const secret = "s".repeat(40);
    const via = { "cf-connecting-ip": "64.1.1.1", "x-vercel-forwarded-for": "203.0.113.50" };
    expect(clientIp(req({ ...via, "x-sahu-proxy": secret }), "cf-connecting-ip", secret)).toBe("203.0.113.50");
    expect(clientIp(req({ ...via, "x-sahu-proxy": "wrong" }), "cf-connecting-ip", secret)).toBe("64.1.1.1");
    expect(clientIp(req({ ...via, "x-sahu-proxy": "" }), "cf-connecting-ip")).toBe("64.1.1.1");
  });
});

describe("conversation titles", () => {
  it("cleans model output", () => {
    expect(cleanTitle('"Python mein prime numbers."')).toBe("Python mein prime numbers");
    expect(cleanTitle("Title: **समय प्रबंधन के टिप्स**\nextra line")).toBe("समय प्रबंधन के टिप्स");
    expect(cleanTitle("   \n ")).toBeNull();
  });

  it("falls back to the start of the first message, cut at a word", () => {
    expect(fallbackTitle("  Tum   kaun ho? ")).toBe("Tum kaun ho?");
    const long = fallbackTitle("Mujhe ek chhota sa Python function likh ke do jo prime numbers check kare");
    expect(long.endsWith("…")).toBe(true);
    expect(long.length).toBeLessThanOrEqual(49);
    expect(fallbackTitle("")).toBe("New chat");
  });
});
