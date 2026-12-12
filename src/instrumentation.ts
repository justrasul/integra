// Next.js start-up hook (once per server process). Tells the i18n module how to find the signed-in
// person's language and time zone and the configured default language, and reads the optional
// co-brand pack. Node.js runtime only: the
// access module needs the database and the pack needs the file system. Everything stays inside the
// NEXT_RUNTIME branch, which the bundler drops from the Edge build of this file.
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    const { registerSessionPreferences } = await import('@/modules/access');
    registerSessionPreferences();
    const { registerSettingsDefaultLocale } = await import('@/modules/config');
    registerSettingsDefaultLocale();

    // A co-brand pack that cannot be loaded stops the process with one fatal line that says what to
    // fix: an invalid pack, a file this process may not read, or anything else the loader throws.
    // Next.js only logs an error thrown here and keeps a server that answers 500 on every page, so
    // the hook exits by itself.
    if (process.env.TEMA_COBRAND_DIR?.trim()) {
      try {
        const { coBrand } = await import('@/platform/cobrand');
        coBrand();
      } catch (error) {
        const { logger } = await import('@/platform/logger');
        const message = error instanceof Error ? error.message : String(error);
        logger.fatal(
          { component: 'web' },
          message.startsWith('Invalid co-brand pack')
            ? message
            : `Could not check the co-brand pack in TEMA_COBRAND_DIR=${process.env.TEMA_COBRAND_DIR}: ${message}`,
        );
        process.exit(1);
      }
    }
  }
}
