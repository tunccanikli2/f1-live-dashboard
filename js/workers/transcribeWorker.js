/**
 * Dedicated Web Worker for local in-browser F1 Team Radio Speech-to-Text
 * Uses @huggingface/transformers (Whisper Tiny English, q8 quantized ONNX via WASM)
 */
import { pipeline, env } from 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.4.2/dist/transformers.min.js';

env.allowLocalModels = false;
env.useBrowserCache = true;

const MODEL_ID = 'onnx-community/whisper-tiny.en';
let transcriberPromise = null;

async function getTranscriber() {
  if (!transcriberPromise) {
    transcriberPromise = pipeline('automatic-speech-recognition', MODEL_ID, {
      dtype: 'q8',
      device: 'wasm',
      progress_callback: (progress) => {
        if (progress?.status === 'progress' && typeof progress.progress === 'number') {
          self.postMessage({
            type: 'model-progress',
            file: progress.file || '',
            progress: Math.round(progress.progress),
          });
        } else if (progress?.status === 'ready') {
          self.postMessage({ type: 'model-ready' });
        }
      },
    });
  }
  return transcriberPromise;
}

self.addEventListener('message', async (event) => {
  const { id, audio } = event.data || {};
  if (!id || !audio) return;

  try {
    const asr = await getTranscriber();
    const output = await asr(audio, {
      chunk_length_s: 30,
      stride_length_s: 5,
      return_timestamps: false,
    });

    const rawText = typeof output === 'string' ? output : output?.text || '';
    self.postMessage({ type: 'result', id, text: rawText.trim() });
  } catch (err) {
    self.postMessage({
      type: 'error',
      id,
      error: err?.message || 'Transkripsiyon sırasında hata oluştu.',
    });
  }
});
