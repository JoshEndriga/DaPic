"use client";

import React, { useEffect, useState, useCallback } from "react";
import Link from "next/link";

interface AdminPic {
  id: number;
  code: string;
  url: string;
  created_at: string;
  last_accessed_at: string;
  search_count: number;
  delete_after: string | null;
  size_bytes?: number | null;
}

interface StorageStats {
  usedBytes: number;
  quotaBytes: number;
  availableBytes: number;
  blobCount: number;
}

function formatDurationMs(ms: number): string {
  if (ms <= 0) return "Expired";
  const totalMin = Math.floor(ms / 60000);
  const days = Math.floor(totalMin / (60 * 24));
  const hours = Math.floor((totalMin % (60 * 24)) / 60);
  const mins = totalMin % 60;
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${mins}m`;
  return `${mins}m`;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export default function AdminPage() {
  const [checkingAuth, setCheckingAuth] = useState(true);
  const [authenticated, setAuthenticated] = useState(false);
  const [adminUser, setAdminUser] = useState("");

  // Login form
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [loginError, setLoginError] = useState("");
  const [loggingIn, setLoggingIn] = useState(false);

  // Dashboard state
  const [pics, setPics] = useState<AdminPic[]>([]);
  const [storage, setStorage] = useState<StorageStats | null>(null);
  const [cleanupEligibleCount, setCleanupEligibleCount] = useState(0);
  const [serverNow, setServerNow] = useState<number>(Date.now());
  const [loadingPics, setLoadingPics] = useState(false);
  const [searchFilter, setSearchFilter] = useState("");
  const [statusMsg, setStatusMsg] = useState("");

  // Modals
  const [confirmDeletePic, setConfirmDeletePic] = useState<{ pic: AdminPic; isExpired: boolean } | null>(null);
  const [showCleanupModal, setShowCleanupModal] = useState(false);
  const [runningCleanup, setRunningCleanup] = useState(false);

  // Edit credentials modal
  const [showCredsModal, setShowCredsModal] = useState(false);
  const [newUsername, setNewUsername] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [credsError, setCredsError] = useState("");
  const [savingCreds, setSavingCreds] = useState(false);

  const loadPics = useCallback(async () => {
    setLoadingPics(true);
    try {
      const res = await fetch("/api/admin/pics");
      if (res.status === 401) {
        setAuthenticated(false);
        return;
      }
      const data = await res.json();
      if (res.ok) {
        setPics(data.pics || []);
        setStorage(data.storage || null);
        setCleanupEligibleCount(data.cleanupEligibleCount ?? 0);
        setServerNow(new Date(data.serverNow || Date.now()).getTime());
      } else {
        console.error("[DaPic Admin] Failed loading pics:", data);
      }
    } catch (err) {
      console.error("[DaPic Admin] Network error:", err);
    } finally {
      setLoadingPics(false);
    }
  }, []);

  useEffect(() => {
    (async () => {
      try {
        const res = await fetch("/api/admin/login");
        if (res.ok) {
          const data = await res.json();
          setAuthenticated(true);
          setAdminUser(data.username || "admin");
          setNewUsername(data.username || "admin");
          await loadPics();
        }
      } finally {
        setCheckingAuth(false);
      }
    })();
  }, [loadPics]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoggingIn(true);
    setLoginError("");
    try {
      const res = await fetch("/api/admin/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username, password }),
      });
      const data = await res.json();
      if (res.ok) {
        setAuthenticated(true);
        setAdminUser(data.username || username);
        setNewUsername(data.username || username);
        setPassword("");
        await loadPics();
      } else {
        setLoginError(data.error || "Invalid credentials");
      }
    } catch (err) {
      console.error("[DaPic Admin] Login error:", err);
      setLoginError("Network error");
    } finally {
      setLoggingIn(false);
    }
  };

  const handleLogout = async () => {
    await fetch("/api/admin/login", { method: "DELETE" });
    setAuthenticated(false);
    setPics([]);
  };

  const handleConfirmDelete = async () => {
    if (!confirmDeletePic) return;
    const { pic, isExpired } = confirmDeletePic;
    setConfirmDeletePic(null);

    const res = await fetch("/api/admin/pics", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: pic.id, action: isExpired ? "delete_now" : "mark_delete" }),
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok) {
      setStatusMsg(
        data.status === "deleted_now" || data.status === "deleted_expired"
          ? `Expired code ${pic.code} permanently deleted from storage and database.`
          : `Code ${pic.code} marked for deletion (stays up 24h unless accessed).`
      );
      await loadPics();
    } else {
      console.error("[DaPic Admin] Delete error:", data);
      setStatusMsg(data.error || "Delete failed.");
    }
  };

  const handleRestore = async (pic: AdminPic) => {
    const res = await fetch("/api/admin/pics", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: pic.id, action: "restore" }),
    });
    if (res.ok) {
      setStatusMsg(`Code ${pic.code} restored (7-day timer reset).`);
      await loadPics();
    }
  };

  const handleRunCleanup = async () => {
    setRunningCleanup(true);
    try {
      const res = await fetch("/api/admin/pics", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "cleanup" }),
      });
      const data = await res.json().catch(() => ({}));
      setShowCleanupModal(false);
      if (res.ok) {
        setStatusMsg(`Cleanup complete: ${data.deletedCount ?? 0} expired image(s) permanently deleted.`);
        await loadPics();
      } else {
        console.error("[DaPic Admin] Cleanup error:", data);
        setStatusMsg(data.error || "Cleanup failed.");
      }
    } finally {
      setRunningCleanup(false);
    }
  };

  const handleSaveCredentials = async (e: React.FormEvent) => {
    e.preventDefault();
    setCredsError("");
    if (newPassword !== confirmPassword) {
      setCredsError("Passwords do not match.");
      return;
    }
    setSavingCreds(true);
    try {
      const res = await fetch("/api/admin/credentials", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ newUsername, newPassword, confirmPassword }),
      });
      const data = await res.json();
      if (res.ok) {
        setAdminUser(data.username);
        setShowCredsModal(false);
        setNewPassword("");
        setConfirmPassword("");
        setStatusMsg("Admin credentials updated successfully!");
      } else {
        setCredsError(data.error || "Could not update credentials.");
      }
    } catch (err) {
      console.error("[DaPic Admin] Update creds error:", err);
      setCredsError("Network error.");
    } finally {
      setSavingCreds(false);
    }
  };

  const filteredPics = pics.filter((p) =>
    p.code.toLowerCase().includes(searchFilter.trim().toLowerCase())
  );

  const usedPct = storage
    ? Math.min(100, (storage.usedBytes / Math.max(1, storage.quotaBytes)) * 100)
    : 0;

  if (checkingAuth) {
    return (
      <div className="min-h-screen bg-black text-white flex items-center justify-center">
        <span className="text-zinc-500 text-sm">Checking admin session...</span>
      </div>
    );
  }

  if (!authenticated) {
    return (
      <div className="min-h-screen bg-black text-white flex flex-col items-center justify-center px-6">
        <div className="w-full max-w-sm bg-zinc-950 border border-zinc-800 rounded-xl p-6">
          <div className="flex justify-between items-center mb-6">
            <h1 className="text-xl font-bold tracking-wider uppercase">DaPic Admin</h1>
            <Link href="/" className="text-xs text-zinc-500 hover:text-white">
              ← Home
            </Link>
          </div>
          <form onSubmit={handleLogin} className="space-y-4">
            <div>
              <label className="block text-xs text-zinc-400 uppercase mb-1">Username</label>
              <input
                type="text"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                required
                className="w-full bg-zinc-900 border border-zinc-700 rounded-md px-3 py-2.5 text-sm focus:outline-none focus:border-white"
              />
            </div>
            <div>
              <label className="block text-xs text-zinc-400 uppercase mb-1">Password</label>
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                className="w-full bg-zinc-900 border border-zinc-700 rounded-md px-3 py-2.5 text-sm focus:outline-none focus:border-white"
              />
            </div>
            {loginError && <p className="text-red-400 text-xs">{loginError}</p>}
            <button
              type="submit"
              disabled={loggingIn}
              className="w-full bg-white text-black font-bold py-2.5 rounded-md hover:bg-zinc-200 disabled:opacity-50"
            >
              {loggingIn ? "SIGNING IN..." : "LOGIN"}
            </button>
          </form>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-black text-white font-sans">
      <header className="sticky top-0 z-50 border-b border-zinc-800 bg-black/90 backdrop-blur-lg px-5 py-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <h1 className="text-lg font-bold tracking-wider uppercase">DaPic Admin</h1>
          <span className="text-xs px-2 py-0.5 rounded bg-zinc-900 border border-zinc-700 text-zinc-300">
            {adminUser}
          </span>
          <span className="text-xs text-zinc-500">{pics.length} image(s)</span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={() => setShowCleanupModal(true)}
            className="text-xs px-3 py-1.5 rounded bg-zinc-900 border border-zinc-700 hover:border-white text-zinc-200"
          >
            Run Cleanup {cleanupEligibleCount > 0 ? `(${cleanupEligibleCount})` : ""}
          </button>
          <button
            onClick={() => {
              setNewUsername(adminUser);
              setCredsError("");
              setShowCredsModal(true);
            }}
            className="text-xs px-3 py-1.5 rounded bg-zinc-900 border border-zinc-700 hover:border-white text-zinc-200"
          >
            Edit Login
          </button>
          <Link
            href="/"
            className="text-xs px-3 py-1.5 rounded bg-zinc-900 border border-zinc-700 hover:border-white text-zinc-200"
          >
            Home
          </Link>
          <button
            onClick={handleLogout}
            className="text-xs px-3 py-1.5 rounded bg-red-600/20 border border-red-500/50 text-red-400 hover:bg-red-600/30"
          >
            Logout
          </button>
        </div>
      </header>

      <main className="max-w-6xl mx-auto px-5 py-6">
        {/* Visual Storage Usage Meter */}
        {storage && (
          <div className="mb-6 p-4 rounded-xl bg-zinc-950 border border-zinc-800">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
              <div className="flex items-center gap-2">
                <span className="text-xs font-bold tracking-widest uppercase text-zinc-400">
                  Blob Storage Usage
                </span>
                <span className="text-[11px] px-2 py-0.5 rounded bg-zinc-900 border border-zinc-800 text-zinc-400">
                  {storage.blobCount} file(s)
                </span>
              </div>
              <div className="text-xs text-zinc-300 font-semibold">
                <span className="text-white font-bold">{formatBytes(storage.usedBytes)}</span> used of{" "}
                <span>{formatBytes(storage.quotaBytes)}</span>{" "}
                <span className="text-zinc-500">({usedPct.toFixed(1)}%)</span>
              </div>
            </div>

            <div className="w-full h-3 bg-zinc-900 rounded-full overflow-hidden border border-zinc-800">
              <div
                className={`h-full transition-all duration-500 ${
                  usedPct >= 85 ? "bg-red-500" : usedPct >= 60 ? "bg-amber-400" : "bg-green-500"
                }`}
                style={{ width: `${Math.max(usedPct, storage.usedBytes > 0 ? 1.5 : 0)}%` }}
              />
            </div>

            <div className="mt-2 flex flex-wrap justify-between text-[11px] text-zinc-500">
              <span>
                Available Space:{" "}
                <strong className="text-green-400">{formatBytes(storage.availableBytes)}</strong>
              </span>
              <span>
                Ready for Cleanup:{" "}
                <strong className={cleanupEligibleCount > 0 ? "text-amber-400" : "text-zinc-300"}>
                  {cleanupEligibleCount} expired image(s)
                </strong>
              </span>
            </div>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3 mb-5">
          <input
            type="text"
            placeholder="Filter by 6-digit code..."
            value={searchFilter}
            onChange={(e) => setSearchFilter(e.target.value)}
            className="bg-zinc-900 border border-zinc-700 rounded-md px-3 py-2 text-sm w-64 focus:outline-none focus:border-white"
          />
          <button
            onClick={loadPics}
            disabled={loadingPics}
            className="text-xs px-3 py-2 rounded bg-zinc-900 border border-zinc-700 hover:border-white"
          >
            {loadingPics ? "Refreshing..." : "Refresh List"}
          </button>
        </div>

        {statusMsg && (
          <div className="mb-4 px-4 py-2.5 rounded-md bg-zinc-900 border border-zinc-700 text-xs text-zinc-200 flex justify-between items-center">
            <span>{statusMsg}</span>
            <button onClick={() => setStatusMsg("")} className="text-zinc-500 hover:text-white ml-4">
              ✕
            </button>
          </div>
        )}

        {filteredPics.length === 0 ? (
          <div className="text-center py-20 text-zinc-500 text-sm">No images found.</div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {filteredPics.map((pic) => {
              const uploadedMs = new Date(pic.created_at).getTime();
              const lastAccessMs = new Date(pic.last_accessed_at || pic.created_at).getTime();
              const ageMs = Math.max(0, serverNow - uploadedMs);
              const sevenDayExpired = serverNow - lastAccessMs >= 7 * 24 * 60 * 60 * 1000;
              const isPendingDelete = Boolean(pic.delete_after) && !sevenDayExpired;
              const expiresAtMs = isPendingDelete
                ? new Date(pic.delete_after!).getTime()
                : lastAccessMs + 7 * 24 * 60 * 60 * 1000;
              const remainingMs = expiresAtMs - serverNow;
              const isExpired = remainingMs <= 0 || sevenDayExpired;

              return (
                <div
                  key={pic.id}
                  className={`bg-zinc-950 border rounded-xl overflow-hidden flex flex-col ${
                    isExpired
                      ? "border-red-500/60"
                      : isPendingDelete
                      ? "border-amber-500/60"
                      : "border-zinc-800"
                  }`}
                >
                  <a
                    href={pic.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="block bg-zinc-900 h-48 flex items-center justify-center overflow-hidden"
                  >
                    <img
                      src={pic.url}
                      alt={`Code ${pic.code}`}
                      className="w-full h-full object-contain"
                    />
                  </a>

                  <div className="p-4 flex flex-col gap-2 text-xs flex-grow">
                    <div className="flex items-center justify-between">
                      <span className="font-mono text-xl font-bold tracking-widest">{pic.code}</span>
                      {isExpired ? (
                        <span className="px-2 py-0.5 rounded bg-red-500/20 text-red-400 font-bold text-[10px] uppercase">
                          Expired
                        </span>
                      ) : isPendingDelete ? (
                        <span className="px-2 py-0.5 rounded bg-amber-500/20 text-amber-400 font-bold text-[10px] uppercase">
                          Pending Delete
                        </span>
                      ) : (
                        <span className="px-2 py-0.5 rounded bg-green-500/20 text-green-400 font-bold text-[10px] uppercase">
                          Active
                        </span>
                      )}
                    </div>

                    <div className="space-y-1 text-zinc-400 border-t border-zinc-800 pt-2">
                      <div className="flex justify-between">
                        <span>Uploaded:</span>
                        <span className="text-zinc-200">
                          {new Date(pic.created_at).toLocaleString()}
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span>Total Age:</span>
                        <span className="text-zinc-200">{formatDurationMs(ageMs)}</span>
                      </div>
                      <div className="flex justify-between">
                        <span>{isPendingDelete ? "Deletes in:" : "Remaining:"}</span>
                        <span
                          className={
                            isExpired
                              ? "text-red-400 font-semibold"
                              : isPendingDelete
                              ? "text-amber-400 font-semibold"
                              : "text-zinc-200"
                          }
                        >
                          {isExpired ? "Expired" : formatDurationMs(remainingMs)}
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span>Times Searched:</span>
                        <span className="text-white font-bold">{pic.search_count}</span>
                      </div>
                      {pic.size_bytes != null && (
                        <div className="flex justify-between">
                          <span>File Size:</span>
                          <span className="text-zinc-200">{formatBytes(pic.size_bytes)}</span>
                        </div>
                      )}
                    </div>

                    <div className="mt-auto pt-3 flex gap-2">
                      {isExpired ? (
                        <button
                          onClick={() => setConfirmDeletePic({ pic, isExpired: true })}
                          className="flex-1 py-2 rounded bg-red-600/30 border border-red-500 text-red-300 font-bold hover:bg-red-600/40"
                        >
                          Delete Permanently
                        </button>
                      ) : isPendingDelete ? (
                        <button
                          onClick={() => handleRestore(pic)}
                          className="flex-1 py-2 rounded bg-green-600/20 border border-green-500/50 text-green-400 font-bold hover:bg-green-600/30"
                        >
                          Cancel Delete (Restore)
                        </button>
                      ) : (
                        <button
                          onClick={() => setConfirmDeletePic({ pic, isExpired: false })}
                          className="flex-1 py-2 rounded bg-red-600/20 border border-red-500/50 text-red-400 font-bold hover:bg-red-600/30"
                        >
                          Delete (24h Grace)
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </main>

      {/* Confirm Delete Modal */}
      {confirmDeletePic && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-sm bg-zinc-950 border border-zinc-800 rounded-xl p-5">
            <h2 className="text-base font-bold mb-2">
              {confirmDeletePic.isExpired
                ? `Permanently Delete Code ${confirmDeletePic.pic.code}?`
                : `Mark Code ${confirmDeletePic.pic.code} for Deletion?`}
            </h2>
            <p className="text-xs text-zinc-400 leading-relaxed mb-5">
              {confirmDeletePic.isExpired ? (
                <>
                  This image is <strong>already expired</strong>. Confirming will permanently remove it from{" "}
                  <strong>Vercel Blob storage</strong> and the <strong>database</strong> right away to free up space.
                </>
              ) : (
                <>
                  This image will stay available for <strong>24 hours</strong>. If nobody accesses it within 24 hours,
                  it will be permanently deleted from storage and the database.
                </>
              )}
            </p>
            <div className="flex gap-2 justify-end">
              <button
                onClick={() => setConfirmDeletePic(null)}
                className="px-4 py-2 text-xs rounded bg-zinc-900 border border-zinc-700 text-zinc-300"
              >
                Cancel
              </button>
              <button
                onClick={handleConfirmDelete}
                className="px-4 py-2 text-xs rounded bg-red-600 text-white font-bold hover:bg-red-500"
              >
                {confirmDeletePic.isExpired ? "Delete Now" : "Confirm Delete"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Confirm Run Cleanup Modal */}
      {showCleanupModal && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-zinc-950 border border-zinc-800 rounded-xl p-5">
            <h2 className="text-base font-bold mb-2">Run Storage Cleanup?</h2>
            <div className="text-xs text-zinc-400 leading-relaxed space-y-2 mb-5">
              <p>
                <strong className="text-zinc-200">What Cleanup does:</strong> Scans the database for expired images and
                permanently removes them from both <strong>Vercel Blob storage</strong> (freeing up your storage quota)
                and <strong>Neon Postgres</strong>.
              </p>
              <p>
                <strong className="text-zinc-200">What will happen right now:</strong>
              </p>
              <ul className="list-disc pl-4 space-y-1">
                <li>
                  Permanently deletes images inactive for <strong>7+ days</strong>.
                </li>
                <li>
                  Permanently deletes images past their <strong>24-hour Pending Delete grace period</strong>.
                </li>
                <li>
                  Active images (and Pending Delete images still within 24h) will <strong>NOT</strong> be touched.
                </li>
              </ul>
              <div className="mt-2 p-2.5 rounded bg-zinc-900 border border-zinc-800 text-zinc-200">
                Eligible for permanent deletion right now:{" "}
                <strong className={cleanupEligibleCount > 0 ? "text-amber-400" : "text-green-400"}>
                  {cleanupEligibleCount} image(s)
                </strong>
              </div>
            </div>
            <div className="flex gap-2 justify-end">
              <button
                onClick={() => setShowCleanupModal(false)}
                disabled={runningCleanup}
                className="px-4 py-2 text-xs rounded bg-zinc-900 border border-zinc-700 text-zinc-300"
              >
                Cancel
              </button>
              <button
                onClick={handleRunCleanup}
                disabled={runningCleanup}
                className="px-4 py-2 text-xs rounded bg-red-600 text-white font-bold hover:bg-red-500 disabled:opacity-50"
              >
                {runningCleanup ? "Cleaning..." : "Confirm & Run Cleanup"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Edit Admin Credentials Modal */}
      {showCredsModal && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-sm bg-zinc-950 border border-zinc-800 rounded-xl p-5">
            <h2 className="text-base font-bold mb-4">Edit Admin Credentials</h2>
            <form onSubmit={handleSaveCredentials} className="space-y-3">
              <div>
                <label className="block text-xs text-zinc-400 mb-1">Username</label>
                <input
                  type="text"
                  value={newUsername}
                  onChange={(e) => setNewUsername(e.target.value)}
                  required
                  className="w-full bg-zinc-900 border border-zinc-700 rounded-md px-3 py-2 text-sm focus:outline-none focus:border-white"
                />
              </div>
              <div>
                <label className="block text-xs text-zinc-400 mb-1">New Password</label>
                <input
                  type="password"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  required
                  className="w-full bg-zinc-900 border border-zinc-700 rounded-md px-3 py-2 text-sm focus:outline-none focus:border-white"
                />
              </div>
              <div>
                <label className="block text-xs text-zinc-400 mb-1">Confirm Password</label>
                <input
                  type="password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  required
                  className="w-full bg-zinc-900 border border-zinc-700 rounded-md px-3 py-2 text-sm focus:outline-none focus:border-white"
                />
              </div>
              {credsError && <p className="text-red-400 text-xs">{credsError}</p>}
              <div className="flex gap-2 justify-end pt-2">
                <button
                  type="button"
                  onClick={() => setShowCredsModal(false)}
                  className="px-4 py-2 text-xs rounded bg-zinc-900 border border-zinc-700 text-zinc-300"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingCreds}
                  className="px-4 py-2 text-xs rounded bg-white text-black font-bold hover:bg-zinc-200 disabled:opacity-50"
                >
                  {savingCreds ? "Saving..." : "Save Credentials"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
