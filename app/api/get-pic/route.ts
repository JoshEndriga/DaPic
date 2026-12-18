import { NextResponse } from "next/server";
import { ensureSchema, getSql } from "@/lib/db";

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const code = searchParams.get("code")?.trim();

  if (!code) {
    return NextResponse.json({ error: "Code required" }, { status: 400 });
  }

  try {
    await ensureSchema();
    const sql = getSql();

    // Find active (non-expired) pic:
    // - If pending delete (delete_after IS NOT NULL): must still be within its 24h grace window
    // - Otherwise: must have been accessed or uploaded within the last 7 days
    const rows = await sql`
      SELECT id, url FROM pics
      WHERE code = ${code}
      AND (
        (delete_after IS NOT NULL AND delete_after > NOW())
        OR (delete_after IS NULL AND COALESCE(last_accessed_at, created_at) > NOW() - INTERVAL '7 days')
      )
      ORDER BY created_at DESC
      LIMIT 1;
    `;

    if (rows.length === 0) {
      return NextResponse.json({ error: "Code expired or not found" }, { status: 404 });
    }

    // Reset 7-day sliding timer, cancel any pending 24h delete, and increment search_count
    // Note: created_at is NEVER overwritten so original upload date stays accurate!
    await sql`
      UPDATE pics
      SET last_accessed_at = NOW(),
          delete_after = NULL,
          search_count = COALESCE(search_count, 0) + 1
      WHERE id = ${rows[0].id};
    `;

    return NextResponse.json({ url: rows[0].url });
  } catch (error) {
    console.error("Database error:", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Database error" },
      { status: 500 }
    );
  }
}
