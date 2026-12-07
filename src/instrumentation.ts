// Starts the background loop (close expired markets + market-maker bot) when the Node server boots.
export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    const { startLoop } = await import('./server/loop');
    startLoop();
  }
}
