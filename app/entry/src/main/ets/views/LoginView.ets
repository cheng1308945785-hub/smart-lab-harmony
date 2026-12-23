import { getServerUrl, setServerUrl, setAccessToken, setUserProfile } from '../common/config';
import { checkHealth, login, register, HttpClientError } from '../services/HttpClient';
import { LoginData, LoginRequest, RegisterRequest, User } from '../models/types';

@Component
export struct LoginView {
  @State username: string = 'admin';
  @State password: string = 'lab123456';
  @State displayName: string = '实验室成员';
  @State serverUrl: string = getServerUrl();
  @State registerMode: boolean = false;
  @State busy: boolean = false;
  @State message: string = '';
  @State error: string = '';
  onAuthenticated: () => void = () => {};

  build() {
    Scroll() {
      Column() {
        Column({ space: 18 }) {
          Column({ space: 6 }) {
            Text('智慧实验室监测')
              .fontSize(32)
              .fontWeight(FontWeight.Bold)
              .fontColor('#0F172A');
            Text('Smart Lab Harmony · MatePad 11.5 S (API 26.0.1)')
              .fontSize(14)
              .fontColor('#64748B');
          }
          .alignItems(HorizontalAlign.Start)
          .width('100%');

          Column({ space: 14 }) {
            Text(this.registerMode ? '注册实验室成员账号' : '登录实验室监控台')
              .fontSize(22)
              .fontWeight(FontWeight.Bold)
              .fontColor('#0F172A')
              .width('100%');

            if (this.registerMode) {
              TextInput({ text: this.displayName, placeholder: '显示姓名' })
                .onChange((v: string) => {
                  this.displayName = v;
                })
                .width('100%');
            }

            TextInput({ text: this.username, placeholder: '用户名' })
              .onChange((v: string) => {
                this.username = v;
              })
              .width('100%');

            TextInput({ text: this.password, placeholder: '密码（至少 8 位）' })
              .type(InputType.Password)
              .onChange((v: string) => {
                this.password = v;
              })
              .width('100%');

            Button(this.busy ? '处理中…' : (this.registerMode ? '注册并返回登录' : '登录监控台'))
              .width('100%')
              .height(44)
              .backgroundColor('#0A59F7')
              .enabled(!this.busy)
              .onClick(() => {
                this.submit();
              });

            Row() {
              Text(this.registerMode ? '已有账号？返回登录' : '没有账号？注册新成员')
                .fontSize(14)
                .fontColor('#0A59F7')
                .onClick(() => {
                  this.registerMode = !this.registerMode;
                  this.error = '';
                  this.message = '';
                });
              Blank();
              Text('默认管理员：admin / lab123456')
                .fontSize(12)
                .fontColor('#94A3B8');
            }
            .width('100%');

            if (this.error.length > 0) {
              Text(this.error)
                .fontSize(13)
                .fontColor('#B42318')
                .backgroundColor('#FEF3F2')
                .padding(12)
                .borderRadius(10)
                .width('100%');
            }
          }
          .width('100%')
          .padding(22)
          .backgroundColor('#FFFFFF')
          .borderRadius(20);

          Column({ space: 12 }) {
            Text('后端服务器地址（换热点无需重编译）')
              .fontSize(15)
              .fontWeight(FontWeight.Medium)
              .fontColor('#0F172A')
              .width('100%');

            TextInput({ text: this.serverUrl, placeholder: 'http://127.0.0.1:3000' })
              .type(InputType.URL)
              .onChange((v: string) => {
                this.serverUrl = v;
              })
              .width('100%');

            Row({ space: 10 }) {
              Button('保存地址')
                .layoutWeight(1)
                .backgroundColor('#334155')
                .onClick(() => {
                  this.serverUrl = this.serverUrl.trim().replace(/\/$/, '');
                  setServerUrl(this.serverUrl);
                  this.error = '';
                  this.message = `服务器地址已保存：${this.serverUrl}`;
                });
              Button('测试连通 /health')
                .layoutWeight(1)
                .backgroundColor('#0A59F7')
                .enabled(!this.busy)
                .onClick(() => {
                  this.testHealth();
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
          }
          .width('100%')
          .padding(18)
          .backgroundColor('#FFFFFF')
          .borderRadius(16);
        }
        .constraintSize({ maxWidth: 540 })
        .width('100%')
        .padding({ left: 20, right: 20, top: 36, bottom: 36 });
      }
      .width('100%')
      .alignItems(HorizontalAlign.Center);
    }
    .width('100%')
    .height('100%')
    .backgroundColor('#F1F5F9');
  }

  private async testHealth(): Promise<void> {
    this.serverUrl = this.serverUrl.trim().replace(/\/$/, '');
    setServerUrl(this.serverUrl);
    this.busy = true;
    this.error = '';
    this.message = '';
    try {
      const result = await checkHealth();
      const statusText: string = result.data?.status ?? '--';
      const modeText: string = result.data?.mode ?? '--';
      const dbText: string = result.data?.db ?? '--';
      this.message = `连通成功 · 状态 ${statusText} · 模式 ${modeText} · 数据库 ${dbText} · trace ${result.traceId}`;
    } catch (error) {
      this.error = error instanceof HttpClientError
        ? `健康检查失败 [${error.apiError.code}]：${error.apiError.message}`
        : '健康检查失败，请确认后端服务与 USB rport / 局域网已通';
    } finally {
      this.busy = false;
    }
  }

  private async submit(): Promise<void> {
    this.serverUrl = this.serverUrl.trim().replace(/\/$/, '');
    setServerUrl(this.serverUrl);
    this.busy = true;
    this.error = '';
    this.message = '';
    try {
      if (this.registerMode) {
        const req: RegisterRequest = {
          username: this.username.trim(),
          password: this.password,
          displayName: this.displayName.trim()
        };
        const result = await register(req);
        const created: User | null = result.data;
        if (created !== null) {
          this.registerMode = false;
          this.message = `账号 ${created.username} 注册成功，请直接登录`;
        }
      } else {
        const req: LoginRequest = {
          username: this.username.trim(),
          password: this.password
        };
        const result = await login(req);
        const data: LoginData | null = result.data;
        if (data !== null) {
          setAccessToken(data.accessToken);
          setUserProfile(data.user);
          this.onAuthenticated();
        }
      }
    } catch (error) {
      this.error = error instanceof HttpClientError
        ? `[${error.apiError.code}] ${error.apiError.message}`
        : '请求失败，请检查网络连接与服务器地址';
    } finally {
      this.busy = false;
    }
  }
}
