import { JarHostClient, NativePort } from "./jar-host.client";

class FakePort implements NativePort {
  readonly sent: any[] = [];
  private messageListeners: ((m: any) => void)[] = [];
  private disconnectListeners: (() => void)[] = [];
  onMessage = { addListener: (l: (m: any) => void) => this.messageListeners.push(l) };
  onDisconnect = { addListener: (l: () => void) => this.disconnectListeners.push(l) };
  postMessage(message: unknown) {
    this.sent.push(message);
  }
  disconnect() {}
  answer(message: unknown) {
    this.messageListeners.forEach((l) => l(message));
  }
  drop() {
    this.disconnectListeners.forEach((l) => l());
  }
}

describe("JarHostClient", () => {
  let ports: FakePort[];
  let client: JarHostClient;

  beforeEach(() => {
    ports = [];
    client = new JarHostClient(() => {
      ports.push(new FakePort());
      return ports[ports.length - 1];
    }, 1000);
  });

  afterEach(() => jest.useRealTimers());

  it("matches answers to requests by id, in any order", async () => {
    const first = client.match("https://a.test/");
    const second = client.fill(3, "https://b.test/");
    expect(ports).toHaveLength(1);
    expect(ports[0].sent).toEqual([
      { id: 1, type: "match", url: "https://a.test/" },
      { id: 2, type: "fill", slot: 3, url: "https://b.test/" },
    ]);
    ports[0].answer({ id: 2, ok: true, result: { username: "u", password: "p" } });
    ports[0].answer({ id: 1, ok: true, result: { items: [] } });
    await expect(first).resolves.toEqual([]);
    await expect(second).resolves.toEqual({ username: "u", password: "p" });
  });

  it("rejects with the host's code", async () => {
    const result = client.fill(0, "https://a.test/");
    ports[0].answer({ id: 1, ok: false, error: { code: "locked", message: "locked" } });
    await expect(result).rejects.toMatchObject({ code: "locked" });
  });

  it("rejects pending requests when the host goes away, then reconnects", async () => {
    const changed = jest.fn();
    client.changed$.subscribe(changed);
    const result = client.status();
    ports[0].drop();
    await expect(result).rejects.toMatchObject({ code: "disconnected" });
    expect(changed).toHaveBeenCalled();
    void client.status().catch((): void => undefined);
    expect(ports).toHaveLength(2);
    ports[1].drop();
  });

  it("times out", async () => {
    jest.useFakeTimers();
    const result = client.status();
    jest.advanceTimersByTime(1001);
    await expect(result).rejects.toMatchObject({ code: "timeout" });
  });

  it("reports a host that cannot be started", async () => {
    const broken = new JarHostClient(() => {
      throw new Error("no host");
    });
    await expect(broken.status()).rejects.toMatchObject({ code: "disconnected" });
  });
});
