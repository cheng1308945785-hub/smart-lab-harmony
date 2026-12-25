import { TelemetryPoint } from '../models/types';
import { formatBeijingTime } from '../common/config';
import { THEME } from '../common/theme';

interface PlotPoint {
  x: number;
  y: number;
  ts: number;
  isGap: boolean;
}

@Component
export struct TrendChartCanvas {
  @Prop @Watch('onPointsChanged') points: TelemetryPoint[] = [];
  @Prop chartHeight: number = 210;
  @State private canvasWidth: number = 0;
  private settings: RenderingContextSettings = new RenderingContextSettings(true);
  private context: CanvasRenderingContext2D = new CanvasRenderingContext2D(this.settings);
  private canvasReady: boolean = false;

  onPointsChanged(): void {
    if (this.canvasReady) {
      this.draw();
    }
  }

  build() {
    Column() {
      if (this.points.length === 0) {
        Column({ space: 6 }) {
          Text('暂无趋势采样数据')
            .fontSize(14)
            .fontWeight(FontWeight.Medium)
            .fontColor(THEME.secondary);
          Text('设备上报后将按真实时间戳比例绘制实时曲线')
            .fontSize(12)
            .fontColor(THEME.quiet);
        }
        .justifyContent(FlexAlign.Center)
        .width('100%')
        .height(this.chartHeight)
        .backgroundColor(THEME.canvas)
        .borderRadius(THEME.inner);
      } else {
        Canvas(this.context)
          .width('100%')
          .height(this.chartHeight)
          .backgroundColor(THEME.canvas)
          .borderRadius(THEME.inner)
          .onAreaChange((_old: Area, area: Area) => {
            const w: number = Number(area.width);
            if (!Number.isNaN(w) && w > 0 && Math.abs(w - this.canvasWidth) > 2) {
              this.canvasWidth = w;
              if (this.canvasReady) {
                this.draw();
              }
            }
          })
          .onReady(() => {
            this.canvasReady = true;
            this.draw();
          });
      }
    }
    .width('100%')
    .borderRadius(THEME.inner)
    .clip(true);
  }

  private draw(): void {
    const width: number = this.context.width > 0 ? this.context.width : (this.canvasWidth > 0 ? this.canvasWidth : 520);
    const height: number = this.context.height > 0 ? this.context.height : this.chartHeight;
    this.context.clearRect(0, 0, width, height);
    if (this.points.length === 0) {
      return;
    }

    const ordered: TelemetryPoint[] = [];
    for (let i: number = this.points.length - 1; i >= 0; i--) {
      ordered.push(this.points[i]);
    }
    ordered.sort((a: TelemetryPoint, b: TelemetryPoint) => {
      const ta: number = Date.parse(a.receivedAt);
      const tb: number = Date.parse(b.receivedAt);
      if (Number.isNaN(ta) || Number.isNaN(tb)) return 0;
      return ta - tb;
    });

    let min: number = ordered[0].value;
    let max: number = min;
    ordered.forEach((p: TelemetryPoint) => {
      if (p.value < min) min = p.value;
      if (p.value > max) max = p.value;
    });
    if (max - min < 0.2) {
      min -= 1;
      max += 1;
    } else {
      const pad: number = (max - min) * 0.14;
      min -= pad;
      max += pad;
    }
    const mid: number = (min + max) / 2;

    const left: number = 48;
    const right: number = 18;
    const top: number = 18;
    const bottom: number = 28;
    const plotW: number = Math.max(width - left - right, 40);
    const plotH: number = Math.max(height - top - bottom, 40);

    // Subtle dashed horizontal guides
    this.context.save();
    this.context.strokeStyle = '#DCE5F2';
    this.context.lineWidth = 1;
    this.context.setLineDash([4, 4]);
    const yTicks: number[] = [0, 0.5, 1];
    yTicks.forEach((ratio: number) => {
      const y: number = top + plotH * ratio;
      this.context.beginPath();
      this.context.moveTo(left, y);
      this.context.lineTo(width - right, y);
      this.context.stroke();
    });
    this.context.restore();

    // Y-axis labels
    this.context.fillStyle = '#94A3B8';
    this.context.font = '11px sans-serif';
    this.context.fillText(max.toFixed(1), 8, top + 4);
    this.context.fillText(mid.toFixed(1), 8, top + plotH / 2 + 4);
    this.context.fillText(min.toFixed(1), 8, top + plotH + 4);

    // Time-proportional X coordinates
    const timestamps: number[] = ordered.map((p: TelemetryPoint) => Date.parse(p.receivedAt));
    const tMin: number = timestamps[0];
    const tMax: number = timestamps[timestamps.length - 1];
    const spanMs: number = (!Number.isNaN(tMin) && !Number.isNaN(tMax) && tMax > tMin) ? (tMax - tMin) : 0;

    // Median interval for honest offline gap detection
    const diffs: number[] = [];
    for (let i: number = 1; i < timestamps.length; i++) {
      const d: number = timestamps[i] - timestamps[i - 1];
      if (!Number.isNaN(d) && d > 0) diffs.push(d);
    }
    diffs.sort((a: number, b: number) => a - b);
    const medianGap: number = diffs.length > 0 ? diffs[Math.floor(diffs.length / 2)] : 5000;
    const breakThresholdMs: number = Math.max(30000, medianGap * 5);

    const startTime: string = formatBeijingTime(ordered[0].receivedAt).slice(-8);
    const endTime: string = formatBeijingTime(ordered[ordered.length - 1].receivedAt).slice(-8);
    this.context.fillText(startTime, left, height - 8);
    if (spanMs > 0) {
      const midTime: string = formatBeijingTime(new Date(tMin + spanMs / 2).toISOString()).slice(-8);
      this.context.fillText(midTime, left + plotW / 2 - 24, height - 8);
    }
    if (ordered.length > 1) {
      this.context.fillText(endTime, Math.max(left + 64, width - right - 54), height - 8);
    }

    const plotPoints: PlotPoint[] = [];
    ordered.forEach((p: TelemetryPoint, idx: number) => {
      let ratio: number = 0.5;
      if (ordered.length > 1) {
        ratio = (spanMs > 0 && !Number.isNaN(timestamps[idx]))
          ? (timestamps[idx] - tMin) / spanMs
          : idx / (ordered.length - 1);
      }
      const x: number = left + ratio * plotW;
      const y: number = top + (max - p.value) / (max - min) * plotH;
      const isGap: boolean = idx > 0 && !Number.isNaN(timestamps[idx]) && !Number.isNaN(timestamps[idx - 1])
        && (timestamps[idx] - timestamps[idx - 1]) > breakThresholdMs;
      plotPoints.push({ x, y, ts: timestamps[idx], isGap });
    });

    // Split into contiguous segments separated by offline gaps
    const segments: PlotPoint[][] = [];
    let currentSeg: PlotPoint[] = [];
    plotPoints.forEach((pt: PlotPoint) => {
      if (pt.isGap && currentSeg.length > 0) {
        segments.push(currentSeg);
        currentSeg = [];
      }
      currentSeg.push(pt);
    });
    if (currentSeg.length > 0) segments.push(currentSeg);

    const grad: CanvasGradient = this.context.createLinearGradient(0, top, 0, top + plotH);
    grad.addColorStop(0, 'rgba(0, 102, 255, 0.20)');
    grad.addColorStop(1, 'rgba(0, 102, 255, 0.01)');

    segments.forEach((seg: PlotPoint[]) => {
      if (seg.length >= 2) {
        this.context.fillStyle = grad;
        this.context.beginPath();
        this.context.moveTo(seg[0].x, top + plotH);
        seg.forEach((pt: PlotPoint) => {
          this.context.lineTo(pt.x, pt.y);
        });
        this.context.lineTo(seg[seg.length - 1].x, top + plotH);
        this.context.closePath();
        this.context.fill();

        this.context.strokeStyle = THEME.primary;
        this.context.lineWidth = 2.6;
        this.context.lineJoin = 'round';
        this.context.lineCap = 'round';
        this.context.beginPath();
        seg.forEach((pt: PlotPoint, idx: number) => {
          if (idx === 0) this.context.moveTo(pt.x, pt.y);
          else this.context.lineTo(pt.x, pt.y);
        });
        this.context.stroke();
      } else if (seg.length === 1) {
        this.context.fillStyle = THEME.primary;
        this.context.beginPath();
        this.context.arc(seg[0].x, seg[0].y, 3.5, 0, Math.PI * 2);
        this.context.fill();
      }
    });

    // Subtle dashed connector across offline gaps
    if (segments.length > 1) {
      this.context.save();
      this.context.strokeStyle = 'rgba(148, 163, 184, 0.6)';
      this.context.lineWidth = 1.4;
      this.context.setLineDash([4, 4]);
      for (let i: number = 1; i < segments.length; i++) {
        const prevEnd: PlotPoint = segments[i - 1][segments[i - 1].length - 1];
        const nextStart: PlotPoint = segments[i][0];
        this.context.beginPath();
        this.context.moveTo(prevEnd.x, prevEnd.y);
        this.context.lineTo(nextStart.x, nextStart.y);
        this.context.stroke();
      }
      this.context.restore();
    }

    // Highlight latest point
    const last: PlotPoint = plotPoints[plotPoints.length - 1];
    this.context.fillStyle = 'rgba(0, 102, 255, 0.18)';
    this.context.beginPath();
    this.context.arc(last.x, last.y, 8, 0, Math.PI * 2);
    this.context.fill();
    this.context.fillStyle = THEME.primary;
    this.context.beginPath();
    this.context.arc(last.x, last.y, 4, 0, Math.PI * 2);
    this.context.fill();
  }
}
