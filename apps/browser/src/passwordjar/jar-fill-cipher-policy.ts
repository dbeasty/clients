import { Observable, startWith } from "rxjs";

import { UriMatchStrategy } from "@bitwarden/common/models/domain/domain-service";
import { LogService } from "@bitwarden/common/platform/abstractions/log.service";
import { UserId } from "@bitwarden/common/types/guid";
import { CipherType } from "@bitwarden/common/vault/enums";
import { CipherView } from "@bitwarden/common/vault/models/view/cipher.view";
import { LoginUriView } from "@bitwarden/common/vault/models/view/login-uri.view";

import { CipherUse, FillCipherPolicy } from "../autofill/services/abstractions/fill-cipher-policy";

import { JAR_ID_PREFIX, jarSlot } from "./jar-cipher";
import { JarHostClient, JarHostError, JarItem } from "./jar-host.client";

const LIST_PAGE = 200;

/** Uses nothing from the user's gesture, or needs data the jar does not hold yet. */
const NOTHING_FOR: CipherUse[] = [
  CipherUse.AutomaticFill,
  CipherUse.Passkey,
  CipherUse.SecurityTask,
];

/** A login view carrying metadata only: no password until {@link JarFillCipherPolicy.resolveForFill}. */
export function toCipherView(item: JarItem): CipherView {
  const view = new CipherView();
  view.id = `${JAR_ID_PREFIX}${item.slot}`;
  view.type = CipherType.Login;
  view.name = item.name;
  view.login.username = item.username;
  const uri = new LoginUriView();
  const host = item.domain.includes(":") ? `[${item.domain}]` : item.domain;
  uri.uri = `https://${host}`;
  uri.match = UriMatchStrategy.Domain;
  view.login.uris = [uri];
  view.creationDate = new Date(item.created * 1000);
  view.revisionDate = view.creationDate;
  return view;
}

/**
 * Autofill from passwordjar instead of the Bitwarden vault. Lookups ask the host's blind index
 * for the page and decrypt no secret; the one chosen item's password is fetched at fill time.
 *
 * Not offered: automatic fills, passkeys, cards, identities and save prompts.
 */
export class JarFillCipherPolicy implements FillCipherPolicy {
  private readonly rotation = new Map<string, number>();

  constructor(
    private readonly host: JarHostClient,
    private readonly logService: LogService,
    /** Called when a fill or copy the user asked for is refused, with the host's code. */
    private readonly onRefused: (code: string) => void = () => {},
  ) {}

  changed$(_userId: UserId): Observable<void> {
    // Consumers such as the badge wait for a first value before they look anything up.
    return this.host.changed$.pipe(startWith(undefined));
  }

  async ciphers(_userId: UserId, use: CipherUse): Promise<CipherView[]> {
    if (NOTHING_FOR.includes(use)) {
      return [];
    }
    return this.safely(async () => {
      const views: CipherView[] = [];
      for (let offset = 0; ; offset += LIST_PAGE) {
        const page = await this.host.list(offset, LIST_PAGE);
        views.push(...page.items.map(toCipherView));
        if (offset + LIST_PAGE >= page.total) {
          return views;
        }
      }
    });
  }

  async ciphersForIds(_userId: UserId, ids: string[], use: CipherUse): Promise<CipherView[]> {
    if (NOTHING_FOR.includes(use)) {
      return [];
    }
    return this.safely(async () => {
      const views: CipherView[] = [];
      for (const slot of ids.map(jarSlot)) {
        if (slot !== undefined) {
          views.push(...(await this.host.list(slot, 1)).items.map(toCipherView));
        }
      }
      return views;
    });
  }

  async ciphersForUrl(url: string, _userId: UserId, use: CipherUse): Promise<CipherView[]> {
    if (NOTHING_FOR.includes(use)) {
      return [];
    }
    return this.forUrl(url);
  }

  async lastLaunchedForUrl(): Promise<CipherView | undefined> {
    return undefined;
  }

  async lastUsedForUrl(
    url: string,
    _userId: UserId,
    autofillOnPageLoad: boolean,
  ): Promise<CipherView | undefined> {
    return autofillOnPageLoad ? undefined : (await this.forUrl(url))[0];
  }

  async nextCipherForUrl(url: string): Promise<CipherView | undefined> {
    const views = await this.forUrl(url);
    return views.length ? views[(this.rotation.get(url) ?? 0) % views.length] : undefined;
  }

  async nextCardCipher(): Promise<CipherView | undefined> {
    return undefined;
  }

  async nextIdentityCipher(): Promise<CipherView | undefined> {
    return undefined;
  }

  advanceRotation(url: string): void {
    this.rotation.set(url, (this.rotation.get(url) ?? 0) + 1);
  }

  /** A save would write the login into the Bitwarden vault, so none is offered. */
  async canOfferSave(): Promise<boolean> {
    return false;
  }

  /**
   * The view to actually fill on `tabUrl`: a copy holding the password, or `undefined` if the
   * host refuses (locked, or the item is not this page's). Other views pass through.
   */
  async resolveForFill(cipher: CipherView, tabUrl: string): Promise<CipherView | undefined> {
    const slot = jarSlot(cipher.id);
    if (slot === undefined) {
      return cipher;
    }
    try {
      const secret = await this.host.fill(slot, tabUrl);
      const filled = Object.assign(new CipherView(), cipher);
      filled.login = Object.assign(
        Object.create(Object.getPrototypeOf(cipher.login)),
        cipher.login,
      );
      filled.login.username = secret.username;
      filled.login.password = secret.password;
      return filled;
    } catch (error) {
      this.onRefused(this.report(error));
      return undefined;
    }
  }

  private forUrl(url: string): Promise<CipherView[]> {
    return this.safely(async () => (await this.host.match(url)).map(toCipherView));
  }

  /** Autofill UI paths do not expect a lookup to throw. */
  private async safely(lookup: () => Promise<CipherView[]>): Promise<CipherView[]> {
    try {
      return await lookup();
    } catch (error) {
      this.report(error);
      return [];
    }
  }

  private report(error: unknown): string {
    const code = error instanceof JarHostError ? error.code : "unexpected";
    if (code !== "unsupported_page" && code !== "insecure_page") {
      this.logService.warning(`[passwordjar] ${code}`);
    }
    return code;
  }
}
