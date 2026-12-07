import { ConsoleLogService } from "@bitwarden/common/platform/services/console-log.service";

import MainBackground from "../background/main.background";
import { PASSWORDJAR_ENABLED, passwordJarOverrides } from "../passwordjar/passwordjar-overrides";

const logService = new ConsoleLogService(false);
const bitwardenMain = ((self as any).bitwardenMain = new MainBackground(
  PASSWORDJAR_ENABLED ? passwordJarOverrides(logService) : undefined,
));
bitwardenMain.bootstrap().catch((error) => logService.error(error));
