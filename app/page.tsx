"use client";

import React, { useState, useRef, useEffect } from "react";
import { upload } from "@vercel/blob/client";
import BgEditorModal from "./components/BgEditorModal";

const MAX_ORIGINAL_BYTES = 30 * 1024 * 1024; // 30 MB
const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

async function compressOnlyIfOverLimit(file: File): Promise<File> {
  if (file.size <= MAX_ORIGINAL_BYTES) return file;

  const bitmap = await createImageBitmap(file);
  const canvas = document.createElement("canvas");
  let { width, height } = bitmap;
  const maxDim = 4096;
  if (width > maxDim || height > maxDim) {
    const scale = Math.min(maxDim / width, maxDim / height);
    width = Math.round(width * scale);
    height = Math.round(height * scale);
  }
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return file;
  ctx.drawImage(bitmap, 0, 0, width, height);

  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob((b) => resolve(b), "image/jpeg", 0.9)
  );
  if (!blob) return file;
  const safeName = file.name.replace(/\.[^.]+$/, "") + ".jpg";
  return new File([blob], safeName, { type: "image/jpeg" });
}

export default function DaPicHome() {
  const [activeTab, setActiveTab] = useState<"view" | "upload">("view");

  // View Tab State
  const [searchCode, setSearchCode] = useState("");
  const [viewResult, setViewResult] = useState<string | null>(null);
  const [viewLocalOrigUrl, setViewLocalOrigUrl] = useState<string | null>(null);
  const [viewEditedUrl, setViewEditedUrl] = useState<string | null>(null);
  const [viewBgRemoved, setViewBgRemoved] = useState(false);
  const [isRemovingViewBg, setIsRemovingViewBg] = useState(false);
  const [viewBgProgress, setViewBgProgress] = useState("");
  const [showViewBgEditor, setShowViewBgEditor] = useState(false);
  const [viewMessage, setViewMessage] = useState("");
  const [isSearching, setIsSearching] = useState(false);
  const [isDownloadingView, setIsDownloadingView] = useState(false);

  // Upload Tab State
  const [originalFile, setOriginalFile] = useState<File | null>(null);
  const [originalPreviewUrl, setOriginalPreviewUrl] = useState<string | null>(null);
  const [uploadImage, setUploadImage] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [bgRemoved, setBgRemoved] = useState(false);
  const [isRemovingBg, setIsRemovingBg] = useState(false);
  const [bgProgress, setBgProgress] = useState("");
  const [showBgEditor, setShowBgEditor] = useState(false);

  const [uploadMessage, setUploadMessage] = useState("");
  const [generatedCode, setGeneratedCode] = useState<string | null>(null);
  const [isSuccess, setIsSuccess] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [isCopied, setIsCopied] = useState(false);
  const [countdown, setCountdown] = useState(5);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // --- Reset Upload State Helper ---
  const resetUploadState = () => {
    setOriginalFile(null);
    setOriginalPreviewUrl(null);
    setUploadImage(null);
    setPreviewUrl(null);
    setBgRemoved(false);
    setIsRemovingBg(false);
    setBgProgress("");
    setShowBgEditor(false);
    setGeneratedCode(null);
    setUploadMessage("");
    setIsSuccess(false);
    setIsCopied(false);
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
  };

  // --- History State ---
  const [showHistory, setShowHistory] = useState(false);
  const [historyItems, setHistoryItems] = useState<{ code: string; timestamp: number }[]>([]);

  // --- Dynamic Countdown Hook ---
  useEffect(() => {
    if (isSuccess && countdown > 0) {
      const timer = setTimeout(() => setCountdown(countdown - 1), 1000);
      return () => clearTimeout(timer);
    } else if (isSuccess && countdown === 0) {
      resetUploadState();
    }
  }, [isSuccess, countdown]);

  // --- Reset Upload State on Tab Change ---
  useEffect(() => {
    if (activeTab === "view") {
      resetUploadState();
    }
  }, [activeTab]);

  // --- Load/Cleanup History (7 days) ---
  const loadAndCleanupHistory = () => {
    const saved = JSON.parse(localStorage.getItem("daPicHistory") || "[]");
    const now = Date.now();
    const freshHistory = saved.filter((item: { timestamp: number }) => now - item.timestamp < SEVEN_DAYS_MS);
    setHistoryItems(freshHistory);
    localStorage.setItem("daPicHistory", JSON.stringify(freshHistory));
  };

  // --- Handlers for View Tab ---
  const handleSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (searchCode.length !== 6) {
      setViewMessage("Please enter a 6-digit code.");
      return;
    }

    setIsSearching(true);
    setViewMessage("");
    setViewResult(null);
    setViewLocalOrigUrl(null);
    setViewEditedUrl(null);
    setViewBgRemoved(false);
    setViewBgProgress("");
    setShowViewBgEditor(false);

    try {
      const response = await fetch(`/api/get-pic?code=${searchCode}`);
      const data = await response.json();

      if (response.ok) {
        setViewResult(data.url);
      } else {
        console.error("[DaPic] Search failed:", response.status, data);
        setViewMessage(data.error || "No photo found.");
      }
    } catch (err) {
      console.error("[DaPic] Search network error:", err);
      setViewMessage("Error connecting to server.");
    } finally {
      setIsSearching(false);
    }
  };

  const ensureViewLocalBlob = async (): Promise<{ blob: Blob; objUrl: string } | null> => {
    if (!viewResult) return null;
    try {
      const res = await fetch(viewResult);
      const blob = await res.blob();
      const objUrl = viewLocalOrigUrl || URL.createObjectURL(blob);
      if (!viewLocalOrigUrl) setViewLocalOrigUrl(objUrl);
      return { blob, objUrl };
    } catch (err) {
      console.error("[DaPic] Failed fetching view image for editing:", err);
      setViewMessage("Could not load image for editing.");
      return null;
    }
  };

  const handleRemoveViewBg = async () => {
    if (!viewResult || isRemovingViewBg) return;
    setIsRemovingViewBg(true);
    setViewMessage("");
    setViewBgProgress("Loading AI model...");
    try {
      const local = await ensureViewLocalBlob();
      if (!local) return;
      const { removeBackground } = await import("@imgly/background-removal");
      const resultBlob = await removeBackground(local.blob, {
        progress: (key: string, current: number, total: number) => {
          if (total > 0) {
            const pct = Math.min(100, Math.round((current / total) * 100));
            setViewBgProgress(key.includes("fetch") ? `Loading model ${pct}%` : `Removing BG ${pct}%`);
          }
        },
      });
      setViewEditedUrl(URL.createObjectURL(resultBlob));
      setViewBgRemoved(true);
    } catch (err) {
      console.error("[DaPic] View Remove BG error:", err);
      setViewMessage(err instanceof Error ? err.message : "Remove BG failed.");
    } finally {
      setIsRemovingViewBg(false);
      setViewBgProgress("");
    }
  };

  const handleOpenViewEditor = async () => {
    const local = await ensureViewLocalBlob();
    if (!local) return;
    setShowViewBgEditor(true);
  };

  const handleRevertViewOriginal = () => {
    setViewEditedUrl(null);
    setViewBgRemoved(false);
  };

  const handleDownloadViewedImage = async () => {
    const activeUrl = viewEditedUrl || viewResult;
    if (!activeUrl) return;
    setIsDownloadingView(true);
    try {
      const res = await fetch(activeUrl);
      const blob = await res.blob();
      const ext = viewBgRemoved || blob.type.includes("png")
        ? "png"
        : blob.type.includes("webp")
        ? "webp"
        : "jpg";
      const objUrl = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = objUrl;
      a.download = `DaPic_${searchCode || "image"}${viewBgRemoved ? "_nobg" : ""}.${ext}`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(objUrl);
    } catch (err) {
      console.error("[DaPic] Download viewed image error:", err);
      window.open(activeUrl, "_blank", "noopener,noreferrer");
    } finally {
      setIsDownloadingView(false);
    }
  };

  const handlePaste = async () => {
    try {
      const text = await navigator.clipboard.readText();
      const digitsOnly = text.replace(/\D/g, "").slice(0, 6);
      if (digitsOnly) setSearchCode(digitsOnly);
    } catch (err) {
      console.error("[DaPic] Clipboard error:", err);
      setViewMessage("Clipboard access denied.");
    }
  };

  // --- Handlers for Upload Tab ---
  const handleImageChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      const url = URL.createObjectURL(file);
      setOriginalFile(file);
      setOriginalPreviewUrl(url);
      setUploadImage(file);
      setPreviewUrl(url);
      setBgRemoved(false);
      setBgProgress("");
      setUploadMessage("");
      const newCode = Math.floor(100000 + Math.random() * 900000).toString();
      setGeneratedCode(newCode);
      setIsSuccess(false);
      setIsCopied(false);
    }
  };

  const handleRemoveBg = async () => {
    if (!originalFile || isRemovingBg) return;
    setIsRemovingBg(true);
    setUploadMessage("");
    setBgProgress("Loading AI model...");
    try {
      const { removeBackground } = await import("@imgly/background-removal");
      const resultBlob = await removeBackground(originalFile, {
        progress: (key: string, current: number, total: number) => {
          if (total > 0) {
            const pct = Math.min(100, Math.round((current / total) * 100));
            setBgProgress(key.includes("fetch") ? `Loading model ${pct}%` : `Removing BG ${pct}%`);
          }
        },
      });
      const base = originalFile.name.replace(/\.[^.]+$/, "");
      const cutFile = new File([resultBlob], `${base}_nobg.png`, { type: "image/png" });
      setUploadImage(cutFile);
      setPreviewUrl(URL.createObjectURL(resultBlob));
      setBgRemoved(true);
    } catch (err) {
      console.error("[DaPic] Remove BG error:", err);
      setUploadMessage(err instanceof Error ? err.message : "Remove BG failed.");
    } finally {
      setIsRemovingBg(false);
      setBgProgress("");
    }
  };

  const handleRevertOriginal = () => {
    if (!originalFile || !originalPreviewUrl) return;
    setUploadImage(originalFile);
    setPreviewUrl(originalPreviewUrl);
    setBgRemoved(false);
  };

  const handleDownloadLocal = () => {
    if (!uploadImage || !previewUrl) return;
    const a = document.createElement("a");
    a.href = previewUrl;
    a.download = uploadImage.name;
    document.body.appendChild(a);
    a.click();
    a.remove();
  };

  const handleUpload = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!uploadImage || !generatedCode) return;

    setIsUploading(true);
    setUploadMessage("");

    try {
      // Keep 100% original image unless it exceeds 30 MB
      const fileToUpload = await compressOnlyIfOverLimit(uploadImage);
      const safeName = fileToUpload.name.replace(/[^a-zA-Z0-9._-]/g, "_");

      const blob = await upload(safeName, fileToUpload, {
        access: "public",
        handleUploadUrl: "/api/upload",
        multipart: fileToUpload.size > 5 * 1024 * 1024,
      });

      const saveRes = await fetch("/api/save-pic", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: generatedCode, url: blob.url }),
      });

      if (saveRes.ok) {
        const newEntry = { code: generatedCode, timestamp: Date.now() };
        const existing = JSON.parse(localStorage.getItem("daPicHistory") || "[]");
        localStorage.setItem("daPicHistory", JSON.stringify([newEntry, ...existing].slice(0, 10)));

        setIsSuccess(true);
        setCountdown(5);
      } else {
        const errData = await saveRes.json().catch(() => ({}));
        console.error("[DaPic] Save pic failed:", saveRes.status, errData);
        setUploadMessage(errData.error || `Save failed (${saveRes.status})`);
      }
    } catch (err) {
      console.error("[DaPic] Upload error:", err);
      setUploadMessage(err instanceof Error ? err.message : "Upload failed. Try again.");
    } finally {
      setIsUploading(false);
    }
  };

  const handleCopyCode = () => {
    if (generatedCode) {
      navigator.clipboard.writeText(generatedCode);
      setIsCopied(true);
      setTimeout(() => setIsCopied(false), 2000);
    }
  };

  return (
    <div className="relative min-h-screen bg-black text-white font-sans flex flex-col items-center selection:bg-white selection:text-black">
      <header className="sticky top-0 z-[100] w-full py-2 px-6 flex justify-between items-center border-b border-zinc-800 bg-black/80 backdrop-blur-lg">
        <div className="w-10"></div>

        <img
          src="/logo.png"
          alt="Da-Pic Logo"
          className="h-14 w-auto object-contain"
          onError={(e) => {
            e.currentTarget.style.display = "none";
          }}
        />

        {/* History Section */}
        <div className="relative">
          <button
            onClick={() => {
              loadAndCleanupHistory();
              setShowHistory(!showHistory);
            }}
            className="p-2 text-zinc-500 hover:text-white transition-colors"
          >
            <svg
              xmlns="http://www.w3.org/2000/svg"
              width="20"
              height="20"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
              <path d="M3 3v5h5" />
              <path d="M12 7v5l4 2" />
            </svg>
          </button>

          {showHistory && (
            <div className="absolute right-0 mt-4 w-64 bg-zinc-900/90 backdrop-blur-xl border border-zinc-800 rounded-lg shadow-2xl z-[110] p-4 animate-in fade-in slide-in-from-top-2">
              <div className="flex justify-between items-center mb-4 border-b border-zinc-800 pb-2">
                <span className="text-[10px] font-bold tracking-widest text-zinc-500 uppercase">Your History</span>
                <button onClick={() => setShowHistory(false)} className="text-zinc-500 hover:text-white text-xs">
                  ✕
                </button>
              </div>
              <div className="space-y-2 max-h-60 overflow-y-auto pr-1 custom-scrollbar">
                {historyItems.length > 0 ? (
                  historyItems.map((item, idx) => (
                    <div
                      key={idx}
                      className="flex justify-between items-center bg-black/40 p-2 rounded border border-zinc-800 hover:border-zinc-600 cursor-pointer transition-all"
                      onClick={() => {
                        setSearchCode(item.code);
                        setShowHistory(false);
                        setActiveTab("view");
                      }}
                    >
                      <span className="font-mono font-bold text-lg tracking-wider">{item.code}</span>
                      <span className="text-[9px] text-zinc-600 uppercase">
                        {new Date(item.timestamp).toLocaleDateString([], { month: "short", day: "numeric" })}
                      </span>
                    </div>
                  ))
                ) : (
                  <p className="text-[10px] text-zinc-600 italic text-center py-4">No recent uploads found.</p>
                )}
              </div>
            </div>
          )}
        </div>
      </header>

      <main className="flex-grow flex flex-col items-center w-full max-w-md px-6 pt-8 pb-4">
        <div className="flex w-full mb-6 border-b border-zinc-800">
          <button
            onClick={() => {
              setActiveTab("view");
              setViewResult(null);
              setSearchCode("");
            }}
            className={`flex-1 py-3 text-center text-sm font-semibold tracking-wider transition-colors ${
              activeTab === "view" ? "border-b-2 border-white text-white" : "text-zinc-500 hover:text-zinc-300"
            }`}
          >
            VIEW
          </button>
          <button
            onClick={() => {
              setActiveTab("upload");
              if (isSuccess) {
                resetUploadState();
              }
            }}
            className={`flex-1 py-3 text-center text-sm font-semibold tracking-wider transition-colors ${
              activeTab === "upload" ? "border-b-2 border-white text-white" : "text-zinc-500 hover:text-zinc-300"
            }`}
          >
            UPLOAD
          </button>
        </div>

        {activeTab === "view" && (
          <div className="w-full flex flex-col items-center animate-in fade-in duration-300">
            <form onSubmit={handleSearch} className="w-full flex flex-col items-center gap-4">
              <div className="relative w-full">
                <input
                  type="text"
                  maxLength={6}
                  placeholder="Enter 6-digit code"
                  value={searchCode}
                  onChange={(e) => setSearchCode(e.target.value.replace(/\D/g, ""))}
                  className="w-full bg-zinc-900 border border-zinc-700 text-center text-2xl tracking-[0.5em] py-4 rounded-md focus:outline-none focus:border-white placeholder:tracking-normal placeholder:text-base"
                />
                <button
                  type="button"
                  onClick={handlePaste}
                  className="absolute right-3 top-1/2 -translate-y-1/2 p-2 text-zinc-500 hover:text-white"
                >
                  <svg
                    xmlns="http://www.w3.org/2000/svg"
                    width="20"
                    height="20"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <rect width="8" height="4" x="8" y="2" rx="1" ry="1" />
                    <path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2" />
                  </svg>
                </button>
              </div>
              <button
                type="submit"
                disabled={isSearching}
                className="w-full bg-white text-black font-bold py-3 rounded-md hover:bg-zinc-200 disabled:opacity-50"
              >
                {isSearching ? "SEARCHING..." : "ENTER"}
              </button>
            </form>
            <div className="mt-6 w-full flex flex-col items-center gap-3">
              {viewMessage && <p className="text-zinc-400 text-sm">{viewMessage}</p>}
              {viewResult && (
                <>
                  <div
                    className="w-full border border-zinc-800 p-2 rounded-md bg-zinc-950 flex flex-col items-center animate-in zoom-in-95"
                    style={
                      viewBgRemoved
                        ? {
                            backgroundImage:
                              "linear-gradient(45deg, #1b1b24 25%, transparent 25%), linear-gradient(-45deg, #1b1b24 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #1b1b24 75%), linear-gradient(-45deg, transparent 75%, #1b1b24 75%)",
                            backgroundSize: "18px 18px",
                            backgroundPosition: "0 0, 0 9px, 9px -9px, -9px 0px",
                          }
                        : undefined
                    }
                  >
                    <a
                      href={viewEditedUrl || viewResult}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="w-full"
                    >
                      <img
                        src={viewEditedUrl || viewResult}
                        alt="Result"
                        className="w-full h-auto max-h-[500px] object-contain rounded"
                      />
                    </a>
                  </div>

                  {/* View Tab Remove BG + Magic Wand Tools */}
                  <div className="w-full flex flex-wrap gap-2">
                    {!viewBgRemoved ? (
                      <>
                        <button
                          type="button"
                          onClick={handleRemoveViewBg}
                          disabled={isRemovingViewBg}
                          className="flex-1 py-2 px-3 rounded-md bg-zinc-900 border border-zinc-700 hover:border-white text-xs font-bold tracking-wider uppercase disabled:opacity-50"
                        >
                          {isRemovingViewBg ? viewBgProgress || "REMOVING BG..." : "AUTO REMOVE BG"}
                        </button>
                        <button
                          type="button"
                          onClick={handleOpenViewEditor}
                          disabled={isRemovingViewBg}
                          className="py-2 px-3 rounded-md bg-zinc-900 border border-purple-500/60 text-purple-300 hover:border-purple-400 text-xs font-bold tracking-wider uppercase disabled:opacity-50"
                        >
                          EDIT / WAND
                        </button>
                      </>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={handleOpenViewEditor}
                          className="flex-1 py-2 px-3 rounded-md bg-zinc-900 border border-purple-500/60 text-purple-300 hover:border-purple-400 text-xs font-bold tracking-wider uppercase"
                        >
                          TOUCH UP / WAND
                        </button>
                        <button
                          type="button"
                          onClick={handleRevertViewOriginal}
                          className="py-2 px-3 rounded-md bg-zinc-900 border border-zinc-700 hover:border-white text-xs text-zinc-300 font-bold uppercase"
                        >
                          REVERT
                        </button>
                      </>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={handleDownloadViewedImage}
                    disabled={isDownloadingView || isRemovingViewBg}
                    className="w-full py-2.5 rounded-md border border-green-500/60 bg-zinc-900 hover:bg-green-500/10 text-green-400 text-xs font-bold tracking-wider uppercase transition-colors disabled:opacity-50"
                  >
                    {isDownloadingView
                      ? "DOWNLOADING..."
                      : viewBgRemoved
                      ? "DOWNLOAD PNG (NO BG)"
                      : "DOWNLOAD IMAGE"}
                  </button>
                </>
              )}
            </div>
          </div>
        )}

        {activeTab === "upload" && (
          <div className="w-full flex flex-col items-center animate-in fade-in duration-300">
            <form onSubmit={handleUpload} className="w-full flex flex-col items-center gap-4">
              <div
                className={`w-full relative border-2 border-dashed bg-zinc-900 rounded-md min-h-[200px] max-h-[400px] flex items-center justify-center transition-colors overflow-hidden ${
                  isSuccess ? "border-green-500" : "border-zinc-700 hover:border-white"
                }`}
                style={
                  bgRemoved
                    ? {
                        backgroundImage:
                          "linear-gradient(45deg, #1b1b24 25%, transparent 25%), linear-gradient(-45deg, #1b1b24 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #1b1b24 75%), linear-gradient(-45deg, transparent 75%, #1b1b24 75%)",
                        backgroundSize: "18px 18px",
                        backgroundPosition: "0 0, 0 9px, 9px -9px, -9px 0px",
                      }
                    : undefined
                }
              >
                <input
                  type="file"
                  accept="image/*"
                  onChange={handleImageChange}
                  ref={fileInputRef}
                  disabled={isSuccess || isUploading || isRemovingBg}
                  className="absolute inset-0 w-full h-full opacity-0 z-10 cursor-pointer disabled:cursor-default"
                />
                {previewUrl ? (
                  <img src={previewUrl} alt="Preview" className="w-full h-full max-h-[400px] object-contain" />
                ) : (
                  <span className="text-zinc-500 text-xs font-semibold uppercase tracking-widest">Select Image</span>
                )}
              </div>

              {/* Remove BG + Magic Wand / Touch-Up + Local Download Tools */}
              {uploadImage && !isSuccess && (
                <div className="w-full flex flex-wrap gap-2">
                  {!bgRemoved ? (
                    <>
                      <button
                        type="button"
                        onClick={handleRemoveBg}
                        disabled={isRemovingBg || isUploading}
                        className="flex-1 py-2 px-3 rounded-md bg-zinc-900 border border-zinc-700 hover:border-white text-xs font-bold tracking-wider uppercase disabled:opacity-50"
                      >
                        {isRemovingBg ? bgProgress || "REMOVING BG..." : "AUTO REMOVE BG"}
                      </button>
                      <button
                        type="button"
                        onClick={() => setShowBgEditor(true)}
                        disabled={isRemovingBg || isUploading}
                        className="py-2 px-3 rounded-md bg-zinc-900 border border-purple-500/60 text-purple-300 hover:border-purple-400 text-xs font-bold tracking-wider uppercase disabled:opacity-50"
                      >
                        EDIT / WAND
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={() => setShowBgEditor(true)}
                        disabled={isUploading}
                        className="flex-1 py-2 px-3 rounded-md bg-zinc-900 border border-purple-500/60 text-purple-300 hover:border-purple-400 text-xs font-bold tracking-wider uppercase"
                      >
                        TOUCH UP / WAND
                      </button>
                      <button
                        type="button"
                        onClick={handleRevertOriginal}
                        disabled={isUploading}
                        className="py-2 px-3 rounded-md bg-zinc-900 border border-zinc-700 hover:border-white text-xs text-zinc-300 font-bold uppercase"
                      >
                        REVERT
                      </button>
                      <button
                        type="button"
                        onClick={handleDownloadLocal}
                        disabled={isUploading}
                        className="py-2 px-3 rounded-md bg-zinc-900 border border-green-500/60 text-green-400 hover:bg-green-500/10 text-xs font-bold uppercase"
                      >
                        DOWNLOAD PNG
                      </button>
                    </>
                  )}
                </div>
              )}

              {generatedCode && (
                <div className="w-full flex flex-col items-center gap-2">
                  <div className="w-full relative flex items-center justify-center bg-zinc-900 border border-zinc-700 rounded-md py-3">
                    <div className="text-4xl tracking-[0.25em] font-bold">{generatedCode}</div>
                    <button
                      type="button"
                      onClick={handleCopyCode}
                      className="absolute right-4 p-2 text-zinc-500 hover:text-white"
                    >
                      {isCopied ? (
                        <svg
                          xmlns="http://www.w3.org/2000/svg"
                          width="24"
                          height="24"
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="#4ade80"
                          strokeWidth="2"
                        >
                          <polyline points="20 6 9 17 4 12" />
                        </svg>
                      ) : (
                        <svg
                          xmlns="http://www.w3.org/2000/svg"
                          width="24"
                          height="24"
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="2"
                        >
                          <rect width="14" height="14" x="8" y="8" rx="2" ry="2" />
                          <path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2" />
                        </svg>
                      )}
                    </button>
                  </div>
                </div>
              )}

              {!isSuccess ? (
                <button
                  type="submit"
                  disabled={!uploadImage || isUploading || isRemovingBg}
                  className={`w-full font-bold py-3 rounded-md transition-all ${
                    uploadImage && !isUploading && !isRemovingBg
                      ? "bg-white text-black active:scale-[0.98]"
                      : "bg-zinc-800 text-zinc-500"
                  }`}
                >
                  {isUploading ? "UPLOADING..." : "UPLOAD IMAGE"}
                </button>
              ) : (
                <p className="text-green-400 text-sm font-medium animate-pulse">Success! Resetting in {countdown}s...</p>
              )}
              {uploadMessage && <p className="text-red-400 text-xs">{uploadMessage}</p>}
            </form>
          </div>
        )}
      </main>

      <footer className="w-full pt-0 pb-1 flex justify-center border-t border-zinc-800 bg-black">
        <a
          href="https://tw1st-official.carrd.co/"
          target="_blank"
          rel="noopener noreferrer"
          className="inline-block transition-transform hover:scale-105 duration-200"
        >
          <img
            src="/devlogo.png"
            alt="Tw1sT Logo"
            className="h-32 w-auto object-contain"
            onError={(e) => {
              e.currentTarget.style.display = "none";
            }}
          />
        </a>
      </footer>

      {showBgEditor && originalPreviewUrl && previewUrl && originalFile && (
        <BgEditorModal
          originalUrl={originalPreviewUrl}
          cutoutUrl={previewUrl}
          originalName={originalFile.name}
          onClose={() => setShowBgEditor(false)}
          onApply={(editedFile, editedUrl) => {
            setUploadImage(editedFile);
            setPreviewUrl(editedUrl);
            setBgRemoved(true);
            setShowBgEditor(false);
          }}
        />
      )}

      {showViewBgEditor && viewLocalOrigUrl && (
        <BgEditorModal
          originalUrl={viewLocalOrigUrl}
          cutoutUrl={viewEditedUrl || viewLocalOrigUrl}
          originalName={`DaPic_${searchCode || "image"}.png`}
          onClose={() => setShowViewBgEditor(false)}
          onApply={(_editedFile, editedUrl) => {
            setViewEditedUrl(editedUrl);
            setViewBgRemoved(true);
            setShowViewBgEditor(false);
          }}
        />
      )}
    </div>
  );
}
