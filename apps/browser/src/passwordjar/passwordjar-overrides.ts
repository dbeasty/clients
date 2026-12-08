import { LogService } from "@bitwarden/common/platform/abstractions/log.service";

import { BrowserApi } from "../platform/browser/browser-api";

import { JarFillCipherPolicy } from "./jar-fill-cipher-policy";
import { JarHostClient, JarHostError, JAR_HOST_NAME, NativePort } from "./jar-host.client";
import { openPasswordJarPopout } from "./passwordjar-popout";

/** The pieces of the background that make autofill use passwordjar. */
export function createPasswordJar(logService: LogService) {
  const client = new JarHostClient(() => {
    const port = BrowserApi.connectNative(JAR_HOST_NAME);
    if (!port) {
      throw new JarHostError("disconnected", "native messaging is not available");
    }
    // Reading lastError keeps Chrome from reporting a missing host as an unhandled error.
    port.onDisconnect.addListener(() => void chrome.runtime.lastError);
    return port as unknown as NativePort;
  });
  const policy = new JarFillCipherPolicy(client, logService, (code) => {
    BrowserApi.getTabFromCurrentWindow()
      .then((tab) => openPasswordJarPopout(tab ?? undefined, code))
      .catch(() => logService.warning("[passwordjar] could not show a window"));
  });
  return {
    client,
    /** `MainBackground` overrides. */
    overrides: {
      fillCipherPolicy: () => policy,
      resolveFillCipher: policy.resolveForFill.bind(policy),
    },
  };
}
