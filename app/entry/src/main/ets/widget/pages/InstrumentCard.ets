let storageWidget = new LocalStorage();

@Entry(storageWidget)
@Component
struct InstrumentCard {
  @LocalStorageProp('instrumentName') instrumentName: string = '高值实验仪器监测';
  @LocalStorageProp('location') location: string = '点击打开 Smart Lab';
  @LocalStorageProp('overallStatus') overallStatus: string = 'offline';
  @LocalStorageProp('statusText') statusText: string = '待同步';
  @LocalStorageProp('tempText') tempText: string = '--';
  @LocalStorageProp('humiText') humiText: string = '--';
  @LocalStorageProp('vibText') vibText: string = '--';
  @LocalStorageProp('noiseText') noiseText: string = '--';
  @LocalStorageProp('openAlarmCount') openAlarmCount: number = 0;
  @LocalStorageProp('updatedAt') updatedAt: string = '--';

  private statusColor(): string {
    if (this.overallStatus === 'alarm') return '#E11D48';
    if (this.overallStatus === 'online') return '#059669';
    return '#64748B';
  }

  private statusBg(): string {
    if (this.overallStatus === 'alarm') return '#FFF1F2';
    if (this.overallStatus === 'online') return '#ECFDF5';
    return '#F1F5F9';
  }

  @Builder
  metricCell(label: string, val: string, accent: string) {
    Column({ space: 3 }) {
      Text(label).fontSize(10).fontColor('#64748B').maxLines(1)
      Text(val).fontSize(15).fontWeight(FontWeight.Bold).fontColor(accent).maxLines(1)
    }
    .layoutWeight(1)
    .padding({ top: 7, bottom: 7, left: 6, right: 6 })
    .backgroundColor('#F8FAFC')
    .borderRadius(10)
    .alignItems(HorizontalAlign.Start)
  }

  build() {
    Column({ space: 8 }) {
      Row({ space: 8 }) {
        Row().width(8).height(24).borderRadius(4).backgroundColor('#0066FF')
        Column({ space: 1 }) {
          Text(this.instrumentName)
            .fontSize(14).fontWeight(FontWeight.Bold).fontColor('#0F172A')
            .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
          Text(this.location || 'Smart Lab 高值仪器')
            .fontSize(10).fontColor('#64748B')
            .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
        }.alignItems(HorizontalAlign.Start).layoutWeight(1)
        Text(this.statusText)
          .fontSize(10).fontWeight(FontWeight.Medium).fontColor(this.statusColor())
          .padding({ left: 8, right: 8, top: 4, bottom: 4 })
          .backgroundColor(this.statusBg()).borderRadius(99)
      }.width('100%')

      Row({ space: 6 }) {
        this.metricCell('温度', this.tempText, '#D97706')
        this.metricCell('湿度', this.humiText, '#0066FF')
        this.metricCell('震动', this.vibText, '#E11D48')
        this.metricCell('噪音', this.noiseText, '#0EA5E9')
      }.width('100%')

      Row({ space: 8 }) {
        Text(this.openAlarmCount > 0 ? `⚠ ${this.openAlarmCount} 条活跃告警 · 点击处理` : '✓ 运行正常 · 点击查看驾驶舱')
          .fontSize(11).fontWeight(FontWeight.Medium)
          .fontColor(this.openAlarmCount > 0 ? '#E11D48' : '#059669')
          .layoutWeight(1).maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
          .onClick(() => {
            postCardAction(this, {
              action: 'router',
              abilityName: 'EntryAbility',
              params: { targetTab: this.openAlarmCount > 0 ? 'alarms' : 'dashboard' }
            });
          })
        Text('同步 ' + this.updatedAt).fontSize(10).fontColor('#94A3B8')
        Text('↻')
          .fontSize(13).fontWeight(FontWeight.Bold).fontColor('#0066FF')
          .padding({ left: 6, right: 6, top: 2, bottom: 2 })
          .backgroundColor('#EBF3FF').borderRadius(8)
          .onClick(() => {
            postCardAction(this, {
              action: 'message',
              params: { msg: 'refresh' }
            });
          })
      }.width('100%').alignItems(VerticalAlign.Center)
    }
    .width('100%')
    .height('100%')
    .padding(12)
    .backgroundColor('#FFFFFF')
    .justifyContent(FlexAlign.SpaceBetween)
    .onClick(() => {
      postCardAction(this, {
        action: 'router',
        abilityName: 'EntryAbility',
        params: { targetTab: 'dashboard' }
      });
    })
  }
}
