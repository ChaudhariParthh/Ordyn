import { NextResponse } from "next/server";
import { origin } from "@/server/auth";
export async function GET(
  _: Request,
  { params }: { params: Promise<{ token: string }> },
) {
  const { token } = await params;
  const valid = /^[a-zA-Z0-9_-]{22,256}$/.test(token);
  const r = NextResponse.redirect(
    new URL(valid ? "/invite" : "/login?error=invite", origin),
    {
      headers: {
        "Cache-Control": "no-store",
        "Referrer-Policy": "no-referrer",
      },
    },
  );
  if (valid)
    r.cookies.set("ordyn-invite", token, {
      httpOnly: true,
      sameSite: "lax",
      path: "/",
      maxAge: 3600,
    });
  return r;
}
