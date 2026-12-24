import { expect, it } from "vitest";

import { describeDevice } from "../user-agent";

it.each([
  ["Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36 Edg/140.0", "Edge di Windows"],
  ["Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36", "Chrome di Android"],
  ["Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1", "Safari di iOS"],
  ["curl/8.5.0", "Perangkat tidak dikenal"],
  [null, "Perangkat tidak dikenal"]
])("%s is %s", (userAgent, expected) => expect(describeDevice(userAgent)).toBe(expected));
