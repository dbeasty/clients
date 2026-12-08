import BrowserPopupUtils from "../platform/browser/browser-popup-utils";

/** Show the passwordjar page in its own window, aimed at `tab`. `refused` says why a fill failed. */
export async function openPasswordJarPopout(tab: chrome.tabs.Tab | undefined, refused?: string) {
  const query = new URLSearchParams();
  if (refused) {
    query.set("refused", refused);
  }
  if (tab?.id != null) {
    query.set("tabId", String(tab.id));
  }
  await BrowserPopupUtils.openPopout(`popup/index.html#/passwordjar?${query.toString()}`, {
    senderWindowId: tab?.windowId,
    singleActionKey: "passwordjar",
    forceCloseExistingWindows: true,
  });
}
