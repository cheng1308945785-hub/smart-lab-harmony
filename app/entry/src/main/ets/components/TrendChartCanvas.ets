import { TelemetryPoint } from '../models/types';
import { formatBeijingTime } from '../common/config';
import { THEME } from '../common/theme';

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
          Text('设备上报后将自动绘制实时曲线')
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

    // X-axis start & end Beijing time labels
    const startTime: string = formatBeijingTime(ordered[0].receivedAt).slice(-8);
    const endTime: string = formatBeijingTime(ordered[ordered.length - 1].receivedAt).slice(-8);
    this.context.fillText(startTime, left, height - 8);
    if (ordered.length > 1) {
      this.context.fillText(endTime, Math.max(left + 64, width - right - 54), height - 8);
    }

    const stepX: number = ordered.length > 1 ? plotW / (ordered.length - 1) : 0;
    const xs: number[] = [];
    const ys: number[] = [];
    ordered.forEach((p: TelemetryPoint, idx: number) => {
      const x: number = ordered.length === 1 ? left + plotW / 2 : left + idx * stepX;
      const y: number = top + (max - p.value) / (max - min) * plotH;
      xs.push(x);
      ys.push(y);
    });

    // Soft sapphire gradient area fill
    if (ordered.length > 1) {
      const grad: CanvasGradient = this.context.createLinearGradient(0, top, 0, top + plotH);
      grad.addColorStop(0, 'rgba(0, 102, 255, 0.20)');
      grad.addColorStop(1, 'rgba(0, 102, 255, 0.01)');
      this.context.fillStyle = grad;
      this.context.beginPath();
      this.context.moveTo(xs[0], top + plotH);
      for (let i: number = 0; i < xs.length; i++) {
        this.context.lineTo(xs[i], ys[i]);
      }
      this.context.lineTo(xs[xs.length - 1], top + plotH);
      this.context.closePath();
      this.context.fill();
    }

    // Main polyline
    this.context.strokeStyle = THEME.primary;
    this.context.lineWidth = 2.6;
    this.context.lineJoin = 'round';
    this.context.lineCap = 'round';
    this.context.beginPath();
    for (let i: number = 0; i < xs.length; i++) {
      if (i === 0) {
        this.context.moveTo(xs[i], ys[i]);
      } else {
        this.context.lineTo(xs[i], ys[i]);
      }
    }
    this.context.stroke();

    // Subtle dots + highlighted latest ring
    for (let i: number = 0; i < xs.length; i++) {
      const isLast: boolean = i === xs.length - 1;
      if (isLast) {
        this.context.fillStyle = 'rgba(0, 102, 255, 0.18)';
        this.context.beginPath();
        this.context.arc(xs[i], ys[i], 8, 0, Math.PI * 2);
        this.context.fill();
        this.context.fillStyle = THEME.primary;
        this.context.beginPath();
        this.context.arc(xs[i], ys[i], 4, 0, Math.PI * 2);
        this.context.fill();
      } else if (xs.length <= 24) {
        this.context.fillStyle = '#FFFFFF';
        this.context.strokeStyle = THEME.primary;
        this.context.lineWidth = 1.8;
        this.context.beginPath();
        this.context.arc(xs[i], ys[i], 3, 0, Math.PI * 2);
        this.context.fill();
        this.context.stroke();
      }
    }
  }
}
