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

      const ordered = [...points].reverse();
      let min = ordered[0].value;
      let max = min;
      for (const p of ordered) {
        if (p.value < min) min = p.value;
        if (p.value > max) max = p.value;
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

      const coords = ordered.map((p, idx) => {
        const x = ordered.length === 1 ? left + plotW / 2 : left + (idx / (ordered.length - 1)) * plotW;
        const y = top + ((max - p.value) / (max - min)) * plotH;
        return [x, y] as const;
      });

      // Area gradient fill
      const gradient = ctx.createLinearGradient(0, top, 0, top + plotH);
      gradient.addColorStop(0, 'rgba(0, 102, 255, 0.22)');
      gradient.addColorStop(1, 'rgba(0, 102, 255, 0.01)');
      ctx.fillStyle = gradient;
      ctx.beginPath();
      ctx.moveTo(coords[0][0], top + plotH);
      for (const [x, y] of coords) ctx.lineTo(x, y);
      ctx.lineTo(coords[coords.length - 1][0], top + plotH);
      ctx.closePath();
      ctx.fill();

      // Line stroke
      ctx.strokeStyle = '#0066FF';
      ctx.lineWidth = 2.6;
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      ctx.beginPath();
      coords.forEach(([x, y], idx) => {
        if (idx === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.stroke();

      // Endpoint highlight dot
      const [lastX, lastY] = coords[coords.length - 1];
      ctx.fillStyle = '#FFFFFF';
      ctx.beginPath();
      ctx.arc(lastX, lastY, 5, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#0066FF';
      ctx.lineWidth = 2.5;
      ctx.stroke();

      // X-axis first/last Beijing time labels
      ctx.fillStyle = '#94A3B8';
      ctx.font = '11px system-ui, sans-serif';
      const firstLabel = formatBeijingTime(ordered[0].receivedAt).slice(-8);
      const lastLabel = formatBeijingTime(ordered[ordered.length - 1].receivedAt).slice(-8);
      ctx.fillText(firstLabel, left, height - 8);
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
        <div className="chart-empty-sub">设备上报后将自动绘制实时曲线</div>
      </div>
    );
  }

  return (
    <div className="chart-wrap">
      <canvas ref={canvasRef} className="chart-canvas" style={{ height }} />
    </div>
  );
}
