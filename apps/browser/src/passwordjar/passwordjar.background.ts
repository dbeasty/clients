import { distinctUntilChanged, filter } from "rxjs";

import { AuthService } from "@bitwarden/common/auth/abstractions/auth.service";
import { AuthenticationStatus } from "@bitwarden/common/auth/enums/authentication-status";
import { LogService } from "@bitwarden/common/platform/abstractions/log.service";

import { BrowserApi } from "../platform/browser/browser-api";

import { JarHostClient, JarHostError } from "./jar-host.client";

/** The port name the passwordjar popup page connects with. */
export const JAR_POPUP_PORT = "passwordjar-popup";

/**
 * The popup's requests, answered in the host's own message format so the popup can use
 * {@link JarHostClient}. A port, not `sendMessage`, so the master password goes to the background
 * only. Nothing here returns a secret.
 */
export async function answerPopup(client: JarHostClient, message: any) {
  const id = message?.id;
  try {
    let result: unknown = {};
    switch (message?.type) {
      case "status":
        result = await client.status();
        break;
      case "unlock":
        await client.unlock(String(message.password ?? ""));
        break;
      case "lock":
        await client.lock();
        break;
      case "match":
        result = { items: await client.match(String(message.url ?? "")) };
        break;
      default:
        throw new JarHostError("bad_request", "not a popup request");
    }
    return { id, ok: true, result };
  } catch (error) {
    const known = error instanceof JarHostError;
    return {
      id,
      ok: false,
      error: {
        code: known ? error.code : "unexpected",
        message: known ? error.message : "unexpected error",
      },
    };
  }
}

/** Serves the popup, and locks passwordjar whenever the Bitwarden vault stops being unlocked. */
export function startPasswordJarBackground(
  client: JarHostClient,
  authService: AuthService,
  logService: LogService,
) {
  BrowserApi.addListener(chrome.runtime.onConnect, (port: chrome.runtime.Port) => {
    // A content script can open ports too: only this extension's own pages are served.
    if (port.name !== JAR_POPUP_PORT || !BrowserApi.senderIsInternal(port.sender, logService)) {
      return;
    }
    port.onMessage.addListener((message) => {
      void answerPopup(client, message).then((answer) => port.postMessage(answer));
    });
  });

  authService.activeAccountStatus$
    .pipe(
      distinctUntilChanged(),
      filter((status) => status !== AuthenticationStatus.Unlocked),
    )
    .subscribe(() => {
      if (client.connected) {
        client.lock().catch(() => logService.warning("[passwordjar] could not lock the host"));
      }
    });
}
