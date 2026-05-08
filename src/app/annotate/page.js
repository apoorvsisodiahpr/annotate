"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import labels from "../../lib/labels.json";

const DEFAULT_FPS = 30;
const EMPTY_FRAME_META = {
  duration: 0,
  width: 0,
  height: 0,
  totalFrames: 0,
};
const BOX_COLORS = {
  a1: "#22c55e",
  a2: "#f59e0b",
};

function formatTime(seconds) {
  if (!Number.isFinite(seconds)) return "0:00";
  const sec = Math.floor(seconds % 60)
    .toString()
    .padStart(2, "0");
  const min = Math.floor(seconds / 60);
  return `${min}:${sec}`;
}

function normalizeFrameValue(value, fallback = 0) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.max(0, Math.round(parsed));
}

function clampFrame(frame, totalFrames) {
  if (!totalFrames || totalFrames <= 0) {
    return Math.max(0, Math.round(frame || 0));
  }
  return Math.max(0, Math.min(totalFrames - 1, Math.round(frame || 0)));
}

function buildToken(values) {
  return `<${values.z1}→${values.z2} : ${values.a1}→${values.a2} : ${values.e}>`;
}

function truncateToken(token, max = 48) {
  if (!token || token.length <= max) return token;
  return `${token.slice(0, max)}...`;
}

function normalizeBox(box) {
  if (!box) return null;

  const x = Number(box.x);
  const y = Number(box.y);
  const width = Number(box.width);
  const height = Number(box.height);
  const frame = normalizeFrameValue(box.frame, 0);

  if (![x, y, width, height].every(Number.isFinite)) return null;
  if (width <= 0 || height <= 0) return null;

  return {
    x: Math.round(x),
    y: Math.round(y),
    width: Math.round(width),
    height: Math.round(height),
    frame,
  };
}

function formatBoxSummary(box) {
  if (!box) return "None";
  return `F${box.frame}: [${box.x}, ${box.y}, ${box.width}, ${box.height}]`;
}

function normalizeBoxReference(reference) {
  if (!reference) return null;

  const eventId = Number(reference.eventId ?? reference.event_id);
  const ioId = Number(reference.ioId ?? reference.IO_id);
  const sourceWidth = Number(reference.sourceWidth ?? reference.source_width);
  const sourceHeight = Number(reference.sourceHeight ?? reference.source_height);
  const videoName = String(reference.videoName ?? reference.video_name ?? "").trim();

  if (!videoName || !Number.isFinite(eventId) || !Number.isFinite(ioId)) {
    return null;
  }

  return {
    source: "iddx",
    videoName,
    eventId: Math.round(eventId),
    ioId: Math.round(ioId),
    category: String(reference.category ?? reference.IO_category ?? "unknown"),
    explanation: String(reference.explanation ?? reference.IO_explanation ?? ""),
    isMain: Boolean(reference.isMain ?? reference.is_main),
    isCausal: Boolean(reference.isCausal ?? reference.is_causal),
    sourceWidth: Number.isFinite(sourceWidth) && sourceWidth > 0 ? Math.round(sourceWidth) : 0,
    sourceHeight:
      Number.isFinite(sourceHeight) && sourceHeight > 0 ? Math.round(sourceHeight) : 0,
  };
}

function formatBoxBinding(box, boxRef) {
  if (boxRef) {
    return `Track IO ${boxRef.ioId} (${boxRef.category})`;
  }
  return formatBoxSummary(box);
}

function inferSourceDimensions(events) {
  let maxX = 0;
  let maxY = 0;

  for (const event of Array.isArray(events) ? events : []) {
    for (const track of Array.isArray(event?.IOs) ? event.IOs : []) {
      for (const item of Array.isArray(track?.IO_track_and_frameno)
        ? track.IO_track_and_frameno
        : []) {
        maxX = Math.max(maxX, Number(item?.[2]) || 0);
        maxY = Math.max(maxY, Number(item?.[3]) || 0);
      }
    }
  }

  return {
    width: Math.max(1, Math.round(maxX + 1)),
    height: Math.max(1, Math.round(maxY + 1)),
  };
}

function buildSuggestedBoxes(annotationData, videoName, currentFrame) {
  if (!Array.isArray(annotationData) || !videoName) return [];

  const matchingEvents = annotationData.filter(
    (event) =>
      event?.video_name === videoName &&
      normalizeFrameValue(event.start_frame, 0) <= currentFrame &&
      normalizeFrameValue(event.end_frame, currentFrame) >= currentFrame
  );
  const sourceDimensions = inferSourceDimensions(matchingEvents);

  return matchingEvents
    .flatMap((event) =>
      (Array.isArray(event.IOs) ? event.IOs : []).flatMap((track) => {
        const trackFrames = Array.isArray(track.IO_track_and_frameno)
          ? track.IO_track_and_frameno
              .map((item) => normalizeFrameValue(item?.[4], -1))
              .filter((frameNumber) => frameNumber >= 0)
          : [];
        const frameEntry = (Array.isArray(track.IO_track_and_frameno)
          ? track.IO_track_and_frameno
          : []
        ).find((item) => normalizeFrameValue(item?.[4], -1) === currentFrame);

        if (!frameEntry || frameEntry.length < 5) return [];

        const [x1, y1, x2, y2, frame] = frameEntry;
        const normalized = normalizeBox({
          x: Number(x1),
          y: Number(y1),
          width: Number(x2) - Number(x1),
          height: Number(y2) - Number(y1),
          frame,
        });

        if (!normalized) return [];

        return [
          {
            ...normalized,
            id: `event-${event.event_id}-io-${track.IO_id}-frame-${frame}`,
            source: "iddx",
            eventId: event.event_id,
            ioId: track.IO_id,
            category: track.IO_category || "unknown",
            explanation: track.IO_explanation || "",
            isMain: Boolean(track.is_main),
            isCausal: Boolean(track.is_causal),
            startFrame:
              trackFrames.length > 0
                ? Math.min(...trackFrames)
                : normalizeFrameValue(event.start_frame, currentFrame),
            endFrame:
              trackFrames.length > 0
                ? Math.max(...trackFrames)
                : normalizeFrameValue(event.end_frame, currentFrame),
            sourceWidth: sourceDimensions.width,
            sourceHeight: sourceDimensions.height,
          },
        ];
      })
    )
    .sort((left, right) => {
      if (left.isMain !== right.isMain) return left.isMain ? -1 : 1;
      if (left.isCausal !== right.isCausal) return left.isCausal ? -1 : 1;
      return left.ioId - right.ioId;
    });
}

function resolveReferencedBox(annotationData, boxRef, currentFrame) {
  const normalizedRef = normalizeBoxReference(boxRef);
  if (!normalizedRef || normalizedRef.source !== "iddx") return null;

  const matchingEvent = (Array.isArray(annotationData) ? annotationData : []).find(
    (event) =>
      event?.video_name === normalizedRef.videoName &&
      Number(event?.event_id) === normalizedRef.eventId
  );
  if (!matchingEvent) return null;

  const matchingTrack = (Array.isArray(matchingEvent.IOs) ? matchingEvent.IOs : []).find(
    (track) => Number(track?.IO_id) === normalizedRef.ioId
  );
  if (!matchingTrack) return null;

  const frameEntry = (
    Array.isArray(matchingTrack.IO_track_and_frameno)
      ? matchingTrack.IO_track_and_frameno
      : []
  ).find((item) => normalizeFrameValue(item?.[4], -1) === currentFrame);
  if (!frameEntry || frameEntry.length < 5) return null;

  const [x1, y1, x2, y2, frame] = frameEntry;
  const normalized = normalizeBox({
    x: Number(x1),
    y: Number(y1),
    width: Number(x2) - Number(x1),
    height: Number(y2) - Number(y1),
    frame,
  });
  if (!normalized) return null;

  const fallbackSource = inferSourceDimensions([matchingEvent]);

  return {
    ...normalized,
    ioId: normalizedRef.ioId,
    category: normalizedRef.category,
    sourceWidth: normalizedRef.sourceWidth || fallbackSource.width,
    sourceHeight: normalizedRef.sourceHeight || fallbackSource.height,
  };
}

function reindexData(rawAnnotations, rawRelations = []) {
  const idMap = new Map();

  const annotations = rawAnnotations.map((annotation, index) => {
    const oldId = String(annotation.id ?? index + 1);
    const newId = String(index + 1);
    idMap.set(oldId, newId);

    const startFrame = normalizeFrameValue(annotation.startFrame, 0);
    const endFrame = normalizeFrameValue(annotation.endFrame, startFrame);

    return {
      ...annotation,
      id: newId,
      startFrame,
      endFrame: Math.max(startFrame, endFrame),
      a1Box: normalizeBox(annotation.a1Box),
      a2Box: normalizeBox(annotation.a2Box),
      a1BoxRef: normalizeBoxReference(annotation.a1BoxRef),
      a2BoxRef: normalizeBoxReference(annotation.a2BoxRef),
    };
  });

  const relations = rawRelations
    .map((relation) => ({
      cause: idMap.get(String(relation.cause ?? "")),
      effect: idMap.get(String(relation.effect ?? "")),
    }))
    .filter((relation) => relation.cause && relation.effect);

  return { annotations, relations };
}

function FrameViewer({
  src,
  fps,
  currentFrame,
  onFrameChange,
  onFpsChange,
  onMetadataChange,
  boxes,
  activeBoxTarget,
  onBoxChange,
  suggestionBoxes,
  onSuggestionSelect,
  trackedBoxes,
  activeTargetLabel,
}) {
  const videoRef = useRef(null);
  const canvasRef = useRef(null);
  const dragStartRef = useRef(null);
  const [viewerMeta, setViewerMeta] = useState(EMPTY_FRAME_META);
  const [error, setError] = useState("");
  const [draftBox, setDraftBox] = useState(null);

  function drawFrame() {
    const video = videoRef.current;
    const canvas = canvasRef.current;
    if (!video || !canvas || !video.videoWidth || !video.videoHeight) return;

    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;

    const context = canvas.getContext("2d");
    if (!context) return;

    context.drawImage(video, 0, 0, video.videoWidth, video.videoHeight);
  }

  function publishMetadata() {
    const video = videoRef.current;
    if (!video) return;

    const safeFps = Math.max(1, Number(fps) || DEFAULT_FPS);
    const duration = Number.isFinite(video.duration) ? video.duration : 0;
    const totalFrames =
      duration > 0 ? Math.max(1, Math.floor(duration * safeFps)) : 0;

    const nextMeta = {
      duration,
      width: video.videoWidth || 0,
      height: video.videoHeight || 0,
      totalFrames,
    };

    setViewerMeta(nextMeta);
    onMetadataChange(nextMeta);
  }

  useEffect(() => {
    setError("");
    setViewerMeta(EMPTY_FRAME_META);
    onMetadataChange(EMPTY_FRAME_META);
  }, [src]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    const handleLoadedMetadata = () => {
      setError("");
      publishMetadata();
      drawFrame();
    };
    const handleDurationChange = () => publishMetadata();
    const handleLoadedData = () => drawFrame();
    const handleSeeked = () => drawFrame();
    const handleError = () => {
      setError(
        "Failed to load frames from this video. The file may be corrupted or unsupported."
      );
    };

    video.addEventListener("loadedmetadata", handleLoadedMetadata);
    video.addEventListener("durationchange", handleDurationChange);
    video.addEventListener("loadeddata", handleLoadedData);
    video.addEventListener("seeked", handleSeeked);
    video.addEventListener("error", handleError);

    return () => {
      video.removeEventListener("loadedmetadata", handleLoadedMetadata);
      video.removeEventListener("durationchange", handleDurationChange);
      video.removeEventListener("loadeddata", handleLoadedData);
      video.removeEventListener("seeked", handleSeeked);
      video.removeEventListener("error", handleError);
    };
  }, [fps]);

  useEffect(() => {
    if (!src) return;
    publishMetadata();
  }, [fps, src]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !src || video.readyState < 1) return;

    const safeFps = Math.max(1, Number(fps) || DEFAULT_FPS);
    const maxFrameCount =
      viewerMeta.totalFrames ||
      (video.duration > 0 ? Math.max(1, Math.floor(video.duration * safeFps)) : 0);
    const nextFrame = clampFrame(currentFrame, maxFrameCount);
    const nextTime = nextFrame / safeFps;

    if (Math.abs(video.currentTime - nextTime) < 0.0005) {
      drawFrame();
      return;
    }

    video.currentTime = nextTime;
  }, [currentFrame, fps, src, viewerMeta.totalFrames]);

  useEffect(() => {
    dragStartRef.current = null;
    setDraftBox(null);
  }, [currentFrame, activeBoxTarget, src]);

  const frameMax = Math.max(viewerMeta.totalFrames - 1, 0);
  const safeFrame = clampFrame(currentFrame, viewerMeta.totalFrames);
  const currentTime = safeFrame / Math.max(1, Number(fps) || DEFAULT_FPS);

  function getCanvasPoint(event) {
    const canvas = canvasRef.current;
    if (!canvas || !viewerMeta.width || !viewerMeta.height) return null;

    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;

    const x = ((event.clientX - rect.left) / rect.width) * viewerMeta.width;
    const y = ((event.clientY - rect.top) / rect.height) * viewerMeta.height;

    return {
      x: Math.max(0, Math.min(viewerMeta.width, Math.round(x))),
      y: Math.max(0, Math.min(viewerMeta.height, Math.round(y))),
    };
  }

  function buildBox(startPoint, endPoint) {
    if (!startPoint || !endPoint) return null;

    const left = Math.min(startPoint.x, endPoint.x);
    const top = Math.min(startPoint.y, endPoint.y);
    const right = Math.max(startPoint.x, endPoint.x);
    const bottom = Math.max(startPoint.y, endPoint.y);

    return {
      x: left,
      y: top,
      width: Math.max(0, right - left),
      height: Math.max(0, bottom - top),
      frame: safeFrame,
    };
  }

  function handlePointerDown(event) {
    if (!activeBoxTarget || error) return;

    const point = getCanvasPoint(event);
    if (!point) return;

    dragStartRef.current = point;
    setDraftBox({
      x: point.x,
      y: point.y,
      width: 0,
      height: 0,
      frame: safeFrame,
    });
    event.currentTarget.setPointerCapture?.(event.pointerId);
  }

  function handlePointerMove(event) {
    if (!dragStartRef.current || !activeBoxTarget) return;

    const point = getCanvasPoint(event);
    if (!point) return;

    setDraftBox(buildBox(dragStartRef.current, point));
  }

  function finalizePointer(event) {
    if (!dragStartRef.current || !activeBoxTarget) return;

    const point = getCanvasPoint(event) || dragStartRef.current;
    const nextBox = buildBox(dragStartRef.current, point);

    dragStartRef.current = null;
    setDraftBox(null);

    if (!nextBox || nextBox.width < 4 || nextBox.height < 4) return;
    onBoxChange(activeBoxTarget, nextBox);
  }

  function renderBox(box, key, color, label, dashed = false) {
    if (!box || !viewerMeta.width || !viewerMeta.height) return null;

    return (
      <div
        key={key}
        className="absolute"
        style={{
          left: `${(box.x / viewerMeta.width) * 100}%`,
          top: `${(box.y / viewerMeta.height) * 100}%`,
          width: `${(box.width / viewerMeta.width) * 100}%`,
          height: `${(box.height / viewerMeta.height) * 100}%`,
          border: `2px ${dashed ? "dashed" : "solid"} ${color}`,
          backgroundColor: dashed ? `${color}22` : `${color}14`,
        }}
      >
        <div
          className="absolute left-0 top-0 px-1 py-0.5 text-[10px] font-semibold text-black"
          style={{ backgroundColor: color }}
        >
          {label}
        </div>
      </div>
    );
  }

  function renderTrackedBox(box, key, color, label) {
    if (!box || !viewerMeta.width || !viewerMeta.height) return null;

    const sourceWidth = Math.max(1, Number(box.sourceWidth) || viewerMeta.width);
    const sourceHeight = Math.max(1, Number(box.sourceHeight) || viewerMeta.height);

    return (
      <div
        key={key}
        className="absolute"
        style={{
          left: `${(box.x / sourceWidth) * 100}%`,
          top: `${(box.y / sourceHeight) * 100}%`,
          width: `${(box.width / sourceWidth) * 100}%`,
          height: `${(box.height / sourceHeight) * 100}%`,
          border: `3px solid ${color}`,
          backgroundColor: `${color}18`,
          boxShadow: `inset 0 0 0 1px rgba(255,255,255,0.35), 0 0 0 1px ${color}`,
        }}
      >
        <div
          className="absolute left-0 top-0 px-1 py-0.5 text-[10px] font-semibold text-black"
          style={{ backgroundColor: color }}
        >
          {label}
        </div>
      </div>
    );
  }

  function renderSuggestionBox(box) {
    if (!box || !viewerMeta.width || !viewerMeta.height) return null;

    const sourceWidth = Math.max(1, Number(box.sourceWidth) || viewerMeta.width);
    const sourceHeight = Math.max(1, Number(box.sourceHeight) || viewerMeta.height);

    return (
      <button
        key={box.id}
        type="button"
        onClick={() => onSuggestionSelect(box)}
        aria-label={`Select IO ${box.ioId} ${box.category} for ${activeBoxTarget?.toUpperCase() || "actor"}`}
        className="absolute z-10 cursor-pointer"
        title={`Select ${box.category} box for ${activeBoxTarget?.toUpperCase() || "actor"}`}
        style={{
          left: `${(box.x / sourceWidth) * 100}%`,
          top: `${(box.y / sourceHeight) * 100}%`,
          width: `${(box.width / sourceWidth) * 100}%`,
          height: `${(box.height / sourceHeight) * 100}%`,
          border: "3px solid #38bdf8",
          backgroundColor: "rgba(56, 189, 248, 0.08)",
          boxShadow: "inset 0 0 0 1px rgba(255,255,255,0.35), 0 0 0 1px rgba(14,165,233,0.75)",
        }}
      >
        <span className="absolute left-0 top-0 bg-sky-400 px-1 py-0.5 text-[10px] font-semibold text-black">
          IO {box.ioId} {box.category}
          {box.isMain ? " Main" : ""}
        </span>
      </button>
    );
  }

  return (
    <div className="w-full rounded-xl bg-slate-950 p-4 text-white">
      <div className="relative overflow-hidden rounded-lg border border-white/10 bg-black">
        {error ? (
          <div className="flex min-h-[320px] items-center justify-center px-6 text-center text-sm text-red-300">
            {error}
          </div>
        ) : (
          <>
            <canvas
              ref={canvasRef}
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={finalizePointer}
              onPointerLeave={finalizePointer}
              className={`w-full max-h-[600px] object-contain ${
                activeBoxTarget ? "cursor-crosshair" : "cursor-default"
              }`}
              style={
                viewerMeta.width && viewerMeta.height
                  ? { aspectRatio: `${viewerMeta.width} / ${viewerMeta.height}` }
                  : undefined
              }
            />
            <div className="pointer-events-none absolute inset-0">
              {renderTrackedBox(
                trackedBoxes?.a1Box,
                "a1-tracked-box",
                BOX_COLORS.a1,
                `A1 Track IO ${trackedBoxes?.a1Box?.ioId ?? ""}`
              )}
              {renderTrackedBox(
                trackedBoxes?.a2Box,
                "a2-tracked-box",
                BOX_COLORS.a2,
                `A2 Track IO ${trackedBoxes?.a2Box?.ioId ?? ""}`
              )}
              {renderBox(
                boxes?.a1Box,
                "a1-box",
                BOX_COLORS.a1,
                `A1 @ F${boxes?.a1Box?.frame ?? safeFrame}`
              )}
              {renderBox(
                boxes?.a2Box,
                "a2-box",
                BOX_COLORS.a2,
                `A2 @ F${boxes?.a2Box?.frame ?? safeFrame}`
              )}
              {renderBox(
                draftBox,
                "draft-box",
                BOX_COLORS[activeBoxTarget] || "#ffffff",
                `${activeBoxTarget?.toUpperCase() || "BOX"} Draft`,
                true
              )}
            </div>
            {suggestionBoxes.map((box) => renderSuggestionBox(box))}
          </>
        )}

        {viewerMeta.width > 0 && viewerMeta.height > 0 && (
          <div className="absolute right-3 top-3 rounded bg-black/70 px-2 py-1 text-xs text-white">
            {viewerMeta.width}x{viewerMeta.height} | {Math.max(1, fps)} fps
          </div>
        )}

        {activeBoxTarget && !error && (
          <div className="absolute left-3 top-3 rounded bg-black/70 px-2 py-1 text-xs text-white">
            Selecting for {activeTargetLabel || activeBoxTarget.toUpperCase()} on
            frame {safeFrame}
          </div>
        )}
      </div>

      <video
        ref={videoRef}
        src={src}
        preload="metadata"
        playsInline
        muted
        className="hidden"
      />

      <div className="mt-4 space-y-4">
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={() => onFrameChange(safeFrame - 1)}
            disabled={safeFrame <= 0}
            className="rounded-lg bg-slate-800 px-4 py-2 text-sm font-medium transition-colors hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-40"
          >
            Prev Frame
          </button>
          <button
            type="button"
            onClick={() => onFrameChange(safeFrame + 1)}
            disabled={!viewerMeta.totalFrames || safeFrame >= frameMax}
            className="rounded-lg bg-slate-800 px-4 py-2 text-sm font-medium transition-colors hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-40"
          >
            Next Frame
          </button>

          <div className="min-w-[160px] rounded-lg bg-slate-900 px-3 py-2 text-sm">
            Frame {safeFrame}
            {viewerMeta.totalFrames > 0 ? ` / ${frameMax}` : ""}
          </div>

          <div className="min-w-[120px] rounded-lg bg-slate-900 px-3 py-2 text-sm">
            Time {formatTime(currentTime)}
          </div>

          <label className="flex items-center gap-2 rounded-lg bg-slate-900 px-3 py-2 text-sm">
            <span>FPS</span>
            <input
              type="number"
              min={1}
              max={120}
              value={fps}
              onChange={(e) =>
                onFpsChange(Math.max(1, normalizeFrameValue(e.target.value, DEFAULT_FPS)))
              }
              className="w-20 rounded border border-slate-700 bg-slate-950 px-2 py-1 text-white"
            />
          </label>
        </div>

        <div className="space-y-2">
          <input
            type="range"
            min={0}
            max={frameMax}
            value={safeFrame}
            onChange={(e) => onFrameChange(Number(e.target.value))}
            disabled={!viewerMeta.totalFrames}
            className="w-full"
          />

          <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-white/70">
            <span>
              Use arrows or the slider to move frame-by-frame, then drag on the
              frame to draw the selected actor box or click a blue suggested box
              for {activeTargetLabel || activeBoxTarget.toUpperCase()}.
            </span>
            <div className="flex items-center gap-2">
              <span>Jump to frame</span>
              <input
                type="number"
                min={0}
                max={frameMax}
                value={safeFrame}
                onChange={(e) => onFrameChange(Number(e.target.value))}
                disabled={!viewerMeta.totalFrames}
                className="w-24 rounded border border-slate-700 bg-slate-950 px-2 py-1 text-white"
              />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function AnnotationItem({
  id,
  token,
  a1,
  a2,
  startFrame,
  endFrame,
  a1Box,
  a2Box,
  a1BoxRef,
  a2BoxRef,
  onDelete,
  onMoveUp,
  onMoveDown,
  draggable,
  onDragStart,
  onDragOver,
  onDrop,
  isDraggingOver,
}) {
  return (
    <li
      draggable={draggable}
      onDragStart={onDragStart}
      onDragOver={onDragOver}
      onDrop={onDrop}
      className={`flex flex-col gap-3 rounded border bg-slate-50 px-3 py-3 transition-all dark:bg-slate-800 sm:flex-row sm:items-center sm:justify-between ${
        isDraggingOver
          ? "bg-indigo-50 ring-2 ring-indigo-400 dark:bg-indigo-900/20"
          : ""
      }`}
    >
      <div className="flex min-w-0 items-start gap-3">
        <div className="cursor-grab select-none text-sm hover:text-indigo-600">
          :: 
        </div>
        <div className="text-xs font-mono rounded border bg-indigo-100 px-2 py-1 text-indigo-800 dark:bg-indigo-900 dark:text-indigo-200">
          ID: {id}
        </div>
        <div className="min-w-0">
          <div className="break-all rounded border bg-white px-2 py-1 font-mono text-sm dark:bg-slate-900">
            {token}
          </div>
          <div className="mt-1 text-xs text-gray-500 dark:text-gray-400">
            Frames: {startFrame} - {endFrame}
          </div>
          <div className="mt-1 text-xs text-gray-500 dark:text-gray-400">
            {a1} box: {formatBoxBinding(a1Box, a1BoxRef)}
          </div>
          <div className="text-xs text-gray-500 dark:text-gray-400">
            {a2} box: {formatBoxBinding(a2Box, a2BoxRef)}
          </div>
        </div>
      </div>

      <div className="flex items-center gap-1 self-end sm:self-auto">
        <button
          onClick={onMoveUp}
          title="Move up"
          className="rounded bg-slate-200 px-2 py-1 text-sm transition-colors hover:bg-slate-300 dark:bg-slate-700 dark:hover:bg-slate-600"
        >
          Up
        </button>
        <button
          onClick={onMoveDown}
          title="Move down"
          className="rounded bg-slate-200 px-2 py-1 text-sm transition-colors hover:bg-slate-300 dark:bg-slate-700 dark:hover:bg-slate-600"
        >
          Down
        </button>
        <button
          onClick={onDelete}
          title="Delete"
          className="rounded bg-red-100 px-2 py-1 text-sm text-red-600 transition-colors hover:bg-red-200 dark:bg-red-900/30 dark:text-red-400 dark:hover:bg-red-900/50"
        >
          Delete
        </button>
      </div>
    </li>
  );
}

export default function AnnotatePage() {
  const [file, setFile] = useState(null);
  const [objectUrl, setObjectUrl] = useState(null);
  const [filename, setFilename] = useState("");
  const [status, setStatus] = useState({ kind: "idle", msg: "" });
  const [annotations, setAnnotations] = useState([]);
  const [relations, setRelations] = useState([]);
  const [dragOverIdx, setDragOverIdx] = useState(null);
  const [pendingForce, setPendingForce] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [fps, setFps] = useState(DEFAULT_FPS);
  const [frameMeta, setFrameMeta] = useState(EMPTY_FRAME_META);
  const [currentFrame, setCurrentFrame] = useState(0);
  const [activeBoxTarget, setActiveBoxTarget] = useState("a1");
  const [iddxAnnotations, setIddxAnnotations] = useState([]);
  const [iddxStatus, setIddxStatus] = useState("idle");
  const [iddxFile, setIddxFile] = useState(null);
  const [current, setCurrent] = useState({
    z1: "FC",
    z2: "FC",
    a1: "V",
    a2: "E",
    e: "STOP",
    startFrame: "0",
    endFrame: "0",
    a1Box: null,
    a2Box: null,
    a1BoxRef: null,
    a2BoxRef: null,
    cause: "",
    effect: "",
  });

  const supportedExtensions = [
    ".mp4",
    ".mov",
    ".avi",
    ".mkv",
    ".webm",
    ".3gp",
    ".mpeg",
    ".mpg",
  ];

  useEffect(() => {
    if (!iddxFile) {
      setIddxAnnotations([]);
      setIddxStatus("idle");
      return;
    }

    let cancelled = false;
    const reader = new FileReader();

    reader.onload = () => {
      if (cancelled) return;
      try {
        const data = JSON.parse(reader.result);
        setIddxAnnotations(Array.isArray(data) ? data : []);
        setIddxStatus("success");
      } catch (error) {
        console.error(error);
        setIddxAnnotations([]);
        setIddxStatus("error");
      }
    };

    reader.onerror = (error) => {
      if (cancelled) return;
      console.error("Failed to read IDDX JSON file", error);
      setIddxAnnotations([]);
      setIddxStatus("error");
    };

    setIddxStatus("loading");
    reader.readAsText(iddxFile);

    return () => {
      cancelled = true;
    };
  }, [iddxFile]);

  useEffect(() => {
    if (file) {
      const nameWithoutExt = file.name.replace(/\.[^/.]+$/, "");
      setFilename(nameWithoutExt);
    }
  }, [file]);

  useEffect(() => {
    if (!file) {
      if (objectUrl) {
        URL.revokeObjectURL(objectUrl);
        setObjectUrl(null);
      }
      return;
    }

    const url = URL.createObjectURL(file);
    setObjectUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return url;
    });

    return () => {
      try {
        URL.revokeObjectURL(url);
      } catch (error) {
        console.error("Error revoking object URL:", error);
      }
    };
  }, [file]);

  function updateFrame(nextFrame) {
    setCurrentFrame(clampFrame(nextFrame, frameMeta.totalFrames));
  }

  const handleMetadataChange = useCallback((nextMeta) => {
    setFrameMeta(nextMeta);

    if (nextMeta.totalFrames > 0) {
      setCurrentFrame((prevFrame) => clampFrame(prevFrame, nextMeta.totalFrames));
      setCurrent((prev) => ({
        ...prev,
        startFrame: String(
          clampFrame(
            normalizeFrameValue(prev.startFrame, 0),
            nextMeta.totalFrames
          )
        ),
        endFrame: String(
          clampFrame(
            normalizeFrameValue(prev.endFrame, 0),
            nextMeta.totalFrames
          )
        ),
      }));
    }
  }, []);

  const handleCurrentBoxChange = useCallback((target, box) => {
    setCurrent((prev) => ({
      ...prev,
      [`${target}Box`]: normalizeBox(box),
      [`${target}BoxRef`]: null,
    }));
  }, []);

  const suggestedBoxes = useMemo(
    () => buildSuggestedBoxes(iddxAnnotations, file?.name || "", currentFrame),
    [iddxAnnotations, file, currentFrame]
  );

  const trackedBoxes = useMemo(
    () => ({
      a1Box: resolveReferencedBox(iddxAnnotations, current.a1BoxRef, currentFrame),
      a2Box: resolveReferencedBox(iddxAnnotations, current.a2BoxRef, currentFrame),
    }),
    [current.a1BoxRef, current.a2BoxRef, currentFrame, iddxAnnotations]
  );
  const activeTargetLabel =
    activeBoxTarget === "a2" ? `A2 (${current.a2})` : `A1 (${current.a1})`;

  const handleSuggestionSelect = useCallback(
    (box) => {
      if (!activeBoxTarget || !box) return;

      const boxRef = normalizeBoxReference({
        source: "iddx",
        videoName: file?.name || "",
        eventId: box.eventId,
        ioId: box.ioId,
        category: box.category,
        explanation: box.explanation,
        isMain: box.isMain,
        isCausal: box.isCausal,
        sourceWidth: box.sourceWidth,
        sourceHeight: box.sourceHeight,
      });

      setCurrent((prev) => ({
        ...prev,
        startFrame: String(normalizeFrameValue(box.startFrame, currentFrame)),
        endFrame: String(
          normalizeFrameValue(
            box.endFrame,
            normalizeFrameValue(box.startFrame, currentFrame)
          )
        ),
        [`${activeBoxTarget}Box`]: null,
        [`${activeBoxTarget}BoxRef`]: boxRef,
      }));
      setStatus({
        kind: "success",
        msg: `Linked IO ${box.ioId} (${box.category}) to ${activeTargetLabel} with frames ${normalizeFrameValue(
          box.startFrame,
          currentFrame
        )}-${normalizeFrameValue(
          box.endFrame,
          normalizeFrameValue(box.startFrame, currentFrame)
        )}`,
      });
    },
    [activeBoxTarget, activeTargetLabel, currentFrame, file]
  );

  function handleFileSelect(selectedFile) {
    if (!selectedFile) return;

    const isVideo = selectedFile.type.startsWith("video/");
    const hasSupportedExtension = supportedExtensions.some((ext) =>
      selectedFile.name.toLowerCase().endsWith(ext)
    );

    if (!isVideo && !hasSupportedExtension) {
      setStatus({
        kind: "error",
        msg: "Please select a video file (MP4, MOV, AVI, MKV, WebM, etc.)",
      });
      return;
    }

    if (selectedFile.size === 0) {
      setStatus({ kind: "error", msg: "File is empty" });
      return;
    }

    setFile(selectedFile);
    setFps(DEFAULT_FPS);
    setFrameMeta(EMPTY_FRAME_META);
    setCurrentFrame(0);
    setCurrent((prev) => ({
      ...prev,
      startFrame: "0",
      endFrame: "0",
      a1Box: null,
      a2Box: null,
      a1BoxRef: null,
      a2BoxRef: null,
      cause: "",
      effect: "",
    }));
    setAnnotations([]);
    setRelations([]);
    setPendingForce(false);
    setStatus({
      kind: "success",
      msg: `File selected: ${selectedFile.name} (${(
        selectedFile.size /
        (1024 * 1024)
      ).toFixed(2)}MB)`,
    });
  }

  function handleDragOver(event) {
    event.preventDefault();
    setIsDragging(true);
  }

  function handleDragLeave(event) {
    event.preventDefault();
    setIsDragging(false);
  }

  function handleDrop(event) {
    event.preventDefault();
    setIsDragging(false);
    const files = event.dataTransfer.files;
    if (files.length > 0) {
      handleFileSelect(files[0]);
    }
  }

  function handleFileInputChange(event) {
    const files = event.target.files;
    if (files.length > 0) {
      handleFileSelect(files[0]);
    }
  }

  function handleIddxFileSelect(selectedFile) {
    if (!selectedFile) return;

    if (!selectedFile.name.toLowerCase().endsWith(".json")) {
      setIddxFile(null);
      setIddxStatus("error");
      return;
    }

    setIddxFile(selectedFile);
  }

  function handleIddxInputChange(event) {
    const files = event.target.files;
    if (files.length > 0) {
      handleIddxFileSelect(files[0]);
    }
  }

  async function check() {
    if (!filename) {
      setStatus({ kind: "error", msg: "Please set filename" });
      return;
    }

    setStatus({ kind: "loading", msg: "Checking..." });

    try {
      const res = await fetch(
        `/api/check?filename=${encodeURIComponent(filename)}`
      );
      if (!res.ok) throw new Error(`HTTP error! status: ${res.status}`);

      const result = await res.json();

      if (result.annotated) {
        setStatus({
          kind: "info",
          msg: `Already annotated (${result.source})`,
        });

        if (result.doc) {
          const existingAnnotations = Array.isArray(result.doc.annotations)
            ? result.doc.annotations
            : [];
          const existingRelations = Array.isArray(result.doc.relations)
            ? result.doc.relations
            : [];
          const normalized = reindexData(existingAnnotations, existingRelations);

          setAnnotations(normalized.annotations);
          setRelations(normalized.relations);

          const savedFps = Number(result.doc.meta?.fps);
          if (Number.isFinite(savedFps) && savedFps > 0) {
            setFps(Math.round(savedFps));
          }

          setFrameMeta((prev) => ({
            ...prev,
            ...EMPTY_FRAME_META,
            ...(result.doc.meta || {}),
            totalFrames: normalizeFrameValue(result.doc.meta?.totalFrames, 0),
          }));
        }
      } else {
        setStatus({ kind: "success", msg: "Not annotated yet" });
      }
    } catch (error) {
      setStatus({ kind: "error", msg: error.message });
    }
  }

  function addToken() {
    const startFrame = normalizeFrameValue(current.startFrame, currentFrame);
    const endFrame = normalizeFrameValue(current.endFrame, startFrame);

    if (startFrame > endFrame) {
      setStatus({
        kind: "error",
        msg: "Start frame must be less than or equal to end frame",
      });
      return;
    }

    if (
      frameMeta.totalFrames > 0 &&
      (startFrame >= frameMeta.totalFrames || endFrame >= frameMeta.totalFrames)
    ) {
      setStatus({
        kind: "error",
        msg: `Frame range must stay within 0-${frameMeta.totalFrames - 1}`,
      });
      return;
    }

    const token = buildToken(current);
    const newAnnotation = {
      id: String(annotations.length + 1),
      token,
      z1: current.z1,
      z2: current.z2,
      a1: current.a1,
      a2: current.a2,
      e: current.e,
      startFrame,
      endFrame,
      a1Box: normalizeBox(current.a1Box),
      a2Box: normalizeBox(current.a2Box),
      a1BoxRef: normalizeBoxReference(current.a1BoxRef),
      a2BoxRef: normalizeBoxReference(current.a2BoxRef),
    };

    setAnnotations((prev) => [...prev, newAnnotation]);
    setStatus({
      kind: "success",
      msg: `Tuple added for frames ${startFrame}-${endFrame}`,
    });
  }

  function removeToken(index) {
    const annotationToRemove = annotations[index];
    if (!annotationToRemove) return;

    const remainingAnnotations = annotations.filter((_, idx) => idx !== index);
    const remainingRelations = relations.filter(
      (relation) =>
        relation.cause !== annotationToRemove.id &&
        relation.effect !== annotationToRemove.id
    );
    const normalized = reindexData(remainingAnnotations, remainingRelations);

    setAnnotations(normalized.annotations);
    setRelations(normalized.relations);
    setCurrent((prev) => ({
      ...prev,
      cause: "",
      effect: "",
    }));
  }

  function moveAnnotation(from, to) {
    const items = [...annotations];
    if (from < 0 || from >= items.length) return;

    const target = Math.max(0, Math.min(items.length - 1, to));
    const [moved] = items.splice(from, 1);
    items.splice(target, 0, moved);

    const normalized = reindexData(items, relations);
    setAnnotations(normalized.annotations);
    setRelations(normalized.relations);
  }

  function addRelation() {
    if (!current.cause || !current.effect) {
      setStatus({ kind: "error", msg: "Please select both cause and effect" });
      return;
    }

    if (current.cause === current.effect) {
      setStatus({
        kind: "error",
        msg: "Cause and effect must be different tuples",
      });
      return;
    }

    const causeExists = annotations.some((annotation) => annotation.id === current.cause);
    const effectExists = annotations.some((annotation) => annotation.id === current.effect);

    if (!causeExists || !effectExists) {
      setStatus({ kind: "error", msg: "Selected annotation IDs do not exist" });
      return;
    }

    const relationExists = relations.some(
      (relation) =>
        relation.cause === current.cause && relation.effect === current.effect
    );

    if (relationExists) {
      setStatus({ kind: "error", msg: "This relation already exists" });
      return;
    }

    setRelations((prev) => [
      ...prev,
      { cause: current.cause, effect: current.effect },
    ]);
    setCurrent((prev) => ({ ...prev, cause: "", effect: "" }));
    setStatus({ kind: "success", msg: "Relation added successfully" });
  }

  function removeRelation(index) {
    setRelations((prev) => prev.filter((_, idx) => idx !== index));
  }

  async function saveWithPossibleForce() {
    if (!filename) {
      setStatus({ kind: "error", msg: "Please set filename" });
      return;
    }

    if (annotations.length === 0) {
      setStatus({ kind: "error", msg: "No annotations to save" });
      return;
    }

    setStatus({
      kind: "loading",
      msg: pendingForce ? "Overwriting..." : "Saving...",
    });

    try {
      const res = await fetch("/api/save", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          filename,
          annotations: annotations.map((annotation) => ({
            id: annotation.id,
            token: annotation.token,
            z1: annotation.z1,
            z2: annotation.z2,
            a1: annotation.a1,
            a2: annotation.a2,
            e: annotation.e,
            startFrame: annotation.startFrame,
            endFrame: annotation.endFrame,
            a1Box: annotation.a1Box || null,
            a2Box: annotation.a2Box || null,
            a1BoxRef: annotation.a1BoxRef || null,
            a2BoxRef: annotation.a2BoxRef || null,
          })),
          relations,
          meta: {
            fps,
            duration: frameMeta.duration || 0,
            width: frameMeta.width || 0,
            height: frameMeta.height || 0,
            totalFrames: frameMeta.totalFrames || 0,
          },
          force: pendingForce,
        }),
      });

      const result = await res.json();
      if (res.status === 200 && result.ok) {
        setStatus({
          kind: "success",
          msg: pendingForce ? "Overwritten in DB" : "Saved to DB",
        });
        setPendingForce(false);
      } else if (res.status === 409 && result.exists) {
        setStatus({
          kind: "error",
          msg: "Annotation already exists. Click Save again to overwrite.",
        });
        setPendingForce(true);
      } else {
        setStatus({ kind: "error", msg: result.error || "Save failed" });
      }
    } catch (error) {
      setStatus({ kind: "error", msg: error.message });
    }
  }

  const previewToken = buildToken(current);

  return (
    <div className="min-h-screen bg-white p-4 text-slate-900 dark:bg-slate-900 dark:text-slate-100">
      <div className="mx-auto max-w-7xl rounded-lg border bg-white p-6 shadow-lg dark:bg-slate-800">
        <h1 className="mb-2 text-3xl font-bold text-indigo-700 dark:text-indigo-400">
          Frame Annotator
        </h1>
        <p className="mb-6 text-sm text-gray-600 dark:text-gray-400">
          Step through video frames with arrows and link each tuple to a start
          and end frame.
        </p>

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-4">
          <div className="lg:col-span-3">
            {objectUrl && (
              <div className="mb-6">
                <FrameViewer
                  src={objectUrl}
                  fps={fps}
                  currentFrame={currentFrame}
                  onFrameChange={updateFrame}
                  onFpsChange={setFps}
                  onMetadataChange={handleMetadataChange}
                  boxes={{
                    a1Box: current.a1Box,
                    a2Box: current.a2Box,
                  }}
                  trackedBoxes={trackedBoxes}
                  activeBoxTarget={activeBoxTarget}
                  onBoxChange={handleCurrentBoxChange}
                  suggestionBoxes={suggestedBoxes}
                  onSuggestionSelect={handleSuggestionSelect}
                  activeTargetLabel={activeTargetLabel}
                />
              </div>
            )}

            <div className="mb-6">
              <label className="mb-3 block text-sm font-semibold">
                Video Upload
              </label>

              <div
                className={`cursor-pointer rounded-xl border-2 border-dashed p-8 text-center transition-all ${
                  isDragging
                    ? "scale-[1.02] border-indigo-500 bg-indigo-50 dark:bg-indigo-900/20"
                    : "border-gray-300 hover:border-gray-400 dark:border-gray-600 dark:hover:border-gray-500"
                }`}
                onDragOver={handleDragOver}
                onDragLeave={handleDragLeave}
                onDrop={handleDrop}
                onClick={() => document.getElementById("file-input")?.click()}
              >
                <input
                  id="file-input"
                  type="file"
                  accept="video/*,.mp4,.mov,.avi,.mkv,.webm,.3gp,.mpeg,.mpg"
                  onChange={handleFileInputChange}
                  className="hidden"
                />

                <div className="space-y-4">
                  <div>
                    <div className="mb-1 text-lg font-medium">
                      {isDragging
                        ? "Drop video here"
                        : "Click to upload or drag and drop"}
                    </div>
                    <div className="text-sm text-gray-500 dark:text-gray-400">
                      Supports MP4, MOV, AVI, MKV, WebM, 3GP, MPEG
                    </div>
                  </div>
                </div>
              </div>

              <div className="mt-4 rounded-lg border border-dashed border-slate-300 p-4 dark:border-slate-600">
                <label className="mb-2 block text-sm font-medium">
                  IDDX JSON Upload
                </label>
                <input
                  id="iddx-json-input"
                  type="file"
                  accept=".json,application/json"
                  onChange={handleIddxInputChange}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => document.getElementById("iddx-json-input")?.click()}
                  className="w-full rounded-lg bg-slate-800 px-4 py-3 text-left text-sm font-medium text-white transition-colors hover:bg-slate-700"
                >
                  {iddxFile ? `Selected JSON: ${iddxFile.name}` : "Upload IDDX annotations JSON"}
                </button>
                <p className="mt-2 text-xs text-gray-500 dark:text-gray-400">
                  Upload the IDDX annotations file here instead of loading it from public.
                </p>
                <p className="mt-2 text-xs font-medium text-slate-700 dark:text-slate-300">
                  {iddxStatus === "loading" && "Loading IDDX JSON file..."}
                  {iddxStatus === "success" && "IDDX JSON loaded successfully."}
                  {iddxStatus === "error" && "Failed to load IDDX JSON. Please upload a valid JSON file."}
                  {iddxStatus === "idle" && "No IDDX file uploaded yet."}
                </p>
              </div>

              <div className="mt-4 space-y-3">
                <div>
                  <label className="mb-2 block text-sm font-medium">
                    Filename (without extension)
                  </label>
                  <input
                    value={filename}
                    onChange={(e) => setFilename(e.target.value)}
                    placeholder="Enter filename for annotation"
                    className="w-full rounded-lg border px-4 py-3 focus:border-transparent focus:ring-2 focus:ring-indigo-500 dark:border-slate-600 dark:bg-slate-700"
                  />
                </div>

                <div className="flex gap-3">
                  <button
                    onClick={check}
                    className="flex-1 rounded-lg bg-indigo-600 px-6 py-3 font-medium text-white transition-colors hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-50"
                    disabled={!filename.trim()}
                  >
                    Check Annotation Status
                  </button>
                </div>

                <div className="min-h-[24px]">
                  {status.kind === "loading" && (
                    <div className="flex items-center gap-2 text-blue-600 dark:text-blue-400">
                      <div className="h-4 w-4 animate-spin rounded-full border-2 border-blue-600 border-t-transparent"></div>
                      {status.msg}
                    </div>
                  )}
                  {status.kind === "success" && (
                    <div className="text-green-600 dark:text-green-400">{status.msg}</div>
                  )}
                  {status.kind === "error" && (
                    <div className="text-red-600 dark:text-red-400">{status.msg}</div>
                  )}
                  {status.kind === "info" && (
                    <div className="text-blue-600 dark:text-blue-400">{status.msg}</div>
                  )}
                </div>
              </div>
            </div>

            <div className="rounded-lg border p-4 dark:border-slate-700">
              <h2 className="mb-4 text-xl font-semibold">Add New Tuple</h2>
              <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
                <div>
                  <label className="block text-sm font-medium">Z1 (Zone 1)</label>
                  <select
                    value={current.z1}
                    onChange={(e) => setCurrent({ ...current, z1: e.target.value })}
                    className="mt-1 w-full rounded border p-2 dark:border-slate-600 dark:bg-slate-700"
                  >
                    <option value="FC">FC</option>
                    <option value="BC">BC</option>
                    <option value="BL">BL</option>
                    <option value="BR">BR</option>
                    <option value="UNKN">UNKN</option>
                  </select>
                </div>
                <div>
                  <label className="block text-sm font-medium">Z2 (Zone 2)</label>
                  <select
                    value={current.z2}
                    onChange={(e) => setCurrent({ ...current, z2: e.target.value })}
                    className="mt-1 w-full rounded border p-2 dark:border-slate-600 dark:bg-slate-700"
                  >
                    <option value="FC">FC</option>
                    <option value="BC">BC</option>
                    <option value="BL">BL</option>
                    <option value="BR">BR</option>
                    <option value="UNKN">UNKN</option>
                  </select>
                </div>
                <div>
                  <label className="block text-sm font-medium">A1 (Actor 1)</label>
                  <select
                    value={current.a1}
                    onChange={(e) => setCurrent({ ...current, a1: e.target.value })}
                    className="mt-1 w-full rounded border p-2 dark:border-slate-600 dark:bg-slate-700"
                  >
                    <option value="V">V (Vehicle)</option>
                    <option value="P">P (Person)</option>
                    <option value="E">E (Environmental)</option>
                  </select>
                </div>
                <div>
                  <label className="block text-sm font-medium">A2 (Actor 2)</label>
                  <select
                    value={current.a2}
                    onChange={(e) => setCurrent({ ...current, a2: e.target.value })}
                    className="mt-1 w-full rounded border p-2 dark:border-slate-600 dark:bg-slate-700"
                  >
                    <option value="V">V (Vehicle)</option>
                    <option value="P">P (Person)</option>
                    <option value="E">E (Environmental)</option>
                  </select>
                </div>
                <div>
                  <label className="block text-sm font-medium">E (Event)</label>
                  <select
                    value={current.e}
                    onChange={(e) => setCurrent({ ...current, e: e.target.value })}
                    className="mt-1 w-full rounded border p-2 dark:border-slate-600 dark:bg-slate-700"
                  >
                    <option value="STOP">STOP</option>
                    <option value="MOVE">MOVE</option>
                    <option value="INTERACT">INTERACT</option>
                  </select>
                </div>
                <div className="col-span-1 md:col-span-2">
                  <label className="block text-sm font-medium">Frame Range</label>
                  <div className="mt-1 flex gap-2">
                    <input
                      type="number"
                      placeholder="Start Frame"
                      value={current.startFrame}
                      onChange={(e) =>
                        setCurrent({ ...current, startFrame: e.target.value })
                      }
                      className="flex-1 rounded border p-2 dark:border-slate-600 dark:bg-slate-700"
                    />
                    <span className="self-center">→</span>
                    <input
                      type="number"
                      placeholder="End Frame"
                      value={current.endFrame}
                      onChange={(e) =>
                        setCurrent({ ...current, endFrame: e.target.value })
                      }
                      className="flex-1 rounded border p-2 dark:border-slate-600 dark:bg-slate-700"
                    />
                  </div>
                </div>
              </div>

              <div className="mt-4 flex flex-wrap gap-3">
                <button
                  onClick={() => setActiveBoxTarget("a1")}
                  className={`rounded px-4 py-2 font-medium transition-colors ${
                    activeBoxTarget === "a1"
                      ? "bg-green-600 text-white"
                      : "bg-gray-200 text-gray-800 hover:bg-gray-300 dark:bg-gray-700 dark:text-gray-200"
                  }`}
                >
                  Draw A1 Box
                </button>
                <button
                  onClick={() => setActiveBoxTarget("a2")}
                  className={`rounded px-4 py-2 font-medium transition-colors ${
                    activeBoxTarget === "a2"
                      ? "bg-orange-500 text-white"
                      : "bg-gray-200 text-gray-800 hover:bg-gray-300 dark:bg-gray-700 dark:text-gray-200"
                  }`}
                >
                  Draw A2 Box
                </button>
              </div>

              <div className="mt-3 rounded-md border border-indigo-300 bg-indigo-50 p-3 text-sm dark:border-indigo-900 dark:bg-indigo-950/30">
                <div className="font-medium text-indigo-800 dark:text-indigo-200">
                  Currently Selecting For: {activeTargetLabel}
                </div>
                <div className="mt-1 text-xs text-indigo-700 dark:text-indigo-300">
                  Click an IDDX bounding box to attach it to {activeTargetLabel}.
                  Use the buttons below to change the target any time.
                </div>
                <div className="mt-2 flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => setActiveBoxTarget("a1")}
                    className={`rounded px-3 py-1.5 text-xs font-medium ${
                      activeBoxTarget === "a1"
                        ? "bg-green-600 text-white"
                        : "bg-white text-slate-700 hover:bg-slate-100 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                    }`}
                  >
                    Select For A1 ({current.a1})
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveBoxTarget("a2")}
                    className={`rounded px-3 py-1.5 text-xs font-medium ${
                      activeBoxTarget === "a2"
                        ? "bg-amber-500 text-black"
                        : "bg-white text-slate-700 hover:bg-slate-100 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                    }`}
                  >
                    Select For A2 ({current.a2})
                  </button>
                </div>
              </div>

              <div className="mt-4 rounded-md border bg-slate-50 p-3 text-sm dark:border-slate-700 dark:bg-slate-900">
                <div className="font-medium">Suggested Boxes</div>
                <div className="mt-1 text-xs text-gray-500 dark:text-gray-400">
                  {iddxStatus === "loading" && "Loading IDDX frame boxes..."}
                  {iddxStatus === "error" &&
                    "Could not load IDDX frame boxes. Manual drawing still works."}
                  {iddxStatus === "success" &&
                    `${suggestedBoxes.length} box(es) available on frame ${currentFrame} for ${file?.name || "this video"}. Click a blue box in the viewer to link its moving track to ${activeBoxTarget.toUpperCase()}.`}
                  {iddxStatus === "idle" && "Waiting to load IDDX frame boxes."}
                </div>
                {suggestedBoxes.length > 0 && (
                  <div className="mt-3 max-h-40 space-y-2 overflow-y-auto">
                    {suggestedBoxes.map((box) => (
                      <button
                        key={`picker-${box.id}`}
                        type="button"
                        onClick={() => handleSuggestionSelect(box)}
                        className="flex w-full items-center justify-between rounded border border-sky-300 bg-sky-50 px-3 py-2 text-left text-xs text-slate-700 transition-colors hover:bg-sky-100 dark:border-sky-900 dark:bg-sky-950/30 dark:text-slate-200 dark:hover:bg-sky-950/50"
                      >
                        <span>
                          IO {box.ioId} | {box.category}
                          {box.isMain ? " | main" : ""}
                          {box.isCausal ? " | causal" : ""}
                        </span>
                        <span>
                          {box.startFrame}-{box.endFrame} | Use for{" "}
                          {activeTargetLabel}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div className="mt-4 rounded-md bg-gray-100 p-3 dark:bg-gray-800">
                <p className="text-sm font-mono break-all">
                  <strong>Preview Token:</strong> {previewToken}
                </p>
              </div>

              <button
                onClick={addToken}
                disabled={!file}
                className="mt-4 w-full rounded-lg bg-indigo-600 px-6 py-3 font-medium text-white transition-colors hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-50"
              >
                Add Tuple
              </button>
            </div>

            <div className="mt-6 rounded-lg border p-4 dark:border-slate-700">
              <h2 className="mb-4 text-xl font-semibold">Annotations</h2>
              {annotations.length === 0 ? (
                <p className="text-gray-500 dark:text-gray-400">No annotations yet</p>
              ) : (
                <ul className="space-y-3">
                  {annotations.map((annotation, idx) => (
                    <AnnotationItem
                      key={annotation.id}
                      id={annotation.id}
                      token={annotation.token}
                      a1={annotation.a1}
                      a2={annotation.a2}
                      startFrame={annotation.startFrame}
                      endFrame={annotation.endFrame}
                      a1Box={annotation.a1Box}
                      a2Box={annotation.a2Box}
                      a1BoxRef={annotation.a1BoxRef}
                      a2BoxRef={annotation.a2BoxRef}
                      onDelete={() => removeToken(idx)}
                      onMoveUp={() => moveAnnotation(idx, idx - 1)}
                      onMoveDown={() => moveAnnotation(idx, idx + 1)}
                      draggable={true}
                      onDragStart={(e) => {
                        e.dataTransfer.setData("text/plain", idx.toString());
                        e.dataTransfer.effectAllowed = "move";
                      }}
                      onDragOver={(e) => {
                        e.preventDefault();
                        setDragOverIdx(idx);
                      }}
                      onDrop={(e) => {
                        e.preventDefault();
                        const fromIdx = parseInt(e.dataTransfer.getData("text/plain"));
                        if (!isNaN(fromIdx) && fromIdx !== idx) {
                          moveAnnotation(fromIdx, idx);
                        }
                        setDragOverIdx(null);
                      }}
                      isDraggingOver={dragOverIdx === idx}
                    />
                  ))}
                </ul>
              )}
            </div>

            <div className="mt-6 rounded-lg border p-4 dark:border-slate-700">
              <h2 className="mb-4 text-xl font-semibold">Relations</h2>
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                <div>
                  <label className="block text-sm font-medium">Cause (Annotation ID)</label>
                  <select
                    value={current.cause}
                    onChange={(e) => setCurrent({ ...current, cause: e.target.value })}
                    className="mt-1 w-full rounded border p-2 dark:border-slate-600 dark:bg-slate-700"
                  >
                    <option value="">Select cause</option>
                    {annotations.map((ann) => (
                      <option key={ann.id} value={ann.id}>
                        {ann.id}: {truncateToken(ann.token, 30)}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-sm font-medium">Effect (Annotation ID)</label>
                  <select
                    value={current.effect}
                    onChange={(e) => setCurrent({ ...current, effect: e.target.value })}
                    className="mt-1 w-full rounded border p-2 dark:border-slate-600 dark:bg-slate-700"
                  >
                    <option value="">Select effect</option>
                    {annotations.map((ann) => (
                      <option key={ann.id} value={ann.id}>
                        {ann.id}: {truncateToken(ann.token, 30)}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <button
                onClick={addRelation}
                disabled={annotations.length < 2}
                className="mt-4 w-full rounded-lg bg-purple-600 px-6 py-3 font-medium text-white transition-colors hover:bg-purple-700 disabled:cursor-not-allowed disabled:opacity-50"
              >
                Add Relation
              </button>

              {relations.length > 0 && (
                <div className="mt-4">
                  <h3 className="mb-2 font-medium">Existing Relations</h3>
                  <ul className="space-y-2">
                    {relations.map((rel, idx) => {
                      const causeAnn = annotations.find((a) => a.id === rel.cause);
                      const effectAnn = annotations.find((a) => a.id === rel.effect);
                      return (
                        <li
                          key={idx}
                          className="flex items-center justify-between rounded bg-gray-100 p-2 dark:bg-gray-800"
                        >
                          <span className="text-sm">
                            {causeAnn?.token || rel.cause} → {effectAnn?.token || rel.effect}
                          </span>
                          <button
                            onClick={() => removeRelation(idx)}
                            className="text-red-600 hover:text-red-800 dark:text-red-400"
                          >
                            Delete
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}
            </div>
          </div>

          <div className="space-y-6">
            <div className="rounded-lg border p-4 dark:border-slate-700">
              <h3 className="mb-3 font-semibold">Annotation Summary</h3>
              <div className="space-y-2 text-sm">
                <p>Total Annotations: {annotations.length}</p>
                <p>Total Relations: {relations.length}</p>
                <p>Video Frames: {frameMeta.totalFrames || 0}</p>
                <p>Dimensions: {frameMeta.width}x{frameMeta.height}</p>
              </div>
            </div>

            <button
              onClick={saveWithPossibleForce}
              disabled={annotations.length === 0 || !filename}
              className="w-full rounded-lg bg-green-600 px-6 py-3 font-medium text-white transition-colors hover:bg-green-700 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {pendingForce ? "⚠️ Overwrite Existing" : "💾 Save Annotations"}
            </button>

            {pendingForce && (
              <div className="rounded-md bg-yellow-50 p-3 text-sm text-yellow-800 dark:bg-yellow-900/30 dark:text-yellow-200">
                An annotation for this filename already exists. Click "Overwrite Existing" to replace it.
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
