import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { currentUser } from "@/lib/auth";
import { authorizeUrl, makeState, outlookConfigured } from "@/lib/outlook";

/** "Connect my Outlook": off to Microsoft's sign-in, back at /api/outlook/callback. Staff only (not customers/viewers). */
export async function GET(req: Request) {
  const user = await currentUser();
  const origin = new URL(req.url).origin;
  if (!user) return NextResponse.redirect(`${origin}/login`);
  if (user.role !== "admin" && user.role !== "tech") return NextResponse.redirect(`${origin}/projects`);
  // where to come back to afterwards: a page on this site (My account, or Admin → Settings for admins)
  const nextParam = new URL(req.url).searchParams.get("next") || "";
  const next = /^\/[A-Za-z0-9/_-]*$/.test(nextParam) ? nextParam : "/account";
  if (!outlookConfigured()) return NextResponse.redirect(`${origin}${next}?outlook=not-configured`);
  const state = makeState(user.email);
  const jar = await cookies();
  jar.set("outlook_state", state, { httpOnly: true, secure: true, sameSite: "lax", maxAge: 900, path: "/" });
  jar.set("outlook_next", next, { httpOnly: true, secure: true, sameSite: "lax", maxAge: 900, path: "/" });
  return NextResponse.redirect(authorizeUrl(origin, user.email, state));
}
