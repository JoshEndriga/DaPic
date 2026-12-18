import { del } from "@vercel/blob";
import { NextResponse } from "next/server";
import { ensureSchema, getSql } from "@/lib/db";

export async function runCleanup() {
  await ensureSchema();
  const sql = getSql();

  const expired = await sql`
    SELECT id, url FROM pics
    WHERE (delete_after IS NOT NULL AND delete_after <= NOW())
       OR (delete_after IS NULL AND COALESCE(last_accessed_at, created_at) <= NOW() - INTERVAL '7 days');
  `;

  if (expired.length === 0) {
    return { deletedCount: 0 };
  }

  const urls = expired
    .map((row) => row.url as string)
    .filter((u) => typeof u === "string" && u.startsWith("https://"));

  if (urls.length > 0) {
    try {
      await del(urls);
    } catch (blobErr) {
      console.error("Blob deletion warning:", blobErr);
    }
  }

  const ids = expired.map((row) => row.id as number);
  for (const id of ids) {
    await sql`DELETE FROM pics WHERE id = ${id};`;
  }

  return { deletedCount: expired.length };
}

export async function GET() {
  try {
    const result = await runCleanup();
    return NextResponse.json({ ok: true, ...result });
  } catch (error) {
    console.error("Cleanup error:", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Cleanup failed" },
      { status: 500 }
    );
  }
}
