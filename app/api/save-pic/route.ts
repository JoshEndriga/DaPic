import { NextResponse } from "next/server";
import { ensureSchema, getSql } from "@/lib/db";

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as { code?: string; url?: string };
    const code = body.code?.trim();
    const url = body.url?.trim();

    if (!code || !/^\d{6}$/.test(code) || !url || !url.startsWith("https://")) {
      return NextResponse.json({ error: "Invalid code or image URL" }, { status: 400 });
    }

    await ensureSchema();
    const sql = getSql();
    await sql`
      INSERT INTO pics (code, url, last_accessed_at, search_count, delete_after)
      VALUES (${code}, ${url}, NOW(), 0, NULL);
    `;

    return NextResponse.json({ ok: true, code, url });
  } catch (error) {
    console.error("Save pic error:", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Database save failed" },
      { status: 500 }
    );
  }
}
