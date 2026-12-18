import { NextResponse } from "next/server";
import {
  ADMIN_COOKIE_NAME,
  createAdminToken,
  ensureSchema,
  getAuthenticatedAdmin,
  getSql,
  verifyPassword,
} from "@/lib/db";

export async function GET() {
  const admin = await getAuthenticatedAdmin();
  if (!admin) {
    return NextResponse.json({ authenticated: false }, { status: 401 });
  }
  return NextResponse.json({ authenticated: true, username: admin.username });
}

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as { username?: string; password?: string };
    const username = body.username?.trim() || "";
    const password = body.password || "";

    if (!username || !password) {
      return NextResponse.json({ error: "Username and password required" }, { status: 400 });
    }

    await ensureSchema();
    const sql = getSql();
    const rows = await sql`
      SELECT id, username, password_hash FROM admin_users
      WHERE username = ${username}
      LIMIT 1;
    `;

    if (rows.length === 0 || !verifyPassword(password, rows[0].password_hash as string)) {
      return NextResponse.json({ error: "Invalid username or password" }, { status: 401 });
    }

    const token = createAdminToken(rows[0].username as string);
    const res = NextResponse.json({ ok: true, username: rows[0].username });
    res.cookies.set(ADMIN_COOKIE_NAME, token, {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/",
      maxAge: 7 * 24 * 60 * 60,
    });
    return res;
  } catch (error) {
    console.error("Admin login error:", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Login failed" },
      { status: 500 }
    );
  }
}

export async function DELETE() {
  const res = NextResponse.json({ ok: true });
  res.cookies.set(ADMIN_COOKIE_NAME, "", {
    httpOnly: true,
    path: "/",
    maxAge: 0,
  });
  return res;
}
