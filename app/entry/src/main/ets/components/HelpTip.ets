import { THEME } from '../common/theme';
import { ModalRequest } from './SmartModal';

@Component
export struct HelpTip {
  @Prop title: string = '功能说明';
  @Prop body: string = '';
  onOpenModal: ModalRequest = () => {};

  build() {
    Button('?')
      .width(22)
      .height(22)
      .padding(0)
      .fontSize(12)
      .fontWeight(FontWeight.Bold)
      .fontColor(THEME.secondary)
      .backgroundColor(THEME.muted)
      .border({ width: 1, color: THEME.line })
      .borderRadius(11)
      .onClick(() => {
        this.onOpenModal({
          title: this.title,
          message: this.body,
          confirmText: '我知道了',
          cancelText: '关闭',
          tone: 'primary'
        }, () => {});
      });
  }
}
