import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { username } from "better-auth/plugins";
import { config, readSecret } from "./config.ts";
import { db } from "./db.ts";
import * as schema from "./schema.ts";

export const ipHeader = "x-tarkompanion-ip";

export const auth = betterAuth({
  appName: "Tarkompanion",
  secret: readSecret(),
  baseURL: `http://localhost:${config.port}`,
  database: drizzleAdapter(db, { provider: "sqlite", schema }),
  emailAndPassword: { enabled: true, minPasswordLength: 8 },
  plugins: [username({ minUsernameLength: 3, maxUsernameLength: 24 })],
  session: { expiresIn: 60 * 60 * 24 * 60 },
  // Friends open the site by LAN address or PC name, so the page's own address is the one to trust
  trustedOrigins: (request) => {
    const host = request?.headers.get("host");
    return host ? [`http://${host}`, `https://${host}`] : [];
  },
  rateLimit: { enabled: true, window: 60, max: 100 },
  advanced: { cookiePrefix: "webflea", ipAddress: { ipAddressHeaders: [ipHeader] } },
  telemetry: { enabled: false },
});
