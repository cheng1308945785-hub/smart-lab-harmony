import { THEME } from '../common/theme';
import { FAST_ANIM, modalBackdropTransition, modalCardTransition, pressScale, touchKey } from '../common/motion';

export type ModalTone = 'primary' | 'warn' | 'critical';

export interface ModalSpec {
  title: string;
  message: string;
  confirmText: string;
  cancelText: string;
  tone: ModalTone;
}

export type ModalRequest = (spec: ModalSpec, confirm: () => void) => void;

@Component
export struct SmartModal {
  @Prop spec: ModalSpec;
  @State pressed: string = '';
  onCancel: () => void = () => {};
  onConfirm: () => void = () => {};

  private accent(): string {
    if (this.spec.tone === 'critical') return THEME.critical;
    return this.spec.tone === 'warn' ? THEME.warn : THEME.primary;
  }

  build() {
    Stack({ alignContent: Alignment.Center }) {
      Row().width('100%').height('100%').backgroundColor('rgba(15, 23, 42, 0.38)')
        .transition(modalBackdropTransition()).onClick(() => { this.onCancel(); })
      Column({ space: 16 }) {
        Row().width(36).height(5).borderRadius(THEME.pill).backgroundColor(this.accent())
        Text(this.spec.title).fontSize(21).fontWeight(FontWeight.Bold).fontColor(THEME.ink)
        Text(this.spec.message).fontSize(15).lineHeight(23).fontColor(THEME.secondary)
        Row({ space: 12 }) {
          Button(this.spec.cancelText).layoutWeight(1).height(46).borderRadius(THEME.pill)
            .backgroundColor(THEME.muted).fontColor(THEME.secondary).defaultFocus(true)
            .scale(pressScale('secondary', this.pressed === 'cancel')).animation(FAST_ANIM)
            .onTouch((e: TouchEvent) => { this.pressed = touchKey(e, 'cancel', this.pressed); })
            .onClick(() => { this.onCancel(); })
          Button(this.spec.confirmText).layoutWeight(1).height(46).borderRadius(THEME.pill)
            .backgroundColor(this.accent()).fontColor(this.spec.tone === 'warn' ? THEME.ink : THEME.surface)
            .scale(pressScale(this.spec.tone === 'critical' ? 'danger' : 'primary', this.pressed === 'confirm'))
            .animation(FAST_ANIM)
            .onTouch((e: TouchEvent) => { this.pressed = touchKey(e, 'confirm', this.pressed); })
            .onClick(() => { this.onConfirm(); })
        }.width('100%').margin({ top: 6 })
      }.width('90%').constraintSize({ maxWidth: 420 }).padding(24).alignItems(HorizontalAlign.Start)
        .backgroundColor(THEME.surface).borderRadius(24).shadow({ radius: 36, color: '#260F172A', offsetY: 12 })
        .onClick(() => {}).transition(modalCardTransition())
    }.width('100%').height('100%')
  }
}
