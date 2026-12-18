import { del, list } from "@vercel/blob";
import { NextResponse } from "next/server";
import { ensureSchema, getAuthenticatedAdmin, getSql } from "@/lib/db";
import { runCleanup } from "@/app/api/cleanup/route";

const VERCEL_HOBBY_BLOB_QUOTA_BYTES = 1024 * 1024 * 1024; // 1 GB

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

    // Query live Vercel Blob storage usage
    let totalUsedBytes = 0;
    let blobCount = 0;
    const sizeByUrl = new Map<string, number>();
    try {
      let cursor: string | undefined = undefined;
      for (let page = 0; page < 10; page++) {
        const res: Awaited<ReturnType<typeof list>> = await list({ cursor, limit: 1000 });
        for (const b of res.blobs) {
          totalUsedBytes += b.size;
          blobCount += 1;
          sizeByUrl.set(b.url, b.size);
        }
        if (!res.hasMore || !res.cursor) break;
        cursor = res.cursor;
      }
    } catch (blobErr) {
      console.error("Blob storage list warning:", blobErr);
    }

    const nowMs = Date.now();
    const sevenDaysMs = 7 * 24 * 60 * 60 * 1000;
    let cleanupEligibleCount = 0;

    const picsWithSize = rows.map((r) => {
      const lastMs = new Date((r.last_accessed_at || r.created_at) as string).getTime();
      const delMs = r.delete_after ? new Date(r.delete_after as string).getTime() : null;
      const isExpired =
        (delMs !== null && delMs <= nowMs) || nowMs - lastMs >= sevenDaysMs;
      if (isExpired) cleanupEligibleCount++;
      return {
        ...r,
        size_bytes: sizeByUrl.get(r.url as string) ?? null,
      };
    });

    const availableBytes = Math.max(0, VERCEL_HOBBY_BLOB_QUOTA_BYTES - totalUsedBytes);

    return NextResponse.json({
      pics: picsWithSize,
      serverNow: new Date(nowMs).toISOString(),
      cleanupEligibleCount,
      storage: {
        usedBytes: totalUsedBytes,
        quotaBytes: VERCEL_HOBBY_BLOB_QUOTA_BYTES,
        availableBytes,
        blobCount,
      },
    });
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

    const body = (await request.json()) as {
      id?: number;
      action?: "mark_delete" | "delete_now" | "restore" | "cleanup";
    };

    if (body.action === "cleanup") {
      const result = await runCleanup();
      return NextResponse.json({ ok: true, ...result });
    }

    if (!body.id) {
      return NextResponse.json({ error: "Image ID required" }, { status: 400 });
    }

    await ensureSchema();
    const sql = getSql();

    if (body.action === "delete_now") {
      const found = await sql`SELECT id, url FROM pics WHERE id = ${body.id} LIMIT 1;`;
      if (found.length > 0) {
        const url = found[0].url as string;
        if (url && url.startsWith("https://")) {
          try {
            await del(url);
          } catch (e) {
            console.error("Single blob delete warning:", e);
          }
        }
        await sql`DELETE FROM pics WHERE id = ${body.id};`;
      }
      return NextResponse.json({ ok: true, status: "deleted_now" });
    }

    if (body.action === "mark_delete") {
      // If the image is already expired (>7 days inactive), delete it immediately instead of extending by 24h
      const check = await sql`
        SELECT id, url, (COALESCE(last_accessed_at, created_at) <= NOW() - INTERVAL '7 days') AS is_expired
        FROM pics
        WHERE id = ${body.id}
        LIMIT 1;
      `;
      if (check.length > 0 && check[0].is_expired) {
        const url = check[0].url as string;
        if (url && url.startsWith("https://")) {
          try {
            await del(url);
          } catch (e) {
            console.error("Expired blob delete warning:", e);
          }
        }
        await sql`DELETE FROM pics WHERE id = ${body.id};`;
        return NextResponse.json({ ok: true, status: "deleted_expired" });
      }

      // Active image: stays up for 24 hours; if not accessed during those 24h, cleanup permanently deletes it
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
