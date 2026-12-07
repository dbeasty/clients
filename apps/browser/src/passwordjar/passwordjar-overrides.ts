import { LogService } from "@bitwarden/common/platform/abstractions/log.service";

import { BrowserApi } from "../platform/browser/browser-api";

import { JarFillCipherPolicy } from "./jar-fill-cipher-policy";
import { JarHostClient, JarHostError, JAR_HOST_NAME, NativePort } from "./jar-host.client";

/**
 * Off until there is an unlock screen. Set to `true` to try lookups and the badge against an
 * installed `jar-host` (the extension also needs its `nativeMessaging` permission).
 */
export const PASSWORDJAR_ENABLED = false;

/** `MainBackground` overrides that make autofill use passwordjar. */
export function passwordJarOverrides(logService: LogService) {
  const client = new JarHostClient(() => {
    const port = BrowserApi.connectNative(JAR_HOST_NAME);
    if (!port) {
      throw new JarHostError("disconnected", "native messaging is not available");
    }
    return port as unknown as NativePort;
  });
  const policy = new JarFillCipherPolicy(client, logService);
  return {
    fillCipherPolicy: () => policy,
    resolveFillCipher: policy.resolveForFill.bind(policy),
  };
}
