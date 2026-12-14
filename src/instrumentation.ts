// Next.js start-up hook (once per server process). Tells the i18n module how to find the signed-in
// person's language and time zone and the configured default language, checks the configuration, runs
// the start-up checks and reads the optional co-brand pack. Node.js runtime only: the access module needs
// the database and the pack needs the file system. Everything stays inside the NEXT_RUNTIME branch, which
// the bundler drops from the Edge build of this file.
//
// Next.js only logs an error thrown here and keeps a server that answers 500 on every page, so every
// refusal below ends the process by itself, with one fatal line that says what to fix (security check
// SEC-F07: an invalid secret configuration used to leave a running server that failed every request).
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    const { registerSessionPreferences } = await import('@/modules/access');
    registerSessionPreferences();
    const { registerSettingsDefaultLocale } = await import('@/modules/config');
    registerSettingsDefaultLocale();

    // `next build` may load this hook while it collects pages; it has no run-time configuration then.
    if (process.env.NEXT_PHASE === 'phase-production-build') return;

    const { logger } = await import('@/platform/logger');
    const fatal = (message: string) => logger.fatal({ component: 'web' }, message);

    // The environment and the client-address configuration, checked once here instead of on every
    // request. The message names the variable, never its value.
    let deployment: import('@/platform/env').Env['TEMA_DEPLOYMENT'];
    try {
      const { env } = await import('@/platform/env');
      const config = env();
      const { clientAddressConfig } = await import('@/modules/access');
      clientAddressConfig(config);
      deployment = config.TEMA_DEPLOYMENT;
    } catch (error) {
      fatal(error instanceof Error ? error.message : String(error));
      process.exit(1);
      return;
    }

    // Adapters, and the pilot blockers outside development, test and demo (docs/plans/stage-1.md §D.2).
    // A refusal has already been logged as one fatal line by enforceStartup.
    try {
      const { runStartupChecks } = await import('@/startup-facts');
      const { db } = await import('@/platform/db');
      await runStartupChecks({ process: 'web', deployment, log: logger.child({ component: 'web' }), db });
    } catch (error) {
      const { StartupRefusedError } = await import('@/platform/startup-checks');
      if (!(error instanceof StartupRefusedError)) {
        fatal(`start-up checks failed: ${error instanceof Error ? error.message : String(error)}`);
      }
      process.exit(1);
      return;
    }

    // A co-brand pack that cannot be loaded stops the process: an invalid pack, a file this process may
    // not read, or anything else the loader throws.
    if (process.env.TEMA_COBRAND_DIR?.trim()) {
      try {
        const { coBrand } = await import('@/platform/cobrand');
        coBrand();
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        fatal(
          message.startsWith('Invalid co-brand pack')
            ? message
            : `Could not check the co-brand pack in TEMA_COBRAND_DIR=${process.env.TEMA_COBRAND_DIR}: ${message}`,
        );
        process.exit(1);
      }
    }
  }
}
