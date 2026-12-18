import { NextResponse } from "next/server";
import { ensureSchema, getAuthenticatedAdmin, getSql } from "@/lib/db";
import { runCleanup } from "@/app/api/cleanup/route";

export async function GET() {
  try {
    const admin = await getAuthenticatedAdmin();
    if (!admin) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    await ensureSchema();
    const sql = getSql();
    const rows = await sql`
      SELECT
        id,
        code,
        url,
        created_at,
        COALESCE(last_accessed_at, created_at) AS last_accessed_at,
        COALESCE(search_count, 0) AS search_count,
        delete_after
      FROM pics
      ORDER BY created_at DESC;
    `;

    return NextResponse.json({ pics: rows, serverNow: new Date().toISOString() });
  } catch (error) {
    console.error("Admin list pics error:", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Failed to load images" },
      { status: 500 }
    );
  }
}

export async function PATCH(request: Request) {
  try {
    const admin = await getAuthenticatedAdmin();
    if (!admin) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = (await request.json()) as { id?: number; action?: "mark_delete" | "restore" | "cleanup" };

    if (body.action === "cleanup") {
      const result = await runCleanup();
      return NextResponse.json({ ok: true, ...result });
    }

    if (!body.id) {
      return NextResponse.json({ error: "Image ID required" }, { status: 400 });
    }

    await ensureSchema();
    const sql = getSql();

    if (body.action === "mark_delete") {
      // Soft-delete: stays up for 24 hours; if not accessed during those 24h, cleanup permanently deletes it!
      await sql`
        UPDATE pics
        SET delete_after = NOW() + INTERVAL '24 hours'
        WHERE id = ${body.id};
      `;
      return NextResponse.json({ ok: true, status: "pending_delete_24h" });
    }

    if (body.action === "restore") {
      await sql`
        UPDATE pics
        SET delete_after = NULL,
            last_accessed_at = NOW()
        WHERE id = ${body.id};
      `;
      return NextResponse.json({ ok: true, status: "restored" });
    }

    return NextResponse.json({ error: "Unknown action" }, { status: 400 });
  } catch (error) {
    console.error("Admin pic action error:", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Action failed" },
      { status: 500 }
    );
  }
}
