import { Threshold, ThresholdUpdate, Alarm } from '../models/types';
import { fetchThresholds, updateThreshold, fetchAlarms, ackAlarm, HttpClientError } from '../services/HttpClient';
import { formatBeijingTime } from '../common/config';

@Component
export struct ThresholdsAlarmsView {
  @Prop deviceId: string = 'lab001';
  @State thresholds: Threshold[] = [];
  @State alarms: Alarm[] = [];
  @State filter: string = 'all';
  @State message: string = '';
  @State editSensor: string = '';
  @State editLow: string = '';
  @State editHigh: string = '';
  @State editHysteresis: string = '1';
  @State editEnabled: boolean = true;

  build() {
    Scroll() {
      Column({ space: 16 }) {
        Row() {
          Text(`阈值配置与告警中心 · ${this.deviceId}`)
            .fontSize(26)
            .fontWeight(FontWeight.Bold)
            .fontColor('#0F172A')
            .layoutWeight(1);
          Button('刷新')
            .backgroundColor('#0A59F7')
            .onClick(() => {
              this.load();
            });
        }
        .width('100%');

        if (this.message.length > 0) {
          Text(this.message)
            .fontSize(13)
            .fontColor('#15803D')
            .backgroundColor('#ECFDF3')
            .padding(12)
            .borderRadius(10)
            .width('100%');
        }

        GridRow({ columns: { sm: 1, lg: 2 }, gutter: 16 }) {
          GridCol() {
            Column({ space: 12 }) {
              Text('传感器阈值规则（乐观锁版本控制）')
                .fontSize(18)
                .fontWeight(FontWeight.Bold)
                .fontColor('#0F172A')
                .width('100%');

              ForEach(this.thresholds, (threshold: Threshold) => {
                Row({ space: 10 }) {
                  Column({ space: 4 }) {
                    Text(`${threshold.sensorKey.toUpperCase()}  ·  v${threshold.version}  ·  ${threshold.enabled ? '启用' : '停用'}`)
                      .fontSize(15)
                      .fontWeight(FontWeight.Medium)
                      .fontColor('#0F172A');
                    Text(`下限 ${threshold.lowValue ?? '--'} / 上限 ${threshold.highValue ?? '--'} / 回差 ${threshold.hysteresis}`)
                      .fontSize(12)
                      .fontColor('#64748B');
                  }
                  .alignItems(HorizontalAlign.Start)
                  .layoutWeight(1);

                  Button('编辑')
                    .backgroundColor('#334155')
                    .onClick(() => {
                      this.beginEdit(threshold);
                    });
                }
                .padding(12)
                .backgroundColor('#F8FAFC')
                .borderRadius(12)
                .width('100%');
              }, (threshold: Threshold) => `${threshold.sensorKey}-v${threshold.version}`);

              if (this.editSensor.length > 0) {
                Column({ space: 10 }) {
                  Text(`正在编辑：${this.editSensor.toUpperCase()}`)
                    .fontSize(15)
                    .fontWeight(FontWeight.Bold)
                    .fontColor('#0A59F7')
                    .width('100%');

                  Row({ space: 8 }) {
                    TextInput({ text: this.editLow, placeholder: '下限（可留空）' })
                      .layoutWeight(1)
                      .onChange((v: string) => {
                        this.editLow = v;
                      });
                    TextInput({ text: this.editHigh, placeholder: '上限（可留空）' })
                      .layoutWeight(1)
                      .onChange((v: string) => {
                        this.editHigh = v;
                      });
                    TextInput({ text: this.editHysteresis, placeholder: '回差' })
                      .layoutWeight(1)
                      .onChange((v: string) => {
                        this.editHysteresis = v;
                      });
                  }
                  .width('100%');

                  Row({ space: 10 }) {
                    Text('启用该阈值告警').fontSize(14).fontColor('#334155');
                    Toggle({ type: ToggleType.Switch, isOn: this.editEnabled })
                      .onChange((isOn: boolean) => {
                        this.editEnabled = isOn;
                      });
                    Blank();
                    Button('取消')
                      .backgroundColor('#94A3B8')
                      .onClick(() => {
                        this.editSensor = '';
                      });
                    Button('保存并下发')
                      .backgroundColor('#0A59F7')
                      .onClick(() => {
                        this.submitEdit();
                      });
                  }
                  .width('100%');
                }
                .padding(14)
                .backgroundColor('#EFF6FF')
                .borderRadius(12)
                .width('100%');
              }
            }
            .padding(18)
            .backgroundColor('#FFFFFF')
            .borderRadius(16)
            .width('100%');
          }

          GridCol() {
            Column({ space: 12 }) {
              Text('告警记录中心（状态跃迁防刷屏）')
                .fontSize(18)
                .fontWeight(FontWeight.Bold)
                .fontColor('#0F172A')
                .width('100%');

              Row({ space: 8 }) {
                ForEach(['all', 'open', 'acked', 'resolved'], (state: string) => {
                  Button(this.filterLabel(state))
                    .backgroundColor(this.filter === state ? '#0A59F7' : '#E2E8F0')
                    .fontColor(this.filter === state ? '#FFFFFF' : '#334155')
                    .onClick(() => {
                      this.filter = state;
                      this.load();
                    });
                }, (state: string) => state);
              }
              .width('100%');

              if (this.alarms.length === 0) {
                Text('当前筛选条件下无告警记录')
                  .fontSize(14)
                  .fontColor('#94A3B8')
                  .padding(24)
                  .width('100%')
                  .textAlign(TextAlign.Center);
              } else {
                ForEach(this.alarms, (alarm: Alarm) => {
                  Row({ space: 10 }) {
                    Column({ space: 4 }) {
                      Text(`[${alarm.severity.toUpperCase()}] ${alarm.sensorKey.toUpperCase()} · ${alarm.state} · 累计 ${alarm.occurrenceCount} 次`)
                        .fontSize(14)
                        .fontWeight(FontWeight.Medium)
                        .fontColor(alarm.state === 'open' ? '#B42318' : '#0F172A');
                      Text(`${alarm.message}（触发值：${alarm.triggerValue}）`)
                        .fontSize(13)
                        .fontColor('#475569');
                      Text(`首次：${formatBeijingTime(alarm.openedAt)} · 最近：${formatBeijingTime(alarm.lastSeenAt)}`)
                        .fontSize(11)
                        .fontColor('#64748B');
                    }
                    .alignItems(HorizontalAlign.Start)
                    .layoutWeight(1);

                    if (alarm.state === 'open') {
                      Button('确认 Ack')
                        .backgroundColor('#D97706')
                        .onClick(() => {
                          this.ack(alarm.alarmId);
                        });
                    }
                  }
                  .padding(12)
                  .backgroundColor('#F8FAFC')
                  .borderRadius(12)
                  .width('100%');
                }, (alarm: Alarm) => `${alarm.alarmId}-${alarm.state}-${alarm.occurrenceCount}`);
              }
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
    .backgroundColor('#F8FAFC')
    .onAppear(() => {
      this.load();
    });
  }

  private filterLabel(state: string): string {
    if (state === 'open') return '活跃';
    if (state === 'acked') return '已确认';
    if (state === 'resolved') return '已恢复';
    return '全部';
  }

  private beginEdit(threshold: Threshold): void {
    this.editSensor = threshold.sensorKey;
    this.editLow = threshold.lowValue === null ? '' : String(threshold.lowValue);
    this.editHigh = threshold.highValue === null ? '' : String(threshold.highValue);
    this.editHysteresis = String(threshold.hysteresis);
    this.editEnabled = threshold.enabled;
  }

  private async submitEdit(): Promise<void> {
    const existing: Threshold | undefined = this.thresholds.find((t: Threshold) => t.sensorKey === this.editSensor);
    const lowParsed: number | null = this.editLow.trim().length === 0 ? null : Number(this.editLow.trim());
    const highParsed: number | null = this.editHigh.trim().length === 0 ? null : Number(this.editHigh.trim());
    const hystParsed: number = Number(this.editHysteresis.trim());

    if ((lowParsed !== null && Number.isNaN(lowParsed)) || (highParsed !== null && Number.isNaN(highParsed)) || Number.isNaN(hystParsed) || hystParsed < 0) {
      this.message = '请输入合法的数字阈值与非负回差';
      return;
    }

    const payload: ThresholdUpdate = {
      lowValue: lowParsed,
      highValue: highParsed,
      hysteresis: hystParsed,
      debounceSamples: existing?.debounceSamples ?? 3,
      cooldownSeconds: existing?.cooldownSeconds ?? 60,
      enabled: this.editEnabled
    };

    try {
      const res = await updateThreshold(this.deviceId, this.editSensor, payload);
      this.editSensor = '';
      this.message = `阈值已保存并递增至 v${res.data?.version ?? '--'}`;
      await this.load();
    } catch (error) {
      this.message = error instanceof HttpClientError ? `保存失败：${error.apiError.message}` : '保存阈值失败';
    }
  }

  private async load(): Promise<void> {
    try {
      const t = await fetchThresholds(this.deviceId);
      this.thresholds = t.data ?? [];
      const a = await fetchAlarms(this.deviceId, this.filter === 'all' ? undefined : this.filter);
      this.alarms = a.data ?? [];
    } catch (error) {
      this.message = '加载阈值或告警失败';
    }
  }

  private async ack(id: number): Promise<void> {
    try {
      await ackAlarm(id);
      this.message = `告警 #${id} 已确认 (acked)`;
      await this.load();
    } catch (error) {
      this.message = '确认告警失败';
    }
  }
}
