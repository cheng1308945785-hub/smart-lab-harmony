import { ModalRequest } from '../components/SmartModal';
import { SPRING_ANIM, FAST_ANIM, panelExpandTransition, pressScale, touchKey } from '../common/motion';
import { getServerUrl, setServerUrl, setAccessToken, setUserProfile, clearAuth } from '../common/config';
import { checkHealth, login, register, HttpClientError } from '../services/HttpClient';
import { LoginRequest, RegisterRequest } from '../models/types';
import { THEME, BrandMark, Chip } from '../common/theme';

@Component
export struct ServerPanel {
  @Prop signedIn: boolean = false;
  @Prop locked: boolean = false;
  @State expanded: boolean = false;
  @State url: string = getServerUrl();
  @State serverUrl: string = getServerUrl();
  @State testing: boolean = false;
  @State success: boolean = false;
  @State status: string = '';

  @State pressed: string = '';
  @State tested: boolean = false;
  onOpenModal: ModalRequest = () => {};

  private save(): boolean {
    const next: string = this.url.trim().replace(/\/$/, '');
    this.tested = false;
    this.success = false;
    if (!/^https?:\/\/[^\s/?#@]+$/i.test(next)) {
      this.status = '请输入完整地址，例如 http://127.0.0.1:3000';
      return false;
    }
    if (this.signedIn && next !== this.serverUrl) {
      this.onOpenModal({ title: '切换服务器？', message: '保存新地址后需重新登录。',
        confirmText: '切换并退出', cancelText: '取消', tone: 'warn' }, () => {
        clearAuth();
        setServerUrl(next);
        AppStorage.setOrCreate<string>('authState', 'unauthenticated');
      });
      return false;
    }
    setServerUrl(next);
    this.serverUrl = getServerUrl();
    this.success = this.serverUrl === next;
    this.status = this.success ? '地址已保存' : '地址保存失败';
    return this.success;
  }

  private async test(): Promise<void> {
    if (this.url !== this.serverUrl && !this.save()) return;
    this.testing = true;
    this.status = '';
    try {
      const result = await checkHealth();
      this.success = result.data?.status === 'up' && result.data?.db === 'up';
      this.status = this.success ? '连接正常 · ' + result.data?.mode + ' · 数据库在线' : '服务或数据库异常';
      if (result.data?.mqtt?.running) {
        this.status += ' · MQTT :' + result.data.mqtt.port + ' 已就绪';
      } else if (result.data?.mqtt?.enabled) {
        this.status += ' · MQTT 未就绪';
      }
    } catch (error) {
      this.success = false;
      const errObj: Record<string, Object> = error as Record<string, Object>;
      const codeStr: string = errObj && errObj['code'] !== undefined ? ` [${String(errObj['code'])}]` : '';
      const msgStr: string = errObj && errObj['message'] ? ` ${String(errObj['message'])}` : '';
      this.status = `连接失败${codeStr}${msgStr}`.slice(0, 64);
    } finally {
      this.tested = true;
      this.testing = false;
    }
  }

  build() {
    Column({ space: 12 }) {
      Row({ space: 8 }) {
        Row().width(7).height(7).borderRadius(4)
          .backgroundColor(this.tested ? (this.success ? THEME.safe : THEME.critical) : THEME.quiet)
        Text(`服务器连接 · ${this.serverUrl}`).fontSize(13).fontColor(THEME.secondary).layoutWeight(1)
          .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
        Chip(this.expanded ? '收起 ⌃' : '展开 ⌄', THEME.primary, THEME.tint)
      }.width('100%').height(44).scale(pressScale('secondary', this.pressed === 'panel')).animation(FAST_ANIM)
        .onTouch((e: TouchEvent) => { this.pressed = touchKey(e, 'panel', this.pressed); })
        .onClick(() => {
          this.getUIContext().animateTo(SPRING_ANIM, () => { this.expanded = !this.expanded; });
        })
      if (this.expanded) {
        Column({ space: 12 }) {
          TextInput({ text: this.url, placeholder: 'https://yd.frp-cat.com:51694' }).type(InputType.URL).height(48).fontSize(15).fontColor(THEME.ink).backgroundColor(THEME.muted).borderRadius(THEME.inner)
            .enabled(!this.testing).onChange((v: string) => { this.url = v; this.status = ''; })
          Row({ space: 8 }) {
            Button('公网穿透 (HTTPS)').height(34).fontSize(12).fontColor(THEME.primary).backgroundColor(THEME.muted).layoutWeight(1)
              .onClick(() => { this.url = 'https://yd.frp-cat.com:51694'; this.status = ''; })
            Button('本机调试 (USB)').height(34).fontSize(12).fontColor(THEME.secondary).backgroundColor(THEME.muted).layoutWeight(1)
              .onClick(() => { this.url = 'http://127.0.0.1:3000'; this.status = ''; })
          }.width('100%').enabled(!this.testing)
          Row({ space: 8 }) {
            Button('保存地址').height(40).fontSize(14).fontColor(THEME.primary).backgroundColor(THEME.tint).layoutWeight(1).scale(pressScale('secondary', this.pressed === 'save')).animation(FAST_ANIM)
            .onTouch((e: TouchEvent) => { this.pressed = touchKey(e, 'save', this.pressed); })
            .onClick(() => { this.save(); })
            Button(this.testing ? '检测中…' : '测试 /health').height(40).fontSize(14).fontColor(THEME.primary).backgroundColor(THEME.tint).layoutWeight(1.3).scale(pressScale('secondary', this.pressed === 'health')).animation(FAST_ANIM)
            .onTouch((e: TouchEvent) => { this.pressed = touchKey(e, 'health', this.pressed); })
            .onClick(() => { this.test(); })
          }.width('100%').enabled(!this.testing)
          if (this.status.length > 0) {
            Chip(this.status, this.success ? THEME.safe : THEME.critical, this.success ? THEME.safeTint : THEME.criticalTint)
          }
        }.width('100%').alignItems(HorizontalAlign.Start).transition(panelExpandTransition())
      }
    }.width('100%').enabled(!this.locked).alignItems(HorizontalAlign.Start)
  }
}

@Component
export struct LoginView {
  @State pressed: string = '';
  @State username: string = '';
  @State password: string = '';
  @State displayName: string = '';
  @State registerMode: boolean = false;
  @State busy: boolean = false;
  @State message: string = '';
  @State error: string = '';
  @State wide: boolean = false;
  onAuthenticated: () => void = () => {};

  private async submit(): Promise<void> {
    this.busy = true;
    this.error = '';
    this.message = '';
    try {
      if (this.registerMode) {
        const req: RegisterRequest = { username: this.username.trim(), password: this.password,
          displayName: this.displayName.trim() };
        const created = await register(req);
        if (!created.data) throw new Error();
        this.registerMode = false;
        this.message = '账号已创建，请登录';
      } else {
        const req: LoginRequest = { username: this.username.trim(), password: this.password };
        const result = await login(req);
        if (!result.data) throw new Error();
        setAccessToken(result.data.accessToken);
        setUserProfile(result.data.user);
        this.onAuthenticated();
      }
    } catch (error) {
      this.error = error instanceof HttpClientError ? error.apiError.message : '请求失败，请检查网络与服务器地址';
    } finally {
      this.busy = false;
    }
  }

  @Builder
  hero() {
    Column({ space: 22 }) {
      BrandMark()
      Text('Smart Lab').fontSize(46).fontWeight(FontWeight.Bold).fontColor(THEME.ink)
      Text('高值实验仪器运行状态监测与告警').fontSize(21).fontColor(THEME.secondary)
      Column({ space: 10 }) {
        ForEach(['01   感知层   ·   Hi3861 环境盒 + 手机 MEMS 声振', '02   传输层   ·   MQTT 主题 ACL + 6 位码秒配',
          '03   服务层   ·   多租户隔离 + MySQL 冷热分层', '04   应用层   ·   鸿蒙平板 + 桌面卡片 + 安卓协同'], (item: string) => {
          Chip(item, THEME.secondary, THEME.surface)
        })
      }.alignItems(HorizontalAlign.Start)
      Chip('MatePad 11.5 S   ·   HarmonyOS 26.0.1 · v2.0', THEME.primary, THEME.tint)
    }.layoutWeight(1).alignItems(HorizontalAlign.Start)
  }

  build() {
    Scroll() {
      Row({ space: 32 }) {
        if (this.wide) {
          this.hero()
        }
        Column({ space: 16 }) {
          if (!this.wide) {
            Row({ space: 12 }) {
              BrandMark()
              Text('Smart Lab').fontSize(17).fontWeight(FontWeight.Bold).fontColor(THEME.ink)
            }
          }
          Text(this.registerMode ? '创建成员账号' : '登录实验室').fontSize(27).fontWeight(FontWeight.Bold).fontColor(THEME.ink)
          if (this.registerMode) {
            TextInput({ text: this.displayName, placeholder: '显示姓名' }).type(InputType.Normal).height(48).fontSize(15).fontColor(THEME.ink).backgroundColor(THEME.muted).borderRadius(THEME.inner)
              .onChange((v: string) => { this.displayName = v; })
          }
          TextInput({ text: this.username, placeholder: '用户名' }).type(InputType.Normal).height(48).fontSize(15).fontColor(THEME.ink).backgroundColor(THEME.muted).borderRadius(THEME.inner)
            .onChange((v: string) => { this.username = v; })
          TextInput({ text: this.password, placeholder: '密码（至少 8 位）' }).type(InputType.Password).height(48).fontSize(15).fontColor(THEME.ink).backgroundColor(THEME.muted).borderRadius(THEME.inner)
            .onChange((v: string) => { this.password = v; })
          if (this.error || this.message) {
            Text(this.error || this.message).fontSize(13).fontColor(this.error ? THEME.critical : THEME.safe)
          }
          Button(this.busy ? '处理中…' : (this.registerMode ? '创建账号' : '登录监控台')).height(44).fontSize(15).fontColor(THEME.surface).backgroundColor(THEME.primary).width('100%').height(50)
            .enabled(!this.busy && this.username.trim().length > 0 && this.password.length > 0)
            .scale(pressScale('primary', this.pressed === 'submit')).animation(FAST_ANIM)
            .onTouch((e: TouchEvent) => { this.pressed = touchKey(e, 'submit', this.pressed); })
            .onClick(() => { this.submit(); })
          Button(this.registerMode ? '已有账号？返回登录' : '注册新成员').height(40).fontSize(14).fontColor(THEME.primary).backgroundColor(THEME.tint).backgroundColor(THEME.surface)
            .width('100%').enabled(!this.busy)
            .scale(pressScale('secondary', this.pressed === 'register')).animation(FAST_ANIM)
            .onTouch((e: TouchEvent) => { this.pressed = touchKey(e, 'register', this.pressed); })
            .onClick(() => {
              this.registerMode = !this.registerMode;
              this.error = '';
              this.message = '';
              this.password = '';
            })
          Divider().color(THEME.line)
          ServerPanel({ locked: this.busy })
        }.width(this.wide ? '52%' : '100%').constraintSize({ maxWidth: 480 }).padding(this.wide ? 34 : 22)
          .alignItems(HorizontalAlign.Start).backgroundColor(THEME.surface).borderRadius(THEME.card).shadow(THEME.shadow)
      }.width('100%').constraintSize({ maxWidth: 1024 }).justifyContent(FlexAlign.Center).padding(20)
    }.width('100%').height('100%').backgroundColor(THEME.canvas).align(Alignment.Center)
      .onAreaChange((_old: Area, area: Area) => { this.wide = Number(area.width) >= 760; })
  }
}
