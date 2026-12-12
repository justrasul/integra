import { redirect } from 'next/navigation';
import { currentActor } from './_lib/session';

export default async function IndexPage() {
  const actor = await currentActor();
  redirect(actor ? '/home' : '/sign-in');
}
