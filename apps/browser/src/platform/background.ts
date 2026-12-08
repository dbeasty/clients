import { ConsoleLogService } from "@bitwarden/common/platform/services/console-log.service";

import MainBackground from "../background/main.background";
import { PASSWORDJAR_ENABLED } from "../passwordjar/passwordjar-enabled";
import { createPasswordJar } from "../passwordjar/passwordjar-overrides";
import { startPasswordJarBackground } from "../passwordjar/passwordjar.background";

const logService = new ConsoleLogService(false);
const passwordJar = PASSWORDJAR_ENABLED ? createPasswordJar(logService) : undefined;
const bitwardenMain = ((self as any).bitwardenMain = new MainBackground(passwordJar?.overrides));
if (passwordJar) {
  startPasswordJarBackground(passwordJar.client, bitwardenMain.authService, logService);
}
bitwardenMain.bootstrap().catch((error) => logService.error(error));
