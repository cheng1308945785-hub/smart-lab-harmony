export type PressKind = 'primary' | 'secondary' | 'card' | 'danger' | 'tab';

export const SPRING_ANIM: AnimateParam = { duration: 240, curve: Curve.FastOutSlowIn };
export const FAST_ANIM: AnimateParam = { duration: 150, curve: Curve.EaseOut };

export function scaleForPress(kind: PressKind, pressed: boolean): number {
  if (!pressed) return 1.0;
  if (kind === 'primary') return 0.95;
  if (kind === 'secondary') return 0.97;
  if (kind === 'card') return 0.985;
  if (kind === 'danger') return 0.94;
  return 0.92;
}

export function opacityForPress(kind: PressKind, pressed: boolean): number {
  if (!pressed) return 1;
  if (kind === 'card') return 0.94;
  if (kind === 'tab') return 0.75;
  return kind === 'secondary' ? 0.8 : 0.88;
}

export function pressScale(kind: PressKind, pressed: boolean): ScaleOptions {
  const factor: number = scaleForPress(kind, pressed);
  return { x: factor, y: factor };
}

export function touchKey(event: TouchEvent, key: string, current: string): string {
  if (event.type === TouchType.Down) return key;
  if (event.type === TouchType.Up || event.type === TouchType.Cancel) return current === key ? '' : current;
  return current;
}

export function sceneTransition(): TransitionEffect {
  return TransitionEffect.opacity(0).combine(TransitionEffect.scale({ x: 0.98, y: 0.98 })).animation(SPRING_ANIM);
}

function slide(y: number): TransitionEffect {
  return TransitionEffect.opacity(0).combine(TransitionEffect.translate({ y })).animation(SPRING_ANIM);
}

export function tabPageTransition(): TransitionEffect {
  return slide(10);
}

export function panelExpandTransition(): TransitionEffect {
  return slide(-8);
}

export function bannerSlideTransition(): TransitionEffect {
  return slide(-24);
}

export function modalBackdropTransition(): TransitionEffect {
  return TransitionEffect.opacity(0).animation(FAST_ANIM);
}

export function modalCardTransition(): TransitionEffect {
  return TransitionEffect.opacity(0).combine(TransitionEffect.scale({ x: 0.92, y: 0.92 })).animation(SPRING_ANIM);
}
