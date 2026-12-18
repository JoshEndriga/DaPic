import { NextResponse } from "next/server";
import {
  ADMIN_COOKIE_NAME,
  createAdminToken,
  ensureSchema,
  getAuthenticatedAdmin,
  getSql,
  hashPassword,
} from "@/lib/db";

export async function POST(request: Request) {
  try {
    const admin = await getAuthenticatedAdmin();
    if (!admin) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = (await request.json()) as {
      newUsername?: string;
      newPassword?: string;
      confirmPassword?: string;
    };

    const newUsername = body.newUsername?.trim() || "";
    const newPassword = body.newPassword || "";
    const confirmPassword = body.confirmPassword || "";

    if (!newUsername || newUsername.length < 2) {
      return NextResponse.json({ error: "Username must be at least 2 characters" }, { status: 400 });
    }
    if (!newPassword || newPassword.length < 4) {
      return NextResponse.json({ error: "Password must be at least 4 characters" }, { status: 400 });
    }
    if (newPassword !== confirmPassword) {
      return NextResponse.json({ error: "Passwords do not match" }, { status: 400 });
    }

    await ensureSchema();
    const sql = getSql();
    const hashed = hashPassword(newPassword);

    await sql`
      UPDATE admin_users
      SET username = ${newUsername},
          password_hash = ${hashed},
          updated_at = NOW()
      WHERE username = ${admin.username};
    `;

    const token = createAdminToken(newUsername);
    const res = NextResponse.json({ ok: true, username: newUsername });
    res.cookies.set(ADMIN_COOKIE_NAME, token, {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/",
      maxAge: 7 * 24 * 60 * 60,
    });
    return res;
  } catch (error) {
    console.error("Update admin credentials error:", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Failed to update credentials" },
      { status: 500 }
    );
  }
}
