import { neon } from "@neondatabase/serverless";
import { NextResponse } from "next/server";

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as { code?: string; url?: string };
    const code = body.code?.trim();
    const url = body.url?.trim();

    if (!code || !/^\d{6}$/.test(code) || !url || !url.startsWith("https://")) {
      return NextResponse.json({ error: "Invalid code or image URL" }, { status: 400 });
    }

    const sql = neon(process.env.POSTGRES_URL!);
    await sql`
      INSERT INTO pics (code, url)
      VALUES (${code}, ${url});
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
