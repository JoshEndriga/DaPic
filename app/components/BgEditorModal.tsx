"use client";

import React, { useEffect, useRef, useState } from "react";

interface BgEditorModalProps {
  originalUrl: string;
  cutoutUrl: string;
  originalName: string;
  onClose: () => void;
  onApply: (editedFile: File, previewUrl: string, wasModified: boolean) => void;
}

export default function BgEditorModal({
  originalUrl,
  cutoutUrl,
  originalName,
  onClose,
  onApply,
}: BgEditorModalProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const origCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const historyRef = useRef<ImageData[]>([]);

  const [tool, setTool] = useState<"wand" | "erase" | "restore" | "pan">("wand");
  const [brushSize, setBrushSize] = useState(28);
  const [tolerance, setTolerance] = useState(32);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [showOriginalHold, setShowOriginalHold] = useState(false);
  const [ready, setReady] = useState(false);

  // Built-in Auto Remove BG state
  const [isRemovingBg, setIsRemovingBg] = useState(false);
  const [bgProgress, setBgProgress] = useState("");
  const [editorError, setEditorError] = useState("");
  const [modified, setModified] = useState(cutoutUrl !== originalUrl);

  const isDrawingRef = useRef(false);
  const lastPtRef = useRef<{ x: number; y: number } | null>(null);
  const panStartRef = useRef<{ x: number; y: number; px: number; py: number } | null>(null);

  useEffect(() => {
    let cancelled = false;
    const origImg = new Image();
    const cutImg = new Image();
    origImg.crossOrigin = "anonymous";
    cutImg.crossOrigin = "anonymous";

    let loadedCount = 0;
    const onBothLoaded = () => {
      if (cancelled) return;
      loadedCount++;
      if (loadedCount < 2) return;

      const w = cutImg.naturalWidth || origImg.naturalWidth;
      const h = cutImg.naturalHeight || origImg.naturalHeight;

      const canvas = canvasRef.current;
      if (!canvas) return;
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.clearRect(0, 0, w, h);
      ctx.drawImage(cutImg, 0, 0, w, h);

      const oCanvas = document.createElement("canvas");
      oCanvas.width = w;
      oCanvas.height = h;
      const oCtx = oCanvas.getContext("2d");
      if (oCtx) {
        oCtx.drawImage(origImg, 0, 0, w, h);
      }
      origCanvasRef.current = oCanvas;
      historyRef.current = [ctx.getImageData(0, 0, w, h)];
      setReady(true);
    };

    origImg.onload = onBothLoaded;
    cutImg.onload = onBothLoaded;
    origImg.src = originalUrl;
    cutImg.src = cutoutUrl;

    return () => {
      cancelled = true;
    };
  }, [originalUrl, cutoutUrl]);

  const handleAutoRemoveBg = async () => {
    if (!ready || isRemovingBg) return;
    const oCanvas = origCanvasRef.current;
    const canvas = canvasRef.current;
    if (!oCanvas || !canvas) return;

    setIsRemovingBg(true);
    setEditorError("");
    setBgProgress("Loading AI...");
    try {
      const origBlob = await new Promise<Blob | null>((resolve) =>
        oCanvas.toBlob((b) => resolve(b), "image/png")
      );
      if (!origBlob) throw new Error("Could not read image");

      const { removeBackground } = await import("@imgly/background-removal");
      const resultBlob = await removeBackground(origBlob, {
        progress: (key: string, current: number, total: number) => {
          if (total > 0) {
            const pct = Math.min(100, Math.round((current / total) * 100));
            setBgProgress(key.includes("fetch") ? `Model ${pct}%` : `Removing ${pct}%`);
          }
        },
      });

      const resultUrl = URL.createObjectURL(resultBlob);
      const img = new Image();
      await new Promise<void>((resolve, reject) => {
        img.onload = () => resolve();
        img.onerror = () => reject(new Error("Failed loading cutout"));
        img.src = resultUrl;
      });

      const ctx = canvas.getContext("2d");
      if (ctx) {
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        historyRef.current = [
          ...historyRef.current.slice(-14),
          ctx.getImageData(0, 0, canvas.width, canvas.height),
        ];
        setModified(true);
      }
      URL.revokeObjectURL(resultUrl);
    } catch (err) {
      console.error("[DaPic] Auto Remove BG error:", err);
      setEditorError(err instanceof Error ? err.message : "Auto Remove BG failed.");
    } finally {
      setIsRemovingBg(false);
      setBgProgress("");
    }
  };

  const handleResetOriginal = () => {
    const canvas = canvasRef.current;
    const oCanvas = origCanvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !oCanvas || !ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(oCanvas, 0, 0, canvas.width, canvas.height);
    historyRef.current = [
      ...historyRef.current.slice(-14),
      ctx.getImageData(0, 0, canvas.width, canvas.height),
    ];
    setModified(false);
  };

  const getCanvasPoint = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    const scaleX = canvas.width / rect.width;
    const scaleY = canvas.height / rect.height;
    return {
      x: (e.clientX - rect.left) * scaleX,
      y: (e.clientY - rect.top) * scaleY,
    };
  };

  const runMagicWandErase = (pt: { x: number; y: number }) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const w = canvas.width;
    const h = canvas.height;
    const sx = Math.max(0, Math.min(w - 1, Math.floor(pt.x)));
    const sy = Math.max(0, Math.min(h - 1, Math.floor(pt.y)));

    const imgData = ctx.getImageData(0, 0, w, h);
    const data = imgData.data;
    const startIdx = (sy * w + sx) * 4;
    const sa = data[startIdx + 3];
    if (sa === 0) return;

    const sr = data[startIdx];
    const sg = data[startIdx + 1];
    const sb = data[startIdx + 2];
    const maxDiff = tolerance * 3;

    const visited = new Uint8Array(w * h);
    const queue = new Int32Array(w * h);
    let head = 0;
    let tail = 0;

    const startPixel = sy * w + sx;
    visited[startPixel] = 1;
    queue[tail++] = startPixel;

    while (head < tail) {
      const p = queue[head++];
      const idx = p * 4;
      data[idx + 3] = 0;

      const x = p % w;
      const y = (p - x) / w;

      const tryNeighbor = (nx: number, ny: number) => {
        const np = ny * w + nx;
        if (visited[np]) return;
        const nIdx = np * 4;
        if (data[nIdx + 3] === 0) return;
        const diff =
          Math.abs(data[nIdx] - sr) +
          Math.abs(data[nIdx + 1] - sg) +
          Math.abs(data[nIdx + 2] - sb);
        if (diff <= maxDiff) {
          visited[np] = 1;
          queue[tail++] = np;
        }
      };

      if (x > 0) tryNeighbor(x - 1, y);
      if (x < w - 1) tryNeighbor(x + 1, y);
      if (y > 0) tryNeighbor(x, y - 1);
      if (y < h - 1) tryNeighbor(x, y + 1);
    }

    ctx.putImageData(imgData, 0, 0);
    historyRef.current = [...historyRef.current.slice(-14), ctx.getImageData(0, 0, w, h)];
    setModified(true);
  };

  const paintStroke = (from: { x: number; y: number }, to: { x: number; y: number }) => {
    const canvas = canvasRef.current;
    const oCanvas = origCanvasRef.current;
    if (!canvas || !oCanvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const rect = canvas.getBoundingClientRect();
    const radius = (brushSize * (canvas.width / Math.max(1, rect.width))) / 2;

    const dist = Math.hypot(to.x - from.x, to.y - from.y);
    const steps = Math.max(1, Math.ceil(dist / Math.max(2, radius * 0.35)));

    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const cx = from.x + (to.x - from.x) * t;
      const cy = from.y + (to.y - from.y) * t;

      ctx.save();
      ctx.beginPath();
      ctx.arc(cx, cy, radius, 0, Math.PI * 2);
      ctx.clip();

      if (tool === "erase") {
        ctx.globalCompositeOperation = "destination-out";
        ctx.fillStyle = "rgba(0,0,0,1)";
        ctx.fillRect(cx - radius - 1, cy - radius - 1, radius * 2 + 2, radius * 2 + 2);
      } else if (tool === "restore") {
        ctx.globalCompositeOperation = "source-over";
        ctx.drawImage(
          oCanvas,
          cx - radius,
          cy - radius,
          radius * 2,
          radius * 2,
          cx - radius,
          cy - radius,
          radius * 2,
          radius * 2
        );
      }
      ctx.restore();
    }
    setModified(true);
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!ready || isRemovingBg) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    if (tool === "pan") {
      panStartRef.current = { x: e.clientX, y: e.clientY, px: pan.x, py: pan.y };
      return;
    }
    const pt = getCanvasPoint(e);
    if (tool === "wand") {
      runMagicWandErase(pt);
      return;
    }
    isDrawingRef.current = true;
    lastPtRef.current = pt;
    paintStroke(pt, pt);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!ready || isRemovingBg) return;
    if (tool === "pan" && panStartRef.current) {
      setPan({
        x: panStartRef.current.px + (e.clientX - panStartRef.current.x),
        y: panStartRef.current.py + (e.clientY - panStartRef.current.y),
      });
      return;
    }
    if (!isDrawingRef.current || !lastPtRef.current) return;
    const pt = getCanvasPoint(e);
    paintStroke(lastPtRef.current, pt);
    lastPtRef.current = pt;
  };

  const handlePointerUp = () => {
    panStartRef.current = null;
    if (!isDrawingRef.current) return;
    isDrawingRef.current = false;
    lastPtRef.current = null;
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (canvas && ctx) {
      historyRef.current = [...historyRef.current.slice(-14), ctx.getImageData(0, 0, canvas.width, canvas.height)];
    }
  };

  const handleUndo = () => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx || historyRef.current.length <= 1) return;
    historyRef.current.pop();
    const prev = historyRef.current[historyRef.current.length - 1];
    ctx.putImageData(prev, 0, 0);
  };

  const handleDone = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    canvas.toBlob((blob) => {
      if (!blob) return;
      const base = originalName.replace(/\.[^.]+$/, "");
      const file = new File([blob], `${base}${modified ? "_nobg" : ""}.png`, { type: "image/png" });
      onApply(file, URL.createObjectURL(blob), modified);
    }, "image/png");
  };

  return (
    <div className="fixed inset-0 z-[200] bg-black/95 flex flex-col">
      {/* Top Bar */}
      <div className="px-4 py-3 border-b border-zinc-800 flex items-center justify-between gap-2 bg-zinc-950">
        <button
          onClick={onClose}
          disabled={isRemovingBg}
          className="text-xs px-3 py-1.5 rounded bg-zinc-900 border border-zinc-700 text-zinc-300 disabled:opacity-40"
        >
          Cancel
        </button>
        <span className="text-xs font-bold tracking-widest uppercase text-zinc-300">
          Edit / Remove BG
        </span>
        <button
          onClick={handleDone}
          disabled={!ready || isRemovingBg}
          className="text-xs px-4 py-1.5 rounded bg-white text-black font-bold hover:bg-zinc-200 disabled:opacity-40"
        >
          Done
        </button>
      </div>

      {/* Canvas Viewport with Checkerboard */}
      <div
        className="flex-grow relative overflow-hidden flex items-center justify-center touch-none select-none"
        style={{
          backgroundImage:
            "linear-gradient(45deg, #1a1a22 25%, transparent 25%), linear-gradient(-45deg, #1a1a22 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #1a1a22 75%), linear-gradient(-45deg, transparent 75%, #1a1a22 75%)",
          backgroundSize: "20px 20px",
          backgroundPosition: "0 0, 0 10px, 10px -10px, -10px 0px",
          backgroundColor: "#101016",
        }}
      >
        <div
          style={{
            transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
            transformOrigin: "center center",
          }}
          className="relative max-w-[92vw] max-h-[62vh] flex items-center justify-center"
        >
          <img
            src={originalUrl}
            alt="Original guide"
            className="pointer-events-none select-none max-w-[92vw] max-h-[62vh] object-contain"
            style={{
              opacity: showOriginalHold ? 1 : tool === "restore" ? 0.28 : 0,
            }}
          />
          <canvas
            ref={canvasRef}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
            className={`absolute inset-0 w-full h-full object-contain ${
              tool === "pan" ? "cursor-grab" : "cursor-crosshair"
            }`}
            style={{ opacity: showOriginalHold ? 0 : 1 }}
          />
        </div>

        {isRemovingBg && (
          <div className="absolute inset-0 bg-black/70 flex flex-col items-center justify-center gap-2">
            <div className="w-8 h-8 border-2 border-white/30 border-t-white rounded-full animate-spin" />
            <span className="text-xs font-bold tracking-wider uppercase text-white">
              {bgProgress || "Removing Background..."}
            </span>
          </div>
        )}
      </div>

      {/* Bottom Studio Toolbar */}
      <div className="p-4 border-t border-zinc-800 bg-zinc-950 space-y-3">
        {editorError && <p className="text-center text-red-400 text-xs">{editorError}</p>}

        {/* Primary Action Row: Auto Remove BG + Reset Original */}
        <div className="flex flex-wrap items-center justify-center gap-2">
          <button
            onClick={handleAutoRemoveBg}
            disabled={!ready || isRemovingBg}
            className="px-4 py-2 rounded-md text-xs font-bold bg-white text-black hover:bg-zinc-200 disabled:opacity-40"
          >
            {isRemovingBg ? bgProgress || "Removing..." : "Auto Remove BG (AI)"}
          </button>
          <button
            onClick={handleUndo}
            disabled={isRemovingBg}
            className="px-3 py-2 rounded-md text-xs font-bold bg-zinc-900 border border-zinc-700 text-zinc-300 hover:border-white disabled:opacity-40"
          >
            Undo
          </button>
          <button
            onClick={handleResetOriginal}
            disabled={isRemovingBg}
            className="px-3 py-2 rounded-md text-xs font-bold bg-zinc-900 border border-zinc-700 text-zinc-300 hover:border-white disabled:opacity-40"
          >
            Reset
          </button>
          <button
            onPointerDown={() => setShowOriginalHold(true)}
            onPointerUp={() => setShowOriginalHold(false)}
            onPointerLeave={() => setShowOriginalHold(false)}
            className="px-3 py-2 rounded-md text-xs font-bold bg-zinc-900 border border-zinc-700 text-zinc-300"
          >
            Hold Original
          </button>
        </div>

        {/* Manual Tools Row */}
        <div className="flex flex-wrap items-center justify-center gap-2">
          <button
            onClick={() => setTool("wand")}
            className={`px-3.5 py-2 rounded-md text-xs font-bold border ${
              tool === "wand"
                ? "bg-purple-600 border-purple-400 text-white"
                : "bg-zinc-900 border-zinc-700 text-zinc-300"
            }`}
          >
            Magic Wand
          </button>
          <button
            onClick={() => setTool("erase")}
            className={`px-3.5 py-2 rounded-md text-xs font-bold border ${
              tool === "erase"
                ? "bg-red-600 border-red-400 text-white"
                : "bg-zinc-900 border-zinc-700 text-zinc-300"
            }`}
          >
            Erase
          </button>
          <button
            onClick={() => setTool("restore")}
            className={`px-3.5 py-2 rounded-md text-xs font-bold border ${
              tool === "restore"
                ? "bg-green-600 border-green-400 text-white"
                : "bg-zinc-900 border-zinc-700 text-zinc-300"
            }`}
          >
            Restore
          </button>
          <button
            onClick={() => setTool("pan")}
            className={`px-3.5 py-2 rounded-md text-xs font-bold border ${
              tool === "pan"
                ? "bg-sky-600 border-sky-400 text-white"
                : "bg-zinc-900 border-zinc-700 text-zinc-300"
            }`}
          >
            Pan
          </button>
        </div>

        <div className="max-w-md mx-auto grid grid-cols-2 gap-4 text-xs text-zinc-400">
          {tool === "wand" ? (
            <label className="flex items-center gap-2">
              <span>Tolerance {tolerance}</span>
              <input
                type="range"
                min={5}
                max={100}
                value={tolerance}
                onChange={(e) => setTolerance(Number(e.target.value))}
                className="flex-1 accent-purple-500"
              />
            </label>
          ) : (
            <label className="flex items-center gap-2">
              <span>Brush {brushSize}</span>
              <input
                type="range"
                min={8}
                max={80}
                value={brushSize}
                onChange={(e) => setBrushSize(Number(e.target.value))}
                className="flex-1 accent-white"
              />
            </label>
          )}
          <label className="flex items-center gap-2">
            <span>Zoom {zoom.toFixed(1)}×</span>
            <input
              type="range"
              min={1}
              max={4}
              step={0.2}
              value={zoom}
              onChange={(e) => {
                const z = Number(e.target.value);
                setZoom(z);
                if (z === 1) setPan({ x: 0, y: 0 });
              }}
              className="flex-1 accent-white"
            />
          </label>
        </div>
      </div>
    </div>
  );
}
