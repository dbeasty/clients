/** Cipher views that come from jar-host carry ids Bitwarden's vault never uses. */
export const JAR_ID_PREFIX = "jar-";

/** The host slot of a jar view's id, if it is one. */
export function jarSlot(id: string | undefined): number | undefined {
  const match = /^jar-(\d+)$/.exec(id ?? "");
  return match ? Number(match[1]) : undefined;
}

export function isJarCipher(cipher: { id?: string } | undefined | null): boolean {
  return jarSlot(cipher?.id) !== undefined;
}
