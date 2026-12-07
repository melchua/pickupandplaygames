import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

// Locks the card editor (/play/admin and its own files) behind a shared password.
// Set ADMIN_PASSWORD in Vercel (and optionally ADMIN_USER, default "admin").
// With no password set, the editor stays locked rather than open.

function sameText(a: string, b: string) {
  let diff = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  }
  return diff === 0;
}

export function proxy(request: NextRequest) {
  const password = process.env.ADMIN_PASSWORD;
  const user = process.env.ADMIN_USER || "admin";
  if (!password) {
    return new NextResponse("The card editor is locked until ADMIN_PASSWORD is set.", { status: 503 });
  }
  const header = request.headers.get("authorization") || "";
  if (header.startsWith("Basic ")) {
    try {
      const decoded = atob(header.slice(6));
      const split = decoded.indexOf(":");
      if (split >= 0 && sameText(decoded.slice(0, split), user) && sameText(decoded.slice(split + 1), password)) {
        const res = NextResponse.next();
        res.headers.set("Cache-Control", "private, no-store");
        return res;
      }
    } catch {
      // Malformed header: fall through to the login prompt.
    }
  }
  return new NextResponse("Admins only.", {
    status: 401,
    headers: { "WWW-Authenticate": 'Basic realm="Bananarchy card editor", charset="UTF-8"', "Cache-Control": "no-store" },
  });
}

export const config = {
  matcher: ["/play/admin", "/play/admin.html", "/play/admin.js", "/play/admin.css"],
};
