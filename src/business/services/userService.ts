import { escapeRegex } from "../utils/regex.ts";
import { suggestUsersByQuery } from "../../persistence/repositories/userRepo.ts";

export function rateLimitSuggest(
  buckets: Map<string, number[]>,
  params: { userId: string | null; now: number; windowMs: number; max: number },
): { ok: true } | { ok: false; retryAfterMs: number } {
  const key = params.userId || "anon";
  const arr = buckets.get(key) || [];
  const filtered = arr.filter((t) => params.now - t < params.windowMs);
  filtered.push(params.now);
  buckets.set(key, filtered);

  if (filtered.length > params.max) {
    const earliest = filtered[0] ?? params.now;
    const retryAfterMs = Math.max(0, params.windowMs - (params.now - earliest));
    return { ok: false, retryAfterMs };
  }
  return { ok: true };
}

export async function suggestUsers(params: { q: string; limit: number }) {
  const q = params.q.trim();
  if (q.length < 2) {
    return { users: [] as Array<{ id: string; name: string; email: string; imageUrl: string | null }> };
  }

  const rx = escapeRegex(q);
  const users = await suggestUsersByQuery(rx, params.limit);

  return {
    users: users.map((u) => ({
      id: String(u._id),
      name: u.name,
      email: u.email,
      imageUrl: u.imageUrl || null,
    })),
  };
}

