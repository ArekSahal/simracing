declare const __BUILD_ID__: string;

export const BUILD_ID: string = __BUILD_ID__;

/**
 * GitHub Pages lets browsers cache index.html for up to 10 minutes, and iOS
 * home-screen apps can hold on to it longer. Ask the server (bypassing every
 * cache) which build is live; if it is newer, reload from a fresh URL.
 */
export async function checkForUpdate(): Promise<void> {
  if (BUILD_ID.startsWith('dev')) return;
  try {
    const res = await fetch(`./version.json?t=${Date.now()}`, { cache: 'no-store' });
    if (!res.ok) return;
    const { id } = (await res.json()) as { id?: string };
    if (!id || id === BUILD_ID) return;
    const url = new URL(location.href);
    // Already tried loading this build and still got an old page: don't loop.
    if (url.searchParams.get('v') === id) return;
    url.searchParams.set('v', id);
    location.replace(url.toString());
  } catch {
    // Offline or blocked: keep playing the version we have.
  }
}

export function watchForUpdates(): void {
  void checkForUpdate();
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') void checkForUpdate();
  });
}
