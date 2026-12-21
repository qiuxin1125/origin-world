// Schedule one phrase against the audio clock so background frame rate cannot
// alter its rhythm. A rest is a beat too. All sound is synthesized locally.
export const BEAT_SECONDS = 0.45;
export function playScore(ctx, broadcast) {
  if (!ctx || !Array.isArray(broadcast?.notes) || broadcast.notes.length !== 8) return () => {};
  const gain = ctx.createGain(),
    start = ctx.currentTime + 0.02,
    nodes = [];
  gain.gain.value = 0.75;
  gain.connect(ctx.destination);
  for (const [i, midi] of broadcast.notes.entries()) {
    if (!Number.isInteger(midi) || midi < 36 || midi > 95) continue;
    const at = start + BEAT_SECONDS * i,
      second = broadcast.authors?.length === 2 && i >= 4;
    const id = broadcast.authors?.[second ? 1 : 0];
    const ratio = id === 'post' ? 2.01 : id === 'forest-post' ? 3 : 2;
    const len = id === 'shiyi' ? 0.4 : 0.64;
    for (const [harmonic, level] of [
      [1, 0.135],
      [ratio, 0.032],
    ]) {
      const oscillator = ctx.createOscillator(),
        env = ctx.createGain();
      oscillator.type = id === 'shiyi' && harmonic === 1 ? 'triangle' : 'sine';
      oscillator.frequency.value = 440 * Math.pow(2, (midi - 69) / 12) * harmonic;
      env.gain.setValueAtTime(0, at);
      env.gain.linearRampToValueAtTime(level, at + (id === 'wenxi' ? 0.09 : 0.012));
      env.gain.exponentialRampToValueAtTime(0.0001, at + len);
      oscillator.connect(env).connect(gain);
      oscillator.start(at);
      oscillator.stop(at + len + 0.02);
      nodes.push(oscillator);
    }
  }
  const stop = () => {
    gain.disconnect();
    for (const node of nodes) node.disconnect();
  };
  if (nodes.length) nodes.at(-1).onended = stop;
  else stop();
  return stop;
}
