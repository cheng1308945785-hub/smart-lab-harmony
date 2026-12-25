import type { CapacitorConfig } from '@capacitor/cli';
const config: CapacitorConfig = { appId: 'com.yzu.smartlab', appName: '高值仪器监测', webDir: 'dist', plugins: { CapacitorHttp: { enabled: true } }, android: { allowMixedContent: true } };
export default config;
