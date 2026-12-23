import { getAccessToken, clearAuth, getServerUrl, setServerUrl, getUserProfile } from '../common/config';
import { setUnauthorizedHandler, logout, checkHealth } from '../services/HttpClient';
import { User } from '../models/types';
import { LoginView } from '../views/LoginView';
import { DashboardView } from '../views/DashboardView';
import { ControlView } from '../views/ControlView';
import { ThresholdsAlarmsView } from '../views/ThresholdsAlarmsView';
import { HistoryLogsView } from '../views/HistoryLogsView';

@Component
struct AccountView {
  @State url: string = getServerUrl();
  @State user: User | null = getUserProfile();
  @State statusMsg: string = '';

  build() {
    Scroll() {
      Column({ space: 16 }) {
        Text('账号与系统设置')
          .fontSize(26)
          .fontWeight(FontWeight.Bold)
          .fontColor('#0F172A')
          .width('100%');

        Column({ space: 8 }) {
          Text(`当前用户：${this.user?.displayName ?? '--'} (${this.user?.username ?? '--'})`)
            .fontSize(16)
            .fontWeight(FontWeight.Medium)
            .fontColor('#0F172A')
            .width('100%');
          Text(`角色权限：${this.user?.role ?? '--'}`)
            .fontSize(13)
            .fontColor('#64748B')
            .width('100%');
        }
        .padding(18)
        .backgroundColor('#FFFFFF')
        .borderRadius(16)
        .width('100%');

        Column({ space: 12 }) {
          Text('后端服务器地址')
            .fontSize(16)
            .fontWeight(FontWeight.Medium)
            .fontColor('#0F172A')
            .width('100%');
          TextInput({ text: this.url, placeholder: 'http://127.0.0.1:3000' })
            .type(InputType.URL)
            .onChange((v: string) => {
              this.url = v;
            })
            .width('100%');
          Row({ space: 10 }) {
            Button('保存地址')
              .backgroundColor('#334155')
              .onClick(() => {
                this.url = this.url.trim().replace(/\/$/, '');
                setServerUrl(this.url);
                this.statusMsg = `已保存：${this.url}`;
              });
            Button('测试 /health')
              .backgroundColor('#0A59F7')
              .onClick(async () => {
                try {
                  const r = await checkHealth();
                  this.statusMsg = `连通正常 · 模式 ${r.data?.mode ?? '--'} · 数据库 ${r.data?.db ?? '--'}`;
                } catch (e) {
                  this.statusMsg = '连通测试失败，请检查地址与网络';
                }
              });
          }
          .width('100%');

          if (this.statusMsg.length > 0) {
            Text(this.statusMsg)
              .fontSize(13)
              .fontColor('#15803D')
              .width('100%');
          }
        }
        .padding(18)
        .backgroundColor('#FFFFFF')
        .borderRadius(16)
        .width('100%');

        Button('退出当前登录')
          .width(220)
          .height(44)
          .backgroundColor('#DC2626')
          .onClick(async () => {
            try {
              await logout();
            } catch (error) {
              // clear local token even if server unreachable
            }
            clearAuth();
            AppStorage.setOrCreate<string>('authState', 'unauthenticated');
          });
      }
      .alignItems(HorizontalAlign.Start)
      .constraintSize({ maxWidth: 640 })
      .width('100%')
      .padding(20);
    }
    .width('100%')
    .height('100%')
    .backgroundColor('#F8FAFC');
  }
}

@Entry
@Component
struct Index {
  @StorageLink('authState') authState: string = getAccessToken().length > 0 ? 'authenticated' : 'unauthenticated';
  @State tab: number = 0;
  @State selectedDevice: string = 'lab001';
  @State isWide: boolean = true;

  aboutToAppear(): void {
    setUnauthorizedHandler(() => {
      this.authState = 'unauthenticated';
    });
  }

  build() {
    Column() {
      if (this.authState === 'unauthenticated') {
        LoginView({
          onAuthenticated: () => {
            this.authState = 'authenticated';
          }
        });
      } else if (this.isWide) {
        Row() {
          Column({ space: 10 }) {
            Column({ space: 4 }) {
              Text('Smart Lab')
                .fontSize(22)
                .fontWeight(FontWeight.Bold)
                .fontColor('#FFFFFF');
              Text('智慧实验室监控台')
                .fontSize(12)
                .fontColor('#94A3B8');
            }
            .alignItems(HorizontalAlign.Start)
            .width('100%')
            .padding({ left: 8, bottom: 16 });

            ForEach(['实时驾驶舱', '远程控制', '阈值告警', '历史日志', '账号设置'], (name: string, index: number) => {
              Button(name)
                .width('100%')
                .height(44)
                .backgroundColor(this.tab === index ? '#0A59F7' : '#1E293B')
                .fontColor('#FFFFFF')
                .onClick(() => {
                  this.tab = index;
                });
            }, (name: string) => name);
          }
          .width(200)
          .height('100%')
          .padding(16)
          .backgroundColor('#0F172A');

          Column() {
            if (this.tab === 0) {
              DashboardView({ selectedDevice: $selectedDevice });
            } else if (this.tab === 1) {
              ControlView({ deviceId: this.selectedDevice });
            } else if (this.tab === 2) {
              ThresholdsAlarmsView({ deviceId: this.selectedDevice });
            } else if (this.tab === 3) {
              HistoryLogsView({ deviceId: this.selectedDevice });
            } else {
              AccountView();
            }
          }
          .layoutWeight(1)
          .height('100%');
        }
        .width('100%')
        .height('100%');
      } else {
        Column() {
          Column() {
            if (this.tab === 0) {
              DashboardView({ selectedDevice: $selectedDevice });
            } else if (this.tab === 1) {
              ControlView({ deviceId: this.selectedDevice });
            } else if (this.tab === 2) {
              ThresholdsAlarmsView({ deviceId: this.selectedDevice });
            } else if (this.tab === 3) {
              HistoryLogsView({ deviceId: this.selectedDevice });
            } else {
              AccountView();
            }
          }
          .layoutWeight(1)
          .width('100%');

          Row({ space: 6 }) {
            ForEach(['驾驶舱', '控制', '告警', '历史', '设置'], (name: string, index: number) => {
              Button(name)
                .layoutWeight(1)
                .height(40)
                .fontSize(12)
                .backgroundColor(this.tab === index ? '#0A59F7' : '#E2E8F0')
                .fontColor(this.tab === index ? '#FFFFFF' : '#334155')
                .onClick(() => {
                  this.tab = index;
                });
            }, (name: string) => name);
          }
          .width('100%')
          .padding(8)
          .backgroundColor('#FFFFFF');
        }
        .width('100%')
        .height('100%');
      }
    }
    .width('100%')
    .height('100%')
    .onAreaChange((_oldVal: Area, newVal: Area) => {
      const w: number = Number(newVal.width);
      if (!Number.isNaN(w) && w > 0) {
        this.isWide = w >= 720;
      }
    });
  }
}
