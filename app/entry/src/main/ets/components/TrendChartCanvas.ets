import { TelemetryPoint } from '../models/types';

@Component
export struct TrendChartCanvas {
  @Prop @Watch('onPointsChanged') points: TelemetryPoint[] = [];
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
        Text('暂无历史采样数据')
          .fontSize(14)
          .fontColor('#94A3B8')
          .height(190)
          .width('100%')
          .textAlign(TextAlign.Center);
      } else {
        Canvas(this.context)
          .width('100%')
          .height(190)
          .backgroundColor('#F8FAFC')
          .onReady(() => {
            this.canvasReady = true;
            this.draw();
          });
      }
    }
    .width('100%')
    .borderRadius(12)
    .clip(true);
  }

  private draw(): void {
    const width: number = this.context.width > 0 ? this.context.width : 640;
    const height: number = this.context.height > 0 ? this.context.height : 190;
    this.context.clearRect(0, 0, width, height);
    if (this.points.length === 0) {
      return;
    }

    // Backend returns newest-first; reverse for chronological left-to-right chart
    const ordered: TelemetryPoint[] = [];
    for (let i: number = this.points.length - 1; i >= 0; i--) {
      ordered.push(this.points[i]);
    }

    this.context.strokeStyle = '#E2E8F0';
    this.context.lineWidth = 1;
    for (let i: number = 1; i < 5; i++) {
      const y: number = (height - 24) * i / 5;
      this.context.beginPath();
      this.context.moveTo(12, y);
      this.context.lineTo(width - 12, y);
      this.context.stroke();
    }

    let min: number = ordered[0].value;
    let max: number = min;
    ordered.forEach((point: TelemetryPoint) => {
      min = Math.min(min, point.value);
      max = Math.max(max, point.value);
    });
    if (min === max) {
      min -= 1;
      max += 1;
    }

    this.context.fillStyle = '#64748B';
    this.context.font = '12px sans-serif';
    this.context.fillText(max.toFixed(1), 10, 16);
    this.context.fillText(min.toFixed(1), 10, height - 8);

    const plotLeft: number = 50;
    const plotWidth: number = Math.max(width - 68, 40);
    const stepX: number = ordered.length > 1 ? plotWidth / (ordered.length - 1) : 0;

    this.context.strokeStyle = '#0A59F7';
    this.context.lineWidth = 3;
    this.context.beginPath();
    ordered.forEach((point: TelemetryPoint, index: number) => {
      const x: number = ordered.length === 1 ? plotLeft + plotWidth / 2 : plotLeft + index * stepX;
      const y: number = 20 + (max - point.value) / (max - min) * (height - 40);
      if (index === 0) {
        this.context.moveTo(x, y);
      } else {
        this.context.lineTo(x, y);
      }
    });
    this.context.stroke();

    this.context.fillStyle = '#0A59F7';
    ordered.forEach((point: TelemetryPoint, index: number) => {
      const x: number = ordered.length === 1 ? plotLeft + plotWidth / 2 : plotLeft + index * stepX;
      const y: number = 20 + (max - point.value) / (max - min) * (height - 40);
      this.context.beginPath();
      this.context.arc(x, y, 4, 0, Math.PI * 2);
      this.context.fill();
    });
  }
}
