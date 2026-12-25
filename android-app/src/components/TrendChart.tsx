import React, { useEffect, useRef } from 'react';
import { formatBeijingTime } from '../config';
import type { TelemetryPoint } from '../types';

export function TrendChart({ points, height = 210 }: { points: TelemetryPoint[]; height?: number }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || points.length === 0) return;

    const draw = () => {
      const width = canvas.clientWidth || 320;
      const dpr = Math.min(window.devicePixelRatio || 1, 3);
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);

      // Sort strictly ascending by actual timestamp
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
        const pad = (max - min) * 0.14;
        min -= pad;
        max += pad;
      }
      const mid = (min + max) / 2;

      const left = 48;
      const right = 18;
      const top = 18;
      const bottom = 28;
      const plotW = Math.max(width - left - right, 40);
      const plotH = Math.max(height - top - bottom, 40);

      // Dashed horizontal guide lines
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

      // Y-axis labels
      ctx.fillStyle = '#94A3B8';
      ctx.font = '11px system-ui, sans-serif';
      ctx.fillText(max.toFixed(1), 8, top + 4);
      ctx.fillText(mid.toFixed(1), 8, top + plotH / 2 + 4);
      ctx.fillText(min.toFixed(1), 8, top + plotH + 4);

      // Time-proportional X coordinates (honestly exposes offline gaps!)
      const tMin = ordered[0].ts;
      const tMax = ordered[ordered.length - 1].ts;
      const spanMs = Number.isFinite(tMin) && Number.isFinite(tMax) ? Math.max(tMax - tMin, 0) : 0;

      // Detect median interval to break line segments on large offline gaps (> 5x median & > 30s)
      const diffs: number[] = [];
      for (let i = 1; i < ordered.length; i++) {
        const d = ordered[i].ts - ordered[i - 1].ts;
        if (Number.isFinite(d) && d > 0) diffs.push(d);
      }
      diffs.sort((a, b) => a - b);
      const medianGap = diffs.length > 0 ? diffs[Math.floor(diffs.length / 2)] : 5000;
      const breakThresholdMs = Math.max(30_000, medianGap * 5);

      const coords = ordered.map((item, idx) => {
        let ratio = 0.5;
        if (ordered.length > 1) {
          ratio = spanMs > 0 && Number.isFinite(item.ts)
            ? (item.ts - tMin) / spanMs
            : idx / (ordered.length - 1);
        }
        const x = left + ratio * plotW;
        const y = top + ((max - item.p.value) / (max - min)) * plotH;
        const isGap = idx > 0 && Number.isFinite(item.ts) && Number.isFinite(ordered[idx - 1].ts)
          && item.ts - ordered[idx - 1].ts > breakThresholdMs;
        return { x, y, isGap };
      });

      // Split into contiguous segments separated by offline gaps
      const segments: Array<Array<{ x: number; y: number }>> = [];
      let currentSeg: Array<{ x: number; y: number }> = [];
      for (const pt of coords) {
        if (pt.isGap && currentSeg.length > 0) {
          segments.push(currentSeg);
          currentSeg = [];
        }
        currentSeg.push({ x: pt.x, y: pt.y });
      }
      if (currentSeg.length > 0) segments.push(currentSeg);

      // Area gradient fill per contiguous segment
      const gradient = ctx.createLinearGradient(0, top, 0, top + plotH);
      gradient.addColorStop(0, 'rgba(0, 102, 255, 0.22)');
      gradient.addColorStop(1, 'rgba(0, 102, 255, 0.01)');

      for (const seg of segments) {
        if (seg.length >= 2) {
          ctx.fillStyle = gradient;
          ctx.beginPath();
          ctx.moveTo(seg[0].x, top + plotH);
          for (const pt of seg) ctx.lineTo(pt.x, pt.y);
          ctx.lineTo(seg[seg.length - 1].x, top + plotH);
          ctx.closePath();
          ctx.fill();

          ctx.strokeStyle = '#0066FF';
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
          ctx.fillStyle = '#0066FF';
          ctx.beginPath();
          ctx.arc(seg[0].x, seg[0].y, 3.5, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      // Draw subtle dashed bridge across offline gaps so gaps are visibly honest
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

      // Endpoint highlight dot
      const last = coords[coords.length - 1];
      ctx.fillStyle = '#FFFFFF';
      ctx.beginPath();
      ctx.arc(last.x, last.y, 5, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#0066FF';
      ctx.lineWidth = 2.5;
      ctx.stroke();

      // X-axis first / mid / last Beijing time labels
      ctx.fillStyle = '#94A3B8';
      ctx.font = '11px system-ui, sans-serif';
      const firstLabel = formatBeijingTime(ordered[0].p.receivedAt).slice(-8);
      const lastLabel = formatBeijingTime(ordered[ordered.length - 1].p.receivedAt).slice(-8);
      ctx.fillText(firstLabel, left, height - 8);
      if (spanMs > 0) {
        const midLabel = formatBeijingTime(new Date(tMin + spanMs / 2).toISOString()).slice(-8);
        const midW = ctx.measureText(midLabel).width;
        ctx.fillText(midLabel, left + plotW / 2 - midW / 2, height - 8);
      }
      const lastTextW = ctx.measureText(lastLabel).width;
      ctx.fillText(lastLabel, Math.max(left + 64, width - right - lastTextW), height - 8);
    };

    draw();
    const ro = new ResizeObserver(draw);
    ro.observe(canvas);
    return () => ro.disconnect();
  }, [points, height]);

  if (points.length === 0) {
    return (
      <div className="chart-empty" style={{ height }}>
        <div className="chart-empty-title">暂无趋势采样数据</div>
        <div className="chart-empty-sub">设备上报后将按真实时间戳比例绘制实时曲线</div>
      </div>
    );
  }

  return (
    <div className="chart-wrap">
      <canvas ref={canvasRef} className="chart-canvas" style={{ height }} />
    </div>
  );
}
