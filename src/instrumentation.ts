// Next.js start-up hook (once per server process). Tells the i18n module how to find the signed-in
// person's language and time zone, and reads the optional co-brand pack. Node.js runtime only: the
// access module needs the database and the pack needs the file system. Everything stays inside the
// NEXT_RUNTIME branch, which the bundler drops from the Edge build of this file.
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    const { registerSessionPreferences } = await import('@/modules/access');
    registerSessionPreferences();

    // A broken co-brand pack stops the process with a message that says what to fix. Next.js only
    // logs an error thrown here and keeps a server that answers 500, so the hook exits by itself.
    if (process.env.TEMA_COBRAND_DIR?.trim()) {
      const { coBrand, CoBrandConfigError } = await import('@/platform/cobrand');
      try {
        coBrand();
      } catch (error) {
        if (!(error instanceof CoBrandConfigError)) throw error;
        const { logger } = await import('@/platform/logger');
        logger.fatal({ component: 'web' }, error.message);
        process.exit(1);
      }
    }
  }
}
