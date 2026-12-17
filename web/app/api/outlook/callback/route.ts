import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { currentUser } from "@/lib/auth";
import { connect, readState } from "@/lib/outlook";

/** Microsoft sends people back here after "Connect my Outlook". */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const back = (result: string) => NextResponse.redirect(`${url.origin}/admin/settings?outlook=${encodeURIComponent(result)}#email`);
  const user = await currentUser();
  if (!user) return NextResponse.redirect(`${url.origin}/login`);
  const jar = await cookies();
  const state = url.searchParams.get("state") || "";
  const saved = jar.get("outlook_state")?.value;
  jar.delete("outlook_state");
  if (url.searchParams.get("error")) {
    const why = url.searchParams.get("error_description") || url.searchParams.get("error") || "";
    return back(/admin|consent/i.test(why) ? "needs-admin" : "cancelled");
  }
  if (!saved || saved !== state || readState(state) !== user.email) return back("expired");
  try {
    const c = await connect(user.email, url.searchParams.get("code") || "", url.origin);
    return back(c.mailbox && c.mailbox !== user.email.toLowerCase() ? `other-mailbox:${c.mailbox}` : "connected");
  } catch (e) {
    console.error("Outlook connect failed", e);
    return back("failed");
  }
}
