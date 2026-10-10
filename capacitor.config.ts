import type { CapacitorConfig } from "@capacitor/cli";
const config: CapacitorConfig = {
  appId: "cn.projectflow.workspace",
  appName: "协同办公系统",
  webDir: "dist/mobile",
  server: { androidScheme: "https" },
  plugins: {
    CapacitorHttp: { enabled: true },
    CapacitorCookies: { enabled: true },
  },
};
export default config;
