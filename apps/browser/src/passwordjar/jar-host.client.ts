import { Observable, Subject } from "rxjs";

/** The name `jar-host install` registers with the browser. */
export const JAR_HOST_NAME = "com.passwordjar.host";

/** The parts of a native-messaging port the client uses. */
export interface NativePort {
  postMessage(message: unknown): void;
  disconnect(): void;
  onMessage: { addListener(listener: (message: any) => void): void };
  onDisconnect: { addListener(listener: () => void): void };
}

/** Item metadata as the host sends it. No secrets. */
export type JarItem = {
  slot: number;
  name: string;
  domain: string;
  username: string;
  /** Seconds since the Unix epoch. */
  created: number;
};

export type JarStatus = {
  protocol: number;
  vault_id: string;
  items_total: number;
  locked: boolean;
  auto_lock_secs: number;
  degraded: boolean;
};

/** A refusal from the host, or `disconnected` / `timeout` from the client. */
export class JarHostError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "JarHostError";
  }
}

type Pending = {
  resolve: (result: any) => void;
  reject: (error: JarHostError) => void;
  timer: ReturnType<typeof setTimeout>;
};

/**
 * Talks to `jar-host` (protocol version 1). The host holds every key; this class keeps no secret
 * and logs no message. A lost port is reopened on the next request.
 */
export class JarHostClient {
  private port?: NativePort;
  private nextId = 1;
  private readonly pending = new Map<number, Pending>();
  private readonly changes = new Subject<void>();

  /** Emits when answers may differ: unlock, lock, add, or a lost host (which locks it). */
  readonly changed$: Observable<void> = this.changes.asObservable();

  /** True while a port to the host is open. */
  get connected(): boolean {
    return this.port !== undefined;
  }

  constructor(
    private readonly connect: () => NativePort,
    private readonly timeoutMs = 60_000,
  ) {}

  status(): Promise<JarStatus> {
    return this.request("status");
  }

  async unlock(password: string): Promise<void> {
    await this.request("unlock", { password });
    this.changes.next();
  }

  async lock(): Promise<void> {
    await this.request("lock");
    this.changes.next();
  }

  /** Items that may be offered on `url`, through the blind index. */
  async match(url: string): Promise<JarItem[]> {
    return (await this.request<{ items: JarItem[] }>("match", { url })).items;
  }

  list(
    offset: number,
    limit: number,
  ): Promise<{ total: number; items: JarItem[]; failed: number[] }> {
    return this.request("list", { offset, limit });
  }

  /** One item's secret. The host refuses unless the item belongs to `url`. */
  fill(slot: number, url: string): Promise<{ username: string; password: string }> {
    return this.request("fill", { slot, url });
  }

  private request<T>(type: string, fields: Record<string, unknown> = {}): Promise<T> {
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new JarHostError("timeout", "jar-host did not answer"));
      }, this.timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      try {
        this.open().postMessage({ ...fields, id, type });
      } catch {
        this.settle(id)?.reject(new JarHostError("disconnected", "jar-host is not reachable"));
      }
    });
  }

  private settle(id: number): Pending | undefined {
    const pending = this.pending.get(id);
    if (pending) {
      clearTimeout(pending.timer);
      this.pending.delete(id);
    }
    return pending;
  }

  private open(): NativePort {
    if (this.port) {
      return this.port;
    }
    const port = this.connect();
    port.onMessage.addListener((message) => {
      const pending = this.settle(message?.id);
      if (!pending) {
        return;
      }
      if (message.ok === true) {
        pending.resolve(message.result);
      } else {
        pending.reject(
          new JarHostError(
            message.error?.code ?? "protocol",
            message.error?.message ?? "unexpected answer from jar-host",
          ),
        );
      }
    });
    port.onDisconnect.addListener(() => {
      if (this.port !== port) {
        return;
      }
      this.port = undefined;
      for (const id of [...this.pending.keys()]) {
        this.settle(id)?.reject(new JarHostError("disconnected", "jar-host closed"));
      }
      this.changes.next();
    });
    this.port = port;
    return port;
  }
}
