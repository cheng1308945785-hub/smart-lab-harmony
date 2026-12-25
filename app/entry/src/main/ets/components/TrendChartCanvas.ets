import { TelemetryPoint } from '../models/types';
import { formatBeijingTime } from '../common/config';
import { THEME, qualityLabel } from '../common/theme';

interface PlotPoint {
  x: number;
  y: number;
  ts: number;
  isGap: boolean;
  point: TelemetryPoint;
}

@Component
export struct TrendChartCanvas {
  @Prop @Watch('onPointsChanged') points: TelemetryPoint[] = [];
  @Prop chartHeight: number = 220;
  @Prop accentColor: string = THEME.primary;
  @Prop interactive: boolean = true;
  @State private canvasWidth: number = 0;
  @State private activeIndex: number = -1;
  @State private activeText: string = '';
  @State private activeTime: string = '';
  @State private activeQuality: string = '';
  private settings: RenderingContextSettings = new RenderingContextSettings(true);
  private context: CanvasRenderingContext2D = new CanvasRenderingContext2D(this.settings);
  private canvasReady: boolean = false;
  private cachedPlotPoints: PlotPoint[] = [];

  onPointsChanged(): void {
    this.activeIndex = -1;
    this.activeText = '';
    this.activeTime = '';
    this.activeQuality = '';
    if (this.canvasReady) {
      this.draw();
    }
  }

  private hexToRgba(hex: string, alpha: number): string {
    const clean: string = hex.replace('#', '');
    if (clean.length !== 6) return `rgba(0, 102, 255, ${alpha})`;
    const r: number = parseInt(clean.slice(0, 2), 16);
    const g: number = parseInt(clean.slice(2, 4), 16);
    const b: number = parseInt(clean.slice(4, 6), 16);
    if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)) return `rgba(0, 102, 255, ${alpha})`;
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
  }

  private formatPointValue(p: TelemetryPoint): string {
    if (p.sensorKey === 'vib') return `${p.value.toFixed(2)} ${p.unit}`;
    if (p.sensorKey === 'temp' || p.sensorKey === 'humi') return `${p.value.toFixed(1)} ${p.unit}`;
    return `${Math.round(p.value)} ${p.unit}`;
  }

  private pickNearestByX(touchX: number): void {
    if (!this.interactive || this.cachedPlotPoints.length === 0) return;
    let bestIdx: number = 0;
    let bestDist: number = Math.abs(this.cachedPlotPoints[0].x - touchX);
    for (let i: number = 1; i < this.cachedPlotPoints.length; i++) {
      const dist: number = Math.abs(this.cachedPlotPoints[i].x - touchX);
      if (dist < bestDist) {
        bestDist = dist;
        bestIdx = i;
      }
    }
    if (bestIdx !== this.activeIndex) {
      this.activeIndex = bestIdx;
      const picked: TelemetryPoint = this.cachedPlotPoints[bestIdx].point;
      this.activeText = this.formatPointValue(picked);
      this.activeTime = formatBeijingTime(picked.receivedAt);
      this.activeQuality = qualityLabel(picked.quality);
      this.draw();
    }
  }

  private clearActive(): void {
    if (this.activeIndex === -1) return;
    this.activeIndex = -1;
    this.activeText = '';
    this.activeTime = '';
    this.activeQuality = '';
    this.draw();
  }

  build() {
    Column({ space: 8 }) {
      if (this.interactive && this.points.length > 0) {
        Row({ space: 8 }) {
          if (this.activeIndex >= 0 && this.activeText.length > 0) {
            Row({ space: 8 }) {
              Row().width(8).height(8).borderRadius(4).backgroundColor(this.accentColor)
              Text(this.activeText).fontSize(14).fontWeight(FontWeight.Bold).fontColor(THEME.ink)
              Text(this.activeTime).fontSize(12).fontColor(THEME.secondary)
              Text(this.activeQuality).fontSize(11).fontWeight(FontWeight.Medium).fontColor(THEME.safe)
                .padding({ left: 8, right: 8, top: 2, bottom: 2 }).backgroundColor(THEME.safeTint).borderRadius(THEME.pill)
            }.layoutWeight(1)
            Text('复位').fontSize(12).fontWeight(FontWeight.Medium).fontColor(THEME.primary)
              .padding({ left: 10, right: 10, top: 4, bottom: 4 }).backgroundColor(THEME.tint).borderRadius(THEME.pill)
              .onClick(() => { this.clearActive(); })
          } else {
            Text('按住曲线左右滑动，可查看任意时刻精确采样值')
              .fontSize(12).fontColor(THEME.quiet).layoutWeight(1)
            Text(`${this.points.length} 个采样点`).fontSize(12).fontColor(THEME.secondary)
          }
        }.width('100%').padding({ left: 12, right: 12, top: 6, bottom: 6 })
          .backgroundColor(THEME.canvas).borderRadius(10)
      }

      if (this.points.length === 0) {
        Column({ space: 6 }) {
          Text('暂无趋势采样数据')
            .fontSize(14)
            .fontWeight(FontWeight.Medium)
            .fontColor(THEME.secondary);
          Text('设备上报后将按真实时间戳比例绘制交互式曲线')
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
          })
          .onTouch((e: TouchEvent) => {
            if (!this.interactive || e.touches.length === 0) return;
            if (e.type === TouchType.Down || e.type === TouchType.Move) {
              this.pickNearestByX(e.touches[0].x);
            }
          })
          .gesture(
            PanGesture({ direction: PanDirection.Horizontal, distance: 2 })
              .onActionStart((event: GestureEvent) => {
                if (this.interactive && event.fingerList.length > 0) {
                  this.pickNearestByX(event.fingerList[0].localX);
                }
              })
              .onActionUpdate((event: GestureEvent) => {
                if (this.interactive && event.fingerList.length > 0) {
                  this.pickNearestByX(event.fingerList[0].localX);
                }
              })
          );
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
      this.cachedPlotPoints = [];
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
      const pad: number = (max - min) * 0.16;
      min -= pad;
      max += pad;
    }
    const mid: number = (min + max) / 2;

    const left: number = 48;
    const right: number = 18;
    const top: number = 22;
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
      plotPoints.push({ x, y, ts: timestamps[idx], isGap, point: p });
    });
    this.cachedPlotPoints = plotPoints;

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
    grad.addColorStop(0, this.hexToRgba(this.accentColor, 0.22));
    grad.addColorStop(1, this.hexToRgba(this.accentColor, 0.01));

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

        this.context.strokeStyle = this.accentColor;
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
        this.context.fillStyle = this.accentColor;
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

    // Highlight active scrubbed point or latest point
    const focusIdx: number = (this.activeIndex >= 0 && this.activeIndex < plotPoints.length)
      ? this.activeIndex
      : plotPoints.length - 1;
    const focus: PlotPoint = plotPoints[focusIdx];

    if (this.activeIndex >= 0 && this.activeIndex < plotPoints.length) {
      // Vertical crosshair
      this.context.save();
      this.context.strokeStyle = this.hexToRgba(this.accentColor, 0.55);
      this.context.lineWidth = 1.2;
      this.context.setLineDash([3, 3]);
      this.context.beginPath();
      this.context.moveTo(focus.x, top);
      this.context.lineTo(focus.x, top + plotH);
      this.context.stroke();
      this.context.restore();

      // Floating dark tooltip pill inside canvas
      const tipText: string = `${this.formatPointValue(focus.point)} · ${formatBeijingTime(focus.point.receivedAt).slice(-8)}`;
      this.context.font = 'bold 11px sans-serif';
      const measuredW: number = this.context.measureText(tipText).width;
      const tipW: number = Math.min(Math.max(measuredW + 18, 108), plotW);
      const tipH: number = 22;
      let tipX: number = focus.x - tipW / 2;
      if (tipX < left) tipX = left;
      if (tipX + tipW > width - right) tipX = width - right - tipW;
      const tipY: number = 2;
      const r: number = 6;

      this.context.fillStyle = '#0F172A';
      this.context.beginPath();
      this.context.moveTo(tipX + r, tipY);
      this.context.lineTo(tipX + tipW - r, tipY);
      this.context.arcTo(tipX + tipW, tipY, tipX + tipW, tipY + r, r);
      this.context.lineTo(tipX + tipW, tipY + tipH - r);
      this.context.arcTo(tipX + tipW, tipY + tipH, tipX + tipW - r, tipY + tipH, r);
      this.context.lineTo(tipX + r, tipY + tipH);
      this.context.arcTo(tipX, tipY + tipH, tipX, tipY + tipH - r, r);
      this.context.lineTo(tipX, tipY + r);
      this.context.arcTo(tipX, tipY, tipX + r, tipY, r);
      this.context.closePath();
      this.context.fill();
      this.context.fillStyle = '#FFFFFF';
      this.context.fillText(tipText, tipX + 9, tipY + 14.5);
    }

    this.context.fillStyle = this.hexToRgba(this.accentColor, 0.22);
    this.context.beginPath();
    this.context.arc(focus.x, focus.y, 9, 0, Math.PI * 2);
    this.context.fill();
    this.context.fillStyle = '#FFFFFF';
    this.context.beginPath();
    this.context.arc(focus.x, focus.y, 5, 0, Math.PI * 2);
    this.context.fill();
    this.context.fillStyle = this.accentColor;
    this.context.beginPath();
    this.context.arc(focus.x, focus.y, 3.2, 0, Math.PI * 2);
    this.context.fill();
  }
}
