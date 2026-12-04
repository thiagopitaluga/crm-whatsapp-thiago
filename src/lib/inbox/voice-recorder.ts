/** Resume capture synchronously from the click, before loading the encoder. */
export async function createVoiceRecorder(onSilence: () => void) {
  const context = new AudioContext();
  const resumed = context.resume();
  const microphone = navigator.mediaDevices.getUserMedia({ audio: true });
  let stream: MediaStream | undefined,
    timer: ReturnType<typeof setInterval> | undefined;
  const release = () => {
    if (timer) clearInterval(timer);
    stream?.getTracks().forEach((track) => track.stop());
    void context.close().catch(() => {});
  };
  try {
    const [module, capture] = await Promise.all([
      import('opus-recorder'),
      microphone,
      resumed,
    ]);
    stream = capture;
    const source = context.createMediaStreamSource(stream),
      analyser = context.createAnalyser();
    source.connect(analyser);
    const samples = new Float32Array(analyser.fftSize);
    let audible = false;
    const recorder = new module.default({
      sourceNode: source,
      encoderPath: '/opus/encoderWorker.min.js',
      numberOfChannels: 1,
      encoderApplication: 2048,
      encoderSampleRate: 48000,
      streamPages: false,
    });
    const wrapper = {
      ondataavailable: null as ((data: Uint8Array) => void) | null,
      start: async () => {
        await recorder.start();
        timer = setInterval(() => {
          analyser.getFloatTimeDomainData(samples);
          if (samples.some((sample) => Math.abs(sample) > 0.0001))
            audible = true;
        }, 100);
      },
      stop: async () => {
        try {
          await recorder.stop();
        } finally {
          try {
            await recorder.close();
          } finally {
            release();
          }
        }
      },
    };
    recorder.ondataavailable = (bytes) => {
      if (audible) wrapper.ondataavailable?.(bytes);
      else onSilence();
    };
    return wrapper;
  } catch (error) {
    void microphone
      .then((capture) => capture.getTracks().forEach((track) => track.stop()))
      .catch(() => {});
    release();
    throw error;
  }
}
