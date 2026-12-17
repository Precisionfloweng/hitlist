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
  if (!outlookConfigured()) return NextResponse.redirect(`${origin}/admin/settings?outlook=not-configured`);
  const state = makeState(user.email);
  (await cookies()).set("outlook_state", state, { httpOnly: true, secure: true, sameSite: "lax", maxAge: 900, path: "/" });
  return NextResponse.redirect(authorizeUrl(origin, user.email, state));
}
