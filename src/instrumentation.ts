// Next.js start-up hook (once per server process). Tells the i18n module how to find the signed-in
// person's language and time zone. Node.js runtime only: the access module needs the database.
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    const { registerSessionPreferences } = await import('@/modules/access');
    registerSessionPreferences();
  }
}
