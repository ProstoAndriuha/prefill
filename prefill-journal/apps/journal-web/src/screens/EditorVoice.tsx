import { useEffect, useRef, useState } from "react";


export /** Draw microphone samples without connecting the microphone to the speakers. */
function RecordingWaveform({ stream }: { stream: MediaStream }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const surface = canvas.current;
    const ctx = surface?.getContext("2d");
    if (!surface || !ctx || typeof AudioContext === "undefined") return;
    let audio: AudioContext | undefined;
    let source: MediaStreamAudioSourceNode | undefined;
    let frame = 0;
    try {
      audio = new AudioContext();
      const analyser = audio.createAnalyser();
      analyser.fftSize = 256;
      source = audio.createMediaStreamSource(stream);
      source.connect(analyser);
      void audio.resume().catch(() => {});
      const samples = new Uint8Array(analyser.fftSize);
      let last = 0;
      const draw = (time: number) => {
        const motion = document.documentElement.dataset.motion;
        const interval = motion === "reduced" ? 250 : motion === "subtle" ? 100 : 33;
        if (time - last >= interval) {
          last = time;
          analyser.getByteTimeDomainData(samples);
          const { width, height } = surface;
          ctx.clearRect(0, 0, width, height);
          ctx.strokeStyle = getComputedStyle(surface).color;
          ctx.lineWidth = 2;
          ctx.beginPath();
          for (let i = 0; i < samples.length; i++) {
            const x = i * width / (samples.length - 1);
            const y = (samples[i] / 255) * height;
            if (i === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
          }
          ctx.stroke();
        }
        frame = requestAnimationFrame(draw);
      };
      frame = requestAnimationFrame(draw);
    } catch {
      // Recording remains available if Web Audio is unsupported.
    }
    return () => {
      cancelAnimationFrame(frame);
      source?.disconnect();
      if (audio && audio.state !== "closed") void audio.close().catch(() => {});
    };
  }, [stream]);
  return <canvas ref={canvas} width={240} height={44} className="journal-recording-wave" aria-label="Live microphone waveform" role="img" />;
}

export /** Record a private audio entry; the clip becomes an encrypted attachment on the page. */
function VoiceRecorder({ onDone }: { onDone: (file: File) => void }) {
  const [recording, setRecording] = useState(false);
  const [starting, setStarting] = useState(false);
  const mounted = useRef(false);
  const [seconds, setSeconds] = useState(0);
  const [error, setError] = useState("");
  const recorder = useRef<MediaRecorder | null>(null);
  const stream = useRef<MediaStream | null>(null);
  const chunks = useRef<Blob[]>([]);
  const stop = () => stream.current?.getTracks().forEach((t) => t.stop());

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      try {
        if (recorder.current) {
          recorder.current.onstop = null;
          recorder.current.ondataavailable = null;
          if (recorder.current.state !== "inactive") recorder.current.stop();
        }
      } catch {
        /* already stopped */
      }
      stop();
    };
  }, []);

  useEffect(() => {
    if (!recording) return;
    const t = setInterval(() => setSeconds((s) => s + 1), 1000);
    return () => clearInterval(t);
  }, [recording]);

  async function begin() {
    setError("");
    setSeconds(0);
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      setError("This browser can't record audio. You can still add an audio file with Insert → Audio.");
      return;
    }
    setStarting(true);
    try {
      const s = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (!mounted.current) {
        s.getTracks().forEach(t => t.stop());
        return;
      }
      stream.current = s;
      const mr = new MediaRecorder(s);
      recorder.current = mr;
      chunks.current = [];
      mr.ondataavailable = (e) => e.data.size && chunks.current.push(e.data);
      mr.onstop = () => {
        stop();
        const type = mr.mimeType || "audio/webm";
        const blob = new Blob(chunks.current, { type });
        if (!blob.size) return setError("Nothing was recorded. Try again.");
        const stamp = new Date();
        const name = `Voice note ${stamp.toLocaleDateString("en-GB", { day: "numeric", month: "short" })} ${stamp.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}.${type.includes("mp4") ? "m4a" : "webm"}`;
        onDone(new File([blob], name, { type }));
      };
      mr.start();
      setRecording(true);
    } catch {
      stop();
      if (mounted.current) setError("Microphone access was blocked. Allow it in your browser, or add an audio file instead.");
    } finally {
      if (mounted.current) setStarting(false);
    }
  }
  function finish() {
    try {
      recorder.current?.stop();
    } catch {
      /* nothing to stop */
    }
    setRecording(false);
  }
  const mmss = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
  return (
    <div className="space-y-4 p-4">
      <p className="text-[13.5px] leading-[1.55] text-muted">
        Recorded here in your browser and encrypted like every other attachment. Nothing is uploaded before it is locked.
      </p>
      {error && <p role="alert" className="border-l-2 border-ink pl-2 text-[13px]">{error}</p>}
      {recording && stream.current && <RecordingWaveform stream={stream.current} />}
      <div className="flex items-center gap-3">
        <span className={`inline-block size-3 border border-ink ${recording ? "journal-recording bg-[var(--brand)]" : ""}`} aria-hidden />
        <span className="font-mono text-[18px]">{mmss}</span>
        {recording ? (
          <button type="button" className="action primary ml-auto h-10 px-4" onClick={finish}>
            Stop &amp; attach
          </button>
        ) : (
          <button type="button" className="action primary ml-auto h-10 px-4" disabled={starting} onClick={() => void begin()}>
            ● Record
          </button>
        )}
      </div>
    </div>
  );
}
