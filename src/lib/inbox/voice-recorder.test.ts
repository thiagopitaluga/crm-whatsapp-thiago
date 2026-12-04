import { beforeEach, afterEach, expect, it, vi } from 'vitest';
const h = vi.hoisted(() => ({
  peak: 0,
  encoder: null as unknown as { ondataavailable: (bytes: Uint8Array) => void },
  stopTrack: vi.fn(),
  resume: vi.fn(),
}));
vi.mock('opus-recorder', () => ({
  default: class {
    ondataavailable: (bytes: Uint8Array) => void = () => {};
    constructor() {
      h.encoder = this;
    }
    start = async () => {};
    stop = async () => {
      this.ondataavailable(new Uint8Array([1, 2, 3]));
    };
    close = async () => {};
  },
}));
import { createVoiceRecorder } from './voice-recorder';
beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  h.peak = 0;
  vi.stubGlobal(
    'AudioContext',
    class {
      resume = h.resume.mockResolvedValue(undefined);
      createMediaStreamSource = () => ({ connect: vi.fn() });
      createAnalyser = () => ({
        fftSize: 32,
        getFloatTimeDomainData: (array: Float32Array) => array.fill(h.peak),
      });
      close = vi.fn(async () => {});
    }
  );
  vi.stubGlobal('navigator', {
    mediaDevices: {
      getUserMedia: vi.fn(async () => ({
        getTracks: () => [{ stop: h.stopTrack }],
      })),
    },
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
it('resumes the browser audio context immediately on the recording click', async () => {
  const pending = createVoiceRecorder(vi.fn());
  expect(h.resume).toHaveBeenCalledOnce();
  const recorder = await pending;
  await recorder.start();
  await recorder.stop();
  expect(h.stopTrack).toHaveBeenCalled();
});
it('rejects an encoded recording whose microphone captured only silence', async () => {
  const silent = vi.fn(),
    encoded = vi.fn();
  const recorder = await createVoiceRecorder(silent);
  recorder.ondataavailable = encoded;
  await recorder.start();
  vi.advanceTimersByTime(200);
  await recorder.stop();
  expect(silent).toHaveBeenCalledOnce();
  expect(encoded).not.toHaveBeenCalled();
});
it('preserves audible recording bytes and releases the microphone', async () => {
  h.peak = 0.1;
  const silent = vi.fn(),
    encoded = vi.fn();
  const recorder = await createVoiceRecorder(silent);
  recorder.ondataavailable = encoded;
  await recorder.start();
  vi.advanceTimersByTime(200);
  await recorder.stop();
  expect(encoded).toHaveBeenCalledWith(new Uint8Array([1, 2, 3]));
  expect(silent).not.toHaveBeenCalled();
  expect(h.stopTrack).toHaveBeenCalled();
});
