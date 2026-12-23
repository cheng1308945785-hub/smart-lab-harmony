import { CommandUiState, DesiredState, CommandDetail, CommandCreate } from '../models/types';
import { createCommand, fetchCommand, HttpClientError } from '../services/HttpClient';

@Component
export struct ControlView {
  @Prop deviceId: string = 'lab001';
  @State buzzerState: CommandUiState = 'idle';
  @State buzzerMsg: string = '等待操作（需收到硬件回执才变绿）';
  @State buzzerCmdId: string = '';
  @State buzzerOn: boolean = false;

  @State rgbState: CommandUiState = 'idle';
  @State rgbMsg: string = '等待操作（需收到硬件回执才变绿）';
  @State rgbCmdId: string = '';
  @State rgbOn: boolean = false;

  @State oledState: CommandUiState = 'idle';
  @State oledMsg: string = '等待操作（向 OLED 屏发送实验室提示）';
  @State oledCmdId: string = '';
  @State oledText: string = 'LAB SAFE';

  build() {
    Scroll() {
      Column({ space: 16 }) {
        Column({ space: 4 }) {
          Text('远程执行器控制（五态闭环回执）')
            .fontSize(26)
            .fontWeight(FontWeight.Bold)
            .fontColor('#0F172A');
          Text(`当前设备：${this.deviceId} · 按钮点亮绝不等于硬件已执行，必须收到板端真实回执`)
            .fontSize(13)
            .fontColor('#64748B');
        }
        .alignItems(HorizontalAlign.Start)
        .width('100%');

        GridRow({ columns: { sm: 1, md: 2, lg: 3 }, gutter: 14 }) {
          GridCol() {
            this.actuatorCard(
              'buzzer',
              '声光蜂鸣器 (PWM0)',
              this.buzzerState,
              this.buzzerMsg,
              this.buzzerCmdId,
              this.buzzerOn ? '关闭蜂鸣器' : '开启蜂鸣器'
            );
          }
          GridCol() {
            this.actuatorCard(
              'rgb',
              'RGB 告警灯 (PWM)',
              this.rgbState,
              this.rgbMsg,
              this.rgbCmdId,
              this.rgbOn ? '关闭 RGB 灯' : '开启 RGB 绿灯'
            );
          }
          GridCol() {
            Column({ space: 12 }) {
              Row() {
                Text('OLED 屏显通知 (I2C0)')
                  .fontSize(17)
                  .fontWeight(FontWeight.Bold)
                  .fontColor('#0F172A')
                  .layoutWeight(1);
                this.stateBadge(this.oledState);
              }
              .width('100%');

              TextInput({ text: this.oledText, placeholder: '输入发送至 OLED 的短文本' })
                .onChange((v: string) => {
                  this.oledText = v;
                })
                .width('100%');

              Row({ space: 8 }) {
                Button('下发屏显指令')
                  .layoutWeight(1)
                  .backgroundColor('#0A59F7')
                  .enabled(this.oledState !== 'pending')
                  .onClick(() => {
                    this.confirmSend('oled_msg');
                  });
                if (this.oledCmdId.length > 0 && this.oledState === 'timeout') {
                  Button('刷新状态')
                    .backgroundColor('#D97706')
                    .onClick(() => {
                      this.refreshSingleCommand('oled_msg', this.oledCmdId);
                    });
                }
              }
              .width('100%');

              Text(this.oledMsg)
                .fontSize(12)
                .fontColor('#475569')
                .width('100%');
            }
            .padding(18)
            .backgroundColor('#FFFFFF')
            .borderRadius(16)
            .width('100%');
          }
        }
        .width('100%');
      }
      .width('100%')
      .padding(20);
    }
    .width('100%')
    .height('100%')
    .backgroundColor('#F8FAFC');
  }

  @Builder
  actuatorCard(key: string, title: string, state: CommandUiState, msg: string, cmdId: string, btnLabel: string) {
    Column({ space: 12 }) {
      Row() {
        Text(title)
          .fontSize(17)
          .fontWeight(FontWeight.Bold)
          .fontColor('#0F172A')
          .layoutWeight(1);
        this.stateBadge(state);
      }
      .width('100%');

      Row({ space: 8 }) {
        Button(state === 'pending' ? '等待板端回执…' : btnLabel)
          .layoutWeight(1)
          .backgroundColor(state === 'succeeded' ? '#10B981' : '#0A59F7')
          .enabled(state !== 'pending')
          .onClick(() => {
            this.confirmSend(key);
          });

        if (cmdId.length > 0 && state === 'timeout') {
          Button('刷新状态')
            .backgroundColor('#D97706')
            .onClick(() => {
              this.refreshSingleCommand(key, cmdId);
            });
        }
      }
      .width('100%');

      Text(msg)
        .fontSize(12)
        .fontColor(state === 'failed' ? '#B42318' : (state === 'timeout' ? '#B45309' : '#475569'))
        .width('100%');

      if (cmdId.length > 0) {
        Text(`cmdId: ${cmdId}`)
          .fontSize(11)
          .fontColor('#94A3B8')
          .width('100%');
      }
    }
    .padding(18)
    .backgroundColor('#FFFFFF')
    .borderRadius(16)
    .width('100%');
  }

  @Builder
  stateBadge(state: CommandUiState) {
    Text(this.stateText(state))
      .fontSize(12)
      .fontWeight(FontWeight.Medium)
      .fontColor(state === 'succeeded' ? '#15803D' : (state === 'failed' ? '#B42318' : (state === 'timeout' ? '#B45309' : '#1D4ED8')))
      .backgroundColor(state === 'succeeded' ? '#DCFCE7' : (state === 'failed' ? '#FEE2E2' : (state === 'timeout' ? '#FEF3C7' : '#DBEAFE')))
      .padding({ left: 10, right: 10, top: 4, bottom: 4 })
      .borderRadius(99);
  }

  private stateText(state: CommandUiState): string {
    if (state === 'pending') return '下发中';
    if (state === 'succeeded') return '已回执成功';
    if (state === 'failed') return '执行失败';
    if (state === 'timeout') return '超时未知';
    return '就绪';
  }

  private setStatus(key: string, state: CommandUiState, msg: string, cmdId?: string): void {
    if (key === 'buzzer') {
      this.buzzerState = state;
      this.buzzerMsg = msg;
      if (cmdId !== undefined) this.buzzerCmdId = cmdId;
    } else if (key === 'rgb') {
      this.rgbState = state;
      this.rgbMsg = msg;
      if (cmdId !== undefined) this.rgbCmdId = cmdId;
    } else {
      this.oledState = state;
      this.oledMsg = msg;
      if (cmdId !== undefined) this.oledCmdId = cmdId;
    }
  }

  private confirmSend(key: string): void {
    this.getUIContext().showAlertDialog({
      title: '确认下发硬件控制指令',
      message: `确定向设备 ${this.deviceId} 的执行器 [${key}] 发送控制指令吗？`,
      primaryButton: {
        value: '确认下发',
        action: () => {
          this.send(key);
        }
      },
      secondaryButton: {
        value: '取消',
        action: () => {}
      }
    });
  }

  private async send(key: string): Promise<void> {
    let desired: DesiredState;
    if (key === 'buzzer') {
      desired = { on: !this.buzzerOn };
    } else if (key === 'rgb') {
      desired = { on: !this.rgbOn, color: '#22C55E' };
    } else {
      desired = { text: this.oledText.trim().length > 0 ? this.oledText.trim() : 'LAB SAFE' };
    }

    this.setStatus(key, 'pending', '后端已受理，正在等待板端真实回执…', '');
    try {
      const payload: CommandCreate = { actuatorKey: key, desiredState: desired, ttlSec: 15 };
      const result = await createCommand(this.deviceId, payload);
      if (result.data === null) {
        this.setStatus(key, 'failed', '后端未返回有效指令编号');
        return;
      }
      const cmdId: string = result.data.cmdId;
      this.setStatus(key, 'pending', '指令已入队 (queued)，轮询板端回执中…', cmdId);
      await this.poll(key, cmdId, 0);
    } catch (error) {
      const reason: string = error instanceof HttpClientError
        ? `[${error.apiError.code}] ${error.apiError.message}`
        : '下发失败，请确认设备在线';
      this.setStatus(key, 'failed', reason);
    }
  }

  private async poll(key: string, cmdId: string, count: number): Promise<void> {
    if (count >= 15) {
      this.setStatus(key, 'timeout', '执行结果未知，请点右侧「刷新状态」（严禁自动重发新指令）');
      return;
    }
    try {
      const result = await fetchCommand(cmdId);
      const detail: CommandDetail | null = result.data;
      if (detail !== null) {
        if (detail.status === 'succeeded') {
          if (key === 'buzzer') this.buzzerOn = !this.buzzerOn;
          if (key === 'rgb') this.rgbOn = !this.rgbOn;
          this.setStatus(key, 'succeeded', `板端已确认执行：${detail.resultMessage ?? detail.resultCode ?? 'OK'}`);
          return;
        }
        if (detail.status === 'failed' || detail.status === 'expired') {
          this.setStatus(key, 'failed', `执行未成功 (${detail.status})：${detail.resultMessage ?? '超时或设备拒绝'}`);
          return;
        }
      }
    } catch (error) {
      this.setStatus(key, 'failed', '查询回执状态失败');
      return;
    }
    setTimeout(() => {
      this.poll(key, cmdId, count + 1);
    }, 1000);
  }

  private async refreshSingleCommand(key: string, cmdId: string): Promise<void> {
    try {
      const result = await fetchCommand(cmdId);
      const detail: CommandDetail | null = result.data;
      if (detail === null) {
        return;
      }
      if (detail.status === 'succeeded') {
        this.setStatus(key, 'succeeded', `已补查到板端成功回执：${detail.resultMessage ?? 'OK'}`);
      } else if (detail.status === 'failed' || detail.status === 'expired') {
        this.setStatus(key, 'failed', `指令最终状态：${detail.status}`);
      } else {
        this.setStatus(key, 'timeout', `当前仍为 ${detail.status}，暂未收到硬件最终回执`);
      }
    } catch (error) {
      this.setStatus(key, 'timeout', '刷新状态失败，请稍后再试');
    }
  }
}
