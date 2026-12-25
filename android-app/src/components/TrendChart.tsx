import React, { useCallback, useEffect, useRef, useState } from 'react';
import { formatBeijingTime, formatSensorValue, qualityLabel } from '../config';
import type { TelemetryPoint } from '../types';

interface PlotItem {
  x: number;
  y: number;
  isGap: boolean;
  point: TelemetryPoint;
}

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return `rgba(0, 102, 255, ${alpha})`;
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  if (!Number.isFinite(r) || !Number.isFinite(g) || !Number.isFinite(b)) return `rgba(0, 102, 255, ${alpha})`;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function drawRoundedRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.arcTo(x + w, y, x + w, y + r, r);
  ctx.lineTo(x + w, y + h - r);
  ctx.arcTo(x + w, y + h, x + w - r, y + h, r);
  ctx.lineTo(x + r, y + h);
  ctx.arcTo(x, y + h, x, y + h - r, r);
  ctx.lineTo(x, y + r);
  ctx.arcTo(x, y, x + r, y, r);
  ctx.closePath();
}

export function TrendChart({
  points,
  height = 220,
  accentColor = '#0066FF',
  interactive = true,
}: {
  points: TelemetryPoint[];
  height?: number;
  accentColor?: string;
  interactive?: boolean;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const plotItemsRef = useRef<PlotItem[]>([]);
  const [activeIndex, setActiveIndex] = useState<number | null>(null);
  const [activePoint, setActivePoint] = useState<TelemetryPoint | null>(null);

  useEffect(() => {
    setActiveIndex(null);
    setActivePoint(null);
  }, [points]);

  const pickByClientX = useCallback(
    (clientX: number) => {
      if (!interactive) return;
      const canvas = canvasRef.current;
      const items = plotItemsRef.current;
      if (!canvas || items.length === 0) return;
      const rect = canvas.getBoundingClientRect();
      const localX = clientX - rect.left;
      let bestIdx = 0;
      let bestDist = Math.abs(items[0].x - localX);
      for (let i = 1; i < items.length; i++) {
        const d = Math.abs(items[i].x - localX);
        if (d < bestDist) {
          bestDist = d;
          bestIdx = i;
        }
      }
      setActiveIndex(bestIdx);
      setActivePoint(items[bestIdx].point);
    },
    [interactive],
  );

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || points.length === 0) {
      plotItemsRef.current = [];
      return;
    }

    const draw = () => {
      const width = canvas.clientWidth || 320;
      const dpr = Math.min(window.devicePixelRatio || 1, 3);
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);

      const ordered = [...points]
        .map((p) => ({ p, ts: Date.parse(p.receivedAt) }))
        .sort((a, b) => (Number.isFinite(a.ts) && Number.isFinite(b.ts) ? a.ts - b.ts : 0));

      let min = ordered[0].p.value;
      let max = min;
      for (const item of ordered) {
        if (item.p.value < min) min = item.p.value;
        if (item.p.value > max) max = item.p.value;
      }
      if (max - min < 0.2) {
        min -= 1;
        max += 1;
      } else {
        const pad = (max - min) * 0.16;
        min -= pad;
        max += pad;
      }
      const mid = (min + max) / 2;

      const left = 44;
      const right = 14;
      const top = 26;
      const bottom = 26;
      const plotW = Math.max(width - left - right, 40);
      const plotH = Math.max(height - top - bottom, 40);

      // Horizontal guides
      ctx.save();
      ctx.strokeStyle = '#DCE5F2';
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 4]);
      for (const ratio of [0, 0.5, 1]) {
        const y = top + plotH * ratio;
        ctx.beginPath();
        ctx.moveTo(left, y);
        ctx.lineTo(width - right, y);
        ctx.stroke();
      }
      ctx.restore();

      // Y labels
      ctx.fillStyle = '#94A3B8';
      ctx.font = '11px system-ui, sans-serif';
      ctx.fillText(max.toFixed(1), 6, top + 4);
      ctx.fillText(mid.toFixed(1), 6, top + plotH / 2 + 4);
      ctx.fillText(min.toFixed(1), 6, top + plotH + 4);

      const tMin = ordered[0].ts;
      const tMax = ordered[ordered.length - 1].ts;
      const spanMs = Number.isFinite(tMin) && Number.isFinite(tMax) ? Math.max(tMax - tMin, 0) : 0;

      const diffs: number[] = [];
      for (let i = 1; i < ordered.length; i++) {
        const d = ordered[i].ts - ordered[i - 1].ts;
        if (Number.isFinite(d) && d > 0) diffs.push(d);
      }
      diffs.sort((a, b) => a - b);
      const medianGap = diffs.length > 0 ? diffs[Math.floor(diffs.length / 2)] : 5000;
      const breakThresholdMs = Math.max(30_000, medianGap * 5);

      const items: PlotItem[] = ordered.map((item, idx) => {
        let ratio = 0.5;
        if (ordered.length > 1) {
          ratio =
            spanMs > 0 && Number.isFinite(item.ts)
              ? (item.ts - tMin) / spanMs
              : idx / (ordered.length - 1);
        }
        const x = left + ratio * plotW;
        const y = top + ((max - item.p.value) / (max - min)) * plotH;
        const isGap =
          idx > 0 &&
          Number.isFinite(item.ts) &&
          Number.isFinite(ordered[idx - 1].ts) &&
          item.ts - ordered[idx - 1].ts > breakThresholdMs;
        return { x, y, isGap, point: item.p };
      });
      plotItemsRef.current = items;

      const segments: PlotItem[][] = [];
      let currentSeg: PlotItem[] = [];
      for (const pt of items) {
        if (pt.isGap && currentSeg.length > 0) {
          segments.push(currentSeg);
          currentSeg = [];
        }
        currentSeg.push(pt);
      }
      if (currentSeg.length > 0) segments.push(currentSeg);

      const gradient = ctx.createLinearGradient(0, top, 0, top + plotH);
      gradient.addColorStop(0, hexToRgba(accentColor, 0.22));
      gradient.addColorStop(1, hexToRgba(accentColor, 0.01));

      for (const seg of segments) {
        if (seg.length >= 2) {
          ctx.fillStyle = gradient;
          ctx.beginPath();
          ctx.moveTo(seg[0].x, top + plotH);
          for (const pt of seg) ctx.lineTo(pt.x, pt.y);
          ctx.lineTo(seg[seg.length - 1].x, top + plotH);
          ctx.closePath();
          ctx.fill();

          ctx.strokeStyle = accentColor;
          ctx.lineWidth = 2.5;
          ctx.lineJoin = 'round';
          ctx.lineCap = 'round';
          ctx.beginPath();
          seg.forEach((pt, idx) => {
            if (idx === 0) ctx.moveTo(pt.x, pt.y);
            else ctx.lineTo(pt.x, pt.y);
          });
          ctx.stroke();
        } else if (seg.length === 1) {
          ctx.fillStyle = accentColor;
          ctx.beginPath();
          ctx.arc(seg[0].x, seg[0].y, 3.5, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      if (segments.length > 1) {
        ctx.save();
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.6)';
        ctx.lineWidth = 1.4;
        ctx.setLineDash([4, 4]);
        for (let i = 1; i < segments.length; i++) {
          const prevEnd = segments[i - 1][segments[i - 1].length - 1];
          const nextStart = segments[i][0];
          ctx.beginPath();
          ctx.moveTo(prevEnd.x, prevEnd.y);
          ctx.lineTo(nextStart.x, nextStart.y);
          ctx.stroke();
        }
        ctx.restore();
      }

      // X axis time ticks
      ctx.fillStyle = '#94A3B8';
      ctx.font = '11px system-ui, sans-serif';
      const startTime = formatBeijingTime(ordered[0].p.receivedAt).slice(-8);
      const endTime = formatBeijingTime(ordered[ordered.length - 1].p.receivedAt).slice(-8);
      ctx.fillText(startTime, left, height - 7);
      if (spanMs > 0 && plotW > 180) {
        const midTime = formatBeijingTime(new Date(tMin + spanMs / 2).toISOString()).slice(-8);
        ctx.fillText(midTime, left + plotW / 2 - 24, height - 7);
      }
      if (ordered.length > 1) {
        ctx.fillText(endTime, Math.max(left + 60, width - right - 52), height - 7);
      }

      const focusIdx = activeIndex !== null && activeIndex < items.length ? activeIndex : items.length - 1;
      const focus = items[focusIdx];

      if (activeIndex !== null && activeIndex < items.length) {
        ctx.save();
        ctx.strokeStyle = hexToRgba(accentColor, 0.55);
        ctx.lineWidth = 1.2;
        ctx.setLineDash([3, 3]);
        ctx.beginPath();
        ctx.moveTo(focus.x, top);
        ctx.lineTo(focus.x, top + plotH);
        ctx.stroke();
        ctx.restore();

        const tipText = `${formatSensorValue(focus.point.sensorKey, focus.point.value)}${focus.point.unit} · ${formatBeijingTime(focus.point.receivedAt).slice(-8)}`;
        ctx.font = '600 11px system-ui, sans-serif';
        const tipW = Math.min(Math.max(ctx.measureText(tipText).width + 18, 108), plotW);
        const tipH = 22;
        let tipX = focus.x - tipW / 2;
        if (tipX < left) tipX = left;
        if (tipX + tipW > width - right) tipX = width - right - tipW;
        const tipY = 2;

        ctx.fillStyle = '#0F172A';
        drawRoundedRect(ctx, tipX, tipY, tipW, tipH, 6);
        ctx.fill();
        ctx.fillStyle = '#FFFFFF';
        ctx.fillText(tipText, tipX + 9, tipY + 14.5);
      }

      ctx.fillStyle = hexToRgba(accentColor, 0.22);
      ctx.beginPath();
      ctx.arc(focus.x, focus.y, 9, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#FFFFFF';
      ctx.beginPath();
      ctx.arc(focus.x, focus.y, 5, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = accentColor;
      ctx.beginPath();
      ctx.arc(focus.x, focus.y, 3.2, 0, Math.PI * 2);
      ctx.fill();
    };

    draw();
    const observer = new ResizeObserver(() => draw());
    observer.observe(canvas);
    return () => observer.disconnect();
  }, [accentColor, activeIndex, height, points]);

  if (points.length === 0) {
    return (
      <div className="chart-empty" style={{ height }}>
        <div className="chart-empty-title">暂无趋势采样数据</div>
        <div className="chart-empty-sub">设备上报后将按真实时间戳绘制交互式曲线</div>
      </div>
    );
  }

  return (
    <div className="chart-box">
      {interactive && (
        <div className="chart-scrub-bar">
          {activePoint ? (
            <>
              <div className="chart-scrub-readout">
                <span className="dot" style={{ backgroundColor: accentColor }} />
                <strong>
                  {formatSensorValue(activePoint.sensorKey, activePoint.value)} {activePoint.unit}
                </strong>
                <span className="chart-scrub-time">{formatBeijingTime(activePoint.receivedAt).slice(-8)}</span>
                <span className="chart-scrub-quality">{qualityLabel(activePoint.quality)}</span>
              </div>
              <button
                type="button"
                className="chart-scrub-reset"
                onClick={() => {
                  setActiveIndex(null);
                  setActivePoint(null);
                }}
              >
                复位
              </button>
            </>
          ) : (
            <>
              <span className="chart-scrub-hint">按住曲线左右滑动查看任意时刻读数</span>
              <span className="chart-scrub-count">{points.length} 点</span>
            </>
          )}
        </div>
      )}
      <div className="chart-wrap">
        <canvas
          ref={canvasRef}
          className="chart-canvas"
          style={{ height, touchAction: interactive ? 'pan-y' : 'auto' }}
          onPointerDown={(e) => {
            if (!interactive) return;
            (e.currentTarget as HTMLCanvasElement).setPointerCapture?.(e.pointerId);
            pickByClientX(e.clientX);
          }}
          onPointerMove={(e) => {
            if (!interactive || e.buttons === 0) return;
            pickByClientX(e.clientX);
          }}
          onTouchStart={(e) => {
            if (!interactive || e.touches.length === 0) return;
            pickByClientX(e.touches[0].clientX);
          }}
          onTouchMove={(e) => {
            if (!interactive || e.touches.length === 0) return;
            pickByClientX(e.touches[0].clientX);
          }}
        />
      </div>
    </div>
  );
}
