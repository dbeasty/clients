import { mock, MockProxy } from "jest-mock-extended";
import { firstValueFrom, Subject } from "rxjs";

import { LogService } from "@bitwarden/common/platform/abstractions/log.service";
import { UserId } from "@bitwarden/common/types/guid";
import { CipherView } from "@bitwarden/common/vault/models/view/cipher.view";

import { CipherUse } from "../autofill/services/abstractions/fill-cipher-policy";

import { JarFillCipherPolicy, toCipherView } from "./jar-fill-cipher-policy";
import { JarHostClient, JarHostError, JarItem } from "./jar-host.client";

const user = "user" as UserId;
const url = "https://login.example.com/";
const item = (slot: number, name: string): JarItem => ({
  slot,
  name,
  domain: "example.com",
  username: "ann",
  created: 1_700_000_000,
});

describe("JarFillCipherPolicy", () => {
  let host: MockProxy<JarHostClient>;
  let log: MockProxy<LogService>;
  let policy: JarFillCipherPolicy;

  beforeEach(() => {
    host = mock<JarHostClient>();
    log = mock<LogService>();
    policy = new JarFillCipherPolicy(host, log);
    host.match.mockResolvedValue([item(0, "one"), item(4, "two")]);
  });

  it("emits changed$ at once, so the badge does not wait for an unlock", async () => {
    Object.defineProperty(host, "changed$", { value: new Subject<void>() });
    await expect(firstValueFrom(policy.changed$(user))).resolves.toBeUndefined();
  });

  it("says why a fill was refused", async () => {
    const refused = jest.fn();
    host.fill.mockRejectedValue(new JarHostError("wrong_page", "x"));
    await new JarFillCipherPolicy(host, log, refused).resolveForFill(
      toCipherView(item(1, "a")),
      url,
    );
    expect(refused).toHaveBeenCalledWith("wrong_page");
  });

  it("offers metadata-only views for a user fill", async () => {
    const views = await policy.ciphersForUrl(url, user, CipherUse.UserFill);
    expect(views.map((v) => [v.id, v.name, v.login.username])).toEqual([
      ["jar-0", "one", "ann"],
      ["jar-4", "two", "ann"],
    ]);
    expect(views[0].login.password).toBeFalsy();
    expect(views[0].login.uris[0].uri).toBe("https://example.com");
    expect(host.fill).not.toHaveBeenCalled();
  });

  it("offers nothing without a user gesture", async () => {
    await expect(policy.ciphersForUrl(url, user, CipherUse.AutomaticFill)).resolves.toEqual([]);
    await expect(policy.lastUsedForUrl(url, user, true)).resolves.toBeUndefined();
    await expect(policy.canOfferSave()).resolves.toBe(false);
    expect(host.match).not.toHaveBeenCalled();
  });

  it("rotates through matches", async () => {
    expect((await policy.nextCipherForUrl(url))?.id).toBe("jar-0");
    policy.advanceRotation(url);
    expect((await policy.nextCipherForUrl(url))?.id).toBe("jar-4");
    policy.advanceRotation(url);
    expect((await policy.nextCipherForUrl(url))?.id).toBe("jar-0");
  });

  it("returns nothing rather than throwing when the host refuses", async () => {
    host.match.mockRejectedValue(new JarHostError("unavailable", "x"));
    await expect(policy.ciphersForUrl(url, user, CipherUse.Badge)).resolves.toEqual([]);
    expect(log.warning).toHaveBeenCalledWith("[passwordjar] unavailable");
  });

  it("fetches the password only for the filled copy", async () => {
    host.fill.mockResolvedValue({ username: "ann", password: "s3cret" });
    const view = toCipherView(item(4, "two"));
    const filled = await policy.resolveForFill(view, url);
    expect(host.fill).toHaveBeenCalledWith(4, url);
    expect(filled?.login.password).toBe("s3cret");
    expect(filled?.login.uris).toBe(view.login.uris);
    expect(view.login.password).toBeFalsy();
  });

  it("denies the fill when the host refuses, and passes other ciphers through", async () => {
    host.fill.mockRejectedValue(new JarHostError("locked", "x"));
    await expect(policy.resolveForFill(toCipherView(item(1, "a")), url)).resolves.toBeUndefined();
    const other = new CipherView();
    other.id = "11111111-1111-1111-1111-111111111111";
    await expect(policy.resolveForFill(other, url)).resolves.toBe(other);
  });
});
