import { CommonModule } from "@angular/common";
import {
  ChangeDetectionStrategy,
  Component,
  inject,
  OnDestroy,
  OnInit,
  signal,
} from "@angular/core";
import { FormControl, ReactiveFormsModule } from "@angular/forms";
import { ActivatedRoute } from "@angular/router";

import { JslibModule } from "@bitwarden/angular/jslib.module";
import {
  ButtonModule,
  CalloutModule,
  FormFieldModule,
  IconButtonModule,
  ItemModule,
  SectionComponent,
  SectionHeaderComponent,
  TypographyModule,
} from "@bitwarden/components";

import { BrowserApi } from "../../platform/browser/browser-api";
import BrowserPopupUtils from "../../platform/browser/browser-popup-utils";
import { PopupHeaderComponent } from "../../platform/popup/layout/popup-header.component";
import { PopupPageComponent } from "../../platform/popup/layout/popup-page.component";
import { JAR_ID_PREFIX } from "../jar-cipher";
import { JarHostClient, JarHostError, JarItem, NativePort } from "../jar-host.client";
import { JAR_POPUP_PORT } from "../passwordjar.background";

type View = "loading" | "permission" | "unreachable" | "ready";

const MESSAGES: Record<string, string> = {
  locked: "passwordJarErrorLocked",
  wrong_password: "passwordJarErrorWrongPassword",
  wrong_page: "passwordJarErrorWrongPage",
  insecure_page: "passwordJarErrorInsecurePage",
  unsupported_page: "passwordJarErrorUnsupportedPage",
  rotating: "passwordJarErrorRotating",
  unavailable: "passwordJarErrorUnavailable",
  stale: "passwordJarErrorStale",
  not_filled: "passwordJarErrorNotFilled",
};

/** Unlock and lock the passwordjar host, and fill one of its logins for the current tab. */
@Component({
  selector: "app-passwordjar",
  templateUrl: "passwordjar.component.html",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    CommonModule,
    JslibModule,
    ReactiveFormsModule,
    PopupPageComponent,
    PopupHeaderComponent,
    ButtonModule,
    CalloutModule,
    FormFieldModule,
    IconButtonModule,
    ItemModule,
    SectionComponent,
    SectionHeaderComponent,
    TypographyModule,
  ],
})
export class PasswordJarComponent implements OnInit, OnDestroy {
  private readonly route = inject(ActivatedRoute);

  protected readonly view = signal<View>("loading");
  protected readonly locked = signal(true);
  protected readonly busy = signal(false);
  protected readonly items = signal<JarItem[]>([]);
  /** An i18n key. */
  protected readonly error = signal<string | undefined>(undefined);
  protected readonly filled = signal(false);
  protected readonly password = new FormControl("", { nonNullable: true });
  protected readonly installCommand = `jar-host install --browser chrome --extension-id ${chrome.runtime.id}`;

  /** The tab fills are aimed at. */
  private readonly target = signal<chrome.tabs.Tab | undefined>(undefined);
  private readonly ports = new Set<chrome.runtime.Port>();
  private readonly client = new JarHostClient(() => {
    const port = chrome.runtime.connect({ name: JAR_POPUP_PORT });
    this.ports.add(port);
    port.onDisconnect.addListener(() => this.ports.delete(port));
    return port as unknown as NativePort;
  });

  async ngOnInit() {
    const query = this.route.snapshot.queryParamMap;
    const tabId = Number(query.get("tabId") ?? NaN);
    const tab = Number.isInteger(tabId)
      ? ((await BrowserApi.getTab(tabId)) ?? undefined)
      : ((await BrowserApi.getTabFromCurrentWindow()) ?? undefined);
    this.target.set(tab);

    if (!(await BrowserApi.permissionsGranted(["nativeMessaging"]))) {
      this.view.set("permission");
      return;
    }
    await this.refresh();
    const refused = query.get("refused");
    if (refused) {
      this.show(refused);
    }
  }

  ngOnDestroy() {
    this.ports.forEach((port) => port.disconnect());
  }

  protected async allow() {
    // The toolbar popup closes when the browser asks, so ask from a window.
    if (!BrowserPopupUtils.inPopout(window)) {
      await BrowserPopupUtils.openCurrentPagePopout(window);
      return;
    }
    if (await BrowserApi.requestPermission({ permissions: ["nativeMessaging"] })) {
      // The background only gets `connectNative` after a reload.
      chrome.runtime.reload();
    }
  }

  protected readonly unlock = async (event: Event) => {
    event.preventDefault();
    const password = this.password.value;
    if (!password || this.busy()) {
      return;
    }
    this.password.reset();
    await this.run(async () => {
      await this.client.unlock(password);
      await this.refresh();
    });
  };

  protected async lock() {
    await this.run(async () => {
      await this.client.lock();
      await this.refresh();
    });
  }

  protected async fill(item: JarItem) {
    const tab = this.target();
    if (tab?.id == null) {
      return;
    }
    await this.run(async () => {
      // The background fetches the password and fills; it never comes to this page.
      const response: any = await BrowserApi.sendMessageWithResponse("fillCipherForPopup", {
        tabId: tab.id,
        tabUrl: tab.url,
        cipherId: `${JAR_ID_PREFIX}${item.slot}`,
      });
      const outcome = response?.result?.outcome ?? response?.outcome;
      if (outcome === "filled") {
        this.filled.set(true);
      } else {
        this.show("not_filled");
      }
    });
  }

  private async refresh() {
    try {
      const status = await this.client.status();
      this.locked.set(status.locked);
      this.view.set("ready");
    } catch (error) {
      const code = error instanceof JarHostError ? error.code : "unexpected";
      this.view.set(code === "disconnected" || code === "timeout" ? "unreachable" : "ready");
      this.show(code);
      return;
    }
    try {
      const url = this.target()?.url;
      this.items.set(url ? await this.client.match(url) : []);
    } catch (error) {
      this.items.set([]);
      // A new tab or browser page has no logins; that is not worth a warning.
      const code = error instanceof JarHostError ? error.code : "unexpected";
      if (code !== "unsupported_page") {
        this.show(code);
      }
    }
  }

  private async run(action: () => Promise<void>) {
    this.busy.set(true);
    this.error.set(undefined);
    this.filled.set(false);
    try {
      await action();
    } catch (error) {
      this.show(error instanceof JarHostError ? error.code : "unexpected");
    } finally {
      this.busy.set(false);
    }
  }

  private show(code: string) {
    this.error.set(MESSAGES[code] ?? "passwordJarErrorOther");
  }
}
