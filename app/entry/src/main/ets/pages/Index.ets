import { getServerUrl, setServerUrl } from '../common/config';
import { checkHealth, fetchLatestSensor } from '../services/HttpClient';

@Entry
@Component
struct Index {
  @State serverUrl: string = getServerUrl();
  @State loading: boolean = false;
  @State busyAction: string = '';
  @State healthText: string = '尚未测试';
  @State sensorText: string = '尚未拉取';
  @State errorText: string = '';

  private formatError(error: Object): string {
    if (error instanceof Error) {
      return error.message;
    }
    try {
      return JSON.stringify(error);
    } catch {
      return String(error);
    }
  }

  private async testHealth(): Promise<void> {
    this.loading = true;
    this.busyAction = 'health';
    this.errorText = '';
    try {
      const result = await checkHealth(this.serverUrl.trim());
      this.healthText = `HTTP ${result.statusCode} · ${result.ok ? '成功' : '服务返回失败'}\n状态：${result.data.status}\n模式：${result.data.mode}\n数据库：${result.data.db}\n服务时间：${result.serverTime || '未提供'}\nTrace ID：${result.traceId || '未提供'}`;
    } catch (error) {
      this.errorText = `健康检查失败：${this.formatError(error as Object)}`;
      this.healthText = '请求未完成';
    } finally {
      this.loading = false;
      this.busyAction = '';
    }
  }

  private async loadSensor(): Promise<void> {
    this.loading = true;
    this.busyAction = 'sensor';
    this.errorText = '';
    try {
      const result = await fetchLatestSensor(this.serverUrl.trim(), 'lab001');
      this.sensorText = `HTTP ${result.statusCode}\n设备：${result.deviceId}\n温度：${result.temperatureC} °C\n湿度：${result.humidityPct} %\n采样时间：${result.sampledAt}`;
    } catch (error) {
      this.errorText = `实时数据请求失败：${this.formatError(error as Object)}`;
      this.sensorText = '请求未完成';
    } finally {
      this.loading = false;
      this.busyAction = '';
    }
  }

  private saveAddress(): void {
    const value: string = this.serverUrl.trim().replace(/\/$/, '');
    this.serverUrl = value;
    setServerUrl(value);
    this.errorText = '';
  }

  build() {
    Scroll() {
      Column({ space: 16 }) {
        Column({ space: 6 }) {
          Text($r('app.string.app_name')).fontSize(28).fontWeight(FontWeight.Bold).fontColor('#172033');
          Text($r('app.string.m0_subtitle')).fontSize(14).fontColor('#64748B');
        }
        .alignItems(HorizontalAlign.Start)
        .width('100%')
        .padding({ bottom: 8 });

        Column({ space: 10 }) {
          Text('Mock 服务地址').fontSize(16).fontWeight(FontWeight.Medium).fontColor('#172033');
          Row({ space: 10 }) {
            TextInput({ text: this.serverUrl, placeholder: 'http://主机IP:3000' })
              .type(InputType.URL)
              .layoutWeight(1)
              .onChange((value: string) => { this.serverUrl = value; });
            Button('保存地址').onClick(() => this.saveAddress());
          }
          .width('100%');
          Text('默认地址为 http://10.135.12.68:3000，修改后会保存在本机。')
            .fontSize(12).fontColor('#64748B').width('100%');
        }
        .width('100%')
        .padding(16)
        .backgroundColor('#FFFFFF')
        .borderRadius(16);

        Column({ space: 10 }) {
          Button(this.busyAction === 'health' ? '正在测试…' : '测试连通 (/health)')
            .width('100%').enabled(!this.loading).onClick(() => { this.testHealth(); });
          Text(this.healthText).fontSize(14).fontColor('#334155').width('100%');
        }
        .width('100%')
        .padding(16)
        .backgroundColor('#FFFFFF')
        .borderRadius(16);

        Column({ space: 10 }) {
          Button(this.busyAction === 'sensor' ? '正在拉取…' : '拉取实时数据 (/api/sensor/latest)')
            .width('100%').enabled(!this.loading).onClick(() => { this.loadSensor(); });
          Text(this.sensorText).fontSize(14).fontColor('#334155').width('100%');
        }
        .width('100%')
        .padding(16)
        .backgroundColor('#FFFFFF')
        .borderRadius(16);

        if (this.errorText.length > 0) {
          Text(this.errorText)
            .fontSize(13).fontColor('#B42318').width('100%')
            .padding(14).backgroundColor('#FEF3F2').borderRadius(12);
        }
      }
      .width('100%')
      .padding({ left: 20, right: 20, top: 28, bottom: 28 });
    }
    .width('100%')
    .height('100%')
    .backgroundColor('#F3F6FA');
  }
}
