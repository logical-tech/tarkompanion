import { authClient, useOwnProfile } from "./api.ts";

/** The other pages of this browser share the sign in, so they have to follow */
const channel = new BroadcastChannel("tarkompanion-session");
channel.onmessage = () => location.reload();

/** Everything on the page belongs to one profile, so another one starts from a clean page */
export function restart() {
  channel.postMessage("changed");
  location.reload();
}

/** Another profile of the same account */
export async function openProfile(profileId: string) {
  await useOwnProfile(profileId);
  restart();
}

export async function signOut() {
  const { error } = await authClient.signOut();
  if (error) throw error;
  restart();
}
