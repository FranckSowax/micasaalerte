import { describe, expect, it } from "vitest";
import { isInAppBrowser, openInChromeUrl } from "./browser-env";

const FB = "Mozilla/5.0 (Linux; Android 13; SM-A135F; wv) AppleWebKit/537.36 Chrome/120.0 Mobile Safari/537.36 [FB_IAB/FB4A;FBAV/440.0]";
const TIKTOK_IOS = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 musical_ly_32.0 BytedanceWebview/d8a21c6";
const CHROME = "Mozilla/5.0 (Linux; Android 13; SM-A135F) AppleWebKit/537.36 Chrome/120.0 Mobile Safari/537.36";
const SAFARI = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile/15E148 Safari/604.1";

describe("navigateur intégré", () => {
  it("reconnaît Facebook et TikTok, pas Chrome ni Safari", () => {
    expect([FB, TIKTOK_IOS, CHROME, SAFARI].map(isInAppBrowser)).toEqual([true, true, false, false]);
  });

  it("rouvre dans Chrome sur Android seulement", () => {
    expect(openInChromeUrl(FB, "https://exemple.test/signup?a=1")).toBe("intent://exemple.test/signup?a=1#Intent;scheme=https;package=com.android.chrome;end");
    expect(openInChromeUrl(TIKTOK_IOS, "https://exemple.test/signup")).toBeNull();
  });
});
