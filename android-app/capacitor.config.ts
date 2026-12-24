import type { CapacitorConfig } from '@capacitor/cli';
const config: CapacitorConfig = { appId: 'com.yzu.smartlab', appName: 'Smart Lab', webDir: 'dist', plugins: { CapacitorHttp: { enabled: true } }, android: { allowMixedContent: true } };
export default config;
