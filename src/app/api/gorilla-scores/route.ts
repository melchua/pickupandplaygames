import { NextRequest, NextResponse } from "next/server";

// Shared leaderboard for the Surprise Gorilla Attack game in public/gorilla-attack.
// Scores live in an Upstash Redis database (added from the Vercel dashboard), one
// sorted set per difficulty. Until the database is connected this route answers 503
// and the game falls back to its on-device leaderboard.

const MODES = ["easy", "medium", "hard"] as const;
const MONKEYS = ["Grinner", "Admiral", "Professor", "Bandit"] as const;
const MAX_SCORE = 999;
const KEEP = 200; // entries kept per difficulty
const TOP = 10; // entries returned
const POSTS_PER_MINUTE = 12;

type Mode = (typeof MODES)[number];
type Entry = { name: string; score: number; monkey: string; t: string };

const url =
  process.env.UPSTASH_REDIS_REST_URL ?? process.env.KV_REST_API_URL ?? "";
const token =
  process.env.UPSTASH_REDIS_REST_TOKEN ?? process.env.KV_REST_API_TOKEN ?? "";

async function redis(commands: (string | number)[][]): Promise<unknown[]> {
  const res = await fetch(`${url}/pipeline`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(commands),
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`Redis answered ${res.status}`);
  const rows = (await res.json()) as { result?: unknown; error?: string }[];
  return rows.map((row) => {
    if (row.error) throw new Error(row.error);
    return row.result;
  });
}

const key = (mode: Mode) => `sga:scores:${mode}`;
const isMode = (value: unknown): value is Mode =>
  typeof value === "string" && (MODES as readonly string[]).includes(value);

function toEntries(flat: unknown): Entry[] {
  if (!Array.isArray(flat)) return [];
  const entries: Entry[] = [];
  for (let i = 0; i + 1 < flat.length; i += 2) {
    try {
      const member = JSON.parse(String(flat[i])) as Partial<Entry>;
      entries.push({
        name: String(member.name ?? "Monkey"),
        monkey: String(member.monkey ?? ""),
        t: String(member.t ?? ""),
        score: Number(flat[i + 1]) || 0,
      });
    } catch {
      // skip anything that is not one of our entries
    }
  }
  return entries;
}

const notConnected = () =>
  NextResponse.json(
    { success: false, error: "Leaderboard is not connected" },
    { status: 503 }
  );

export async function GET(req: NextRequest) {
  if (!url || !token) return notConnected();
  const mode = req.nextUrl.searchParams.get("mode");
  if (!isMode(mode)) {
    return NextResponse.json(
      { success: false, error: "Unknown mode" },
      { status: 400 }
    );
  }
  try {
    const [top] = await redis([
      ["ZRANGE", key(mode), 0, TOP - 1, "REV", "WITHSCORES"],
    ]);
    return NextResponse.json({ success: true, scores: toEntries(top) });
  } catch (error) {
    console.error("Leaderboard read failed:", error);
    return NextResponse.json(
      { success: false, error: "Leaderboard is unavailable" },
      { status: 502 }
    );
  }
}

export async function POST(req: NextRequest) {
  if (!url || !token) return notConnected();
  try {
    const body = (await req.json()) as Record<string, unknown>;
    const score = Number(body.score);
    const monkey = String(body.monkey ?? "");
    // Letters, digits, spaces and a little punctuation only, 12 characters at most.
    const name =
      String(body.name ?? "")
        .replace(/[^\p{L}\p{N} _.\-!']/gu, "")
        .trim()
        .slice(0, 12) || "Monkey";

    if (
      !isMode(body.mode) ||
      !Number.isInteger(score) ||
      score < 0 ||
      score > MAX_SCORE ||
      !(MONKEYS as readonly string[]).includes(monkey)
    ) {
      return NextResponse.json(
        { success: false, error: "That score does not look right" },
        { status: 400 }
      );
    }

    const ip =
      req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
    const limitKey = `sga:limit:${ip}`;
    const [count] = await redis([
      ["INCR", limitKey],
      ["EXPIRE", limitKey, 60, "NX"],
    ]);
    if (Number(count) > POSTS_PER_MINUTE) {
      return NextResponse.json(
        { success: false, error: "Too many scores, try again in a minute" },
        { status: 429 }
      );
    }

    const t = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const mode = body.mode;
    const results = await redis([
      ["ZADD", key(mode), score, JSON.stringify({ name, monkey, t })],
      ["ZREMRANGEBYRANK", key(mode), 0, -(KEEP + 1)],
      ["ZRANGE", key(mode), 0, TOP - 1, "REV", "WITHSCORES"],
    ]);
    return NextResponse.json({
      success: true,
      t,
      scores: toEntries(results[2]),
    });
  } catch (error) {
    console.error("Leaderboard write failed:", error);
    return NextResponse.json(
      { success: false, error: "Leaderboard is unavailable" },
      { status: 502 }
    );
  }
}
